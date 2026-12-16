// Fix wave 2: busy released after an open run-out then close, non-caption saves leave the
// rev alone, the open GET never lands over newer local state, retry chips reset on every
// terminal outcome, a dropped queued fix says so, and the second 409 reseeds placement.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: toastError, success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      const drag = p.onCaptionPositionChange as (pos: { x: number; y: number }) => void;
      return <button data-testid="player" data-pos={JSON.stringify(p.captionPositionXY ?? null)} onClick={() => drag({ x: 0.4, y: 0.6 })} />;
    }),
  };
});
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({
  CaptionStylePopover: ({ onChange }: { onChange?: (s: string) => void }) => (
    <button data-testid="style" onClick={() => onChange?.('bold')} />
  ),
}));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import { isBusy } from '@/lib/deploy-version';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const list = [
  { start: 0, end: 4, text: 'line zero' },
  { start: 5, end: 9, text: 'line one' },
];
function makeClip(over: Partial<VideoClip> = {}): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionRev: 5, sourceRanges: [{ start: 0, end: 20 }], captionConfig: {},
    ...over,
  } as unknown as VideoClip;
}
const trimmedElsewhere = () =>
  makeClip({
    captionRev: 6, startTime: 3, sourceRanges: [{ start: 3, end: 20 }], trimmedUrl: 'https://x/trim.mp4',
    captionConfig: { segmentOverrides: [{ index: 0, text: 'REMAPPED' }] },
  });
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
const conflict = (clip: VideoClip) => ({
  response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip } } },
});
const status = (code: number) => ({ response: { status: code, data: { error: { message: 'x' } } } });
const open = (onClose: () => void = () => {}) =>
  render(<ClipEditorModal open onClose={onClose} clip={makeClip()} uploadId="u1" onExport={() => {}} />);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [getCaptions, getClip, updateClip, trimApi, getTrimStatus, resetTrim, toastError, toastWarning].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  getClip.mockResolvedValue({ data: { clip: makeClip() } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('S2: retries ran out while open, then close while still offline', () => {
  it('toasts once and releases busy', async () => {
    updateClip.mockRejectedValue(networkError());
    const view = open();
    await advance(10);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(650 + 2100 + 5100 + 10100);
    expect(updateClip).toHaveBeenCalledTimes(4);
    expect(screen.getByText('Not saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    view.unmount();
    await advance(60000);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('Your caption change was not saved. Open the clip and try again.');
    expect(isBusy()).toBe(false);
  });

  it('a 400 that ends a run after the chip showed, with the editor closed, releases busy', async () => {
    updateClip
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockRejectedValue(status(400));
    const view = open();
    await advance(10);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(650 + 2100 + 5100 + 10100);
    expect(screen.getByText('Not saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    view.unmount();
    await advance(1000);
    expect(isBusy()).toBe(false);
  });
});

describe('S1: saves without caption keys leave the rev and trim state alone', () => {
  it('a style save carrying a newer rev and trim: the next typo save sends the old rev and the 409 path runs', async () => {
    const onClipUpdated = vi.fn();
    updateClip.mockImplementation((_u: string, _c: string, body: Record<string, unknown>) => {
      if ('captionStyle' in body) return Promise.resolve({ data: { clip: trimmedElsewhere() } });
      if (body.expectedCaptionRev === 6) return Promise.resolve({ data: { clip: makeClip({ captionRev: 7 }) } });
      return Promise.reject(conflict(trimmedElsewhere()));
    });
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} onClipUpdated={onClipUpdated} />);
    await advance(10);
    fireEvent.click(screen.getByTestId('style'));
    await advance(100);
    expect(onClipUpdated).toHaveBeenCalledWith(expect.objectContaining({ captionRev: 6 }));
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE fixed' } });
    await advance(700);
    const captionSaves = updateClip.mock.calls.filter((c) => 'segmentOverrides' in (c[2] as object));
    expect(captionSaves.length).toBe(1);
    expect(captionSaves[0][2]).toMatchObject({ expectedCaptionRev: 5 });
    expect(toastWarning).toHaveBeenCalledWith(
      'This clip was trimmed, so your typo fixes were removed. Your caption position and size were kept.',
    );
    // Nothing was written against the old indexes.
    expect(captionSaves.some((c) => (c[2] as { expectedCaptionRev?: number }).expectedCaptionRev === 6)).toBe(false);
  });
});

describe('N1: the open GET never lands over newer local state', () => {
  it('skips a clip whose rev is lower than the one a save already returned', async () => {
    let land!: (v: unknown) => void;
    getClip.mockReturnValue(new Promise((r) => { land = r; }));
    updateClip
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 6, captionConfig: { positionXY: { x: 0.4, y: 0.6 } } }) } })
      .mockResolvedValue({ data: { clip: makeClip({ captionRev: 7 }) } });
    open();
    await advance(10);
    fireEvent.click(screen.getByTestId('player'));
    await advance(700);
    await act(async () => { land({ data: { clip: makeClip({ captionRev: 5 }) } }); await vi.advanceTimersByTimeAsync(10); });
    expect(screen.getByTestId('player').getAttribute('data-pos')).toBe(JSON.stringify({ x: 0.4, y: 0.6 }));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(700);
    expect(updateClip.mock.calls[1][2]).toMatchObject({ expectedCaptionRev: 6 });
    expect(updateClip).toHaveBeenCalledTimes(2);
  });

  it('Retry after a failed load does not reseed the list over a typo fix that is still pending', async () => {
    getClip.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: { clip: makeClip() } });
    updateClip.mockResolvedValue({ data: { clip: makeClip({ captionRev: 6 }) } });
    open();
    await advance(10);
    expect(screen.getByText(/couldn.t load the latest version/i)).toBeTruthy();
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await advance(10);
    expect(typoInputs()[0].value).toBe('line ZERO');
    await advance(700);
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(updateClip.mock.calls[0][2]).toMatchObject({ segmentOverrides: [{ index: 0, text: 'line ZERO' }] });
  });
});

describe('N2: the retry chip resets on every terminal outcome', () => {
  const failOnceThen = async (second: unknown) => {
    updateClip.mockRejectedValueOnce(networkError()).mockRejectedValue(second);
    open();
    await advance(10);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(650);
    expect(screen.getByText('Not saved, retrying...')).toBeTruthy();
    await advance(2100);
  };

  it('a 409 trim-differs with nothing left', async () => {
    await failOnceThen(conflict(trimmedElsewhere()));
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('a second 409', async () => {
    await failOnceThen(conflict(makeClip({ captionRev: 6 })));
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('a 400', async () => {
    await failOnceThen(status(400));
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('a 404', async () => {
    await failOnceThen(status(404));
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
  });

  it('a trim landing drops a typo fix queued for retry and says so', async () => {
    updateClip.mockRejectedValue(networkError());
    trimApi.mockResolvedValue({});
    getTrimStatus.mockResolvedValue({
      data: { trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20, media: { url: 'https://x/new.mp4', thumbnailUrl: null } },
    });
    getClip.mockResolvedValue({ data: { clip: makeClip() } });
    open();
    await advance(10);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(650);
    expect(screen.getByText('Not saved, retrying...')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await advance(5000);
    expect(toastWarning).toHaveBeenCalledWith(
      'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.',
    );
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(isBusy()).toBe(false);
  });
});

describe('N3: the second 409 reseeds position and size', () => {
  it('shows the other writer position, as the toast says', async () => {
    updateClip.mockRejectedValue(
      conflict(makeClip({ captionRev: 6, captionConfig: { positionXY: { x: 0.1, y: 0.2 } } })),
    );
    open();
    await advance(10);
    fireEvent.click(screen.getByTestId('player')); // drag to 0.4, 0.6
    await advance(700);
    expect(toastWarning).toHaveBeenCalledWith(
      'This clip changed while you were editing, so your last edit was not saved. The latest version is showing.',
    );
    expect(screen.getByTestId('player').getAttribute('data-pos')).toBe(JSON.stringify({ x: 0.1, y: 0.2 }));
  });
});
