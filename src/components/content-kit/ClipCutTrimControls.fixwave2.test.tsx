import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

import { ClipCutTrimControls, resetCutsSessionForTests } from './ClipCutTrimControls';

const cut = (n: number, start: number, end: number, removed = false) => ({
  n, start, end, removed, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20,
});
const words = (n: number) => {
  const base = 10 + (n - 1) * 20;
  return ['one', 'two', 'three', 'four'].map((w, i) => ({ word: `${w}${n}`, start: base + i * 2.5, end: base + i * 2.5 + 2 }));
};
const status = (cuts: ReturnType<typeof cut>[], extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1, cuts, ...extra,
  },
});
const fullCuts = () => [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)];
const timeline = () => ({ cuts: [1, 2, 3].map((n) => ({ n, words: words(n) })) });
const baseProps = () => ({
  uploadId: 'upload-1', clipId: 'clip-1', refreshKey: 0, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed',
  videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(), onOpenChange: vi.fn(), onTrimStart: vi.fn(), onTrimFailed: vi.fn(),
});
const defaultRead = async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
  status(fullCuts(), o?.includeTimeline ? { timeline: timeline() } : {});
const card = (n: number) => screen.getByTestId(`cut-${n}`);
const inCard = (n: number, name: RegExp) => card(n).querySelector<HTMLButtonElement>(`button[aria-label="${name.source}"]`);
const openPanel = async (props = baseProps()) => {
  const utils = render(<ClipCutTrimControls {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
  await waitFor(() => expect(screen.queryByText('Loading words...')).not.toBeInTheDocument());
  return { ...utils, props };
};

beforeEach(() => {
  resetCutsSessionForTests();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset().mockImplementation(defaultRead);
});
afterEach(() => vi.useRealTimers());

describe('S1: the panel can always be left and never trusts a stale status', () => {
  it('a stale processing prop is cleared when the read says idle', async () => {
    await openPanel({ ...baseProps(), trimStatus: 'processing' });
    expect(inCard(2, /Cut 2 start later/)).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /^done$/i })).toBeInTheDocument();
    expect(screen.queryByText(/re-cutting your clip/i)).not.toBeInTheDocument();
  });

  it('a read sent before Apply does not undo it when it answers late', async () => {
    const props = baseProps();
    const { rerender } = await openPanel(props);
    let answer!: (v: unknown) => void;
    getTrimStatus.mockImplementation(() => new Promise((res) => { answer = res; }));
    rerender(<ClipCutTrimControls {...props} refreshKey={1} />); // a read goes out and hangs
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(screen.getByRole('button', { name: /^apply cuts$/i }));
    expect(await screen.findByText(/re-cutting your clip/i)).toBeInTheDocument();
    await act(async () => { answer(status(fullCuts())); }); // idle, from before the Apply
    expect(screen.getByText(/re-cutting your clip/i)).toBeInTheDocument();
    expect(inCard(2, /Cut 2 start later/)).toBeNull(); // the pending removal was not reset either
  });

  it('following a job already running on mount locks the typo list', async () => {
    getTrimStatus.mockImplementation(async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
      status(fullCuts(), { trimStatus: 'processing', ...(o?.includeTimeline ? { timeline: timeline() } : {}) }),
    );
    const props = baseProps();
    render(<ClipCutTrimControls {...props} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    expect(props.onTrimStart).toHaveBeenCalled();
  });

  it('Done is offered while a trim runs, and closes the panel', async () => {
    getTrimStatus.mockImplementation(async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
      status(fullCuts(), { trimStatus: 'processing', ...(o?.includeTimeline ? { timeline: timeline() } : {}) }),
    );
    const props = baseProps();
    render(<ClipCutTrimControls {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    expect(screen.getByText(/re-cutting your clip/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(props.onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });

  it('after the poll gives up, Done is still offered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ClipCutTrimControls {...baseProps()} />);
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    getTrimStatus.mockImplementation(async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
      status(fullCuts(), { trimStatus: 'processing', ...(o?.includeTimeline ? { timeline: timeline() } : {}) }),
    );
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(screen.getByRole('button', { name: /^apply cuts$/i }));
    await act(async () => { await vi.advanceTimersByTimeAsync(7 * 60 * 1000); });
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^done$/i })).toBeInTheDocument();
  });

  it('a failed re-read keeps the last good cuts and the open panel', async () => {
    const props = baseProps();
    const { rerender } = await openPanel(props);
    getTrimStatus.mockRejectedValue(new Error('network'));
    rerender(<ClipCutTrimControls {...props} refreshKey={1} />);
    await act(async () => {});
    expect(screen.getByTestId('cut-2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^done$/i })).toBeInTheDocument();
    expect(props.onOpenChange).not.toHaveBeenLastCalledWith(false);
  });

  it('a re-read that says the editor is off closes the panel before it hides', async () => {
    const props = baseProps();
    const { rerender, container } = await openPanel(props);
    getTrimStatus.mockResolvedValue(status([], { rangeTrim: false }));
    rerender(<ClipCutTrimControls {...props} refreshKey={1} />);
    await waitFor(() => expect(container.innerHTML).toBe(''));
    expect(props.onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('a failed first read shows a retry instead of nothing, once this session has seen the editor', async () => {
    const first = render(<ClipCutTrimControls {...baseProps()} />);
    await screen.findByRole('button', { name: /adjust cuts/i });
    first.unmount();
    getTrimStatus.mockRejectedValueOnce(new Error('network'));
    render(<ClipCutTrimControls {...baseProps()} />);
    const retry = await screen.findByRole('button', { name: /try again/i });
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: /adjust cuts/i })).toBeInTheDocument();
  });
});

describe('N1: picks and the minimum', () => {
  it('Done clears an open pick, so another cut takes taps after reopening', async () => {
    await openPanel();
    fireEvent.click(screen.getByText('two2')); // pick open on cut 2
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    fireEvent.click(screen.getByRole('button', { name: /adjust cuts/i }));
    fireEvent.click(screen.getByText('two1'));
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('12.5 to 20.0');
    fireEvent.click(screen.getByText('three1'));
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('12.5 to 17.0');
  });

  it('a last word that leaves under half a second says so, and the next good tap clears the hint', async () => {
    getTrimStatus.mockImplementation(async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
      status(fullCuts(), {
        ...(o?.includeTimeline
          ? { timeline: { cuts: [1, 2, 3].map((n) => ({ n, words: [
            { word: `tiny${n}`, start: 10 + (n - 1) * 20, end: 10.3 + (n - 1) * 20 },
            { word: `long${n}`, start: 11 + (n - 1) * 20, end: 16 + (n - 1) * 20 },
          ] })) } }
          : {}),
      }),
    );
    render(<ClipCutTrimControls {...baseProps()} />);
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    await waitFor(() => expect(screen.queryByText('Loading words...')).not.toBeInTheDocument());
    fireEvent.click(screen.getByText('tiny1'));
    fireEvent.click(screen.getByText('tiny1')); // 0.3 s kept
    expect(screen.getByText('A cut must be at least half a second')).toBeInTheDocument();
    fireEvent.click(screen.getByText('long1'));
    expect(screen.queryByText('A cut must be at least half a second')).not.toBeInTheDocument();
  });
});

describe('N2: tap rules', () => {
  it('Remove clears that cut\'s open pick, so the other cuts take taps again', async () => {
    await openPanel();
    fireEvent.click(screen.getByText('two2'));
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(screen.getByText('two1'));
    fireEvent.click(screen.getByText('three1'));
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('12.5 to 17.0');
  });

  it('a first tap past the current end reopens the end to the original end', async () => {
    await openPanel();
    for (let i = 0; i < 40; i++) fireEvent.click(inCard(1, /Cut 1 end earlier/)!); // 10.0 to 16.0
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('10.0 to 16.0');
    fireEvent.click(screen.getByText('four1')); // starts at 17.5
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('17.5 to 20.0');
  });
});
