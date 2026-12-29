import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { CaptionFont, CaptionStyle, Clip, OutputSpec, VideoMeta } from "../types";
import { buildCaptionPages, getActiveCaptions } from "../lib/captions";
import { formatClock } from "../lib/format";
import { Icon } from "./Icon";

type PreviewProps = {
  video: VideoMeta;
  clip: Clip;
  style: CaptionStyle;
  font: CaptionFont;
  output: OutputSpec;
  /** When provided, the preview shows a button that starts a new clip at the current moment. */
  onClipFromTime?: (absoluteTime: number) => void;
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return `rgba(0, 0, 0, ${alpha})`;
  const value = parseInt(full, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function Preview({ video, clip, style, font, output, onClipFromTime }: PreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const backdropRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [frameWidth, setFrameWidth] = useState(320);
  const [playError, setPlayError] = useState<string | null>(null);

  const duration = Math.max(0.01, clip.end - clip.start);
  const anchorPercent = style.position === "bottom" ? 72 : style.position === "middle" ? 50 : 20;
  // Full frame over a blurred copy, the same look the rendered MP4 uses.
  const isFill = output.aspect === "vertical-fill";

  // Jump back to the start of the selected clip whenever the clip changes.
  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    setPlaying(false);
    setLocalTime(0);
    setPlayError(null);
    const seekToStart = () => {
      try {
        element.currentTime = clip.start;
        if (backdropRef.current) backdropRef.current.currentTime = clip.start;
      } catch {
        // The metadata may not be ready yet; loadedmetadata will call again.
      }
    };
    if (element.readyState >= 1) {
      seekToStart();
    } else {
      element.addEventListener("loadedmetadata", seekToStart, { once: true });
    }
    return () => element.removeEventListener("loadedmetadata", seekToStart);
  }, [clip.id, clip.start, clip.end, video.url]);

  // Measure the frame so the caption preview scales exactly like the output.
  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    const update = () => setFrameWidth(element.clientWidth || 320);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Smooth caption changes and a clean stop at the clip end while playing.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const element = videoRef.current;
      if (!element) return;
      if (element.currentTime >= clip.end - 0.02) {
        element.pause();
        backdropRef.current?.pause();
        setPlaying(false);
        setLocalTime(duration);
        return;
      }
      const backdrop = backdropRef.current;
      if (backdrop && Math.abs(backdrop.currentTime - element.currentTime) > 0.08) {
        try {
          backdrop.currentTime = element.currentTime;
        } catch {
          // The backdrop catches up on the next frame.
        }
      }
      setLocalTime(Math.min(duration, Math.max(0, element.currentTime - clip.start)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, clip.start, clip.end, duration]);

  const togglePlay = useCallback(() => {
    const element = videoRef.current;
    if (!element) return;
    setPlayError(null);
    if (!element.paused) {
      element.pause();
      backdropRef.current?.pause();
      return;
    }
    if (element.currentTime < clip.start - 0.01 || element.currentTime >= clip.end - 0.06) {
      element.currentTime = clip.start;
      setLocalTime(0);
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.currentTime = element.currentTime;
      backdrop.play().catch(() => undefined);
    }
    element.play().catch(() => {
      setPlaying(false);
      setPlayError("Playback could not start. Tap play again, or edit the video in another tab.");
    });
  }, [clip.start, clip.end]);

  const scrub = (value: number) => {
    const element = videoRef.current;
    setPlayError(null);
    element?.pause();
    backdropRef.current?.pause();
    setPlaying(false);
    const next = Math.min(duration, Math.max(0, value));
    if (element) {
      element.currentTime = clip.start + next;
      if (backdropRef.current) backdropRef.current.currentTime = clip.start + next;
    }
    setLocalTime(next);
  };

  const activeCaptions = useMemo(() => getActiveCaptions(clip.captions, localTime), [clip.captions, localTime]);
  const pages = useMemo(() => buildCaptionPages(clip.captions), [clip.captions]);
  const visiblePages = useMemo(
    () => (style.wordByWord ? pages.filter((page) => localTime >= page.start - 0.001 && localTime <= page.end + 0.001) : []),
    [pages, localTime, style.wordByWord],
  );
  const highlightDiffers = style.highlightColor.toUpperCase() !== style.color.toUpperCase();
  const frameWidthPx = frameWidth || 320;
  const scale = frameWidthPx / 720;
  const previewFontSize = Math.max(9, style.size * scale);
  const previewOutline = style.outline ? Math.max(0.5, style.outlineWidth * scale) : 0;
  const previewPaddingX = previewFontSize * 0.32;
  const previewPaddingY = previewFontSize * 0.22;

  const ratio = output.width / output.height;
  const frameStyle = {
    aspectRatio: `${output.width} / ${output.height}`,
    width: `min(100%, calc(min(58vh, 590px) * ${ratio.toFixed(4)}))`,
  } as CSSProperties;

  const positionClass =
    style.position === "bottom" ? "pos-bottom" : style.position === "middle" ? "pos-middle" : "pos-top";

  return (
    <div className="preview">
      <div className="preview-frame" ref={frameRef} style={frameStyle} data-testid="preview-frame">
        {isFill && (
          <video
            ref={backdropRef}
            className="preview-video preview-video-blur"
            src={video.url}
            muted
            playsInline
            preload="auto"
            tabIndex={-1}
            aria-hidden="true"
          />
        )}
        <video
          ref={videoRef}
          className={`preview-video${isFill ? " preview-video-fill" : ""}`}
          src={video.url}
          playsInline
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            backdropRef.current?.pause();
          }}
          onLoadedMetadata={() => {
            const element = videoRef.current;
            if (element) {
              element.currentTime = clip.start;
              if (backdropRef.current) backdropRef.current.currentTime = clip.start;
            }
          }}
        />
        <div className="preview-shade" aria-hidden="true" />
        <div className={`captions-layer ${positionClass}`} style={{ top: `${anchorPercent}%` }} aria-live="off">
          {style.wordByWord
            ? visiblePages.map((page) => {
                const lineStyle: CSSProperties = {
                  fontFamily: `"${font.family}", sans-serif`,
                  fontWeight: font.cssWeight,
                  fontSize: `${previewFontSize}px`,
                  lineHeight: 1.2,
                  color: style.color,
                  textTransform: style.uppercase ? "uppercase" : "none",
                  padding: `${previewPaddingY}px ${previewPaddingX}px`,
                  borderRadius: `${previewFontSize * 0.18}px`,
                  backgroundColor: style.background ? hexToRgba(style.backgroundColor, style.backgroundOpacity) : "transparent",
                  WebkitTextStroke: previewOutline > 0 ? `${previewOutline}px ${style.outlineColor}` : undefined,
                  paintOrder: "stroke fill",
                  whiteSpace: "nowrap",
                };
                return (
                  <p key={page.id} className="caption-preview" style={lineStyle} data-testid="caption-preview">
                    {page.words.map((word, index) => {
                      const active = localTime >= word.start - 0.001 && localTime <= word.end + 0.001;
                      return (
                        <span key={`${page.id}-${index}`}>
                          {index > 0 ? " " : ""}
                          <span style={active && highlightDiffers ? { color: style.highlightColor } : undefined}>
                            {style.uppercase ? word.text.toUpperCase() : word.text}
                          </span>
                        </span>
                      );
                    })}
                  </p>
                );
              })
            : activeCaptions.map((caption) => {
                const lineStyle: CSSProperties = {
                  fontFamily: `"${font.family}", sans-serif`,
                  fontWeight: font.cssWeight,
                  fontSize: `${previewFontSize}px`,
                  lineHeight: 1.2,
                  color: style.color,
                  textTransform: style.uppercase ? "uppercase" : "none",
                  padding: `${previewPaddingY}px ${previewPaddingX}px`,
                  borderRadius: `${previewFontSize * 0.18}px`,
                  backgroundColor: style.background ? hexToRgba(style.backgroundColor, style.backgroundOpacity) : "transparent",
                  WebkitTextStroke: previewOutline > 0 ? `${previewOutline}px ${style.outlineColor}` : undefined,
                  paintOrder: "stroke fill",
                };
                return (
                  <p key={caption.id} className="caption-preview" style={lineStyle} data-testid="caption-preview">
                    {caption.text}
                  </p>
                );
              })}
        </div>
        <span className="preview-badge" aria-hidden="true">
          {output.aspect === "original" ? "Original ratio preview" : isFill ? "9:16 fill preview" : "9:16 preview"}
        </span>
      </div>

      <div className="preview-controls">
        <button
          type="button"
          className="play-button"
          onClick={togglePlay}
          aria-label={playing ? "Pause preview" : "Play preview"}
          data-testid="preview-play"
        >
          <Icon name={playing ? "pause" : "play"} size={18} />
        </button>
        <span className="preview-time" aria-label="Preview time">
          {formatClock(localTime)} / {formatClock(duration)}
        </span>
        <input
          className="preview-scrub"
          type="range"
          min={0}
          max={duration}
          step={0.05}
          value={Math.min(duration, localTime)}
          onChange={(event) => scrub(Number(event.target.value))}
          aria-label="Seek within clip preview"
          data-testid="preview-scrub"
        />
      </div>
      {onClipFromTime && (
        <div className="preview-extra">
          <button
            type="button"
            className="btn secondary small clip-from-here"
            onClick={() => onClipFromTime(clip.start + localTime)}
            title="Add a new 30-second clip that starts 3 seconds before this moment. It appears in the clip list below."
            data-testid="clip-from-here"
          >
            <Icon name="scissors" size={15} /> Clip from here
          </button>
          <span className="preview-extra-hint">Pause at a moment you want, then add a clip around it.</span>
        </div>
      )}
      {playError && (
        <p className="inline-message is-error" role="alert">
          {playError}
        </p>
      )}
      <p className="preview-caption-note">
        {activeCaptions.length > 0 && clip.captions.length > 0
          ? "Live preview · captions update as you type and scrub"
          : "Live preview · add captions below to see them here"}
      </p>
    </div>
  );
}
