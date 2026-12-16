import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getClip = vi.hoisted(() => vi.fn());
const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const postProps = vi.hoisted(() => ({ current: {} as { beforeSubmit?: () => Promise<unknown> } }));

// GET clip is served (the read on open, and the read before the post), so the post's real path runs.
vi.mock('@/lib/api-client', () => ({ api: { clips: { getClip, getCaptions, updateClip } } }));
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
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({
  VisualPostActions: (p: { beforeSubmit?: () => Promise<unknown> }) => {
    postProps.current = p;
    return null;
  },
}));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const list = [
  { start: 0, end: 4, text: 'line zero' },
  { start: 5, end: 9, text: 'line one' },
];
const clip = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
  originalStartTime: 0, originalEndTime: 20,
  exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
  transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
  captionConfig: {},
} as unknown as VideoClip;

const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];

beforeEach(() => {
  postProps.current = {};
  getClip.mockReset().mockResolvedValue({ data: { clip } });
  getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  updateClip.mockReset().mockResolvedValue({ data: { clip: { captionRev: 1 } } });
});

describe('Post now and Schedule wait for a pending caption save', () => {
  it('a pending typo fix is saved before the post request goes out', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    expect(updateClip).not.toHaveBeenCalled(); // still inside the 600 ms debounce
    expect(postProps.current.beforeSubmit).toBeTypeOf('function');
    await act(async () => {
      await postProps.current.beforeSubmit!();
    });
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(updateClip.mock.calls[0][2].segmentOverrides).toEqual([{ index: 0, text: 'line ZERO' }]);
    // The read on open, then the read before the post (after the save).
    expect(getClip).toHaveBeenCalledTimes(2);
  });

  it('a save that fails twice rejects, so the post stops, and says the edit did not save', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    updateClip.mockReset().mockRejectedValue(new Error('network'));
    let caught: unknown;
    await act(async () => {
      await postProps.current.beforeSubmit!().catch((e: unknown) => { caught = e; });
    });
    expect(updateClip).toHaveBeenCalledTimes(2); // one try and one retry
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/last caption edit didn't save/i);
    // Stopped on the save: no read before the post.
    expect(getClip).toHaveBeenCalledTimes(1);
  });

  it('a save that fails once and works on the retry lets the post go', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    updateClip.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue({ data: { clip: { captionRev: 2 } } });
    await act(async () => {
      await postProps.current.beforeSubmit!();
    });
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(getClip).toHaveBeenCalledTimes(2);
  });
});
