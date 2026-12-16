// A failed caption save retries by itself at 2, 5 and 10 seconds, then waits for Retry.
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
    VideoPlayer: R.forwardRef((_p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return <div data-testid="player" />;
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
function makeClip(): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionRev: 1, captionConfig: {},
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const networkError = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
const apiError = (status: number, code: string, message: string) => ({ response: { status, data: { error: { code, message } } } });

async function openAndType() {
  const view = render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
  await advance(10);
  expect(typoInputs().length).toBe(2);
  fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
  return view;
}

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

describe('caption save retry', () => {
  it('retries at 2, 5, 10 s then shows Retry', async () => {
    updateClip.mockRejectedValue(networkError());
    await openAndType();
    await advance(650);
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Not saved, retrying...')).toBeTruthy();
    await advance(1900);
    expect(updateClip).toHaveBeenCalledTimes(1);
    await advance(150);
    expect(updateClip).toHaveBeenCalledTimes(2);
    await advance(4800);
    expect(updateClip).toHaveBeenCalledTimes(2);
    await advance(150);
    expect(updateClip).toHaveBeenCalledTimes(3);
    await advance(9900);
    expect(updateClip).toHaveBeenCalledTimes(3);
    await advance(150);
    expect(updateClip).toHaveBeenCalledTimes(4);
    // out of automatic tries: a visible state with a Retry button
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(screen.getByText('Not saved')).toBeTruthy();
    await advance(30000);
    expect(updateClip).toHaveBeenCalledTimes(4);
    updateClip.mockResolvedValue({ data: { clip: makeClip() } });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await advance(10);
    expect(updateClip).toHaveBeenCalledTimes(5);
    expect(updateClip.mock.calls[4][2]).toMatchObject({ segmentOverrides: [{ index: 0, text: 'line ZERO' }] });
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(isBusy()).toBe(false);
  });

  it('a 400 is not retried', async () => {
    updateClip.mockRejectedValue(apiError(400, 'VALIDATION_ERROR', 'segmentOverrides: too long'));
    await openAndType();
    await advance(650);
    await advance(30000);
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('That change could not be saved. Check the caption and try again.');
    expect(screen.queryByText('Not saved, retrying...')).toBeNull();
    expect(isBusy()).toBe(false);
  });

  it('a 404 is not retried', async () => {
    updateClip.mockRejectedValue(apiError(404, 'UPDATE_FAILED', 'Clip not found'));
    await openAndType();
    await advance(650);
    await advance(30000);
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('markBusy is held while unsaved', async () => {
    let release!: (v: unknown) => void;
    updateClip.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    expect(isBusy()).toBe(false);
    await openAndType();
    expect(isBusy()).toBe(true); // typed, waiting for the debounce
    await advance(650);
    expect(isBusy()).toBe(true); // on the wire
    await act(async () => { release({ data: { clip: makeClip() } }); await vi.advanceTimersByTimeAsync(10); });
    expect(isBusy()).toBe(false);
  });
});
