import type { Caption, CaptionStyle, VideoMeta } from "../types";
import { clamp, roundMs } from "./format";

const MAX_WORDS_PER_CAPTION = 7;
const MAX_CHARS_PER_CAPTION = 42;

export const MAX_SCRIPT_CHARS = 6000;

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function chunkWords(words: string[], maxWords: number, maxChars: number): string[] {
  const chunks: string[] = [];
  let current: string[] = [];

  for (const word of words) {
    const candidate = [...current, word].join(" ");
    if (current.length > 0 && (current.length >= maxWords || candidate.length > maxChars)) {
      chunks.push(current.join(" "));
      current = [word];
    } else {
      current.push(word);
    }
  }
  if (current.length > 0) chunks.push(current.join(" "));
  return chunks;
}

/**
 * Split a pasted script into short caption-sized chunks. Line breaks are kept
 * as caption boundaries. Sentences are split at punctuation, and long
 * sentences are broken into chunks of at most 7 words or 42 characters.
 */
export function splitScriptIntoChunks(script: string): string[] {
  const normalized = script.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!normalized) return [];

  const allChunks: string[] = [];

  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const sentences = line.match(/[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g) ?? [line];
    const lineChunks: string[] = [];

    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;
      const words = sentence.split(/\s+/);
      if (words.length <= MAX_WORDS_PER_CAPTION && sentence.length <= MAX_CHARS_PER_CAPTION) {
        lineChunks.push(sentence);
      } else {
        lineChunks.push(...chunkWords(words, MAX_WORDS_PER_CAPTION, MAX_CHARS_PER_CAPTION));
      }
    }

    // Join tiny neighbours (for example "Hi." + "Welcome back.") when they fit.
    const merged: string[] = [];
    for (const chunk of lineChunks) {
      const previous = merged[merged.length - 1];
      if (
        previous &&
        countWords(`${previous} ${chunk}`) <= MAX_WORDS_PER_CAPTION &&
        `${previous} ${chunk}`.length <= MAX_CHARS_PER_CAPTION
      ) {
        merged[merged.length - 1] = `${previous} ${chunk}`;
      } else {
        merged.push(chunk);
      }
    }
    allChunks.push(...merged);
  }

  return allChunks;
}

/**
 * Turn a script into timed captions for one clip. Captions are spread across
 * the clip in proportion to how many words each one has, with a small gap.
 * This is text timing, not speech recognition.
 */
export function buildTimedCaptions(script: string, clipDuration: number, idFactory: () => string): Caption[] {
  const chunks = splitScriptIntoChunks(script);
  if (chunks.length === 0 || clipDuration <= 0) return [];

  const gap = Math.min(0.08, clipDuration * 0.015 / Math.max(1, chunks.length));
  const spokenDuration = Math.max(0.1, clipDuration - gap * (chunks.length - 1));
  const wordsPerChunk = chunks.map(countWords);
  const totalWords = wordsPerChunk.reduce((sum, count) => sum + count, 0);

  const captions: Caption[] = [];
  let cursor = 0;

  chunks.forEach((text, index) => {
    const isLast = index === chunks.length - 1;
    const share = totalWords > 0 ? wordsPerChunk[index] / totalWords : 1 / chunks.length;
    const start = roundMs(clamp(cursor, 0, clipDuration));
    const rawEnd = isLast ? clipDuration : cursor + spokenDuration * share;
    const end = roundMs(clamp(Math.max(rawEnd, start + 0.1), 0, clipDuration));
    captions.push({ id: idFactory(), text, start, end });
    cursor = rawEnd + gap;
  });

  // A final guard for rounding: the last caption always reaches the clip end.
  if (captions.length > 0) {
    captions[captions.length - 1].end = roundMs(clipDuration);
  }
  return captions;
}

/** A new, empty caption placed just after the existing captions when possible. */
export function createManualCaption(existing: Caption[], clipDuration: number, idFactory: () => string): Caption {
  const lastEnd = existing.reduce((max, caption) => Math.max(max, caption.end), 0);
  let start = Math.min(lastEnd, Math.max(0, clipDuration - 0.5));
  if (start >= clipDuration - 0.25) start = Math.max(0, clipDuration - 2);
  const end = Math.min(clipDuration, start + 2);
  return {
    id: idFactory(),
    text: "",
    start: roundMs(start),
    end: roundMs(Math.max(end, start + 0.5)),
  };
}

/** Return captions that will actually be drawn, clamped to the clip. */
export function cleanCaptionsForRender(captions: Caption[], clipDuration: number): Array<{ text: string; start: number; end: number }> {
  return captions
    .map((caption) => ({
      text: caption.text.replace(/\r\n?/g, "\n").trim(),
      start: clamp(caption.start, 0, clipDuration),
      end: clamp(caption.end, 0, clipDuration),
    }))
    .filter((caption) => caption.text.length > 0 && caption.end - caption.start > 0.04)
    .sort((a, b) => a.start - b.start);
}

/** Find pairs of captions whose times overlap, so the UI can warn the user. */
export function findOverlaps(captions: Caption[]): Array<[Caption, Caption]> {
  const sorted = captions
    .filter((caption) => caption.text.trim().length > 0)
    .slice()
    .sort((a, b) => a.start - b.start);
  const overlaps: Array<[Caption, Caption]> = [];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].start < sorted[i - 1].end - 0.02) overlaps.push([sorted[i - 1], sorted[i]]);
  }
  return overlaps;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontId: "bebas",
  size: 56,
  color: "#FFFFFF",
  uppercase: true,
  outline: true,
  outlineWidth: 5,
  outlineColor: "#000000",
  background: false,
  backgroundColor: "#000000",
  backgroundOpacity: 0.72,
  position: "bottom",
  wordByWord: true,
  highlightColor: "#FFE14D",
};

export const TEXT_COLORS = ["#FFFFFF", "#FFE14D", "#FF8A3D", "#FF5A36", "#FF7EB6", "#7CF5C4", "#6BD5FF", "#111111"];
export const OUTLINE_COLORS = ["#000000", "#FFFFFF", "#FFE14D"];
export const BACKGROUND_COLORS = ["#000000", "#1F2A44", "#FF5A36", "#FFFFFF"];
export const HIGHLIGHT_COLORS = ["#FFE14D", "#39FF14", "#FF5A36", "#6BD5FF", "#FF7EB6", "#FFFFFF"];

/** Short-form caption style: at most this many words and characters on screen at once. */
export const MAX_WORDS_PER_PAGE = 3;
export const MAX_CHARS_PER_PAGE = 16;

export type CaptionWord = {
  text: string;
  start: number;
  end: number;
};

export type CaptionPage = {
  id: string;
  start: number;
  end: number;
  words: CaptionWord[];
};

/**
 * Turn timed captions into short word-by-word pages (up to 3 words or 16
 * characters) for the active-word caption look used by short videos. Words
 * share the caption's time in proportion to their length. The grouping does
 * not depend on the font, so the live preview and the rendered MP4 match.
 */
export function buildCaptionPages(captions: Array<{ text: string; start: number; end: number }>): CaptionPage[] {
  const pages: CaptionPage[] = [];
  let pageCounter = 0;

  for (const caption of captions) {
    const words = caption.text.trim().split(/\s+/).filter(Boolean);
    const duration = caption.end - caption.start;
    if (words.length === 0 || duration <= 0.04) continue;

    const weights = words.map((word) => word.length + 1);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    let elapsed = 0;
    const timed: CaptionWord[] = words.map((word, index) => {
      const start = caption.start + (duration * elapsed) / totalWeight;
      elapsed += weights[index];
      const end = caption.start + (duration * elapsed) / totalWeight;
      return { text: word, start: roundMs(start), end: roundMs(end) };
    });
    // Keep words inside the caption after rounding.
    timed[0].start = roundMs(caption.start);
    timed[timed.length - 1].end = roundMs(caption.end);
    for (let i = 1; i < timed.length; i += 1) {
      if (timed[i].start < timed[i - 1].end) timed[i].start = timed[i - 1].end;
    }

    let current: CaptionWord[] = [];
    let currentChars = 0;
    const flush = () => {
      if (current.length === 0) return;
      pages.push({
        id: `page-${pageCounter}`,
        start: current[0].start,
        end: current[current.length - 1].end,
        words: current,
      });
      pageCounter += 1;
      current = [];
      currentChars = 0;
    };
    for (const word of timed) {
      const addedChars = current.length === 0 ? word.text.length : currentChars + 1 + word.text.length;
      if (current.length > 0 && (current.length >= MAX_WORDS_PER_PAGE || addedChars > MAX_CHARS_PER_PAGE)) flush();
      current.push(word);
      currentChars = current.length === 1 ? word.text.length : currentChars + 1 + word.text.length;
    }
    flush();
  }
  return pages;
}

/** Find the caption that should show at a given local time. */
export function getActiveCaptions(captions: Caption[], localTime: number): Caption[] {
  return captions.filter(
    (caption) =>
      caption.text.trim().length > 0 &&
      localTime >= caption.start - 0.001 &&
      localTime <= caption.end + 0.001,
  );
}

export function formatCaptionTime(seconds: number): string {
  return `${Math.max(0, seconds).toFixed(2)}s`;
}

export function validateScript(script: string): string | null {
  if (!script.trim()) return "Type or paste a script first, then split it into captions.";
  if (script.length > MAX_SCRIPT_CHARS) return `This script is too long. Keep it under ${MAX_SCRIPT_CHARS} characters per clip.`;
  const chunks = splitScriptIntoChunks(script);
  if (chunks.length === 0) return "The script has no words to split.";
  return null;
}

export function describeTiming(chunks: number[], clipDuration: number): string {
  if (chunks.length === 0) return "";
  return `${chunks.length} caption${chunks.length === 1 ? "" : "s"} across ${clipDuration.toFixed(1)} s`;
}

/** Used for output descriptions in the UI. */
export function aspectShortLabel(meta: Pick<VideoMeta, "width" | "height">): string {
  return meta.width >= meta.height ? "Landscape" : "Portrait";
}
