import type { VideoMeta } from "../types";
import { formatBytes, formatClock } from "./format";

/** Hard limit for source files. Bigger files risk running out of browser memory. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MIN_VIDEO_SECONDS = 15;

const WARN_VIDEO_BYTES = 150 * 1024 * 1024;
const WARN_VIDEO_SECONDS = 180;
const WARN_LONG_SIDE = 1920;

/**
 * A plain-language memory heads-up for long, large or high-resolution videos.
 * Returns null when the video is comfortably small.
 */
export function getLargeVideoWarning(
  video: Pick<VideoMeta, "size" | "duration" | "width" | "height">,
): string | null {
  const notes: string[] = [];
  if (video.size > WARN_VIDEO_BYTES) notes.push(`It is large (${formatBytes(video.size)}).`);
  if (video.duration > WARN_VIDEO_SECONDS) notes.push(`It is long (${formatClock(video.duration)}).`);
  if (Math.max(video.width, video.height) > WARN_LONG_SIDE) {
    notes.push("It is above 1080p, so the output is reduced to 1280 px on its long side.");
  }
  if (notes.length === 0) return null;
  return `${notes.join(" ")} Long or large videos use more memory. Keep this tab open and reload the page if your browser runs out of memory. Rendering many clips takes extra time.`;
}
