import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { BreakdownAnimation } from './BreakdownAnimation';
import { BREAKDOWN, kitChips } from '@/lib/just-echo/breakdown-sample';

let frames: Array<(ts: number) => void> = [];
let reducedMotion = false;
let ioCallback: ((e: Array<{ isIntersecting: boolean }>) => void) | null = null;

function runFrames(fromTs: number, toTs: number, step = 50) {
  for (let ts = fromTs; ts <= toTs; ts += step) {
    const pending = frames;
    frames = [];
    act(() => pending.forEach((f) => f(ts)));
  }
}

beforeEach(() => {
  frames = [];
  reducedMotion = false;
  ioCallback = null;
  vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  vi.stubGlobal(
    'matchMedia',
    (q: string) => ({ matches: reducedMotion && q.includes('reduce'), addEventListener: () => {}, removeEventListener: () => {} }),
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
        ioCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('BreakdownAnimation', () => {
  it('renders the source, three scored moments and three captioned cards from the data', () => {
    const { container } = render(<BreakdownAnimation />);
    const source = container.querySelector('[data-breakdown-source]')!;
    expect(source.textContent).toBe(`Your ${BREAKDOWN.source.minutes} minute video`);
    expect(container.querySelectorAll('[data-segment]')).toHaveLength(3);
    BREAKDOWN.moments.forEach((m, i) => {
      expect(container.querySelector(`[data-segment-score="${i}"]`)!.textContent).toBe(String(m.score));
    });
    expect(container.querySelectorAll('[data-moment-card]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-clip-captions]')).toHaveLength(3);
    expect(container.querySelectorAll('img').length).toBe(BREAKDOWN.source.frames.length + 3);
  });

  it('has no video element', () => {
    const { container } = render(<BreakdownAnimation />);
    expect(container.querySelectorAll('video')).toHaveLength(0);
  });

  it('under reduced motion shows the finished state and does not run', () => {
    reducedMotion = true;
    const { container } = render(<BreakdownAnimation />);
    const root = container.querySelector('[data-breakdown]') as HTMLElement;
    expect(root.dataset.reduced).toBe('true');
    expect(root.dataset.playing).toBe('false');
    expect(root.style.opacity).toBe('1');
    container.querySelectorAll('[data-segment]').forEach((s) => expect((s as HTMLElement).dataset.lit).toBe('true'));
    container.querySelectorAll('[data-moment-card]').forEach((c) => expect((c as HTMLElement).style.opacity).toBe('1'));
    container.querySelectorAll('[data-clip-captions]').forEach((c) => expect(c.textContent!.length).toBeGreaterThan(0));
    const chips = Array.from(container.querySelectorAll('[data-breakdown-chips] li')).map((l) => l.textContent);
    expect(chips).toEqual(kitChips(BREAKDOWN.kit));
    expect(container.querySelector('[data-playhead]')).toBeNull();
    expect(frames).toHaveLength(0);
  });

  it('plays: segments light one after another and the cards come out', () => {
    const { container } = render(<BreakdownAnimation />);
    const lit = () => Array.from(container.querySelectorAll('[data-segment]')).map((s) => (s as HTMLElement).dataset.lit);
    runFrames(0, 100);
    expect(lit()).toEqual(['false', 'false', 'false']);
    runFrames(150, 4000);
    expect(lit()).toEqual(['true', 'true', 'true']);
    runFrames(4050, 9500);
    const card = container.querySelector('[data-moment-card="2"]') as HTMLElement;
    expect(Number(card.style.opacity)).toBe(1);
    expect(container.querySelector('[data-clip-captions]')!.textContent!.length).toBeGreaterThan(0);
  });

  it('pauses when offscreen and resumes when back on screen', () => {
    const { container } = render(<BreakdownAnimation />);
    const root = container.querySelector('[data-breakdown]') as HTMLElement;
    runFrames(0, 500);
    expect(root.dataset.playing).toBe('true');
    act(() => ioCallback!([{ isIntersecting: false }]));
    expect(root.dataset.playing).toBe('false');
    expect(frames).toHaveLength(0);
    act(() => ioCallback!([{ isIntersecting: true }]));
    expect(root.dataset.playing).toBe('true');
    expect(frames.length).toBeGreaterThan(0);
  });

  it('pauses while the tab is hidden', () => {
    const { container } = render(<BreakdownAnimation />);
    const root = container.querySelector('[data-breakdown]') as HTMLElement;
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(root.dataset.playing).toBe('false');
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(root.dataset.playing).toBe('true');
  });

  it('has no em dash or hashtag in its text', () => {
    reducedMotion = true;
    const { container } = render(<BreakdownAnimation />);
    expect(container.textContent).not.toContain('—');
    expect(container.textContent).not.toContain('#');
  });
});
