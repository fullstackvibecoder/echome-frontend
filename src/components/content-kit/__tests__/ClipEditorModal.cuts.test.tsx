import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const playerProps = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const postProps = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const cutProps = vi.hoisted(() => ({ current: null as null | Record<string, (...a: unknown[]) => void> }));

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      playerProps.current = p;
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return <div data-testid="player" />;
    }),
  };
});
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => <div data-testid="single-trim" /> }));
vi.mock('../ClipCutTrimControls', () => ({
  ClipCutTrimControls: (p: Record<string, (...a: unknown[]) => void>) => {
    cutProps.current = p;
    return <div data-testid="cut-trim" />;
  },
}));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({
  VisualPostActions: (p: Record<string, unknown>) => {
    postProps.current = p;
    return null;
  },
}));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
const list = [{ start: 0, end: 4, text: 'line zero' }];

function makeClip(over: Partial<VideoClip> = {}): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30,
    originalStartTime: 10, originalEndTime: 60,
    exports: [{ url: 'https://x/master.mp4' }], trimmedUrl: 'https://x/trimmed.mp4',
    thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionConfig: {},
    ...over,
  } as unknown as VideoClip;
}
const r = (start: number, end: number) => ({ start, end });
const three = [r(10, 20), r(30, 40), r(50, 60)];

beforeEach(() => {
  cutProps.current = null;
  playerProps.current = {};
  getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  updateClip.mockReset().mockResolvedValue({ data: { clip: {} } });
});

async function mount(clip: VideoClip, fresh: VideoClip = clip) {
  getClip.mockReset().mockResolvedValue({ data: { clip: fresh } });
  render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} />);
  await waitFor(() => expect(getClip).toHaveBeenCalled());
  await act(async () => {});
}

describe('ClipEditorModal per-cut trim', () => {
  it('a clip joined from several cuts gets the cuts editor, not the single trim', async () => {
    await mount(makeClip({ sourceRanges: three, originalSourceRanges: null }));
    expect(screen.getByTestId('cut-trim')).toBeInTheDocument();
    expect(screen.queryByTestId('single-trim')).not.toBeInTheDocument();
  });

  it('a 3-cut master with one cut left keeps the cuts editor', async () => {
    await mount(makeClip({ sourceRanges: [r(30, 40)], originalSourceRanges: three }));
    expect(screen.getByTestId('cut-trim')).toBeInTheDocument();
    expect(screen.queryByTestId('single-trim')).not.toBeInTheDocument();
  });

  it('a one-cut clip keeps today\'s single trim', async () => {
    await mount(makeClip({ sourceRanges: null }));
    expect(screen.getByTestId('single-trim')).toBeInTheDocument();
    expect(screen.queryByTestId('cut-trim')).not.toBeInTheDocument();
  });

  it('a one-cut master that was trimmed keeps the single trim', async () => {
    await mount(makeClip({ sourceRanges: [r(12, 20)], originalSourceRanges: [r(10, 20)] }));
    expect(screen.getByTestId('single-trim')).toBeInTheDocument();
    expect(screen.queryByTestId('cut-trim')).not.toBeInTheDocument();
  });

  it('while the cuts panel is open the player shows the master with no caption overlay', async () => {
    await mount(makeClip({ sourceRanges: [r(30, 40)], originalSourceRanges: three }));
    expect(playerProps.current.src).toBe('https://x/trimmed.mp4');
    expect(playerProps.current.captionsEnabled).toBe(true);
    act(() => cutProps.current!.onOpenChange(true));
    expect(playerProps.current.src).toBe('https://x/master.mp4');
    expect(playerProps.current.captionSegments).toBeUndefined();
    expect(playerProps.current.captionsEnabled).toBe(false);
    act(() => cutProps.current!.onOpenChange(false));
    expect(playerProps.current.src).toBe('https://x/trimmed.mp4');
    expect(playerProps.current.captionsEnabled).toBe(true);
  });

  it('a trim that lands keeps the multi-cut length instead of the span between the bounds', async () => {
    await mount(makeClip({ sourceRanges: [r(30, 40)], originalSourceRanges: three, startTime: 30, endTime: 40, duration: 10 }));
    // A bring-back lands: bounds span the whole master but the clip is the three cuts joined.
    act(() => cutProps.current!.onTrimApplied({ url: 'https://x/new.mp4', thumbnailUrl: null }, { startTime: 10, endTime: 60 }));
    expect(screen.getByText('0:10')).toBeInTheDocument();
    expect(screen.queryByText('0:50')).not.toBeInTheDocument();
  });

  it('the cuts editor reads again after a trim and tells the modal when a job starts and fails', async () => {
    await mount(makeClip({ sourceRanges: three }));
    const before = cutProps.current!.refreshKey as unknown as number;
    act(() => cutProps.current!.onTrimStart());
    act(() => cutProps.current!.onTrimFailed());
    act(() => cutProps.current!.onTrimApplied({ url: 'https://x/new.mp4', thumbnailUrl: null }, { startTime: 10, endTime: 60 }));
    await waitFor(() => expect((cutProps.current!.refreshKey as unknown as number)).toBe(before + 1));
  });

  it('Post now and Schedule carry the clip\'s own video, never the master, while the cuts panel is open', async () => {
    await mount(makeClip({ sourceRanges: [r(30, 40)], originalSourceRanges: three }));
    expect(postProps.current.mediaUrls).toEqual(['https://x/trimmed.mp4']);
    act(() => cutProps.current!.onOpenChange(true));
    expect(playerProps.current.src).toBe('https://x/master.mp4'); // the preview does play the master
    expect(postProps.current.mediaUrls).toEqual(['https://x/trimmed.mp4']);
    // What the post reads after its wait (fix wave 8): still the clip's own video, never the master.
    expect((postProps.current.getMediaUrls as () => string[])()).toEqual(['https://x/trimmed.mp4']);
    act(() => cutProps.current!.onOpenChange(false));
    expect(postProps.current.mediaUrls).toEqual(['https://x/trimmed.mp4']);
    expect((postProps.current.getMediaUrls as () => string[])()).toEqual(['https://x/trimmed.mp4']);
  });

  it('after a trim lands the post url is the new clip, also while the panel stays open', async () => {
    await mount(makeClip({ sourceRanges: three }));
    act(() => cutProps.current!.onOpenChange(true));
    act(() => cutProps.current!.onTrimApplied({ url: 'https://x/new.mp4', thumbnailUrl: null }, { startTime: 10, endTime: 60 }));
    expect(postProps.current.mediaUrls).toEqual(['https://x/new.mp4']);
  });
});
