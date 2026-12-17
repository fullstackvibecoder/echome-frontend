import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar } } }));
vi.mock('sonner', () => ({ toast }));

import { ScheduledSyncNote } from '../ScheduledSyncNote';

const KEPT = "This post keeps the images or video it was scheduled with, so kit changes to them won't reach it. Caption edits still do.";
const RESEND_REJECTED =
  'We took down the earlier version to post your change, but the platform did not accept the new one. Retry it from the calendar.';
const UPDATING_LINE = 'Updating your scheduled post to this version.';

const edited = (detail?: Record<string, unknown>) => window.dispatchEvent(new CustomEvent('echome:output-edited', { detail }));
const iso = (minsFromNow: number) => new Date(Date.now() + minsFromNow * 60_000).toISOString();
function calendar(platforms: Array<Record<string, unknown>>) {
  return { success: true, data: { events: [{ fanout_id: 'f1', output_kind: 'carousel', is_reminder: false, platforms }], sync_cutoff_minutes: 10 } };
}
const sync = (over: Record<string, unknown>) => ({ follows_edits: true, state: null, note: null, updated_at: null, kept_note: null, ...over });
const row = (over: Record<string, unknown>) => ({
  post_id: 'p1', platform: 'instagram', status: 'scheduled', scheduled_at: iso(120), sync: sync({}), ...over,
});
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
async function tick(ms = 0) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

describe('ScheduledSyncNote edit watch baseline (R6)', () => {
  beforeEach(() => { vi.useFakeTimers(); getCalendar.mockReset(); toast.mockClear(); toast.success.mockClear(); toast.error.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  const T0 = '2030-01-01T10:00:00.000Z';
  const T1 = '2030-01-01T10:20:00.000Z';

  it('an edit heard before the first load returns does not count the earlier outcome as new', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    getCalendar
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(calendar([row({ sync: sync({ state: 'updating' }) })]))
      .mockResolvedValue(calendar([row({ sync: sync({ state: 'updated', updated_at: T1 }) })]));
    render(<ScheduledSyncNote sourceOutputId="reel:k1" kitId="k1" />);
    await tick();
    edited({ sourceOutputId: 'reel:k1', kitId: 'k1' });
    await tick();
    first.resolve(calendar([row({ sync: sync({ state: 'updated', updated_at: T0 }) })]));
    await tick();
    // The load holds a row that follows edits, so the pending edit starts the watch and reads once, 2 s later.
    await tick(2_000);
    second.resolve(calendar([row({ sync: sync({ state: 'updated', updated_at: T0 }) })]));
    await tick();
    // The earlier "updated" is not this edit's outcome: the watch keeps polling.
    expect(getCalendar).toHaveBeenCalledTimes(2);
    await tick(30_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(screen.getByText(UPDATING_LINE)).toBeTruthy();
    await tick(30_000);
    expect(getCalendar).toHaveBeenCalledTimes(4);
    expect(toast.success).toHaveBeenCalledWith('Scheduled post updated');
    expect(screen.queryByText(UPDATING_LINE)).toBeNull();
  });

  it('a second edit with the baseline loaded keeps polling until the row moves', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({ sync: sync({ state: 'updated', updated_at: T0 }) })]))
      .mockResolvedValueOnce(calendar([row({ sync: sync({ state: 'updated', updated_at: T0 }) })]))
      .mockResolvedValue(calendar([row({ sync: sync({ state: 'updated', updated_at: T1 }) })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await tick();
    expect(getCalendar).toHaveBeenCalledTimes(1);
    edited({ sourceOutputId: 'carousel:k1', kitId: 'k1' });
    await tick(2_000);
    expect(getCalendar).toHaveBeenCalledTimes(2);
    // Same outcome as before the edit: not done, so a third poll comes.
    await tick(30_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(toast.success).toHaveBeenCalledWith('Scheduled post updated');
    // The new outcome ends the watch.
    await tick(120_000);
    expect(getCalendar).toHaveBeenCalledTimes(3);
  });
});

describe('ScheduledSyncNote lines follow the state rule and show the kept note (FU-F)', () => {
  beforeEach(() => { vi.useFakeTimers(); getCalendar.mockReset(); toast.mockClear(); toast.success.mockClear(); toast.error.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  async function show(rows: Array<Record<string, unknown>>) {
    getCalendar.mockResolvedValue(calendar(rows));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await tick();
  }

  it('shows the kept note beside Updating', async () => {
    await show([row({ sync: sync({ state: 'updating', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) })]);
    expect(screen.getByText(UPDATING_LINE)).toBeTruthy();
    expect(screen.getByText(KEPT)).toBeTruthy();
  });

  it('shows the kept note beside Updated, with no state of its own, and once when note carries the code too', async () => {
    await show([row({ sync: sync({ state: 'updated', updated_at: new Date().toISOString(), note: 'MEDIA_KEPT_SCHEDULE_EDITS', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) })]);
    expect(screen.getAllByText(KEPT)).toHaveLength(1);
    expect(screen.getByText(/^Scheduled post updated /)).toBeTruthy();
  });

  it('shows the kept note with no state at all', async () => {
    await show([row({ sync: sync({ kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) })]);
    expect(screen.getByText(KEPT)).toBeTruthy();
  });

  it('shows the kept note beside Not updated and beside Already sending', async () => {
    await show([
      row({ post_id: 'a', sync: sync({ state: 'not_updated', note: 'update_failed', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) }),
      row({ post_id: 'b', platform: 'linkedin', scheduled_at: iso(5), sync: sync({ state: 'too_late', note: 'too_late', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) }),
    ]);
    expect(screen.getByText(KEPT)).toBeTruthy();
    expect(screen.getByText(/^Already sending/)).toBeTruthy();
    expect(screen.getByText("We couldn't update this scheduled post. The earlier version stays scheduled.")).toBeTruthy();
  });

  it('says nothing about kept edits once the post stops following edits', async () => {
    await show([row({ sync: sync({ follows_edits: false, kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) })]);
    expect(screen.queryByText(KEPT)).toBeNull();
  });

  it('a held row (failed, note null) adds no sync line and no toast', async () => {
    getCalendar.mockResolvedValue(calendar([row({ status: 'failed', held_until: iso(60), error_message: 'held text', sync: sync({ follows_edits: false, state: null }) })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await tick();
    getCalendar.mockResolvedValue(calendar([row({ status: 'failed', held_until: iso(60), error_message: 'held text', sync: sync({ follows_edits: false, state: 'not_updated', note: null }) })]));
    window.dispatchEvent(new Event('echome:scheduled-posts-changed'));
    await tick();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a failed row after a refused re-send shows that note, and nothing else', async () => {
    await show([row({ status: 'failed', sync: sync({ follows_edits: false, state: 'not_updated', note: 'resend_rejected' }) })]);
    expect(screen.getByText(RESEND_REJECTED)).toBeTruthy();
    expect(screen.queryByText("We couldn't update this scheduled post. The earlier version stays scheduled.")).toBeNull();
  });

  it('never says Updating for a posted, failed, publishing or cancelled row', async () => {
    await show(['posted', 'failed', 'publishing', 'cancelled'].map((status, i) => row({ post_id: `p${i}`, status, sync: sync({ state: 'updating' }) })));
    expect(screen.queryByText(UPDATING_LINE)).toBeNull();
  });
});
