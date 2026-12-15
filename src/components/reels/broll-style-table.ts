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

/** Styles that draw one box behind the whole text block. */
export const BROLL_BOX_STYLES = new Set(['brand_gradient', 'story_cards', 'subtitle_bar']);

export const SEGMENT_DURATION_MIN = 0.5;
export const SEGMENT_DURATION_MAX = 30;
export const SEGMENT_DURATION_DEFAULT = 3;
export const TOTAL_DURATION_MIN = 3;
export const TOTAL_DURATION_MAX = 90;

/** Font size in px for a frame of the given rendered height. */
export function brollFontSizePx(style: string, textScale: number, renderedHeight: number): number {
  const base = BROLL_FONT_SIZE[style] ?? BROLL_FONT_SIZE.default;
  return base * (textScale / DEFAULT_TEXT_SCALE) * (renderedHeight / BROLL_FRAME_HEIGHT);
}

/** Font size as a CSS length relative to the preview frame height (cqh). */
export function brollFontSizeCqh(style: string, textScale: number): string {
  return `${Math.round(brollFontSizePx(style, textScale, 100) * 10000) / 10000}cqh`;
}

export function brollMaxChars(style: string, textScale: number): number {
  const base = BROLL_MAX_CHARS_PER_LINE[style] ?? BROLL_MAX_CHARS_PER_LINE.default;
  return Math.max(1, Math.round((base * DEFAULT_TEXT_SCALE) / textScale));
}

/** Greedy word wrap with explicit line breaks. Long words stay whole. */
export function wrapBRollText(text: string, maxChars: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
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
    return { ...base, textOverlays: [{ text: s.singleBlockText, position: 'center' }] };
  }
  const used = s.segments.filter((x) => x.text.trim());
  const total = totalDuration(used);
  return {
    ...base,
    textOverlays: used.map((x) => ({
      text: x.text,
      position: 'center',
      duration: clampSegmentDuration(x.duration),
    })),
    durationS: Math.min(TOTAL_DURATION_MAX, Math.max(TOTAL_DURATION_MIN, total)),
  };
}
