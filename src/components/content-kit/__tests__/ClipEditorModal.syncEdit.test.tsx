// Real ClipEditorModal: every save or trim that changes the posted clip tells the scheduled-post note.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const cutProps = vi.hoisted(() => ({ current: null as null | Record<string, (...a: unknown[]) => void> }));

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn(), success: vi.fn() }) }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((_p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return <div data-testid="player" />;
    }),
  };
});
vi.mock('../ClipCutTrimControls', () => ({
  ClipCutTrimControls: (p: Record<string, (...a: unknown[]) => void>) => {
    cutProps.current = p;
    return <div data-testid="cut-trim" />;
  },
}));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({
  CaptionStylePopover: ({ onChange }: { onChange: (s: string) => void }) => (
    <button type="button" onClick={() => onChange('bold')}>pick style</button>
  ),
}));
vi.mock('../PostCaptionBlock', () => ({
  PostCaptionBlock: ({ onChange }: { onChange: (v: string) => void }) => (
    <button type="button" onClick={() => onChange('a new post caption')}>edit post caption</button>
  ),
}));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const lines = [
  { start: 0, end: 4, text: 'line zero' },
  { start: 5, end: 9, text: 'line one' },
];
const media = { url: 'https://x/new.mp4', thumbnailUrl: null };
const landed = { data: { trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20, media } };
const EVENT = { sourceOutputId: 'clip:c1' };

function makeClip(over: Record<string, unknown> = {}): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionConfig: {},
    ...over,
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];

describe('ClipEditorModal tells the scheduled-post note about saves and trims', () => {
  const heard: Array<Record<string, unknown> | undefined> = [];
  let opened: VideoClip = makeClip();
  const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };

  beforeEach(() => {
    heard.length = 0;
    cutProps.current = null;
    getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: lines } });
    getClip.mockReset().mockImplementation(async () => ({ data: { clip: opened } }));
    updateClip.mockReset().mockResolvedValue({ data: { clip: {} } });
    trimApi.mockReset();
    getTrimStatus.mockReset();
    resetTrim.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.restoreAllMocks(); });

  const open = (clip = makeClip()) => { opened = clip; return render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />); };

  it('R3: a single-window trim fires once it has landed', async () => {
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    trimApi.mockResolvedValueOnce({});
    getTrimStatus.mockResolvedValue(landed);
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    expect(heard).toEqual([]);
    await waitFor(() => expect(heard).toEqual([EVENT]), { timeout: 8000 });
  }, 20000);

  it('R3: a trim that is refused fires nothing', async () => {
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    trimApi.mockRejectedValueOnce({ response: { status: 500, data: { error: { message: 'boom', code: 'INTERNAL' } } } });
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await waitFor(() => expect(trimApi).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(heard).toEqual([]);
  });

  it('R3: the cut panel ending a trim or a reset fires through the same callback', async () => {
    const r = (start: number, end: number) => ({ start, end });
    open(makeClip({ startTime: 10, endTime: 60, duration: 30, originalStartTime: 10, originalEndTime: 60, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)], originalSourceRanges: null }));
    await waitFor(() => expect(cutProps.current).not.toBeNull());
    expect(heard).toEqual([]);
    act(() => { cutProps.current!.onTrimApplied(media, { startTime: 12, endTime: 58 }); });
    expect(heard).toEqual([EVENT]);
  });

  it('R7: a typo fix fires after the clip save lands, and not when the save fails', async () => {
    open();
    const first = await screen.findByDisplayValue('line zero');
    fireEvent.change(first, { target: { value: 'line ZERO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    await waitFor(() => expect(heard).toEqual([EVENT]));
  });

  it('R7: a failed clip save fires nothing', async () => {
    updateClip.mockRejectedValue({ response: { status: 400, data: { error: { message: 'no', code: 'BAD' } } } });
    open();
    const first = await screen.findByDisplayValue('line zero');
    fireEvent.change(first, { target: { value: 'line ZERO' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    await act(async () => { await new Promise((res) => setTimeout(res, 300)); });
    expect(heard).toEqual([]);
  });

  it('R7: a caption position reset fires after the save lands', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: { ...settings, positionXY: { x: 0.3, y: 0.5 } }, editSegments: lines } });
    open(makeClip({ captionConfig: { positionXY: { x: 0.3, y: 0.5 } } }));
    fireEvent.click(await screen.findByText('Reset position'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    await waitFor(() => expect(heard).toEqual([EVENT]));
  });

  it('R7: the post caption fires after its save lands, and not when it fails', async () => {
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.click(screen.getByText('edit post caption'));
    await waitFor(() => expect(updateClip).toHaveBeenCalledWith('u1', 'c1', { suggestedCaption: 'a new post caption' }), { timeout: 3000 });
    await waitFor(() => expect(heard).toEqual([EVENT]));
  });

  it('R7: a failed post caption save fires nothing', async () => {
    updateClip.mockRejectedValue(new Error('down'));
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.click(screen.getByText('edit post caption'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    await act(async () => { await new Promise((res) => setTimeout(res, 300)); });
    expect(heard).toEqual([]);
  });

  it('R7: a caption style change fires after its save lands, and not when it fails', async () => {
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.click(screen.getByText('pick style'));
    await waitFor(() => expect(updateClip).toHaveBeenCalledWith('u1', 'c1', { captionStyle: 'bold' }));
    await waitFor(() => expect(heard).toEqual([EVENT]));
  });

  it('R7: a failed caption style save fires nothing', async () => {
    updateClip.mockRejectedValue(new Error('down'));
    open();
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.click(screen.getByText('pick style'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled());
    await act(async () => { await new Promise((res) => setTimeout(res, 300)); });
    expect(heard).toEqual([]);
  });
});
