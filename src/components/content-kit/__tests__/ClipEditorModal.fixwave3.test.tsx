import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act, fireEvent } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const cutProps = vi.hoisted(() => ({ current: null as null | Record<string, (...a: unknown[]) => void> }));
const postProps = vi.hoisted(() => ({ current: {} as { beforeSubmit?: () => Promise<unknown> } }));
const toastWarning = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: toastError, success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return { VideoPlayer: R.forwardRef((_p: Record<string, unknown>, ref: React.Ref<unknown>) => { R.useImperativeHandle(ref, () => ({ seekTo: () => {} })); return <div />; }) };
});
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
vi.mock('../ClipCutTrimControls', () => ({ ClipCutTrimControls: (p: Record<string, (...a: unknown[]) => void>) => { cutProps.current = p; return null; } }));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({
  VisualPostActions: (p: { beforeSubmit?: () => Promise<unknown> }) => { postProps.current = p; return null; },
}));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const r = (start: number, end: number) => ({ start, end });
const base = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
};
const typoInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const oldList = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line one' }, { start: 10, end: 14, text: 'line two' }];
const newList = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line two' }];
const preTrim = { ...base, captionConfig: {}, captionRev: 3, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)] } as unknown as VideoClip;
const postTrim = {
  ...base, captionConfig: {}, captionRev: 4, sourceRanges: [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }],
  originalSourceRanges: [r(10, 20), r(30, 40), r(50, 60)], trimmedUrl: 'https://x/trim-2.mp4', duration: 20,
} as unknown as VideoClip;
const oldListFixAfter = (from: number) =>
  updateClip.mock.calls.slice(from).map((c) => c[2]).filter((b) => Array.isArray(b.segmentOverrides) && b.segmentOverrides.length > 0 && b.expectedCaptionRev === 4);

describe('R2: a typo save that fails on the network after a cut trim landed', () => {
  beforeEach(() => {
    getCaptions.mockReset().mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    getClip.mockReset().mockResolvedValueOnce({ data: { clip: preTrim } }).mockResolvedValue({ data: { clip: postTrim } });
    toastWarning.mockReset();
    toastError.mockReset();
  });

  it('is not re-queued and re-sent onto the new list with the new rev', async () => {
    let rejectFirst!: (e: unknown) => void;
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ data: { clip: { ...postTrim, captionRev: 5 } } });
    render(<ClipEditorModal open onClose={() => {}} clip={preTrim} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    await waitFor(() => expect(typoInputs()[2].disabled).toBe(false));
    fireEvent.change(typoInputs()[2], { target: { value: 'line TWO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    act(() => cutProps.current!.onTrimStart());
    act(() => cutProps.current!.onTrimApplied({ url: 'https://x/trim-2.mp4', thumbnailUrl: null }, { startTime: 10, endTime: 60 }));
    await waitFor(() => expect(getClip).toHaveBeenCalledTimes(2));
    await act(async () => {});
    // The hung save now fails on the network: it is re-queued and retried after 2 s.
    await act(async () => { rejectFirst(new Error('Network Error')); });
    await act(async () => { await new Promise((res) => setTimeout(res, 2300)); });
    // Force a flush too (Post now): nothing old-list may go out with rev 4.
    await act(async () => { await postProps.current.beforeSubmit!().then(() => {}, () => {}); });
    // Pins handleTrimApplied's explicit "overrides: undefined": it wins the re-merge of a failed send.
    expect(oldListFixAfter(1)).toEqual([]);
  }, 8000);
});

describe('R3: a typo fix waiting behind one that hits the trim-differs 409', () => {
  beforeEach(() => {
    getCaptions.mockReset().mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    getClip.mockReset().mockResolvedValueOnce({ data: { clip: preTrim } }).mockResolvedValue({ data: { clip: postTrim } });
    toastWarning.mockReset();
    toastError.mockReset();
  });

  it('is dropped, not sent onto the new list with the new rev, and the toast counts it', async () => {
    let rejectFirst!: (e: unknown) => void;
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ data: { clip: { ...postTrim, captionRev: 5 } } });
    render(<ClipEditorModal open onClose={() => {}} clip={preTrim} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    await waitFor(() => expect(typoInputs()[2].disabled).toBe(false));
    fireEvent.change(typoInputs()[2], { target: { value: 'line TWO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE' } });
    await act(async () => {
      rejectFirst({ response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip: postTrim } } } });
    });
    await act(async () => { await new Promise((res) => setTimeout(res, 900)); });
    expect(toastWarning).toHaveBeenCalledTimes(1);
    // One edit waited (line 1); the in-flight fix on line 2 is not counted again.
    expect(toastWarning).toHaveBeenCalledWith(expect.stringMatching(/typo fixes were removed \(1 waiting fix was dropped too\)/i));
    expect(oldListFixAfter(1)).toEqual([]);
  }, 8000);
});

describe('S3: a second 409 while another save waits', () => {
  const list = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line one' }];
  const makeClip = (over: Partial<VideoClip> = {}) => ({ ...base, captionConfig: {}, captionRev: 3, sourceRanges: null, ...over }) as unknown as VideoClip;
  beforeEach(() => {
    postProps.current = {};
    toastWarning.mockReset();
    toastError.mockReset();
    getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
    getClip.mockReset().mockResolvedValue({ data: { clip: makeClip() } });
  });

  it('stops the post, and the waiting save is not sent over the latest version', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    await waitFor(() => expect(typoInputs()[0].disabled).toBe(false));
    let rejectX!: (e: unknown) => void;
    const fresh = makeClip({ captionRev: 7, captionConfig: { segmentOverrides: [{ index: 1, text: 'OTHER TAB' }] } as VideoClip['captionConfig'] });
    const conflict = { response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip: fresh } } } };
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectX = rej; }))
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue({ data: { clip: { captionRev: 8 } } });
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE!' } });
    let caught: unknown = 'pending';
    const p = postProps.current.beforeSubmit!().then(() => { caught = 'resolved'; }, (e: unknown) => { caught = e; });
    await act(async () => { rejectX(conflict); });
    await act(async () => { await p; });
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/not saved/i);
    expect((caught as Error).message).toMatch(/nothing was posted/i);
    expect(toastWarning).not.toHaveBeenCalled();
    // Only the two sends that were already out: the waiting one was dropped with the reseed.
    expect(updateClip).toHaveBeenCalledTimes(2);
  });
});
