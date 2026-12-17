import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { ScheduledSyncNote } from '../ScheduledSyncNote';

const edited = (detail?: Record<string, unknown>) => window.dispatchEvent(new CustomEvent('echome:output-edited', { detail }));
const iso = (minsFromNow: number) => new Date(Date.now() + minsFromNow * 60_000).toISOString();
const sync = (follows: boolean) => ({ follows_edits: follows, state: null, note: null, updated_at: null, kept_note: null });
const cal = (follows: boolean, mins: number) => ({
  success: true,
  data: { sync_cutoff_minutes: 10, events: [{ fanout_id: 'f1', output_kind: 'carousel', is_reminder: false, platforms: [
    { post_id: 'p1', platform: 'instagram', status: 'scheduled', scheduled_at: iso(mins), sync: sync(follows) },
  ] }] },
});
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
async function tick(ms = 0) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

describe('MF-1 pre-post window', () => {
  beforeEach(() => { vi.useFakeTimers(); getCalendar.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a linked row 15 minutes out that does not follow edits gets no 30 s poll', async () => {
    getCalendar.mockResolvedValue(cal(false, 15));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await tick();
    await tick(31_000);
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  it('the same row that follows edits does poll', async () => {
    getCalendar.mockResolvedValue(cal(true, 15));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await tick();
    await tick(31_000);
    expect(getCalendar).toHaveBeenCalledTimes(2);
  });
});

describe('MF-1 an edit heard before the first load returns', () => {
  beforeEach(() => { vi.useFakeTimers(); getCalendar.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts no watch when the load holds no row that follows edits', async () => {
    const first = deferred<unknown>();
    getCalendar.mockReturnValueOnce(first.promise).mockResolvedValue(cal(false, 120));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await tick();
    edited({ sourceOutputId: 'carousel:k1', kitId: 'k1' });
    await tick();
    first.resolve(cal(false, 120));
    await tick();
    await tick(40_000);
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  it('starts the watch when the load holds a row that follows edits', async () => {
    const first = deferred<unknown>();
    getCalendar.mockReturnValueOnce(first.promise).mockResolvedValue(cal(true, 120));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await tick();
    edited({ sourceOutputId: 'carousel:k1', kitId: 'k1' });
    await tick();
    first.resolve(cal(true, 120));
    await tick();
    await tick(40_000);
    expect(getCalendar.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});
