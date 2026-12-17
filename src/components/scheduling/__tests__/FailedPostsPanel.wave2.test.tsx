import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const cancelPost = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { cancelPost } } }));
vi.mock('sonner', () => ({ toast }));

import { FailedPostsPanel } from '../FailedPostsPanel';

type Ev = React.ComponentProps<typeof FailedPostsPanel>['events'][number];

const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';
const refusal = (message: string, code: string) => ({
  isAxiosError: true,
  response: { status: 409, data: { success: false, error: { message, code } } },
});
function ev(id: string, platforms: Array<Record<string, unknown>>): Ev {
  return {
    fanout_id: id, content_preview: `post ${id}`,
    platforms: platforms.map((p) => ({ platform: 'instagram', status: 'failed', scheduled_at: '2030-01-01T15:00:00Z', ...p })) as Ev['platforms'],
  };
}

describe('FailedPostsPanel shows the server refusal for rows it did not dismiss (FU-B)', () => {
  beforeEach(() => {
    cancelPost.mockReset(); toast.success.mockClear(); toast.error.mockClear(); toast.warning.mockClear();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('says Dismissed for the rows that went and gives the refusal text for the held one', async () => {
    cancelPost.mockImplementation((id: string) => (id === 'b' ? Promise.reject(refusal(HELD, 'DISMISS_HELD_POST')) : Promise.resolve({ success: true })));
    const onDismissed = vi.fn();
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'a', platform: 'linkedin' }, { post_id: 'b', error_message: HELD }])]} onClose={() => {}} onDismissed={onDismissed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    const text = toast.warning.mock.calls[0][0] as string;
    expect(text).toContain('Dismissed 1 post');
    expect(text).toContain(HELD);
    expect(onDismissed).toHaveBeenCalled();
  });

  it('gives the refusal text when nothing was dismissed', async () => {
    cancelPost.mockRejectedValue(refusal(HELD, 'DISMISS_HELD_POST'));
    render(<FailedPostsPanel events={[ev('e1', [{ post_id: 'b', error_message: HELD }])]} onClose={() => {}} onDismissed={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][0]).toContain(HELD);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
