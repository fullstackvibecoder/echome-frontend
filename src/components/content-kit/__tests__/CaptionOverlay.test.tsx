import { describe, it, expect, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { CaptionOverlay } from '../CaptionOverlay';
import { CAPTION_ACTIVE_WORD_SCALE, type CaptionPage } from '@/lib/caption-geometry';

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
    // The burn fades the fill only (\1a&H50&): the fill colour is translucent white, the word itself stays opaque.
    expect(get('alpha').style.color).toMatch(/^rgba\(255, 255, 255, 0\.6\d*\)$/);
    expect(get('gamma').style.color).toMatch(/^rgba\(255, 255, 255, 0\.6\d*\)$/);
    expect(get('alpha').style.opacity).toBe('');
    expect(get('gamma').style.opacity).toBe('');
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

  it.each([1920, 960, 640])('word_by_word active letter spacing is the block spacing x the active scale at frame height %i', (h) => {
    const { container } = render(
      <CaptionOverlay segments={segs} pages={[wordPage]} currentTime={1.5} isVisible style="word_by_word" viewMode="single" frameHeight={h} />,
    );
    const block = blockOf(container);
    const beta = block.querySelector('[data-word="beta"]') as HTMLElement;
    const alpha = block.querySelector('[data-word="alpha"]') as HTMLElement;
    const base = parseFloat(block.style.letterSpacing);
    expect(base).toBeCloseTo((2 * h) / 1920);
    expect(parseFloat(beta.style.letterSpacing)).toBeCloseTo(base * CAPTION_ACTIVE_WORD_SCALE);
    expect(parseFloat(beta.style.fontSize)).toBeCloseTo(CAPTION_ACTIVE_WORD_SCALE * 100);
    expect(alpha.style.letterSpacing).toBe('');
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


describe('CaptionOverlay draggable and undragged placement', () => {
  const one: CaptionPage[] = [{ start: 0, end: 4, lines: [[{ text: 'hello', start: 0, end: 1 }, { text: 'there', start: 1, end: 2 }], [{ text: 'friend', start: 2, end: 4 }]] }];
  const wrapper = (c: HTMLElement) => c.querySelector('[data-tour="clip-editor-caption"]') as HTMLElement;
  const place = (w: HTMLElement) => ({ top: w.style.top, bottom: w.style.bottom, transform: w.style.transform, pl: w.style.paddingLeft });

  const cases: Array<[string, 'modern' | 'highlight' | 'classic' | 'bold', 'top' | 'center' | 'bottom', number, number, boolean, Record<string, string>]> = [
    // label, style, position, frameW, frameH, split, expected px / css
    ['portrait bottom modern', 'modern', 'bottom', 1080, 1920, false, { bottom: '350px' }],
    ['portrait top modern', 'modern', 'top', 1080, 1920, false, { top: '100px' }],
    ['portrait top word-level', 'highlight', 'top', 1080, 1920, false, { top: '350px' }],
    ['portrait center', 'modern', 'center', 1080, 1920, false, { top: '50%', transform: 'translateY(-50%)' }],
    ['landscape bottom modern', 'modern', 'bottom', 1920, 1080, false, { bottom: '196.875px' }],
    ['landscape bottom bold', 'bold', 'bottom', 1920, 1080, false, { bottom: '225px' }],
    ['landscape top classic', 'classic', 'top', 1920, 1080, false, { top: '61.3125px' }],
    ['landscape center', 'modern', 'center', 1920, 1080, false, { top: '50%', transform: 'translateY(-50%)' }],
    ['split bottom line-level', 'modern', 'bottom', 1080, 1920, true, { bottom: '150px' }],
    ['split top line-level', 'modern', 'top', 1080, 1920, true, { top: '200px' }],
    ['split word-level sits on the seam', 'highlight', 'bottom', 1080, 1920, true, { top: '50%', transform: 'translateY(-50%)' }],
  ];

  it.each(cases)('draggable but never dragged: %s is placed like the burn', (_l, style, position, fw, fh, split, expected) => {
    const { container } = render(
      <CaptionOverlay
        segments={segs} pages={one} currentTime={1} isVisible style={style} viewMode={split ? 'split' : 'single'}
        position={position} frameWidth={fw} frameHeight={fh} draggable onPositionChange={() => {}} onSizeChange={() => {}}
      />,
    );
    const w = wrapper(container);
    for (const [k, v] of Object.entries(expected)) expect((w.style as unknown as Record<string, string>)[k]).toBe(v);
    // Not the old 85 percent anchor.
    expect(w.style.left).toBe('0px');
    expect(w.style.left).not.toBe('50%');
  });

  it.each(cases)('draggable and non-draggable agree: %s', (_l, style, position, fw, fh, split) => {
    const props = { segments: segs, pages: one, currentTime: 1, isVisible: true, style, viewMode: (split ? 'split' : 'single') as 'single' | 'split', position, frameWidth: fw, frameHeight: fh };
    const a = render(<CaptionOverlay {...props} />);
    const b = render(<CaptionOverlay {...props} draggable onPositionChange={() => {}} />);
    expect(place(wrapper(b.container))).toEqual(place(wrapper(a.container)));
  });

  it('a dragged caption keeps the positionXY anchor', () => {
    const { container } = render(
      <CaptionOverlay segments={segs} pages={one} currentTime={1} isVisible style="modern" viewMode="single"
        frameWidth={1080} frameHeight={1920} draggable onPositionChange={() => {}} positionXY={{ x: 0.3, y: 0.6 }} />,
    );
    const w = wrapper(container);
    expect(w.style.left).toBe('30%');
    expect(w.style.top).toBe('60%');
    expect(w.style.transform).toBe('translate(-50%, -50%)');
  });

  it('starts a drag from the measured centre of the caption, not from 85 percent', () => {
    const onPositionChange = vi.fn();
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h, x: l, y: t, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-caption-frame')) return rect(100, 50, 300, 600);
      if (this.parentElement?.getAttribute('data-tour') === 'clip-editor-caption') return rect(150, 300, 200, 100); // centre 250, 350 -> 0.5, 0.5
      return rect(0, 0, 0, 0);
    });
    const { container } = render(
      <CaptionOverlay segments={segs} pages={one} currentTime={1} isVisible style="modern" viewMode="single"
        position="center" frameWidth={300} frameHeight={600} draggable onPositionChange={onPositionChange} />,
    );
    const w = wrapper(container);
    (w as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    // jsdom has no PointerEvent: a MouseEvent of the same name carries the coordinates.
    const pointer = (el: HTMLElement, type: string, x: number, y: number) => {
      const ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      act(() => { el.dispatchEvent(ev); });
    };
    pointer(w.firstElementChild as HTMLElement, 'pointerdown', 250, 350);
    pointer(w, 'pointermove', 280, 410); // +30 px of 300, +60 px of 600
    expect(onPositionChange).toHaveBeenCalled();
    const last = onPositionChange.mock.calls.at(-1)![0];
    expect(last.x).toBeCloseTo(0.6, 5);
    expect(last.y).toBeCloseTo(0.6, 5);
    spy.mockRestore();
  });

  it.each([0.08, 0.88])('does not jump on the first move for a caption centred at y=%s', (cy) => {
    const onPositionChange = vi.fn();
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h, x: l, y: t, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-caption-frame')) return rect(0, 0, 300, 600);
      if (this.parentElement?.getAttribute('data-tour') === 'clip-editor-caption') return rect(100, cy * 600 - 20, 100, 40); // centre x 0.5
      return rect(0, 0, 0, 0);
    });
    const { container } = render(
      <CaptionOverlay segments={segs} pages={one} currentTime={1} isVisible style="modern" viewMode="single"
        position="center" frameWidth={300} frameHeight={600} draggable onPositionChange={onPositionChange} />,
    );
    const w = wrapper(container);
    (w as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    const pointer = (el: HTMLElement, type: string, x: number, y: number) => {
      const ev = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      act(() => { el.dispatchEvent(ev); });
    };
    pointer(w.firstElementChild as HTMLElement, 'pointerdown', 150, cy * 600);
    pointer(w, 'pointermove', 150, cy * 600); // zero movement
    expect(onPositionChange.mock.calls.at(-1)![0].y).toBeCloseTo(cy, 5);
    // Moving further out is still limited to the start; moving inward follows the pointer.
    pointer(w, 'pointermove', 150, cy * 600 + (cy < 0.5 ? 60 : -60));
    expect(onPositionChange.mock.calls.at(-1)![0].y).toBeCloseTo(cy + (cy < 0.5 ? 0.1 : -0.1), 5);
    spy.mockRestore();
  });

  it('highlight and underline light no word in the gap between two words', () => {
    const gapPage: CaptionPage = { start: 0, end: 3, lines: [[{ text: 'one', start: 0.2, end: 1 }, { text: 'two', start: 2, end: 3 }]] };
    for (const style of ['highlight', 'underline'] as const) {
      const { container } = render(
        <CaptionOverlay segments={segs} pages={[gapPage]} currentTime={1.5} isVisible style={style} viewMode="single" frameHeight={1920} />,
      );
      for (const w of Array.from(container.querySelectorAll('[data-word]')) as HTMLElement[]) {
        expect(w.style.color).toBe('');
        expect(w.style.textDecoration).toBe('');
      }
      cleanup();
    }
    const { container } = render(
      <CaptionOverlay segments={segs} pages={[gapPage]} currentTime={0.5} isVisible style="highlight" viewMode="single" frameHeight={1920} />,
    );
    expect((container.querySelector('[data-word="one"]') as HTMLElement).style.color).toBe('rgb(255, 255, 0)');
  });
});
