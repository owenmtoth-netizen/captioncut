import { FFmpeg } from "@ffmpeg/ffmpeg";
import type { CaptionFont, CaptionStyle, Clip, EngineLoadProgress, OutputSpec, RenderProgress, VideoMeta } from "../types";
import { buildRenderPlan } from "./renderPlan";
import { clamp, formatBytes } from "./format";

export type RenderClipInput = {
  meta: VideoMeta;
  clip: Clip;
  clipDuration: number;
  style: CaptionStyle;
  font: CaptionFont;
  output: OutputSpec;
  onProgress: (progress: RenderProgress) => void;
};

async function fetchWithProgress(
  url: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error(`Could not download the video engine file ${url}. Check your connection and reload the page.`);
  }
  if (!response.ok) {
    throw new Error(`Could not download the video engine file (HTTP ${response.status}). Reload the page and try again.`);
  }

  const total = Number(response.headers.get("content-length") || 0);
  if (!response.body || !total) {
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    onProgress(bytes.byteLength, bytes.byteLength);
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
  }
  const result = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readFileWithProgress(file: File, onProgress: (ratio: number, loaded: number) => void): Promise<Uint8Array> {
  if (!file.stream) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    onProgress(1, bytes.byteLength);
    return bytes;
  }

  const reader = file.stream().getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(file.size > 0 ? loaded / file.size : 1, loaded);
    }
  }
  const result = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Owns one ffmpeg.wasm worker. The worker loads its core, wasm engine and
 * class worker from the site's own /vendor/ffmpeg files, so there is no CDN
 * dependency at runtime.
 */
export class VideoEngine {
  private ffmpeg = new FFmpeg();
  private loaded = false;
  private inputFile: File | null = null;
  private hasAudio = true;
  private fontInFs: string | null = null;
  private fontCache = new Map<string, Uint8Array>();
  private logs: string[] = [];
  private progressCallback: ((ratio: number) => void) | null = null;

  constructor() {
    this.ffmpeg.on("log", ({ message }) => {
      this.logs.push(message);
      if (this.logs.length > 600) this.logs.shift();
    });
    this.ffmpeg.on("progress", ({ progress }) => {
      if (this.progressCallback) this.progressCallback(Number.isFinite(progress) ? progress : 0);
    });
  }

  /** Download (once) and start the single-thread ffmpeg.wasm core. */
  async ensureLoaded(onProgress: (progress: EngineLoadProgress) => void): Promise<void> {
    if (this.loaded) return;

    const coreUrl = new URL("vendor/ffmpeg/ffmpeg-core.js", document.baseURI).href;
    const wasmUrl = new URL("vendor/ffmpeg/ffmpeg-core.wasm", document.baseURI).href;
    const workerUrl = new URL("vendor/ffmpeg/worker.js", document.baseURI).href;

    try {
      onProgress({ percent: 0, label: "Loading the video engine (JavaScript)…" });
      const coreBytes = await fetchWithProgress(coreUrl, (loaded, total) => {
        onProgress({
          percent: Math.round((loaded / Math.max(total, 1)) * 8),
          label: `Loading the video engine (${formatBytes(loaded)} of ${formatBytes(total)})…`,
        });
      });

      const wasmBytes = await fetchWithProgress(wasmUrl, (loaded, total) => {
        onProgress({
          percent: 8 + Math.round((loaded / Math.max(total, 1)) * 86),
          label: `Loading the video engine (${formatBytes(loaded)} of ${formatBytes(total)})…`,
        });
      });

      onProgress({ percent: 95, label: "Starting the video engine…" });
      const coreBlobUrl = URL.createObjectURL(new Blob([coreBytes as BlobPart], { type: "text/javascript" }));
      const wasmBlobUrl = URL.createObjectURL(new Blob([wasmBytes as BlobPart], { type: "application/wasm" }));
      try {
        await this.ffmpeg.load({ coreURL: coreBlobUrl, wasmURL: wasmBlobUrl, classWorkerURL: workerUrl });
      } finally {
        URL.revokeObjectURL(coreBlobUrl);
        URL.revokeObjectURL(wasmBlobUrl);
      }
      this.loaded = true;
      onProgress({ percent: 100, label: "Video engine ready." });
    } catch (error) {
      // A failed load can leave a half-started worker behind. Start clean next time.
      this.resetAfterFailure();
      if (error instanceof Error && /Could not download|HTTP/.test(error.message)) throw error;
      throw new Error(
        "The video engine could not start. Reload the page and try again. If the problem continues, use a recent version of Chrome, Edge, Firefox or Safari.",
      );
    }
  }

  /** Copy the video into the engine's memory and check whether it has audio. */
  async prepare(file: File, onProgress: (progress: RenderProgress) => void): Promise<void> {
    if (!this.loaded) throw new Error("The video engine is not ready yet.");
    if (this.inputFile === file) return;

    const bytes = await readFileWithProgress(file, (ratio, loaded) => {
      onProgress({
        ratio: ratio * 0.85,
        label: `Loading your video into the editor (${formatBytes(loaded)} of ${formatBytes(file.size)})…`,
      });
    });
    onProgress({ ratio: 0.92, label: "Copying the video into the editor…" });
    await this.ffmpeg.writeFile("input", bytes);

    onProgress({ ratio: 0.96, label: "Checking the video streams…" });
    this.logs = [];
    try {
      await this.ffmpeg.exec(["-hide_banner", "-i", "input"]);
    } catch {
      // ffmpeg returns a non-zero code because there is no output file. The log
      // still contains the stream details we need.
    }
    const log = this.logs.join("\n");
    if (!/Input #0/.test(log)) {
      throw new Error(
        "The video engine could not open this video file. Try an MP4 (H.264) or WebM file, or convert the video first.",
      );
    }
    this.hasAudio = /Stream #\d+:\d+.*Audio:/.test(log);
    this.inputFile = file;
    onProgress({ ratio: 1, label: "Your video is ready." });
  }

  private async ensureFont(font: CaptionFont): Promise<void> {
    if (this.fontInFs === font.id) return;

    let bytes = this.fontCache.get(font.id);
    if (!bytes) {
      const url = new URL(`fonts/${font.file}`, document.baseURI).href;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The bundled font "${font.name}" could not be loaded (HTTP ${response.status}).`);
      bytes = new Uint8Array(await response.arrayBuffer());
      this.fontCache.set(font.id, bytes);
    }
    // Send a copy: the FFmpeg worker takes ownership of the transferred buffer.
    await this.ffmpeg.writeFile("font.ttf", bytes.slice());
    this.fontInFs = font.id;
  }

  /** Render one clip from the loaded video into a standard H.264/AAC MP4. */
  async renderClip(input: RenderClipInput): Promise<{ blob: Blob; width: number; height: number }> {
    if (!this.loaded) throw new Error("The video engine is not ready yet.");
    if (!this.inputFile) throw new Error("No video has been loaded into the editor yet.");

    const { meta, clip, clipDuration, style, font, output, onProgress } = input;
    await this.ensureFont(font);

    const plan = await buildRenderPlan({
      meta,
      clip,
      clipDuration,
      style,
      font,
      output,
      hasAudio: this.hasAudio,
    });

    const textFiles = plan.textFiles;
    await this.deleteIfExists("output.mp4");
    for (const textFile of textFiles) {
      await this.ffmpeg.writeFile(textFile.path, new TextEncoder().encode(textFile.content));
    }

    this.logs = [];
    this.progressCallback = (ratio) => {
      onProgress({ ratio: clamp(ratio, 0, 0.98), label: "Encoding video and burning in captions…" });
    };

    let exitCode = 1;
    try {
      exitCode = await this.ffmpeg.exec(plan.args);
    } catch (error) {
      throw new Error(this.friendlyError(error));
    } finally {
      this.progressCallback = null;
    }

    try {
      if (exitCode !== 0) throw new Error(this.friendlyError(new Error(`FFmpeg exited with code ${exitCode}.`)));
      onProgress({ ratio: 1, label: "Finishing the MP4 file…" });
      const data = await this.ffmpeg.readFile("output.mp4");
      if (typeof data === "string" || data.byteLength < 1000) {
        throw new Error("The render finished but no video data came back. Reload the page and try again.");
      }
      const blob = new Blob([new Uint8Array(data) as BlobPart], { type: "video/mp4" });
      return { blob, width: output.width, height: output.height };
    } finally {
      await this.deleteIfExists("output.mp4");
      for (const textFile of textFiles) {
        await this.deleteIfExists(textFile.path);
      }
    }
  }

  /** Stop the current worker (used by Cancel). The next call reloads the engine. */
  cancel(): void {
    this.resetAfterFailure();
  }

  private resetAfterFailure(): void {
    this.progressCallback = null;
    try {
      this.ffmpeg.terminate();
    } catch {
      // The worker may already be gone.
    }
    this.loaded = false;
    this.inputFile = null;
    this.fontInFs = null;
    this.hasAudio = true;
  }

  private async deleteIfExists(path: string): Promise<void> {
    try {
      await this.ffmpeg.deleteFile(path);
    } catch {
      // Some ffmpeg builds throw if the file does not exist. Nothing to clean up.
    }
  }

  private friendlyError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    const tail = this.logs.slice(-40).join("\n");
    const haystack = `${message}\n${tail}`;

    if (/abort|terminate/i.test(message)) {
      return "Rendering stopped. Reload the engine by rendering again.";
    }
    if (/hardware accelerated AV1|Missing Sequence Header|Failed to get pixel format|Function not implemented|Error while decoding stream/i.test(haystack)) {
      return "The browser engine cannot decode this video format (for example AV1 or HEVC). Try an H.264 MP4 file, or choose another video.";
    }
    if (/memory|alloc|out of bounds|OOM|RangeError|RuntimeError|Aborted/i.test(haystack)) {
      return "The browser ran out of memory while encoding this clip. Try a shorter video or clip, reload the tab, or render one clip at a time.";
    }
    if (/No such filter|Option .* not found|Invalid argument|Error initializing filter|Error reinitializing filters/i.test(haystack)) {
      const line =
        this.logs
          .slice()
          .reverse()
          .find((entry) => /error|invalid|no such|not found|failed/i.test(entry)) || message;
      return `The video engine rejected a caption or video setting. Try a different font, or turn outline or background off. Engine detail: ${line.trim()}`;
    }
    if (/Unknown encoder|Encoder .* not found|could not find codec/i.test(haystack)) {
      return "This browser engine does not include the MP4 encoder it needs. Reload the page, or try a recent version of Chrome, Edge, Firefox or Safari.";
    }
    const lastLine =
      this.logs
        .slice()
        .reverse()
        .find((entry) => entry.trim().length > 0) || message;
    return `Could not render this clip. The video engine said: ${lastLine.trim()}`;
  }
}
