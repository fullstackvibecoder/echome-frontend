// The editor reads the clip fresh on open. The parent's copy goes stale after a
// save or a trim in the same session, and used to seed the next open.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn() } }));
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

function makeClip(over: Partial<VideoClip> = {}): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one line two', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionRev: 2,
    captionConfig: { segmentOverrides: [{ index: 1, text: 'STALE fix' }] },
    ...over,
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];

beforeEach(() => {
  [getCaptions, getClip, updateClip, trimApi, getTrimStatus, resetTrim].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: newList } });
});

describe('ClipEditorModal reads the clip fresh', () => {
  it('reopen after a trim in the same session seeds fixes from GET clip, not the stale prop', async () => {
    // The parent still holds the pre-trim clip: 3 lines, a fix on line 1.
    const fresh = makeClip({
      captionRev: 5,
      startTime: 1,
      captionConfig: { segmentOverrides: [{ index: 0, text: 'REMAPPED one' }] },
    });
    let land!: (v: unknown) => void;
    getClip.mockReturnValue(new Promise((r) => { land = r; }));
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(getClip).toHaveBeenCalledWith('u1', 'c1'));
    // typo inputs stay read-only until the fresh clip lands
    await waitFor(() => expect(typoInputs().length).toBeGreaterThan(0));
    expect(typoInputs().every((i) => i.disabled)).toBe(true);
    await act(async () => { land({ data: { clip: fresh } }); });
    await waitFor(() => expect(typoInputs().map((i) => i.value)).toEqual(['REMAPPED one', 'line two']));
    expect(typoInputs().every((i) => !i.disabled)).toBe(true);
    expect(screen.queryByDisplayValue('STALE fix')).toBeNull();
  });

  it('falls back to the prop clip when the GET fails, with a Retry notice', async () => {
    getClip.mockRejectedValueOnce(new Error('network'));
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    const retry = await screen.findByRole('button', { name: /retry/i });
    expect(screen.getByText(/couldn't load the latest/i)).toBeTruthy();
    // today's behavior: the prop's fixes, editable
    await waitFor(() => expect(typoInputs().length).toBeGreaterThan(0));
    expect(screen.getByDisplayValue('STALE fix')).toBeTruthy();
    expect(typoInputs().every((i) => !i.disabled)).toBe(true);
    getClip.mockResolvedValueOnce({ data: { clip: makeClip({ captionConfig: { segmentOverrides: [] } }) } });
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByDisplayValue('STALE fix')).toBeNull());
  });
});
