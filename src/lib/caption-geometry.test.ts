import { describe, it, expect } from 'vitest';
import {
  CAPTION_CLASSIC_BOX,
  CAPTION_FONT_SIZE,
  CAPTION_OUTLINE,
  captionOutlinePx,
  CAPTION_FRAME_HEIGHT,
  CAPTION_PORTRAIT_BOTTOM_MARGIN,
  captionEmPx,
  captionFontPx,
  captionPlacement,
  captionPx,
  containRect,
  pageSettingsMatch,
  FONT_EM_RATIO,
  getActivePage,
  getActivePageWordIndex,
  type CaptionPage,
} from './caption-geometry';

// Verbatim copy of the shared fixture. The backend repo tests the same literal.
const FIXTURE = {
  frameHeight: 1920,
  portraitBottomMargin: 350,
  fontSize: { modern: 72, classic: 56, bold: 88, minimal: 52, highlight: 96, karaoke: 84, underline: 84, word_by_word: 96 },
  classicBox: { padX: 37, padY: 11, opacity: 0.75 },
};

// Outline and shadow per style, read from the backend CAPTION_PRESETS in captioning.ts.
const OUTLINE_FIXTURE = {
  modern: { outline: 4, shadow: 3 },
  classic: { outline: 0, shadow: 0 },
  bold: { outline: 5, shadow: 4 },
  minimal: { outline: 2, shadow: 2 },
  highlight: { outline: 5, shadow: 4 },
  karaoke: { outline: 5, shadow: 4 },
  underline: { outline: 4, shadow: 3 },
  word_by_word: { outline: 5, shadow: 4 },
};

describe('caption geometry table', () => {
  it('equals the backend outline and shadow values', () => {
    expect(CAPTION_OUTLINE).toEqual(OUTLINE_FIXTURE);
  });

  it('scales outline and shadow with the frame like the font', () => {
    expect(captionOutlinePx('bold', 1920)).toEqual({ outline: 5, shadow: 4 });
    expect(captionOutlinePx('bold', 960)).toEqual({ outline: 2.5, shadow: 2 });
    expect(captionOutlinePx('modern', 640, 1.5).outline).toBeCloseTo(2);
    expect(captionOutlinePx('classic', 640)).toEqual({ outline: 0, shadow: 0 });
  });

  it('equals the shared fixture', () => {
    expect(CAPTION_FRAME_HEIGHT).toBe(FIXTURE.frameHeight);
    expect(CAPTION_PORTRAIT_BOTTOM_MARGIN).toBe(FIXTURE.portraitBottomMargin);
    expect(CAPTION_FONT_SIZE).toEqual(FIXTURE.fontSize);
    expect(CAPTION_CLASSIC_BOX).toEqual(FIXTURE.classicBox);
  });

  it('sizes fonts as value * height / 1920 * sizeScale at three container sizes', () => {
    expect(captionFontPx('modern', 1920)).toBe(72);
    expect(captionFontPx('modern', 640)).toBeCloseTo(24);
    expect(captionFontPx('modern', 360)).toBeCloseTo(13.5);
    expect(captionFontPx('bold', 640, 1.5)).toBeCloseTo(44);
    expect(captionPx(350, 1280)).toBeCloseTo(233.33, 1);
  });
});

const page = (start: number, end: number, words: string[][]): CaptionPage => {
  const n = words.flat().length;
  const step = (end - start) / n;
  let i = 0;
  return {
    start,
    end,
    lines: words.map((line) => line.map((text) => ({ text, start: start + step * i, end: start + step * ++i }))),
  };
};

describe('getActivePage', () => {
  const pages = [page(0, 2, [['a', 'b']]), page(2, 4, [['c', 'd']]), page(5, 6, [['e']])];
  it('picks the page containing the time', () => {
    expect(getActivePage(pages, 1)).toBe(pages[0]);
    expect(getActivePage(pages, 5.5)).toBe(pages[2]);
  });
  it('shows the next page exactly at a boundary', () => {
    expect(getActivePage(pages, 2)).toBe(pages[1]);
    expect(getActivePage(pages, 0)).toBe(pages[0]);
  });
  it('shows nothing between pages or after the last one', () => {
    expect(getActivePage(pages, 4.5)).toBeNull();
    expect(getActivePage(pages, 6)).toBeNull();
    expect(getActivePage(pages, 9)).toBeNull();
  });
});

describe('getActivePageWordIndex', () => {
  const p = page(0, 4, [['a', 'b'], ['c', 'd']]);
  it('counts across lines', () => {
    expect(getActivePageWordIndex(p, 0.5)).toBe(0);
    expect(getActivePageWordIndex(p, 2.5)).toBe(2);
    expect(getActivePageWordIndex(p, 3.9)).toBe(3);
  });
  it('holds the previous word in a gap and the first before it starts', () => {
    const gap: CaptionPage = {
      start: 0, end: 3,
      lines: [[{ text: 'a', start: 0.5, end: 1 }, { text: 'b', start: 2, end: 3 }]],
    };
    expect(getActivePageWordIndex(gap, 0.1)).toBe(0);
    expect(getActivePageWordIndex(gap, 1.5)).toBe(0);
    expect(getActivePageWordIndex(gap, 2.2)).toBe(1);
  });
});

describe('getActivePageWordIndex with gaps none (highlight, underline)', () => {
  const gap: CaptionPage = {
    start: 0, end: 3.5,
    lines: [[{ text: 'a', start: 0.5, end: 1 }, { text: 'b', start: 2, end: 3 }]],
  };
  it('lights nothing before the first word, between words and after the last', () => {
    expect(getActivePageWordIndex(gap, 0.1, 'none')).toBe(-1);
    expect(getActivePageWordIndex(gap, 1.5, 'none')).toBe(-1);
    expect(getActivePageWordIndex(gap, 3.2, 'none')).toBe(-1);
  });
  it('lights a word from its start up to, not including, its end', () => {
    expect(getActivePageWordIndex(gap, 0.5, 'none')).toBe(0);
    expect(getActivePageWordIndex(gap, 0.99, 'none')).toBe(0);
    expect(getActivePageWordIndex(gap, 1, 'none')).toBe(-1);
    expect(getActivePageWordIndex(gap, 2.5, 'none')).toBe(1);
  });
});

describe('font em ratio', () => {
  it('turns the burn line height into a CSS em per family', () => {
    expect(FONT_EM_RATIO).toEqual({ inter: 0.8265, montserrat: 0.6402, bebas: 0.7692 });
    expect(captionEmPx('classic', 1920)).toBeCloseTo(56 * 0.8265);
    expect(captionEmPx('bold', 1920)).toBeCloseTo(88 * 0.7692);
    expect(captionEmPx('word_by_word', 960, 2)).toBeCloseTo(96 * 0.6402);
  });
});

describe('captionPlacement', () => {
  it('portrait: bottom 350, top 100 for line-level and 350 for word-level', () => {
    expect(captionPlacement('modern', 'bottom', 'portrait')).toEqual({ anchor: 'bottom', margin: 350 });
    expect(captionPlacement('classic', 'bottom', 'portrait')).toEqual({ anchor: 'bottom', margin: 350 });
    expect(captionPlacement('modern', 'top', 'portrait')).toEqual({ anchor: 'top', margin: 100 });
    expect(captionPlacement('karaoke', 'top', 'portrait')).toEqual({ anchor: 'top', margin: 350 });
  });
  it('landscape: the per-style margin for top and bottom', () => {
    expect(captionPlacement('classic', 'bottom', 'landscape')).toEqual({ anchor: 'bottom', margin: 120 });
    expect(captionPlacement('bold', 'top', 'landscape')).toEqual({ anchor: 'top', margin: 400 });
  });
  it('center is the middle with no margin, everywhere', () => {
    for (const style of Object.keys(FIXTURE.fontSize) as Array<keyof typeof FIXTURE.fontSize>) {
      for (const o of ['portrait', 'landscape'] as const) {
        expect(captionPlacement(style, 'center', o)).toEqual({ anchor: 'middle', margin: 0 });
      }
    }
  });
});

describe('captionPlacement in split view', () => {
  it('line-level: top 200 and bottom 150 in portrait, 80 and 60 in landscape', () => {
    expect(captionPlacement('modern', 'top', 'portrait', true)).toEqual({ anchor: 'top', margin: 200 });
    expect(captionPlacement('classic', 'bottom', 'portrait', true)).toEqual({ anchor: 'bottom', margin: 150 });
    expect(captionPlacement('modern', 'top', 'landscape', true)).toEqual({ anchor: 'top', margin: 80 });
    expect(captionPlacement('bold', 'bottom', 'landscape', true)).toEqual({ anchor: 'bottom', margin: 60 });
  });
  it('word-level styles sit on the seam, center is the middle', () => {
    expect(captionPlacement('karaoke', 'top', 'portrait', true)).toEqual({ anchor: 'middle', margin: 0 });
    expect(captionPlacement('word_by_word', 'bottom', 'portrait', true)).toEqual({ anchor: 'middle', margin: 0 });
    expect(captionPlacement('modern', 'center', 'portrait', true)).toEqual({ anchor: 'middle', margin: 0 });
  });
});

describe('containRect', () => {
  it('letterboxes a landscape video in a portrait box and fills a matching one', () => {
    expect(containRect(270, 480, 1920, 1080)).toEqual({ left: 0, top: (480 - 151.875) / 2, width: 270, height: 151.875 });
    expect(containRect(270, 480, 1080, 1920)).toEqual({ left: 0, top: 0, width: 270, height: 480 });
  });
  it('uses the whole box until the video size is known', () => {
    expect(containRect(270, 480, 0, 0)).toEqual({ left: 0, top: 0, width: 270, height: 480 });
  });
});

describe('pageSettingsMatch', () => {
  const saved = { sizeScale: 1.3, positionXY: { x: 0.3, y: 0.6 }, captionPosition: 'bottom' as const };
  it('matches the same size, position and placement', () => {
    expect(pageSettingsMatch(saved, { sizeScale: 1.3, positionXY: { x: 0.3, y: 0.6 }, captionPosition: 'bottom' })).toBe(true);
  });
  it('rejects a different size, a moved caption, or a different placement', () => {
    expect(pageSettingsMatch(saved, { sizeScale: 1, positionXY: { x: 0.3, y: 0.6 } })).toBe(false);
    expect(pageSettingsMatch(saved, { sizeScale: 1.3, positionXY: { x: 0.5, y: 0.6 } })).toBe(false);
    expect(pageSettingsMatch(saved, { sizeScale: 1.3, positionXY: null })).toBe(false);
    expect(pageSettingsMatch({ ...saved, positionXY: null }, { sizeScale: 1.3, captionPosition: 'top' })).toBe(false);
  });
  it('treats missing values as the defaults, and an old server as defaults', () => {
    expect(pageSettingsMatch({ sizeScale: 1, positionXY: null, captionPosition: 'bottom' }, {})).toBe(true);
    expect(pageSettingsMatch(null, {})).toBe(true);
    expect(pageSettingsMatch(null, { sizeScale: 1.5 })).toBe(false);
  });
});
