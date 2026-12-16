import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const getClip = vi.hoisted(() => vi.fn());
const seekTo = vi.hoisted(() => vi.fn());
const trim = vi.hoisted(() => ({
  apply: null as null | ((m: { url: string; thumbnailUrl: string | null }, b: { startTime: number; endTime: number }) => void),
  start: null as null | (() => void),
  fail: null as null | (() => void),
}));
const playerProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, getClip, updateClip } } }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      playerProps.last = props;
      R.useImperativeHandle(ref, () => ({ seekTo }));
      return <div data-testid="player" />;
    }),
  };
});
vi.mock('../ClipTrimControls', () => ({
  ClipTrimControls: (p: { onTrimApplied: typeof trim.apply; onTrimStart: () => void; onTrimFailed: () => void }) => {
    trim.apply = p.onTrimApplied;
    trim.start = p.onTrimStart;
    trim.fail = p.onTrimFailed;
    return null;
  },
}));
vi.mock('../ClipCleanBanner', () => ({
  ClipCleanBanner: (p: { onToggleOriginal: (v: boolean) => void }) => (
    <button onClick={() => p.onToggleOriginal(true)}>show original</button>
  ),
}));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
function makeClip(over: Record<string, unknown> = {}): VideoClip {
  return {
    id: 'c1',
    format: 'portrait',
    sortOrder: 0,
    startTime: 0,
    endTime: 10,
    duration: 10,
    exports: [{ url: 'https://x/v.mp4' }],
    thumbnailUrl: 'https://x/t.jpg',
    transcriptText: 'hello there. second one.',
    captionStyle: 'modern',
    captionsBurnedIn: false,
    hasCaptions: true,
    ...over,
  } as unknown as VideoClip;
}
// GET clip answers with the clip being opened, as the server would for a clip nobody changed.
const open = (clip: VideoClip, onClose: () => void = () => {}) => {
  getClip.mockResolvedValue({ data: { clip } });
  return render(<ClipEditorModal open onClose={onClose} clip={clip} uploadId="u1" onExport={() => {}} />);
};

describe('ClipEditorModal follow-up', () => {
  beforeEach(() => {
    getCaptions.mockReset();
    getClip.mockReset();
    updateClip.mockReset().mockResolvedValue({});
    seekTo.mockReset();
    playerProps.last = null;
    trim.apply = null;
    trim.start = null;
    trim.fail = null;
  });

  it('merges two edits inside the debounce window into one save, the reset as an explicit null', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: [{ start: 0, end: 4, text: 'hello there' }] } });
    open(makeClip({ captionConfig: { positionXY: { x: 0.3, y: 0.5 }, sizeScale: 1.5 } }));
    const resetPos = await screen.findByText('Reset position');
    fireEvent.click(resetPos);
    fireEvent.click(await screen.findByText('Reset size'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 50));
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(updateClip.mock.calls[0][2]).toEqual({ captionPositionXY: null, captionSizeScale: 1 });
  });

  it('keeps a typo fix and a size reset made inside one window in the same save', async () => {
    getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: { ...settings, sizeScale: 1.5 }, editSegments: [{ start: 0, end: 4, text: 'hello there' }] } });
    open(makeClip({ captionConfig: { sizeScale: 1.5 } }));
    fireEvent.change(await screen.findByDisplayValue('hello there'), { target: { value: 'hello fixed' } });
    fireEvent.click(await screen.findByText('Reset size'));
    await waitFor(() => expect(updateClip).toHaveBeenCalled(), { timeout: 3000 });
    expect(updateClip).toHaveBeenCalledTimes(1);
    expect(updateClip.mock.calls[0][2]).toEqual({ segmentOverrides: [{ index: 0, text: 'hello fixed' }], captionSizeScale: 1 });
  });

  describe('show original', () => {
    const cleaned = [
      { start: 0, end: 3, text: 'hello there' },
      { start: 3, end: 6, text: 'second one' },
    ];
    const original = [
      { text: 'hello there um', start: 0, end: 5, words: [{ word: 'hello', start: 0, end: 1 }] },
      { text: 'second one', start: 5, end: 10 },
    ];
    const clip = () => makeClip({ autoCleanApplied: true, cleanedUrl: 'https://x/clean.mp4', cleanReport: { removed: 1 } });

    it('draws the original timeline and seeks on it, while the typo list keeps editSegments', async () => {
      getCaptions.mockResolvedValue({ data: { segments: original, pages: { modern: [{ start: 0, end: 3, lines: [[{ text: 'x', start: 0, end: 3 }]] }] }, pageSettings: settings, editSegments: cleaned } });
      open(clip());
      await screen.findByDisplayValue('second one');
      // Cleaned view: the cleaned timeline, burned pages.
      await waitFor(() => expect((playerProps.last?.captionSegments as { start: number }[])?.map((s) => s.start)).toEqual([0, 3]));

      fireEvent.click(screen.getByText('show original'));
      await waitFor(() => {
        const segs = playerProps.last?.captionSegments as { start: number; end: number; text: string }[];
        expect(segs.map((s) => [s.start, s.end])).toEqual([[0, 5], [5, 10]]);
      });
      expect(playerProps.last?.captionPages).toBeUndefined();
      // The list is still the cleaned edit list.
      expect(screen.getByDisplayValue('second one')).toBeTruthy();
      // Clicking the second line seeks to its place on the original timeline.
      fireEvent.click(screen.getByDisplayValue('second one'));
      expect(seekTo).toHaveBeenLastCalledWith(5);
      const jumps = screen.getAllByTitle('Jump to this moment in the preview');
      expect(jumps.map((b) => b.textContent)).toEqual(['0:00', '0:05']);
      fireEvent.click(jumps[1]);
      expect(seekTo).toHaveBeenLastCalledWith(5, { play: true });
    });

    it('applies a typo fix to the matching original segment in the overlay', async () => {
      getCaptions.mockResolvedValue({ data: { segments: original, pages: {}, pageSettings: settings, editSegments: cleaned } });
      open(clip());
      fireEvent.change(await screen.findByDisplayValue('second one'), { target: { value: 'second won' } });
      fireEvent.click(screen.getByText('show original'));
      await waitFor(() => {
        const segs = playerProps.last?.captionSegments as { text: string }[];
        expect(segs.map((s) => s.text)).toEqual(['hello there um', 'second won']);
      });
    });
  });

  describe('after a trim', () => {
    const before = [
      { start: 0, end: 2, text: 'hello there' },
      { start: 2, end: 4, text: 'second one' },
    ];
    const after = [{ start: 0, end: 2, text: 'second one' }];

    it('refetches the captions, locks typo fixes until they arrive and saves against the fresh list', async () => {
      getCaptions.mockResolvedValueOnce({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: before } });
      open(makeClip());
      await screen.findByDisplayValue('second one');
      expect(getCaptions).toHaveBeenCalledTimes(1);

      let release: (v: unknown) => void = () => {};
      getCaptions.mockReturnValueOnce(new Promise((r) => (release = r)));
      act(() => trim.apply?.({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 2, endTime: 4 }));
      await waitFor(() => expect(getCaptions).toHaveBeenCalledTimes(2));
      // The stale list cannot take a fix.
      const stale = screen.getAllByRole('textbox') as HTMLInputElement[];
      expect(stale.every((i) => i.disabled)).toBe(true);

      getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: after } });
      release({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: after } });
      const fresh = await screen.findByDisplayValue('second one');
      await waitFor(() => expect((fresh as HTMLInputElement).disabled).toBe(false));
      expect(screen.getAllByRole('textbox')).toHaveLength(1);
      fireEvent.change(fresh, { target: { value: 'second won' } });
      await waitFor(() => expect(updateClip.mock.calls.some((c) => c[2]?.segmentOverrides)).toBe(true), { timeout: 3000 });
      const save = updateClip.mock.calls.find((c) => c[2]?.segmentOverrides)!;
      expect(save[2].segmentOverrides).toEqual([{ index: 0, text: 'second won' }]);
    });

    it('takes the typo fixes back from the server after the trim (it remaps them)', async () => {
      getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: after } });
      open(makeClip({ captionConfig: { segmentOverrides: [{ index: 1, text: 'old index fix' }] } }));
      await screen.findByRole('textbox');
      getClip.mockResolvedValue({ data: { clip: makeClip({ startTime: 2, endTime: 4, captionConfig: { segmentOverrides: [{ index: 0, text: 'remapped fix' }] } }) } });
      act(() => trim.apply?.({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 2, endTime: 4 }));
      expect(await screen.findByDisplayValue('remapped fix')).toBeTruthy();
      // The fixes come from GET clip (the empty-PATCH read-back is gone).
      expect(getClip).toHaveBeenCalledTimes(2);
      expect(updateClip).not.toHaveBeenCalled();
    });
  });

  describe('trim lock and reload errors', () => {
    const before = [
      { start: 0, end: 2, text: 'hello there' },
      { start: 2, end: 4, text: 'second one' },
    ];
    const after = [{ start: 0, end: 2, text: 'second one' }];
    const payload = (editSegments: unknown) => ({ data: { segments: [], pages: {}, pageSettings: settings, editSegments } });
    const apply = () => act(() => trim.apply?.({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 2, endTime: 4 }));
    const allDisabled = () => (screen.getAllByRole('textbox') as HTMLInputElement[]).every((i) => i.disabled);

    it('locks the list from the trim start, so a typo edit during the job is blocked', async () => {
      getCaptions.mockResolvedValue(payload(before));
      open(makeClip());
      const input = (await screen.findByDisplayValue('second one')) as HTMLInputElement;
      expect(input.disabled).toBe(false);
      act(() => trim.start?.());
      expect(allDisabled()).toBe(true);
      fireEvent.change(input, { target: { value: 'second won' } });
      await new Promise((r) => setTimeout(r, 800));
      expect(updateClip.mock.calls.some((c) => c[2]?.segmentOverrides)).toBe(false);
    });

    it('a failed trim unlocks the old list, which is still right', async () => {
      getCaptions.mockResolvedValue(payload(before));
      open(makeClip());
      await screen.findByDisplayValue('second one');
      act(() => trim.start?.());
      expect(allDisabled()).toBe(true);
      act(() => trim.fail?.());
      await waitFor(() => expect(allDisabled()).toBe(false));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps the list locked with an error when the read-back fails, and unlocks on retry', async () => {
      getCaptions.mockResolvedValue(payload(after));
      open(makeClip());
      await screen.findByRole('textbox');
      getClip.mockRejectedValueOnce(new Error('boom'));
      act(() => trim.start?.());
      apply();
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(allDisabled()).toBe(true);
      getClip.mockResolvedValue({ data: { clip: makeClip({ captionConfig: { segmentOverrides: [] } }) } });
      fireEvent.click(screen.getByText('Retry'));
      await waitFor(() => expect(allDisabled()).toBe(false));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps the list locked with an error when the captions refetch fails, and unlocks on retry', async () => {
      getCaptions.mockResolvedValueOnce(payload(before));
      open(makeClip());
      await screen.findByDisplayValue('second one');
      getCaptions.mockRejectedValueOnce(new Error('boom'));
      act(() => trim.start?.());
      apply();
      expect(await screen.findByRole('alert')).toBeTruthy();
      // Never the fallback list: the inputs stay disabled.
      expect(allDisabled()).toBe(true);
      getCaptions.mockResolvedValue(payload(after));
      fireEvent.click(screen.getByText('Retry'));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      await waitFor(() => expect(allDisabled()).toBe(false));
    });
  });

  describe('closing', () => {
    it('flushes a pending reset on close, once', async () => {
      getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: [{ start: 0, end: 4, text: 'hello there' }] } });
      const onClose = vi.fn();
      const { unmount } = open(makeClip({ captionConfig: { positionXY: { x: 0.3, y: 0.5 } } }), onClose);
      fireEvent.click(await screen.findByText('Reset position'));
      expect(updateClip).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('Close'));
      expect(onClose).toHaveBeenCalled();
      // The parent drops the modal right away, well inside the 600 ms window.
      unmount();
      await waitFor(() => expect(updateClip).toHaveBeenCalledTimes(1));
      expect(updateClip.mock.calls[0][2]).toEqual({ captionPositionXY: null });
      await new Promise((r) => setTimeout(r, 800));
      expect(updateClip).toHaveBeenCalledTimes(1);
    });
  });
});
