import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { ReelProgressSteps } from './ReelProgressSteps';
import { FILMING_ESTIMATE } from './reel-stages';

const NOW = new Date('2026-12-03T12:00:00.000Z').getTime();
const ago = (sec: number) => new Date(NOW - sec * 1000).toISOString();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('ReelProgressSteps', () => {
  it('animates the active step, checks done steps and leaves future steps plain', () => {
    render(<ReelProgressSteps view={{ stage: 'shots' }} />);
    const filming = screen.getByText('Filming').closest('li')!;
    expect(filming.getAttribute('aria-current')).toBe('step');
    const spinner = filming.querySelector('[data-testid="reel-step-spinner"]')!;
    expect(spinner.className).toContain('motion-safe:animate-spin');
    // Reduced motion gets a still dot instead.
    expect(filming.querySelector('[data-testid="reel-step-dot"]')!.className).toContain('motion-safe:hidden');
    expect(spinner.className).toContain('hidden');
    for (const done of ['Researching', 'Writing']) {
      expect(screen.getByText(done).closest('li')!.querySelector('[data-testid="reel-step-check"]')).toBeTruthy();
    }
    for (const future of ['Checking every frame', 'Assembling']) {
      const li = screen.getByText(future).closest('li')!;
      expect(li.querySelector('[data-testid="reel-step-check"]')).toBeNull();
      expect(li.querySelector('[data-testid="reel-step-spinner"]')).toBeNull();
    }
  });

  it('ticks the elapsed timer every second from startedAt', () => {
    render(<ReelProgressSteps view={{ stage: 'research', startedAt: ago(151) }} />);
    expect(screen.getByText('2:31 so far')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText('2:32 so far')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(30000); });
    expect(screen.getByText('3:02 so far')).toBeTruthy();
  });

  it('clamps a start time in the future to 0:00', () => {
    render(<ReelProgressSteps view={{ stage: 'research', startedAt: ago(-45) }} />);
    expect(screen.getByText('0:00 so far')).toBeTruthy();
  });

  it('shows the expectation line for the active step only', () => {
    render(<ReelProgressSteps view={{ stage: 'script' }} />);
    expect(screen.getByText('Under a minute')).toBeTruthy();
    expect(screen.queryByText('About a minute')).toBeNull();
    expect(screen.queryByText(FILMING_ESTIMATE)).toBeNull();
  });

  it('shows shot x of y and a progress bar while filming several shots', () => {
    render(<ReelProgressSteps view={{ stage: 'shots', shotsDone: 1, shotsTotal: 5 }} />);
    expect(screen.getByText('Shot 2 of 5')).toBeTruthy();
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('1');
    expect(bar.getAttribute('aria-valuemax')).toBe('5');
    expect(screen.getByText(FILMING_ESTIMATE)).toBeTruthy();
  });

  it('shows no bar for a single shot, just the estimate', () => {
    render(<ReelProgressSteps view={{ stage: 'shots', shotsDone: 0, shotsTotal: 1 }} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/^Shot \d/)).toBeNull();
    expect(screen.getByText(FILMING_ESTIMATE)).toBeTruthy();
  });

  it('says it is taking longer than usual after 15 minutes of filming', () => {
    render(<ReelProgressSteps view={{ stage: 'shots', startedAt: ago(1000), stageStartedAt: ago(15 * 60 - 2) }} />);
    expect(screen.getByText(FILMING_ESTIMATE)).toBeTruthy();
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByText('Taking longer than usual. Still working.')).toBeTruthy();
    expect(screen.queryByText(FILMING_ESTIMATE)).toBeNull();
  });

  it('says when a shot is being retaken', () => {
    const { rerender } = render(<ReelProgressSteps view={{ stage: 'shots', retaking: true }} />);
    expect(screen.getByText("Retaking a shot that didn't match your photos")).toBeTruthy();
    rerender(<ReelProgressSteps view={{ stage: 'shots', retaking: false }} />);
    expect(screen.queryByText(/Retaking/)).toBeNull();
  });

  it('works with no timing fields (older backend): no timer, estimate still shows', () => {
    render(<ReelProgressSteps view={{ stage: 'shots' }} />);
    expect(screen.queryByTestId('reel-elapsed')).toBeNull();
    expect(screen.getByText(FILMING_ESTIMATE)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});
