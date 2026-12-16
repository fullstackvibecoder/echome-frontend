// Fix wave 4: the session flag follows every read (N11), and "Still processing" ends when a read or
// poll says the job is no longer processing (N12).
import { render, screen, act } from '@testing-library/react';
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

describe('N11: the session flag follows every read', () => {
  it('after a read says the editor is off (kill switch), a failed first read on the next clip shows nothing', async () => {
    const first = render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    first.unmount();
    // The kill switch: a later read says off.
    getTrimStatus.mockImplementation(async () => status({ rangeTrim: false }));
    const second = render(<ClipCutTrimControls {...baseProps()} clipId="clip-2" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(second.container.innerHTML).toBe('');
    second.unmount();
    // A blip on the next clip.
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    const third = render(<ClipCutTrimControls {...baseProps()} clipId="clip-3" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(third.container.innerHTML).toBe('');
    expect(screen.queryByText(/could not load the cuts/i)).not.toBeInTheDocument();
  });
});

describe('N12: "Still processing" ends when the job is no longer processing', () => {
  it('after the poll cap, a re-read that says idle clears it from the closed row', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
    // The job finished; a trim landing seen elsewhere bumps refreshKey and the read says idle.
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'idle', isTrimmed: true }));
    view.rerender(<ClipCutTrimControls {...baseProps()} refreshKey={1} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    // Fix wave 7: the re-read polls once more for the job it was following, and that landing ends it.
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.queryByText(/re-cutting your clip/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
    expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
  });

  it('after the poll cap, a re-read that says failed clears it too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'failed', trimError: 'x' }));
    view.rerender(<ClipCutTrimControls {...baseProps()} refreshKey={1} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/re-cutting your clip/i)).not.toBeInTheDocument();
  });

  it('a re-read that still says processing keeps following the job', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(CUTS_TRIM_POLL_MAX_MS + 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
    view.rerender(<ClipCutTrimControls {...baseProps()} refreshKey={1} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    // A fresh poll started: back to "Re-cutting your clip" until it lands or gives up again.
    expect(screen.getByText(/re-cutting your clip/i)).toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
  });
});
