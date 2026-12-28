import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AspectMode,
  Caption,
  CaptionStyle,
  Clip,
  ClipResult,
  FocusFeedback,
  OutputSpec,
  RenderingState,
  SplitMode,
  Step,
  VideoMeta,
} from "./types";
import { DEFAULT_CAPTION_STYLE, buildTimedCaptions, cleanCaptionsForRender, createManualCaption } from "./lib/captions";
import {
  MAX_CLIPS,
  buildAutoClips,
  buildCountClips,
  createExtraClip,
  getClipCountBounds,
  getEndBounds,
  getOutputSpec,
  getStartBounds,
  planAutoSplit,
  planCountSplit,
  rescaleCaptionsToDuration,
} from "./lib/clips";
import { buildBestMomentClips, buildHighlightClips } from "./lib/highlights";
import { getLargeVideoWarning } from "./lib/video";
import { VideoEngine } from "./lib/engine";
import { MIN_CLIP_SECONDS, clamp, fileBaseName, formatClock, formatSeconds, makeId, roundMs } from "./lib/format";
import { getCaptionFont } from "./data/fonts";
import { Icon } from "./components/Icon";
import { Stepper } from "./components/Stepper";
import { UploadStep } from "./components/UploadStep";
import { EditorStep } from "./components/EditorStep";
import { StyleStep } from "./components/StyleStep";
import { ExportStep } from "./components/ExportStep";

const DEFAULT_TARGET_LENGTH = 30;

export default function App() {
  const [step, setStep] = useState<Step>(1);
  const [video, setVideo] = useState<VideoMeta | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState("");
  const [targetLength, setTargetLength] = useState(DEFAULT_TARGET_LENGTH);
  const [splitBy, setSplitBy] = useState<SplitMode>("length");
  const [clipCount, setClipCount] = useState(3);
  const [focusQuestion, setFocusQuestion] = useState("");
  const [focusFeedback, setFocusFeedback] = useState<FocusFeedback | null>(null);
  const [style, setStyle] = useState<CaptionStyle>(DEFAULT_CAPTION_STYLE);
  const [aspectMode, setAspectMode] = useState<AspectMode>("vertical");
  const [results, setResults] = useState<Record<string, ClipResult>>({});
  const [rendering, setRendering] = useState<RenderingState | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [dirtyNotice, setDirtyNotice] = useState(false);

  const engineRef = useRef<VideoEngine | null>(null);
  const resultsRef = useRef<Record<string, ClipResult>>({});
  const videoUrlRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const skipResultClearRef = useRef(true);

  const isRendering = rendering !== null;
  const font = getCaptionFont(style.fontId);
  const selectedClip = useMemo(
    () => clips.find((clip) => clip.id === selectedClipId) ?? clips[0],
    [clips, selectedClipId],
  );
  const outputSpec = useMemo<OutputSpec>(
    () => (video ? getOutputSpec(video, aspectMode) : { aspect: "vertical", width: 720, height: 1280, description: "" }),
    [video, aspectMode],
  );
  const selectedClipIndex = selectedClip ? Math.max(0, clips.findIndex((clip) => clip.id === selectedClip.id)) : 0;

  const getEngine = () => {
    if (!engineRef.current) engineRef.current = new VideoEngine();
    return engineRef.current;
  };

  function commitResults(next: Record<string, ClipResult>) {
    resultsRef.current = next;
    setResults(next);
  }

  function clearRenderedResults() {
    const existing = Object.values(resultsRef.current);
    existing.forEach((result) => URL.revokeObjectURL(result.url));
    commitResults({});
  }

  // Any edit after a render makes the old files stale. Remove them and explain why.
  useEffect(() => {
    if (skipResultClearRef.current) {
      skipResultClearRef.current = false;
      return;
    }
    const existing = Object.values(resultsRef.current);
    if (existing.length > 0) {
      existing.forEach((result) => URL.revokeObjectURL(result.url));
      resultsRef.current = {};
      setResults({});
      setDirtyNotice(true);
    }
  }, [clips, style, aspectMode, video]);

  useEffect(() => {
    videoUrlRef.current = video?.url ?? null;
  }, [video]);

  // Release blob URLs and stop the worker when the page closes.
  useEffect(() => {
    return () => {
      engineRef.current?.cancel();
      Object.values(resultsRef.current).forEach((result) => URL.revokeObjectURL(result.url));
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  function handleVideoReady(meta: VideoMeta) {
    cancelRequestedRef.current = false;
    clearRenderedResults();
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = meta.url;

    const initialClips = buildAutoClips(meta.duration, DEFAULT_TARGET_LENGTH);
    const countBounds = getClipCountBounds(meta.duration);
    setVideo(meta);
    setTargetLength(DEFAULT_TARGET_LENGTH);
    setSplitBy("length");
    setClipCount(clamp(initialClips.length || 1, countBounds.min, countBounds.max));
    setFocusQuestion("");
    setFocusFeedback(null);
    setClips(initialClips);
    setSelectedClipId(initialClips[0]?.id ?? "");
    setAspectMode("vertical");
    setRenderError(null);
    setDirtyNotice(false);
    setStep(2);
  }

  function handleTargetLengthChange(value: number) {
    setTargetLength(value);
    setFocusFeedback(null);
  }

  function handleSplitByChange(mode: SplitMode) {
    setSplitBy(mode);
    setFocusFeedback(null);
    if (mode === "count" && video) {
      const estimated = planAutoSplit(video.duration, targetLength)?.count ?? clipCount;
      const bounds = getClipCountBounds(video.duration);
      setClipCount(clamp(estimated, bounds.min, bounds.max));
    }
  }

  function handleClipCountChange(value: number) {
    if (!video) return;
    const bounds = getClipCountBounds(video.duration);
    setClipCount(clamp(Math.round(value), bounds.min, bounds.max));
    setFocusFeedback(null);
  }

  function handleFocusQuestionChange(value: string) {
    setFocusQuestion(value);
    setFocusFeedback(null);
  }

  function handleApplyAutoSplit() {
    if (!video) return;
    const hasWork = clips.some((clip) => clip.script.trim().length > 0 || clip.captions.length > 0);
    if (
      hasWork &&
      !window.confirm("Re-splitting replaces all clips and their captions. Do you want to continue?")
    ) {
      return;
    }
    const nextClips =
      splitBy === "count" ? buildCountClips(video.duration, clipCount) : buildAutoClips(video.duration, targetLength);
    if (nextClips.length === 0) return;
    setClips(nextClips);
    setSelectedClipId(nextClips[0].id);
    setFocusFeedback(null);
  }

  function handleFindMoments() {
    if (!video) return;
    const transcript = video.youtube?.transcript ?? [];
    if (transcript.length === 0) {
      setFocusFeedback({
        kind: "error",
        text: "This video has no transcript to search. Use “Clip from here” in the preview, or split by length or count below.",
      });
      return;
    }
    if (!focusQuestion.trim()) {
      setFocusFeedback({ kind: "error", text: "Type what you want to look for first." });
      return;
    }
    const hasWork = clips.some((clip) => clip.script.trim().length > 0 || clip.captions.length > 0);
    if (
      hasWork &&
      !window.confirm("Finding moments replaces all clips and their captions. Do you want to continue?")
    ) {
      return;
    }

    const countPlan = planCountSplit(video.duration, clipCount);
    const lengthPlan = planAutoSplit(video.duration, targetLength);
    const maxClips = splitBy === "count" ? countPlan?.count ?? clipCount : lengthPlan?.count ?? 1;
    const preferredLength = splitBy === "count" ? countPlan?.clipLength ?? targetLength : targetLength;
    const plan = buildHighlightClips({
      transcript,
      question: focusQuestion,
      duration: video.duration,
      maxClips,
      preferredLength,
    });

    if (plan.error || plan.clips.length === 0) {
      setFocusFeedback({ kind: "error", text: plan.error ?? "No clips could be built from that answer." });
      return;
    }

    setClips(plan.clips);
    setSelectedClipId(plan.clips[0].id);
    const termList = plan.keywords.map((keyword) => `"${keyword}"`).join(", ");
    const clipWord = plan.clips.length === 1 ? "clip" : "clips";
    const shortfall =
      plan.clips.length < plan.requestedCount
        ? ` The transcript gave ${plan.clips.length} separate matching moment${plan.clips.length === 1 ? "" : "s"} for up to ${plan.requestedCount} clips.`
        : "";
    setFocusFeedback({
      kind: "success",
      text: `Built ${plan.clips.length} ${clipWord} for ${termList}. Each clip is ${formatSeconds(plan.clipLength)} long and is placed around a matching transcript line, with captions from the transcript.${shortfall}`,
    });
  }

  function handleFindBestMoments() {
    if (!video) return;
    const transcript = video.youtube?.transcript ?? [];
    if (transcript.length === 0) {
      setFocusFeedback({
        kind: "error",
        text: "This video has no English transcript, so CaptionCut cannot rank its moments. Use “Clip from here” in the preview, or split by length or count below.",
      });
      return;
    }
    const hasWork = clips.some((clip) => clip.script.trim().length > 0 || clip.captions.length > 0);
    if (
      hasWork &&
      !window.confirm("Finding the best moments replaces all clips and their captions. Do you want to continue?")
    ) {
      return;
    }

    const plan = buildBestMomentClips({ transcript, duration: video.duration });
    if (plan.error || plan.clips.length === 0) {
      setFocusFeedback({ kind: "error", text: plan.error ?? "No clips could be built from this transcript." });
      return;
    }

    setClips(plan.clips);
    setSelectedClipId(plan.clips[0].id);
    const shortfall =
      plan.clips.length < plan.requestedCount
        ? ` This video can fit ${plan.capacity} clips of 15 seconds or more. For ${plan.requestedCount} best moments, use a video of at least 7:30.`
        : "";
    setFocusFeedback({
      kind: "success",
      text: `Picked the best ${plan.clips.length} moments, ranked strongest first. Each clip is ${formatSeconds(plan.minLength)}–${formatSeconds(plan.maxLength)} long, so every clip stays under 35 seconds, with captions from the transcript. Ranking uses transcript cues such as hooks, questions, reactions, strong words and fast speech. It does not listen to audio or use AI.${shortfall}`,
    });
  }

  function handleClipFromTime(absoluteTime: number) {
    if (!video) return;
    if (clips.length >= MAX_CLIPS) {
      setFocusFeedback({ kind: "error", text: `This project already has ${MAX_CLIPS} clips. Delete one before adding another.` });
      return;
    }
    const start = roundMs(clamp(absoluteTime - 3, 0, Math.max(0, video.duration - MIN_CLIP_SECONDS)));
    const end = roundMs(Math.min(video.duration, start + 30));
    if (end - start < MIN_CLIP_SECONDS - 0.001) return;
    const nextClip: Clip = {
      id: makeId("clip"),
      start,
      end,
      script: "",
      captions: [],
      reason: `Marked at ${formatClock(absoluteTime)} in the preview`,
    };
    setClips((previous) => [...previous, nextClip]);
    setSelectedClipId(nextClip.id);
  }

  function handleAddClip() {
    if (!video) return;
    const nextClip = createExtraClip(clips, video.duration);
    if (!nextClip) return;
    setClips((previous) => [...previous, nextClip]);
    setSelectedClipId(nextClip.id);
  }

  function handleDeleteClip(clipId: string) {
    setClips((previous) => {
      if (previous.length <= 1) return previous;
      const next = previous.filter((clip) => clip.id !== clipId);
      if (clipId === selectedClipId) setSelectedClipId(next[0]?.id ?? "");
      return next;
    });
  }

  function handleUpdateClipStart(clipId: string, value: number) {
    if (!video) return;
    setClips((previous) =>
      previous.map((clip) => {
        if (clip.id !== clipId) return clip;
        const bounds = getStartBounds(clip, video.duration);
        const start = roundMs(clamp(value, bounds.min, bounds.max));
        if (Math.abs(start - clip.start) < 0.0001) return clip;
        const oldDuration = clip.end - clip.start;
        const newDuration = clip.end - start;
        return {
          ...clip,
          start,
          captions: rescaleCaptionsToDuration(clip.captions, oldDuration, newDuration),
        };
      }),
    );
  }

  function handleUpdateClipEnd(clipId: string, value: number) {
    if (!video) return;
    setClips((previous) =>
      previous.map((clip) => {
        if (clip.id !== clipId) return clip;
        const bounds = getEndBounds(clip, video.duration);
        const end = roundMs(clamp(value, bounds.min, bounds.max));
        if (Math.abs(end - clip.end) < 0.0001) return clip;
        const oldDuration = clip.end - clip.start;
        const newDuration = end - clip.start;
        return {
          ...clip,
          end,
          captions: rescaleCaptionsToDuration(clip.captions, oldDuration, newDuration),
        };
      }),
    );
  }

  function handleUpdateScript(clipId: string, script: string) {
    setClips((previous) => previous.map((clip) => (clip.id === clipId ? { ...clip, script } : clip)));
  }

  function handleApplyScript(clipId: string) {
    setClips((previous) =>
      previous.map((clip) => {
        if (clip.id !== clipId) return clip;
        const duration = clip.end - clip.start;
        return {
          ...clip,
          captions: buildTimedCaptions(clip.script, duration, () => makeId("cap")),
        };
      }),
    );
  }

  function handleAddCaption(clipId: string) {
    setClips((previous) =>
      previous.map((clip) => {
        if (clip.id !== clipId) return clip;
        const duration = clip.end - clip.start;
        return {
          ...clip,
          captions: [...clip.captions, createManualCaption(clip.captions, duration, () => makeId("cap"))],
        };
      }),
    );
  }

  function handleUpdateCaption(
    clipId: string,
    captionId: string,
    patch: Partial<Pick<Caption, "text" | "start" | "end">>,
  ) {
    setClips((previous) =>
      previous.map((clip) => {
        if (clip.id !== clipId) return clip;
        const duration = clip.end - clip.start;
        return {
          ...clip,
          captions: clip.captions.map((caption) => {
            if (caption.id !== captionId) return caption;
            const rawStart = patch.start !== undefined ? patch.start : caption.start;
            const rawEnd = patch.end !== undefined ? patch.end : caption.end;
            let start = clamp(rawStart, 0, duration);
            let end = clamp(rawEnd, 0, duration);

            if (patch.start !== undefined && patch.end === undefined) {
              start = Math.min(start, Math.max(0, end - 0.1));
            } else if (patch.end !== undefined && patch.start === undefined) {
              end = Math.max(end, Math.min(duration, start + 0.1));
            } else {
              start = Math.min(start, Math.max(0, duration - 0.1));
              end = clamp(end, Math.min(duration, start + 0.1), duration);
            }

            return {
              ...caption,
              ...patch,
              start: roundMs(start),
              end: roundMs(Math.max(roundMs(start) + 0.1, roundMs(end))),
            };
          }),
        };
      }),
    );
  }

  function handleDeleteCaption(clipId: string, captionId: string) {
    setClips((previous) =>
      previous.map((clip) =>
        clip.id === clipId ? { ...clip, captions: clip.captions.filter((caption) => caption.id !== captionId) } : clip,
      ),
    );
  }

  function handleStyleChange(patch: Partial<CaptionStyle>) {
    setStyle((previous) => ({ ...previous, ...patch }));
  }

  async function renderClips(requestedIds: string[]) {
    if (!video || rendering) return;
    const validIds = requestedIds.filter((id) => clips.some((clip) => clip.id === id));
    if (validIds.length === 0) return;

    const engine = getEngine();
    cancelRequestedRef.current = false;
    setRenderError(null);
    setDirtyNotice(false);
    setRendering({
      clipId: validIds[0],
      clipIndex: 0,
      total: validIds.length,
      percent: 0,
      label: "Preparing the video engine…",
    });

    try {
      await engine.ensureLoaded((progress) => {
        setRendering((previous) =>
          previous ? { ...previous, percent: progress.percent, label: progress.label } : previous,
        );
      });

      await engine.prepare(video.file, (progress) => {
        setRendering((previous) =>
          previous
            ? { ...previous, percent: Math.round(progress.ratio * 100), label: progress.label }
            : previous,
        );
      });

      for (let index = 0; index < validIds.length; index += 1) {
        if (cancelRequestedRef.current) return;
        const clipId = validIds[index];
        const clip = clips.find((item) => item.id === clipId);
        if (!clip) continue;
        const clipIndex = clips.findIndex((item) => item.id === clipId);
        const clipNumber = clipIndex + 1;
        const clipDuration = clip.end - clip.start;
        const clipFont = getCaptionFont(style.fontId);
        const captionCount = cleanCaptionsForRender(clip.captions, clipDuration).length;

        setRendering({
          clipId,
          clipIndex: index,
          total: validIds.length,
          percent: 0,
          label: validIds.length > 1 ? `Preparing clip ${index + 1} of ${validIds.length}…` : "Preparing caption files…",
        });

        const rendered = await engine.renderClip({
          meta: video,
          clip,
          clipDuration,
          style,
          font: clipFont,
          output: getOutputSpec(video, aspectMode),
          onProgress: (progress) => {
            setRendering((previous) =>
              previous
                ? { ...previous, percent: Math.round(progress.ratio * 100), label: progress.label }
                : previous,
            );
          },
        });

        if (cancelRequestedRef.current) return;

        const fileName = `${fileBaseName(video.name)}-clip-${String(clipNumber).padStart(2, "0")}-${aspectMode}-${Math.round(clipDuration)}s.mp4`;
        const url = URL.createObjectURL(rendered.blob);
        const previousResult = resultsRef.current[clip.id];
        if (previousResult) URL.revokeObjectURL(previousResult.url);

        const result: ClipResult = {
          clipId: clip.id,
          clipNumber,
          fileName,
          blob: rendered.blob,
          url,
          width: rendered.width,
          height: rendered.height,
          duration: clipDuration,
          sizeBytes: rendered.blob.size,
          fontName: clipFont.name,
          captionCount,
          aspectLabel: aspectMode === "vertical" ? "Vertical 9:16" : "Original ratio",
        };
        commitResults({ ...resultsRef.current, [clip.id]: result });
        setRendering((previous) =>
          previous
            ? { ...previous, percent: 100, label: `Clip ${clipNumber} is ready.` }
            : previous,
        );
      }

      setRendering(null);
    } catch (error) {
      if (cancelRequestedRef.current) {
        setRendering(null);
        return;
      }
      // A failed or cancelled worker can be in an unknown state. Reset it so the
      // next attempt starts from a clean engine.
      engine.cancel();
      setRenderError(
        error instanceof Error
          ? error.message
          : "Something went wrong while rendering. Reload the page and try again.",
      );
      setRendering(null);
    }
  }

  function handleCancelRender() {
    cancelRequestedRef.current = true;
    engineRef.current?.cancel();
    setRendering(null);
    setRenderError(null);
  }

  function goToStep(next: Step) {
    if (isRendering || next === step) return;
    if (next > 1 && !video) return;
    setStep(next);
  }

  const showVideoSteps = video !== null && step > 1;
  const largeVideoWarning = video && step > 1 ? getLargeVideoWarning(video) : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => goToStep(1)}
            aria-label="CaptionCut, go to upload"
          >
            <span className="brand-mark" aria-hidden="true">
              <Icon name="scissors" size={19} />
            </span>
            <span className="brand-name">
              Caption<span>Cut</span>
            </span>
          </button>
          <span className="topbar-pill">
            <Icon name="shield" size={15} />
            Free · On-device render
          </span>
        </div>
      </header>

      <main className="main">
        <div className={`container${showVideoSteps ? " container-work" : ""}`}>
          {showVideoSteps && (
            <div className="stepper-wrap">
              <Stepper current={step} onSelect={goToStep} disabled={isRendering} />
              {isRendering && (
                <span className="stepper-lock">
                  <Icon name="clock" size={15} /> Rendering in progress
                </span>
              )}
            </div>
          )}

          {largeVideoWarning && (
            <div className="inline-message is-warning video-warning-banner" role="status" data-testid="large-video-warning">
              <Icon name="alert" size={18} />
              <span>{largeVideoWarning}</span>
            </div>
          )}

          {step === 1 || !video ? (
            <UploadStep video={video} onVideoReady={handleVideoReady} onContinue={() => goToStep(2)} />
          ) : step === 2 && selectedClip ? (
            <EditorStep
              video={video}
              clips={clips}
              selectedClip={selectedClip}
              selectedClipId={selectedClip.id}
              style={style}
              font={font}
              output={outputSpec}
              targetLength={targetLength}
              onTargetLengthChange={handleTargetLengthChange}
              splitBy={splitBy}
              onSplitByChange={handleSplitByChange}
              clipCount={clipCount}
              onClipCountChange={handleClipCountChange}
              onApplyAutoSplit={handleApplyAutoSplit}
              focusQuestion={focusQuestion}
              onFocusQuestionChange={handleFocusQuestionChange}
              onFindMoments={handleFindMoments}
              onFindBestMoments={handleFindBestMoments}
              focusFeedback={focusFeedback}
              onClipFromTime={handleClipFromTime}
              onSelectClip={setSelectedClipId}
              onAddClip={handleAddClip}
              onDeleteClip={handleDeleteClip}
              onUpdateClipStart={handleUpdateClipStart}
              onUpdateClipEnd={handleUpdateClipEnd}
              onUpdateScript={handleUpdateScript}
              onApplyScript={handleApplyScript}
              onAddCaption={handleAddCaption}
              onUpdateCaption={handleUpdateCaption}
              onDeleteCaption={handleDeleteCaption}
              onBack={() => goToStep(1)}
              onContinue={() => goToStep(3)}
            />
          ) : step === 3 ? (
            <StyleStep
              video={video}
              clip={selectedClip ?? clips[0]}
              clipIndex={selectedClipIndex}
              style={style}
              output={outputSpec}
              onChange={handleStyleChange}
              onBack={() => goToStep(2)}
              onContinue={() => goToStep(4)}
            />
          ) : (
            <ExportStep
              video={video}
              clips={clips}
              results={results}
              focusQuestion={focusQuestion}
              font={font}
              aspectMode={aspectMode}
              output={outputSpec}
              rendering={rendering}
              renderError={renderError}
              dirtyNotice={dirtyNotice}
              onAspectChange={setAspectMode}
              onRender={(ids) => void renderClips(ids)}
              onCancel={handleCancelRender}
              onBack={() => goToStep(3)}
            />
          )}
        </div>
      </main>

      <footer className="site-footer">
        <div className="footer-inner">
          <span>
            <strong>CaptionCut</strong> — free captioned clips, made in your browser.
          </span>
          <span>
            {video
              ? `Editing ${video.youtube?.title ?? video.name} · ${formatClock(video.duration)}`
              : "No accounts · No paid APIs · On-device rendering"}
          </span>
        </div>
      </footer>
    </div>
  );
}

