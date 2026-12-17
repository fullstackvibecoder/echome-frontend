import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const getCalendar = vi.hoisted(() => vi.fn());
const retryPost = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ api: { socialPosting: { getCalendar, retryPost, cancelPost: vi.fn() } } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { FanoutCalendar } from '../FanoutCalendar';

const HELD = 'It may still post at 4:00 PM, so check your Instagram after 4:30 PM before you retry.';

function calendar(platforms: Array<Record<string, unknown>>) {
  return {
    success: true,
    data: {
      events: [{
        fanout_id: 'f1', content_preview: 'hello', output_kind: 'carousel', aggregate_status: 'failed',
        ai_suggested: false, is_reminder: false,
        platforms: platforms.map((p, i) => ({ post_id: `p${i + 1}`, platform: 'instagram', status: 'failed', scheduled_at: '2030-01-01T15:00:00Z', ...p })),
      }],
      this_week: { scheduled: 0, posted: 0, failed: 1 },
    },
  };
}

describe('FanoutCalendar list view held rows', () => {
  beforeEach(() => { getCalendar.mockReset(); retryPost.mockReset(); toast.error.mockClear(); toast.success.mockClear(); });
  afterEach(() => { vi.useRealTimers(); });

  it('disables Retry on a holding row and says when (F1)', async () => {
    const heldUntil = new Date(Date.now() + 60 * 60_000).toISOString();
    getCalendar.mockResolvedValue(calendar([{ error_message: HELD, held_until: heldUntil }]));
    render(<FanoutCalendar />);
    const retry = (await screen.findByRole('button', { name: 'retry' })) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect(retry.title).toMatch(/^You can retry after /);
    fireEvent.click(retry);
    expect(retryPost).not.toHaveBeenCalled();
  });

  it('keeps Retry on when held_until is absent (F1)', async () => {
    getCalendar.mockResolvedValue(calendar([{ error_message: 'Instagram rejected the media' }]));
    render(<FanoutCalendar />);
    const retry = (await screen.findByRole('button', { name: 'retry' })) as HTMLButtonElement;
    expect(retry.disabled).toBe(false);
  });

  it('turns Retry back on once held_until has passed (F1)', async () => {
    vi.useFakeTimers();
    const heldUntil = new Date(Date.now() + 40_000).toISOString();
    getCalendar.mockResolvedValue(calendar([{ error_message: HELD, held_until: heldUntil }]));
    render(<FanoutCalendar />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect((screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect((screen.getByRole('button', { name: 'retry' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows the server text on a 409 refusal (F4)', async () => {
    getCalendar.mockResolvedValue(calendar([{ error_message: 'old' }]));
    retryPost.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { success: false, error: { message: HELD, code: 'RETRY_HELD_POST' } } },
    });
    render(<FanoutCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: 'retry' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(HELD));
  });
});
