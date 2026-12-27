import type { Caption, Clip, TranscriptCue } from "../types";
import { MAX_CLIP_SECONDS, MIN_CLIP_SECONDS, clamp, formatClock, makeId, roundMs } from "./format";

const MAX_WORDS_PER_CAPTION = 7;
const MAX_CHARS_PER_CAPTION = 42;

export type HighlightPlan = {
  clips: Clip[];
  keywords: string[];
  matchedCueCount: number;
  requestedCount: number;
  clipLength: number;
  error: string | null;
};

const STOP_WORDS = new Set([
  "a", "about", "after", "all", "also", "am", "an", "and", "any", "are", "as", "at", "be", "because", "been",
  "before", "best", "big", "but", "by", "can", "clip", "clips", "could", "did", "do", "does", "explain",
  "explains", "favorite", "favourite", "find", "first", "for", "from", "funniest", "funny", "get", "good",
  "got", "great", "had", "happen", "happens", "happening", "has", "have", "he", "her", "him", "his", "how",
  "i", "if", "important", "in", "interesting", "into", "is", "it", "its", "just", "key", "last", "like",
  "look", "looking", "made", "main", "make", "makes", "me", "mention", "mentions", "moment", "moments", "my",
  "need", "of", "on", "one", "or", "our", "part", "parts", "really", "said", "say", "says", "second",
  "section", "sections", "she", "should", "show", "shows", "small", "so", "some", "stuff", "take", "talk",
  "talks", "talking", "tell", "tells", "than", "that", "the", "their", "them", "then", "there", "these",
  "they", "thing", "things", "this", "those", "three", "to", "too", "two", "us", "video", "videos", "want",
  "was", "we", "were", "what", "when", "where", "which", "who", "why", "will", "with", "would", "you",
  "your",
]);

/** A small, forgiving stemmer so "price", "pricing" and "prices" can match. */
function stem(word: string): string {
  let value = word.toLowerCase();
  if (value.length <= 3) return value;
  if (value.endsWith("ies") && value.length > 4) value = `${value.slice(0, -3)}y`;
  else if (value.endsWith("ing") && value.length > 4) value = value.slice(0, -3);
  else if (value.endsWith("ed") && value.length > 3) value = value.slice(0, -2);
  else if (value.endsWith("es") && value.length > 4) value = value.slice(0, -2);
  else if (value.endsWith("s") && !value.endsWith("ss")) value = value.slice(0, -1);
  if (value.length > 3 && value.endsWith("e")) value = value.slice(0, -1);
  return value;
}

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(Boolean);
}

export function extractKeywords(question: string): Array<{ stem: string; display: string }> {
  const seen = new Set<string>();
  const result: Array<{ stem: string; display: string }> = [];
  for (const token of tokenize(question)) {
    if (token.length < 2 || STOP_WORDS.has(token)) continue;
    const stemmed = stem(token);
    if (stemmed.length < 2 || STOP_WORDS.has(stemmed) || seen.has(stemmed)) continue;
    seen.add(stemmed);
    result.push({ stem: stemmed, display: token });
  }
  return result;
}

function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function captionsForWindow(cues: TranscriptCue[], start: number, end: number): { captions: Caption[]; script: string } {
  const clipDuration = end - start;
  const chunks: Array<{ text: string; start: number; end: number }> = [];

  for (const cue of cues) {
    if (cue.end <= start + 0.05 || cue.start >= end - 0.05) continue;
    const text = cue.text.trim();
    if (!text) continue;
    const localStart = Math.max(0, cue.start - start);
    const localEnd = Math.min(clipDuration, cue.end - start);
    if (localEnd - localStart < 0.05) continue;

    const previous = chunks[chunks.length - 1];
    if (previous) {
      const joinedWords = countWords(previous.text) + countWords(text);
      const joinedLength = previous.text.length + 1 + text.length;
      const gap = localStart - previous.end;
      if (joinedWords <= MAX_WORDS_PER_CAPTION && joinedLength <= MAX_CHARS_PER_CAPTION && gap <= 0.65) {
        previous.text = `${previous.text} ${text}`;
        previous.end = Math.max(previous.end, localEnd);
        continue;
      }
    }
    chunks.push({ text, start: localStart, end: localEnd });
  }

  const captions: Caption[] = [];
  for (const chunk of chunks) {
    const captionStart = roundMs(clamp(chunk.start, 0, clipDuration));
    const rawEnd = Math.max(chunk.end, captionStart + 0.1);
    const captionEnd = roundMs(clamp(rawEnd, 0, clipDuration));
    if (captionEnd - captionStart < 0.05) continue;
    captions.push({ id: makeId("cap"), text: chunk.text, start: captionStart, end: captionEnd });
  }

  return { captions, script: captions.map((caption) => caption.text).join(" ") };
}

/**
 * Build clip suggestions around transcript lines that match the words in the
 * user's "What should we look for?" answer. Matching is word based; there is no
 * AI model and no guesswork about what the video says.
 */
export function buildHighlightClips(params: {
  transcript: TranscriptCue[];
  question: string;
  duration: number;
  maxClips: number;
  preferredLength: number;
}): HighlightPlan {
  const { transcript, question, duration, maxClips, preferredLength } = params;
  const keywords = extractKeywords(question);
  const empty: HighlightPlan = {
    clips: [],
    keywords: keywords.map((keyword) => keyword.display),
    matchedCueCount: 0,
    requestedCount: Math.max(0, maxClips),
    clipLength: 0,
    error: null,
  };

  if (keywords.length === 0) {
    return {
      ...empty,
      error:
        "Type specific words that are likely to be said in the video, such as \"pricing\", \"guarantee\" or a short phrase.",
    };
  }
  if (!Number.isFinite(duration) || duration < MIN_CLIP_SECONDS - 0.001) {
    return { ...empty, error: "This video is too short to make a 15-second clip." };
  }

  const hits: Array<{ cue: TranscriptCue; score: number; matched: string[] }> = [];
  for (const cue of transcript) {
    const cueStems = new Set(tokenize(cue.text).map(stem));
    const matched = keywords.filter((keyword) => cueStems.has(keyword.stem));
    if (matched.length > 0) {
      hits.push({ cue, score: matched.length, matched: matched.map((keyword) => keyword.display) });
    }
  }

  if (hits.length === 0) {
    return {
      ...empty,
      error: `No transcript lines matched ${keywords.map((keyword) => `"${keyword.display}"`).join(", ")}. Try other words that are likely to be said in the video, or use the split controls below.`,
    };
  }

  const maxNonOverlapping = Math.floor((duration + 0.0001) / MIN_CLIP_SECONDS);
  const targetCount = Math.max(1, Math.min(Math.floor(maxClips), maxNonOverlapping));
  const evenLength = duration / targetCount;
  const clipLength = roundMs(clamp(Math.min(preferredLength, evenLength), MIN_CLIP_SECONDS, MAX_CLIP_SECONDS));

  type Accepted = { start: number; end: number; hit: (typeof hits)[number] };
  const accepted: Accepted[] = [];
  const prioritized = hits
    .slice()
    .sort((a, b) => b.score - a.score || a.cue.start - b.cue.start || a.cue.end - b.cue.end);

  for (const hit of prioritized) {
    if (accepted.length >= targetCount) break;
    const start = roundMs(clamp(hit.cue.start - clipLength * 0.32, 0, Math.max(0, duration - clipLength)));
    const end = roundMs(Math.min(duration, start + clipLength));
    if (end - start < MIN_CLIP_SECONDS - 0.001) continue;
    const overlaps = accepted.some((item) => start < item.end - 0.05 && end > item.start + 0.05);
    if (overlaps) continue;
    accepted.push({ start, end, hit });
  }

  if (accepted.length === 0) {
    return {
      ...empty,
      error: "Matching moments were found, but they were too close together to make separate 15–35 second clips.",
    };
  }

  accepted.sort((a, b) => a.start - b.start);

  const clips: Clip[] = accepted.map((item) => {
    const { captions, script } = captionsForWindow(transcript, item.start, item.end);
    const time = formatClock(item.hit.cue.start);
    return {
      id: makeId("clip"),
      start: item.start,
      end: item.end,
      script,
      captions,
      reason: `Around ${time} · matched ${item.hit.matched.map((term) => `"${term}"`).join(", ")}`,
    };
  });

  return {
    clips,
    keywords: keywords.map((keyword) => keyword.display),
    matchedCueCount: hits.length,
    requestedCount: targetCount,
    clipLength,
    error: null,
  };
}
