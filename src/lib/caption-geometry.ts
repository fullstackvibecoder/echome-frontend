import type { CaptionStylePreset } from '@/lib/caption-parser';

/**
 * Caption geometry, mirrored from the backend burn table
 * (echome-platform-v2 src/services/video/caption-geometry.ts).
 * Every number is per 1920 px of frame height, so the preview and the burn
 * scale the same way at any video size. A parity test pins this to the
 * shared fixture: change both repos together.
 */
export const CAPTION_FRAME_HEIGHT = 1920;

export const CAPTION_FONT_SIZE: Record<CaptionStylePreset, number> = {
  modern: 72,
  classic: 56,
  bold: 88,
  minimal: 52,
  highlight: 96,
  karaoke: 84,
  underline: 84,
  word_by_word: 96,
};

/** Bottom margin of portrait captions (baseline alignment 2), same for line and word level. */
export const CAPTION_PORTRAIT_BOTTOM_MARGIN = 350;

/** The classic style draws one box behind all its lines. */
export const CAPTION_CLASSIC_BOX = { padX: 37, padY: 11, opacity: 0.75 };

/** Used until the frame has been measured (a 360 px wide 9:16 player). */
export const CAPTION_DEFAULT_FRAME_HEIGHT = 640;

/** Pixels for a per-1920 value on a frame of the given rendered height. */
export function captionPx(value: number, frameHeight: number, sizeScale = 1): number {
  return (value * frameHeight) / CAPTION_FRAME_HEIGHT * sizeScale;
}

export function captionFontPx(style: CaptionStylePreset, frameHeight: number, sizeScale = 1): number {
  return captionPx(CAPTION_FONT_SIZE[style], frameHeight, sizeScale);
}

/** Bottom margin as a fraction of the frame height. */
export const CAPTION_BOTTOM_MARGIN_RATIO = CAPTION_PORTRAIT_BOTTOM_MARGIN / CAPTION_FRAME_HEIGHT;

/**
 * One screen of captions as the burn draws it (GET captions `pages`).
 * Seconds, clip-relative. `lines` are the burned lines in order.
 */
export interface CaptionPageWord {
  text: string;
  start: number;
  end: number;
}
export interface CaptionPage {
  start: number;
  end: number;
  lines: CaptionPageWord[][];
}
export type CaptionPagesByStyle = Partial<Record<CaptionStylePreset, CaptionPage[]>>;

/** The page on screen at time t: start <= t < end. Gaps and the time after the last page show nothing. */
export function getActivePage(pages: CaptionPage[], t: number): CaptionPage | null {
  for (const p of pages) {
    if (t >= p.start && t < p.end) return p;
  }
  return null;
}

/**
 * Index of the active word across a page's lines (flattened). In a gap
 * between words the previous word holds; before the first word it is the first.
 */
export function getActivePageWordIndex(page: CaptionPage, t: number): number {
  const words = page.lines.flat();
  if (words.length === 0) return -1;
  let idx = 0;
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i].start) idx = i;
    else break;
  }
  return idx;
}
