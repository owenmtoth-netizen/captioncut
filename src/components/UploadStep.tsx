import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import type { VideoMeta } from "../types";
import { formatBytes, formatClock } from "../lib/format";
import { MAX_VIDEO_BYTES, MIN_VIDEO_SECONDS, getLargeVideoWarning } from "../lib/video";
import { checkYouTubeServer, extractYouTubeId, loadYouTubeVideo, type YouTubeProgress } from "../lib/youtube";
import { Icon, type IconName } from "./Icon";

type UploadStepProps = {
  video: VideoMeta | null;
  onVideoReady: (meta: VideoMeta) => void;
  onContinue: () => void;
};

type ProbeResult = { duration: number; width: number; height: number };
type SourceTab = "file" | "youtube";

function probeVideo(url: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const element = document.createElement("video");
    element.preload = "metadata";
    element.muted = true;
    element.playsInline = true;

    const cleanup = () => {
      window.clearTimeout(timer);
      element.onloadedmetadata = null;
      element.onerror = null;
      element.removeAttribute("src");
      try {
        element.load();
      } catch {
        // Nothing else to release for a detached video element.
      }
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Reading this video took too long. Try a smaller MP4 file."));
    }, 30000);

    element.onloadedmetadata = () => {
      const duration = element.duration;
      const width = element.videoWidth;
      const height = element.videoHeight;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0 || width <= 0 || height <= 0) {
        reject(new Error("Your browser could not read the length or size of this video. Try an MP4 (H.264) or WebM file."));
        return;
      }
      resolve({ duration, width, height });
    };

    element.onerror = () => {
      cleanup();
      reject(
        new Error(
          "Your browser could not open this video. Try an MP4 with H.264 video, or a WebM file. Other formats may need to be converted first.",
        ),
      );
    };

    element.src = url;
  });
}

const HOW_IT_WORKS: Array<{ icon: IconName; title: string; text: string }> = [
  {
    icon: "link",
    title: "Add a video",
    text: "Paste a YouTube link, or drop in an MP4 or WebM. Uploaded files never leave your device.",
  },
  {
    icon: "sparkles",
    title: "Pick your clips",
    text: "Say what to look for, or split into 3, 10, 20 or 30 clips. Captions are easy to edit.",
  },
  { icon: "type", title: "Pick a font", text: "Choose from 8 bundled fonts, colours, outlines and boxes." },
  {
    icon: "download",
    title: "Render & post",
    text: "Download MP4s one by one, or get every rendered clip in one ZIP file. Posting steps are included.",
  },
];

export function UploadStep({ video, onVideoReady, onContinue }: UploadStepProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const youtubeAbortRef = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceTab, setSourceTab] = useState<SourceTab>("file");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [youtubeLoading, setYoutubeLoading] = useState(false);
  const [youtubeProgress, setYoutubeProgress] = useState<YouTubeProgress | null>(null);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [serverReady, setServerReady] = useState<boolean | null>(null);

  const warnText = video ? getLargeVideoWarning(video) : null;
  const busy = checking || youtubeLoading;

  useEffect(() => {
    return () => youtubeAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    let alive = true;
    void checkYouTubeServer().then((ready) => {
      if (alive) setServerReady(ready);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function acceptFile(file: File) {
    setError(null);
    if (!file) return;
    if (file.size === 0) {
      setError("That file is empty. Choose a video file with picture and sound.");
      return;
    }
    const looksLikeVideo = file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(file.name);
    if (!looksLikeVideo) {
      setError("That file does not look like a video. Choose an MP4, MOV, WebM or M4V file.");
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setError(
        `This file is ${formatBytes(file.size)}. Keep videos under 500 MB so the browser editor has enough memory. Trim or compress the video first, then try again.`,
      );
      return;
    }

    setChecking(true);
    const url = URL.createObjectURL(file);
    try {
      const info = await probeVideo(url);
      if (info.duration < MIN_VIDEO_SECONDS) {
        throw new Error(
          `This video is ${info.duration.toFixed(1)} seconds long. Clips must be 15 to 35 seconds, so choose a video that is at least 15 seconds long.`,
        );
      }
      onVideoReady({
        file,
        url,
        name: file.name,
        width: info.width,
        height: info.height,
        duration: info.duration,
        size: file.size,
      });
    } catch (caught) {
      URL.revokeObjectURL(url);
      setError(caught instanceof Error ? caught.message : "This video could not be opened. Try another MP4 or WebM file.");
    } finally {
      setChecking(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleYouTubeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setYoutubeError(null);
    const videoId = extractYouTubeId(youtubeUrl);
    if (!videoId) {
      setYoutubeError(
        "That link does not point to a single YouTube video. Paste a watch, youtu.be, Shorts or live link, or switch to Upload a file.",
      );
      return;
    }

    const controller = new AbortController();
    youtubeAbortRef.current = controller;
    setYoutubeLoading(true);
    setYoutubeProgress({ label: "Starting the YouTube loader…" });

    let objectUrl: string | null = null;
    let loadedResult: Awaited<ReturnType<typeof loadYouTubeVideo>> | null = null;
    let info: ProbeResult | null = null;
    let lastError: unknown = null;

    try {
      // A relay can rarely send a cut-off or damaged file. Try once more only
      // when the relay delivered a file and this browser could not open it.
      for (let attempt = 0; attempt < 2 && info === null; attempt += 1) {
        let loaded: Awaited<ReturnType<typeof loadYouTubeVideo>> | null = null;
        let candidateUrl: string | null = null;
        try {
          if (attempt > 0) {
            setYoutubeProgress({ label: "The YouTube loader sent a file this browser could not open. Trying again…" });
          }
          loaded = await loadYouTubeVideo(videoId, {
            signal: controller.signal,
            onProgress: setYoutubeProgress,
          });
          candidateUrl = URL.createObjectURL(loaded.file);
          const probed = await probeVideo(candidateUrl);
          loadedResult = loaded;
          objectUrl = candidateUrl;
          candidateUrl = null;
          info = probed;
        } catch (caught) {
          if (candidateUrl) URL.revokeObjectURL(candidateUrl);
          if (caught instanceof DOMException && caught.name === "AbortError") throw caught;
          lastError = caught;
          // Relay failures are final; only a bad downloaded file gets a retry.
          if (!loaded) break;
        }
      }

      if (!info || !loadedResult || !objectUrl) {
        if (lastError instanceof Error && /could not open this video|took too long/i.test(lastError.message)) {
          throw new Error(
            "The YouTube loader sent a video file that this browser could not open. Try again, or upload the video file instead.",
          );
        }
        throw lastError instanceof Error
          ? lastError
          : new Error("This YouTube link could not be loaded. Try again, or upload the video file instead.");
      }

      if (info.duration < MIN_VIDEO_SECONDS) {
        throw new Error(
          `This video is ${info.duration.toFixed(1)} seconds long. Clips must be 15 to 35 seconds, so choose a longer video.`,
        );
      }
      onVideoReady({
        file: loadedResult.file,
        url: objectUrl,
        name: loadedResult.file.name,
        width: info.width,
        height: info.height,
        duration: info.duration,
        size: loadedResult.file.size,
        youtube: loadedResult.youtube,
      });
      objectUrl = null;
      setYoutubeUrl("");
      setYoutubeProgress(null);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") {
        // The user cancelled the load; no error message is needed.
      } else {
        setYoutubeError(caught instanceof Error ? caught.message : "This YouTube link could not be loaded. Try again, or upload the video file instead.");
      }
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setYoutubeLoading(false);
      setYoutubeProgress(null);
      youtubeAbortRef.current = null;
    }
  }

  function cancelYouTube() {
    youtubeAbortRef.current?.abort();
  }

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void acceptFile(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (checking || youtubeLoading) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void acceptFile(file);
  };

  const openPicker = () => {
    if (!checking && !youtubeLoading) fileInputRef.current?.click();
  };

  const onDropzoneKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openPicker();
    }
  };

  const progressPercent = typeof youtubeProgress?.percent === "number" ? youtubeProgress.percent : null;

  return (
    <div className="upload-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">
            <Icon name="sparkles" size={16} />
            Free video clipper · No account needed
          </p>
          <h1>
            Long videos in.
            <br />
            <span className="accent-text">Captioned clips out.</span>
          </h1>
          <p className="hero-lead">
            Paste a YouTube link or upload your own video. Turn it into 3, 10, 20 or 30 captioned clips, say what to look
            for, and download every clip from one layout. Pick a font, download ready-to-post MP4s, and share them on
            TikTok, Instagram Reels or YouTube Shorts.
          </p>
          <ul className="hero-points">
            <li>
              <Icon name="check" size={17} /> Paste a YouTube link or upload a file
            </li>
            <li>
              <Icon name="check" size={17} /> Make 3 to 30 captioned clips
            </li>
            <li>
              <Icon name="check" size={17} /> No sign-up, no cost, no paid API
            </li>
          </ul>
        </div>

        <div className="hero-card card">
          {video && (
            <div className="current-video" data-testid="current-video">
              <div className="current-video-thumb-wrap">
                <video className="current-video-thumb" src={video.url} muted playsInline preload="metadata" />
                <span className="duration-pill">{formatClock(video.duration)}</span>
              </div>
              <div className="current-video-copy">
                <span className="status-tag">
                  <Icon name="check" size={14} /> {video.youtube ? "YouTube video ready" : "Video ready"}
                </span>
                <strong title={video.youtube?.title ?? video.name}>{video.youtube?.title ?? video.name}</strong>
                <span className="muted-small">
                  {video.youtube
                    ? `YouTube link · ${
                        video.youtube.transcript.length > 0
                          ? `${video.youtube.transcript.length} transcript lines`
                          : "no transcript"
                      } · `
                    : ""}
                  {formatClock(video.duration)} · {video.width}×{video.height} · {formatBytes(video.size)}
                </span>
                <button type="button" className="btn primary" onClick={onContinue} data-testid="continue-current-video">
                  Continue editing <Icon name="arrowRight" size={18} />
                </button>
              </div>
            </div>
          )}

          <div className="source-tabs" role="tablist" aria-label="Choose a video source">
            <button
              type="button"
              role="tab"
              id="source-tab-file"
              aria-selected={sourceTab === "file"}
              aria-controls="source-panel-file"
              className={`source-tab${sourceTab === "file" ? " is-active" : ""}`}
              onClick={() => setSourceTab("file")}
              disabled={busy}
              data-testid="source-tab-file"
            >
              <Icon name="upload" size={17} /> Upload a file
            </button>
            <button
              type="button"
              role="tab"
              id="source-tab-youtube"
              aria-selected={sourceTab === "youtube"}
              aria-controls="source-panel-youtube"
              className={`source-tab${sourceTab === "youtube" ? " is-active" : ""}`}
              onClick={() => setSourceTab("youtube")}
              disabled={busy}
              data-testid="source-tab-youtube"
            >
              <Icon name="link" size={17} /> Paste YouTube link
            </button>
          </div>

          {sourceTab === "file" && (
            <div role="tabpanel" id="source-panel-file" aria-labelledby="source-tab-file">
              <input
                ref={fileInputRef}
                id="video-file"
                className="visually-hidden"
                type="file"
                accept="video/*,.mp4,.m4v,.mov,.webm,.mkv"
                onChange={onInputChange}
                data-testid="file-input"
                tabIndex={-1}
              />

              <div
                className={`dropzone${dragOver ? " is-dragover" : ""}${video ? " is-compact" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                onClick={openPicker}
                onKeyDown={onDropzoneKey}
                role="button"
                tabIndex={0}
                aria-label={video ? "Choose a new video to replace the current one" : "Choose a video file"}
                aria-busy={checking}
                data-testid="dropzone"
              >
                <div className="dropzone-icon">
                  <Icon name={checking ? "refresh" : "upload"} size={28} className={checking ? "spin" : undefined} />
                </div>
                <h2>{checking ? "Reading your video…" : video ? "Replace with another video" : "Drop your video here"}</h2>
                <p>
                  {checking ? (
                    "Checking the length and shape."
                  ) : (
                    <>
                      or <span className="link-text">choose a file</span> from your device
                    </>
                  )}
                </p>
                <p className="dropzone-meta">MP4 or WebM works best · Up to 500 MB · At least 15 seconds long</p>
              </div>

              {error && (
                <div className="inline-message is-error" role="alert" data-testid="upload-error">
                  <Icon name="alert" size={18} />
                  <span>{error}</span>
                </div>
              )}

              <p className="privacy-line">
                <Icon name="shield" size={16} />
                Your video stays on your device. It is never sent to a server.
              </p>
            </div>
          )}

          {sourceTab === "youtube" && (
            <div role="tabpanel" id="source-panel-youtube" aria-labelledby="source-tab-youtube">
              <form className="youtube-form" onSubmit={(event) => void handleYouTubeSubmit(event)}>
                <label className="field-label" htmlFor="youtube-url">
                  YouTube video link
                </label>
                <div className="url-row">
                  <input
                    id="youtube-url"
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://www.youtube.com/watch?v=…"
                    value={youtubeUrl}
                    onChange={(event) => {
                      setYoutubeUrl(event.target.value);
                      if (youtubeError) setYoutubeError(null);
                    }}
                    disabled={youtubeLoading}
                    data-testid="youtube-url"
                  />
                  <button
                    type="submit"
                    className="btn primary"
                    disabled={busy}
                    data-testid="youtube-load-button"
                  >
                    <Icon name={youtubeLoading ? "refresh" : "link"} size={18} className={youtubeLoading ? "spin" : undefined} />
                    {youtubeLoading ? "Loading…" : "Load video"}
                  </button>
                </div>
                <p className="hint">
                  Paste a regular YouTube link, a youtu.be link, or a Shorts link. One video at a time.
                </p>
              </form>

              {youtubeLoading && youtubeProgress && (
                <div className="progress-panel youtube-progress" role="status" aria-live="polite" data-testid="youtube-progress">
                  <div className="progress-head">
                    <span>Loading from YouTube</span>
                    {progressPercent !== null && <strong>{progressPercent}%</strong>}
                  </div>
                  <div
                    className={`progress-track${progressPercent === null ? " is-indeterminate" : ""}`}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent ?? undefined}
                    aria-label="YouTube loading progress"
                  >
                    <div
                      className="progress-fill"
                      style={progressPercent !== null ? { width: `${Math.max(2, Math.min(100, progressPercent))}%` } : undefined}
                    />
                  </div>
                  <div className="progress-foot">
                    <span data-testid="youtube-progress-label">{youtubeProgress.label}</span>
                    <button type="button" className="btn secondary small" onClick={cancelYouTube} data-testid="cancel-youtube-button">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {youtubeError && (
                <div className="inline-message is-error" role="alert" data-testid="youtube-error">
                  <Icon name="alert" size={18} />
                  <span>{youtubeError}</span>
                </div>
              )}

              <p
                className="relay-note"
                data-testid="youtube-server-note"
                data-server={serverReady === true ? "connected" : serverReady === false ? "missing" : "checking"}
              >
                <Icon name="info" size={17} />
                {serverReady === true ? (
                  <span>
                    <strong>The CaptionCut YouTube server is connected.</strong> It fetches the video and captions with
                    yt-dlp. It uses an English audio track and English captions, then sends one MP4 to your browser.
                    Only the YouTube link goes to the server; clipping and
                    rendering stay on this device. YouTube can still block the server: if a link fails, try again later
                    or upload your own copy. Use videos you own or have permission to clip.
                  </span>
                ) : serverReady === false ? (
                  <span>
                    No YouTube server is connected, so CaptionCut asks free public relays to fetch the video and its
                    captions. A relay can see the link. These relays are run by volunteers: they can be slow or offline,
                    and YouTube blocks many of them. Use videos you own or have permission to clip. If a link fails,
                    download your own copy and use <strong>Upload a file</strong>.
                  </span>
                ) : (
                  <span>Checking whether the CaptionCut YouTube server is connected…</span>
                )}
              </p>
            </div>
          )}

          {warnText && (
            <div className="inline-message is-warning" role="status">
              <Icon name="alert" size={18} />
              <span>{warnText}</span>
            </div>
          )}
        </div>
      </section>

      <section className="how-section" aria-labelledby="how-heading">
        <div className="section-heading">
          <p className="eyebrow">How it works</p>
          <h2 id="how-heading">Four simple steps. No timeline puzzles.</h2>
        </div>
        <ol className="how-grid">
          {HOW_IT_WORKS.map((item, index) => (
            <li key={item.title} className="how-card card">
              <div className="how-top">
                <span className="how-icon">
                  <Icon name={item.icon} size={22} />
                </span>
                <span className="how-number">0{index + 1}</span>
              </div>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="info-grid" aria-label="Good to know">
        <div className="info-card card">
          <div className="info-icon">
            <Icon name="captions" size={22} />
          </div>
          <div>
            <h3>Captions you control</h3>
            <p>
              CaptionCut does not listen to your video and does not use speech recognition. For a YouTube link with
              captions, the transcript gives the words and timing when you use “Find the best moments” or search it for
              words. For any video, you can
              paste or type a script, and the app splits it into short captions and spreads them across the clip. Then you
              can edit any caption or time by hand. This works reliably in every browser and needs no model download.
            </p>
          </div>
        </div>
        <div className="info-card card">
          <div className="info-icon">
            <Icon name="shield" size={22} />
          </div>
          <div>
            <h3>Free by design. Yours to keep.</h3>
            <p>
              Clipping, caption burn-in and MP4 encoding run on your own device with ffmpeg.wasm. There are no accounts,
              paid APIs or API keys. Uploaded files never leave your device. A YouTube link goes to the connected
              CaptionCut YouTube server or to a free public relay, so that helper can see the link; the video is then
              edited on your device. A file only leaves your device when you download it or choose to share it.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
