import { useState } from "react";
import type {
  Caption,
  CaptionFont,
  CaptionStyle,
  Clip,
  FocusFeedback,
  OutputSpec,
  SplitMode,
  VideoMeta,
} from "../types";
import {
  MAX_SCRIPT_CHARS,
  findOverlaps,
  formatCaptionTime,
  validateScript,
} from "../lib/captions";
import {
  MAX_CLIPS,
  createExtraClip,
  getClipCountBounds,
  getEndBounds,
  getStartBounds,
  planAutoSplit,
  planCountSplit,
} from "../lib/clips";
import { clamp, formatClock, formatSeconds } from "../lib/format";
import { MAX_BEST_MOMENTS, getBestMomentCapacity } from "../lib/highlights";
import { Icon } from "./Icon";
import { Preview } from "./Preview";

type EditorStepProps = {
  video: VideoMeta;
  clips: Clip[];
  selectedClip: Clip;
  selectedClipId: string;
  style: CaptionStyle;
  font: CaptionFont;
  output: OutputSpec;
  targetLength: number;
  onTargetLengthChange: (seconds: number) => void;
  splitBy: SplitMode;
  onSplitByChange: (mode: SplitMode) => void;
  clipCount: number;
  onClipCountChange: (count: number) => void;
  onApplyAutoSplit: () => void;
  focusQuestion: string;
  onFocusQuestionChange: (value: string) => void;
  onFindMoments: () => void;
  onFindBestMoments: () => void;
  focusFeedback: FocusFeedback | null;
  onClipFromTime: (absoluteTime: number) => void;
  onSelectClip: (clipId: string) => void;
  onAddClip: () => void;
  onDeleteClip: (clipId: string) => void;
  onUpdateClipStart: (clipId: string, start: number) => void;
  onUpdateClipEnd: (clipId: string, end: number) => void;
  onUpdateScript: (clipId: string, script: string) => void;
  onApplyScript: (clipId: string) => void;
  onAddCaption: (clipId: string) => void;
  onUpdateCaption: (clipId: string, captionId: string, patch: Partial<Pick<Caption, "text" | "start" | "end">>) => void;
  onDeleteCaption: (clipId: string, captionId: string) => void;
  onBack: () => void;
  onContinue: () => void;
};

const COUNT_PRESETS = [3, 5, 10, 20, 30];

export function EditorStep({
  video,
  clips,
  selectedClip,
  selectedClipId,
  style,
  font,
  output,
  targetLength,
  onTargetLengthChange,
  splitBy,
  onSplitByChange,
  clipCount,
  onClipCountChange,
  onApplyAutoSplit,
  focusQuestion,
  onFocusQuestionChange,
  onFindMoments,
  onFindBestMoments,
  focusFeedback,
  onClipFromTime,
  onSelectClip,
  onAddClip,
  onDeleteClip,
  onUpdateClipStart,
  onUpdateClipEnd,
  onUpdateScript,
  onApplyScript,
  onAddCaption,
  onUpdateCaption,
  onDeleteCaption,
  onBack,
  onContinue,
}: EditorStepProps) {
  const [captionError, setCaptionError] = useState<{ clipId: string; message: string } | null>(null);

  const selectedIndex = Math.max(0, clips.findIndex((clip) => clip.id === selectedClipId));
  const duration = selectedClip.end - selectedClip.start;
  const startBounds = getStartBounds(selectedClip, video.duration);
  const endBounds = getEndBounds(selectedClip, video.duration);
  const countBounds = getClipCountBounds(video.duration);
  const plan =
    splitBy === "count"
      ? planCountSplit(video.duration, clipCount)
      : planAutoSplit(video.duration, targetLength);
  const overlaps = findOverlaps(selectedClip.captions);
  const errorForSelectedClip = captionError?.clipId === selectedClip.id ? captionError.message : null;
  const canAddClip = createExtraClip(clips, video.duration) !== null && clips.length < MAX_CLIPS;
  const hasTranscript = Boolean(video.youtube && video.youtube.transcript.length > 0);
  const transcript = video.youtube?.transcript ?? [];
  const bestMomentCapacity = getBestMomentCapacity(video.duration);

  const handleSplitScript = () => {
    const problem = validateScript(selectedClip.script);
    if (problem) {
      setCaptionError({ clipId: selectedClip.id, message: problem });
      return;
    }
    setCaptionError(null);
    onApplyScript(selectedClip.id);
  };

  const countDisabledReason = (count: number) => {
    if (count > countBounds.max) {
      return `This video is too short for ${count} clips. ${count} clips of 15 seconds need at least ${formatClock(count * 15)}.`;
    }
    return `This video is too long for ${count} clips of at most 35 seconds. Use at least ${countBounds.min} clips.`;
  };

  const countLimitHint =
    countBounds.max < 20
      ? `This video can make at most ${countBounds.max} clip${countBounds.max === 1 ? "" : "s"} of 15 seconds or more. For 20 clips, use a video of at least 5:00; for 30 clips, at least 7:30.`
      : countBounds.max < 30
        ? `This video can make up to ${countBounds.max} clips. For 30 clips, use a video of at least 7:30.`
        : null;
  const estimateText = plan
    ? plan.count === 1
      ? `One clip of ${formatSeconds(plan.clipLength)}.`
      : `${plan.count} clips of about ${formatSeconds(plan.clipLength)} each.`
    : "This video cannot be split with this setting.";

  return (
    <div className="editor-page">
      <div className="workspace-grid">
        <aside className="preview-col">
          <div className="preview-card card">
            <div className="preview-head">
              <div>
                <p className="eyebrow">Clip {selectedIndex + 1} preview</p>
                <h2>
                  {formatClock(selectedClip.start)} – {formatClock(selectedClip.end)}
                </h2>
              </div>
              <span className="duration-badge">{formatSeconds(duration)}</span>
            </div>
            <Preview
              video={video}
              clip={selectedClip}
              style={style}
              font={font}
              output={output}
              onClipFromTime={onClipFromTime}
            />
            {selectedClip.reason && (
              <p className="clip-reason preview-reason" data-testid="clip-reason">
                <Icon name="sparkles" size={15} />
                {selectedClip.reason}
              </p>
            )}
            <p className="preview-footnote">
              <Icon name="info" size={15} />
              {output.description}. The downloaded file has the same crop and caption style.
            </p>
          </div>
        </aside>

        <div className="editor-col">
          <section className="card panel focus-panel" aria-labelledby="focus-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Step 2 · What to clip</p>
                <h2 id="focus-heading">What should we look for in this video?</h2>
              </div>
              {hasTranscript ? (
                <span className="status-tag is-success" data-testid="transcript-status">
                  <Icon name="captions" size={14} /> Transcript ready
                </span>
              ) : (
                <span className="status-tag is-muted" data-testid="transcript-status">
                  No transcript
                </span>
              )}
            </div>
            <p className="panel-lead">
              Let CaptionCut rank the whole transcript for you, or search for words you want to hear. The best-moments
              button picks up to {MAX_BEST_MOMENTS} separate clips that stay under 35 seconds. Each clip starts and ends
              on a full sentence, and clips can have different lengths. Every clip gets captions from the transcript.
            </p>
            {hasTranscript && (
              <div className="focus-best-row">
                <button
                  type="button"
                  className="btn primary"
                  onClick={onFindBestMoments}
                  data-testid="find-best-moments-button"
                >
                  <Icon name="sparkles" size={18} /> Find the best moments
                </button>
                <span className="hint">
                  Ranks hooks, questions, reactions, strong words and fast speech in the transcript. No AI and no audio
                  listening.
                </span>
              </div>
            )}
            <form
              className="focus-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (hasTranscript && focusQuestion.trim()) onFindMoments();
              }}
            >
              <div className="url-row focus-row">
                <input
                  id="focus-question"
                  type="text"
                  autoComplete="off"
                  maxLength={240}
                  placeholder={
                    hasTranscript
                      ? 'Or type words to search, such as pricing, guarantee, or "never gonna"'
                      : "Type words to look for (needs a transcript)"
                  }
                  value={focusQuestion}
                  onChange={(event) => onFocusQuestionChange(event.target.value)}
                  data-testid="focus-question"
                />
                {hasTranscript && (
                  <button
                    type="submit"
                    className="btn secondary"
                    disabled={!focusQuestion.trim()}
                    data-testid="find-moments-button"
                  >
                    <Icon name="captions" size={18} /> Search these words
                  </button>
                )}
              </div>
            </form>

            {hasTranscript ? (
              <p className="hint transcript-hint" data-testid="transcript-hint">
                <Icon name="captions" size={15} />
                Transcript: {video.youtube?.transcriptLabel ?? "Captions"} · {transcript.length} lines.{" "}
                {`“Find the best moments” ranks the whole transcript and uses its own count. Word search uses the matching words and the clip count setting below.`}
                {bestMomentCapacity < MAX_BEST_MOMENTS &&
                  ` This video can fit up to ${bestMomentCapacity} clips of 15 seconds or more. For ${MAX_BEST_MOMENTS} moments, use a video of at least 7:30.`}
              </p>
            ) : (
              <p className="hint transcript-hint" data-testid="focus-no-transcript">
                <Icon name="info" size={15} />
                {video.youtube ? "YouTube gave no English captions for this video" : "Uploaded videos have no transcript"}
                , so CaptionCut cannot search it for you. Your answer stays as a checklist: use “Clip from here” in the
                preview to mark moments you find, or split by length or count below.
              </p>
            )}

            {focusFeedback && (
              <p
                className={`inline-message ${
                  focusFeedback.kind === "error" ? "is-error" : focusFeedback.kind === "success" ? "is-success" : "is-info"
                }`}
                role={focusFeedback.kind === "error" ? "alert" : "status"}
                data-testid="focus-feedback"
              >
                <Icon name={focusFeedback.kind === "error" ? "alert" : focusFeedback.kind === "success" ? "check" : "info"} size={17} />
                <span>{focusFeedback.text}</span>
              </p>
            )}
          </section>

          <section className="card panel" aria-labelledby="split-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Step 2 · Clip count &amp; length</p>
                <h2 id="split-heading">Split the video into 15–35 second clips</h2>
              </div>
            </div>

            <div className="split-mode-tabs" role="tablist" aria-label="Choose how to split the video">
              <button
                type="button"
                role="tab"
                aria-selected={splitBy === "length"}
                className={`mode-tab${splitBy === "length" ? " is-active" : ""}`}
                onClick={() => onSplitByChange("length")}
                data-testid="split-by-length"
              >
                By clip length
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={splitBy === "count"}
                className={`mode-tab${splitBy === "count" ? " is-active" : ""}`}
                onClick={() => onSplitByChange("count")}
                data-testid="split-by-count"
              >
                By number of clips
              </button>
            </div>

            {splitBy === "length" ? (
              <div className="split-controls">
                <div className="range-field">
                  <div className="range-label-row">
                    <label htmlFor="target-length">Target clip length</label>
                    <strong data-testid="target-length-value">{targetLength} s</strong>
                  </div>
                  <input
                    id="target-length"
                    type="range"
                    min={15}
                    max={35}
                    step={1}
                    value={targetLength}
                    onChange={(event) => onTargetLengthChange(Number(event.target.value))}
                    data-testid="target-length"
                  />
                  <div className="range-scale" aria-hidden="true">
                    <span>15 s</span>
                    <span>35 s</span>
                  </div>
                </div>

                <div className="split-summary">
                  <p data-testid="split-estimate">{estimateText}</p>
                  <p className="hint">
                    CaptionCut splits evenly, so every clip stays inside 15–35 seconds. Re-splitting replaces the clips
                    and their captions.
                  </p>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={onApplyAutoSplit}
                    disabled={!plan}
                    data-testid="auto-split-button"
                  >
                    <Icon name="refresh" size={18} />
                    {clips.length > 0 ? "Re-split video" : "Split video"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="split-controls count-controls">
                <div className="count-field">
                  <div className="field-head">
                    <span className="field-label">How many clips?</span>
                    <span className="field-count" data-testid="clip-count-allowed">
                      Allowed for this video: {countBounds.min}–{countBounds.max}
                    </span>
                  </div>
                  <div className="count-presets" role="group" aria-label="Clip count presets">
                    {COUNT_PRESETS.map((value) => {
                      const allowed = value >= countBounds.min && value <= countBounds.max;
                      return (
                        <button
                          key={value}
                          type="button"
                          className={`count-preset${clipCount === value ? " is-active" : ""}`}
                          aria-pressed={clipCount === value}
                          onClick={() => onClipCountChange(value)}
                          disabled={!allowed}
                          title={allowed ? `${value} clips` : countDisabledReason(value)}
                          data-testid={`clip-count-preset-${value}`}
                        >
                          {value}
                        </button>
                      );
                    })}
                  </div>
                  <div className="custom-count-row">
                    <label htmlFor="clip-count">Or type a number</label>
                    <input
                      id="clip-count"
                      type="number"
                      inputMode="numeric"
                      min={countBounds.min}
                      max={countBounds.max}
                      step={1}
                      value={clipCount}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (event.target.value !== "" && Number.isFinite(value)) {
                          onClipCountChange(clamp(Math.round(value), countBounds.min, countBounds.max));
                        }
                      }}
                      data-testid="clip-count-input"
                    />
                  </div>
                  {countLimitHint && (
                    <p className="hint count-limit-hint" data-testid="count-limit-hint">
                      {countLimitHint}
                    </p>
                  )}
                </div>

                <div className="split-summary">
                  <p data-testid="split-estimate">{estimateText}</p>
                  <p className="hint">
                    Every clip must stay 15–35 seconds, so the number of clips has a minimum and a maximum for each
                    video. Re-splitting replaces all clips and their captions.
                  </p>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={onApplyAutoSplit}
                    disabled={!plan}
                    data-testid="auto-split-button"
                  >
                    <Icon name="refresh" size={18} />
                    {plan ? `Split into ${plan.count} clips` : "Split video"}
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="clip-strip" aria-label="Clips">
            <div className="clip-tabs" role="tablist" aria-label="Choose a clip">
              {clips.map((clip, index) => {
                const active = clip.id === selectedClip.id;
                const spoken = clip.captions.filter((caption) => caption.text.trim()).length;
                return (
                  <button
                    key={clip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`clip-tab${active ? " is-active" : ""}`}
                    onClick={() => {
                      setCaptionError(null);
                      onSelectClip(clip.id);
                    }}
                    title={clip.reason}
                    data-testid={`clip-tab-${index}`}
                  >
                    <span className="clip-tab-top">
                      <strong>Clip {index + 1}</strong>
                      <span className="clip-tab-length">{formatSeconds(clip.end - clip.start)}</span>
                    </span>
                    <span className="clip-tab-meta">
                      {formatClock(clip.start)}–{formatClock(clip.end)} · {spoken} caption{spoken === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                className="clip-tab clip-tab-add"
                onClick={() => {
                  setCaptionError(null);
                  onAddClip();
                }}
                disabled={!canAddClip}
                data-testid="add-clip-button"
                title={canAddClip ? "Add another clip" : `Clip limit reached (${MAX_CLIPS} clips)`}
              >
                <Icon name="plus" size={18} />
                Add clip
              </button>
            </div>
          </section>

          <section className="card panel clip-editor" aria-labelledby="clip-editor-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Editing</p>
                <h2 id="clip-editor-heading">Clip {selectedIndex + 1}</h2>
              </div>
              {clips.length > 1 && (
                <button
                  type="button"
                  className="btn ghost small danger"
                  onClick={() => onDeleteClip(selectedClip.id)}
                  data-testid="delete-clip-button"
                >
                  <Icon name="trash" size={16} />
                  Delete clip
                </button>
              )}
            </div>

            {selectedClip.reason && (
              <p className="clip-reason" data-testid="clip-editor-reason">
                <Icon name="sparkles" size={15} />
                {selectedClip.reason}
              </p>
            )}

            <div className="trim-block">
              <div className="range-field">
                <div className="range-label-row">
                  <label htmlFor="clip-start">Start</label>
                  <strong data-testid="clip-start-value">{formatClock(selectedClip.start)}</strong>
                </div>
                <input
                  id="clip-start"
                  type="range"
                  min={startBounds.min}
                  max={Math.max(startBounds.min + 0.001, startBounds.max)}
                  step={0.05}
                  value={Math.min(startBounds.max, Math.max(startBounds.min, selectedClip.start))}
                  onChange={(event) => onUpdateClipStart(selectedClip.id, Number(event.target.value))}
                  disabled={startBounds.max - startBounds.min < 0.01}
                  aria-label="Clip start time"
                  data-testid="clip-start"
                />
              </div>
              <div className="range-field">
                <div className="range-label-row">
                  <label htmlFor="clip-end">End</label>
                  <strong data-testid="clip-end-value">{formatClock(selectedClip.end)}</strong>
                </div>
                <input
                  id="clip-end"
                  type="range"
                  min={endBounds.min}
                  max={Math.max(endBounds.min + 0.001, endBounds.max)}
                  step={0.05}
                  value={Math.min(endBounds.max, Math.max(endBounds.min, selectedClip.end))}
                  onChange={(event) => onUpdateClipEnd(selectedClip.id, Number(event.target.value))}
                  disabled={endBounds.max - endBounds.min < 0.01}
                  aria-label="Clip end time"
                  data-testid="clip-end"
                />
              </div>
              <p className="hint trim-hint" data-testid="clip-length-info">
                <Icon name="check" size={15} />
                Length {formatSeconds(duration)}. Each clip must stay between 15 and 35 seconds. Caption times stretch
                with the clip when you trim.
              </p>
            </div>

            <div className="script-block">
              <div className="field-head">
                <label htmlFor="script-input">Script for this clip</label>
                <span className="field-count">
                  {selectedClip.script.length}/{MAX_SCRIPT_CHARS}
                </span>
              </div>
              <textarea
                id="script-input"
                rows={4}
                value={selectedClip.script}
                maxLength={MAX_SCRIPT_CHARS}
                placeholder={"Paste or type what is said in this clip.\nExample: Welcome back! Today I am showing you three quick ways to save time in the kitchen."}
                onChange={(event) => {
                  if (errorForSelectedClip) setCaptionError(null);
                  onUpdateScript(selectedClip.id, event.target.value);
                }}
                data-testid="script-input"
              />
              <p className="hint">
                Captions are not transcribed from audio. For videos with a transcript, “Find the best moments” and word
                search fill captions from the real caption timing. Otherwise, this app takes your words, splits them
                into short chunks (up to 7 words or 42 characters), and spreads them across the clip by word count.
                With word-by-word captions on, up to 3 words show on screen at a time. Adjust any time below.
              </p>
              <div className="button-row">
                <button type="button" className="btn primary" onClick={handleSplitScript} data-testid="split-script-button">
                  <Icon name="captions" size={18} />
                  Split &amp; time captions
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setCaptionError(null);
                    onAddCaption(selectedClip.id);
                  }}
                  data-testid="add-caption-button"
                >
                  <Icon name="plus" size={18} /> Add one caption
                </button>
              </div>
              {errorForSelectedClip && (
                <p className="inline-message is-error" role="alert" data-testid="caption-error">
                  <Icon name="alert" size={17} />
                  <span>{errorForSelectedClip}</span>
                </p>
              )}
            </div>

            <div className="captions-block">
              <div className="field-head">
                <h3>Captions on this clip ({selectedClip.captions.length})</h3>
                <span className="field-count">Times are seconds from clip start</span>
              </div>

              {selectedClip.captions.length === 0 ? (
                <div className="empty-captions">
                  <Icon name="captions" size={22} />
                  <p>
                    No captions yet. Paste a script above and press “Split &amp; time captions”, add one by hand, or use
                    “Find the best moments” or word search for a video with a transcript.
                  </p>
                </div>
              ) : (
                <ul className="caption-list">
                  {selectedClip.captions.map((caption, index) => (
                    <li key={caption.id} className="caption-row" data-testid={`caption-row-${index}`}>
                      <span className="caption-index">{index + 1}</span>
                      <div className="caption-fields">
                        <input
                          type="text"
                          className="caption-text-input"
                          value={caption.text}
                          placeholder="Caption text"
                          aria-label={`Caption ${index + 1} text`}
                          onChange={(event) => onUpdateCaption(selectedClip.id, caption.id, { text: event.target.value })}
                          data-testid={`caption-text-${index}`}
                        />
                        <div className="caption-times">
                          <label>
                            <span>Start</span>
                            <input
                              type="number"
                              min={0}
                              max={duration}
                              step={0.1}
                              value={caption.start}
                              onChange={(event) => {
                                const value = Number(event.target.value);
                                if (event.target.value !== "" && Number.isFinite(value)) {
                                  onUpdateCaption(selectedClip.id, caption.id, { start: value });
                                }
                              }}
                              onFocus={(event) => event.currentTarget.select()}
                              aria-label={`Caption ${index + 1} start time in seconds`}
                              data-testid={`caption-start-${index}`}
                            />
                            <span className="unit">s</span>
                          </label>
                          <span className="time-arrow" aria-hidden="true">
                            →
                          </span>
                          <label>
                            <span>End</span>
                            <input
                              type="number"
                              min={0}
                              max={duration}
                              step={0.1}
                              value={caption.end}
                              onChange={(event) => {
                                const value = Number(event.target.value);
                                if (event.target.value !== "" && Number.isFinite(value)) {
                                  onUpdateCaption(selectedClip.id, caption.id, { end: value });
                                }
                              }}
                              onFocus={(event) => event.currentTarget.select()}
                              aria-label={`Caption ${index + 1} end time in seconds`}
                              data-testid={`caption-end-${index}`}
                            />
                            <span className="unit">s</span>
                          </label>
                          <span className="caption-duration" aria-hidden="true">
                            {formatCaptionTime(Math.max(0, caption.end - caption.start))}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => onDeleteCaption(selectedClip.id, caption.id)}
                        aria-label={`Delete caption ${index + 1}`}
                        title="Delete caption"
                        data-testid={`caption-delete-${index}`}
                      >
                        <Icon name="trash" size={17} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {overlaps.length > 0 && (
                <p className="inline-message is-warning" role="status" data-testid="overlap-warning">
                  <Icon name="alert" size={17} />
                  <span>
                    Some captions overlap in time, so they will be drawn on top of each other. Change a start or end time
                    so each caption has its own slot.
                  </span>
                </p>
              )}
            </div>
          </section>
        </div>
      </div>

      <div className="step-footer">
        <button type="button" className="btn ghost" onClick={onBack} data-testid="back-to-upload">
          <Icon name="arrowLeft" size={18} />
          Back
        </button>
        <div className="step-footer-right">
          <span className="footer-hint">Next: pick a caption font, colour and box.</span>
          <button type="button" className="btn primary large" onClick={onContinue} data-testid="continue-to-style">
            Choose font &amp; style
            <Icon name="arrowRight" size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
