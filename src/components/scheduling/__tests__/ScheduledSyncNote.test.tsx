import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar } } }));
vi.mock('sonner', () => ({ toast }));

import { ScheduledSyncNote } from '../ScheduledSyncNote';

const iso = (minsFromNow: number) => new Date(Date.now() + minsFromNow * 60_000).toISOString();
function calendar(platforms: Array<Record<string, unknown>>, cutoff = 10) {
  return {
    success: true,
    data: {
      events: [{ fanout_id: 'f1', output_kind: 'carousel', is_reminder: false, platforms }],
      sync_cutoff_minutes: cutoff,
    },
  };
}
const row = (over: Record<string, unknown>) => ({
  post_id: 'p1', platform: 'instagram', status: 'scheduled', scheduled_at: iso(120),
  sync: { follows_edits: true, state: null, note: null, updated_at: null }, ...over,
});

async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

describe('ScheduledSyncNote', () => {
  beforeEach(() => { vi.useFakeTimers(); getCalendar.mockReset(); toast.mockClear(); toast.success.mockClear(); toast.error.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  it('queries the calendar by the output source id', async () => {
    getCalendar.mockResolvedValue(calendar([row({})]));
    render(<ScheduledSyncNote sourceOutputId="reel:k1" kitId="k1" />);
    await flush();
    expect(getCalendar).toHaveBeenCalledWith({ source_output_id: 'reel:k1' });
  });

  it('shows Updating then Scheduled post updated, polling every 30 s, and toasts on the change', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({ sync: { follows_edits: true, state: 'updating', note: null, updated_at: null } })]))
      .mockResolvedValue(calendar([row({ sync: { follows_edits: true, state: 'updated', note: null, updated_at: new Date().toISOString() } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.getByText('Updating your scheduled post to this version.')).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Updating your scheduled post to this version.')).toBeNull();
    expect(screen.getByText(/^Scheduled post updated at \d{1,2}:\d{2}\s?(AM|PM)\.$/)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith('Scheduled post updated');

    // Settled and far from post time: no more polling.
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
  });

  it('shows Already sending with the post time when the post is inside the cutoff', async () => {
    const goesOut = iso(6);
    getCalendar.mockResolvedValue(calendar([row({ scheduled_at: goesOut, sync: { follows_edits: true, state: 'too_late', note: 'too_late', updated_at: null } })]));
    render(<ScheduledSyncNote sourceOutputId="clip:c1" />);
    await flush();
    const time = new Date(goesOut).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(screen.getByText(`Already sending. This post goes out at ${time}, so changes you make now will not reach it.`)).toBeTruthy();
  });

  it('polls when a linked post is within twice the cutoff even if nothing is updating', async () => {
    getCalendar.mockResolvedValue(calendar([row({ scheduled_at: iso(15) })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
  });

  it('says nothing that promises updates while the backend switch is off', async () => {
    getCalendar.mockResolvedValue(calendar([row({ sync: { follows_edits: false, state: 'updating', note: null, updated_at: null } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
  });

  it('shows the kept-schedule-edits note in plain copy and nothing for unknown codes', async () => {
    getCalendar.mockResolvedValue(calendar([
      row({ post_id: 'a', sync: { follows_edits: true, state: null, note: 'MEDIA_KEPT_SCHEDULE_EDITS', updated_at: null } }),
      row({ post_id: 'b', platform: 'linkedin', sync: { follows_edits: true, state: null, note: 'BRAND_NEW_CODE', updated_at: null } }),
    ]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.getByText("This post keeps the slide changes you made while scheduling, so slide edits here won't update it. Caption edits still do.")).toBeTruthy();
    expect(screen.queryByText(/BRAND_NEW_CODE/)).toBeNull();
  });

  it('keeps written posts to their own platform and kind', async () => {
    getCalendar.mockResolvedValue({
      success: true,
      data: { events: [
        { fanout_id: 'f1', output_kind: 'carousel', is_reminder: false, platforms: [row({ post_id: 'x', sync: { follows_edits: true, state: 'updating', note: null, updated_at: null } })] },
        { fanout_id: 'f2', output_kind: 'written_post', is_reminder: false, platforms: [row({ post_id: 'y', platform: 'linkedin' })] },
      ] },
    });
    render(<ScheduledSyncNote kitId="k1" platform="instagram" outputKind="written_post" />);
    await flush();
    expect(getCalendar).toHaveBeenCalledWith({ kit_id: 'k1' });
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
  });

  it('stays silent when the calendar call fails', async () => {
    getCalendar.mockRejectedValue(new Error('boom'));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
  });
});
