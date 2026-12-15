import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const playerProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

vi.mock('@/lib/api-client', () => ({
  api: { clips: { getCaptions, updateClip } },
}));
vi.mock('../VideoPlayer', () => ({
  VideoPlayer: (props: Record<string, unknown>) => {
    playerProps.last = props;
    return <div data-testid="player" />;
  },
}));
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const pagesA = { modern: [{ start: 0, end: 2, lines: [[{ text: 'hello', start: 0, end: 2 }]] }] };
const pagesB = { modern: [{ start: 0, end: 2, lines: [[{ text: 'hello fixed', start: 0, end: 2 }]] }] };
const settings = (over: Record<string, unknown> = {}) => ({
  sizeScale: 1,
  positionXY: null,
  captionPosition: 'bottom',
  ...over,
});
const editSegments = [
  { start: 0, end: 2, text: 'hello there' },
  { start: 2, end: 4, text: 'second one' },
];

function makeClip(over: Record<string, unknown> = {}): VideoClip {
  return {
    id: 'c1',
    format: 'portrait',
    sortOrder: 0,
    startTime: 0,
    endTime: 4,
    duration: 4,
    exports: [{ url: 'https://x/v.mp4' }],
    thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'hello there. second one.',
    captionStyle: 'modern',
    captionsBurnedIn: false,
    hasCaptions: true,
    ...over,
  } as unknown as VideoClip;
}

function open(clip: VideoClip) {
  return render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />);
}

describe('ClipEditorModal caption pages', () => {
  beforeEach(() => {
    getCaptions.mockReset();
    updateClip.mockReset().mockResolvedValue({});
    playerProps.last = null;
  });

  it('draws the player in the clip format, not a fixed 9:16 box', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: pagesA, pageSettings: settings() } });
    open(makeClip({ format: 'landscape' }));
    await waitFor(() => expect(playerProps.last).not.toBeNull());
    expect(playerProps.last?.aspectRatio).toBe('16:9');
  });

  it('uses the server pages when the saved settings equal the editor settings', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: pagesA, pageSettings: settings() } });
    open(makeClip());
    await waitFor(() => expect(playerProps.last?.captionPages).toEqual(pagesA.modern));
  });

  it('ignores the pages when they were built for another size or drag position', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: pagesA, pageSettings: settings({ sizeScale: 1 }) } });
    open(makeClip({ captionConfig: { sizeScale: 1.6 } }));
    await waitFor(() => expect(getCaptions).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(playerProps.last?.captionPages).toBeUndefined();

    getCaptions.mockResolvedValue({ data: { segments: [], pages: pagesA, pageSettings: settings({ positionXY: { x: 0.3, y: 0.5 } }) } });
    open(makeClip({ id: 'c2' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(playerProps.last?.captionPages).toBeUndefined();
  });

  it('refetches after a save and shows the new pages only once they arrive', async () => {
    getCaptions.mockResolvedValueOnce({
      data: { segments: [], pages: pagesA, pageSettings: settings(), editSegments },
    });
    open(makeClip());
    await waitFor(() => expect(playerProps.last?.captionPages).toEqual(pagesA.modern));

    let release: (v: unknown) => void = () => {};
    getCaptions.mockReturnValueOnce(new Promise((r) => (release = r)));
    fireEvent.change(screen.getByDisplayValue('hello there'), { target: { value: 'hello fixed' } });
    // Unsaved typo: the preview falls back to its own segments.
    await waitFor(() => expect(playerProps.last?.captionPages).toBeUndefined());

    await waitFor(() => expect(getCaptions).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(updateClip).toHaveBeenCalledTimes(1);
    // Saved, but the fresh pages have not come back: still no stale pages.
    expect(playerProps.last?.captionPages).toBeUndefined();

    release({ data: { segments: [], pages: pagesB, pageSettings: settings(), editSegments } });
    await waitFor(() => expect(playerProps.last?.captionPages).toEqual(pagesB.modern));
  });

  it('lists the server editSegments and saves a typo fix against that index', async () => {
    getCaptions.mockResolvedValue({
      data: { segments: [], pages: pagesA, pageSettings: settings(), editSegments },
    });
    open(makeClip({ transcriptText: 'something else entirely. nothing alike.' }));
    const second = await screen.findByDisplayValue('second one');
    fireEvent.change(second, { target: { value: 'second won' } });
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    expect(updateClip.mock.calls[0][2].segmentOverrides).toEqual([{ index: 1, text: 'second won' }]);
  });
  it('persists a position reset as an explicit null, like a drag persists its position', async () => {
    getCaptions.mockResolvedValue({
      data: { segments: [], pages: pagesA, pageSettings: settings({ positionXY: { x: 0.3, y: 0.5 } }), editSegments },
    });
    open(makeClip({ captionConfig: { positionXY: { x: 0.3, y: 0.5 } } }));
    fireEvent.click(await screen.findByText('Reset position'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    expect(updateClip.mock.calls[0][2].captionPositionXY).toBeNull();
    // The preview and the saved settings agree: no drag position is passed on.
    expect(playerProps.last?.captionPositionXY).toBeUndefined();
  });
});
