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
  reasonCueIndex: number;
  reasonKind: "hook" | "peak";
  tags: string[];
};

function isTerminalCue(text: string): boolean {
  return /[.!?…]["'”’)\]]*$/.test(text.trim());
}

/** A full spoken sentence. Clips start and end on these, never mid-sentence. */
type Sentence = {
  start: number;
  end: number;
  firstCue: number;
  lastCue: number;
  total: number;
  peakCue: number;
  peakCueIndex: number;
  tags: string[];
  /** True when the sentence ends on real punctuation. */
  terminal: boolean;
  /** True when this sentence starts after a full stop, a clear pause or the start of the video. */
  hardStart: boolean;
  /** True when this sentence ends on real punctuation, a clear pause or the end of the video. */
  hardEnd: boolean;
};

const MAX_SENTENCE_SECONDS = 12;
const MAX_SENTENCE_STRETCH_SECONDS = 16;
const PAUSE_SPLIT_SECONDS = 0.85;
const CLEAR_PAUSE_SECONDS = 0.4;
const CONTINUATION_END = /\b(and|but|so|because|or|that|to|with|if|when|then|the|a|an|of|in|on|for|at|is|are|was|were|than|like|as|by|from|my|your|his|her|their|our|it|this|these|those|i|we|they|he|she|you)$/i;

/**
 * Auto-generated captions often have no punctuation at all, and their cues
 * stop in the middle of a phrase. These word lists help find the places where
 * one thought ends and the next one starts.
 *
 * A line that ends on one of these words is not finished yet.
 */
const DANGLING_END_WORDS = new Set(
  (
    "a an the and or but so because if when while as than that which who whose whom to of in on at by for with from " +
    "about into over after before between under up down out off is am are was were be been being have has had do does " +
    "did will would could should can may might must not my your his her its our their this these those there here very " +
    "just like get got im i m s t d re ve ll don doesn didn isn aren wasn weren won couldn wouldn shouldn haven hasn " +
    "hadn ain he she they we you it him them us then all gonna wanna gotta tryna kinda sorta say uh um "
  ).split(/\s+/),
);

/** A cue that opens with one of these words can start a new thought. */
const CLAUSE_STARTER_WORDS = new Set(
  (
    "and but so then now okay ok alright all look listen wait yeah yes no well oh bro guys dude also finally however " +
    "luckily unfortunately meanwhile basically actually plus anyway anyways first second third next later after afterwards " +
    "when once while if because what why how who that there who i you we he she they this that these those there " +
    "someone somebody nobody everyone everything people it its let"
  ).split(/\s+/),
);

/** True when a line does not finish the thought (it ends on a comma or a joining word). */
function endsMidThought(text: string): boolean {
  const clean = text.trim().replace(/["'”’)\]]+$/, "").trim();
  if (!clean) return false;
  if (/[,;:\-–—]$/.test(clean)) return true;
  return CONTINUATION_END.test(clean);
}

/**
 * True when the boundary between two captions without punctuation looks like
 * the end of one thought and the start of another: the first line ends on a
 * content word and the next line opens with a word that can start a clause.
 */
function isClauseBoundary(current: TranscriptCue, next: TranscriptCue): boolean {
  const endWords = tokenize(current.text);
  const nextWords = tokenize(next.text);
  if (endWords.length === 0 || nextWords.length === 0) return false;
  if (DANGLING_END_WORDS.has(endWords[endWords.length - 1])) return false;
  return CLAUSE_STARTER_WORDS.has(nextWords[0]);
}

/**
 * Group caption cues into full sentences. A new sentence starts after . ! ? …,
 * after a clear pause in speech, or at the start of the video. Long speech
 * without punctuation is split at a comma or joining word when possible.
 */
function buildSentences(cues: TranscriptCue[], attention: CueAttention[]): Sentence[] {
  const sentences: Sentence[] = [];
  let index = 0;
  while (index < cues.length) {
    const first = index;
    let last = index;
    let clauseBreak = false;
    while (last + 1 < cues.length) {
      const current = cues[last];
      const next = cues[last + 1];
      const gap = next.start - current.end;
      if (isTerminalCue(current.text)) break;
      if (gap > PAUSE_SPLIT_SECONDS) break;
      // Without punctuation, a content word followed by a clause starter
      // is the most likely place where one thought ends.
      if (isClauseBoundary(current, next) && current.end - cues[first].start >= 1.5) {
        clauseBreak = true;
        break;
      }
      const nextDuration = next.end - cues[first].start;
      if (nextDuration >= MAX_SENTENCE_SECONDS) {
        if (nextDuration >= MAX_SENTENCE_STRETCH_SECONDS || !endsMidThought(current.text)) break;
      }
      last += 1;
    }

    let total = 0;
    let peakCue = -1;
    let peakCueIndex = first;
    const tags: string[] = [];
    for (let cueIndex = first; cueIndex <= last; cueIndex += 1) {
      const cueScore = attention[cueIndex].score;
      total += cueScore;
      if (cueScore > peakCue) {
        peakCue = cueScore;
        peakCueIndex = cueIndex;
      }
      for (const tag of attention[cueIndex].tags) {
        if (!tags.includes(tag)) tags.push(tag);
      }
    }

    const terminal = isTerminalCue(cues[last].text);
    const pauseAfter = last + 1 < cues.length ? cues[last + 1].start - cues[last].end > CLEAR_PAUSE_SECONDS : true;
    sentences.push({
      start: cues[first].start,
      end: cues[last].end,
      firstCue: first,
      lastCue: last,
      total,
      peakCue,
      peakCueIndex,
      tags,
      terminal,
      hardStart: false,
      hardEnd: terminal || pauseAfter || clauseBreak || last === cues.length - 1,
    });
    index = last + 1;
  }

  // A sentence starts cleanly when the sentence before it ended cleanly.
  for (let sentenceIndex = 0; sentenceIndex < sentences.length; sentenceIndex += 1) {
    const sentence = sentences[sentenceIndex];
    sentence.hardStart = sentenceIndex === 0 || sentences[sentenceIndex - 1].hardEnd;
  }

  return sentences;
}

const QUALITY_FLOOR_RATIO = 0.3;
const QUALITY_FLOOR_MINIMUM = 1.2;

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

  // Clips are built around one strong line (the payoff). A clip ends right
  // after that sentence, and starts at the latest clean sentence boundary that
  // still gives it 15 seconds. A clip can also open on an earlier hook line.
  // Nothing is stretched to a shared length, so each clip is as long as its
  // own moment needs and no longer.
  const sentences = buildSentences(cues, attention);
  const buildCandidates = (requireHardStart: boolean, requireHardEnd: boolean): BestCandidate[] => {
    const result: BestCandidate[] = [];
    const evaluate = (first: number, peak: number, last: number): BestCandidate | null => {
      const startSentence = sentences[first];
      const endSentence = sentences[last];
      if (requireHardStart && !startSentence.hardStart) return null;
      if (requireHardEnd && !endSentence.hardEnd) return null;
      const clipDuration = endSentence.end - startSentence.start;
      if (clipDuration < MIN_CLIP_SECONDS - 0.001 || clipDuration > BEST_CLIP_MAX_SECONDS + 0.001) return null;

      // The real payoff is the strongest sentence inside the window. Never end
      // after a finished sentence that is weaker than that payoff, because
      // that would keep talking after the moment is over.
      let realPeak = peak;
      for (let index = first; index <= last; index += 1) {
        if (sentences[index].peakCue > sentences[realPeak].peakCue) realPeak = index;
      }
      const peakSentence = sentences[realPeak];
      const peakEnd = peakSentence.end;
      const needsExtraLines = peakEnd - startSentence.start < MIN_CLIP_SECONDS - 0.001 || !peakSentence.hardEnd;
      if (last > realPeak && !needsExtraLines) return null;

      // A sentence counts as filler when it is much weaker than the payoff.
      // Filler before the payoff costs more than it adds, so the start line is
      // pulled as close to the payoff as the 15 second minimum allows.
      const peakValue = peakSentence.peakCue;
      const weakCutoff = Math.max(0.2, peakValue * 0.5);
      let content = 0;
      let weakSeconds = 0;
      let firstStrongStart: number | null = null;
      for (let index = first; index <= last; index += 1) {
        const sentence = sentences[index];
        content += sentence.total;
        if (sentence.peakCue < weakCutoff) weakSeconds += sentence.end - sentence.start;
        else if (firstStrongStart === null) firstStrongStart = sentence.start;
      }
      const afterPeak = endSentence.end - peakSentence.end;
      const leadIn = firstStrongStart === null ? clipDuration : firstStrongStart - startSentence.start;
      const opensStrong = startSentence.tags.some((tag) => tag === "hook" || tag === "question" || tag === "reaction");
      let score = content;
      score -= afterPeak * 0.3;
      score -= leadIn * 0.2;
      score -= weakSeconds * 0.4;
      score -= clipDuration * 0.1;
      if (opensStrong) score += 0.9;
      if (startSentence.peakCue >= 2) score += 0.4;
      if (last === realPeak) score += 1.0;
      if (endSentence.terminal) score += 0.4;

      const reasonKind: "hook" | "peak" =
        opensStrong && startSentence.peakCue >= peakValue - 0.75 ? "hook" : "peak";
      const reasonSentence = reasonKind === "hook" ? startSentence : peakSentence;
      const cueIndices: number[] = [];
      for (let cueIndex = startSentence.firstCue; cueIndex <= endSentence.lastCue; cueIndex += 1) {
        cueIndices.push(cueIndex);
      }
      cueIndices.sort((a, b) => attention[b].score - attention[a].score);
      const tags: string[] = [];
      for (const cueIndex of cueIndices.slice(0, 3)) {
        for (const tag of attention[cueIndex].tags) {
          if (!tags.includes(tag)) tags.push(tag);
        }
      }
      return {
        start: roundMs(clamp(startSentence.start, 0, duration)),
        end: roundMs(clamp(endSentence.end, 0, duration)),
        score: Math.max(0.01, score),
        reasonCueIndex: reasonSentence.peakCueIndex,
        reasonKind,
        tags,
      };
    };

    for (let peak = 0; peak < sentences.length; peak += 1) {
      // Latest clean sentence start that still gives the clip 15 seconds.
      let first = peak;
      while (
        first > 0 &&
        (sentences[peak].end - sentences[first].start < MIN_CLIP_SECONDS - 0.001 || !sentences[first].hardStart)
      ) {
        first -= 1;
      }
      let last = peak;
      // Do not end in the middle of a sentence that a forced break split.
      while (!sentences[last].hardEnd && last + 1 < sentences.length) last += 1;
      // Only a payoff near the start of the video needs lines after it to reach 15 s.
      while (
        sentences[last].end - sentences[first].start < MIN_CLIP_SECONDS - 0.001 &&
        last + 1 < sentences.length &&
        sentences[last + 1].end - sentences[first].start <= BEST_CLIP_MAX_SECONDS + 0.001
      ) {
        last += 1;
      }
      while (
        !sentences[last].hardEnd &&
        last + 1 < sentences.length &&
        sentences[last + 1].end - sentences[first].start <= BEST_CLIP_MAX_SECONDS + 0.001
      ) {
        last += 1;
      }
      if (!sentences[last].hardEnd) continue;

      const base = evaluate(first, peak, last);
      if (base) result.push(base);

      // Try up to two earlier strong lines as the opening hook of the same clip.
      let hooksFound = 0;
      for (let hook = first - 1; hook >= 0 && hooksFound < 2; hook -= 1) {
        const sentence = sentences[hook];
        if (!sentence.hardStart) continue;
        const isHook =
          sentence.tags.some((tag) => tag === "hook" || tag === "question" || tag === "reaction") ||
          sentence.peakCue >= 2;
        if (!isHook) continue;
        if (sentences[last].end - sentence.start > BEST_CLIP_MAX_SECONDS) break;
        if (sentences[last].end - sentence.start < MIN_CLIP_SECONDS - 0.001) continue;
        hooksFound += 1;
        const candidate = evaluate(hook, peak, last);
        if (candidate) result.push(candidate);
      }
    }
    return result;
  };

  // Last resort: if no sentence window fits (for example a flat transcript
  // with no clear sentence stops), cut plain 15–30 second blocks that start
  // and end on captions, so a valid video never ends with an error.
  const buildFallbackCandidates = (): BestCandidate[] => {
    const result: BestCandidate[] = [];
    const targetLength = clamp(duration / capacity, MIN_CLIP_SECONDS, Math.min(30, BEST_CLIP_MAX_SECONDS));
    let cursorTime = 0;
    while (cursorTime + MIN_CLIP_SECONDS <= duration + 0.001 && result.length < capacity) {
      let start = cursorTime;
      const nextCue = cues.find((cue) => cue.start >= cursorTime - 0.001);
      if (nextCue && nextCue.start - cursorTime <= 3) start = nextCue.start;
      const targetEnd = Math.min(duration, start + targetLength);
      const minEnd = Math.min(duration, start + MIN_CLIP_SECONDS);
      let end = targetEnd;
      let snappedEnd: number | null = null;
      for (const cue of cues) {
        if (cue.end >= minEnd - 0.001 && cue.end <= Math.min(duration, targetEnd + 4)) snappedEnd = cue.end;
      }
      if (snappedEnd !== null && snappedEnd - start <= BEST_CLIP_MAX_SECONDS) end = snappedEnd;
      end = Math.min(duration, end, start + BEST_CLIP_MAX_SECONDS);
      if (end - start < MIN_CLIP_SECONDS - 0.001) {
        if (duration - start >= MIN_CLIP_SECONDS - 0.001) end = start + MIN_CLIP_SECONDS;
        else break;
      }

      let content = 0;
      let peakCueIndex = -1;
      let peakScore = -1;
      const inside: number[] = [];
      for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
        const cue = cues[cueIndex];
        if (cue.end <= start + 0.02 || cue.start >= end - 0.02) continue;
        content += attention[cueIndex].score;
        inside.push(cueIndex);
        if (attention[cueIndex].score > peakScore) {
          peakScore = attention[cueIndex].score;
          peakCueIndex = cueIndex;
        }
      }
      if (peakCueIndex < 0) {
        let nearest = 0;
        for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
          if (cues[cueIndex].start <= start) nearest = cueIndex;
        }
        peakCueIndex = nearest;
      }
      inside.sort((a, b) => attention[b].score - attention[a].score);
      const tags: string[] = [];
      for (const cueIndex of inside.slice(0, 3)) {
        for (const tag of attention[cueIndex].tags) {
          if (!tags.includes(tag)) tags.push(tag);
        }
      }
      result.push({
        start: roundMs(clamp(start, 0, duration)),
        end: roundMs(clamp(end, 0, duration)),
        score: Math.max(0.01, content),
        reasonCueIndex: peakCueIndex,
        reasonKind: "peak",
        tags,
      });
      cursorTime = end;
    }
    return result;
  };

  // Prefer starts and ends at real sentence stops and clear pauses. Fall back
  // to every sentence boundary, then to plain caption blocks, when captions
  // have no clear sentence stops at all.
  let candidates = buildCandidates(true, true);
  if (candidates.length === 0) candidates = buildCandidates(true, false);
  if (candidates.length === 0) candidates = buildCandidates(false, false);
  if (candidates.length === 0) candidates = buildFallbackCandidates();
  if (candidates.length === 0) {
    return empty("Could not find clear sentences long enough for a 15–35 second clip.");
  }

  // Drop weak windows so the finder returns fewer clips instead of filler.
  // The floor stays below the best score, so at least one clip always remains.
  const bestScore = candidates.reduce((best, candidate) => Math.max(best, candidate.score), 0);
  const floor =
    bestScore > QUALITY_FLOOR_MINIMUM
      ? Math.max(bestScore * QUALITY_FLOOR_RATIO, QUALITY_FLOOR_MINIMUM)
      : bestScore - Math.abs(bestScore) * (1 - QUALITY_FLOOR_RATIO);
  const pool = candidates.filter((candidate) => candidate.score >= floor);

  // Weighted interval scheduling with an upper clip limit: pick the set of
  // non-overlapping clips with the highest total score. There is no fixed
  // count, so weak moments are left out.
  const maxPick = Math.min(capacity, MAX_BEST_MOMENTS);
  const selectCandidates = (input: BestCandidate[]): BestCandidate[] => {
    const sorted = input.slice().sort((a, b) => a.end - b.end || a.start - b.start);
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
    const limit = Math.min(maxPick, count);
    const dp: Float64Array[] = Array.from({ length: limit + 1 }, () => new Float64Array(count + 1));
    const take: Uint8Array[] = Array.from({ length: limit + 1 }, () => new Uint8Array(count + 1));
    const previousCompatible = sorted.map((candidate) => compatibleCount(candidate.start));

    for (let selected = 1; selected <= limit; selected += 1) {
      for (let index = 1; index <= count; index += 1) {
        let best = dp[selected][index - 1];
        const value = dp[selected - 1][previousCompatible[index - 1]] + sorted[index - 1].score;
        if (value > best + 1e-9) {
          best = value;
          take[selected][index] = 1;
        }
        dp[selected][index] = best;
      }
    }

    const picked: BestCandidate[] = [];
    let selected = limit;
    let cursor = count;
    while (selected > 0 && cursor > 0) {
      if (take[selected][cursor]) {
        picked.push(sorted[cursor - 1]);
        cursor = previousCompatible[cursor - 1];
        selected -= 1;
      } else {
        cursor -= 1;
      }
    }
    return picked;
  };

  let chosen = selectCandidates(pool);
  if (chosen.length === 0) chosen = buildFallbackCandidates();
  if (chosen.length === 0) {
    return empty("Could not find clear sentences long enough for a 15–35 second clip.");
  }

  chosen.sort((a, b) => b.score - a.score || a.start - b.start);
  const clips: Clip[] = chosen.map((candidate, rank) => {
    const { captions, script } = captionsForWindow(cues, candidate.start, candidate.end);
    const peak = cues[candidate.reasonCueIndex];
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
