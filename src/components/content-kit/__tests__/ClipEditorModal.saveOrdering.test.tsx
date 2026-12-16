import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const getCaptions = vi.hoisted(() => vi.fn());
const updateClip = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { getCaptions, updateClip } } }));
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
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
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
const dl = () => screen.getByRole('button', { name: /download 1080p/i });
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const settle = (fn: () => void, ms = 20) => act(async () => { fn(); await new Promise((r) => setTimeout(r, ms)); });
const typeFix = (i: number, value: string) => fireEvent.change(typoInputs()[i], { target: { value } });
const typeCaption = (value: string) => fireEvent.change(screen.getByTestId('post-caption'), { target: { value } });

type Call = { payload: Record<string, unknown>; resolve: (v?: unknown) => void; reject: (e?: unknown) => void };
let calls: Call[];
const edits = () => calls.filter((c) => !('suggestedCaption' in c.payload));
const captionSends = () => calls.filter((c) => 'suggestedCaption' in c.payload);

beforeEach(() => {
  calls = [];
  toastWarning.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getCaptions.mockReset().mockResolvedValue({ data: { segments: [], pages: {}, pageSettings: settings, editSegments: list } });
  updateClip.mockReset().mockImplementation(
    (_u: string, _c: string, payload: Record<string, unknown>) =>
      new Promise((resolve, reject) => { calls.push({ payload, resolve, reject }); }),
  );
});

function Harness(props: { onExport?: (...a: unknown[]) => void }) {
  const [shown, setShown] = React.useState(true);
  if (!shown) return <div data-testid="gone" />;
  return (
    <ClipEditorModal
      open
      clip={clip}
      uploadId="u1"
      onClose={() => setShown(false)}
      onExport={(...a: unknown[]) => { props.onExport?.(...a); setShown(false); }}
    />
  );
}
async function open(ui: React.ReactElement) {
  const utils = render(ui);
  await waitFor(() => expect(typoInputs().length).toBe(2));
  return utils;
}

describe('Download waits for the right save', () => {
  it('a later edit made while the Download save is on the wire does not cause a false warning', async () => {
    const onExport = vi.fn();
    await open(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={onExport} />);
    typeFix(0, 'line ZERO');
    fireEvent.click(dl());
    expect(edits().length).toBe(1);
    typeFix(1, 'line ONE'); // new edit while that save is on the wire
    await settle(() => edits()[0].resolve({}), 100); // saves before the new edit's 600 ms timer
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(toastWarning).not.toHaveBeenCalled();
    expect(edits().length).toBe(1);
    await sleep(700); // the later edit is still sent, once
    expect(edits().length).toBe(2);
    expect(edits()[1].payload.segmentOverrides).toEqual([
      { index: 0, text: 'line ZERO' },
      { index: 1, text: 'line ONE' },
    ]);
    await sleep(700);
    expect(edits().length).toBe(2);
  });

  async function failWhileTimerEditWaits() {
    const onExport = vi.fn();
    await open(<ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={onExport} />);
    typeFix(0, 'line ZERO');
    fireEvent.click(dl());
    expect(edits().length).toBe(1);
    typeFix(1, 'line ONE');
    await sleep(700); // its timer fires; that flush waits behind the save on the wire
    expect(edits().length).toBe(1);
    await settle(() => edits()[0].reject(new Error('down')));
    return onExport;
  }

  it('waits for the retry that the timer started, and does not warn when it succeeds', async () => {
    const onExport = await failWhileTimerEditWaits();
    expect(edits().length).toBe(2);
    expect(edits()[1].payload.segmentOverrides).toEqual([
      { index: 0, text: 'line ZERO' },
      { index: 1, text: 'line ONE' },
    ]);
    expect(onExport).not.toHaveBeenCalled(); // retry still on the wire
    await settle(() => edits()[1].resolve({}));
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(toastWarning).not.toHaveBeenCalled();
    expect(edits().length).toBe(2);
  });

  it('warns when the retry also fails, after the retry settled', async () => {
    const onExport = await failWhileTimerEditWaits();
    expect(onExport).not.toHaveBeenCalled();
    await settle(() => edits()[1].reject(new Error('still down')));
    // the export's own second flush resends what is left
    await waitFor(() => expect(edits().length).toBe(3));
    await settle(() => edits()[2].reject(new Error('still down')));
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(toastWarning).toHaveBeenCalledTimes(1);
  });
});

describe('post caption saves are serialized', () => {
  it('close during an in-flight caption save sends the newer text only after the older one completes', async () => {
    await open(<Harness />);
    typeCaption('A');
    await sleep(700);
    expect(captionSends().length).toBe(1); // "A" on the wire
    typeCaption('AB');
    fireEvent.keyDown(document, { key: 'Escape' });
    await sleep(50);
    expect(captionSends().length).toBe(1); // "AB" waits for "A"
    await settle(() => captionSends()[0].resolve({}));
    expect(captionSends().map((c) => c.payload.suggestedCaption)).toEqual(['A', 'AB']);
    await settle(() => captionSends()[1].resolve({}));
    await sleep(700);
    expect(captionSends().length).toBe(2); // each text sent once
  });
});
