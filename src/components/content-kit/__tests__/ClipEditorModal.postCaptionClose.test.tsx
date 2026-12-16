import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, updateClip, trim: vi.fn(), getTrimStatus: vi.fn(), resetTrim: vi.fn() } } }));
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
vi.mock('../PostCaptionBlock', () => ({
  PostCaptionBlock: ({ caption, onChange }: { caption: string; onChange: (v: string) => void }) => (
    <textarea data-testid="post-caption" value={caption} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const clip = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 0, endTime: 20, duration: 20,
  originalStartTime: 0, originalEndTime: 20, exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
  transcriptText: 'a b', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true, captionConfig: {},
} as unknown as VideoClip;

const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const captionCalls = () => updateClip.mock.calls.filter((c) => 'suggestedCaption' in (c[2] as object));

beforeEach(() => {
  getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' }, editSegments: [] } });
  updateClip.mockReset().mockResolvedValue({});
});

async function typeCaption(onClose = vi.fn()) {
  const r = render(<ClipEditorModal open onClose={onClose} clip={clip} uploadId="u1" onExport={vi.fn()} />);
  const box = (await waitFor(() => r.getByTestId('post-caption'))) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: 'fresh caption' } });
  return { r, onClose };
}

describe('post caption typed just before closing', () => {
  it('Escape within 600 ms sends it once, and the timer does not send it again', async () => {
    const { onClose } = await typeCaption();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await sleep(800);
    expect(captionCalls()).toHaveLength(1);
    expect(captionCalls()[0][2]).toEqual({ suggestedCaption: 'fresh caption' });
  });

  it('unmount within 600 ms sends it once', async () => {
    const { r } = await typeCaption();
    r.unmount();
    await sleep(800);
    expect(captionCalls()).toHaveLength(1);
    expect(captionCalls()[0][2]).toEqual({ suggestedCaption: 'fresh caption' });
  });

  it('close then unmount sends it once', async () => {
    const { r } = await typeCaption();
    fireEvent.keyDown(document, { key: 'Escape' });
    r.unmount();
    await sleep(800);
    expect(captionCalls()).toHaveLength(1);
  });

  it('with no pending caption, close sends nothing', async () => {
    const r = render(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={vi.fn()} />);
    await waitFor(() => r.getByTestId('post-caption'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await sleep(100);
    expect(captionCalls()).toHaveLength(0);
  });
});
