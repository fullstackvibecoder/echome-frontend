import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({
  api: { clips: { trim, resetTrim, getTrimStatus } },
}));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn() } }));

import { ClipCutTrimControls } from './ClipCutTrimControls';

// A master of three cuts: 10-20, 30-40 and 50-60 in source seconds (10 s each).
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
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1, cuts,
    ...extra,
  },
});
const fullCuts = () => [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)];
const timeline = () => ({ cuts: [1, 2, 3].map((n) => ({ n, words: words(n) })) });

function makeVideo() {
  const listeners: Record<string, Array<() => void>> = {};
  const el = {
    currentTime: 0,
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    addEventListener: (t: string, f: () => void) => { (listeners[t] ||= []).push(f); },
    removeEventListener: (t: string, f: () => void) => { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
  };
  return { el, listeners };
}

const baseProps = () => ({
  uploadId: 'upload-1',
  clipId: 'clip-1',
  refreshKey: 0,
  isTrimmed: false,
  trimStatus: 'idle' as const,
  videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(),
});

async function open(props = baseProps(), cuts = fullCuts()) {
  getTrimStatus.mockImplementation(async (_u: string, _c: string, opts?: { includeTimeline?: boolean }) =>
    status(cuts, opts?.includeTimeline ? { timeline: timeline() } : {}),
  );
  const utils = render(<ClipCutTrimControls {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
  await waitFor(() => expect(screen.queryByText('Loading words...')).not.toBeInTheDocument());
  return { ...utils, props };
}
const card = (n: number) => screen.getByTestId(`cut-${n}`);
const inCard = (n: number, name: RegExp) => {
  const el = card(n).querySelector<HTMLButtonElement>(`button[aria-label="${name.source}"]`);
  return el;
};
const btn = (name: RegExp) => screen.getByRole('button', { name });
const apply = () => screen.getByRole('button', { name: /^apply cuts$/i });

describe('ClipCutTrimControls', () => {
  beforeEach(() => {
    trim.mockReset().mockResolvedValue({ success: true, data: { clipId: 'clip-1', trimStatus: 'processing' } });
    resetTrim.mockReset().mockResolvedValue({ success: true, data: { clipId: 'clip-1', trimStatus: 'processing' } });
    getTrimStatus.mockReset();
    toastWarning.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('shows nothing when per-cut trim is off for this user', async () => {
    getTrimStatus.mockResolvedValue(status(fullCuts(), { rangeTrim: false }));
    const { container } = render(<ClipCutTrimControls {...baseProps()} />);
    await waitFor(() => expect(getTrimStatus).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the server does not say rangeTrim', async () => {
    getTrimStatus.mockResolvedValue(status(fullCuts(), { rangeTrim: undefined }));
    const { container } = render(<ClipCutTrimControls {...baseProps()} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it('opens with the words of every cut and says the full original cuts are playing', async () => {
    await open();
    expect(screen.getByText('Playing the full original cuts while you adjust')).toBeInTheDocument();
    expect(screen.getByText('two2')).toBeInTheDocument();
    expect(getTrimStatus).toHaveBeenCalledWith('upload-1', 'clip-1', { includeTimeline: true });
  });

  it('tells the modal when the panel opens and closes', async () => {
    const onOpenChange = vi.fn();
    await open({ ...baseProps(), onOpenChange } as ReturnType<typeof baseProps>);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(btn(/^done$/i));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('Apply sends every cut in play order', async () => {
    await open();
    // Shorten cut 2 by a nudge, so there is a change to send.
    fireEvent.click(inCard(2, /Cut 2 start later/)!);
    fireEvent.click(apply());
    await waitFor(() => expect(trim).toHaveBeenCalledTimes(1));
    expect(trim).toHaveBeenCalledWith('upload-1', 'clip-1', {
      cuts: [{ start: 10, end: 20 }, { start: 30.1, end: 40 }, { start: 50, end: 60 }],
    });
  });

  it('Apply stays off until something changed', async () => {
    await open();
    expect(apply()).toBeDisabled();
    fireEvent.click(inCard(1, /Cut 1 end earlier/)!);
    expect(apply()).not.toBeDisabled();
    fireEvent.click(inCard(1, /Cut 1 end later/)!);
    expect(apply()).toBeDisabled();
  });

  it('cuts cannot leave their original bounds or go under 0.5 s', async () => {
    await open();
    // Growing past the original start or end does nothing.
    fireEvent.click(inCard(1, /Cut 1 start earlier/)!);
    fireEvent.click(inCard(1, /Cut 1 end later/)!);
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('10.0 to 20.0');
    // Shrinking from both sides stops at half a second.
    for (let i = 0; i < 120; i++) fireEvent.click(inCard(1, /Cut 1 start later/)!);
    for (let i = 0; i < 120; i++) fireEvent.click(inCard(1, /Cut 1 end earlier/)!);
    const text = screen.getByTestId('cut-1-range').textContent ?? '';
    const [a, b] = text.match(/[\d.]+/g)!.map(Number);
    expect(b - a).toBeGreaterThanOrEqual(0.5 - 1e-9);
    expect(b - a).toBeLessThan(0.7);
    expect(a).toBeGreaterThanOrEqual(10);
    expect(b).toBeLessThanOrEqual(20);
  });

  it('two taps set the first and the last kept word', async () => {
    await open();
    fireEvent.click(screen.getByText('two2')); // starts at 35 - 20 + ... cut 2 base is 30: two2 starts at 32.5
    fireEvent.click(screen.getByText('three2')); // ends at 35 + 2 = 37
    expect(screen.getByTestId('cut-2-range')).toHaveTextContent('32.5 to 37.0');
    fireEvent.click(apply());
    await waitFor(() => expect(trim).toHaveBeenCalled());
    expect(trim.mock.calls[0][2]).toEqual({ cuts: [{ start: 10, end: 20 }, { start: 32.5, end: 37 }, { start: 50, end: 60 }] });
  });

  it('a second tap on an earlier word starts the pick again', async () => {
    await open();
    fireEvent.click(screen.getByText('three2'));
    fireEvent.click(screen.getByText('one2'));
    fireEvent.click(screen.getByText('two2'));
    expect(screen.getByTestId('cut-2-range')).toHaveTextContent('30.0 to 34.5');
  });

  it('Play cut seeks the master to the cut', async () => {
    const { el } = makeVideo();
    const props = { ...baseProps(), videoRef: { current: el as unknown as HTMLVideoElement } };
    await open(props);
    // Cut 3 starts after two 10 s cuts in the master; kept from its original start.
    fireEvent.click(inCard(3, /Play cut 3/)!);
    expect(el.currentTime).toBe(20);
    expect(el.play).toHaveBeenCalled();
    // After a nudge the play starts at the new edge: +0.1 s into the cut.
    fireEvent.click(inCard(3, /Cut 3 start later/)!);
    fireEvent.click(inCard(3, /Play cut 3/)!);
    expect(el.currentTime).toBeCloseTo(20.1, 5);
  });

  it('Play cut stops at the end of the cut', async () => {
    const { el, listeners } = makeVideo();
    const props = { ...baseProps(), videoRef: { current: el as unknown as HTMLVideoElement } };
    await open(props);
    fireEvent.click(inCard(2, /Play cut 2/)!); // master 10 to 20
    el.currentTime = 19;
    listeners.timeupdate?.forEach((f) => f());
    expect(el.pause).not.toHaveBeenCalled();
    el.currentTime = 20.05;
    listeners.timeupdate?.forEach((f) => f());
    expect(el.pause).toHaveBeenCalled();
  });

  it('Remove sends {removed: true} for that cut and keeps the others', async () => {
    await open();
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(apply());
    await waitFor(() => expect(trim).toHaveBeenCalled());
    expect(trim.mock.calls[0][2]).toEqual({ cuts: [{ start: 10, end: 20 }, { removed: true }, { start: 50, end: 60 }] });
  });

  it('the last kept cut cannot be removed', async () => {
    await open();
    fireEvent.click(inCard(1, /Remove cut 1/)!);
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    expect(inCard(3, /Remove cut 3/)).toBeDisabled();
    expect(screen.getByText('A clip needs at least one cut')).toBeInTheDocument();
  });

  it('Bring back on a pending removal restores the bounds the cut had just before Remove', async () => {
    await open();
    fireEvent.click(inCard(2, /Cut 2 start later/)!);
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(inCard(2, /Bring back cut 2/)!);
    expect(screen.getByTestId('cut-2-range')).toHaveTextContent('30.1 to 40.0');
    fireEvent.click(apply());
    await waitFor(() => expect(trim).toHaveBeenCalled());
    expect(trim.mock.calls[0][2]).toEqual({ cuts: [{ start: 10, end: 20 }, { start: 30.1, end: 40 }, { start: 50, end: 60 }] });
  });

  it('Remove then Bring back on an untouched cut leaves nothing to apply', async () => {
    await open();
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(inCard(2, /Bring back cut 2/)!);
    expect(screen.getByTestId('cut-2-range')).toHaveTextContent('30.0 to 40.0');
    expect(apply()).toBeDisabled();
  });

  it('a tap in another cut is ignored while a first word is picked', async () => {
    await open();
    fireEvent.click(screen.getByText('two1')); // cut 1 start moves to 12.5, waiting for the last word
    fireEvent.click(screen.getByText('three2')); // outside the cut being edited: ignored
    expect(screen.getByTestId('cut-2-range')).toHaveTextContent('30.0 to 40.0');
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('12.5 to 20.0');
    fireEvent.click(screen.getByText('three1')); // still finishes cut 1
    expect(screen.getByTestId('cut-1-range')).toHaveTextContent('12.5 to 17.0');
  });

  it('a first tap past the cut\'s current end never leaves the start after the end', async () => {
    await open();
    for (let i = 0; i < 40; i++) fireEvent.click(inCard(1, /Cut 1 end earlier/)!); // end 16.0
    fireEvent.click(screen.getByText('four1')); // starts at 17.5, past the end
    const [a, b] = (screen.getByTestId('cut-1-range').textContent ?? '').match(/[\d.]+/g)!.map(Number);
    expect(b).toBeGreaterThan(a);
  });

  it('the removal notice shows before Apply, and the dropped-fix toast after', async () => {
    await open();
    expect(screen.queryByText(/captions and typo fixes go with it/i)).not.toBeInTheDocument();
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    expect(
      screen.getByText("When you press Apply, this cut's captions and typo fixes go with it. Bring back or Reset restores the cut, not its typo fixes."),
    ).toBeInTheDocument();
    vi.useFakeTimers();
    getTrimStatus.mockResolvedValue(
      status([cut(1, 10, 20), cut(2, 30, 40, true), cut(3, 50, 60)], { trimNotes: ['cut_fixes_dropped:2'], isTrimmed: true }),
    );
    fireEvent.click(apply());
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toastWarning).toHaveBeenCalledWith('2 typo fixes were on the removed cut and were deleted.');
    // After: the cut stays listed as removed, with what happened said plainly.
    expect(
      screen.getByText('Removed. Its typo fixes were deleted. Bring back restores the cut and its captions, not its typo fixes.'),
    ).toBeInTheDocument();
  });

  it('a removed cut can be brought back, and says its typo fixes are not restored', async () => {
    await open(baseProps(), [cut(1, 10, 20), cut(2, 30, 40, true), cut(3, 50, 60)]);
    expect(screen.getByText(/typo fixes were deleted/i)).toBeInTheDocument();
    fireEvent.click(inCard(2, /Bring back cut 2/)!);
    expect(screen.getByText(/comes back when you press apply/i)).toBeInTheDocument();
    expect(screen.getByText(/typo fixes are not restored/i)).toBeInTheDocument();
    fireEvent.click(apply());
    await waitFor(() => expect(trim).toHaveBeenCalled());
    expect(trim.mock.calls[0][2]).toEqual({ cuts: [{ start: 10, end: 20 }, { start: 30, end: 40 }, { start: 50, end: 60 }] });
  });

  it('a 2-cut master with one cut removed keeps the cuts editor, and Remove stays off for the last cut', async () => {
    await open(baseProps(), [cut(1, 10, 20, true), cut(2, 30, 40)]);
    expect(screen.getByTestId('cut-1')).toBeInTheDocument();
    expect(inCard(2, /Remove cut 2/)).toBeDisabled();
  });

  it('the clip must stay at least 3 seconds', async () => {
    await open();
    fireEvent.click(inCard(1, /Remove cut 1/)!);
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    // Cut 3 alone is 10 s: fine. Shorten it under 3 s.
    for (let i = 0; i < 80; i++) fireEvent.click(inCard(3, /Cut 3 end earlier/)!);
    expect(screen.getByText('The clip would be under 3 seconds.')).toBeInTheDocument();
    expect(apply()).toBeDisabled();
  });

  it('Reset all calls reset, and only shows once the clip is trimmed', async () => {
    getTrimStatus.mockImplementation(async () => status(fullCuts(), { isTrimmed: true }));
    render(<ClipCutTrimControls {...baseProps()} isTrimmed />);
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    fireEvent.click(await screen.findByRole('button', { name: /reset all/i }));
    await waitFor(() => expect(resetTrim).toHaveBeenCalledWith('upload-1', 'clip-1'));
  });

  it('hides Reset all on an untouched clip', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /reset all/i })).not.toBeInTheDocument();
  });

  it('tells the modal when a trim starts, lands and fails', async () => {
    const props = { ...baseProps(), onTrimStart: vi.fn(), onTrimFailed: vi.fn() };
    trim.mockRejectedValueOnce({ response: { status: 400, data: { error: { code: 'OUT_OF_RANGE', index: 1 } } } });
    await open(props as ReturnType<typeof baseProps>);
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    fireEvent.click(apply());
    await waitFor(() => expect(props.onTrimFailed).toHaveBeenCalled());
    expect(props.onTrimStart).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cut 2 can only get shorter, inside its original part.')).toBeInTheDocument();
  });

  it('lands: the modal gets the new media and bounds', async () => {
    const props = baseProps();
    await open(props);
    fireEvent.click(inCard(2, /Remove cut 2/)!);
    vi.useFakeTimers();
    getTrimStatus.mockResolvedValue(
      status([cut(1, 10, 20), cut(2, 30, 40, true), cut(3, 50, 60)], {
        isTrimmed: true, startTime: 10, endTime: 60, media: { url: 'new.mp4', thumbnailUrl: 't.jpg' },
      }),
    );
    fireEvent.click(apply());
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(props.onTrimApplied).toHaveBeenCalledWith({ url: 'new.mp4', thumbnailUrl: 't.jpg' }, { startTime: 10, endTime: 60 });
  });
});
