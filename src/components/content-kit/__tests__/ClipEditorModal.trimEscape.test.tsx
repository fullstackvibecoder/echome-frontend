// Real ClipEditorModal + real ClipTrimControls: a lost status poll or an
// already-landed trim must never unlock the pre-trim typo list.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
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
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const oldList = [
  { start: 0, end: 4, text: 'line zero' },
  { start: 5, end: 9, text: 'line one' },
  { start: 10, end: 14, text: 'line two' },
];
const newList = [
  { start: 0, end: 4, text: 'line one' },
  { start: 5, end: 9, text: 'line two' },
];
const media = { url: 'https://x/new.mp4', thumbnailUrl: null };

function makeClip(): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one line two', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionConfig: { segmentOverrides: [{ index: 1, text: 'FIXED one' }] },
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const landed = { data: { trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20, media } };
const apiError = (status: number, code: string) => ({ response: { status, data: { error: { message: code, code } } } });

async function openAndMoveIn() {
  render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
  await waitFor(() => expect(typoInputs().map((i) => i.value)).toEqual(['line zero', 'FIXED one', 'line two']));
  fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
}

describe('trim escape through a lost poll', () => {
  beforeEach(() => {
    getCaptions
      .mockReset()
      .mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } })
      .mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
    // GET clip: the clip as opened, then (after a trim) the server's remapped fixes.
    getClip
      .mockReset()
      .mockResolvedValueOnce({ data: { clip: makeClip() } })
      .mockResolvedValue({ data: { clip: { ...makeClip(), captionConfig: { segmentOverrides: [{ index: 0, text: 'REMAPPED one' }] } } } });
    updateClip.mockReset().mockResolvedValue({});
    trimApi.mockReset();
    getTrimStatus.mockReset();
    resetTrim.mockReset();
  });

  it('a poll error retries instead of stopping, and the landed trim reaches the refetch', async () => {
    await openAndMoveIn();
    trimApi.mockResolvedValueOnce({});
    getTrimStatus.mockRejectedValueOnce(new Error('network')).mockResolvedValue(landed);
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await waitFor(() => expect(getTrimStatus).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(typoInputs().every((i) => i.disabled)).toBe(true);

    await waitFor(() => expect(getTrimStatus).toHaveBeenCalledTimes(2), { timeout: 6000 });
    await waitFor(() => expect(typoInputs().map((i) => i.value)).toEqual(['REMAPPED one', 'line two']), { timeout: 4000 });
    expect(typoInputs().every((i) => !i.disabled)).toBe(true);
    expect(getCaptions).toHaveBeenCalledTimes(2);
  }, 20000);

  it.each([
    ['apply', 'NO_CHANGE', 400],
    ['reset', 'NOT_TRIMMED', 400],
  ])('%s answered %s keeps the list locked until the poll sees the landed state', async (kind, code, status) => {
    await openAndMoveIn();
    if (kind === 'apply') {
      trimApi.mockRejectedValueOnce(apiError(status, code));
      getTrimStatus.mockResolvedValue(landed);
      fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    } else {
      // Reset is only offered once the clip is trimmed: land a first trim, then reset.
      trimApi.mockResolvedValueOnce({});
      getTrimStatus.mockResolvedValueOnce(landed);
      fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
      await waitFor(() => expect(typoInputs().map((i) => i.value)).toEqual(['REMAPPED one', 'line two']), { timeout: 5000 });
      resetTrim.mockRejectedValueOnce(apiError(status, code));
      getTrimStatus.mockResolvedValue(landed);
      fireEvent.click(await screen.findByRole('button', { name: /reset to original/i }));
    }
    // Locked right away, never unlocked by the 400.
    expect(typoInputs().every((i) => i.disabled)).toBe(true);
    await waitFor(() => expect(getTrimStatus).toHaveBeenCalled(), { timeout: 4000 });
    await waitFor(() => expect(typoInputs().every((i) => !i.disabled)).toBe(true), { timeout: 6000 });
    expect(typoInputs().map((i) => i.value)).toEqual(['REMAPPED one', 'line two']);
    // No save-shaped call at all, never a stale fix set.
    expect(updateClip).not.toHaveBeenCalled();
    expect(getCaptions.mock.calls.length).toBeGreaterThanOrEqual(2);
  }, 20000);
});

describe('Download waits for the pending save', () => {
  it('saves first, then calls onExport', async () => {
    getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: oldList } });
    const order: string[] = [];
    let release!: () => void;
    updateClip.mockReset().mockImplementation(
      () => new Promise((res) => { release = () => { order.push('saved'); res({}); }; }),
    );
    const onExport = vi.fn(() => { order.push('export'); });
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={onExport} />);
    await waitFor(() => expect(typoInputs().length).toBe(3));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    fireEvent.click(screen.getByRole('button', { name: /download 1080p/i }));
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1));
    expect(onExport).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['saved', 'export']);
  });
});
