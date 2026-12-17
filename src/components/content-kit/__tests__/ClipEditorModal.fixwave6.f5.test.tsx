// Fix wave 6, R5-1: a lost answer for a typo fix must not count as kept just because a cut trim shortened
// another fix to the same text. A fake server holds the clip and the trim's remap is set per test. The fix
// is on the server, or the drop is said and the post stops.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React, { useState } from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Reply = { ok: true; value: unknown } | { ok: false; err: unknown };

const h = vi.hoisted(() => ({
  toasts: [] as Array<{ kind: string; text: string }>,
  trim: null as null | Record<string, (...a: unknown[]) => void>,
  player: null as null | Record<string, (...a: unknown[]) => void>,
  post: null as null | { beforeSubmit?: () => Promise<unknown> },
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
}));
vi.mock('@/lib/api-client', () => ({
  api: { clips: {
    getClip: (...a: unknown[]) => h.getClip(...a),
    getCaptions: (...a: unknown[]) => h.getCaptions(...a),
    updateClip: (...a: unknown[]) => h.updateClip(...a),
  } },
}));
vi.mock('sonner', () => {
  const say = (kind: string) => (text: unknown) => { h.toasts.push({ kind, text: String(text) }); };
  return { toast: Object.assign(say('plain'), { warning: say('warning'), error: say('error'), success: () => {} }) };
});
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return { VideoPlayer: R.forwardRef((p: Record<string, (...a: unknown[]) => void>, ref: React.Ref<unknown>) => {
    h.player = p;
    R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
    return null;
  }) };
});
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: (p: Record<string, (...a: unknown[]) => void>) => { h.trim = p; return null; } }));
vi.mock('../ClipCutTrimControls', () => ({ ClipCutTrimControls: () => null }));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: (p: { beforeSubmit?: () => Promise<unknown> }) => { h.post = p; return null; } }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

// Lines before the trim, and after it (default: the trim cuts "zero").
const OLD = ['Okey. So', 'one', 'Okey.', 'three'];
let NEW = ['Okey. So', 'one', 'Okey.', 'three'];
let remap: (o: Fix[]) => Fix[] = (o) => o;
const BASE = {
  id: 'c1', format: 'portrait', sortOrder: 0, endTime: 60, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'Okey. So one Okey. three',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true, sourceRanges: null,
};
const srv = { rev: 3, trimmed: false, overrides: [] as Fix[], posXY: undefined as undefined | { x: number; y: number } | null };
const lines = () => (srv.trimmed ? NEW : OLD);
function clipOf(): VideoClip {
  return {
    ...BASE, captionRev: srv.rev, startTime: srv.trimmed ? 25 : 10, duration: srv.trimmed ? 35 : 50,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })), ...(srv.posXY ? { positionXY: srv.posXY } : {}) },
    ...(srv.trimmed ? { trimmedUrl: 'https://x/trim.mp4', isTrimmed: true } : {}),
  } as unknown as VideoClip;
}
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});
const networkError = () => new Error('Network Error');
function serve(body: Body): Reply {
  const keys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined;
  if (keys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== srv.rev) return { ok: false, err: statusError(409, 'CAPTION_CONFLICT', clipOf()) };
  if (body.segmentOverrides) srv.overrides = body.segmentOverrides.map((o) => ({ ...o }));
  if (body.captionPositionXY !== undefined) srv.posXY = body.captionPositionXY;
  if (keys) srv.rev += 1;
  return { ok: true, value: { data: { clip: clipOf() } } };
}
function serverTrim() {
  srv.overrides = remap(srv.overrides);
  srv.trimmed = true;
  srv.rev += 1;
}
const wire = { plans: [] as Array<'serve' | 'hang' | 'net'>, down: false, hung: [] as Array<{ body: Body; answer: (r: Reply) => void }>, bodies: [] as Body[] };
let holdReadBack = false;
let readBacks: Array<() => void> = [];
function install() {
  h.getClip = () => {
    const clip = clipOf();
    if (holdReadBack) return new Promise((res) => { readBacks.push(() => res({ data: { clip } })); });
    return Promise.resolve({ data: { clip } });
  };
  h.getCaptions = () => Promise.resolve({ data: {
    segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
    editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: c })),
  } });
  h.updateClip = ((...a: unknown[]) => {
    const body = a[2] as Body;
    wire.bodies.push(body);
    const plan = wire.plans.shift() ?? (wire.down ? 'net' : 'serve');
    if (plan === 'net') return Promise.reject(networkError());
    if (plan === 'hang') return new Promise((resolve, reject) => { wire.hung.push({ body, answer: (r) => (r.ok ? resolve(r.value) : reject(r.err)) }); });
    const r = serve(body);
    return r.ok ? Promise.resolve(r.value) : Promise.reject(r.err);
  }) as (...a: unknown[]) => Promise<unknown>;
}
function Host({ clip }: { clip: VideoClip }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return <ClipEditorModal open onClose={() => setOpen(false)} clip={clip} uploadId="u1" onExport={() => {}} />;
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const inputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const typeAt = (i: number, text: string) => fireEvent.change(inputs()[i], { target: { value: text } });
function startPost() {
  const out = { outcome: 'waiting' as string };
  const p = h.post!.beforeSubmit!().then(() => { out.outcome = 'posted'; }, (e: unknown) => { out.outcome = (e as Error).message; });
  return { out, p };
}
const land = () => act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
const chip = () => (screen.queryByText('Not saved') ? 'failed' : screen.queryByText(/retrying/i) ? 'retrying' : 'ok');

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.assign(srv, { rev: 3, trimmed: false, overrides: [], posXY: undefined });
  Object.assign(wire, { plans: [], down: false, hung: [], bodies: [] });
  NEW = [...OLD];
  remap = (o) => o;
  h.toasts.length = 0;
  holdReadBack = false;
  readBacks = [];
  install();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/**
 * A request A carries what was typed; the trim starts; A is answered (taken by the server, or not)
 * around the landing; A's answer is lost on the network after the read-back (or before, with `lateReadBack`).
 */
async function run(opts: {
  saved?: Fix[];
  type: Array<[number, string]>;
  taken: boolean;
  newLines?: string[];
  remapWith?: (o: Fix[]) => Fix[];
  lateReadBack?: boolean;
  withPost?: boolean;
  afterReadBack?: () => Promise<void>;
}) {
  srv.overrides = (opts.saved ?? []).map((o) => ({ ...o }));
  if (opts.newLines) NEW = opts.newLines;
  if (opts.remapWith) remap = opts.remapWith;
  const view = render(<Host clip={clipOf()} />);
  await advance(20);
  wire.plans.push('hang');
  for (const [i, t] of opts.type) typeAt(i, t);
  await advance(650);
  expect(wire.hung.length).toBe(1);
  const post = opts.withPost ? startPost() : null;
  await act(async () => { h.trim!.onTrimStart(); });
  const t = wire.hung.shift()!;
  if (opts.taken) expect(serve(t.body).ok).toBe(true);
  serverTrim();
  if (opts.lateReadBack) holdReadBack = true;
  await land();
  holdReadBack = false;
  await advance(50);
  if (!opts.lateReadBack && opts.afterReadBack) await opts.afterReadBack();
  await act(async () => { t.answer({ ok: false, err: networkError() }); });
  await advance(50);
  const chipAfterLoss = chip();
  if (opts.lateReadBack) {
    await act(async () => { readBacks.splice(0).forEach((f) => f()); });
    await advance(50);
  }
  await advance(30000);
  if (post) await act(async () => { await post.p; });
  const r = {
    said: h.toasts.map((m) => m.text),
    server: srv.overrides.map((o) => `${o.index}:${o.text}`),
    shown: inputs().map((i) => i.value),
    outcome: post?.out.outcome ?? 'no post',
    chipAfterLoss,
    chip: chip(),
  };
  view.unmount();
  return r;
}

describe('R5-1: a kept fix is really on the server', () => {
  it('a truncating remap must not vouch for a fix the server never got (said and stopped, or on the server)', async () => {
    const r = await run({
      saved: [{ index: 0, text: 'Okay. So' }],
      type: [[2, 'Okay.']],
      taken: false,
      newLines: ['Okey.', 'one', 'Okey.', 'three'],
      remapWith: (o) => o.map((x) => (x.index === 0 && x.text === 'Okay. So' ? { index: 0, text: 'Okay.' } : x)),
      withPost: true,
    });
    const line2OnServer = r.server.includes('2:Okay.');
    const stopped = /Nothing was posted/.test(r.outcome);
    expect(line2OnServer || stopped).toBe(true);
  });
});

