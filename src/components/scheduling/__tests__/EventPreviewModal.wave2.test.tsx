import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const retryPost = vi.hoisted(() => vi.fn());
const cancelPost = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { retryPost, cancelPost } } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { EventPreviewModal, type FanoutEventForPreview } from '../EventPreviewModal';

const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';
const SYNC_MSG = 'This post is being updated with your latest edits. Try again in a few minutes.';
const KEPT = "This post keeps the images or video it was scheduled with, so kit changes to them won't reach it. Caption edits still do.";

const refusal = (message: string, code: string) => ({
  isAxiosError: true,
  response: { status: 409, data: { success: false, error: { message, code } } },
});

function event(platforms: Array<Record<string, unknown>>): FanoutEventForPreview {
  return {
    fanout_id: 'f1', content_preview: 'hello', output_kind: 'carousel', aggregate_status: 'scheduled',
    ai_suggested: false, is_reminder: false,
    platforms: platforms.map((p, i) => ({
      post_id: `p${i + 1}`, platform: 'instagram', status: 'scheduled', scheduled_at: '2030-01-01T15:00:00Z', ...p,
    })) as FanoutEventForPreview['platforms'],
  };
}
const sync = (over: Record<string, unknown>) => ({ follows_edits: true, state: null, note: null, updated_at: null, kept_note: null, ...over });

describe('EventPreviewModal refused writes (FU-B, FU-F)', () => {
  beforeEach(() => {
    retryPost.mockReset(); cancelPost.mockReset(); toast.error.mockClear(); toast.success.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('a row dismiss refused with DISMISS_HELD_POST shows the held text and refreshes the calendar (FU-B)', async () => {
    cancelPost.mockRejectedValue(refusal(HELD, 'DISMISS_HELD_POST'));
    const onChanged = vi.fn();
    render(<EventPreviewModal onClose={() => {}} onChanged={onChanged} event={event([{ post_id: 'f', status: 'failed', error_message: HELD }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(HELD));
    expect(toast.success).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('a cancel refused with SYNC_IN_PROGRESS shows the message and leaves the card as it is', async () => {
    cancelPost.mockRejectedValue(refusal(SYNC_MSG, 'SYNC_IN_PROGRESS'));
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([{ post_id: 's' }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SYNC_MSG));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a Retry refused with SYNC_IN_PROGRESS shows the message', async () => {
    retryPost.mockRejectedValue(refusal(SYNC_MSG, 'SYNC_IN_PROGRESS'));
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([{ post_id: 'f', status: 'failed', error_message: 'x' }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SYNC_MSG));
  });

  it('Dismiss event names the platform whose cancel was refused with SYNC_IN_PROGRESS, with the message', async () => {
    cancelPost.mockImplementation((id: string) => (id === 'b' ? Promise.reject(refusal(SYNC_MSG, 'SYNC_IN_PROGRESS')) : Promise.resolve({ success: true })));
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([{ post_id: 'a' }, { post_id: 'b', platform: 'linkedin' }])} />);
    fireEvent.click(screen.getByText('Dismiss event'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const text = toast.error.mock.calls[0][0] as string;
    expect(text).toContain('LinkedIn');
    expect(text).toContain(SYNC_MSG);
  });
});

describe('EventPreviewModal sync copy follows the state rule (FU-F)', () => {
  it('shows the kept note beside any state, in our words', () => {
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'a', sync: sync({ state: 'updating', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) },
      { post_id: 'b', platform: 'linkedin', sync: sync({ state: 'not_updated', note: 'update_failed', kept_note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) },
    ])} />);
    const notes = screen.getAllByTestId('sync-note').map((n) => n.textContent);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain(KEPT);
    expect(notes[1]).toContain(KEPT);
    expect(notes[1]).toContain("We couldn't update this scheduled post.");
  });

  it('a held row shows its own held text and no "earlier version stays scheduled" note', () => {
    const heldUntil = new Date(Date.now() + 60 * 60_000).toISOString();
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'h', status: 'failed', error_message: HELD, held_until: heldUntil, sync: sync({ follows_edits: false, state: 'not_updated', note: null }) },
    ])} />);
    expect(screen.getByTestId('held-message').textContent).toContain(HELD);
    expect(screen.queryByTestId('sync-note')).toBeNull();
  });

  it('a failed row after a refused re-send shows that note', () => {
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'r', status: 'failed', error_message: 'x', sync: sync({ follows_edits: false, state: 'not_updated', note: 'resend_rejected' }) },
    ])} />);
    expect(screen.getByTestId('sync-note').textContent).toContain('We took down the earlier version');
  });

  it('shows no Updating badge on a posted, failed, publishing or cancelled row', () => {
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event(
      ['posted', 'failed', 'publishing', 'cancelled'].map((status, i) => ({ post_id: `x${i}`, status, sync: sync({ state: 'updating' }) })),
    )} />);
    expect(screen.queryByTestId('sync-badge')).toBeNull();
  });
});
