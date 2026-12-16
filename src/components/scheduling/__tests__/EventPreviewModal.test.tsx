import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';

const retryPost = vi.hoisted(() => vi.fn());
const cancelPost = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { retryPost, cancelPost } } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { EventPreviewModal, type FanoutEventForPreview } from '../EventPreviewModal';

function event(platforms: Array<Record<string, unknown>>): FanoutEventForPreview {
  return {
    fanout_id: 'f1', content_preview: 'hello', output_kind: 'carousel', aggregate_status: 'scheduled',
    ai_suggested: false, is_reminder: false,
    platforms: platforms.map((p, i) => ({
      post_id: `p${i + 1}`, platform: 'instagram', status: 'scheduled', scheduled_at: '2030-01-01T15:00:00Z', ...p,
    })) as FanoutEventForPreview['platforms'],
  };
}
const sync = (over: Record<string, unknown>) => ({ follows_edits: true, state: null, note: null, updated_at: null, ...over });

describe('EventPreviewModal sync badges', () => {
  it('shows Updated and Not updated badges with notes in our own words', () => {
    render(
      <EventPreviewModal
        onClose={() => {}} onChanged={() => {}}
        event={event([
          { post_id: 'a', platform: 'instagram', sync: sync({ state: 'updated', updated_at: '2030-01-01T10:00:00Z' }) },
          { post_id: 'b', platform: 'linkedin', sync: sync({ state: 'not_updated', note: 'update_failed' }) },
          { post_id: 'c', platform: 'facebook', sync: sync({ state: 'updating' }) },
        ])}
      />,
    );
    const labels = screen.getAllByTestId('sync-badge').map((b) => b.textContent);
    expect(labels).toEqual(['Updated', 'Not updated', 'Updating']);
    const notes = screen.getAllByTestId('sync-note').map((n) => n.textContent);
    expect(notes).toEqual(["linkedin: We couldn't update this scheduled post. The earlier version stays scheduled."]);
  });

  it('shows the kept-schedule-edits note and nothing for unknown codes or untracked rows', () => {
    render(
      <EventPreviewModal
        onClose={() => {}} onChanged={() => {}}
        event={event([
          { post_id: 'a', sync: sync({ note: 'MEDIA_KEPT_SCHEDULE_EDITS' }) },
          { post_id: 'b', platform: 'linkedin', sync: sync({ note: 'SURPRISE' }) },
          { post_id: 'c', platform: 'facebook' },
        ])}
      />,
    );
    expect(screen.getAllByTestId('sync-note')).toHaveLength(1);
    expect(screen.getByTestId('sync-note').textContent).toContain('keeps the slide changes you made while scheduling');
    expect(screen.queryByTestId('sync-badge')).toBeNull();
  });
});

describe('EventPreviewModal held rows', () => {
  beforeEach(() => { retryPost.mockReset(); cancelPost.mockReset(); toast.error.mockClear(); toast.success.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';

  it('disables Retry until held_until and says when, using the row\'s own message', () => {
    const heldUntil = new Date(Date.now() + 60 * 60_000).toISOString();
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'h', status: 'failed', error_message: HELD, held_until: heldUntil },
    ])} />);
    const retry = screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    const label = screen.getByTestId('retry-after').textContent as string;
    expect(label).toMatch(/^You can retry after /);
    const time = new Date(heldUntil).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(label).toContain(time);
    expect(screen.getByTestId('held-message').textContent).toContain(HELD);
    fireEvent.click(retry);
    expect(retryPost).not.toHaveBeenCalled();
  });

  it('enables Retry once held_until has passed', async () => {
    vi.useFakeTimers();
    const heldUntil = new Date(Date.now() + 40_000).toISOString();
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'h', status: 'failed', error_message: HELD, held_until: heldUntil },
    ])} />);
    expect((screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect((screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('retry-after')).toBeNull();
  });

  it('keeps today\'s behaviour when held_until is absent', () => {
    render(<EventPreviewModal onClose={() => {}} onChanged={() => {}} event={event([
      { post_id: 'f', status: 'failed', error_message: 'Instagram rejected the media' },
    ])} />);
    expect((screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('retry-after')).toBeNull();
    expect(screen.queryByTestId('held-message')).toBeNull();
    expect(screen.getByText('Error')).toBeTruthy();
    expect(screen.getByText('Instagram rejected the media')).toBeTruthy();
  });

  it('shows the server\'s held message when it refuses a Retry with a 409', async () => {
    const onChanged = vi.fn();
    retryPost.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { success: false, error: HELD } },
    });
    render(<EventPreviewModal onClose={() => {}} onChanged={onChanged} event={event([
      { post_id: 'f', status: 'failed', error_message: 'old' },
    ])} />);
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(HELD));
    expect(onChanged).toHaveBeenCalled();
  });
});

describe('EventPreviewModal dismiss event', () => {
  beforeEach(() => {
    cancelPost.mockReset(); toast.error.mockClear(); toast.success.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const two = () => event([
    { post_id: 'a', platform: 'instagram' },
    { post_id: 'b', platform: 'linkedin' },
  ]);

  it('toasts success and closes only when every dismissal succeeded', async () => {
    cancelPost.mockResolvedValue({ success: true });
    const onClose = vi.fn(); const onChanged = vi.fn();
    render(<EventPreviewModal onClose={onClose} onChanged={onChanged} event={two()} />);
    fireEvent.click(screen.getByText('Dismiss event'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event dismissed'));
    expect(toast.error).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('names the platforms that failed and does not claim success', async () => {
    cancelPost.mockImplementation((id: string) => (id === 'b' ? Promise.reject(new Error('nope')) : Promise.resolve({ success: true })));
    const onClose = vi.fn(); const onChanged = vi.fn();
    render(<EventPreviewModal onClose={onClose} onChanged={onChanged} event={two()} />);
    fireEvent.click(screen.getByText('Dismiss event'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error.mock.calls[0][0]).toContain('linkedin');
    expect(toast.error.mock.calls[0][0]).not.toContain('instagram');
    expect(onClose).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('treats a success:false answer as a failure too', async () => {
    cancelPost.mockResolvedValue({ success: false });
    const onClose = vi.fn();
    render(<EventPreviewModal onClose={onClose} onChanged={() => {}} event={two()} />);
    fireEvent.click(screen.getByText('Dismiss event'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error.mock.calls[0][0]).toContain('instagram, linkedin');
    expect(onClose).not.toHaveBeenCalled();
  });
});
