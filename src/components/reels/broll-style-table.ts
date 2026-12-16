import type { ComposeBRollReelInput, TextOverlayStyleId } from '@/types';

// Mirror of the backend B-roll style table. Values are per 1920 px of frame
// height at text scale 0.5. A test pins this to the shared parity fixture.

export const BROLL_FRAME_HEIGHT = 1920;
export const DEFAULT_TEXT_SCALE = 0.5;

export const BROLL_FONT_SIZE: Record<string, number> = {
  bold_impact: 84,
  minimal_clean: 48,
  brand_gradient: 64,
  story_cards: 56,
  outlined_stroke: 76,
  subtitle_bar: 44,
  neon_glow: 68,
  default: 56,
};

export const BROLL_MAX_CHARS_PER_LINE: Record<string, number> = {
  bold_impact: 16,
  minimal_clean: 26,
  brand_gradient: 20,
  story_cards: 22,
  outlined_stroke: 20,
  subtitle_bar: 28,
  neon_glow: 18,
  default: 22,
};

export type BRollFontFamily = 'montserrat' | 'inter' | 'bebas';

/** Mirror of the BE font family per style (fontKey prefix). */
export const BROLL_FONT_FAMILY: Record<string, BRollFontFamily> = {
  bold_impact: 'montserrat',
  minimal_clean: 'inter',
  brand_gradient: 'montserrat',
  story_cards: 'montserrat',
  outlined_stroke: 'bebas',
  subtitle_bar: 'inter',
  neon_glow: 'montserrat',
  default: 'montserrat',
};

/** Cap height per em (OS/2 sCapHeight / unitsPerEm). The export puts every line's baseline this far below its slot top. */
export const BROLL_CAP_HEIGHT_EM: Record<BRollFontFamily, number> = {
  montserrat: 0.7,
  inter: 0.7275,
  bebas: 0.7,
};

/** Where CSS puts the baseline in a line box: (ascent - descent) / 2 of the font, in em, below the box's middle. */
export const BROLL_CSS_BASELINE_EM: Record<BRollFontFamily, number> = {
  montserrat: 0.3585,
  inter: 0.3638,
  bebas: 0.3,
};

function brollFamily(style: string): BRollFontFamily {
  return BROLL_FONT_FAMILY[style] ?? BROLL_FONT_FAMILY.default;
}

/** BE draws a box behind the text block for every style except these two. */
export const BROLL_NO_BOX_STYLES = new Set(['outlined_stroke', 'neon_glow']);
export function brollHasBox(style: string): boolean {
  return !BROLL_NO_BOX_STYLES.has(style);
}

export interface BRollLook {
  /** CSS font-family using the app's loaded fonts */
  fontFamily: string;
  fontWeight: number;
  fontColor: string;
  /** rgba() box colour, from the BE boxColor */
  boxColor: string;
  /** Stroke width per 1920 px frame (BE borderW) */
  borderW: number;
}

const MONTSERRAT = "var(--font-montserrat), 'Montserrat', sans-serif";
const INTER = "var(--font-inter), 'Inter', sans-serif";
const BEBAS = "var(--font-bebas-neue), 'Bebas Neue', sans-serif";

/** Mirror of the BE fontKey, fontColor, boxColor and borderW per style. */
export const BROLL_LOOK: Record<string, BRollLook> = {
  bold_impact: { fontFamily: MONTSERRAT, fontWeight: 800, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.65)', borderW: 5 },
  minimal_clean: { fontFamily: INTER, fontWeight: 400, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.35)', borderW: 0 },
  brand_gradient: { fontFamily: MONTSERRAT, fontWeight: 700, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.55)', borderW: 0 },
  story_cards: { fontFamily: MONTSERRAT, fontWeight: 500, fontColor: '#1a1a1a', boxColor: 'rgba(255,255,255,0.92)', borderW: 0 },
  outlined_stroke: { fontFamily: BEBAS, fontWeight: 400, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.6)', borderW: 5 },
  subtitle_bar: { fontFamily: INTER, fontWeight: 400, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.75)', borderW: 0 },
  neon_glow: { fontFamily: MONTSERRAT, fontWeight: 700, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.6)', borderW: 3 },
  default: { fontFamily: MONTSERRAT, fontWeight: 700, fontColor: '#ffffff', boxColor: 'rgba(0,0,0,0.6)', borderW: 0 },
};

export function brollLook(style: string): BRollLook {
  return BROLL_LOOK[style] ?? BROLL_LOOK.default;
}

export type BRollPosition = 'top' | 'center' | 'bottom';

export const SEGMENT_DURATION_MIN = 0.5;
export const SEGMENT_DURATION_MAX = 30;
export const SEGMENT_DURATION_DEFAULT = 3;
export const TOTAL_DURATION_MIN = 3;
export const TOTAL_DURATION_MAX = 90;

/** Font size in px for a frame of the given rendered height (BE: max(8, round(...))). */
export function brollFontSizePx(style: string, textScale: number, renderedHeight: number): number {
  const base = BROLL_FONT_SIZE[style] ?? BROLL_FONT_SIZE.default;
  return Math.max(8, Math.round(base * (textScale / DEFAULT_TEXT_SCALE) * (renderedHeight / BROLL_FRAME_HEIGHT)));
}

/** Chars per line (BE: max(4, round(table * 0.5 / textScale))). */
export function brollMaxChars(style: string, textScale: number): number {
  const base = BROLL_MAX_CHARS_PER_LINE[style] ?? BROLL_MAX_CHARS_PER_LINE.default;
  return Math.max(4, Math.round((base * DEFAULT_TEXT_SCALE) / textScale));
}

/** Greedy word wrap, same as the BE wrapBRollText: split on single spaces, trim each line. */
export function wrapBRollText(text: string, maxChars: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length + word.length + 1 > maxChars && current.length > 0) {
      lines.push(current.trim());
      current = word;
    } else {
      current += (current ? ' ' : '') + word;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

export const BROLL_LINE_HEIGHT_RATIO = 1.4;
/** BE text box height for one line is round(fontSize * 1.22). */
export const BROLL_TEXT_HEIGHT_RATIO = 1.22;

export interface BRollLayout {
  lines: string[];
  /** All values below are in 1920 px frame units. */
  fontSize: number;
  lineHeight: number;
  textHeight: number;
  pad: number;
  /** Top of the first line */
  firstTop: number;
  boxTop: number;
  boxHeight: number;
  hasBox: boolean;
  /** Baseline of each line, as the export draws it: firstTop + i * lineHeight + round(capEm * fontSize). */
  baselines: number[];
}

/** Where the BE draws the block, in 1920 px frame units. */
export function brollLayout(text: string, style: string, textScale: number, position: BRollPosition): BRollLayout {
  const fontSize = brollFontSizePx(style, textScale, BROLL_FRAME_HEIGHT);
  const lineHeight = Math.round(fontSize * BROLL_LINE_HEIGHT_RATIO);
  const textHeight = Math.round(fontSize * BROLL_TEXT_HEIGHT_RATIO);
  const lines = wrapBRollText(text.trim(), brollMaxChars(style, textScale));
  const n = lines.length;
  const hasBox = brollHasBox(style);
  const pad = style === 'subtitle_bar' ? 14 : 16;
  let firstTop: number;
  if (position === 'top') firstTop = Math.round(BROLL_FRAME_HEIGHT * 0.15);
  else if (position === 'bottom') firstTop = Math.round(BROLL_FRAME_HEIGHT * 0.75);
  else firstTop = Math.round(BROLL_FRAME_HEIGHT / 2 - (n * lineHeight) / 2 + lineHeight / 2);
  const blockHeight = (n - 1) * lineHeight + textHeight;
  const capPx = Math.round(BROLL_CAP_HEIGHT_EM[brollFamily(style)] * fontSize);
  return {
    lines,
    fontSize,
    lineHeight,
    textHeight,
    pad,
    firstTop,
    boxTop: hasBox ? firstTop - pad : firstTop,
    boxHeight: hasBox ? Math.round(blockHeight + pad * 2) : blockHeight,
    hasBox,
    baselines: lines.map((_, i) => firstTop + i * lineHeight + capPx),
  };
}

/**
 * How far to move a preview line (1920 px units, positive is down) so its CSS
 * baseline lands on the export baseline. CSS puts the baseline at
 * lineTop + textHeight / 2 + cssEm * fontSize; the export at lineTop + round(capEm * fontSize).
 * One constant per block, because every line shares the same slot geometry.
 */
export function brollBaselineOffset(style: string, layout: { fontSize: number; textHeight: number }): number {
  const family = brollFamily(style);
  return Math.round(BROLL_CAP_HEIGHT_EM[family] * layout.fontSize) - layout.textHeight / 2 - BROLL_CSS_BASELINE_EM[family] * layout.fontSize;
}

/** Where the export puts the first line of a bottom caption, as a share of the frame height. */
export const BROLL_BOTTOM_TOP_RATIO = 0.75;

/**
 * Where a style's text sits unless the user picked a place: the subtitle bar
 * is a lower third everywhere (editor, wizard, preview, export), the rest are
 * centred. The one place that decides it.
 */
export function defaultBRollPosition(style: string): BRollPosition {
  return style === 'subtitle_bar' ? 'bottom' : 'center';
}

/** The wizard sends the bar at the bottom, where its preview draws it. */
export function wizardOverlayPosition(style: string, position: string): BRollPosition {
  if (style === 'subtitle_bar') return defaultBRollPosition(style);
  return position === 'top' || position === 'bottom' ? position : 'center';
}

/** Compose input for the wizard: its AI overlays, with the bar pinned to the bottom. */
export function buildWizardComposeInput(s: {
  clipIds: string[];
  style: string;
  topic?: string;
  overlays: Array<{ text: string; position: string }>;
}): ComposeBRollReelInput {
  return {
    brollClipIds: s.clipIds,
    templateStyle: s.style as TextOverlayStyleId,
    generateText: false,
    topic: s.topic,
    textOverlays: s.overlays
      .filter((o) => o.text.trim())
      .map((o) => ({ text: o.text, position: wizardOverlayPosition(s.style, o.position) })),
  };
}

export function clampSegmentDuration(value: number): number {
  if (!Number.isFinite(value)) return SEGMENT_DURATION_DEFAULT;
  return Math.min(SEGMENT_DURATION_MAX, Math.max(SEGMENT_DURATION_MIN, value));
}

export function totalDuration(segments: Array<{ text: string; duration: number }>): number {
  return segments
    .filter((s) => s.text.trim())
    .reduce((sum, s) => sum + clampSegmentDuration(s.duration), 0);
}

/**
 * How long the preview shows each segment. Like the export, a reel is never
 * shorter than 3 s: when the segments add up to less, the last one holds.
 */
export function previewDurations(segments: Array<{ duration: number }>): number[] {
  const d = segments.map((s) => clampSegmentDuration(s.duration));
  const total = d.reduce((a, b) => a + b, 0);
  if (d.length > 0 && total < TOTAL_DURATION_MIN) d[d.length - 1] += TOTAL_DURATION_MIN - total;
  return d;
}

/** True when the segments add up to more than the 90 s the server accepts. */
export function exceedsMaxTotal(segments: Array<{ text: string; duration: number }>): boolean {
  return totalDuration(segments) > TOTAL_DURATION_MAX;
}

export const MAX_TOTAL_MESSAGE = 'Reels can be up to 90 seconds. Shorten a segment.';

/**
 * Mirror of the BE BROLL_TEXT_MAX_CHARS. The API refuses longer text, it never clamps.
 * Counted in UTF-16 code units, which is never fewer than the API counts, so text
 * accepted here cannot get the 400.
 */
export const BROLL_TEXT_MAX_CHARS = 300;
export const TEXT_TOO_LONG_MESSAGE = `Each text block can be up to ${BROLL_TEXT_MAX_CHARS} characters.`;

/** True when a text block is over the cap the server accepts. */
export function textTooLong(text: string): boolean {
  return text.length > BROLL_TEXT_MAX_CHARS;
}

/**
 * The starting text for Single Block, taken from a post caption: the leading
 * whole sentences that fit in the cap, never cut mid-sentence or mid-word.
 * Empty when even the first sentence is over the cap. This is a default we
 * choose; text the user types or restores is never trimmed.
 */
export function defaultSingleBlockText(caption: string | undefined | null, max = BROLL_TEXT_MAX_CHARS): string {
  const text = (caption ?? '').trim();
  if (!text) return '';
  if (text.length <= max) return text;
  // A . ! or ? (plus closing quotes or brackets) ends a sentence only before
  // whitespace and an uppercase letter, digit or opening quote, or at the end.
  const endRe = /[.!?]+["')\]\u201d\u2019]*(?=\s+["'(\[\u201c\u2018]*[A-Z0-9]|\s*$)/g;
  let end = 0;
  for (const m of text.matchAll(endRe)) {
    const stop = (m.index ?? 0) + m[0].length;
    if (stop > max) break;
    end = stop;
  }
  return text.slice(0, end);
}

export interface BRollComposeEditorState {
  clipId: string;
  style: string;
  contentKitId: string;
  mode: 'segments' | 'single';
  segments: Array<{ text: string; duration: number }>;
  singleBlockText: string;
  textScale: number;
}

/** Build the compose input from the editor state. */
export function buildBRollComposeInput(s: BRollComposeEditorState): ComposeBRollReelInput {
  const base = {
    brollClipIds: [s.clipId],
    templateStyle: s.style as TextOverlayStyleId,
    contentKitId: s.contentKitId,
    generateText: false,
    textScale: s.textScale,
  };
  if (s.mode === 'single') {
    return { ...base, textOverlays: [{ text: s.singleBlockText, position: defaultBRollPosition(s.style) }] };
  }
  const used = s.segments.filter((x) => x.text.trim());
  const total = totalDuration(used);
  return {
    ...base,
    textOverlays: used.map((x) => ({
      text: x.text,
      position: defaultBRollPosition(s.style),
      duration: clampSegmentDuration(x.duration),
    })),
    // Never smaller than the sum: a shorter total would cut later segments.
    durationS: Math.max(TOTAL_DURATION_MIN, total),
  };
}
