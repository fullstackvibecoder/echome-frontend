import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
const cancelPost = vi.hoisted(() => vi.fn());
const rescheduleFanout = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar, cancelPost, rescheduleFanout, retryPost: vi.fn() } } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { WeekGrid } from '../WeekGrid';
import { MonthGrid } from '../MonthGrid';

const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';
const SYNC_MSG = 'This post is being updated with your latest edits. Try again in a few minutes.';

function noon(): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
}

function heldCalendar() {
  return {
    success: true,
    data: {
      events: [{
        fanout_id: 'f1', content_preview: 'held post', output_kind: 'carousel', aggregate_status: 'failed',
        ai_suggested: false, is_reminder: false,
        platforms: [{
          post_id: 'p1', platform: 'instagram', status: 'failed', scheduled_at: noon(),
          error_message: HELD, held_until: new Date(Date.now() + 60 * 60_000).toISOString(),
        }],
      }],
      this_week: { scheduled: 0, posted: 0, failed: 1 },
    },
  };
}

describe.each([
  ['WeekGrid', () => <WeekGrid />],
  ['MonthGrid', () => <MonthGrid />],
])('%s failed-posts panel gets held_until from the calendar (R1)', (_name, ui) => {
  beforeEach(() => {
    getCalendar.mockReset().mockResolvedValue(heldCalendar());
    cancelPost.mockReset().mockResolvedValue({ success: true });
    toast.error.mockClear(); toast.warning.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('disables Dismiss on a holding row and Dismiss all sends no cancel', async () => {
    render(ui());
    fireEvent.click(await screen.findByRole('button', { name: /1 failed/ }));
    const dismiss = (await screen.findByRole('button', { name: 'Dismiss' })) as HTMLButtonElement;
    expect(dismiss.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Dismiss all/ }));
    await waitFor(() => expect(toast.error.mock.calls.length + toast.warning.mock.calls.length).toBeGreaterThan(0));
    expect(cancelPost).not.toHaveBeenCalled();
  });
});

describe('WeekGrid fanout move while a post is being updated (FU-F)', () => {
  beforeEach(() => {
    toast.error.mockClear(); toast.success.mockClear(); toast.warning.mockClear();
    rescheduleFanout.mockReset();
    getCalendar.mockReset().mockResolvedValue({
      success: true,
      data: {
        events: [{
          fanout_id: 'f1', content_preview: 'sched post', output_kind: 'carousel', aggregate_status: 'scheduled',
          ai_suggested: false, is_reminder: false,
          platforms: [
            { post_id: 'a', platform: 'instagram', status: 'scheduled', scheduled_at: noon() },
            { post_id: 'b', platform: 'linkedin', status: 'scheduled', scheduled_at: noon() },
          ],
        }],
        this_week: { scheduled: 2, posted: 0, failed: 0 },
      },
    });
  });

  async function dragToAnotherDay() {
    render(<WeekGrid />);
    const card = (await screen.findByText('sched post')).closest('button') as HTMLElement;
    fireEvent.dragStart(card, { dataTransfer: { setData: () => {}, effectAllowed: '' } });
    const emptyDay = screen.getAllByText('—')[0].closest('div[class*="min-h"]') as HTMLElement;
    fireEvent.dragOver(emptyDay, { dataTransfer: {} });
    fireEvent.drop(emptyDay, { dataTransfer: {} });
  }

  it('names each row the move left alone, with the server message', async () => {
    rescheduleFanout.mockResolvedValue({
      success: false,
      data: {
        fanout_id: 'f1', day_delta: 1,
        results: [
          { post_id: 'a', new_scheduled_at: '', succeeded: true },
          { post_id: 'b', new_scheduled_at: '', succeeded: false, code: 'SYNC_IN_PROGRESS', error: SYNC_MSG },
        ],
      },
    });
    await dragToAnotherDay();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const text = toast.error.mock.calls[0][0] as string;
    expect(text).toContain('LinkedIn');
    expect(text).toContain(SYNC_MSG);
    expect(text).not.toContain('Instagram');
  });

  it('keeps the count for a failure that is not a sync hold', async () => {
    rescheduleFanout.mockResolvedValue({
      success: false,
      data: { fanout_id: 'f1', day_delta: 1, results: [{ post_id: 'b', new_scheduled_at: '', succeeded: false, error: 'boom' }] },
    });
    await dragToAnotherDay();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 post failed to reschedule'));
  });
});
