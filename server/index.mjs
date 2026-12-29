#!/usr/bin/env node
/**
 * CaptionCut YouTube helper server.
 *
 * - Serves the built app (dist/) and a small JSON API on the same origin.
 * - Resolves YouTube links with yt-dlp, merges video + audio into one MP4 with
 *   ffmpeg, and streams that MP4 to the browser with HTTP Range support.
 * - Proxies the video's WebVTT captions so the browser can read them.
 *
 * The browser still clips, adds captions and renders every clip on-device.
 * No npm dependencies are needed; Node 20+ is required.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(process.env.DIST_DIR || path.join(ROOT, "dist"));

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || "0.0.0.0";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MIN_VIDEO_SECONDS = 15;
const MAX_HEIGHT = clamp(Math.round(Number(process.env.YT_MAX_HEIGHT) || 1080), 144, 2160);
const CACHE_DIR = path.resolve(process.env.YT_CACHE_DIR || path.join(os.tmpdir(), "captioncut-youtube"));
const CACHE_TTL_MS = Math.max(1, Number(process.env.YT_CACHE_TTL_MINUTES) || 30) * 60_000;
const INFO_TTL_MS = 10 * 60_000;
// YT_MAX_CACHE_MB may go below the 500 MB per-video cap (minimum 64 MB) so a
// small container with little disk can keep one video at a time.
const MAX_CACHE_BYTES = Math.max(64 * 1024 * 1024, (Number(process.env.YT_MAX_CACHE_MB) || 1536) * 1024 * 1024);
const PREPARE_TIMEOUT_MS = Math.max(30, Number(process.env.YT_PREPARE_TIMEOUT_SECONDS) || 600) * 1000;
const INFO_TIMEOUT_MS = Math.max(10, Number(process.env.YT_INFO_TIMEOUT_SECONDS) || 150) * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function resolveYtDlpPath() {
  if (process.env.YT_DLP_PATH) return process.env.YT_DLP_PATH;
  const local = path.join(ROOT, "server", "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  if (existsSync(local)) return local;
  return "yt-dlp";
}

const YT_DLP = resolveYtDlpPath();
const COOKIES_PATH = path.join(CACHE_DIR, "cookies.txt");
const COOKIES_SEED_HASH_PATH = path.join(CACHE_DIR, "cookies.env.sha256");

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function missingYtDlpError() {
  return new ApiError(
    500,
    "YTDLP_MISSING",
    "The YouTube server is not set up: yt-dlp is missing. Run npm run server:setup, or use the Dockerfile to install it, then try again.",
  );
}

/* -------------------------------------------------------------------------- */
/* Process helpers                                                            */
/* -------------------------------------------------------------------------- */

function runProcess(command, args, { timeoutMs = 60_000, maxStdoutBytes = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env } });
    } catch (error) {
      resolve({
        ok: false,
        code: -1,
        stdout: "",
        stderr: String(error?.message ?? error),
        timedOut: false,
        notFound: error?.code === "ENOENT",
      });
      return;
    }

    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let outputLimitHit = false;
    let spawnError = null;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        outputLimitHit = true;
        child.kill("SIGKILL");
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk) => {
      if (stderrBytes < 24_000) {
        stderrBytes += chunk.length;
        stderr += chunk.toString("utf8");
      }
    });
    child.on("error", (error) => {
      spawnError = error;
      if (error?.code === "ENOENT") {
        clearTimeout(timer);
        resolve({ ok: false, code: -1, stdout, stderr, timedOut: false, notFound: true });
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: !spawnError && !timedOut && !outputLimitHit && code === 0,
        code: code ?? -1,
        stdout,
        stderr: `${stderr}${timedOut ? "\nTimed out." : ""}${outputLimitHit ? "\nOutput limit reached." : ""}`,
        timedOut,
        notFound: spawnError?.code === "ENOENT",
      });
    });
  });
}

function lastLines(text, count = 3) {
  return String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-count)
    .join(" | ")
    .slice(0, 500);
}

function classifyYtDlpError(stderr) {
  const text = String(stderr || "");
  if (/does not look like a Netscape format cookies file|invalid cookie file|failed to parse.*cookie/i.test(text)) {
    return new ApiError(
      500,
      "BAD_COOKIES",
      "The server's YouTube cookies file is not valid. Export cookies.txt again in Netscape format and update YT_COOKIES on the server.",
    );
  }
  if (/Sign in to confirm|not a bot|Please sign in|login required|cookies/i.test(text)) {
    return new ApiError(
      502,
      "YOUTUBE_BLOCKED",
      "YouTube blocked the server from fetching this video (sign-in check). Try again later, or upload the video file in the Upload a file tab.",
    );
  }
  if (/live event will begin|Premieres in|This live event|is live now|is_upcoming/i.test(text)) {
    return new ApiError(422, "LIVE", "Live streams and premieres cannot be clipped. Use a finished YouTube video.");
  }
  if (
    /Private video|Video unavailable|This video is unavailable|has been removed|account.*terminated|not available in your country|geo.?restricted|members-only|Join this channel|confirm your age|age-restricted/i.test(
      text,
    )
  ) {
    return new ApiError(
      422,
      "VIDEO_UNAVAILABLE",
      "This YouTube video is not available. It may be private, removed, age-restricted or blocked in the server's country. Try another video or upload the file.",
    );
  }
  if (/Requested format is not available|No video formats found|Unable to extract|Failed to extract any player/i.test(text)) {
    return new ApiError(
      502,
      "NO_STREAM",
      "The YouTube server could not get a compatible H.264 MP4 stream for this video. Try again later, or upload the video file.",
    );
  }
  return new ApiError(
    502,
    "YTDLP_FAILED",
    "The YouTube server could not load this video. Try again later, or upload the video file in the Upload a file tab.",
  );
}

/* -------------------------------------------------------------------------- */
/* yt-dlp setup                                                               */
/* -------------------------------------------------------------------------- */

let ytDlpVersion = null;
let ffmpegAvailable = null;

async function refreshToolStatus() {
  const version = await runProcess(YT_DLP, ["--version"], { timeoutMs: 10_000, maxStdoutBytes: 4096 });
  ytDlpVersion = version.ok ? version.stdout.trim().split("\n")[0] || null : null;
  const ffmpegCommand = process.env.FFMPEG_LOCATION && !process.env.FFMPEG_LOCATION.endsWith("ffmpeg")
    ? path.join(process.env.FFMPEG_LOCATION, "ffmpeg")
    : process.env.FFMPEG_LOCATION || "ffmpeg";
  const ffmpeg = await runProcess(ffmpegCommand, ["-version"], { timeoutMs: 8000, maxStdoutBytes: 4096 });
  ffmpegAvailable = ffmpeg.ok;
  if (!ytDlpVersion) {
    console.warn(`[startup] yt-dlp is not runnable at "${YT_DLP}". Run npm run server:setup.`);
  } else {
    console.log(`[startup] yt-dlp ${ytDlpVersion}; ffmpeg ${ffmpegAvailable ? "found" : "MISSING"}; max height ${MAX_HEIGHT}p`);
  }
  return Boolean(ytDlpVersion);
}

let toolsReady = refreshToolStatus();

function parseNetscapeCookieRows(text) {
  const rows = [];
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#HttpOnly_")) line = line.slice("#HttpOnly_".length);
    else if (line.startsWith("#")) continue;
    const fields = line.split("\t");
    if (fields.length >= 7) rows.push(fields);
  }
  return rows;
}

function normalizeCookieText(raw) {
  let text = String(raw ?? "").replace(/\r\n?/g, "\n");
  if (!text.trim()) return "";
  // Some secret stores flatten a multi-line value into one line, replacing
  // the line breaks with spaces. Rebuild the rows when the value has no real
  // line breaks but still has Netscape tab fields.
  if (!text.includes("\n") && text.includes("\t")) {
    const headerMatch = text.match(/^\s*#\s*Netscape HTTP Cookie File\s*/);
    const body = headerMatch ? text.slice(headerMatch[0].length) : text;
    const parts = body.split(/\s+(?=(?:#HttpOnly_)?\.?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\t)/);
    const rebuilt = headerMatch ? `${headerMatch[0].trim()}\n${parts.join("\n")}` : parts.join("\n");
    if (parts.length > 1 && parseNetscapeCookieRows(rebuilt).length > 0) text = rebuilt;
  }
  text = text.trim();
  return text ? `${text}\n` : "";
}

// Back4App limits one environment variable to 1000 characters, so a full
// cookies.txt (about 3600 characters) does not fit in YT_COOKIES there.
// Two ways to give the server the same text:
//   - YT_COOKIES_URL: an https address that returns the cookie file text (for
//     example the Raw link of a secret GitHub gist). It is fetched when
//     needed and kept in the cache folder for the next tries.
//   - YT_COOKIES, then YT_COOKIES_2 ... YT_COOKIES_9, joined in order with no
//     separator. Each part stays under the limit.
const COOKIES_URL_CACHE_PATH = path.join(CACHE_DIR, "cookies.url.txt");
const COOKIES_URL_CACHE_MS = 10 * 60 * 1000;
let cookiesUrlMemo = null;

function readChunkedCookieEnv() {
  const names = ["YT_COOKIES", "YT_COOKIES_2", "YT_COOKIES_3", "YT_COOKIES_4", "YT_COOKIES_5", "YT_COOKIES_6", "YT_COOKIES_7", "YT_COOKIES_8", "YT_COOKIES_9"];
  return names.map((name) => process.env[name] || "").join("");
}

async function fetchCookiesFromUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new ApiError(500, "BAD_COOKIES_URL", "YT_COOKIES_URL is not a valid web address.");
  }
  if (url.protocol !== "https:") {
    throw new ApiError(500, "BAD_COOKIES_URL", "YT_COOKIES_URL must start with https://.");
  }
  if (cookiesUrlMemo && cookiesUrlMemo.url === url.href && Date.now() - cookiesUrlMemo.at < COOKIES_URL_CACHE_MS) {
    return cookiesUrlMemo.text;
  }
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: { "user-agent": UA, accept: "text/plain, */*" },
      redirect: "follow",
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (!/Netscape HTTP Cookie File|#HttpOnly_|\t/.test(text)) throw new Error("the answer has no cookie text");
    cookiesUrlMemo = { url: url.href, text, at: Date.now() };
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(COOKIES_URL_CACHE_PATH, text, { mode: 0o600 }).catch(() => undefined);
    return text;
  } catch (error) {
    const cached = await readFile(COOKIES_URL_CACHE_PATH, "utf8").catch(() => null);
    if (cached && cached.trim()) {
      cookiesUrlMemo = { url: url.href, text: cached, at: Date.now() };
      return cached;
    }
    throw new ApiError(
      502,
      "COOKIES_URL_FAILED",
      `The YouTube server could not read the cookies from YT_COOKIES_URL (${error && error.message ? error.message : error}).`,
    );
  }
}

async function getCookiesArgs() {
  const file = process.env.YT_COOKIES_FILE;
  if (file) return existsSync(file) ? ["--cookies", file] : [];
  let raw = readChunkedCookieEnv();
  if (!raw.trim() && process.env.YT_COOKIES_URL && process.env.YT_COOKIES_URL.trim()) {
    raw = await fetchCookiesFromUrl(process.env.YT_COOKIES_URL);
  }
  if (!raw || !raw.trim()) return [];
  const normalized = normalizeCookieText(raw);
  if (!normalized || parseNetscapeCookieRows(normalized).length === 0) {
    throw new ApiError(
      500,
      "BAD_COOKIES",
      "The server's YouTube cookies file has no valid Netscape cookie rows. Export cookies.txt again in Netscape format and update YT_COOKIES (or YT_COOKIES_URL) on the server.",
    );
  }
  await mkdir(CACHE_DIR, { recursive: true });
  const wanted = Buffer.from(normalized, "utf8");
  const wantedHash = createHash("sha256").update(wanted).digest("hex");
  const [existing, storedHash] = await Promise.all([
    readFile(COOKIES_PATH).catch(() => null),
    readFile(COOKIES_SEED_HASH_PATH, "utf8").then((value) => value.trim()).catch(() => null),
  ]);
  // yt-dlp rotates short-lived login cookies (for example __Secure-1PSIDTS)
  // inside the cookie file as it runs. Keep that refreshed jar while
  // YT_COOKIES stays the same, and only replace it when the secret changes.
  if (!existing || storedHash !== wantedHash) {
    await writeFile(COOKIES_PATH, wanted, { mode: 0o600 });
    await chmod(COOKIES_PATH, 0o600).catch(() => undefined);
    await writeFile(COOKIES_SEED_HASH_PATH, `${wantedHash}\n`, { mode: 0o600 });
    await chmod(COOKIES_SEED_HASH_PATH, 0o600).catch(() => undefined);
  }
  return ["--cookies", COOKIES_PATH];
}

function commonYtDlpArgs(cookiesArgs) {
  // yt-dlp needs a JavaScript runtime to solve YouTube's signature challenges
  // when cookies are used. The server runs on Node, so reuse the same binary.
  const args = [
    "--no-playlist",
    "--no-warnings",
    "--socket-timeout",
    "20",
    "--retries",
    "2",
    "--js-runtimes",
    `node:${process.execPath}`,
    ...cookiesArgs,
  ];
  if (process.env.YT_PROXY) args.push("--proxy", process.env.YT_PROXY);
  if (process.env.FFMPEG_LOCATION) args.push("--ffmpeg-location", process.env.FFMPEG_LOCATION);
  if (process.env.YT_EXTRACTOR_ARGS) args.push("--extractor-args", process.env.YT_EXTRACTOR_ARGS);
  return args;
}

/* -------------------------------------------------------------------------- */
/* Format selection and info                                                  */
/* -------------------------------------------------------------------------- */

const languageNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" });
  } catch {
    return null;
  }
})();

function languageName(code) {
  if (!code) return "Captions";
  try {
    const name = languageNames?.of(String(code).replace(/_/g, "-"));
    if (name && name !== code) return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    // Fall through to the code itself.
  }
  return String(code);
}

function estimateFormatBytes(format, duration) {
  const direct = Number(format.filesize || format.filesize_approx);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const rate = Number(format.vbr) || Number(format.abr) || Number(format.tbr) || 0;
  if (rate > 0 && Number.isFinite(duration) && duration > 0) {
    return Math.round(((rate * 1000) / 8) * duration);
  }
  return null;
}

function formatIdOk(id) {
  return typeof id === "string" && /^[A-Za-z0-9_.-]+$/.test(id);
}

function videoPreference(format) {
  const codec = String(format.vcodec || "");
  return (codec.startsWith("avc1") ? 4_000_000_000 : 0) + (Number(format.tbr) || Number(format.vbr) || 0) * 1000;
}

function audioLanguageOf(format) {
  return String(format?.language ?? "").trim();
}

function audioRank(format) {
  return [
    isEnglishLanguage(format?.language) ? 1 : 0,
    /original|default/i.test(String(format?.format_note ?? "")) ? 1 : 0,
    Number(format?.language_preference) || 0,
    /drc/i.test(String(format?.format_id ?? "")) ? 0 : 1,
    Number(format?.abr) || 0,
  ];
}

function compareAudioRank(a, b) {
  const left = audioRank(a);
  const right = audioRank(b);
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return right[i] - left[i];
  }
  return 0;
}

/** True when at least one usable format carries English audio (or untagged audio in an English video). */
function hasEnglishAudio(rawFormats, videoLanguage) {
  const videoIsEnglish = isEnglishLanguage(videoLanguage);
  return (Array.isArray(rawFormats) ? rawFormats : []).some((format) => {
    if (!format || typeof format.url !== "string" || format.has_drm) return false;
    if (typeof format.protocol !== "string" || !format.protocol.startsWith("https")) return false;
    if (!format.acodec || format.acodec === "none") return false;
    const language = audioLanguageOf(format);
    return isEnglishLanguage(language) || (language === "" && videoIsEnglish);
  });
}

/**
 * Pick one combined H.264 MP4, or one H.264 MP4 video + one M4A audio format,
 * at the highest height that fits both YT_MAX_HEIGHT and the 500 MB file limit.
 * Other codecs (AV1, VP9) are skipped because the browser ffmpeg engine cannot
 * reliably decode AV1. Only English audio is used: many YouTube videos have
 * several audio tracks (including auto-dubs), and a non-English track must
 * never be chosen just because its bitrate ties with the English one.
 */
function selectStream(rawFormats, duration, videoLanguage) {
  const videoIsEnglish = isEnglishLanguage(videoLanguage);
  const formats = (Array.isArray(rawFormats) ? rawFormats : []).filter(
    (format) =>
      format &&
      typeof format.url === "string" &&
      format.url.length > 0 &&
      !format.has_drm &&
      typeof format.protocol === "string" &&
      format.protocol.startsWith("https") &&
      format.ext === "mp4" &&
      formatIdOk(format.format_id),
  );

  const heightOf = (format) => Math.round(Number(format.height) || 0);
  const budget = Math.floor(MAX_VIDEO_BYTES * 0.88);

  const audio = (Array.isArray(rawFormats) ? rawFormats : [])
    .filter(
      (format) =>
        format &&
        typeof format.url === "string" &&
        !format.has_drm &&
        typeof format.protocol === "string" &&
        format.protocol.startsWith("https") &&
        format.ext === "m4a" &&
        format.acodec &&
        format.acodec !== "none" &&
        (!format.vcodec || format.vcodec === "none") &&
        formatIdOk(format.format_id) &&
        (isEnglishLanguage(audioLanguageOf(format)) || (audioLanguageOf(format) === "" && videoIsEnglish)),
    )
    .sort(compareAudioRank)[0] ?? null;
  const audioBytes = audio ? estimateFormatBytes(audio, duration) : null;
  const audioLanguage = audio ? audioLanguageOf(audio) || String(videoLanguage ?? "").trim() || "en" : "";

  const bestVideoAt = new Map();
  for (const format of formats) {
    if (!format.vcodec || !String(format.vcodec).startsWith("avc1")) continue;
    if (format.acodec && format.acodec !== "none") continue;
    const height = heightOf(format);
    if (height <= 0 || height > MAX_HEIGHT) continue;
    const current = bestVideoAt.get(height);
    if (!current || videoPreference(format) > videoPreference(current)) bestVideoAt.set(height, format);
  }

  const bestCombinedAt = new Map();
  for (const format of formats) {
    if (!format.vcodec || !String(format.vcodec).startsWith("avc1")) continue;
    if (!format.acodec || format.acodec === "none") continue;
    const combinedLanguage = audioLanguageOf(format);
    if (!isEnglishLanguage(combinedLanguage) && !(combinedLanguage === "" && videoIsEnglish)) continue;
    const height = heightOf(format);
    if (height <= 0 || height > MAX_HEIGHT) continue;
    const current = bestCombinedAt.get(height);
    if (!current || videoPreference(format) > videoPreference(current)) bestCombinedAt.set(height, format);
  }

  const heights = Array.from(new Set([...bestVideoAt.keys(), ...bestCombinedAt.keys()])).sort((a, b) => b - a);
  const candidates = [];
  for (const height of heights) {
    const video = bestVideoAt.get(height);
    const combined = bestCombinedAt.get(height);
    // Prefer H.264 + M4A, because browsers can preview it everywhere and
    // ffmpeg.wasm handles it reliably.
    if (video && audio) {
      const videoBytes = estimateFormatBytes(video, duration);
      const total = videoBytes !== null && audioBytes !== null ? videoBytes + audioBytes : null;
      candidates.push({
        selector: `${video.format_id}+${audio.format_id}`,
        kind: "merge",
        height,
        width: Math.round(Number(video.width) || (height * 16) / 9),
        estimatedBytes: total,
        fits: total === null ? true : total <= budget,
        avc: String(video.vcodec || "").startsWith("avc1"),
        audioLanguage,
      });
    }
    if (combined) {
      const total = estimateFormatBytes(combined, duration);
      candidates.push({
        selector: combined.format_id,
        kind: "combined",
        height,
        width: Math.round(Number(combined.width) || (height * 16) / 9),
        estimatedBytes: total,
        fits: total === null ? true : total <= budget,
        avc: String(combined.vcodec || "").startsWith("avc1"),
        audioLanguage: audioLanguageOf(combined) || String(videoLanguage ?? "").trim() || "en",
      });
    }
  }
  if (candidates.length === 0) return null;

  const fitting = candidates.filter((candidate) => candidate.fits);
  const chosen =
    fitting[0] ??
    candidates.slice().sort((a, b) => a.height - b.height)[0] ??
    null;
  if (!chosen) return null;
  return {
    selector: chosen.selector,
    kind: chosen.kind,
    height: chosen.height,
    width: chosen.width,
    estimatedBytes:
      chosen.estimatedBytes !== null && chosen.estimatedBytes <= MAX_VIDEO_BYTES
        ? Math.round(chosen.estimatedBytes)
        : null,
    audioLanguage: chosen.audioLanguage,
  };
}

function pickVttUrl(list) {
  if (!Array.isArray(list)) return null;
  const usable = list.filter((item) => item && typeof item.url === "string" && item.url.startsWith("https://"));
  const vtt = usable.find(
    (item) => item.ext === "vtt" && !item.url.includes("manifest.googlevideo.com") && item.url.includes("fmt=vtt"),
  );
  if (vtt) return vtt.url;
  const timedText = usable.find((item) => item.url.includes("www.youtube.com/api/timedtext") && !item.url.includes("manifest.googlevideo.com"));
  if (timedText) {
    try {
      const parsed = new URL(timedText.url);
      parsed.searchParams.set("fmt", "vtt");
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

function isEnglishLanguage(lang) {
  return /^en(?:[-_]|$)/i.test(String(lang).trim());
}

function buildSubtitleTracks(raw, videoId) {
  const manual = raw.subtitles && typeof raw.subtitles === "object" ? raw.subtitles : {};
  const auto = raw.automatic_captions && typeof raw.automatic_captions === "object" ? raw.automatic_captions : {};
  const upstream = new Map();
  const entries = [];

  for (const [lang, list] of Object.entries(manual)) {
    if (!isEnglishLanguage(lang)) continue;
    const url = pickVttUrl(list);
    if (url) entries.push({ lang, autoGenerated: false, upstreamUrl: url });
  }
  const manualOrder = Object.keys(manual).filter(isEnglishLanguage);
  const autoKeys = [
    ...manualOrder.filter((key) => key in auto),
    ...Object.keys(auto).filter((key) => !(key in manual) && isEnglishLanguage(key)),
  ];
  for (const lang of autoKeys) {
    const url = pickVttUrl(auto[lang]);
    if (url) entries.push({ lang, autoGenerated: true, upstreamUrl: url });
  }

  // English only: manual English tracks first, then auto-generated English
  // tracks. Never fall back to another language, so clip captions stay English.
  const ordered = [
    ...entries.filter((entry) => !entry.autoGenerated),
    ...entries.filter((entry) => entry.autoGenerated),
  ].slice(0, 4);

  return {
    tracks: ordered.map((entry) => {
      const key = `${entry.lang}|${entry.autoGenerated ? 1 : 0}`;
      upstream.set(key, entry.upstreamUrl);
      return {
        url: `/api/youtube/subtitles?v=${videoId}&lang=${encodeURIComponent(entry.lang)}&auto=${entry.autoGenerated ? 1 : 0}`,
        code: entry.lang,
        name: languageName(entry.lang),
        autoGenerated: entry.autoGenerated,
      };
    }),
    upstream,
  };
}

function normalizeInfo(raw, videoId) {
  if (!raw || typeof raw !== "object") {
    throw new ApiError(502, "BAD_INFO", "The YouTube server got an unexpected response from YouTube. Try again later.");
  }
  if (raw.is_live === true || raw.live_status === "is_live" || raw.live_status === "is_upcoming") {
    throw new ApiError(422, "LIVE", "Live streams and premieres cannot be clipped. Use a finished YouTube video.");
  }
  const duration = Number(raw.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new ApiError(502, "NO_DURATION", "The YouTube server could not read the length of this video. Try again later, or upload the video file.");
  }
  if (duration < MIN_VIDEO_SECONDS) {
    throw new ApiError(
      422,
      "TOO_SHORT",
      `This YouTube video is ${duration.toFixed(1)} seconds long. Clips must be 15 to 35 seconds, so choose a longer video.`,
    );
  }
  const videoLanguage = String(raw.language ?? "").trim();
  if (!hasEnglishAudio(raw.formats, videoLanguage)) {
    throw new ApiError(
      422,
      "NOT_ENGLISH",
      "CaptionCut could not find an English audio track for this video. It only makes clips from videos whose audio is spoken in English. Try a video with English audio.",
    );
  }
  const stream = selectStream(raw.formats, duration, videoLanguage);
  if (!stream) {
    throw new ApiError(
      502,
      "NO_STREAM",
      "The YouTube server could not get a compatible H.264 MP4 stream for this video. Try again later, or upload the video file.",
    );
  }
  const subtitles = buildSubtitleTracks(raw, videoId);
  const title = String(raw.title ?? "YouTube video").trim() || "YouTube video";
  const uploader = String(raw.uploader ?? raw.channel ?? "").trim();

  return {
    videoId,
    title,
    uploader,
    duration,
    width: stream.width,
    height: stream.height,
    sizeBytes: stream.estimatedBytes,
    audioLanguage: stream.audioLanguage || videoLanguage || "en",
    stream: {
      selector: stream.selector,
      kind: stream.kind,
      height: stream.height,
      width: stream.width,
    },
    subtitles: subtitles.tracks,
    upstreamSubtitles: subtitles.upstream,
    resolvedAt: Date.now(),
  };
}

const infoCache = new Map();
const infoInFlight = new Map();

async function fetchVideoInfo(videoId) {
  await toolsReady;
  if (!ytDlpVersion) {
    const ok = await refreshToolStatus();
    if (!ok) throw missingYtDlpError();
  }
  const cookiesArgs = await getCookiesArgs();
  const args = [
    "--dump-single-json",
    "--skip-download",
    ...commonYtDlpArgs(cookiesArgs),
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
  const result = await runProcess(YT_DLP, args, { timeoutMs: INFO_TIMEOUT_MS, maxStdoutBytes: 64 * 1024 * 1024 });
  if (!result.ok) {
    console.error(`[yt-dlp info ${videoId}]`, lastLines(result.stderr || result.spawnError || "", 4));
    if (result.timedOut) {
      throw new ApiError(504, "TIMEOUT", "The YouTube server took too long to read this video. Try again later, or upload the video file.");
    }
    if (result.notFound) throw missingYtDlpError();
    throw classifyYtDlpError(result.stderr);
  }
  let raw;
  try {
    raw = JSON.parse(result.stdout);
  } catch {
    throw new ApiError(502, "BAD_INFO", "The YouTube server got an unexpected response from YouTube. Try again later.");
  }
  const info = normalizeInfo(raw, videoId);
  infoCache.set(videoId, { info, fetchedAt: Date.now() });
  return info;
}

async function getVideoInfo(videoId, { skipCache = false } = {}) {
  if (!skipCache) {
    const cached = infoCache.get(videoId);
    if (cached && Date.now() - cached.fetchedAt < INFO_TTL_MS) return cached.info;
  }
  const running = infoInFlight.get(videoId);
  if (running) return running;
  const job = fetchVideoInfo(videoId).finally(() => infoInFlight.delete(videoId));
  infoInFlight.set(videoId, job);
  return job;
}

function publicInfo(info) {
  return {
    ok: true,
    source: "server",
    videoId: info.videoId,
    title: info.title,
    uploader: info.uploader,
    duration: info.duration,
    width: info.width,
    height: info.height,
    sizeBytes: info.sizeBytes,
    audioLanguage: info.audioLanguage,
    streamUrl: `/api/youtube/media?v=${info.videoId}`,
    subtitles: info.subtitles,
    maxHeight: MAX_HEIGHT,
  };
}

/* -------------------------------------------------------------------------- */
/* Media cache and preparation                                                */
/* -------------------------------------------------------------------------- */

const prepareLocks = new Map();

function mediaPath(videoId) {
  return path.join(CACHE_DIR, `${videoId}.mp4`);
}

async function fileStat(filePath) {
  try {
    return await stat(filePath);
  } catch {
    return null;
  }
}

function isFreshCacheFile(st, filePath) {
  return Boolean(st && st.isFile() && st.size > 0 && st.size <= MAX_VIDEO_BYTES && filePath.endsWith(".mp4") && Date.now() - st.mtimeMs < CACHE_TTL_MS);
}

async function cleanupParts(videoId) {
  let names;
  try {
    names = await readdir(CACHE_DIR);
  } catch {
    return;
  }
  await Promise.all(
    names
      .filter((name) => name.startsWith(`${videoId}.`) && name !== `${videoId}.mp4`)
      .map((name) => rm(path.join(CACHE_DIR, name), { force: true }).catch(() => undefined)),
  );
}

async function cleanCache({ keepPath = null } = {}) {
  let names;
  try {
    names = await readdir(CACHE_DIR);
  } catch {
    return;
  }
  const now = Date.now();
  const activeIds = [...prepareLocks.keys()];
  const entries = [];
  for (const name of names) {
    if (!/^[A-Za-z0-9_-]{11}\./.test(name)) continue;
    const filePath = path.join(CACHE_DIR, name);
    // Never remove temporary files of a download that is still running. The
    // cleanup timer runs every 5 minutes and yt-dlp keeps its .part and
    // per-format files in the cache folder until the merge finishes.
    if (filePath !== keepPath && activeIds.some((id) => name.startsWith(`${id}.`))) continue;
    const st = await fileStat(filePath);
    if (!st || !st.isFile()) continue;
    const isFinal = name.endsWith(".mp4") && !/\.(temp|part)\.mp4$/.test(name);
    if (filePath !== keepPath) {
      const expired = now - st.mtimeMs > CACHE_TTL_MS;
      const staleTemp = !isFinal && now - st.mtimeMs > PREPARE_TIMEOUT_MS + 60_000;
      if (expired || staleTemp) {
        await rm(filePath, { force: true }).catch(() => undefined);
        continue;
      }
    }
    entries.push({ filePath, size: st.size, mtimeMs: st.mtimeMs });
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let total = 0;
  for (const entry of entries) {
    total += entry.size;
    if (total > MAX_CACHE_BYTES && entry.filePath !== keepPath) {
      await rm(entry.filePath, { force: true }).catch(() => undefined);
    }
  }
}

// Small free containers have little disk. Before a download, remove older
// cached videos while the new one (video stream + audio stream + merged file,
// about 2.2 times its size) would not fit in YT_MAX_CACHE_MB.
async function makeRoomForDownload(estimatedBytes, keepPath) {
  const needed = Math.round((estimatedBytes || 0) * 2.2) + 16 * 1024 * 1024;
  let names;
  try {
    names = await readdir(CACHE_DIR);
  } catch {
    return;
  }
  const activeIds = [...prepareLocks.keys()];
  const others = [];
  let total = 0;
  for (const name of names) {
    if (!/^[A-Za-z0-9_-]{11}\./.test(name)) continue;
    if (activeIds.some((id) => name.startsWith(`${id}.`))) continue;
    const filePath = path.join(CACHE_DIR, name);
    const st = await fileStat(filePath);
    if (!st || !st.isFile()) continue;
    total += st.size;
    if (filePath !== keepPath) others.push({ filePath, size: st.size, mtimeMs: st.mtimeMs });
  }
  others.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const entry of others) {
    if (total + needed <= MAX_CACHE_BYTES) break;
    await rm(entry.filePath, { force: true }).catch(() => undefined);
    total -= entry.size;
  }
}

async function prepareMedia(videoId) {
  if (prepareLocks.has(videoId)) return prepareLocks.get(videoId);
  const job = (async () => {
    await mkdir(CACHE_DIR, { recursive: true });
    const target = mediaPath(videoId);
    const cached = await fileStat(target);
    if (isFreshCacheFile(cached, target)) {
      await utimes(target, new Date(), new Date()).catch(() => undefined);
      return { filePath: target, size: cached.size };
    }
    await rm(target, { force: true }).catch(() => undefined);
    await cleanupParts(videoId);

    const info = await getVideoInfo(videoId);
    await makeRoomForDownload(info.sizeBytes || 0, target);
    const cookiesArgs = await getCookiesArgs();
    const args = [
      "--no-progress",
      "--force-overwrites",
      "-f",
      info.stream.selector,
      "--merge-output-format",
      "mp4",
      "-o",
      target,
      ...commonYtDlpArgs(cookiesArgs),
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
    console.log(
      `[media ${videoId}] yt-dlp -f ${info.stream.selector} -> ${info.stream.height}p (${info.stream.kind}, audio ${info.audioLanguage || "en"})`,
    );
    const result = await runProcess(YT_DLP, args, { timeoutMs: PREPARE_TIMEOUT_MS, maxStdoutBytes: 2 * 1024 * 1024 });
    if (!result.ok) {
      console.error(`[yt-dlp media ${videoId}]`, lastLines(result.stderr || result.spawnError || "", 5));
      await cleanupParts(videoId);
      if (result.timedOut) {
        throw new ApiError(504, "TIMEOUT", "The server took too long to fetch this video. Try again later, or upload the video file.");
      }
      if (result.notFound) throw missingYtDlpError();
      throw classifyYtDlpError(result.stderr);
    }
    const st = await fileStat(target);
    if (!st || !st.isFile() || st.size === 0) {
      await cleanupParts(videoId);
      const stderr = result.stderr || result.stdout;
      if (/Requested format|ffmpeg|ffprobe|not found/i.test(stderr)) {
        throw new ApiError(
          502,
          "MERGE_FAILED",
          "The YouTube server could not merge the video and audio. Make sure ffmpeg is installed on the server, then try again.",
        );
      }
      throw new ApiError(502, "NO_FILE", "The YouTube server did not get a video file from YouTube. Try again later, or upload the video file.");
    }
    if (st.size > MAX_VIDEO_BYTES) {
      await rm(target, { force: true }).catch(() => undefined);
      await cleanupParts(videoId);
      throw new ApiError(
        413,
        "TOO_LARGE",
        `This YouTube video is ${formatBytes(st.size)} at ${info.stream.height}p. Keep videos under 500 MB so the browser editor has enough memory. Try a shorter video, or lower YT_MAX_HEIGHT on the server.`,
      );
    }
    await cleanupParts(videoId);
    await cleanCache({ keepPath: target });
    console.log(`[media ${videoId}] ready: ${formatBytes(st.size)} at ${info.stream.height}p`);
    return { filePath: target, size: st.size };
  })().finally(() => {
    prepareLocks.delete(videoId);
  });
  prepareLocks.set(videoId, job);
  return job;
}

/* -------------------------------------------------------------------------- */
/* HTTP helpers                                                               */
/* -------------------------------------------------------------------------- */

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    Vary: "Origin",
  };
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...corsHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

function sendError(res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof ApiError) {
    sendJson(res, error.status, { ok: false, code: error.code, message: error.message });
    return;
  }
  console.error("[server error]", error);
  sendJson(res, 500, { ok: false, code: "INTERNAL", message: "The YouTube server had an internal error. Try again later." });
}

function requireGetOrHead(req, res) {
  if (req.method === "GET" || req.method === "HEAD") return true;
  res.setHeader("Allow", "GET, HEAD, OPTIONS");
  sendJson(res, 405, { ok: false, code: "METHOD", message: "Use GET for this endpoint." });
  return false;
}

function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!match) return "invalid";
  const [, startText, endText] = match;
  if (!startText && !endText) return "invalid";
  if (!startText) {
    const suffix = Number(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startText);
  let end = endText ? Number(endText) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  end = Math.min(end, size - 1);
  return { start, end };
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/* -------------------------------------------------------------------------- */
/* Route handlers                                                             */
/* -------------------------------------------------------------------------- */

async function handleHealth(_req, res) {
  await toolsReady;
  if (!ytDlpVersion) await refreshToolStatus();
  const ok = Boolean(ytDlpVersion);
  sendJson(res, ok ? 200 : 503, {
    ok,
    service: "captioncut-youtube",
    ytDlp: ytDlpVersion,
    ffmpeg: ffmpegAvailable,
    maxHeight: MAX_HEIGHT,
    maxVideoMB: Math.round(MAX_VIDEO_BYTES / 1024 / 1024),
    // Presence only: tells you whether the cookie variables reached the container.
    cookies: Boolean(
      readChunkedCookieEnv().trim() ||
        process.env.YT_COOKIES_FILE ||
        (process.env.YT_COOKIES_URL && process.env.YT_COOKIES_URL.trim()),
    ),
  });
}

async function handleInfo(req, res, url) {
  if (!requireGetOrHead(req, res)) return;
  const videoId = url.searchParams.get("v") || "";
  if (!ID_PATTERN.test(videoId)) {
    throw new ApiError(400, "BAD_ID", "That is not a valid YouTube video ID.");
  }
  const info = await getVideoInfo(videoId);
  sendJson(res, 200, publicInfo(info));
}

async function handleSubtitles(req, res, url) {
  if (!requireGetOrHead(req, res)) return;
  const videoId = url.searchParams.get("v") || "";
  const lang = url.searchParams.get("lang") || "";
  const auto = url.searchParams.get("auto") === "1";
  if (!ID_PATTERN.test(videoId) || !/^[A-Za-z0-9_-]{1,24}$/.test(lang)) {
    throw new ApiError(400, "BAD_REQUEST", "That caption request is not valid.");
  }
  const info = await getVideoInfo(videoId);
  const upstreamUrl = info.upstreamSubtitles.get(`${lang}|${auto ? 1 : 0}`);
  if (!upstreamUrl) throw new ApiError(404, "NO_CAPTION", "This caption track is not available.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(502, "CAPTION_FAILED", "The server could not fetch this caption track from YouTube. Try again later.");
  } finally {
    clearTimeout(timer);
  }
  if (!upstream.ok) {
    throw new ApiError(502, "CAPTION_FAILED", "The server could not fetch this caption track from YouTube. Try again later.");
  }
  const text = await upstream.text();
  if (!text.trim()) {
    throw new ApiError(502, "CAPTION_FAILED", "YouTube sent an empty caption track.");
  }
  res.writeHead(200, {
    ...corsHeaders(),
    "Content-Type": "text/vtt; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : text);
}

async function handleMedia(req, res, url) {
  if (!requireGetOrHead(req, res)) return;
  const videoId = url.searchParams.get("v") || "";
  if (!ID_PATTERN.test(videoId)) {
    throw new ApiError(400, "BAD_ID", "That is not a valid YouTube video ID.");
  }
  const media = await prepareMedia(videoId);
  const size = media.size;
  const range = parseRange(req.headers.range, size);
  if (range === "invalid") {
    res.writeHead(416, {
      ...corsHeaders(),
      "Content-Range": `bytes */${size}`,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end("Requested range not satisfiable");
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const length = end - start + 1;
  const headers = {
    ...corsHeaders(),
    "Content-Type": "video/mp4",
    "Content-Length": length,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `inline; filename="youtube-${videoId}.mp4"`,
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(media.filePath, { start, end });
  stream.on("error", (error) => {
    console.error(`[media ${videoId}] read error`, error?.message ?? error);
    res.destroy();
  });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

async function handleStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad path");
    return;
  }
  if (pathname.includes("\0")) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad path");
    return;
  }

  const isAsset = pathname.startsWith("/assets/");
  const relative = pathname === "/" ? "/index.html" : pathname;
  let filePath = path.resolve(DIST_DIR, `.${relative}`);
  if (filePath !== DIST_DIR && !filePath.startsWith(`${DIST_DIR}${path.sep}`)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  let fileInfo = await fileStat(filePath);
  if (!fileInfo || !fileInfo.isFile()) {
    if (path.extname(pathname)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    filePath = path.join(DIST_DIR, "index.html");
    fileInfo = await fileStat(filePath);
    if (!fileInfo || !fileInfo.isFile()) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("CaptionCut is not built yet. Run npm run build first, then reload this page.");
      return;
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME_TYPES[ext] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": fileInfo.size,
    "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }
  if (url.pathname === "/api/health") {
    await handleHealth(req, res);
    return;
  }
  if (url.pathname === "/api/youtube/info") {
    await handleInfo(req, res, url);
    return;
  }
  if (url.pathname === "/api/youtube/subtitles") {
    await handleSubtitles(req, res, url);
    return;
  }
  if (url.pathname === "/api/youtube/media") {
    await handleMedia(req, res, url);
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    throw new ApiError(404, "NOT_FOUND", "That API route does not exist.");
  }
  await handleStatic(req, res, url);
}

const server = createServer((req, res) => {
  const started = Date.now();
  res.on("finish", () => {
    const url = req.url || "/";
    if (url.startsWith("/api/") || res.statusCode >= 400) {
      console.log(`${req.method} ${url.split("?")[0]} -> ${res.statusCode} (${Date.now() - started} ms)`);
    }
  });
  handleRequest(req, res).catch((error) => {
    if (error instanceof ApiError && error.status >= 500) {
      console.error(`[api] ${req.method} ${(req.url || "").split("?")[0]}: ${error.code} - ${error.message}`);
    }
    sendError(res, error);
  });
});

server.requestTimeout = 0;
server.headersTimeout = 65_000;
server.keepAliveTimeout = 65_000;

await mkdir(CACHE_DIR, { recursive: true }).catch((error) => {
  console.error(`[startup] Could not create cache folder ${CACHE_DIR}: ${error?.message ?? error}`);
});
void cleanCache();

const cleanupTimer = setInterval(() => {
  void cleanCache();
}, 5 * 60_000);
cleanupTimer.unref?.();

server.listen(PORT, HOST, () => {
  console.log(`CaptionCut server listening on http://${HOST}:${PORT}`);
  console.log(`App folder: ${DIST_DIR}`);
  console.log(`Cache folder: ${CACHE_DIR}`);
  void toolsReady;
});
