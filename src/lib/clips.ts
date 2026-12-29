import type { AspectMode, Clip, OutputSpec, VideoMeta } from "../types";
import { MAX_CLIP_SECONDS, MIN_CLIP_SECONDS, clamp, makeId, roundMs } from "./format";

export type SplitPlan = {
  count: number;
  clipLength: number;
  ranges: Array<{ start: number; end: number }>;
};

/**
 * Plan an even split. The number of clips is the smallest count that keeps
 * every clip at or below the target, limited so no clip is shorter than 15 s.
 * Returns null when the video is too short for a valid clip.
 */
export function planAutoSplit(duration: number, targetSeconds: number): SplitPlan | null {
  if (!Number.isFinite(duration) || duration < MIN_CLIP_SECONDS - 0.001) return null;
  const target = clamp(targetSeconds, MIN_CLIP_SECONDS, MAX_CLIP_SECONDS);
  const maxClips = Math.max(1, Math.floor((duration + 0.0001) / MIN_CLIP_SECONDS));
  const wanted = Math.max(1, Math.ceil((duration - 0.0001) / target));
  let count = Math.min(wanted, maxClips);

  // Defensive guard: keep clip length inside the allowed range even after rounding.
  while (count > 1 && roundMs(duration / count) > MAX_CLIP_SECONDS) count -= 1;
  while (count > 0 && roundMs(duration / count) < MIN_CLIP_SECONDS) count -= 1;
  if (count < 1) return null;

  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < count; i += 1) {
    ranges.push({
      start: roundMs((duration * i) / count),
      end: roundMs((duration * (i + 1)) / count),
    });
  }
  return { count, clipLength: duration / count, ranges };
}

export function buildAutoClips(duration: number, targetSeconds: number): Clip[] {
  const plan = planAutoSplit(duration, targetSeconds);
  if (!plan) return [];
  return plan.ranges.map((range) => ({
    id: makeId("clip"),
    start: range.start,
    end: range.end,
    script: "",
    captions: [],
  }));
}

/** Highest number of clips this app will plan for one video. */
export const MAX_CLIPS = 120;

/**
 * Allowed clip counts for an even split. Every clip must stay between 15 and
 * 35 seconds, so short videos cannot make 20 or 30 clips and long videos need a
 * minimum number of clips.
 */
export function getClipCountBounds(duration: number): { min: number; max: number } {
  if (!Number.isFinite(duration) || duration < MIN_CLIP_SECONDS - 0.001) return { min: 1, max: 0 };
  const max = Math.min(MAX_CLIPS, Math.max(1, Math.floor((duration + 0.0001) / MIN_CLIP_SECONDS)));
  const min = Math.max(1, Math.ceil((duration - 0.0001) / MAX_CLIP_SECONDS));
  return { min: Math.min(min, max), max };
}

/** Plan an even split with an exact number of clips. */
export function planCountSplit(duration: number, count: number): SplitPlan | null {
  const bounds = getClipCountBounds(duration);
  if (bounds.max < 1 || !Number.isInteger(count) || count < bounds.min || count > bounds.max) return null;
  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const start = roundMs((duration * i) / count);
    const end = i === count - 1 ? roundMs(duration) : roundMs((duration * (i + 1)) / count);
    if (end - start < MIN_CLIP_SECONDS - 0.002 || end - start > MAX_CLIP_SECONDS + 0.002) return null;
    ranges.push({ start, end });
  }
  return { count, clipLength: duration / count, ranges };
}

export function buildCountClips(duration: number, count: number): Clip[] {
  const plan = planCountSplit(duration, count);
  if (!plan) return [];
  return plan.ranges.map((range) => ({
    id: makeId("clip"),
    start: range.start,
    end: range.end,
    script: "",
    captions: [],
  }));
}

/** Allowed start range for a clip while keeping it 15 to 35 seconds long. */
export function getStartBounds(clip: Clip, videoDuration: number): { min: number; max: number } {
  const min = Math.max(0, clip.end - MAX_CLIP_SECONDS);
  const max = Math.max(min, Math.min(clip.end - MIN_CLIP_SECONDS, videoDuration - MIN_CLIP_SECONDS));
  return { min, max };
}

/** Allowed end range for a clip while keeping it 15 to 35 seconds long. */
export function getEndBounds(clip: Clip, videoDuration: number): { min: number; max: number } {
  const min = Math.min(videoDuration, clip.start + MIN_CLIP_SECONDS);
  const max = Math.max(min, Math.min(videoDuration, clip.start + MAX_CLIP_SECONDS));
  return { min, max };
}

/**
 * Create an extra clip. It goes in the first free 15 s gap after the current
 * clips when one exists; otherwise it starts near the end of the video.
 */
export function createExtraClip(clips: Clip[], videoDuration: number): Clip | null {
  if (videoDuration < MIN_CLIP_SECONDS) return null;
  let start = 0;
  if (clips.length > 0) {
    const latestEnd = Math.max(...clips.map((clip) => clip.end));
    const remaining = videoDuration - latestEnd;
    if (remaining >= MIN_CLIP_SECONDS) {
      start = latestEnd;
    } else {
      start = Math.max(0, videoDuration - 30);
    }
  }
  const end = Math.min(videoDuration, start + 30);
  return { id: makeId("clip"), start: roundMs(start), end: roundMs(end), script: "", captions: [] };
}

/** Compute the output frame size for a mode. Both dimensions are always even. */
export function getOutputSpec(meta: Pick<VideoMeta, "width" | "height">, aspect: AspectMode): OutputSpec {
  if (aspect === "vertical" || aspect === "vertical-fill") {
    return {
      aspect,
      width: 1080,
      height: 1920,
      description:
        aspect === "vertical-fill"
          ? "Vertical 9:16 · 1080×1920 · full frame with blurred fill"
          : "Vertical 9:16 · 1080×1920 · center crop",
    };
  }
  const sourceW = Math.max(2, meta.width);
  const sourceH = Math.max(2, meta.height);
  const scale = Math.min(1, 1280 / Math.max(sourceW, sourceH));
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return {
    aspect,
    width: even(sourceW * scale),
    height: even(sourceH * scale),
    description: `Original ratio · ${even(sourceW * scale)}×${even(sourceH * scale)}`,
  };
}

/** Keep caption ids stable while times are clamped to a new duration. */
export function rescaleCaptionsToDuration<T extends { start: number; end: number }>(
  captions: T[],
  oldDuration: number,
  newDuration: number,
): T[] {
  if (oldDuration <= 0 || newDuration <= 0) return captions;
  const factor = newDuration / oldDuration;
  return captions.map((caption) => ({
    ...caption,
    start: roundMs(clamp(caption.start * factor, 0, Math.max(0, newDuration - 0.05))),
    end: roundMs(clamp(caption.end * factor, 0.1, newDuration)),
  }));
}
