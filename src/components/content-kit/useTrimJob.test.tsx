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

function setup(pollMaxMs: number, onApplied = vi.fn()) {
  return renderHook(() =>
    useTrimJob({ uploadId: 'u', clipId: 'c', trimStatus: 'idle', isTrimmed: false, pollMaxMs, onApplied }),
  );
}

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
});
