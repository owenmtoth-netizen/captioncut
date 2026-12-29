import { useEffect, useState, type CSSProperties } from "react";
import { zip } from "fflate";
import type {
  AspectMode,
  CaptionFont,
  Clip,
  ClipResult,
  OutputSpec,
  RenderingState,
  VideoMeta,
} from "../types";
import { cleanCaptionsForRender, findOverlaps } from "../lib/captions";
import { getOutputSpec } from "../lib/clips";
import { fileBaseName, formatBytes, formatClock, formatSeconds } from "../lib/format";
import { Icon } from "./Icon";
import { PostGuide } from "./PostGuide";

type ExportStepProps = {
  video: VideoMeta;
  clips: Clip[];
  results: Record<string, ClipResult>;
  focusQuestion: string;
  font: CaptionFont;
  aspectMode: AspectMode;
  output: OutputSpec;
  rendering: RenderingState | null;
  renderError: string | null;
  dirtyNotice: boolean;
  onAspectChange: (mode: AspectMode) => void;
  onRender: (clipIds: string[]) => void;
  onCancel: () => void;
  onBack: () => void;
};

type ShareNotice = { clipId: string; kind: "info" | "error"; text: string };
type RenderedEntry = { clip: Clip; index: number; result: ClipResult };

function buildClipList(
  entries: RenderedEntry[],
  focusQuestion: string,
  output: OutputSpec,
  video: VideoMeta,
  totalClips: number,
): string {
  const lines: string[] = [
    "CaptionCut clip list",
    "====================",
    `Video: ${video.youtube?.title ?? video.name}`,
    `Source: ${video.youtube?.watchUrl ?? "Uploaded file (local only)"}`,
    `Look for (current answer): ${focusQuestion.trim() || "(not set)"}`,
    `Output: ${output.description}`,
    `Clips in this ZIP: ${entries.length} of ${totalClips}`,
    "",
  ];
  for (const { clip, index, result } of entries) {
    const duration = clip.end - clip.start;
    lines.push(
      `Clip ${index + 1}: ${result.fileName}`,
      `  Time in source: ${formatClock(clip.start)} - ${formatClock(clip.end)} (${formatSeconds(duration)})`,
      `  Size: ${result.width}x${result.height}, ${formatSeconds(result.duration)}, ${formatBytes(result.sizeBytes)}`,
      `  Captions burned in: ${result.captionCount}`,
      ...(clip.reason ? [`  Why: ${clip.reason}`] : []),
      "",
    );
  }
  lines.push("Source and copyright: only share clips from videos you own or have permission to use.");
  return lines.join("\n");
}

export function ExportStep({
  video,
  clips,
  results,
  focusQuestion,
  font,
  aspectMode,
  output,
  rendering,
  renderError,
  dirtyNotice,
  onAspectChange,
  onRender,
  onCancel,
  onBack,
}: ExportStepProps) {
  const [shareNotice, setShareNotice] = useState<ShareNotice | null>(null);
  const [zipping, setZipping] = useState(false);
  const [zipProgress, setZipProgress] = useState(0);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipStatus, setZipStatus] = useState<string | null>(null);
  const isRendering = rendering !== null;
  const fillSpec = getOutputSpec(video, "vertical-fill");
  const verticalSpec = getOutputSpec(video, "vertical");
  const originalSpec = getOutputSpec(video, "original");
  const renderedCount = clips.filter((clip) => results[clip.id]).length;

  // Old ZIP messages should not stay around after the clips or files change.
  useEffect(() => {
    setZipError(null);
    setZipStatus(null);
  }, [clips, results, aspectMode]);

  async function shareResult(result: ClipResult) {
    setShareNotice(null);
    const file = new File([result.blob], result.fileName, { type: "video/mp4" });
    const shareData = {
      files: [file],
      title: `Clip ${result.clipNumber} — captioned video`,
      text: "Made with CaptionCut. Free captioned clips, made in the browser.",
    };

    try {
      const canShare =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] });
      if (!canShare) {
        setShareNotice({
          clipId: result.clipId,
          kind: "info",
          text: "This browser cannot share video files directly. Download the MP4, then upload it in TikTok, Instagram or YouTube. On many phones, Share opens the phone's share sheet.",
        });
        return;
      }
      await navigator.share(shareData);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setShareNotice({
        clipId: result.clipId,
        kind: "error",
        text: "Sharing did not finish. Download the MP4 and post it from the app instead.",
      });
    }
  }

  async function downloadAllZip() {
    if (zipping || isRendering) return;
    const entries: RenderedEntry[] = [];
    clips.forEach((clip, index) => {
      const result = results[clip.id];
      if (result) entries.push({ clip, index, result });
    });
    if (entries.length === 0) return;

    setZipError(null);
    setZipStatus(null);
    setZipping(true);
    setZipProgress(2);

    try {
      const files: Record<string, Uint8Array> = {};
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        files[entry.result.fileName] = new Uint8Array(await entry.result.blob.arrayBuffer());
        setZipProgress(5 + Math.round(((i + 1) / entries.length) * 55));
        // Let the browser paint the progress text between large files.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      files["clips.txt"] = new TextEncoder().encode(
        buildClipList(entries, focusQuestion, output, video, clips.length),
      );
      setZipProgress(65);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));

      const archive = await new Promise<Uint8Array>((resolve, reject) => {
        zip(files, { level: 0 }, (error, data) => {
          if (error) reject(error);
          else resolve(data);
        });
      });
      setZipProgress(95);

      const blob = new Blob([archive as BlobPart], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${fileBaseName(video.name)}-clips.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setZipProgress(100);
      setZipStatus(
        `ZIP with ${entries.length} clip${entries.length === 1 ? "" : "s"} (${formatBytes(blob.size)}) was sent to your downloads. It includes clips.txt with the clip list.`,
      );
    } catch (error) {
      console.error("ZIP creation failed", error);
      setZipError(
        "Could not build the ZIP file. Download the clips one by one with the Download MP4 buttons on each card.",
      );
    } finally {
      setZipping(false);
    }
  }

  const zipLabel = zipping
    ? `Packing ZIP… ${zipProgress}%`
    : renderedCount === 0
      ? "Download all (.zip)"
      : renderedCount === clips.length
        ? `Download all ${renderedCount} clip${renderedCount === 1 ? "" : "s"} (.zip)`
        : `Download ${renderedCount} of ${clips.length} rendered clips (.zip)`;

  return (
    <div className="export-page">
      <section className="card panel render-panel" aria-labelledby="render-heading">
        <div className="panel-head">
          <div>
            <p className="eyebrow">Step 4 · Render, download &amp; share</p>
            <h2 id="render-heading">Make your final MP4 clips</h2>
          </div>
          <span className="status-tag">
            <Icon name="shield" size={14} /> On-device rendering
          </span>
        </div>
        <p className="panel-lead">
          Each clip is encoded on this device as an H.264 video with AAC audio and an MP4 container. The vertical clip is
          1080×1920 at 30 fps with the sound leveled to the loudness the main short-video apps use. Captions are burned
          into the picture. A clip can take a minute or more, depending on your device, so keep this tab open.
        </p>

        <fieldset className="shape-fieldset" disabled={isRendering}>
          <legend>Video shape</legend>
          <div className="shape-grid">
            <button
              type="button"
              className={`shape-option${aspectMode === "vertical-fill" ? " is-active" : ""}`}
              aria-pressed={aspectMode === "vertical-fill"}
              onClick={() => onAspectChange("vertical-fill")}
              data-testid="aspect-vertical-fill"
            >
              <span className="shape-icon shape-icon-vertical" aria-hidden="true" />
              <span className="shape-copy">
                <strong>
                  Vertical 9:16 full frame <em>Recommended</em>
                </strong>
                <span>
                  {fillSpec.width}×{fillSpec.height} · full sharp width, blurred fill top and bottom · sharpest for
                  landscape videos, best for TikTok, Reels and Shorts
                </span>
              </span>
              {aspectMode === "vertical-fill" && (
                <span className="shape-check" aria-hidden="true">
                  <Icon name="check" size={15} />
                </span>
              )}
            </button>
            <button
              type="button"
              className={`shape-option${aspectMode === "vertical" ? " is-active" : ""}`}
              aria-pressed={aspectMode === "vertical"}
              onClick={() => onAspectChange("vertical")}
              data-testid="aspect-vertical"
            >
              <span className="shape-icon shape-icon-vertical" aria-hidden="true" />
              <span className="shape-copy">
                <strong>Vertical 9:16 center crop</strong>
                <span>
                  {verticalSpec.width}×{verticalSpec.height} · zooms in on the middle of the picture · best when the
                  subject is centered
                </span>
              </span>
              {aspectMode === "vertical" && (
                <span className="shape-check" aria-hidden="true">
                  <Icon name="check" size={15} />
                </span>
              )}
            </button>
            <button
              type="button"
              className={`shape-option${aspectMode === "original" ? " is-active" : ""}`}
              aria-pressed={aspectMode === "original"}
              onClick={() => onAspectChange("original")}
              data-testid="aspect-original"
            >
              <span className="shape-icon" aria-hidden="true" />
              <span className="shape-copy">
                <strong>Original ratio</strong>
                <span>
                  {originalSpec.width}×{originalSpec.height} · keeps the full frame, scaled down to fit 1280 px
                </span>
              </span>
              {aspectMode === "original" && (
                <span className="shape-check" aria-hidden="true">
                  <Icon name="check" size={15} />
                </span>
              )}
            </button>
          </div>
        </fieldset>

        <p className="hint shape-note">
          Output for this render: <strong>{output.description}</strong>. Changing the shape or any caption setting
          clears old results, so render again after you go back and edit.
        </p>

        {dirtyNotice && (
          <div className="inline-message is-warning" role="status" data-testid="dirty-notice">
            <Icon name="alert" size={18} />
            <span>Your clips or caption style changed, so the old rendered files were cleared. Render again to get updated MP4s.</span>
          </div>
        )}

        {clips.length >= 8 && !rendering && renderedCount < clips.length && (
          <div className="inline-message is-warning" role="status" data-testid="many-clips-warning">
            <Icon name="alert" size={18} />
            <span>
              This project has {clips.length} clips. Rendering all of them can take a long time and uses a lot of memory.
              Keep this tab open until it finishes.
            </span>
          </div>
        )}

        {renderError && (
          <div className="inline-message is-error" role="alert" data-testid="render-error">
            <Icon name="alert" size={18} />
            <span>{renderError}</span>
          </div>
        )}

        {rendering ? (
          <div className="progress-panel" role="status" aria-live="polite" data-testid="render-progress">
            <div className="progress-head">
              <span>
                {rendering.total > 1 ? `Clip ${rendering.clipIndex + 1} of ${rendering.total}` : `Rendering clip ${rendering.clipIndex + 1}`}
              </span>
              <strong>{Math.round(rendering.percent)}%</strong>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(rendering.percent)}
              aria-label="Rendering progress"
            >
              <div className="progress-fill" style={{ width: `${Math.max(2, Math.min(100, rendering.percent))}%` }} />
            </div>
            <div className="progress-foot">
              <span data-testid="render-progress-label">{rendering.label}</span>
              <button type="button" className="btn secondary small" onClick={onCancel} data-testid="cancel-render-button">
                Cancel
              </button>
            </div>
            <p className="hint">
              Single-thread encoding runs in the background of this tab. The page may feel slow while it works. You can
              keep this tab in the background, but do not close or reload it.
            </p>
          </div>
        ) : (
          <div className="render-actions">
            <button
              type="button"
              className="btn primary large"
              onClick={() => onRender(clips.map((clip) => clip.id))}
              data-testid="render-all-button"
            >
              <Icon name="film" size={20} />
              {clips.length === 1
                ? renderedCount > 0
                  ? "Render clip again"
                  : "Render clip and burn captions"
                : renderedCount > 0
                  ? `Render all ${clips.length} clips again`
                  : `Render all ${clips.length} clips`}
            </button>
            <span className="render-count" data-testid="render-count">
              {renderedCount} of {clips.length} clip{clips.length === 1 ? "" : "s"} rendered
            </span>
          </div>
        )}
      </section>

      <section className="card panel library-panel" aria-labelledby="library-heading">
        <div className="panel-head">
          <div>
            <p className="eyebrow">All clips · one layout</p>
            <h2 id="library-heading">Your clip library</h2>
          </div>
          <span className={`status-tag${renderedCount === clips.length && clips.length > 0 ? " is-success" : " is-muted"}`}>
            {renderedCount} of {clips.length} ready
          </span>
        </div>
        <p className="panel-lead">
          Every clip sits in this one grid. Download a clip from its card, or pack all rendered clips into one ZIP file.
          The ZIP also includes <code>clips.txt</code> with the clip list, time ranges and your “look for” answer.
        </p>
        <div className="library-actions">
          <button
            type="button"
            className="btn primary large"
            onClick={() => void downloadAllZip()}
            disabled={renderedCount === 0 || zipping || isRendering}
            data-testid="download-all-zip"
          >
            <Icon name="download" size={19} />
            {zipLabel}
          </button>
          {zipping && (
            <span className="library-hint" role="status" data-testid="zip-progress-label">
              Packing {renderedCount} clip{renderedCount === 1 ? "" : "s"} into one file… {zipProgress}%
            </span>
          )}
          {!zipping && isRendering && <span className="library-hint">You can download the ZIP when rendering finishes.</span>}
          {!zipping && !isRendering && renderedCount === 0 && (
            <span className="library-hint">Render the clips first, then come back to download them all at once.</span>
          )}
          {!zipping && !isRendering && renderedCount > 0 && renderedCount < clips.length && (
            <span className="library-hint">Render all clips to include every clip in the ZIP.</span>
          )}
        </div>
        {zipError && (
          <p className="inline-message is-error" role="alert" data-testid="zip-error">
            <Icon name="alert" size={17} />
            <span>{zipError}</span>
          </p>
        )}
        {zipStatus && !zipping && (
          <p className="inline-message is-success" role="status" data-testid="zip-status">
            <Icon name="check" size={17} />
            <span>{zipStatus}</span>
          </p>
        )}
      </section>

      <div className="result-grid" aria-live="polite" data-testid="result-grid">
        {clips.map((clip, index) => {
          const result = results[clip.id];
          const duration = clip.end - clip.start;
          const captionCount = cleanCaptionsForRender(clip.captions, duration).length;
          const overlaps = findOverlaps(clip.captions).length;
          const isThisRendering = rendering?.clipId === clip.id;
          const notice = shareNotice?.clipId === clip.id ? shareNotice : null;
          const playerStyle = result
            ? ({
                aspectRatio: `${result.width} / ${result.height}`,
                width: result.height > result.width ? "min(100%, 180px)" : "100%",
              } as CSSProperties)
            : undefined;

          return (
            <article key={clip.id} className="result-card clip-result-card card" data-testid={`result-card-${index}`}>
              <div className="result-head">
                <div>
                  <p className="eyebrow">Clip {index + 1}</p>
                  <h3>
                    {formatClock(clip.start)} – {formatClock(clip.end)} <span>· {formatSeconds(duration)}</span>
                  </h3>
                </div>
                <div className="result-status">
                  {isThisRendering ? (
                    <span className="status-tag is-working">
                      <Icon name="refresh" size={14} className="spin" /> {Math.round(rendering?.percent ?? 0)}%
                    </span>
                  ) : result ? (
                    <span className="status-tag is-success">
                      <Icon name="check" size={14} /> Rendered
                    </span>
                  ) : (
                    <span className="status-tag is-muted">Not rendered</span>
                  )}
                </div>
              </div>

              {clip.reason && (
                <p className="clip-reason result-reason" data-testid={`result-reason-${index}`}>
                  <Icon name="sparkles" size={13} />
                  <span>{clip.reason}</span>
                </p>
              )}

              <p className="result-caption-summary">
                {captionCount > 0
                  ? `${captionCount} caption${captionCount === 1 ? "" : "s"} · ${font.name}${overlaps > 0 ? " · captions overlap" : ""}`
                  : "No captions on this clip — it will render without text."}
              </p>

              {result ? (
                <>
                  <div className="result-player-wrap">
                    <video
                      className="result-video"
                      style={playerStyle}
                      src={result.url}
                      controls
                      playsInline
                      preload="metadata"
                      data-testid={`result-video-${index}`}
                    />
                  </div>
                  <div className="result-info">
                    <div className="result-facts">
                      <span>{result.width}×{result.height}</span>
                      <span>{formatSeconds(result.duration)}</span>
                      <span>{formatBytes(result.sizeBytes)}</span>
                      <span>H.264 + AAC · MP4</span>
                    </div>
                    <code className="result-filename" title={result.fileName}>
                      {result.fileName}
                    </code>
                    <p className="result-done-note">
                      {result.captionCount > 0
                        ? `${result.captionCount} caption${result.captionCount === 1 ? "" : "s"} burned in with ${result.fontName}.`
                        : "Rendered with no captions."}{" "}
                      {result.aspectLabel}.
                    </p>

                    <div className="result-actions">
                      <a
                        className="btn primary"
                        href={result.url}
                        download={result.fileName}
                        data-testid={`result-download-${index}`}
                      >
                        <Icon name="download" size={18} />
                        Download MP4
                      </a>
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => void shareResult(result)}
                        data-testid={`result-share-${index}`}
                        title="Share the MP4 with your device's share sheet when the browser supports file sharing"
                      >
                        <Icon name="share" size={18} />
                        Share
                      </button>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => onRender([clip.id])}
                        disabled={isRendering}
                        data-testid={`rerender-clip-${index}`}
                      >
                        <Icon name="refresh" size={15} />
                        Render again
                      </button>
                    </div>

                    {notice && (
                      <p
                        className={`inline-message ${notice.kind === "error" ? "is-error" : "is-info"}`}
                        role={notice.kind === "error" ? "alert" : "status"}
                        data-testid={`share-notice-${index}`}
                      >
                        <Icon name={notice.kind === "error" ? "alert" : "info"} size={17} />
                        <span>{notice.text}</span>
                      </p>
                    )}
                  </div>
                </>
              ) : isThisRendering ? (
                <div className="result-empty">
                  <Icon name="refresh" size={19} className="spin" />
                  <span>Encoding this clip now. It will appear here when it is ready.</span>
                </div>
              ) : (
                <div className="result-empty">
                  <span>This clip has not been rendered yet.</span>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => onRender([clip.id])}
                    disabled={isRendering}
                    data-testid={`render-clip-button-${index}`}
                  >
                    <Icon name="film" size={17} /> Render clip {index + 1}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div className="step-footer">
        <button type="button" className="btn ghost" onClick={onBack} disabled={isRendering} data-testid="back-to-style">
          <Icon name="arrowLeft" size={18} />
          Back to style
        </button>
        <p className="footer-hint files-note">
          <Icon name="info" size={15} />
          Rendered files live in this tab only. Download the clips you want to keep before you close or reload the page.
        </p>
      </div>

      <PostGuide />
    </div>
  );
}
