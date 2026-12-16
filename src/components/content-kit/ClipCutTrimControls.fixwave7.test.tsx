// Fix wave 7, invariant A at the cut panel: for each job the modal was told started (onTrimStart), it
// hears at most one outcome (onTrimApplied or onTrimFailed), once, when the job ends. The poll's landing
// is the only place that tells; a re-read that sees the job over polls once more instead of telling.
import { render, act, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn() } }));

import { ClipCutTrimControls, resetCutsSessionForTests } from './ClipCutTrimControls';
import { CUTS_TRIM_POLL_MAX_MS } from './useTrimJob';

const cut = (n: number, start: number, end: number, removed = false) => ({
  n, start, end, removed, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20,
});
const status = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1,
    cuts: [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)], ...extra,
  },
});
/** The clip after a trim that removed cut 2. */
const trimmed = (extra: Record<string, unknown> = {}) =>
  status({ isTrimmed: true, media: { url: 'trim', thumbnailUrl: null }, cuts: [cut(1, 10, 20), cut(2, 30, 40, true), cut(3, 50, 60)], ...extra });
const baseProps = () => ({
  uploadId: 'upload-1', clipId: 'clip-1', refreshKey: 0, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed',
  videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(), onOpenChange: vi.fn(), onTrimStart: vi.fn(), onTrimFailed: vi.fn(),
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const serve = (r: ReturnType<typeof status>) => getTrimStatus.mockImplementation(async () => r);
const outcomes = (p: ReturnType<typeof baseProps>) => p.onTrimApplied.mock.calls.length + p.onTrimFailed.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  resetCutsSessionForTests();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset();
  serve(status());
  toastWarning.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('a re-read that sees the told job over while the poll still runs', () => {
  it('tells nothing itself: the poll lands the job once, with its trim notes', async () => {
    const p = baseProps();
    serve(status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    await advance(1000);
    serve(trimmed({ trimNotes: ['typo_fixes_dropped:1'] }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(outcomes(p)).toBe(0);
    expect(screen.getByText('Re-cutting your clip')).toBeTruthy();
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledWith('A typo fix was on words you trimmed, so it was removed.');
    expect(toastWarning).toHaveBeenCalledTimes(1);
    await advance(10000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(p.onTrimFailed).not.toHaveBeenCalled();
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
  });

  it('a job that failed is told failed once, by the poll', async () => {
    const p = baseProps();
    serve(status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    serve(status({ trimStatus: 'failed', trimError: 'The render failed.' }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(outcomes(p)).toBe(0);
    await advance(10000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(p.onTrimApplied).not.toHaveBeenCalled();
  });
});

describe("a read while this tab's start request is out", () => {
  it('does not end the job: the panel stays busy and the job is told once, after it really ends', async () => {
    const p = baseProps();
    let answer: (() => void) | null = null;
    trim.mockImplementation(() => new Promise((res) => { answer = () => res({ success: true }); }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(10);
    fireEvent.click(screen.getByLabelText('Remove cut 2'));
    fireEvent.click(screen.getByText('Apply cuts'));
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    // A re-read (another save met a 409) is answered before the server claims this job: it reads idle.
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(4000);
    expect(outcomes(p)).toBe(0);
    expect(screen.getByText('Re-cutting your clip')).toBeTruthy();
    // The server claims the job and answers; the job runs, then ends.
    serve(status({ trimStatus: 'processing' }));
    await act(async () => { answer!(); });
    await advance(4000);
    expect(outcomes(p)).toBe(0);
    serve(trimmed());
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(p.onTrimFailed).not.toHaveBeenCalled();
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
  });

  it('a start the server refuses is still told failed once', async () => {
    const p = baseProps();
    let refuse: (() => void) | null = null;
    trim.mockImplementation(() => new Promise((_res, rej) => {
      refuse = () => rej({ response: { status: 400, data: { error: { code: 'TOO_SHORT', message: 'x' } } } });
    }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(10);
    fireEvent.click(screen.getByLabelText('Remove cut 2'));
    fireEvent.click(screen.getByText('Apply cuts'));
    await advance(10);
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(2000);
    expect(outcomes(p)).toBe(0);
    await act(async () => { refuse!(); });
    await advance(10000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(p.onTrimApplied).not.toHaveBeenCalled();
  });
});

describe('after the poll gave up', () => {
  it('a job that then fails is told failed once, with no Check again', async () => {
    const p = baseProps();
    serve(status({ trimStatus: 'processing' }));
    render(<ClipCutTrimControls {...p} />);
    await advance(10);
    await advance(CUTS_TRIM_POLL_MAX_MS + 5000);
    expect(screen.getByText('Still processing, check back shortly.')).toBeTruthy();
    serve(status({ trimStatus: 'failed', trimError: 'The render failed.' }));
    await advance(20000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Still processing, check back shortly.')).toBeNull();
  });

  it('a job that then lands is told applied once, with no Check again', async () => {
    const p = baseProps();
    serve(status({ trimStatus: 'processing' }));
    render(<ClipCutTrimControls {...p} />);
    await advance(10);
    await advance(CUTS_TRIM_POLL_MAX_MS + 5000);
    serve(trimmed());
    await advance(20000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    await advance(60000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
  });

  it('keeps checking slowly, not every 1.5 s, while the job runs', async () => {
    serve(status({ trimStatus: 'processing' }));
    render(<ClipCutTrimControls {...baseProps()} />);
    await advance(10);
    await advance(CUTS_TRIM_POLL_MAX_MS + 5000);
    const before = getTrimStatus.mock.calls.length;
    await advance(60000);
    const reads = getTrimStatus.mock.calls.length - before;
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(reads).toBeLessThanOrEqual(5);
  });
});

describe('only the job the modal was told about is told', () => {
  it("after the panel moved to another clip, the old clip's job landing tells nothing", async () => {
    const p = baseProps();
    getTrimStatus.mockImplementation(async (_u: string, clipId: string) =>
      status({ trimStatus: clipId === 'clip-1' ? 'processing' : 'idle' }),
    );
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    view.rerender(<ClipCutTrimControls {...p} clipId="clip-2" />);
    await advance(10);
    // The first clip's job ends; its poll may still read it.
    getTrimStatus.mockImplementation(async (_u: string, clipId: string) =>
      clipId === 'clip-1' ? trimmed() : status(),
    );
    await advance(10000);
    expect(outcomes(p)).toBe(0);
  });
});
