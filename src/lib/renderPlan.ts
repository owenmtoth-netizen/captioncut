import type { CaptionFont, CaptionStyle, Clip, OutputSpec, VideoMeta } from "../types";
import { ensureCaptionFontLoaded } from "../data/fonts";
import { buildCaptionPages, cleanCaptionsForRender } from "./captions";
import { clamp } from "./format";

export type RenderTextFile = { path: string; content: string };

export type RenderPlan = {
  args: string[];
  textFiles: RenderTextFile[];
  graph: string;
  output: OutputSpec;
  captionCount: number;
};

// Where the vertical centre of the caption block sits, as a share of height.
// "bottom" keeps captions above the app buttons and description on TikTok,
// Reels and Shorts.
const POSITION_ANCHOR: Record<CaptionStyle["position"], number> = {
  bottom: 0.72,
  middle: 0.5,
  top: 0.2,
};

/** Loudness target used by the main short-video platforms (about -14 LUFS). */
export const AUDIO_LOUDNESS_FILTER = "loudnorm=I=-14:TP=-1.5:LRA=11";

function hexToFfmpeg(hex: string, alpha?: number): string {
  const clean = hex.replace("#", "").toUpperCase();
  const value = /^[0-9A-F]{6}$/.test(clean) ? clean : "FFFFFF";
  return alpha === undefined ? `0x${value}` : `0x${value}@${alpha.toFixed(2)}`;
}

function wrapParagraph(ctx: CanvasRenderingContext2D, paragraph: string, maxWidth: number): string[] {
  const words = paragraph.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Build the crop/scale chain for the chosen output shape. */
export function buildPrepFilter(meta: Pick<VideoMeta, "width" | "height">, output: OutputSpec): string {
  const parts: string[] = [];

  if (output.aspect === "vertical") {
    const targetRatio = 9 / 16;
    const sourceRatio = meta.width / meta.height;
    if (sourceRatio > targetRatio + 0.0005) {
      // Wider than 9:16: keep full height and center-crop the sides.
      const cropW = Math.max(2, Math.round((meta.height * targetRatio) / 2) * 2);
      const cropX = Math.max(0, Math.round((meta.width - cropW) / 2));
      parts.push(`crop=${cropW}:${meta.height}:${cropX}:0`);
    } else if (sourceRatio < targetRatio - 0.0005) {
      // Taller than 9:16: keep full width and center-crop top and bottom.
      const cropH = Math.max(2, Math.round((meta.width / targetRatio) / 2) * 2);
      const cropY = Math.max(0, Math.round((meta.height - cropH) / 2));
      parts.push(`crop=${meta.width}:${cropH}:0:${cropY}`);
    }
  }

  parts.push(`scale=${output.width}:${output.height}:flags=lanczos`);
  parts.push("fps=30");
  parts.push("setsar=1");
  parts.push("format=yuv420p");
  return parts.join(",");
}

/**
 * Build the base video chain for the chosen shape and end on [outLabel].
 * "vertical-fill" keeps the whole sharp frame centred over a blurred fill
 * copy of the same frame, so landscape sources keep their full width in a
 * 9:16 video instead of being upscaled from a narrow center crop.
 */
export function buildBaseGraph(
  meta: Pick<VideoMeta, "width" | "height">,
  output: OutputSpec,
  inputLabel = "[0:v]",
  outLabel = "v0",
): string {
  if (output.aspect === "vertical-fill") {
    const W = output.width;
    const H = output.height;
    // Blur a small copy, then scale it up: fast and smooth in the browser engine.
    const bw = Math.max(2, Math.round(W / 4 / 2) * 2);
    const bh = Math.max(2, Math.round(H / 4 / 2) * 2);
    const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${W}:${H}`;
    const bg = `${cover},scale=${bw}:${bh}:flags=bilinear,boxblur=8:2,scale=${W}:${H}:flags=bicubic,format=yuv420p,fps=30,setsar=1`;
    const fg = `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p,fps=30,setsar=1`;
    return (
      `${inputLabel}split=2[bgsrc][fgsrc];[bgsrc]${bg}[bg];[fgsrc]${fg}[fg];` +
      `[bg][fg]overlay=x=(W-w)/2:y=(H-h)/2:shortest=1,format=yuv420p[${outLabel}]`
    );
  }
  return `${inputLabel}${buildPrepFilter(meta, output)}[${outLabel}]`;
}

/**
 * Turn captions and style into an ffmpeg filter graph plus text files.
 * In the default word-by-word mode each page shows up to 3 words, and the
 * word being spoken is drawn on top in the highlight colour. The classic mode
 * draws each caption as wrapped lines. All text uses drawtext with the bundled
 * TTF font file inside the ffmpeg file system.
 */
export async function buildRenderPlan(input: {
  meta: Pick<VideoMeta, "width" | "height">;
  clip: Pick<Clip, "start" | "end" | "captions">;
  clipDuration: number;
  style: CaptionStyle;
  font: CaptionFont;
  output: OutputSpec;
  hasAudio: boolean;
  inputName?: string;
}): Promise<RenderPlan> {
  const { meta, clip, clipDuration, style, font, output, hasAudio, inputName = "input" } = input;
  const captions = cleanCaptionsForRender(clip.captions, clipDuration);

  // Font size and outline are stored as pixels at a 720 px wide output.
  const scale = output.width / 720;
  const fontSize = Math.max(12, Math.round(style.size * scale));
  const outlineWidth = style.outline ? Math.max(1, Math.round(style.outlineWidth * scale)) : 0;
  const padX = Math.round(fontSize * 0.32);
  const padY = Math.round(fontSize * 0.22);
  const lineStep = Math.round(fontSize * 1.2);
  const maxTextWidth = Math.max(40, output.width * 0.86 - padX * 2);
  const anchorY = Math.round(output.height * POSITION_ANCHOR[style.position]);
  const safeMargin = Math.round(output.height * 0.02);

  await ensureCaptionFontLoaded(font, fontSize);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot measure caption text for rendering.");
  const fontSpec = `${font.cssWeight} ${fontSize}px "${font.family}"`;
  ctx.font = fontSpec;

  const textFiles: RenderTextFile[] = [];
  const steps: string[] = [];
  let label = "v0";
  let labelCounter = 0;
  let fileCounter = 0;
  const nextLabel = () => `v${(labelCounter += 1)}`;

  if (style.wordByWord) {
    const pages = buildCaptionPages(captions);
    for (const page of pages) {
      const words = page.words.map((word) => ({
        text: style.uppercase ? word.text.toUpperCase() : word.text,
        start: word.start,
        end: word.end,
      }));
      if (words.length === 0) continue;

      ctx.font = fontSpec;
      let widths = words.map((word) => ctx.measureText(word.text).width);
      let spaceWidth = ctx.measureText(" ").width;
      let totalWidth = widths.reduce((sum, width) => sum + width, 0) + spaceWidth * (words.length - 1);
      let pageFontSize = fontSize;
      if (totalWidth > maxTextWidth) {
        // A very long word or line: shrink this page so it fits the frame.
        pageFontSize = Math.max(12, Math.floor((fontSize * maxTextWidth) / totalWidth));
        ctx.font = `${font.cssWeight} ${pageFontSize}px "${font.family}"`;
        widths = words.map((word) => ctx.measureText(word.text).width);
        spaceWidth = ctx.measureText(" ").width;
        totalWidth = widths.reduce((sum, width) => sum + width, 0) + spaceWidth * (words.length - 1);
      }

      const pagePadX = Math.round(pageFontSize * 0.32);
      const pagePadY = Math.round(pageFontSize * 0.22);
      const fontHeight = Math.ceil(pageFontSize * 1.16);
      const blockWidth = Math.min(output.width - safeMargin * 2, Math.ceil(totalWidth + pagePadX * 2));
      const blockHeight = Math.ceil(fontHeight + pagePadY * 2);
      const blockTop = Math.round(
        clamp(anchorY - blockHeight / 2, safeMargin, Math.max(safeMargin, output.height - blockHeight - safeMargin)),
      );
      const blockLeft = Math.round((output.width - blockWidth) / 2);
      const lineCenterY = Math.round(blockTop + blockHeight / 2);
      const pageEnable = `enable='between(t,${page.start.toFixed(3)},${page.end.toFixed(3)})'`;

      if (style.background) {
        const next = nextLabel();
        steps.push(
          `[${label}]drawbox=x=${blockLeft}:y=${blockTop}:w=${blockWidth}:h=${blockHeight}:` +
            `color=${hexToFfmpeg(style.backgroundColor, clamp(style.backgroundOpacity, 0, 1))}:t=fill:${pageEnable}[${next}]`,
        );
        label = next;
      }

      const pageOutlineWidth = outlineWidth > 0 ? Math.max(1, Math.round(outlineWidth * (pageFontSize / fontSize))) : 0;
      const border = pageOutlineWidth > 0 ? `:borderw=${pageOutlineWidth}:bordercolor=${hexToFfmpeg(style.outlineColor)}` : "";
      const wordPaths: string[] = [];
      const wordX: number[] = [];
      let cursorX = (output.width - totalWidth) / 2;
      words.forEach((word, index) => {
        const textPath = `cc_${fileCounter}.txt`;
        fileCounter += 1;
        textFiles.push({ path: textPath, content: word.text });
        const x = Math.round(cursorX);
        wordPaths.push(textPath);
        wordX.push(x);
        const next = nextLabel();
        steps.push(
          `[${label}]drawtext=fontfile=font.ttf:textfile=${textPath}:expansion=none:` +
            `fontsize=${pageFontSize}:fontcolor=${hexToFfmpeg(style.color)}${border}:` +
            `x=${x}:y=${lineCenterY}-text_h/2:${pageEnable}[${next}]`,
        );
        label = next;
        cursorX += widths[index] + spaceWidth;
      });

      // The spoken word is drawn again on top in the highlight colour.
      if (style.highlightColor.toUpperCase() !== style.color.toUpperCase()) {
        words.forEach((word, index) => {
          const start = Math.max(page.start, word.start);
          const end = Math.min(page.end, word.end);
          if (end - start < 0.01) return;
          const next = nextLabel();
          steps.push(
            `[${label}]drawtext=fontfile=font.ttf:textfile=${wordPaths[index]}:expansion=none:` +
              `fontsize=${pageFontSize}:fontcolor=${hexToFfmpeg(style.highlightColor)}${border}:` +
              `x=${wordX[index]}:y=${lineCenterY}-text_h/2:` +
              `enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[${next}]`,
          );
          label = next;
        });
      }
    }
  } else {
    for (const caption of captions) {
      const rawText = style.uppercase ? caption.text.toUpperCase() : caption.text;
      const lines: string[] = [];
      for (const paragraph of rawText.split("\n")) {
        lines.push(...wrapParagraph(ctx, paragraph, maxTextWidth));
      }
      if (lines.length === 0) continue;

      const widths = lines.map((line) => ctx.measureText(line).width);
      const widest = Math.max(...widths);
      const blockWidth = Math.min(output.width - safeMargin * 2, Math.ceil(widest + padX * 2));
      const blockHeight = Math.ceil(lines.length * lineStep + padY * 2);
      const blockTop = Math.round(
        clamp(anchorY - blockHeight / 2, safeMargin, Math.max(safeMargin, output.height - blockHeight - safeMargin)),
      );
      const blockLeft = Math.round((output.width - blockWidth) / 2);
      const enable = `enable='between(t,${caption.start.toFixed(3)},${caption.end.toFixed(3)})'`;

      if (style.background) {
        const next = nextLabel();
        steps.push(
          `[${label}]drawbox=x=${blockLeft}:y=${blockTop}:w=${blockWidth}:h=${blockHeight}:` +
            `color=${hexToFfmpeg(style.backgroundColor, clamp(style.backgroundOpacity, 0, 1))}:t=fill:${enable}[${next}]`,
        );
        label = next;
      }

      lines.forEach((line, lineIndex) => {
        const textPath = `cc_${fileCounter}.txt`;
        fileCounter += 1;
        textFiles.push({ path: textPath, content: line });
        const lineCenterY = Math.round(blockTop + padY + lineIndex * lineStep + lineStep / 2);
        const next = nextLabel();
        const border = outlineWidth > 0 ? `:borderw=${outlineWidth}:bordercolor=${hexToFfmpeg(style.outlineColor)}` : "";
        steps.push(
          `[${label}]drawtext=fontfile=font.ttf:textfile=${textPath}:expansion=none:` +
            `fontsize=${fontSize}:fontcolor=${hexToFfmpeg(style.color)}${border}:` +
            `x=(w-text_w)/2:y=${lineCenterY}-text_h/2:${enable}[${next}]`,
        );
        label = next;
      });
    }
  }

  let graph: string;
  if (steps.length === 0) {
    graph = buildBaseGraph(meta, output, "[0:v]", "vout");
  } else {
    graph = `${buildBaseGraph(meta, output, "[0:v]", "v0")};${steps.join(";")};[${label}]null[vout]`;
  }
  // Level the sound to the loudness the main short-video apps use, so clips
  // are not quiet next to other posts.
  if (hasAudio) {
    graph += `;[0:a:0]${AUDIO_LOUDNESS_FILTER}[aout]`;
  }

  const durationText = clipDuration.toFixed(3);
  const args: string[] = [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-ss",
    clip.start.toFixed(3),
    "-t",
    durationText,
    "-i",
    inputName,
  ];

  if (!hasAudio) {
    args.push("-f", "lavfi", "-t", durationText, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
  }

  args.push(
    "-filter_complex",
    graph,
    "-map",
    "[vout]",
    "-map",
    hasAudio ? "[aout]" : "1:a:0",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-profile:v",
    "high",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-t",
    durationText,
    "-movflags",
    "+faststart",
    "output.mp4",
  );

  return { args, textFiles, graph, output, captionCount: captions.length };
}
