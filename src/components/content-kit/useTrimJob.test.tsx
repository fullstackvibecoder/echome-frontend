import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getTrimStatus = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { clips: { getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning } }));

import { useTrimJob, CUTS_TRIM_POLL_MAX_MS, SINGLE_TRIM_POLL_MAX_MS } from './useTrimJob';

const processing = { data: { trimStatus: 'processing' } };
const idle = (notes: string[] | null) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: notes, isTrimmed: true,
    startTime: 1, endTime: 9, media: { url: 'u', thumbnailUrl: null },
  },
});

function setup(pollMaxMs: number, onApplied = vi.fn(), more: { slowPollMs?: number; onFailed?: () => void } = {}) {
  return renderHook(() =>
    useTrimJob({ uploadId: 'u', clipId: 'c', trimStatus: 'idle', isTrimmed: false, pollMaxMs, onApplied, ...more }),
  );
}
const failed = { data: { trimStatus: 'failed', trimError: 'The render failed.', trimNotes: null, isTrimmed: false } };

describe('useTrimJob', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getTrimStatus.mockReset();
    toastWarning.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('a per-cut trim keeps polling past the single-cut cap and stops at 6 minutes', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS - SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
  });

  it('the single-cut cap stays 3 minutes', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
  });

  it('cut_fixes_dropped shows a plain toast, and the applied callback still runs', async () => {
    getTrimStatus.mockResolvedValue(idle(['cut_fixes_dropped:2']));
    const onApplied = vi.fn();
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS, onApplied);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toastWarning).toHaveBeenCalledWith('2 typo fixes were on the removed cut and were deleted.');
    expect(onApplied).toHaveBeenCalledTimes(1);
  });

  it('one dropped cut fix reads in the singular', async () => {
    getTrimStatus.mockResolvedValue(idle(['cut_fixes_dropped:1']));
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toastWarning).toHaveBeenCalledWith('1 typo fix was on the removed cut and was deleted.');
  });

  // Fix wave 5 nit: after the poll gives up, the first job may still be running. A later start that
  // fails (network, or a refusal) says so, and keeps "Still processing" and its Check again.
  it('a start that fails after the poll gave up keeps "Still processing"', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
    act(() => {
      result.current.begin();
      result.current.handleStartError(new Error('Network Error'), 'Failed to start trim');
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.error).toBe('Network Error');
    expect(result.current.timedOut).toBe(true);
  });

  it('a start that fails with no poll timed out shows no "Still processing"', async () => {
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => {
      result.current.begin();
      result.current.handleStartError(new Error('Network Error'), 'Failed to start trim');
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.timedOut).toBe(false);
  });

  // Fix wave 7, G6: past the cap the cut panel keeps a slow check, so a job that ends later still lands
  // (and the typo list it locked opens) without Check again. The server reports a claim older than
  // 15 minutes as failed, so the slow check always ends.
  it('with a slow check, keeps reading after the cap, slowly, and lands the job when it ends', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const onApplied = vi.fn();
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS, onApplied, { slowPollMs: 15000 });
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
    const before = getTrimStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    const reads = getTrimStatus.mock.calls.length - before;
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(reads).toBeLessThanOrEqual(5);
    getTrimStatus.mockResolvedValue(idle(null));
    await act(async () => { await vi.advanceTimersByTimeAsync(16000); });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
    expect(result.current.timedOut).toBe(false);
    const after = getTrimStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(getTrimStatus.mock.calls.length).toBe(after);
  });

  it('with a slow check, a job that fails after the cap calls onFailed once', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const onFailed = vi.fn();
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS, vi.fn(), { slowPollMs: 15000, onFailed });
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 5000); });
    getTrimStatus.mockResolvedValue(failed);
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('failed');
    expect(result.current.timedOut).toBe(false);
  });

  it('with a slow check, failed reads after the cap back off no faster than the slow check', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(CUTS_TRIM_POLL_MAX_MS, vi.fn(), { slowPollMs: 15000 });
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 5000); });
    getTrimStatus.mockRejectedValue(new Error('Network Error'));
    const before = getTrimStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(getTrimStatus.mock.calls.length - before).toBeLessThanOrEqual(5);
    expect(result.current.timedOut).toBe(true);
  });

  it('without a slow check, nothing is read after the cap', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
    const before = getTrimStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(getTrimStatus.mock.calls.length).toBe(before);
  });
});
