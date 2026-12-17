// Fix wave 5: a save sent between a trim's landing and its read-back (R4-1), the quiet close after a
// stopped post (F1), and a lost answer for a fix the server kept before the trim (F5).
// A fake server holds the clip. A single trim cuts the first line, so these run with per-cut trim off too.
// A typo fix reads "fix:<line>:<tag>", so the server can tell which line it was made for.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React, { useState } from 'react';

type Fix = { index: number; text: string };
type Body = {
  segmentOverrides?: Fix[];
  captionPositionXY?: { x: number; y: number } | null;
  captionSizeScale?: number;
  expectedCaptionRev?: number;
};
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
  api: {
    clips: {
      getClip: (...a: unknown[]) => h.getClip(...a),
      getCaptions: (...a: unknown[]) => h.getCaptions(...a),
      updateClip: (...a: unknown[]) => h.updateClip(...a),
    },
  },
}));
vi.mock('sonner', () => {
  const say = (kind: string) => (text: unknown) => { h.toasts.push({ kind, text: String(text) }); };
  return { toast: Object.assign(say('plain'), { warning: say('warning'), error: say('error'), success: () => {} }) };
});
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, (...a: unknown[]) => void>, ref: React.Ref<unknown>) => {
      h.player = p;
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return null;
    }),
  };
});
vi.mock('../ClipTrimControls', () => ({
  ClipTrimControls: (p: Record<string, (...a: unknown[]) => void>) => { h.trim = p; return null; },
}));
vi.mock('../ClipCutTrimControls', () => ({ ClipCutTrimControls: () => null }));
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../VisualPostActions', () => ({
  VisualPostActions: (p: { beforeSubmit?: () => Promise<unknown> }) => { h.post = p; return null; },
}));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import type { VideoClip } from '@/lib/api-client';

// ---- the fake server: a single trim that cuts the first line ----
const OLD = ['zero', 'one', 'two'];
const NEW = ['one', 'two'];
const BASE = {
  id: 'c1', format: 'portrait', sortOrder: 0, endTime: 60, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true, sourceRanges: null,
};
const SAVED = 'fix:two:S';
const srv = {
  rev: 3,
  trimmed: false,
  overrides: [] as Fix[],
  posXY: undefined as undefined | { x: number; y: number } | null,
  violations: [] as string[],
};
const lines = () => (srv.trimmed ? NEW : OLD);
function resetServer() {
  Object.assign(srv, { rev: 3, trimmed: false, overrides: [{ index: 2, text: SAVED }], posXY: { x: 0.3, y: 0.5 }, violations: [] });
}
function clipOf(): VideoClip {
  return {
    ...BASE,
    captionRev: srv.rev,
    startTime: srv.trimmed ? 25 : 10,
    duration: srv.trimmed ? 35 : 50,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })), ...(srv.posXY ? { positionXY: srv.posXY } : {}) },
    ...(srv.trimmed ? { trimmedUrl: 'https://x/trim.mp4', isTrimmed: true } : {}),
  } as unknown as VideoClip;
}
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});
const networkError = () => new Error('Network Error');
/** What the PATCH route does with a body: meet the rev check, or save it. */
function serve(body: Body): Reply {
  const captionKeys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined || body.captionSizeScale !== undefined;
  if (captionKeys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== srv.rev) {
    return { ok: false, err: statusError(409, 'CAPTION_CONFLICT', clipOf()) };
  }
  if (body.segmentOverrides) {
    for (const o of body.segmentOverrides) {
      if (lines()[o.index] !== o.text.split(':')[1]) srv.violations.push(`(a) "${o.text}" onto line ${o.index}`);
    }
    srv.overrides = body.segmentOverrides.map((o) => ({ ...o }));
  }
  if (body.captionPositionXY !== undefined) srv.posXY = body.captionPositionXY;
  if (captionKeys) srv.rev += 1;
  return { ok: true, value: { data: { clip: clipOf() } } };
}
/** The trim job commits: saved fixes move to their line's new index. */
function serverTrim() {
  srv.overrides = srv.overrides.flatMap((o) => {
    const j = NEW.indexOf(OLD[o.index]);
    return j >= 0 ? [{ index: j, text: o.text }] : [];
  });
  srv.trimmed = true;
  srv.rev += 1;
}
type Plan = 'serve' | 'hang' | 'net';
const wire = {
  plans: [] as Plan[],
  down: false,
  hung: [] as Array<{ body: Body; answer: (r: Reply) => void }>,
  bodies: [] as Body[],
};
let readBack: null | (() => void) = null;
let holdReadBack = false;
function install() {
  h.getClip = () => {
    if (holdReadBack) return new Promise((res) => { readBack = () => res({ data: { clip: clipOf() } }); });
    return Promise.resolve({ data: { clip: clipOf() } });
  };
  h.getCaptions = () => Promise.resolve({
    data: {
      segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
      editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
    },
  });
  h.updateClip = ((...a: unknown[]) => {
    const body = a[2] as Body;
    wire.bodies.push(body);
    const plan = wire.plans.shift() ?? (wire.down ? 'net' : 'serve');
    if (plan === 'net') return Promise.reject(networkError());
    if (plan === 'hang') {
      return new Promise((resolve, reject) => { wire.hung.push({ body, answer: (r) => (r.ok ? resolve(r.value) : reject(r.err)) }); });
    }
    const r = serve(body);
    return r.ok ? Promise.resolve(r.value) : Promise.reject(r.err);
  }) as (...a: unknown[]) => Promise<unknown>;
}
/** Like the real parents: closing the editor unmounts it. */
function Host({ clip }: { clip: VideoClip }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return <ClipEditorModal open onClose={() => setOpen(false)} clip={clip} uploadId="u1" onExport={() => {}} />;
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const inputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const inputFor = (line: string) => inputs().find((i) => i.value === `line ${line}` || i.value.startsWith(`fix:${line}:`));
/** Starts the post's wait (what Post now and Schedule do first) and records how it ended. */
function startPost() {
  const out = { outcome: 'waiting' as string };
  const p = h.post!.beforeSubmit!().then(() => { out.outcome = 'posted'; }, (e: unknown) => { out.outcome = (e as Error).message; });
  return { out, p };
}
async function openEditor(clip: VideoClip = clipOf()) {
  const view = render(<Host clip={clip} />);
  await advance(20);
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resetServer();
  Object.assign(wire, { plans: [], down: false, hung: [], bodies: [] });
  h.toasts.length = 0;
  holdReadBack = false;
  readBack = null;
  install();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('R4-1: a position save sent between a trim landing and its read-back', () => {
  // The trim lands; before its read-back returns the user drags the caption, and that save is slow.
  // The read-back lands, a fix is typed on the new lines, and only then the drag's 409 arrives.
  async function x1(withPost: boolean) {
    const view = await openEditor();
    expect(inputs().length).toBe(3);
    await act(async () => { h.trim!.onTrimStart(); });
    serverTrim();
    holdReadBack = true;
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    wire.plans.push('hang');
    await act(async () => { h.player!.onCaptionPositionChange({ x: 0.4, y: 0.6 }); });
    await advance(650);
    expect(wire.hung.length).toBe(1);
    holdReadBack = false;
    await act(async () => { readBack!(); });
    await advance(50);
    const el = inputFor('one');
    expect(el && !el.disabled).toBe(true);
    fireEvent.change(el!, { target: { value: 'fix:one:C' } });
    await advance(650);
    const post = withPost ? startPost() : null;
    const t = wire.hung.shift()!;
    await act(async () => { t.answer(serve(t.body)); });
    await advance(30000);
    if (post) await act(async () => { await post.p; });
    const result = {
      onServer: srv.overrides.map((o) => o.text),
      posXY: srv.posXY,
      shown: inputs().map((i) => i.value),
      toasts: h.toasts.map((m) => m.text),
      violations: srv.violations,
      outcome: post?.out.outcome ?? 'no post',
    };
    view.unmount();
    return result;
  }

  it('X1: the fix typed on the new lines is kept and saved, the position too, with no message', async () => {
    const r = await x1(false);
    expect(r.violations).toEqual([]);
    expect(r.onServer).toEqual(expect.arrayContaining(['fix:one:C', SAVED]));
    expect(r.shown).toEqual(['fix:one:C', SAVED]);
    expect(r.posXY).toEqual({ x: 0.4, y: 0.6 });
    expect(r.toasts).toEqual([]);
  });

  it('X1-post: with Post now waiting through it, the post goes out with the fix', async () => {
    const r = await x1(true);
    expect(r.violations).toEqual([]);
    expect(r.onServer).toContain('fix:one:C');
    expect(r.outcome).toBe('posted');
    expect(r.toasts).toEqual([]);
  });

  it('X2: a stale parent copy, the open read lands while a position save is out: nothing goes onto a wrong line', async () => {
    // The parent's copy is from before a trim made elsewhere (another tab or the MCP).
    const stale = clipOf();
    serverTrim();
    holdReadBack = true;
    const view = await openEditor(stale);
    wire.plans.push('hang');
    await act(async () => { h.player!.onCaptionPositionChange({ x: 0.4, y: 0.6 }); });
    await advance(650);
    expect(wire.hung.length).toBe(1);
    holdReadBack = false;
    await act(async () => { readBack!(); });
    await advance(50);
    const el = inputFor('one');
    if (el && !el.disabled) {
      fireEvent.change(el, { target: { value: 'fix:one:C' } });
      await advance(650);
    }
    const t = wire.hung.shift()!;
    await act(async () => { t.answer(serve(t.body)); });
    await advance(30000);
    expect(srv.violations).toEqual([]);
    // Whatever is said, the position made it.
    expect(srv.posXY).toEqual({ x: 0.4, y: 0.6 });
    view.unmount();
  });
});

describe('F1: the quiet close covers only a close during or right after a stopped post', () => {
  /** The network is down: a fix, then Post now stops because the fix did not save. */
  async function stopForUnsaved() {
    const view = await openEditor();
    wire.down = true;
    fireEvent.change(inputFor('two')!, { target: { value: 'fix:two:A' } });
    await advance(650);
    const post = startPost();
    await act(async () => { await post.p; });
    expect(post.out.outcome).toBe("Your last caption edit didn't save, so nothing was posted. Try again.");
    return view;
  }

  it('T1: once the chip says "Not saved" with the editor open, a later close of the unsaved edit says so', async () => {
    const view = await stopForUnsaved();
    expect(h.toasts).toEqual([]);
    // The automatic retries run out with the editor open.
    await advance(20000);
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Close'));
    await advance(30000);
    expect(h.toasts.map((m) => m.text)).toEqual(['Your caption change was not saved. Open the clip and try again.']);
    expect(srv.overrides.map((o) => o.text)).not.toContain('fix:two:A');
    view.unmount();
  });

  it('a close right after the stop (the chip still retrying) stays quiet: the stop was the message', async () => {
    const view = await stopForUnsaved();
    expect(screen.queryByText('Not saved')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Close'));
    await advance(60000);
    expect(h.toasts).toEqual([]);
    view.unmount();
  });
});

describe('F5: a lost answer after a landing, for a fix the server kept before the trim', () => {
  /** A fix on the wire; the server saves it, then the trim commits and moves it; the answer is lost. */
  async function keptThenLost(withPost: boolean) {
    const view = await openEditor();
    wire.plans.push('hang');
    fireEvent.change(inputFor('zero')!, { target: { value: 'fix:zero:A' } });
    await advance(650);
    expect(wire.hung.length).toBe(1);
    const post = withPost ? startPost() : null;
    await act(async () => { h.trim!.onTrimStart(); });
    const t = wire.hung.shift()!;
    const early = serve(t.body);
    expect(early.ok).toBe(true);
    serverTrim();
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    await advance(50);
    await act(async () => { t.answer({ ok: false, err: networkError() }); });
    await advance(30000);
    if (post) await act(async () => { await post.p; });
    return { view, outcome: post?.out.outcome ?? 'no post' };
  }

  it('the fix the read-back shows in place stays, with no message', async () => {
    // The trim cut the line the fix was on ("zero"), so make the fix on a line the trim keeps.
    const view = await openEditor();
    wire.plans.push('hang');
    fireEvent.change(inputFor('one')!, { target: { value: 'fix:one:A' } });
    await advance(650);
    await act(async () => { h.trim!.onTrimStart(); });
    const t = wire.hung.shift()!;
    expect(serve(t.body).ok).toBe(true);
    serverTrim();
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    await advance(50);
    await act(async () => { t.answer({ ok: false, err: networkError() }); });
    await advance(30000);
    expect(h.toasts).toEqual([]);
    expect(srv.overrides.map((o) => o.text)).toContain('fix:one:A');
    expect(inputs().map((i) => i.value)).toEqual(['fix:one:A', SAVED]);
    expect(screen.queryByText(/retrying/i)).not.toBeInTheDocument();
    expect(srv.violations).toEqual([]);
    view.unmount();
  });

  it('with Post now waiting through it, the post goes out', async () => {
    const view = await openEditor();
    wire.plans.push('hang');
    fireEvent.change(inputFor('one')!, { target: { value: 'fix:one:A' } });
    await advance(650);
    const post = startPost();
    await act(async () => { h.trim!.onTrimStart(); });
    const t = wire.hung.shift()!;
    expect(serve(t.body).ok).toBe(true);
    serverTrim();
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    await advance(50);
    await act(async () => { t.answer({ ok: false, err: networkError() }); });
    await advance(30000);
    await act(async () => { await post.p; });
    expect(post.out.outcome).toBe('posted');
    expect(h.toasts).toEqual([]);
    expect(srv.overrides.map((o) => o.text)).toContain('fix:one:A');
    view.unmount();
  });

  it('a fix the trim removed with its line is still said (the read-back does not show it)', async () => {
    const { view, outcome } = await keptThenLost(true);
    expect(outcome).toMatch(/dropped because the clip was trimmed.*Nothing was posted\./);
    expect(srv.overrides.map((o) => o.text)).not.toContain('fix:zero:A');
    view.unmount();
  });

  it('a fix the server never got, with the same text as a fix on another line, is still said', async () => {
    // The read-back shows that text, but from the other line: no proof the server took this one.
    const view = await openEditor();
    wire.plans.push('hang');
    fireEvent.change(inputFor('one')!, { target: { value: SAVED } });
    await advance(650);
    const post = startPost();
    await act(async () => { h.trim!.onTrimStart(); });
    serverTrim();
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    await advance(50);
    const t = wire.hung.shift()!;
    await act(async () => { t.answer({ ok: false, err: networkError() }); });
    await advance(30000);
    await act(async () => { await post.p; });
    expect(post.out.outcome).toBe('A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines. Nothing was posted.');
    expect(srv.overrides.map((o) => o.text)).toEqual([SAVED]);
    expect(srv.violations).toEqual([]);
    view.unmount();
  });

  it('a fix the server never got is still said, and the post stops', async () => {
    const view = await openEditor();
    wire.plans.push('hang');
    fireEvent.change(inputFor('one')!, { target: { value: 'fix:one:A' } });
    await advance(650);
    const post = startPost();
    await act(async () => { h.trim!.onTrimStart(); });
    serverTrim();
    await act(async () => { h.trim!.onTrimApplied({ url: 'https://x/trim.mp4', thumbnailUrl: null }, { startTime: 25, endTime: 60 }); });
    await advance(50);
    const t = wire.hung.shift()!;
    await act(async () => { t.answer({ ok: false, err: networkError() }); });
    await advance(30000);
    await act(async () => { await post.p; });
    expect(post.out.outcome).toBe('A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines. Nothing was posted.');
    expect(srv.overrides.map((o) => o.text)).not.toContain('fix:one:A');
    expect(srv.violations).toEqual([]);
    view.unmount();
  });
});
