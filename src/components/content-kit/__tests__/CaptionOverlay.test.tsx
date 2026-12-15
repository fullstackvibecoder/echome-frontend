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
  // libass sizes the line by ascent + descent, CSS sizes the em: em = line pitch * family ratio.
  it.each([
    [1920, 72],
    [1280, 48],
    [640, 24],
  ])('modern at frame height %i keeps a %i px line pitch and a Montserrat-sized em', (h, pitch) => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={h} />,
    );
    expect(parseFloat(blockOf(container).style.lineHeight)).toBeCloseTo(pitch);
    expect(parseFloat(blockOf(container).style.fontSize)).toBeCloseTo(pitch * 0.6402);
  });

  it.each([
    ['classic', 56, 0.8265],
    ['minimal', 52, 0.8265],
    ['bold', 88, 0.7692],
    ['highlight', 96, 0.6402],
  ] as const)('%s em is the burn size times its family ratio', (style, size, ratio) => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style={style} viewMode="single" frameHeight={1920} />,
    );
    expect(parseFloat(blockOf(container).style.fontSize)).toBeCloseTo(size * ratio);
    expect(parseFloat(blockOf(container).style.lineHeight)).toBeCloseTo(size);
  });

  it('multiplies sizeScale on top of the frame scale', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={1280} sizeScale={1.5} />,
    );
    expect(parseFloat(blockOf(container).style.lineHeight)).toBeCloseTo(72);
  });

  it('sits at the fixture bottom margin ratio of the frame', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="modern" viewMode="single" frameHeight={640} />,
    );
    expect(parseFloat(wrapperOf(container).style.bottom)).toBeCloseTo((350 * 640) / 1920);
  });

  it('draws classic as one square box with the fixture padding and opacity', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} currentTime={1} isVisible style="classic" viewMode="single" frameHeight={1920} />,
    );
    const b = blockOf(container);
    expect(b.style.backgroundColor).toBe('rgba(0, 0, 0, 0.75)');
    expect(b.style.padding).toBe('11px 37px');
    expect(b.style.borderRadius).toBe('');
    expect(parseFloat(b.style.lineHeight)).toBe(56);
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

const wordPage: CaptionPage = {
  start: 0,
  end: 3,
  lines: [
    [{ text: 'alpha', start: 0, end: 1 }, { text: 'beta', start: 1, end: 2 }],
    [{ text: 'gamma', start: 2, end: 3 }],
  ],
};

function wordsOf(style: 'highlight' | 'karaoke' | 'underline' | 'word_by_word', t: number, page: CaptionPage = wordPage) {
  const { container } = render(
    <CaptionOverlay segments={segs} pages={[page]} currentTime={t} isVisible style={style} viewMode="single" frameHeight={1920} />,
  );
  const spans = Array.from(blockOf(container).querySelectorAll('[data-word]')) as HTMLElement[];
  const get = (text: string) => spans.find((w) => w.getAttribute('data-word') === text)!;
  return { container, get, block: blockOf(container) };
}

describe('CaptionOverlay word-level looks mirror the burn', () => {
  it.each(['highlight', 'karaoke', 'underline', 'word_by_word'] as const)(
    '%s shows the whole page from the first instant, no hidden words',
    (style) => {
      const { get, block } = wordsOf(style, 0.1);
      for (const w of ['alpha', 'beta', 'gamma']) {
        expect(Number(get(w).style.opacity || '1')).toBeGreaterThan(0.5);
      }
      expect(block.textContent?.replace(/\s+/g, ' ')).toContain('alpha beta');
    },
  );

  it('keeps burn line breaks and real spaces between words', () => {
    const { block } = wordsOf('highlight', 0.1);
    const lines = Array.from(block.querySelectorAll(':scope > div > div')).map((d) => d.textContent);
    expect(lines).toEqual(['alpha beta', 'gamma']);
  });

  it('highlight: only a colour swap on the active word, nothing scaled or dimmed', () => {
    const { get, block } = wordsOf('highlight', 1.5);
    expect(get('beta').style.color).toBe('rgb(255, 255, 0)');
    // The other words keep the page's white.
    expect(block.style.color).toBe('rgb(255, 255, 255)');
    expect(get('alpha').style.color).toBe('');
    expect(get('gamma').style.color).toBe('');
    for (const w of ['alpha', 'beta', 'gamma']) {
      expect(get(w).style.transform).toBe('');
      expect(get(w).style.fontSize).toBe('');
    }
  });

  it('underline: the active word is underlined in the text colour, not yellow', () => {
    const { get } = wordsOf('underline', 1.5);
    expect(get('beta').style.textDecoration).toContain('underline');
    expect(get('beta').style.color).not.toBe('rgb(255, 255, 0)');
    expect(get('alpha').style.textDecoration).not.toContain('underline');
  });

  it('karaoke: spoken words are filled, upcoming words are not, the active one is part filled', () => {
    const { get } = wordsOf('karaoke', 1.5);
    const fill = (w: string) => (get(w).querySelector('[data-fill]') as HTMLElement | null)?.style.width ?? '0%';
    expect(fill('alpha')).toBe('100%');
    expect(parseFloat(fill('beta'))).toBeCloseTo(50);
    expect(parseFloat(fill('gamma'))).toBe(0);
  });

  it('word_by_word: inactive words dim, the active word is yellow and 120 percent', () => {
    const { get } = wordsOf('word_by_word', 1.5);
    expect(get('beta').style.color).toBe('rgb(255, 255, 0)');
    expect(get('beta').style.fontSize).toBe('120%');
    expect(parseFloat(get('alpha').style.opacity)).toBeCloseTo(0.69, 1);
    expect(parseFloat(get('gamma').style.opacity)).toBeCloseTo(0.69, 1);
    expect(get('alpha').style.fontSize).toBe('');
  });

  it('word_by_word picks the word the page was built for, even when timing is off', () => {
    const page: CaptionPage = {
      start: 1,
      end: 2,
      lines: [[{ text: 'one', start: 0, end: 1 }, { text: 'two', start: 1, end: 2 }, { text: 'three', start: 2, end: 3 }]],
    };
    const { get } = wordsOf('word_by_word', 1.4, page);
    expect(get('two').style.fontSize).toBe('120%');
    expect(get('one').style.fontSize).toBe('');
  });

  it('word_by_word grows the active word line box with the word, like libass grows the line', () => {
    const { get } = wordsOf('word_by_word', 1.5);
    // wordsOf renders at frame height 1920: pitch 96 px, active word 120 percent of it.
    expect(parseFloat(get('beta').style.lineHeight)).toBeCloseTo(96 * 1.2);
    expect(get('alpha').style.lineHeight).toBe('');
  });

  it('word_by_word uses the page activeIndex, so two words with equal timings cannot swap', () => {
    const page: CaptionPage = {
      start: 1,
      end: 2,
      activeIndex: 1,
      lines: [[{ text: 'one', start: 1, end: 2 }, { text: 'two', start: 1, end: 2 }, { text: 'three', start: 1, end: 2 }]],
    };
    const { get } = wordsOf('word_by_word', 1.5, page);
    expect(get('two').style.fontSize).toBe('120%');
    expect(get('one').style.fontSize).toBe('');
    expect(get('three').style.fontSize).toBe('');
  });

  it('adds the burn letter spacing to word-level styles only', () => {
    const word = wordsOf('highlight', 0.1).block;
    expect(parseFloat(word.style.letterSpacing)).toBeCloseTo(2);
    const line = render(
      <CaptionOverlay segments={segs} pages={pages} currentTime={0.1} isVisible style="modern" viewMode="single" frameHeight={1920} />,
    ).container;
    expect(blockOf(line).style.letterSpacing).toBe('');
  });
});

describe('CaptionOverlay vertical placement mirrors the burn', () => {
  const place = (style: Parameters<typeof CaptionOverlay>[0]['style'], position: 'top' | 'center' | 'bottom', w: number, h: number, pg = pages) =>
    wrapperOf(
      render(
        <CaptionOverlay segments={segs} pages={pg} currentTime={0.1} isVisible style={style} viewMode="single" position={position} frameHeight={h} frameWidth={w} />,
      ).container,
    );

  it('portrait bottom is 350/1920 for every style', () => {
    expect(parseFloat(place('modern', 'bottom', 1080, 1920).style.bottom)).toBeCloseTo(350);
    expect(parseFloat(place('highlight', 'bottom', 1080, 1920).style.bottom)).toBeCloseTo(350);
  });

  it('portrait top is 100/1920 for line-level and 350/1920 for word-level', () => {
    expect(parseFloat(place('modern', 'top', 540, 960).style.top)).toBeCloseTo(50);
    expect(parseFloat(place('highlight', 'top', 540, 960).style.top)).toBeCloseTo(175);
  });

  it('landscape uses the per-style margin of the burn', () => {
    expect(parseFloat(place('modern', 'bottom', 1920, 1080).style.bottom)).toBeCloseTo((350 * 1080) / 1920);
    expect(parseFloat(place('bold', 'bottom', 1920, 1080).style.bottom)).toBeCloseTo((400 * 1080) / 1920);
    expect(parseFloat(place('minimal', 'top', 1920, 1080).style.top)).toBeCloseTo((120 * 1080) / 1920);
  });

  it('square follows the landscape rules', () => {
    expect(parseFloat(place('modern', 'bottom', 1080, 1080).style.bottom)).toBeCloseTo((350 * 1080) / 1920);
  });

  it.each(['modern', 'classic', 'highlight'] as const)('center is the vertical middle of the frame for %s', (style) => {
    for (const [w, h] of [[1080, 1920], [1920, 1080]]) {
      const el = place(style, 'center', w, h);
      expect(el.style.top).toBe('50%');
      expect(el.style.transform).toContain('translateY(-50%)');
      expect(el.style.bottom).toBe('');
    }
  });

  it('side padding scales with the frame instead of a fixed 16px', () => {
    const small = place('modern', 'bottom', 270, 480);
    const big = place('modern', 'bottom', 1080, 1920);
    expect(parseFloat(big.style.paddingLeft)).toBeCloseTo(20);
    expect(parseFloat(small.style.paddingLeft)).toBeCloseTo(5);
    expect(small.className).not.toContain('px-4');
  });
});

describe('CaptionOverlay frame', () => {
  it('places captions against the video rectangle, not the whole box', () => {
    const { container } = render(
      <CaptionOverlay
        segments={segs}
        currentTime={1}
        isVisible
        style="modern"
        viewMode="single"
        position="center"
        frameRect={{ left: 0, top: 164, width: 270, height: 152 }}
      />,
    );
    const frame = container.querySelector('[data-caption-frame]') as HTMLElement;
    expect(frame.style.top).toBe('164px');
    expect(frame.style.height).toBe('152px');
    expect(frame.contains(wrapperOf(container))).toBe(true);
  });
});

describe('CaptionOverlay split view placement mirrors the burn', () => {
  const placeSplit = (style: Parameters<typeof CaptionOverlay>[0]['style'], position: 'top' | 'center' | 'bottom' | undefined, w: number, h: number) =>
    wrapperOf(
      render(
        <CaptionOverlay segments={segs} pages={pages} currentTime={0.1} isVisible style={style} viewMode="split" position={position} frameHeight={h} frameWidth={w} />,
      ).container,
    );

  it('portrait line-level: top 200 and bottom 150 per 1920', () => {
    expect(parseFloat(placeSplit('modern', 'top', 1080, 1920).style.top)).toBeCloseTo(200);
    expect(parseFloat(placeSplit('modern', 'bottom', 1080, 1920).style.bottom)).toBeCloseTo(150);
    expect(parseFloat(placeSplit('modern', 'bottom', 540, 960).style.bottom)).toBeCloseTo(75);
  });

  it('with no saved position it defaults to bottom like the burn, not the middle', () => {
    expect(parseFloat(placeSplit('modern', undefined, 1080, 1920).style.bottom)).toBeCloseTo(150);
  });

  it('word-level styles stay on the seam in the middle', () => {
    const w = placeSplit('highlight', 'bottom', 1080, 1920);
    expect(w.style.top).toBe('50%');
    expect(w.style.bottom).toBe('');
  });

  it('center is the middle for line-level too', () => {
    expect(placeSplit('modern', 'center', 1080, 1920).style.top).toBe('50%');
  });
});
