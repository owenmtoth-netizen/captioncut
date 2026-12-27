import type { CaptionFont } from "../types";

// Every font file is stored in public/fonts and loaded from this site.
// No remote font service is contacted, so caption previews and burned-in
// captions use the same files even when the user is offline after loading.
export const CAPTION_FONTS: CaptionFont[] = [
  {
    id: "bebas",
    name: "Bebas Neue",
    family: "CC Bebas Neue",
    cssWeight: 400,
    file: "BebasNeue-Regular.ttf",
    tagline: "Tall, bold and made for video",
    sample: "BIG MOMENT",
  },
  {
    id: "anton",
    name: "Anton",
    family: "CC Anton",
    cssWeight: 400,
    file: "Anton-Regular.ttf",
    tagline: "Heavy impact headline",
    sample: "STOP SCROLLING",
  },
  {
    id: "poppins",
    name: "Poppins ExtraBold",
    family: "CC Poppins",
    cssWeight: 800,
    file: "Poppins-ExtraBold.ttf",
    tagline: "Friendly and rounded",
    sample: "Made for you",
  },
  {
    id: "archivo",
    name: "Archivo Black",
    family: "CC Archivo Black",
    cssWeight: 400,
    file: "ArchivoBlack-Regular.ttf",
    tagline: "Strong modern sans",
    sample: "Right now",
  },
  {
    id: "bangers",
    name: "Bangers",
    family: "CC Bangers",
    cssWeight: 400,
    file: "Bangers-Regular.ttf",
    tagline: "Playful comic energy",
    sample: "WHAT A DAY!",
  },
  {
    id: "lobster",
    name: "Lobster",
    family: "CC Lobster",
    cssWeight: 400,
    file: "Lobster-Regular.ttf",
    tagline: "Warm script style",
    sample: "Good times",
  },
  {
    id: "playfair",
    name: "Playfair Display",
    family: "CC Playfair Display",
    cssWeight: 400,
    file: "PlayfairDisplay.ttf",
    tagline: "Elegant editorial serif",
    sample: "A slower story",
  },
  {
    id: "courier",
    name: "Courier Prime",
    family: "CC Courier Prime",
    cssWeight: 700,
    file: "CourierPrime-Bold.ttf",
    tagline: "Retro typewriter",
    sample: "take one",
  },
];

type Face = { family: string; file: string; weight: number };

const FONT_FACES: Face[] = [
  { family: "CC Poppins", file: "Poppins-Regular.ttf", weight: 400 },
  { family: "CC Poppins", file: "Poppins-Medium.ttf", weight: 500 },
  { family: "CC Poppins", file: "Poppins-SemiBold.ttf", weight: 600 },
  { family: "CC Poppins", file: "Poppins-ExtraBold.ttf", weight: 800 },
  ...CAPTION_FONTS.filter((font) => font.family !== "CC Poppins").map((font) => ({
    family: font.family,
    file: font.file,
    weight: font.cssWeight,
  })),
];

export function buildFontFaceCss(baseUrl: string): string {
  return FONT_FACES.map(
    (face) => `@font-face {
  font-family: "${face.family}";
  src: url("${baseUrl}fonts/${face.file}") format("truetype");
  font-weight: ${face.weight};
  font-style: normal;
  font-display: swap;
}`,
  ).join("\n");
}

export function getCaptionFont(fontId: string): CaptionFont {
  return CAPTION_FONTS.find((font) => font.id === fontId) ?? CAPTION_FONTS[0];
}

/** Make sure a caption font is ready for canvas measuring and preview. */
export async function ensureCaptionFontLoaded(font: CaptionFont, sizePx = 48): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await document.fonts.load(`${font.cssWeight} ${Math.max(12, Math.round(sizePx))}px "${font.family}"`, font.sample);
  } catch {
    // The render still uses the bundled TTF directly in ffmpeg.
  }
}
