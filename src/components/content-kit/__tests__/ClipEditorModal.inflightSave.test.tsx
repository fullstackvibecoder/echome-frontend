import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, updateClip, trim: trimApi, getTrimStatus, resetTrim } } }));
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn(), success: vi.fn() } }));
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

beforeEach(() => {
  [getCaptions, updateClip, trimApi, getTrimStatus, resetTrim, toastWarning].forEach((m) => m.mockReset());
  getCaptions.mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
});

const dl = () => screen.getByRole('button', { name: /download 1080p/i });
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

/** Types a fix, waits out the 600 ms debounce so the PATCH is on the wire. */
async function startInflightSave(onExport: () => void, onClose: () => void = () => {}) {
  let release!: (v?: unknown) => void;
  let fail!: () => void;
  updateClip.mockImplementationOnce(
    () => new Promise((res, rej) => { release = res; fail = () => rej(new Error('boom')); }),
  );
  render(<ClipEditorModal open onClose={onClose} clip={makeClip()} uploadId="u1" onExport={onExport} />);
  await waitFor(() => expect(typoInputs().length).toBe(2));
  fireEvent.change(typoInputs()[0], { target: { value: 'line ZERO' } });
  await sleep(700);
  expect(updateClip).toHaveBeenCalledTimes(1);
  return { release: () => release({}), fail: () => fail() };
}

describe('Download and close wait for a save already in flight', () => {
  it('Download exports only after the in-flight save settles', async () => {
    const onExport = vi.fn();
    const save = await startInflightSave(onExport);
    fireEvent.click(dl());
    await sleep(30);
    expect(onExport).not.toHaveBeenCalled();
    await act(async () => { save.release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(updateClip).toHaveBeenCalledTimes(1);
  });

  it('an edit made during the in-flight save is sent after it and before the export', async () => {
    const order: string[] = [];
    const onExport = vi.fn(() => order.push('export'));
    const save = await startInflightSave(onExport);
    updateClip.mockImplementation(async (_u: string, _c: string, payload: unknown) => {
      order.push(`save:${JSON.stringify(payload)}`);
      return {};
    });
    fireEvent.change(typoInputs()[1], { target: { value: 'line ONE' } });
    fireEvent.click(dl());
    await sleep(30);
    expect(updateClip).toHaveBeenCalledTimes(1); // second PATCH waits for the first
    await act(async () => { save.release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(order).toHaveLength(2);
    expect(order[0]).toContain('line ONE');
    expect(order[1]).toBe('export');
  });

  it('a rejected in-flight save still lets the export run', async () => {
    const onExport = vi.fn();
    const save = await startInflightSave(onExport);
    updateClip.mockResolvedValue({});
    fireEvent.click(dl());
    await sleep(30);
    expect(onExport).not.toHaveBeenCalled();
    await act(async () => { save.fail(); await new Promise((r) => setTimeout(r, 20)); });
    expect(onExport).toHaveBeenCalledTimes(1);
    // the failed edits were sent again, with the same payload
    expect(updateClip).toHaveBeenCalledTimes(2);
    expect(updateClip.mock.calls[1][2]).toEqual(updateClip.mock.calls[0][2]);
    expect(toastWarning).not.toHaveBeenCalled(); // the retry landed, nothing to warn about
    fireEvent.click(dl()); // the guard cleared
    await sleep(20);
    expect(onExport).toHaveBeenCalledTimes(2);
  });

  it('close while a save is in flight does not send twice', async () => {
    const onClose = vi.fn();
    const save = await startInflightSave(vi.fn(), onClose);
    updateClip.mockResolvedValue({});
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { save.release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(updateClip).toHaveBeenCalledTimes(1);
  });

  it('both Download buttons are disabled and say Saving... while waiting, then come back', async () => {
    const save = await startInflightSave(vi.fn());
    updateClip.mockResolvedValue({});
    expect(dl()).not.toBeDisabled();
    fireEvent.click(dl());
    await sleep(30);
    const waiting = screen.getAllByRole('button', { name: 'Saving…' });
    expect(waiting).toHaveLength(2);
    waiting.forEach((b) => expect(b).toBeDisabled());
    await act(async () => { save.release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull();
    expect(dl()).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /download without captions/i })).not.toBeDisabled();
  });

  it('a retry that also fails still exports, with a warning toast', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onExport = vi.fn();
    const save = await startInflightSave(onExport);
    updateClip.mockRejectedValue(new Error('still down'));
    fireEvent.click(dl());
    await sleep(30);
    await act(async () => { save.fail(); await new Promise((r) => setTimeout(r, 30)); });
    // the in-flight save, the export's send, then the one resend before it warns
    expect(updateClip).toHaveBeenCalledTimes(3);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(toastWarning.mock.calls[0][0]).toMatch(/last caption edit didn't save/i);
  });
});
