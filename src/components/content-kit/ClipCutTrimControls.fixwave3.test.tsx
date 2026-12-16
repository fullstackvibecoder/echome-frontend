import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

import { ClipCutTrimControls } from './ClipCutTrimControls';
import { CUTS_TRIM_POLL_MAX_MS } from './useTrimJob';
import { status, baseProps, resetCutsSession } from './__fixtures__/cutPanel';

beforeEach(() => {
  resetCutsSession();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset().mockImplementation(async () => status());
});
afterEach(() => vi.useRealTimers());

describe('F1: the load-failed retry only shows to users who have the editor', () => {
  it('a failed first read with no earlier rangeTrim:true renders nothing, retries once quietly, and stays hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockRejectedValue(new Error('network'));
    const { container } = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(container.innerHTML).toBe('');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(getTrimStatus).toHaveBeenCalledTimes(2);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByText(/could not load the cuts/i)).not.toBeInTheDocument();
  });

  it('the quiet retry brings the cuts in when it works', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });

  it('after a read in this session said rangeTrim:true, a failed first read shows the retry', async () => {
    const first = render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    first.unmount();
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    render(<ClipCutTrimControls {...baseProps()} clipId="clip-2" />);
    const retry = await screen.findByRole('button', { name: /try again/i });
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });
});

describe('N8: the closed cuts row says when a re-cut is running', () => {
  it('shows "Re-cutting your clip" while busy, and "Still processing" after the poll cap', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
    expect(screen.getByText(/re-cutting your clip/i)).toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
  });

  it('shows neither when idle', async () => {
    render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    expect(screen.queryByText(/re-cutting your clip/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
  });
});
