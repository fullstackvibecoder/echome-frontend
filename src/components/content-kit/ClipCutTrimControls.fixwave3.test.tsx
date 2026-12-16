import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

import { ClipCutTrimControls, resetCutsSessionForTests } from './ClipCutTrimControls';

const cut = (n: number, start: number, end: number) => ({
  n, start, end, removed: false, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20,
});
const status = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1,
    cuts: [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)], ...extra,
  },
});
const baseProps = () => ({
  uploadId: 'upload-1', clipId: 'clip-1', refreshKey: 0, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed',
  videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(), onOpenChange: vi.fn(), onTrimStart: vi.fn(), onTrimFailed: vi.fn(),
});

beforeEach(() => {
  resetCutsSessionForTests();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset().mockImplementation(async () => status());
});
afterEach(() => vi.useRealTimers());

describe('F1: the load-failed retry only shows to users who have the editor', () => {
  it('a failed first read with no earlier rangeTrim:true renders nothing, retries once quietly, and stays hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockRejectedValue(new Error('network'));
    const { container } = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(container.innerHTML).toBe('');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(getTrimStatus).toHaveBeenCalledTimes(2);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByText(/could not load the cuts/i)).not.toBeInTheDocument();
  });

  it('the quiet retry brings the cuts in when it works', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });

  it('after a read in this session said rangeTrim:true, a failed first read shows the retry', async () => {
    const first = render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    first.unmount();
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    render(<ClipCutTrimControls {...baseProps()} clipId="clip-2" />);
    const retry = await screen.findByRole('button', { name: /try again/i });
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });
});

describe('N8: the closed cuts row says when a re-cut is running', () => {
  it('shows "Re-cutting your clip" while busy, and "Still processing" after the poll cap', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
    expect(screen.getByText(/re-cutting your clip/i)).toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(7 * 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
  });

  it('shows neither when idle', async () => {
    render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    expect(screen.queryByText(/re-cutting your clip/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
  });
});
