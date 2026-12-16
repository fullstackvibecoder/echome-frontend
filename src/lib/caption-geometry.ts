import { isWordLevelStyle, type CaptionStylePreset } from '@/lib/caption-parser';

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

/**
 * Outline width and shadow depth per style, per 1920 px of frame height.
 * Mirror of the outlineWidth and shadowDepth in CAPTION_PRESETS
 * (echome-platform-v2 src/services/video/captioning.ts). The burn rounds
 * round(value * videoHeight / 1920) with a 1 px floor; the preview scales
 * the same value without rounding.
 */
export const CAPTION_OUTLINE: Record<CaptionStylePreset, { outline: number; shadow: number }> = {
  modern: { outline: 4, shadow: 3 },
  classic: { outline: 0, shadow: 0 },
  bold: { outline: 5, shadow: 4 },
  minimal: { outline: 2, shadow: 2 },
  highlight: { outline: 5, shadow: 4 },
  karaoke: { outline: 5, shadow: 4 },
  underline: { outline: 4, shadow: 3 },
  word_by_word: { outline: 5, shadow: 4 },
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

/** Outline and shadow in px for a style on a frame of the given rendered height. */
export function captionOutlinePx(style: CaptionStylePreset, frameHeight: number, sizeScale = 1): { outline: number; shadow: number } {
  const { outline, shadow } = CAPTION_OUTLINE[style];
  return {
    outline: captionPx(outline, frameHeight, sizeScale),
    shadow: captionPx(shadow, frameHeight, sizeScale),
  };
}

/**
 * libass sets the ASS Fontsize to the font's ascent + descent height, CSS
 * sets the em. Preview em = captionPx(size) * ratio; the line pitch stays
 * captionPx(size). Ratios are em / (ascent + descent) of the bundled fonts.
 */
export type CaptionFontFamily = 'inter' | 'montserrat' | 'bebas';

export const FONT_EM_RATIO: Record<CaptionFontFamily, number> = {
  inter: 0.8265,
  montserrat: 0.6402,
  bebas: 0.7692,
};

export const CAPTION_FONT_FAMILY: Record<CaptionStylePreset, CaptionFontFamily> = {
  modern: 'montserrat',
  classic: 'inter',
  bold: 'bebas',
  minimal: 'inter',
  highlight: 'montserrat',
  karaoke: 'montserrat',
  underline: 'montserrat',
  word_by_word: 'montserrat',
};

/** CSS font size (em) in px for a style: the burn's line height times the family ratio. */
export function captionEmPx(style: CaptionStylePreset, frameHeight: number, sizeScale = 1): number {
  return captionFontPx(style, frameHeight, sizeScale) * FONT_EM_RATIO[CAPTION_FONT_FAMILY[style]];
}

/** word_by_word active word scale. Mirrors the backend's `pct * 1.2` (captioning.ts:1219): font, line box and letter spacing all follow it. */
export const CAPTION_ACTIVE_WORD_SCALE = 1.2;

/** Word-level styles burn with 2 px of letter spacing per 1920 px of frame height. */
export const CAPTION_WORD_SPACING = 2;

/** Side margins of the burn (ASS MarginL/R 20) on a 1080 px wide portrait frame or a 1920 px wide landscape one. */
export const CAPTION_SIDE_MARGIN = 20;

export type CaptionOrientation = 'portrait' | 'landscape';
export type CaptionPlacementPosition = 'top' | 'center' | 'bottom';

/** Portrait when taller than wide; square and landscape share the landscape rules like the burn. */
export function captionOrientation(frameWidth: number, frameHeight: number): CaptionOrientation {
  return frameHeight > frameWidth ? 'portrait' : 'landscape';
}

/** Landscape margin per style (the preset marginV in the burn), per 1920 px of frame height. */
export const CAPTION_LANDSCAPE_MARGIN: Record<CaptionStylePreset, number> = {
  modern: 350,
  classic: 120,
  bold: 400,
  minimal: 120,
  highlight: 350,
  karaoke: 350,
  underline: 350,
  word_by_word: 350,
};

/**
 * Where the burn puts the caption block. `center` is the vertical middle of
 * the frame for every style and orientation. `margin` is per 1920 px of frame
 * height, measured from the frame edge named by `anchor`.
 */
export function captionPlacement(
  style: CaptionStylePreset,
  position: CaptionPlacementPosition,
  orientation: CaptionOrientation,
  split = false,
): { anchor: 'top' | 'middle' | 'bottom'; margin: number } {
  if (position === 'center') return { anchor: 'middle', margin: 0 };
  if (split) {
    // Mirror of resolvePlacement (captioning.ts) for split-screen clips: line-level
    // top/bottom sit 200/150 px (portrait) or 80/60 px (landscape) from the edge;
    // word-level styles stay on the seam between the two speakers.
    if (isWordLevelStyle(style)) return { anchor: 'middle', margin: 0 };
    const portrait = orientation === 'portrait';
    if (position === 'top') return { anchor: 'top', margin: portrait ? 200 : 80 };
    return { anchor: 'bottom', margin: portrait ? 150 : 60 };
  }
  if (orientation === 'portrait') {
    if (position === 'top') return { anchor: 'top', margin: isWordLevelStyle(style) ? 350 : 100 };
    return { anchor: 'bottom', margin: CAPTION_PORTRAIT_BOTTOM_MARGIN };
  }
  return { anchor: position === 'top' ? 'top' : 'bottom', margin: CAPTION_LANDSCAPE_MARGIN[style] };
}

/** The rectangle a video fills inside its box with object-fit: contain. */
export function containRect(
  boxW: number,
  boxH: number,
  videoW: number,
  videoH: number,
): { left: number; top: number; width: number; height: number } {
  if (!(boxW > 0 && boxH > 0 && videoW > 0 && videoH > 0)) return { left: 0, top: 0, width: boxW, height: boxH };
  const scale = Math.min(boxW / videoW, boxH / videoH);
  const width = videoW * scale;
  const height = videoH * scale;
  return { left: (boxW - width) / 2, top: (boxH - height) / 2, width, height };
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
  /** word_by_word only: reading-order index (across lines) of the active word. Preferred over a time match. */
  activeIndex?: number;
}
export type CaptionPagesByStyle = Partial<Record<CaptionStylePreset, CaptionPage[]>>;

/** The caption settings the server built `pages` for (GET captions `pageSettings`). */
export interface CaptionPageSettings {
  sizeScale: number;
  positionXY: { x: number; y: number } | null;
  captionPosition: CaptionPlacementPosition;
}

/**
 * True when the saved pages describe what the editor is showing: same size,
 * same drag position, same placement. No settings from the server (an old
 * server) only matches the defaults.
 */
export function pageSettingsMatch(
  saved: CaptionPageSettings | null | undefined,
  current: { sizeScale?: number; positionXY?: { x: number; y: number } | null; captionPosition?: CaptionPlacementPosition | null },
): boolean {
  const cur = {
    sizeScale: current.sizeScale ?? 1,
    positionXY: current.positionXY ?? null,
    captionPosition: current.captionPosition ?? 'bottom',
  };
  const base: CaptionPageSettings = saved ?? { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  if (!near(base.sizeScale, cur.sizeScale)) return false;
  if (base.captionPosition !== cur.captionPosition) return false;
  if (!base.positionXY || !cur.positionXY) return !base.positionXY && !cur.positionXY;
  return near(base.positionXY.x, cur.positionXY.x) && near(base.positionXY.y, cur.positionXY.y);
}

/** The page on screen at time t: start <= t < end. Gaps and the time after the last page show nothing. */
export function getActivePage(pages: CaptionPage[], t: number): CaptionPage | null {
  for (const p of pages) {
    if (t >= p.start && t < p.end) return p;
  }
  return null;
}

/**
 * Index of the active word across a page's lines (flattened).
 * gaps 'hold' (default): in a gap between words the previous word holds; before
 * the first word it is the first (karaoke, word_by_word).
 * gaps 'none': a word is active only while start <= t < end, so a gap lights
 * nothing (-1), like the highlight and underline burn.
 */
export function getActivePageWordIndex(page: CaptionPage, t: number, gaps: 'hold' | 'none' = 'hold'): number {
  const words = page.lines.flat();
  if (words.length === 0) return -1;
  if (gaps === 'none') return words.findIndex((w) => t >= w.start && t < w.end);
  let idx = 0;
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i].start) idx = i;
    else break;
  }
  return idx;
}
