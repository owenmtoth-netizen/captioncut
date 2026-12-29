export type Caption = {
  id: string;
  text: string;
  /** Seconds from the start of the clip. */
  start: number;
  /** Seconds from the start of the clip. */
  end: number;
};

export type Clip = {
  id: string;
  /** Seconds from the start of the source video. */
  start: number;
  /** Seconds from the start of the source video. */
  end: number;
  /** Raw text the user pasted or typed for this clip. */
  script: string;
  captions: Caption[];
  /** Optional note that explains why this clip exists (for example a matched transcript line). */
  reason?: string;
};

export type TranscriptCue = {
  /** Seconds from the start of the source video. */
  start: number;
  /** Seconds from the start of the source video. */
  end: number;
  text: string;
  /** Strength of sound or reaction tags in the caption track (for example [laughter] or [screaming]). */
  signal?: number;
};

export type YouTubeInfo = {
  videoId: string;
  watchUrl: string;
  title: string;
  uploader: string;
  transcript: TranscriptCue[];
  /** Name of the caption track, or null when the video has no transcript. */
  transcriptLabel: string | null;
};

export type CaptionPosition = "bottom" | "middle" | "top";

export type CaptionStyle = {
  fontId: string;
  /** Font size in pixels when the output is 720 px wide. */
  size: number;
  color: string;
  uppercase: boolean;
  outline: boolean;
  /** Outline width in pixels when the output is 720 px wide. */
  outlineWidth: number;
  outlineColor: string;
  background: boolean;
  backgroundColor: string;
  /** 0 to 1 */
  backgroundOpacity: number;
  position: CaptionPosition;
  /** Show up to 3 words at a time and highlight the word being spoken. */
  wordByWord: boolean;
  /** Colour of the word being spoken (also the swatch used for the pop colour). */
  highlightColor: string;
};

/** "vertical-fill" = full frame over a blurred copy. "vertical" = center crop. */
export type AspectMode = "vertical" | "vertical-fill" | "original";

export type SplitMode = "length" | "count";

export type FocusFeedback = { kind: "success" | "error" | "info"; text: string };

/** 1 = upload, 2 = clips and captions, 3 = style, 4 = render and share. */
export type Step = 1 | 2 | 3 | 4;

export type RenderingState = {
  clipId: string;
  clipIndex: number;
  total: number;
  percent: number;
  label: string;
};

export type VideoMeta = {
  file: File;
  url: string;
  name: string;
  width: number;
  height: number;
  duration: number;
  size: number;
  /** Present when the video was loaded from a YouTube link. */
  youtube?: YouTubeInfo;
};

export type OutputSpec = {
  aspect: AspectMode;
  width: number;
  height: number;
  description: string;
};

export type CaptionFont = {
  id: string;
  name: string;
  family: string;
  cssWeight: number;
  file: string;
  tagline: string;
  sample: string;
};

export type ClipResult = {
  clipId: string;
  clipNumber: number;
  fileName: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  duration: number;
  sizeBytes: number;
  fontName: string;
  captionCount: number;
  aspectLabel: string;
};

export type EngineLoadProgress = {
  percent: number;
  label: string;
};

export type RenderProgress = {
  ratio: number;
  label: string;
};
