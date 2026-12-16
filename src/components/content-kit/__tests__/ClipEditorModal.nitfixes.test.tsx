import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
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
const list = [
  { start: 0, end: 4, text: 'line zero' },
  { start: 5, end: 9, text: 'line one' },
];
function makeClip(start = 0, end = 20): VideoClip {
  return {
    id: 'c1', format: 'portrait', sortOrder: 0, startTime: start, endTime: end, duration: end - start,
    originalStartTime: 0, originalEndTime: 20,
    exports: [{ url: 'https://x/v.mp4' }], thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'line zero line one', captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
    captionConfig: {},
  } as unknown as VideoClip;
}
const typoInputs = () =>
  Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const applyBtn = () => screen.getByRole('button', { name: /apply trim/i }) as HTMLButtonElement;

beforeEach(() => {
  [getCaptions, updateClip, trimApi, getTrimStatus, resetTrim].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
});

describe('trim Apply tolerance', () => {
  it('float drift at the start keeps Apply disabled', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip(0.3)} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    const h = screen.getByRole('slider', { name: /trim in point/i });
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    fireEvent.keyDown(h, { key: 'ArrowLeft' });
    expect(applyBtn().disabled).toBe(true);
  });

  it('float drift at the end keeps Apply disabled', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip(0, 4)} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    const h = screen.getByRole('slider', { name: /trim out point/i });
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    fireEvent.keyDown(h, { key: 'ArrowLeft' });
    expect(applyBtn().disabled).toBe(true);
  });

  it('a real 0.1 s nudge (past the 0.01 s tolerance) enables Apply', async () => {
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip(0.3)} uploadId="u1" onExport={() => {}} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight' });
    expect(applyBtn().disabled).toBe(false);
  });
});

describe('Download during a slow save', () => {
  it('two quick clicks export once', async () => {
    const onExport = vi.fn();
    let release!: () => void;
    updateClip.mockImplementation(() => new Promise((res) => { release = () => res({}); }));
    render(<ClipEditorModal open onClose={() => {}} clip={makeClip()} uploadId="u1" onExport={onExport} />);
    await waitFor(() => expect(typoInputs().length).toBe(2));
    fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
    // Hold the buttons: while the save is awaited they are disabled and read "Saving…".
    const download = screen.getByRole('button', { name: /download 1080p/i });
    const noCaptions = screen.getByRole('button', { name: /download without captions/i });
    fireEvent.click(download);
    await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1));
    fireEvent.click(download);
    fireEvent.click(noCaptions);
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});
