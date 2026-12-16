// Caption saves carry the rev the editor last saw. A 409 means another save or a
// trim got there first: re-send once on the same trim state, else reseed.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn(), success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      const drag = p.onCaptionPositionChange as (pos: { x: number; y: number }) => void;
      return <button data-testid="drag" onClick={() => drag({ x: 0.4, y: 0.6 })} />;
    }),
  };
});
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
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
    captionRev: 5, sourceRanges: [{ start: 0, end: 20 }],
    captionConfig: {},
    ...over,
  } as unknown as VideoClip;
}
const conflict = (clip: VideoClip) => ({
  response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT', message: 'Captions changed' }, data: { clip } } },
});
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

async function open(onClose: () => void = () => {}) {
  const view = render(<ClipEditorModal open onClose={onClose} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
  await waitFor(() => expect(typoInputs().length).toBe(2));
  await waitFor(() => expect(typoInputs()[0].disabled).toBe(false));
  return view;
}

beforeEach(() => {
  [getCaptions, getClip, updateClip, trimApi, getTrimStatus, resetTrim, toastWarning].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  getClip.mockResolvedValue({ data: { clip: makeClip() } });
});

describe('caption saves and the caption rev', () => {
  it('saves send the last captionRev', async () => {
    updateClip
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 6 }) } })
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 7 }) } });
    await open();
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await sleep(700);
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(updateClip.mock.calls[0][2]).toMatchObject({ expectedCaptionRev: 5 });
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE' } });
    await sleep(700);
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(updateClip.mock.calls[1][2]).toMatchObject({ expectedCaptionRev: 6 });
  });

  it('a 409 with the same trim state re-sends once', async () => {
    updateClip
      .mockRejectedValueOnce(conflict(makeClip({ captionRev: 8 })))
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 9 }) } });
    await open();
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await sleep(700);
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(2));
    expect(updateClip.mock.calls[1][2]).toMatchObject({
      expectedCaptionRev: 8,
      segmentOverrides: [{ index: 0, text: 'line ZERO' }],
    });
    await sleep(50);
    expect(updateClip).toHaveBeenCalledTimes(2);
  });

  it('a second 409 reseeds from the fresh clip and toasts instead of looping', async () => {
    const fresh = makeClip({ captionRev: 8, captionConfig: { segmentOverrides: [{ index: 1, text: 'THEIR fix' }] } });
    updateClip.mockRejectedValueOnce(conflict(fresh)).mockRejectedValueOnce(conflict(fresh));
    await open();
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await sleep(700);
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(typoInputs().map((i) => i.value)).toEqual(['line zero', 'THEIR fix']));
    expect(toastWarning).toHaveBeenCalledTimes(1);
    await sleep(50);
    expect(updateClip).toHaveBeenCalledTimes(2);
  });

  it('a 409 after a trim drops typo fixes, keeps the drag, reloads the list', async () => {
    const trimmed = makeClip({
      captionRev: 9,
      startTime: 2,
      sourceRanges: [{ start: 2, end: 20 }],
      trimmedUrl: 'https://x/trimmed.mp4',
      captionConfig: { segmentOverrides: [{ index: 0, text: 'REMAPPED' }] },
    });
    updateClip
      .mockRejectedValueOnce(conflict(trimmed))
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 10 }) } });
    await open();
    const capsBefore = getCaptions.mock.calls.length;
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    fireEvent.click(screen.getByTestId('drag'));
    await sleep(700);
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(2));
    const resent = updateClip.mock.calls[1][2];
    expect(resent).toMatchObject({ expectedCaptionRev: 9, captionPositionXY: { x: 0.4, y: 0.6 } });
    expect(resent.segmentOverrides).toBeUndefined();
    expect(toastWarning).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(getCaptions.mock.calls.length).toBeGreaterThan(capsBefore));
    await waitFor(() => expect(typoInputs()[0].value).toBe('REMAPPED'));
  });

  it('a 409 that arrives after the modal closed still re-sends once with the new rev', async () => {
    let reject!: (e: unknown) => void;
    updateClip
      .mockImplementationOnce(() => new Promise((_res, rej) => { reject = rej; }))
      .mockResolvedValueOnce({ data: { clip: makeClip({ captionRev: 9 }) } });
    const onClose = vi.fn();
    const view = await open(onClose);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await sleep(700);
    expect(updateClip).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalled();
    view.unmount(); // the parent dropped the modal
    await act(async () => { reject(conflict(makeClip({ captionRev: 8 }))); await new Promise((r) => setTimeout(r, 20)); });
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(updateClip.mock.calls[1][2]).toMatchObject({ expectedCaptionRev: 8, segmentOverrides: [{ index: 0, text: 'line ZERO' }] });
  });
});
