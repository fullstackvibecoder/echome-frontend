import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import {
  BROLL_FONT_SIZE,
  BROLL_MAX_CHARS_PER_LINE,
  DEFAULT_TEXT_SCALE,
  brollFontSizePx,
  brollMaxChars,
  brollLayout,
  brollLook,
  brollBaselineOffset,
  BROLL_CAP_HEIGHT_EM,
  BROLL_CSS_BASELINE_EM,
  BROLL_FONT_FAMILY,
  brollHasBox,
  wrapBRollText,
  buildBRollComposeInput,
  exceedsMaxTotal,
  MAX_TOTAL_MESSAGE,
} from '../broll-style-table';
import SegmentPreview from '../SegmentPreview';
import SegmentEditor from '../SegmentEditor';

const postMock = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({
  default: { create: () => ({ get: vi.fn(), post: postMock, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) },
}));

// Shared parity fixture, copied verbatim from the backend spec.
const fixture = {
  defaultTextScale: 0.5,
  fontSize: { bold_impact: 84, minimal_clean: 48, brand_gradient: 64, story_cards: 56, outlined_stroke: 76, subtitle_bar: 44, neon_glow: 68, default: 56 },
  maxCharsPerLine: { bold_impact: 16, minimal_clean: 26, brand_gradient: 20, story_cards: 22, outlined_stroke: 20, subtitle_bar: 28, neon_glow: 18, default: 22 },
  // Baseline parity (04-B). capHeightEm is OS/2 sCapHeight / unitsPerEm; cssBaselineEm is (ascent - descent) / 2 of the
  // font's CSS line metrics. Both repos pin their tables to these literals.
  capHeightEm: { montserrat: 0.7, inter: 0.7275, bebas: 0.7 },
  cssBaselineEm: { montserrat: 0.3585, inter: 0.3638, bebas: 0.3 },
  fontFamily: { bold_impact: 'montserrat', minimal_clean: 'inter', brand_gradient: 'montserrat', story_cards: 'montserrat', outlined_stroke: 'bebas', subtitle_bar: 'inter', neon_glow: 'montserrat', default: 'montserrat' },
  // B_i = firstTop + i * lineHeight + round(capEm * fontSize), in 1920 px frame units.
  baselines: [
    { style: 'bold_impact', textScale: 0.5, position: 'center', text: 'ROADS below now', lines: ['ROADS below now'], firstTop: 960, baselines: [1019] },
    { style: 'bold_impact', textScale: 0.5, position: 'center', text: 'ROADS and below now', lines: ['ROADS and below', 'now'], firstTop: 901, baselines: [960, 1078] },
    { style: 'bold_impact', textScale: 0.75, position: 'top', text: 'Stop scrolling and listen', lines: ['Stop', 'scrolling', 'and listen'], firstTop: 288, baselines: [376, 552, 728] },
    { style: 'minimal_clean', textScale: 0.5, position: 'bottom', text: 'now or never', lines: ['now or never'], firstTop: 1440, baselines: [1475] },
    { style: 'outlined_stroke', textScale: 0.5, position: 'center', text: 'ROADS below now', lines: ['ROADS below now'], firstTop: 960, baselines: [1013] },
  ],
};

describe('b-roll style table parity', () => {
  it('equals the shared fixture', () => {
    expect(DEFAULT_TEXT_SCALE).toBe(fixture.defaultTextScale);
    expect(BROLL_FONT_SIZE).toEqual(fixture.fontSize);
    expect(BROLL_MAX_CHARS_PER_LINE).toEqual(fixture.maxCharsPerLine);
  });

  it('scales font size with text scale and frame height', () => {
    expect(brollFontSizePx('bold_impact', 0.5, 1920)).toBe(84);
    expect(brollFontSizePx('bold_impact', 0.25, 1920)).toBe(42);
    expect(brollFontSizePx('bold_impact', 0.75, 1920)).toBe(126);
    expect(brollFontSizePx('bold_impact', 0.5, 960)).toBe(42);
    expect(brollFontSizePx('unknown_style', 0.5, 1920)).toBe(56);
  });

  it('computes chars per line from scale, floored at 4', () => {
    expect(brollMaxChars('bold_impact', 0.5)).toBe(16);
    expect(brollMaxChars('bold_impact', 0.25)).toBe(32);
    expect(brollMaxChars('bold_impact', 0.75)).toBe(11);
    expect(brollMaxChars('minimal_clean', 0.75)).toBe(17);
    expect(brollMaxChars('bold_impact', 100)).toBe(4);
  });

  it('floors the font size at 8 and rounds like the export', () => {
    expect(brollFontSizePx('subtitle_bar', 0.25, 100)).toBe(8);
    expect(brollFontSizePx('minimal_clean', 0.75, 1920)).toBe(72);
    expect(brollFontSizePx('story_cards', 0.6, 1920)).toBe(67);
  });
});

// Literal expectations copied from running the BE wrapBRollText
// (echome-platform-v2 src/services/video/broll-composer.ts) on the same input.
const BE_WRAP_CASES: Array<[string, number, string[]]> = [
  ['one two three four', 8, ['one two', 'three', 'four']],
  ['extraordinarily big', 5, ['extraordinarily', 'big']],
  ['  ', 5, []],
  ['', 4, []],
  ['hello  world again', 8, ['hello', 'world', 'again']],
  ['a b c d e f g h', 3, ['a b', 'c d', 'e f', 'g h']],
  ['Stop scrolling and listen to this one thing', 16, ['Stop scrolling', 'and listen to', 'this one thing']],
  ['Your first 90 seconds decide everything about the reel', 22, ['Your first 90 seconds', 'decide everything', 'about the reel']],
  ['one two three four five six', 11, ['one two', 'three four', 'five six']],
  ['abc def', 7, ['abc def']],
  ['abc def', 6, ['abc', 'def']],
];

describe('wrapBRollText matches the export', () => {
  it.each(BE_WRAP_CASES)('%j at %i', (text, max, lines) => {
    expect(wrapBRollText(text, max)).toEqual(lines);
  });
});

describe('box, look and layout match the export', () => {
  it('draws a box for every style except outlined and neon', () => {
    for (const s of ['bold_impact', 'minimal_clean', 'brand_gradient', 'story_cards', 'subtitle_bar', 'default']) {
      expect(brollHasBox(s)).toBe(true);
    }
    expect(brollHasBox('outlined_stroke')).toBe(false);
    expect(brollHasBox('neon_glow')).toBe(false);
  });

  it('mirrors BE colours, weights and stroke', () => {
    expect(brollLook('subtitle_bar').boxColor).toBe('rgba(0,0,0,0.75)');
    expect(brollLook('story_cards').boxColor).toBe('rgba(255,255,255,0.92)');
    expect(brollLook('minimal_clean').boxColor).toBe('rgba(0,0,0,0.35)');
    expect(brollLook('story_cards').fontColor).toBe('#1a1a1a');
    expect(brollLook('bold_impact').fontWeight).toBe(800);
    expect(brollLook('story_cards').fontWeight).toBe(500);
    expect(brollLook('bold_impact').borderW).toBe(5);
    expect(brollLook('outlined_stroke').borderW).toBe(5);
    expect(brollLook('neon_glow').borderW).toBe(3);
    expect(brollLook('minimal_clean').borderW).toBe(0);
  });

  it('places the first line like the export (1920 units)', () => {
    const text = 'Stop scrolling and listen to this one thing'; // 3 lines at 16 chars
    const top = brollLayout(text, 'bold_impact', 0.5, 'top');
    expect(top.lines.length).toBe(3);
    expect(top.lineHeight).toBe(118); // round(84 * 1.4)
    expect(top.firstTop).toBe(288);
    expect(top.boxTop).toBe(272);
    expect(brollLayout(text, 'bold_impact', 0.5, 'bottom').firstTop).toBe(1440);
    // round(960 - 3 * 118 / 2 + 118 / 2) = 842
    expect(brollLayout(text, 'bold_impact', 0.5, 'center').firstTop).toBe(842);
    // one line: round(960 - 118 / 2 + 118 / 2) = 960
    expect(brollLayout('hi', 'bold_impact', 0.5, 'center').firstTop).toBe(960);
  });

  it('uses 14 padding for the subtitle bar and none without a box', () => {
    expect(brollLayout('hi', 'subtitle_bar', 0.5, 'top').pad).toBe(14);
    expect(brollLayout('hi', 'subtitle_bar', 0.5, 'top').boxTop).toBe(288 - 14);
    const o = brollLayout('hi', 'outlined_stroke', 0.5, 'top');
    expect(o.hasBox).toBe(false);
    expect(o.boxTop).toBe(288);
  });
});

describe('baseline parity (04-B)', () => {
  it('pins the cap-height, css-baseline and family tables to the shared fixture', () => {
    expect(BROLL_CAP_HEIGHT_EM).toEqual(fixture.capHeightEm);
    expect(BROLL_CSS_BASELINE_EM).toEqual(fixture.cssBaselineEm);
    expect(BROLL_FONT_FAMILY).toEqual(fixture.fontFamily);
  });

  it.each(fixture.baselines)('brollLayout baselines: $style $textScale $position "$text"', (c) => {
    const layout = brollLayout(c.text, c.style, c.textScale, c.position as 'top' | 'center' | 'bottom');
    expect(layout.lines).toEqual(c.lines);
    expect(layout.firstTop).toBe(c.firstTop);
    expect(layout.baselines).toEqual(c.baselines);
  });

  it.each(fixture.baselines)('SegmentPreview line transform equals brollBaselineOffset: $style $textScale', (c) => {
    render(<SegmentPreview segments={[]} style={c.style} textScale={c.textScale} position={c.position as 'top' | 'center' | 'bottom'} singleBlockText={c.text} />);
    const layout = brollLayout(c.text, c.style, c.textScale, c.position as 'top' | 'center' | 'bottom');
    const offset = brollBaselineOffset(c.style, layout);
    const lines = Array.from(screen.getByTestId('broll-block').querySelectorAll('[data-line]')) as HTMLElement[];
    expect(lines).toHaveLength(c.lines.length);
    for (const line of lines) expect(line.style.transform).toBe(`translateY(${offset / 19.2}cqh)`);
  });

  it('puts the CSS baseline of every line on the export baseline', () => {
    // CSS baseline = lineTop + textHeight / 2 + cssEm * fontSize, lifted by the offset.
    for (const c of fixture.baselines) {
      const layout = brollLayout(c.text, c.style, c.textScale, c.position as 'top' | 'center' | 'bottom');
      const family = fixture.fontFamily[c.style as keyof typeof fixture.fontFamily] as keyof typeof fixture.cssBaselineEm;
      const cssEm = fixture.cssBaselineEm[family];
      const offset = brollBaselineOffset(c.style, layout);
      layout.lines.forEach((_, i) => {
        const cssBaseline = layout.firstTop + i * layout.lineHeight + layout.textHeight / 2 + cssEm * layout.fontSize + offset;
        expect(cssBaseline).toBeCloseTo(c.baselines[i], 6);
      });
    }
  });
});

describe('compose payload', () => {
  const base = {
    clipId: 'c1',
    style: 'bold_impact',
    contentKitId: 'k1',
    singleBlockText: 'solo',
    textScale: 0.6,
  };

  it('carries text_scale, durations and total for segments', () => {
    const input = buildBRollComposeInput({
      ...base,
      mode: 'segments',
      segments: [
        { text: 'a', duration: 2.5 },
        { text: '', duration: 9 },
        { text: 'b', duration: 4 },
      ],
    });
    expect(input.textScale).toBe(0.6);
    expect(input.textOverlays).toEqual([
      { text: 'a', position: 'center', duration: 2.5 },
      { text: 'b', position: 'center', duration: 4 },
    ]);
    expect(input.durationS).toBe(6.5);
  });

  it('floors the total at 3 and never sends less than the sum', () => {
    const short = buildBRollComposeInput({ ...base, mode: 'segments', segments: [{ text: 'a', duration: 0.5 }, { text: 'b', duration: 0.5 }] });
    expect(short.durationS).toBe(3);
    const long = buildBRollComposeInput({ ...base, mode: 'segments', segments: [1, 2, 3, 4].map((i) => ({ text: `t${i}`, duration: 30 })) });
    expect(long.durationS).toBe(120);
  });

  it('flags a total over 90 seconds', () => {
    const seg = (d: number) => ({ text: 'x', duration: d });
    expect(exceedsMaxTotal([seg(30), seg(30), seg(30)])).toBe(false);
    expect(exceedsMaxTotal([seg(30), seg(30), seg(30), seg(0.5)])).toBe(true);
    expect(exceedsMaxTotal([seg(30), seg(30), seg(30), { text: ' ', duration: 30 }])).toBe(false);
  });

  it('single block sends no durations', () => {
    const input = buildBRollComposeInput({ ...base, mode: 'single', segments: [] });
    expect(input).not.toHaveProperty('durationS');
    expect(input.textOverlays).toEqual([{ text: 'solo', position: 'center' }]);
  });
});

describe('api compose mapping', () => {
  beforeEach(() => {
    postMock.mockReset();
    postMock.mockResolvedValue({ data: { success: true, data: { project_id: 'p' } } });
  });

  it('sends the new fields as snake_case', async () => {
    const { api } = await import('@/lib/api-client');
    await api.brollReels.compose(buildBRollComposeInput({
      clipId: 'c1', style: 'neon_glow', contentKitId: 'k', mode: 'segments', singleBlockText: '',
      segments: [{ text: 'a', duration: 2 }, { text: 'b', duration: 3 }], textScale: 0.25,
    }));
    const body = postMock.mock.calls[0][1];
    expect(postMock.mock.calls[0][0]).toBe('/reels/compose-broll');
    expect(body.text_scale).toBe(0.25);
    expect(body.duration_s).toBe(5);
    expect(body.text_overlays[1].duration).toBe(3);
  });

  it('wizard style payload carries none of the new fields', async () => {
    const { api } = await import('@/lib/api-client');
    await api.brollReels.compose({
      brollClipIds: ['c'], templateStyle: 'bold_impact', generateText: false,
      textOverlays: [{ text: 'x', position: 'center' }],
    });
    const body = JSON.parse(JSON.stringify(postMock.mock.calls[0][1]));
    expect(body).not.toHaveProperty('text_scale');
    expect(body).not.toHaveProperty('duration_s');
    expect(body.text_overlays).toEqual([{ text: 'x', position: 'center' }]);
  });
});

describe('SegmentPreview', () => {
  it('sizes and wraps text from the table, with explicit lines', () => {
    render(<SegmentPreview segments={[{ text: 'one two three four five six', duration: 3 }]} style="bold_impact" textScale={0.75} />);
    const block = screen.getByTestId('broll-block');
    expect(block.getAttribute('data-font-size')).toBe('126'); // round(84 * 1.5)
    const lines = Array.from(block.querySelectorAll('[data-line]'));
    expect(lines.map((l) => l.textContent)).toEqual(['one two', 'three four', 'five six']); // 11 chars per line
    expect((lines[0] as HTMLElement).style.whiteSpace).toBe('pre');
  });

  it('places the block by frame position, not flex', () => {
    const { rerender } = render(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" position="bottom" />);
    let block = screen.getByTestId('broll-block');
    expect(block.style.position).toBe('absolute');
    expect(block.getAttribute('data-first-top')).toBe('1440');
    expect(block.getAttribute('data-box-top')).toBe(String(1440 - 14));
    expect(parseFloat(block.style.top)).toBeCloseTo(((1440 - 14) / 1920) * 100, 3);
    rerender(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" position="top" />);
    block = screen.getByTestId('broll-block');
    expect(block.getAttribute('data-first-top')).toBe('288');
  });

  it('draws one box behind the block for box styles and none for outlined', () => {
    const { rerender } = render(<SegmentPreview segments={[]} singleBlockText="hello there friend" style="story_cards" />);
    let block = screen.getByTestId('broll-block');
    expect(block.getAttribute('data-box')).toBe('true');
    expect(block.style.backgroundColor).toBe('rgba(255, 255, 255, 0.92)');
    expect(document.querySelectorAll('[data-testid="broll-block"]').length).toBe(1);
    rerender(<SegmentPreview segments={[]} singleBlockText="hello there friend" style="outlined_stroke" />);
    block = screen.getByTestId('broll-block');
    expect(block.getAttribute('data-box')).toBe('false');
    expect(block.style.backgroundColor).toBe('');
  });

  it('adds no wrapper blur or extra box', () => {
    const { container } = render(<SegmentPreview segments={[{ text: 'hi there', duration: 3 }]} style="bold_impact" />);
    expect(container.querySelector('[class*="backdrop-blur"]')).toBeNull();
    expect(container.querySelector('[class*="rounded-md"]')).toBeNull();
  });

  it('cycles segments by their durations', () => {
    vi.useFakeTimers();
    try {
      render(<SegmentPreview segments={[{ text: 'first', duration: 2 }, { text: 'second', duration: 5 }, { text: 'third', duration: 1 }]} style="bold_impact" />);
      const shown = () => screen.getByTestId('broll-block').textContent;
      expect(shown()).toBe('first');
      act(() => { vi.advanceTimersByTime(1900); });
      expect(shown()).toBe('first');
      act(() => { vi.advanceTimersByTime(200); }); // t = 2.1
      expect(shown()).toBe('second');
      act(() => { vi.advanceTimersByTime(4800); }); // t = 6.9
      expect(shown()).toBe('second');
      act(() => { vi.advanceTimersByTime(300); }); // t = 7.2
      expect(shown()).toBe('third');
      act(() => { vi.advanceTimersByTime(1000); }); // t = 8.2 loops back
      expect(shown()).toBe('first');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SegmentEditor durations', () => {
  const segs = [{ text: 'a', duration: 3 }, { text: 'b', duration: 3 }];
  const setup = () => {
    const onSegmentsChange = vi.fn();
    render(
      <SegmentEditor segments={segs} onSegmentsChange={onSegmentsChange} singleBlockText="" onSingleBlockTextChange={() => {}} mode="segments" onModeChange={() => {}} />,
    );
    return onSegmentsChange;
  };

  it('shows the total length', () => {
    setup();
    expect(screen.getByTestId('total-length').textContent).toBe('Total length: 6s');
  });

  it('shows a message and the real total when over 90 seconds', () => {
    const long = [1, 2, 3, 4].map((i) => ({ text: `t${i}`, duration: 30 }));
    render(
      <SegmentEditor segments={long} onSegmentsChange={() => {}} singleBlockText="" onSingleBlockTextChange={() => {}} mode="segments" onModeChange={() => {}} />,
    );
    expect(screen.getByTestId('total-length').textContent).toBe('Total length: 120s');
    expect(screen.getByTestId('total-too-long').textContent).toBe(MAX_TOTAL_MESSAGE);
    expect(MAX_TOTAL_MESSAGE).toBe('Reels can be up to 90 seconds. Shorten a segment.');
  });

  it('has step 0.5 and bounds', () => {
    setup();
    const input = screen.getByLabelText('Seconds for segment 1') as HTMLInputElement;
    expect(input.step).toBe('0.5');
    expect(input.min).toBe('0.5');
    expect(input.max).toBe('30');
  });

  it('clamps on blur', () => {
    const change = setup();
    const input = screen.getByLabelText('Seconds for segment 1');
    fireEvent.change(input, { target: { value: '100' } });
    fireEvent.blur(input);
    expect(change).toHaveBeenLastCalledWith([{ text: 'a', duration: 30 }, segs[1]]);
    fireEvent.change(input, { target: { value: '0.1' } });
    fireEvent.blur(input);
    expect(change).toHaveBeenLastCalledWith([{ text: 'a', duration: 0.5 }, segs[1]]);
  });
});
