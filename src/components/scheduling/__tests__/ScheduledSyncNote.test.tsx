import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar } } }));
vi.mock('sonner', () => ({ toast }));

import { ScheduledSyncNote } from '../ScheduledSyncNote';

const RESEND_REJECTED_COPY =
  'We took down the earlier version to post your change, but the platform did not accept the new one. Retry it from the calendar.';
const updatingSync = { follows_edits: true, state: 'updating', note: null, updated_at: null };
const edited = (detail?: Record<string, unknown>) => window.dispatchEvent(new CustomEvent('echome:output-edited', { detail }));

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
    expect(screen.getByText("This post keeps the images or video it was scheduled with, so kit changes to them won't reach it. Caption edits still do.")).toBeTruthy();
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

  it('toasts the row\'s own reason when the earlier post was taken down (MF2)', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({ sync: updatingSync })]))
      .mockResolvedValue(calendar([row({ status: 'failed', sync: { follows_edits: false, state: 'not_updated', note: RESEND_REJECTED_COPY, updated_at: null } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(toast.error).toHaveBeenCalledWith(RESEND_REJECTED_COPY);
  });

  it('shows no line for a post that already failed after a too late or updated state (MF3)', async () => {
    getCalendar.mockResolvedValue(calendar([
      row({ post_id: 'a', status: 'failed', sync: { follows_edits: false, state: 'too_late', note: 'too_late', updated_at: null } }),
    ]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.queryByText(/Already sending/)).toBeNull();
  });

  it('shows no line at all for an unknown code, even on an updating row (F10, M4)', async () => {
    getCalendar.mockResolvedValue(calendar([
      row({ sync: { follows_edits: true, state: 'not_updated', note: 'BRAND_NEW_CODE', updated_at: null } }),
    ]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    const text = screen.getByTestId('scheduled-sync-note').textContent;
    expect(text).toBe("We couldn't update this scheduled post. The earlier version stays scheduled.");
    expect(text).not.toMatch(/BRAND_NEW_CODE/);
  });

  it('shows nothing for an unknown code on a plain row (F10, M4)', async () => {
    getCalendar.mockResolvedValue(calendar([
      row({ sync: { follows_edits: true, state: null, note: 'BRAND_NEW_CODE', updated_at: null } }),
    ]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
  });

  it('keeps written posts to their own platform: another platform updating shows nothing (F10, M6)', async () => {
    getCalendar.mockResolvedValue({
      success: true,
      data: { events: [
        { fanout_id: 'f2', output_kind: 'written_post', is_reminder: false, platforms: [
          row({ post_id: 'y', platform: 'linkedin', sync: updatingSync }),
          row({ post_id: 'z', platform: 'instagram' }),
        ] },
      ] },
    });
    render(<ScheduledSyncNote kitId="k1" platform="instagram" outputKind="written_post" />);
    await flush();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
  });

  it('reloads when the editor schedules a post (F10, echome:scheduled-posts-changed)', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([]))
      .mockResolvedValue(calendar([row({ sync: updatingSync })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    expect(screen.queryByTestId('scheduled-sync-note')).toBeNull();
    await act(async () => { window.dispatchEvent(new Event('echome:scheduled-posts-changed')); await Promise.resolve(); await Promise.resolve(); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Updating your scheduled post to this version.')).toBeTruthy();
  });

  it('keeps polling after one failed poll while the last good state was updating (F3)', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({ sync: updatingSync })]))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(calendar([row({ sync: { follows_edits: true, state: 'updated', note: null, updated_at: new Date().toISOString() } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Updating your scheduled post to this version.')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(3);
    expect(toast.success).toHaveBeenCalledWith('Scheduled post updated');
  });

  it('does not start polling after a failed first load (F3)', async () => {
    getCalendar.mockRejectedValue(new Error('boom'));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  it('shows Updating then the outcome after an edit made hours before the post, with no reopen (F2)', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({})]))
      .mockResolvedValueOnce(calendar([row({ sync: updatingSync })]))
      .mockResolvedValueOnce(calendar([row({ sync: updatingSync })]))
      .mockResolvedValue(calendar([row({ sync: { follows_edits: true, state: 'updated', note: null, updated_at: new Date().toISOString() } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    // Hours away and nothing updating: no polling.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(getCalendar).toHaveBeenCalledTimes(1);

    await act(async () => { edited({ sourceOutputId: 'carousel:k1' }); await Promise.resolve(); await Promise.resolve(); });
    // The read comes about 2 s after the last edit event (MF-1 coalescing).
    expect(getCalendar).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(getCalendar).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Updating your scheduled post to this version.')).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(getCalendar).toHaveBeenCalledTimes(4);
    expect(screen.queryByText('Updating your scheduled post to this version.')).toBeNull();
    expect(screen.getByText(/^Scheduled post updated at /)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledTimes(1);

    // The outcome is in: polling stops.
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(getCalendar).toHaveBeenCalledTimes(4);
  });

  it('stops watching an edit after 5 minutes if the row never shows an outcome (F2)', async () => {
    getCalendar.mockResolvedValue(calendar([row({})]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { edited(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000 + 2_000); });
    const calls = getCalendar.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(getCalendar.mock.calls.length).toBe(calls);
  });

  it('ignores an edit made to a different output (F2)', async () => {
    getCalendar.mockResolvedValue(calendar([row({})]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" kitId="k1" />);
    await flush();
    await act(async () => { edited({ sourceOutputId: 'clip:other' }); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  it('does not watch an edit when no linked row follows edits (F2)', async () => {
    getCalendar.mockResolvedValue(calendar([row({ sync: { follows_edits: false, state: null, note: null, updated_at: null } })]));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { edited(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    // MF-1: no row follows edits, so the edit costs no read at all.
    expect(getCalendar).toHaveBeenCalledTimes(1);
  });

  it('gives one toast, not one per platform, when three rows update together (N10)', async () => {
    const updatingRows = ['instagram', 'linkedin', 'facebook'].map((platform, i) => row({ post_id: `p${i}`, platform, sync: updatingSync }));
    const updatedRows = ['instagram', 'linkedin', 'facebook'].map((platform, i) =>
      row({ post_id: `p${i}`, platform, sync: { follows_edits: true, state: 'updated', note: null, updated_at: new Date().toISOString() } }));
    getCalendar.mockResolvedValueOnce(calendar(updatingRows)).mockResolvedValue(calendar(updatedRows));
    render(<ScheduledSyncNote sourceOutputId="carousel:k1" />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('drops the previous clip\'s lines when the output changes (N7)', async () => {
    getCalendar
      .mockResolvedValueOnce(calendar([row({ sync: updatingSync })]))
      .mockImplementationOnce(() => new Promise(() => {}));
    const { rerender } = render(<ScheduledSyncNote sourceOutputId="clip:c1" />);
    await flush();
    expect(screen.getByText('Updating your scheduled post to this version.')).toBeTruthy();
    rerender(<ScheduledSyncNote sourceOutputId="clip:c2" />);
    await flush();
    expect(screen.queryByText('Updating your scheduled post to this version.')).toBeNull();
  });
});
