import { describe, it, expect } from 'vitest';
import {
  CAPTION_CLASSIC_BOX,
  CAPTION_FONT_SIZE,
  CAPTION_FRAME_HEIGHT,
  CAPTION_PORTRAIT_BOTTOM_MARGIN,
  captionFontPx,
  captionPx,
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

describe('caption geometry table', () => {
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
