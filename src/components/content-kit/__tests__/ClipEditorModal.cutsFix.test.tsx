import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const playerProps = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const seekTo = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip, getTrimStatus, trim, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      playerProps.current = p;
      R.useImperativeHandle(ref, () => ({ seekTo }));
      return <div data-testid="player" />;
    }),
  };
});
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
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
const r = (start: number, end: number) => ({ start, end });
const makeClip = (over: Partial<VideoClip> = {}): VideoClip =>
  ({
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30,
    originalStartTime: 10, originalEndTime: 60,
    exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionConfig: {}, captionRev: 3, sourceRanges: [r(10, 20), r(30, 40), r(50, 60)],
    ...over,
  }) as unknown as VideoClip;
const cutsView = () =>
  [1, 2, 3].map((n) => ({ n, start: 10 + (n - 1) * 20, end: 20 + (n - 1) * 20, removed: false, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20 }));
const trimStatusIdle = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false, startTime: 10, endTime: 60,
    originalStartTime: 10, originalEndTime: 60, duration: 30, media: { url: 'u', thumbnailUrl: null },
    rangeTrim: true, captionRev: 3, cuts: cutsView(), ...extra,
  },
});
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];

beforeEach(() => {
  playerProps.current = {};
  seekTo.mockReset();
  getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  updateClip.mockReset().mockResolvedValue({ data: { clip: { captionRev: 4 } } });
  getClip.mockReset().mockResolvedValue({ data: { clip: makeClip() } });
  getTrimStatus.mockReset().mockImplementation(async (_u: string, _c: string, o?: { includeTimeline?: boolean }) =>
    trimStatusIdle(o?.includeTimeline ? { timeline: { cuts: [1, 2, 3].map((n) => ({ n, words: [] })) } } : {}),
  );
});

describe('cuts panel inside the editor', () => {
  it('a parent copy that still says processing does not trap the player on the master', async () => {
    getClip.mockResolvedValue({ data: { clip: makeClip({ trimStatus: 'idle', trimmedUrl: 'https://x/trimmed.mp4' } as Partial<VideoClip>) } });
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip({ trimStatus: 'processing', trimmedUrl: 'https://x/trimmed.mp4' } as Partial<VideoClip>)} uploadId="u1" onExport={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    await act(async () => {});
    expect(playerProps.current.src).toBe('https://x/master.mp4');
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(playerProps.current.src).toBe('https://x/trimmed.mp4');
  });

  it('typo lines do not seek the player while the cuts panel is open', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    await waitFor(() => expect(typoInputs()[0].disabled).toBe(false));
    fireEvent.click(await screen.findByRole('button', { name: /adjust cuts/i }));
    await act(async () => {});
    fireEvent.focus(typoInputs()[0]);
    fireEvent.click(typoInputs()[0]);
    fireEvent.click(screen.getAllByTitle('Jump to this moment in the preview')[0]);
    expect(seekTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    fireEvent.click(typoInputs()[0]);
    expect(seekTo).toHaveBeenCalledTimes(1);
  });
});
