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

/** The "best moments" finder returns this many clips at most. */
export const MAX_BEST_MOMENTS = 30;
/** Best-moment clips stay strictly below the app's 35 second maximum. */
export const BEST_CLIP_MAX_SECONDS = 34.5;

export type BestMomentsPlan = {
  clips: Clip[];
  requestedCount: number;
  /** How many 15 second clips fit in the video. */
  capacity: number;
  minLength: number;
  maxLength: number;
  error: string | null;
};

export function getBestMomentCapacity(duration: number): number {
  if (!Number.isFinite(duration) || duration < MIN_CLIP_SECONDS - 0.001) return 0;
  return Math.min(MAX_BEST_MOMENTS, Math.floor((duration + 0.0001) / MIN_CLIP_SECONDS));
}

// Word and sound cues that often make a viewer stop scrolling. This is a
// transparent text heuristic, not an AI model and not audio analysis.
const HOOK_PATTERN = /\b(wait|hold on|stop|listen|look at this|look|watch this|watch|check this out|guess what|you won'?t believe|you wont believe|here'?s|this is|turns out|the truth|the secret|nobody|everyone|what if|did you|have you ever|imagine|picture this|so basically|basically)\b/gi;
const QUESTION_WORD_PATTERN = /\b(what|why|how|who|where|when|which|whose|did|do|does|is|are|was|were|can|could|would|should|have|has|will)\b/gi;
const REACTION_PATTERN = /\b(oh my god|oh my gosh|omg|no way|what the hell|what the|holy|whoa|woah|bro|dude|no|yes|wait|stop|help|run|look out|let'?s go|lets go|i can'?t believe|can'?t believe|crazy|insane|unbelievable|unreal|are you kidding|what happened|what is happening|shut up|oh no|ouch|yikes|finally|nice|let'?s do it)\b/gi;
const STRONG_WORD_PATTERN = /\b(secret|free|money|win|won|winner|beat|beats|record|fastest|slowest|hardest|biggest|best|worst|mistake|never|always|actually|literally|really|finally|first|last|new|easy|hard|truth|lie|revealed|surprise|hack|trick|warning|danger|challenge|impossible|guarantee|proof)\b/gi;
const DIRECT_ADDRESS_PATTERN = /\b(you|your|yours|yourself|guys|bro|dude|everyone|everybody|chat|chatting)\b/gi;
const NUMBER_PATTERN = /\b\d+(?:[.,]\d+)?\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion)\b/gi;

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function uniqueNumbers(values: number[]): number[] {
  return Array.from(new Set(values.map((value) => Math.round(value * 1000) / 1000)));
}

function shortQuote(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= 58) return clean;
  const cut = clean.slice(0, 55);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 30 ? lastSpace : 55).trim()}…`;
}

type CueAttention = { score: number; tags: string[] };

function scoreCue(cue: TranscriptCue, rarityBoost: number): CueAttention {
  const text = cue.text.trim();
  const words = tokenize(text);
  const wordCount = words.length;
  if (wordCount === 0) return { score: 0, tags: [] };
  const duration = Math.max(0.2, cue.end - cue.start);
  const speechRate = wordCount / duration;
  const tags: string[] = [];

  const hookCount = countMatches(text, HOOK_PATTERN);
  const questionMarks = (text.match(/\?/g) ?? []).length;
  const questionWords = questionMarks > 0 ? countMatches(text, QUESTION_WORD_PATTERN) : 0;
  const exclamations = (text.match(/!/g) ?? []).length;
  const reactionCount = countMatches(text, REACTION_PATTERN);
  const strongCount = countMatches(text, STRONG_WORD_PATTERN);
  const directCount = countMatches(text, DIRECT_ADDRESS_PATTERN);
  const numberCount = countMatches(text, NUMBER_PATTERN);
  const capsCount = (text.match(/\b[A-Z]{2,}\b/g) ?? []).length;
  const repeatedWords = Math.max(0, words.length - new Set(words).size);
  const signal = cue.signal ?? 0;

  let score = 0.25;
  score += Math.min(2.6, hookCount * 0.9);
  score += Math.min(4.0, questionMarks * 2.2 + questionWords * 0.7);
  score += Math.min(3.0, exclamations * 1.8);
  score += Math.min(3.15, reactionCount * 1.05);
  score += Math.min(1.8, strongCount * 0.55);
  score += Math.min(1.0, directCount * 0.35);
  score += Math.min(0.8, numberCount * 0.3);
  score += Math.min(1.4, capsCount * 0.35);
  score += Math.min(1.5, repeatedWords * 0.45);
  score += Math.min(2.5, signal);
  score += rarityBoost;
  if (speechRate >= 3.5) score += 1.2;
  else if (speechRate >= 2.6) score += 0.6;

  if (hookCount > 0) tags.push("hook");
  if (questionMarks > 0) tags.push("question");
  if (reactionCount > 0) tags.push("reaction");
  if (strongCount > 0) tags.push("strong words");
  if (directCount > 0) tags.push("direct address");
  if (numberCount > 0) tags.push("numbers");
  if (speechRate >= 2.6) tags.push("fast speech");
  if (exclamations > 0 || capsCount > 0) tags.push("shouting");
  if (signal > 0) tags.push("sound tag");

  return { score, tags };
}

type BestCandidate = {
  start: number;
  end: number;
  score: number;
  reasonIndex: number;
  reasonKind: "hook" | "peak";
  tags: string[];
  /** True when both ends sit on caption boundaries. */
  aligned: boolean;
};

function isTerminalCue(text: string): boolean {
  return /[.!?…]["'”’)\]]*$/.test(text.trim());
}

export function buildBestMomentClips(params: { transcript: TranscriptCue[]; duration: number }): BestMomentsPlan {
  const { transcript, duration } = params;
  const capacity = getBestMomentCapacity(duration);
  const empty = (error: string): BestMomentsPlan => ({
    clips: [],
    requestedCount: MAX_BEST_MOMENTS,
    capacity,
    minLength: 0,
    maxLength: 0,
    error,
  });

  if (!Number.isFinite(duration) || duration < MIN_CLIP_SECONDS - 0.001) {
    return empty("This video is too short to make a 15-second clip.");
  }
  if (capacity < 1) return empty("This video is too short to make a 15–35 second clip.");

  const cues = transcript
    .filter((cue) => cue.text.trim().length > 0 && cue.end > 0.05 && cue.start < duration - 0.05)
    .map((cue) => ({ ...cue, start: clamp(cue.start, 0, duration), end: clamp(cue.end, 0, duration) }))
    .filter((cue) => cue.end - cue.start >= 0.05)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (cues.length === 0) return empty("This video has no English transcript lines to rank.");

  const targetCount = capacity;
  const tokenFrequency = new Map<string, number>();
  for (const cue of cues) {
    for (const token of new Set(tokenize(cue.text))) tokenFrequency.set(token, (tokenFrequency.get(token) ?? 0) + 1);
  }
  const attention = cues.map((cue) => {
    let rarityBoost = 0;
    for (const token of new Set(tokenize(cue.text))) {
      if (token.length < 5 || STOP_WORDS.has(token)) continue;
      const frequency = (tokenFrequency.get(token) ?? 0) / cues.length;
      if (frequency < 0.035) rarityBoost += 0.22;
    }
    return scoreCue(cue, Math.min(0.9, rarityBoost));
  });

  const candidates = new Map<string, BestCandidate>();

  const addCandidate = (start: number, end: number, aligned: boolean) => {
    const safeStart = roundMs(clamp(start, 0, duration));
    const safeEnd = roundMs(clamp(end, 0, duration));
    const length = safeEnd - safeStart;
    if (length < MIN_CLIP_SECONDS - 0.001 || length > BEST_CLIP_MAX_SECONDS + 0.001) return;
    const key = `${safeStart.toFixed(3)}:${safeEnd.toFixed(3)}`;
    if (candidates.has(key)) return;

    let score = 0;
    let hookPeak = 0;
    let firstBonus = 0;
    let endPeak = 0;
    let firstInWindow = true;
    let openingHookIndex = -1;
    let openingHookScore = 0;
    const topIndices: number[] = [];

    let firstCueIndex = 0;
    let high = cues.length;
    while (firstCueIndex < high) {
      const mid = Math.floor((firstCueIndex + high) / 2);
      if (cues[mid].end <= safeStart + 0.02) firstCueIndex = mid + 1;
      else high = mid;
    }
    for (let index = firstCueIndex; index < cues.length; index += 1) {
      const cue = cues[index];
      if (cue.start >= safeEnd - 0.02) break;
      const cueScore = attention[index].score;
      score += cueScore;
      if (firstInWindow) {
        firstInWindow = false;
        const tags = attention[index].tags;
        if (tags.includes("hook") || tags.includes("question") || tags.includes("reaction")) firstBonus = 0.45;
      }
      if (cue.start < safeStart + 4) hookPeak = Math.max(hookPeak, cueScore);
      if (cue.start < safeStart + 6 && cueScore > openingHookScore) {
        openingHookScore = cueScore;
        openingHookIndex = index;
      }
      if (cue.end > safeEnd - 4) endPeak = Math.max(endPeak, cueScore);
      topIndices.push(index);
      topIndices.sort((a, b) => attention[b].score - attention[a].score);
      if (topIndices.length > 3) topIndices.pop();
    }

    const peakIndex = topIndices[0] ?? 0;
    const reasonIndex = openingHookIndex >= 0 && openingHookScore >= 2.5 ? openingHookIndex : peakIndex;
    const tags: string[] = [];
    for (const index of topIndices) {
      for (const tag of attention[index].tags) {
        if (!tags.includes(tag)) tags.push(tag);
      }
    }
    const total = score + hookPeak * 0.3 + firstBonus + endPeak * 0.12;
    candidates.set(key, {
      start: safeStart,
      end: safeEnd,
      score: total,
      reasonIndex,
      reasonKind: reasonIndex === openingHookIndex ? "hook" : "peak",
      tags,
      aligned,
    });
  };

  // Windows start a little before a strong line and end on a caption boundary.
  const baseLength = clamp(duration / targetCount, MIN_CLIP_SECONDS, 30);
  const lengths = uniqueNumbers([
    Math.max(MIN_CLIP_SECONDS, baseLength - 2),
    baseLength,
    Math.min(BEST_CLIP_MAX_SECONDS - 0.5, baseLength + 2),
    // On a 7:30–10:30 video, short cue-aligned windows help fit 30 clips.
    ...(baseLength < 21 ? [MIN_CLIP_SECONDS] : []),
  ]);
  const preRolls = [1.2, 3, 5];

  for (let anchor = 0; anchor < cues.length; anchor += 1) {
    for (const preRoll of preRolls) {
      let startIndex = anchor;
      while (startIndex > 0 && cues[anchor].start - cues[startIndex - 1].start <= preRoll) startIndex -= 1;
      // Do not start on a lowercase line that continues the previous caption.
      // Reach back for the start of the sentence, up to 8 seconds before the hook.
      while (
        startIndex > 0 &&
        /^[\p{Ll}]/u.test(cues[startIndex].text.trim()) &&
        cues[anchor].start - cues[startIndex - 1].start <= 8
      ) {
        startIndex -= 1;
      }
      for (const length of lengths) {
        let endIndex = anchor;
        const start = startIndex === 0 ? 0 : cues[startIndex].start;
        while (endIndex + 1 < cues.length && cues[endIndex + 1].end - start <= length + 0.75) endIndex += 1;
        let end = Math.min(duration, cues[endIndex].end);

        // Stretch to the 15 second minimum on a caption boundary when needed.
        while (end - start < MIN_CLIP_SECONDS - 0.001 && endIndex + 1 < cues.length) {
          endIndex += 1;
          end = Math.min(duration, cues[endIndex].end);
        }
        let stableStartIndex = startIndex;
        let stableStart = start;
        while (end - stableStart < MIN_CLIP_SECONDS - 0.001 && stableStartIndex > 0) {
          stableStartIndex -= 1;
          stableStart = stableStartIndex === 0 ? 0 : cues[stableStartIndex].start;
        }

        // Avoid ending on a short trailing fragment or a comma. Pull the end
        // back to the last complete sentence when that costs at most 5 s.
        let cleanEndIndex = endIndex;
        let cleanEnd = end;
        while (cleanEndIndex > anchor && cleanEnd - cues[cleanEndIndex - 1].end <= 5) {
          const last = cues[cleanEndIndex];
          const previous = cues[cleanEndIndex - 1];
          const trailingFragment = tokenize(last.text).length <= 3 && !isTerminalCue(previous.text);
          if (isTerminalCue(last.text) && !trailingFragment) break;
          const candidateEnd = Math.min(duration, previous.end);
          if (candidateEnd - stableStart < MIN_CLIP_SECONDS - 0.001) break;
          cleanEndIndex -= 1;
          cleanEnd = candidateEnd;
        }
        addCandidate(stableStart, cleanEnd, true);
      }
    }
  }

  // Plain 15 second blocks guarantee that 30 clips still exist on videos near
  // the 7:30 minimum, where longer windows would not fit side by side.
  for (let start = 0; start + MIN_CLIP_SECONDS <= duration + 0.001; start += MIN_CLIP_SECONDS) {
    addCandidate(start, Math.min(duration, start + MIN_CLIP_SECONDS), false);
  }

  // Weighted interval scheduling with an exact clip count: pick the set of
  // non-overlapping windows with the highest total attention score.
  const selectCandidates = (pool: BestCandidate[]): BestCandidate[] | null => {
    const sorted = pool.slice().sort((a, b) => a.end - b.end || a.start - b.start);
    const ends = sorted.map((candidate) => candidate.end);
    const compatibleCount = (start: number): number => {
      let low = 0;
      let high = ends.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (ends[mid] <= start + 0.0005) low = mid + 1;
        else high = mid;
      }
      return low;
    };

    const count = sorted.length;
    const negative = -1e100;
    const dp: Float64Array[] = Array.from({ length: targetCount + 1 }, () => new Float64Array(count + 1).fill(negative));
    const take: Uint8Array[] = Array.from({ length: targetCount + 1 }, () => new Uint8Array(count + 1));
    dp[0].fill(0);
    const previousCompatible = sorted.map((candidate) => compatibleCount(candidate.start));

    for (let index = 1; index <= count; index += 1) {
      for (let selected = 1; selected <= Math.min(targetCount, index); selected += 1) {
        let best = dp[selected][index - 1];
        let use = 0;
        const before = dp[selected - 1][previousCompatible[index - 1]];
        if (before > negative / 2) {
          const value = before + sorted[index - 1].score;
          if (value > best + 1e-9) {
            best = value;
            use = 1;
          }
        }
        dp[selected][index] = best;
        take[selected][index] = use;
      }
    }
    if (dp[targetCount][count] <= negative / 2) return null;

    const picked: BestCandidate[] = [];
    let cursor = count;
    let remaining = targetCount;
    while (remaining > 0 && cursor > 0) {
      if (take[remaining][cursor]) {
        picked.push(sorted[cursor - 1]);
        cursor = previousCompatible[cursor - 1];
        remaining -= 1;
      } else {
        cursor -= 1;
      }
    }
    return remaining === 0 && picked.length === targetCount ? picked : null;
  };

  // Use only windows that start and end on caption boundaries when 30 of them
  // fit. The fixed 15 second blocks are a last resort for videos near 7:30.
  const allCandidates = Array.from(candidates.values());
  const chosen = selectCandidates(allCandidates.filter((candidate) => candidate.aligned)) ?? selectCandidates(allCandidates);
  if (!chosen) {
    return empty("Could not fit enough separate 15–35 second clips into this video.");
  }

  chosen.sort((a, b) => b.score - a.score || a.start - b.start);
  const clips: Clip[] = chosen.map((candidate, rank) => {
    const { captions, script } = captionsForWindow(cues, candidate.start, candidate.end);
    const peak = cues[candidate.reasonIndex];
    const detail = candidate.tags.length > 0 ? ` · ${candidate.tags.slice(0, 3).join(", ")}` : "";
    return {
      id: makeId("clip"),
      start: candidate.start,
      end: candidate.end,
      script,
      captions,
      reason: `Top moment ${rank + 1} of ${chosen.length} · ${candidate.reasonKind} at ${formatClock(peak?.start ?? candidate.start)}: “${shortQuote(peak?.text ?? "")}”${detail}`,
    };
  });
  const clipLengths = clips.map((clip) => clip.end - clip.start);

  return {
    clips,
    requestedCount: MAX_BEST_MOMENTS,
    capacity,
    minLength: Math.min(...clipLengths),
    maxLength: Math.max(...clipLengths),
    error: null,
  };
}
