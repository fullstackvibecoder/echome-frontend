import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { CaptionOverlay } from '../CaptionOverlay';
import type { CaptionPage } from '@/lib/caption-geometry';

const segs = [{ text: 'one two three', start: 0, end: 3, words: [] }];

function blockOf(container: HTMLElement) {
  return container.querySelector('[data-tour="clip-editor-caption"] > div') as HTMLElement;
}
function wrapperOf(container: HTMLElement) {
  return container.querySelector('[data-tour="clip-editor-caption"]') as HTMLElement;
}

describe('CaptionOverlay geometry', () => {
  it.each([
    [1920, 72],
    [1280, 48],
    [640, 24],
  ])('modern font at frame height %i is %i px', (h, px) => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={h} />,
    );
    expect(parseFloat(blockOf(container).style.fontSize)).toBeCloseTo(px);
  });

  it('multiplies sizeScale on top of the frame scale', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={1280} sizeScale={1.5} />,
    );
    expect(parseFloat(blockOf(container).style.fontSize)).toBeCloseTo(72);
  });

  it('sits at the fixture bottom margin ratio', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={640} />,
    );
    expect(parseFloat(wrapperOf(container).style.bottom)).toBeCloseTo((350 / 1920) * 100);
  });

  it('draws classic as one square box with the fixture padding and opacity', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="classic" viewMode="single" frameHeight={1920} />,
    );
    const b = blockOf(container);
    expect(b.style.backgroundColor).toBe('rgba(0, 0, 0, 0.75)');
    expect(b.style.padding).toBe('11px 37px');
    expect(b.style.borderRadius).toBe('');
    expect(b.style.fontSize).toBe('56px');
  });
});

const pages: CaptionPage[] = [
  {
    start: 0, end: 2,
    lines: [
      [{ text: 'alpha', start: 0, end: 0.5 }, { text: 'beta', start: 0.5, end: 1 }],
      [{ text: 'gamma', start: 1, end: 2 }],
    ],
  },
  { start: 2, end: 4, lines: [[{ text: 'delta', start: 2, end: 4 }]] },
];

describe('CaptionOverlay pages', () => {
  const lineTexts = (c: HTMLElement) => Array.from(blockOf(c).querySelectorAll(':scope > div > div')).map((d) => d.textContent);

  it('line-level shows the active page whole with its line breaks', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} pages={pages} currentTime={0.1} isVisible style="modern" viewMode="single" frameHeight={640} />,
    );
    expect(lineTexts(container)).toEqual(['alpha beta', 'gamma']);
  });

  it('switches page exactly at the boundary and hides between or after pages', () => {
    const at = (t: number) =>
      render(<CaptionOverlay segments={segs} pages={pages} currentTime={t} isVisible style="modern" viewMode="single" frameHeight={640} />).container;
    expect(lineTexts(at(2))).toEqual(['delta']);
    expect(at(4).querySelector('[data-tour="clip-editor-caption"]')).toBeNull();
    expect(at(9).querySelector('[data-tour="clip-editor-caption"]')).toBeNull();
  });

  it('word-level styles the active word within the page', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} pages={pages} currentTime={0.6} isVisible style="word_by_word" viewMode="single" frameHeight={640} />,
    );
    const words = Array.from(blockOf(container).querySelectorAll('span')) as HTMLElement[];
    const byText = (t: string) => words.find((w) => w.textContent === t)!;
    expect(byText('beta').style.color).toBe('rgb(255, 255, 0)');
    expect(byText('alpha').style.color).toBe('rgb(255, 255, 255)');
    expect(byText('gamma').style.opacity).toBe('0');
    expect(lineTexts(container)).toEqual(['alphabeta', 'gamma']);
  });

  it('falls back to the segment text when pages are absent', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={640} />,
    );
    expect(container.textContent).toBe('one two three');
  });
});

describe('CaptionOverlay outline, shadow and line breaks', () => {
  it('scales outline and shadow like the font', () => {
    const at = (h: number) =>
      blockOf(render(<CaptionOverlay segments={segs} currentTime={1} isVisible style="bold" viewMode="single" frameHeight={h} />).container);
    const full = at(1920);
    expect(full.style.getPropertyValue('-webkit-text-stroke')).toBe('10px #000');
    expect(full.style.textShadow).toContain('4px 4px 0');
    const half = at(960);
    expect(half.style.getPropertyValue('-webkit-text-stroke')).toBe('5px #000');
    expect(half.style.textShadow).toContain('2px 2px 0');
  });

  it('classic has no stroke and no shadow', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="classic" viewMode="single" frameHeight={1920} />,
    );
    expect(blockOf(container).style.getPropertyValue('-webkit-text-stroke')).toBe('');
    expect(blockOf(container).style.textShadow).toBe('');
  });

  it('keeps each page line on its own line with no CSS re-wrap', () => {
    const { container } = render(
      <CaptionOverlay
        segments={segs}
        pages={[{ start: 0, end: 2, lines: [[{ text: 'a', start: 0, end: 1 }, { text: 'b', start: 1, end: 2 }], [{ text: 'c', start: 0, end: 2 }]] }]}
        currentTime={1}
        isVisible
        style="modern"
        viewMode="single"
        frameHeight={640}
      />,
    );
    expect(blockOf(container).style.whiteSpace).toBe('pre');
  });
});
