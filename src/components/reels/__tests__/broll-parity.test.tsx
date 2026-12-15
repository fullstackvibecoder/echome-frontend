import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import {
  BROLL_FONT_SIZE,
  BROLL_MAX_CHARS_PER_LINE,
  DEFAULT_TEXT_SCALE,
  brollFontSizePx,
  brollMaxChars,
  wrapBRollText,
  buildBRollComposeInput,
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

  it('computes chars per line from scale', () => {
    expect(brollMaxChars('bold_impact', 0.5)).toBe(16);
    expect(brollMaxChars('bold_impact', 0.25)).toBe(32);
    expect(brollMaxChars('bold_impact', 0.75)).toBe(11);
    expect(brollMaxChars('minimal_clean', 0.75)).toBe(17);
  });

  it('wraps greedily and keeps long words whole', () => {
    expect(wrapBRollText('one two three four', 8)).toBe('one two\nthree\nfour');
    expect(wrapBRollText('extraordinarily big', 5)).toBe('extraordinarily\nbig');
    expect(wrapBRollText('  ', 5)).toBe('');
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

  it('keeps the total inside 3 to 90', () => {
    const short = buildBRollComposeInput({ ...base, mode: 'segments', segments: [{ text: 'a', duration: 0.5 }, { text: 'b', duration: 0.5 }] });
    expect(short.durationS).toBe(3);
    const long = buildBRollComposeInput({ ...base, mode: 'segments', segments: [1, 2, 3, 4].map((i) => ({ text: `t${i}`, duration: 30 })) });
    expect(long.durationS).toBe(90);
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
  it('sizes and wraps text from the table', () => {
    render(<SegmentPreview segments={[{ text: 'one two three four five six', duration: 3 }]} style="bold_impact" textScale={0.75} />);
    const p = screen.getByText(/one two/);
    expect(p.getAttribute('data-font-size')).toBe('6.5625cqh'); // 84 * 1.5 / 1920 * 100 (jsdom drops cqh)
    expect(p.style.whiteSpace).toBe('pre-line');
    expect(p.textContent).toBe('one two\nthree four\nfive six'); // 11 chars per line
  });

  it('draws the subtitle bar at the requested position', () => {
    const { rerender } = render(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" position="bottom" />);
    expect(screen.getByTestId('overlay-area').className).toContain('items-end');
    expect(screen.getByText('hello there').parentElement?.className).toContain('bg-black');
    rerender(<SegmentPreview segments={[{ text: 'hello there', duration: 3 }]} style="subtitle_bar" position="top" />);
    expect(screen.getByTestId('overlay-area').className).toContain('items-start');
  });

  it('draws one box for a single block in a box style', () => {
    const { container } = render(<SegmentPreview segments={[]} singleBlockText="hello" style="story_cards" />);
    expect(container.querySelectorAll('.bg-white\\/95').length).toBe(1);
    expect(container.querySelectorAll('.bg-black\\/40').length).toBe(0);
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
