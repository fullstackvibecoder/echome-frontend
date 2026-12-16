import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getTrimStatus = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { clips: { getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning } }));

import { useTrimJob, CUTS_TRIM_POLL_MAX_MS, SINGLE_TRIM_POLL_MAX_MS, type TrimMark } from './useTrimJob';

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
/** A start the server answered and refused (an HTTP answer): failed for sure. */
const refused = { response: { status: 400, data: { error: { code: 'TOO_SHORT', message: 'The clip would be under 3 seconds.' } } } };
/** The clip as `idle()` reads it: a lost start whose landing reads this never ran. */
const asIdleReads: TrimMark = { startTime: 1, endTime: 9, isTrimmed: true, mediaUrl: 'u' };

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

  // Fix wave 5 nit: after the poll gives up, the first job may still be running. A later start the
  // server refuses says so, and keeps "Still processing" and its Check again.
  it('a start that fails after the poll gave up keeps "Still processing"', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(SINGLE_TRIM_POLL_MAX_MS + 5000); });
    expect(result.current.timedOut).toBe(true);
    act(() => {
      result.current.begin(asIdleReads);
      result.current.handleStartError(refused, 'Failed to start trim');
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.error).toBe('The clip would be under 3 seconds.');
    expect(result.current.timedOut).toBe(true);
  });

  it('a start that fails with no poll timed out shows no "Still processing"', async () => {
    const { result } = setup(SINGLE_TRIM_POLL_MAX_MS);
    act(() => {
      result.current.begin(asIdleReads);
      result.current.handleStartError(refused, 'Failed to start trim');
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.timedOut).toBe(false);
  });

  // Fix wave 8, follow-up 1: a start or Reset with no HTTP answer may have reached the server, so it is
  // followed. Its landing says applied only if the read shows the cut moved since the request went out.
  describe('a start whose answer was lost', () => {
    const lose = (result: { current: ReturnType<typeof useTrimJob> }, before: TrimMark) =>
      act(() => {
        result.current.begin(before);
        result.current.handleStartError(new Error('Network Error'), 'Failed to start trim');
      });

    it('is followed, not failed: still processing, nothing said, no outcome yet', async () => {
      getTrimStatus.mockResolvedValue(processing);
      const onApplied = vi.fn();
      const onFailed = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, onApplied, { onFailed });
      lose(result, asIdleReads);
      expect(result.current.status).toBe('processing');
      expect(result.current.error).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(getTrimStatus).toHaveBeenCalled();
      expect(result.current.status).toBe('processing');
      expect(onFailed).not.toHaveBeenCalled();
      expect(onApplied).not.toHaveBeenCalled();
    });

    it('lands applied, once, when the read shows the cut moved (a new video)', async () => {
      getTrimStatus.mockResolvedValueOnce(processing).mockResolvedValue(idle(null));
      const onApplied = vi.fn();
      const onFailed = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, onApplied, { onFailed });
      lose(result, { ...asIdleReads, mediaUrl: 'before.mp4' });
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(onApplied).toHaveBeenCalledTimes(1);
      expect(onFailed).not.toHaveBeenCalled();
      expect(result.current.status).toBe('idle');
    });

    it('lands applied for the single trim, whose mark is only the bounds and the trim flag', async () => {
      getTrimStatus.mockResolvedValue(idle(null));
      const onApplied = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, onApplied);
      lose(result, { startTime: 0, endTime: 20, isTrimmed: false });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(onApplied).toHaveBeenCalledTimes(1);
    });

    it('lands failed, once, with the request\'s error, when the read shows nothing moved', async () => {
      getTrimStatus.mockResolvedValue(idle(['typo_fixes_dropped:2']));
      const onApplied = vi.fn();
      const onFailed = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, onApplied, { onFailed });
      lose(result, asIdleReads);
      expect(onFailed).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(onApplied).not.toHaveBeenCalled();
      expect(result.current.status).toBe('failed');
      expect(result.current.error).toBe('Network Error');
      // The notes belong to an earlier job: no toast for them.
      expect(toastWarning).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
      expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('a failed read lands failed with the job\'s error', async () => {
      getTrimStatus.mockResolvedValue(failed);
      const onFailed = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, vi.fn(), { onFailed });
      lose(result, asIdleReads);
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(onFailed).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBe('The render failed.');
    });

    it('a refusal (an HTTP answer) still fails at once, with no read', async () => {
      const onFailed = vi.fn();
      const { result } = setup(SINGLE_TRIM_POLL_MAX_MS, vi.fn(), { onFailed });
      act(() => {
        result.current.begin(asIdleReads);
        result.current.handleStartError(refused, 'Failed to start trim');
      });
      expect(onFailed).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(getTrimStatus).not.toHaveBeenCalled();
    });
  });

  // Fix wave 8, follow-up 3: a different clip in the same instance stops the old clip's poll.
  it('a clip change stops the old clip\'s poll: no more reads of it, and its landing reaches nothing', async () => {
    getTrimStatus.mockResolvedValue(processing);
    const onApplied = vi.fn();
    const onFailed = vi.fn();
    const { result, rerender } = renderHook(
      ({ clipId }) =>
        useTrimJob({ uploadId: 'u', clipId, trimStatus: 'idle', isTrimmed: false, pollMaxMs: CUTS_TRIM_POLL_MAX_MS, onApplied, onFailed }),
      { initialProps: { clipId: 'clip-1' } },
    );
    act(() => result.current.startPolling());
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(getTrimStatus.mock.calls.some((c) => c[1] === 'clip-1')).toBe(true);
    rerender({ clipId: 'clip-2' });
    const before = getTrimStatus.mock.calls.length;
    getTrimStatus.mockResolvedValue(idle(['cut_fixes_dropped:1']));
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(getTrimStatus.mock.calls.length).toBe(before);
    expect(onApplied).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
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
