import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const cancelPost = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { cancelPost } } }));
vi.mock('sonner', () => ({ toast }));

import { FailedPostsPanel } from '../FailedPostsPanel';

type Ev = React.ComponentProps<typeof FailedPostsPanel>['events'][number];

const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';
const heldRefusal = {
  isAxiosError: true,
  response: { status: 409, data: { success: false, error: { message: HELD, code: 'DISMISS_HELD_POST' } } },
};
const future = () => new Date(Date.now() + 60 * 60_000).toISOString();

function ev(id: string, platforms: Array<Record<string, unknown>>): Ev {
  return {
    fanout_id: id, content_preview: `post ${id}`,
    platforms: platforms.map((p) => ({ platform: 'instagram', status: 'failed', scheduled_at: '2030-01-01T15:00:00Z', ...p })) as Ev['platforms'],
  };
}

describe('FailedPostsPanel', () => {
  beforeEach(() => {
    cancelPost.mockReset(); toast.success.mockClear(); toast.error.mockClear(); toast.warning.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('says Dismissed only when every row was dismissed', async () => {
    cancelPost.mockResolvedValue({ success: true });
    const onDismissed = vi.fn();
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'a' }])]} onClose={() => {}} onDismissed={onDismissed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Dismissed'));
    expect(onDismissed).toHaveBeenCalled();
  });

  it('does not claim Dismissed when the server refuses a held row, and says how many were dismissed and how many are held (F9)', async () => {
    cancelPost.mockImplementation((id: string) => (id === 'b' ? Promise.reject(heldRefusal) : Promise.resolve({ success: true })));
    const onDismissed = vi.fn();
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'a', platform: 'linkedin' }, { post_id: 'b', error_message: HELD }])]} onClose={() => {}} onDismissed={onDismissed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    const text = toast.warning.mock.calls[0][0] as string;
    expect(text).toContain('Dismissed 1');
    expect(text).toContain('1 held');
    expect(onDismissed).toHaveBeenCalled();
  });

  it('names a plain failure separately from a held refusal (F9)', async () => {
    cancelPost.mockRejectedValue(new Error('network'));
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'a' }])]} onClose={() => {}} onDismissed={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error.mock.calls[0][0]).toContain("couldn't");
  });

  it('leaves a refused row listed with its held text (F9)', () => {
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'b', error_message: HELD, held_until: future() }])]} onClose={() => {}} onDismissed={() => {}} />);
    expect(screen.getByText(HELD)).toBeTruthy();
  });

  it('disables Dismiss on a holding row and never calls the server (F8)', () => {
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'b', error_message: HELD, held_until: future() }])]} onClose={() => {}} onDismissed={() => {}} />);
    const btn = screen.getByRole('button', { name: 'Dismiss' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toMatch(/^You can dismiss this after /);
    fireEvent.click(btn);
    expect(cancelPost).not.toHaveBeenCalled();
  });

  it('Dismiss all skips holding rows and reports them as held (F8)', async () => {
    cancelPost.mockResolvedValue({ success: true });
    const onClose = vi.fn();
    render(<FailedPostsPanel
      events={[ev('e1', [{ post_id: 'a' }]), ev('e2', [{ post_id: 'b', error_message: HELD, held_until: future() }])]}
      onClose={onClose} onDismissed={() => {}}
    />);
    fireEvent.click(screen.getByRole('button', { name: /Dismiss all/ }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(cancelPost).toHaveBeenCalledTimes(1);
    expect(cancelPost).toHaveBeenCalledWith('a');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning.mock.calls[0][0]).toContain('Dismissed 1');
    expect(toast.warning.mock.calls[0][0]).toContain('1 held');
    expect(onClose).not.toHaveBeenCalled();
  });
});
