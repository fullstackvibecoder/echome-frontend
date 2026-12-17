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

describe('P1: a late 409 after a cut trim landed', () => {
  const oldList = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line one' }, { start: 10, end: 14, text: 'line two' }];
  const newList = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line two' }];
  const preTrim = { ...base, captionConfig: {}, captionRev: 3, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)] } as unknown as VideoClip;
  const postTrim = {
    ...base, captionConfig: {}, captionRev: 4, sourceRanges: [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }],
    originalSourceRanges: [r(10, 20), r(30, 40), r(50, 60)], trimmedUrl: 'https://x/trim-2.mp4', duration: 20,
  } as unknown as VideoClip;

  beforeEach(() => {
    getCaptions.mockReset().mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    getClip.mockReset().mockResolvedValueOnce({ data: { clip: preTrim } }).mockResolvedValue({ data: { clip: postTrim } });
    toastWarning.mockReset();
  });

  it('is not re-sent onto the new list', async () => {
    let rejectFirst!: (e: unknown) => void;
    updateClip.mockReset()
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ data: { clip: { ...postTrim, captionRev: 5 } } });
    render(<ClipEditorModal open onClose={() => {}} clip={preTrim} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    await waitFor(() => expect(typoInputs()[2].disabled).toBe(false));
    fireEvent.change(typoInputs()[2], { target: { value: 'line TWO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(updateClip.mock.calls[0][2]).toMatchObject({ segmentOverrides: [{ index: 2, text: 'line TWO' }], expectedCaptionRev: 3 });
    act(() => cutProps.current!.onTrimStart());
    act(() => cutProps.current!.onTrimApplied({ url: 'https://x/trim-2.mp4', thumbnailUrl: null }, { startTime: 10, endTime: 60 }));
    await waitFor(() => expect(getClip).toHaveBeenCalledTimes(2));
    await act(async () => {});
    await act(async () => {
      rejectFirst({ response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip: postTrim } } } });
    });
    await act(async () => { await new Promise((res) => setTimeout(res, 50)); });
    const resent = updateClip.mock.calls.slice(1).map((c) => c[2]);
    expect(resent.some((b) => Array.isArray(b.segmentOverrides) && b.segmentOverrides.some((o: { index: number }) => o.index === 2))).toBe(false);
    // The editor already shows the trimmed lines, so only this fix is dropped, said like the network path says it.
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledWith(expect.stringMatching(/caption fix you just made was dropped because the clip was trimmed/i));
  });
});

describe('S2: Post now and Schedule after a save the server refused for good', () => {
  const list = [{ start: 0, end: 4, text: 'line zero' }, { start: 5, end: 9, text: 'line one' }];
  const makeClip = (over: Partial<VideoClip> = {}) => ({ ...base, captionConfig: {}, captionRev: 3, sourceRanges: null, ...over }) as unknown as VideoClip;

  beforeEach(() => {
    postProps.current = {};
    toastWarning.mockReset();
    toastError.mockReset();
    getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
    getClip.mockReset().mockResolvedValue({ data: { clip: makeClip() } });
  });

  async function typeFix() {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    await waitFor(() => expect(typoInputs()[0].disabled).toBe(false));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
  }
  async function submit() {
    let caught: unknown = 'resolved';
    await act(async () => {
      await postProps.current.beforeSubmit!().then(() => { caught = 'resolved'; }, (e: unknown) => { caught = e; });
    });
    return caught;
  }

  const oneMessage = (caught: unknown, re: RegExp) => {
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(re);
    expect((caught as Error).message).toMatch(/nothing was posted/i);
    // The thrown error is the only message: the save path did not toast as well.
    expect(toastError).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
  };

  it('a 400 stops the post with one message that says nothing was posted', async () => {
    await typeFix();
    updateClip.mockReset().mockRejectedValue({ response: { status: 400, data: { error: { code: 'VALIDATION_ERROR', message: 'x' } } } });
    const caught = await submit();
    expect(updateClip).toHaveBeenCalledTimes(1);
    oneMessage(caught, /could not be saved/i);
  });

  it('a 404 stops the post with one message that says nothing was posted', async () => {
    await typeFix();
    updateClip.mockReset().mockRejectedValue({ response: { status: 404, data: { error: { code: 'NOT_FOUND' } } } });
    const caught = await submit();
    expect(updateClip).toHaveBeenCalledTimes(1);
    oneMessage(caught, /couldn't be saved/i);
  });

  it('a network failure, then a good retry, lets the post go with no message', async () => {
    await typeFix();
    updateClip.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ data: { clip: { captionRev: 4 } } });
    expect(await submit()).toBe('resolved');
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(toastError).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it('a second 409 stops the post with one message that says nothing was posted', async () => {
    await typeFix();
    const fresh = makeClip({ captionRev: 7, captionConfig: { segmentOverrides: [{ index: 1, text: 'OTHER TAB' }] } as VideoClip['captionConfig'] });
    updateClip.mockReset().mockRejectedValue({ response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip: fresh } } } });
    const caught = await submit();
    expect(updateClip).toHaveBeenCalledTimes(2);
    oneMessage(caught, /last edit was not saved/i);
  });

  it('a 409 after a trim dropped the typo fixes stops the post so the captions can be checked', async () => {
    await typeFix();
    const fresh = makeClip({ captionRev: 4, sourceRanges: [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }] as unknown as VideoClip['sourceRanges'], originalSourceRanges: [r(10, 20), r(30, 40), r(50, 60)], trimmedUrl: 'https://x/trim.mp4' });
    updateClip.mockReset().mockRejectedValue({ response: { status: 409, data: { success: false, error: { code: 'CAPTION_CONFLICT' }, data: { clip: fresh } } } });
    const caught = await submit();
    oneMessage(caught, /typo fixes were removed/i);
  });

  it('a save that fails twice on the network still stops with its own message', async () => {
    await typeFix();
    updateClip.mockReset().mockRejectedValue(new Error('network'));
    const caught = await submit();
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/last caption edit didn't save/i);
    expect((caught as Error).message).toMatch(/nothing was posted/i);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('a save that works lets the post go', async () => {
    await typeFix();
    updateClip.mockReset().mockResolvedValue({ data: { clip: { captionRev: 4 } } });
    expect(await submit()).toBe('resolved');
    expect(updateClip).toHaveBeenCalledTimes(1);
  });
});
