// Fix wave 4: the trim-drop count (P2a), a fix lost on the network after a trim landed (P3),
// and one message when the editor closes mid-post with the retries used up (N10).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act, fireEvent, screen } from '@testing-library/react';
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
const conflict = (clip: VideoClip) => ({ response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip } } } });
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
const oldListFixAfter = (from: number) =>
  updateClip.mock.calls.slice(from).map((c) => c[2]).filter((b) => Array.isArray(b.segmentOverrides) && b.segmentOverrides.length > 0 && b.expectedCaptionRev === 4);

describe('P2a: the trim-drop toast counts only the fixes that were waiting', () => {
  // Two typo fixes already saved on the server, before this session.
  const savedFixes = [{ index: 0, text: 'line ZERO saved' }, { index: 1, text: 'line one saved' }];
  const preTrim = { ...base, captionConfig: { segmentOverrides: savedFixes }, captionRev: 3, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)] } as unknown as VideoClip;
  // A trim elsewhere removed cut 2 and remapped the saved fixes (only index 0 survives).
  const postTrim = {
    ...base, captionConfig: { segmentOverrides: [{ index: 0, text: 'line ZERO saved' }] }, captionRev: 4,
    sourceRanges: [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }],
    originalSourceRanges: [r(10, 20), r(30, 40), r(50, 60)], trimmedUrl: 'https://x/trim-2.mp4', duration: 20,
  } as unknown as VideoClip;
  beforeEach(() => {
    postProps.current = {};
    getCaptions.mockReset().mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    getClip.mockReset().mockResolvedValue({ data: { clip: preTrim } });
    toastWarning.mockReset();
    toastError.mockReset();
  });

  it('one edit waiting behind a sent fix is counted as 1, not as every fix on the clip', async () => {
    let rejectFirst!: (e: unknown) => void;
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ data: { clip: { ...postTrim, captionRev: 5 } } });
    render(<ClipEditorModal open onClose={() => {}} clip={preTrim} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    await waitFor(() => expect(typoInputs()[2].disabled).toBe(false));
    // One new fix goes out; the list it sends holds 3 (the 2 saved ones plus this one).
    fireEvent.change(typoInputs()[2], { target: { value: 'line TWO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    // While it is out, one more edit waits (that list holds 3 too).
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE new' } });
    await act(async () => { rejectFirst(conflict(postTrim)); });
    await act(async () => { await sleep(900); });
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledWith(expect.stringMatching(/typo fixes were removed \(1 waiting fix was dropped too\)/));
    expect(oldListFixAfter(1)).toEqual([]);
  }, 8000);

  it('with no typo fix in flight (a position reset was out), the count has no "too", and the post stops with that one message', async () => {
    const pre = { ...preTrim, captionConfig: { positionXY: { x: 0.3, y: 0.5 } } } as unknown as VideoClip;
    const post = { ...postTrim, captionConfig: { positionXY: { x: 0.3, y: 0.5 } } } as unknown as VideoClip;
    getClip.mockReset().mockResolvedValue({ data: { clip: pre } });
    let rejectFirst!: (e: unknown) => void;
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ data: { clip: { ...post, captionRev: 5 } } });
    render(<ClipEditorModal open onClose={() => {}} clip={pre} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    await waitFor(() => expect(typoInputs()[2].disabled).toBe(false));
    fireEvent.click(await screen.findByText('Reset position'));
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(updateClip.mock.calls[0][2].segmentOverrides).toBeUndefined();
    fireEvent.change(typoInputs()[2], { target: { value: 'line TWO' } });
    let caught: unknown = 'pending';
    const p = postProps.current.beforeSubmit!().then(() => { caught = 'resolved'; }, (e: unknown) => { caught = e; });
    await act(async () => { rejectFirst(conflict(post)); });
    await act(async () => { await p; });
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/typo fixes were removed \(1 waiting fix was dropped\)/);
    expect(message).not.toMatch(/too/);
    expect(message).toMatch(/nothing was posted/i);
    expect(toastWarning).not.toHaveBeenCalled();
    // The position reset went again; no typo fix went with the new rev.
    expect(updateClip.mock.calls.slice(1).some((c) => Array.isArray(c[2].segmentOverrides))).toBe(false);
  }, 8000);
});

describe('P3: a typo fix on the wire when a trim lands, then lost on the network', () => {
  const preTrim = { ...base, captionConfig: {}, captionRev: 3, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)] } as unknown as VideoClip;
  const postTrim = {
    ...base, captionConfig: {}, captionRev: 4, sourceRanges: [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }],
    originalSourceRanges: [r(10, 20), r(30, 40), r(50, 60)], trimmedUrl: 'https://x/trim-2.mp4', duration: 20,
  } as unknown as VideoClip;
  beforeEach(() => {
    postProps.current = {};
    getCaptions.mockReset().mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    getClip.mockReset().mockResolvedValueOnce({ data: { clip: preTrim } }).mockResolvedValue({ data: { clip: postTrim } });
    toastWarning.mockReset();
    toastError.mockReset();
  });

  async function hangFixThenTrim() {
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
    return (e: unknown) => rejectFirst(e);
  }

  it('R2b: Post now stops with one message that says the fix was dropped and nothing was posted, and the chip clears', async () => {
    const failHung = await hangFixThenTrim();
    let caught: unknown = 'pending';
    const p = postProps.current.beforeSubmit!().then(() => { caught = 'resolved'; }, (e: unknown) => { caught = e; });
    await act(async () => { failHung(new Error('Network Error')); });
    await act(async () => { await p; });
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/caption fix you just made was dropped because the clip was trimmed.*nothing was posted/i);
    expect(toastWarning).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(screen.queryByText(/retrying/i)).toBeNull();
    await act(async () => { await sleep(2300); });
    // Nothing old-list went out with the new rev, and no retry was left behind.
    expect(oldListFixAfter(1)).toEqual([]);
    expect(updateClip).toHaveBeenCalledTimes(1);
  }, 8000);

  it('without a post, the drop is said once and the chip does not stay on "retrying"', async () => {
    const failHung = await hangFixThenTrim();
    await act(async () => { failHung(new Error('Network Error')); });
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledWith(expect.stringMatching(/caption fix you just made was dropped because the clip was trimmed/i));
    expect(screen.queryByText(/retrying/i)).toBeNull();
    await act(async () => { await sleep(2300); });
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
  }, 8000);
});

describe('N10: the editor closes mid-post with the network retries used up', () => {
  const list = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line one' }];
  const makeClip = () => ({ ...base, captionConfig: {}, captionRev: 3, sourceRanges: null }) as unknown as VideoClip;
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    postProps.current = {};
    toastWarning.mockReset();
    toastError.mockReset();
    getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
    getClip.mockReset().mockResolvedValue({ data: { clip: makeClip() } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('A5: the post rejects with the one network message and the save path shows none of its own', async () => {
    updateClip.mockReset().mockRejectedValue(new Error('Network Error'));
    const view = render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await advance(10);
    expect(typoInputs().length).toBe(2);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    // The debounce save fails (retry in 2 s), then the retry fails (retry in 5 s).
    await advance(650);
    await advance(2100);
    expect(updateClip).toHaveBeenCalledTimes(2);
    let caught: unknown = 'pending';
    const p = postProps.current.beforeSubmit!().then(() => { caught = 'resolved'; }, (e: unknown) => { caught = e; });
    view.unmount();
    await act(async () => { await p; });
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/didn't save, so nothing was posted/i);
    expect(toastError).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
    // Nothing is left to retry after the give-up.
    await advance(30000);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('closing with the retries used up and no post still says it once', async () => {
    updateClip.mockReset().mockRejectedValue(new Error('Network Error'));
    const view = render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await advance(10);
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    await advance(650);
    await advance(2100);
    view.unmount();
    await advance(30000);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('Your caption change was not saved. Open the clip and try again.');
  });
});
