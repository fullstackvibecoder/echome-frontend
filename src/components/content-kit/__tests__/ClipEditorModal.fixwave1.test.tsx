// Review follow-ups: a save that gives up after the modal closed says so, a 409
// that beats the first trim refetch clears the pending media, and a 400 shows
// plain copy instead of the server's field-path text.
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

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: toastError, success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return <div data-testid="player" data-src={String(p.src)} />;
    }),
  };
});
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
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
    captionRev: 1, sourceRanges: [{ start: 0, end: 20 }], captionConfig: {},
    ...over,
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
const conflict = (clip: VideoClip) => ({
  response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT', message: 'Captions changed' }, data: { clip } } },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [getCaptions, getClip, updateClip, trimApi, getTrimStatus, resetTrim, toastError].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  getClip.mockResolvedValue({ data: { clip: makeClip() } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function openAndType(onClose: () => void = () => {}) {
  const view = render(<ClipEditorModal open onClose={onClose} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
  await advance(10);
  expect(typoInputs().length).toBe(2);
  fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
  return view;
}

describe('retries that run out after the modal closed', () => {
  it('toasts and releases busy', async () => {
    updateClip.mockRejectedValue(networkError());
    const onClose = vi.fn();
    const view = await openAndType(onClose);
    await advance(650); // first try fails, retrying
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalled();
    view.unmount(); // the parent dropped the modal
    expect(isBusy()).toBe(true);
    await advance(60000); // every retry runs out
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('Your caption change was not saved. Open the clip and try again.');
    expect(isBusy()).toBe(false);
    const calls = updateClip.mock.calls.length;
    await advance(60000);
    expect(updateClip).toHaveBeenCalledTimes(calls);
  });

  it('while the modal is open it keeps the chip with Retry and no toast', async () => {
    updateClip.mockRejectedValue(networkError());
    await openAndType();
    await advance(650 + 2100 + 5100 + 10100);
    expect(updateClip).toHaveBeenCalledTimes(4);
    expect(screen.getByText('Not saved')).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
    expect(isBusy()).toBe(true);
  });
});

describe('plain copy for a rejected save', () => {
  it('a 400 shows fixed text, not the field path', async () => {
    updateClip.mockRejectedValue({ response: { status: 400, data: { error: { code: 'VALIDATION_ERROR', message: 'segmentOverrides.0.text: too long' } } } });
    await openAndType();
    await advance(650);
    expect(toastError).toHaveBeenCalledWith('That change could not be saved. Check the caption and try again.');
    expect(toastError.mock.calls.flat().join(' ')).not.toContain('segmentOverrides');
  });
});

describe('a 409 that beats the first trim refetch', () => {
  it('clears the pending media', async () => {
    const media = { url: 'https://x/new.mp4', thumbnailUrl: null };
    const trimmed = makeClip({ captionRev: 9, startTime: 2, sourceRanges: [{ start: 2, end: 20 }], trimmedUrl: 'https://x/trimmed.mp4' } as Partial<VideoClip>);
    let reject!: (e: unknown) => void;
    updateClip.mockImplementationOnce(() => new Promise((_res, rej) => { reject = rej; }));
    updateClip.mockResolvedValue({ data: { clip: makeClip({ captionRev: 10 }) } });
    await openAndType();
    await advance(650); // the save is on the wire
    expect(updateClip).toHaveBeenCalledTimes(1);
    // The trim lands, and its refetch is still out.
    getClip.mockReset().mockImplementation(() => new Promise(() => {}));
    trimApi.mockResolvedValueOnce({});
    getTrimStatus.mockResolvedValue({ data: { trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20, media } });
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await advance(4000);
    expect(screen.getByTestId('player').getAttribute('data-src')).toBe(media.url);
    // The older save now 409s with the trimmed clip.
    await act(async () => { reject(conflict(trimmed)); await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByTestId('player').getAttribute('data-src')).toBe('https://x/trimmed.mp4');
  });
});
