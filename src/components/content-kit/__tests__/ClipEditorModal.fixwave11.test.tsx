// Fix wave 11, on the real modal, both real trim panels and the real post buttons. Two clips of one kit, A (c1)
// and B (c2), each with its own trim, job, rev and video on a fake server. The editor moves from A to B in one
// instance, as the keyboard clip switch does (Shift+Tab out of the dialog to a card behind it, then Enter).
// Each tell to the modal is recorded with the clip the panel showed when it told.
//   Item 1 (MF5): once this editor's trim count moved on A, B's own read on open still lands, so a lost Apply on
//                 a parent copy of B that is stale on the trim says "Network Error", never "Trim applied.".
//   Item 2 (SW6): A's read-back, still out at the switch, does not land on B, and A's landed video stays with A.
//   Item 3 (SW1): a start or Reset answered after the switch is not followed on B's panel (single trim and cuts).
//   Item 4 (N2e): a 409 whose rev is above the editor's read after its landing is newer than the editor's copy,
//                 even when it shows the cut the save was sent with (another writer reset the trim): it is taken.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';
/** How the next GET clip or save is answered: as the server has it, lost on the network, held (as the server had
 *  it when asked), late (as the server has it when released) or held and then lost (`holdNet`, GET clip only). */
type Plan = 'serve' | 'net' | 'hold' | 'late' | 'holdNet';
/** How the next start or Reset is answered: OK, never reaching the server, or held until released. */
type StartPlan = 'ok' | 'net' | 'hold';

const h = vi.hoisted(() => ({
  toasts: [] as Array<{ kind: string; text: string }>,
  player: null as null | Record<string, unknown>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimStatus: null as unknown as (...a: unknown[]) => Promise<unknown>,
  start: null as unknown as (...a: unknown[]) => Promise<unknown>,
  goOut: null as unknown as (...a: unknown[]) => Promise<unknown>,
  tells: [] as string[],
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    clips: {
      getClip: (...a: unknown[]) => h.getClip(...a),
      getCaptions: (...a: unknown[]) => h.getCaptions(...a),
      updateClip: (...a: unknown[]) => h.updateClip(...a),
      getTrimStatus: (...a: unknown[]) => h.trimStatus(...a),
      trim: (...a: unknown[]) => h.start(...a),
      resetTrim: (...a: unknown[]) => h.start(...a),
    },
    socialPosting: {
      listAccounts: () => Promise.resolve({ success: true, data: { accounts: [{ platform: 'instagram' }] } }),
      scheduleFanout: (...a: unknown[]) => h.goOut(...a),
      createReminder: (...a: unknown[]) => h.goOut(...a),
    },
  },
}));
vi.mock('sonner', () => {
  const say = (kind: string) => (text: unknown) => {
    h.toasts.push({ kind, text: String(text) });
  };
  return { toast: Object.assign(say('plain'), { warning: say('warning'), error: say('error'), success: () => {} }) };
});
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({ PlatformMultiPicker: () => null }));
vi.mock('../VideoPlayer', async () => {
  const R = await import('react');
  return {
    VideoPlayer: R.forwardRef((p: Record<string, unknown>, ref: React.Ref<unknown>) => {
      h.player = p;
      R.useImperativeHandle(ref, () => ({ seekTo: () => {} }));
      return null;
    }),
  };
});
// Both trim panels are the real ones; only their tells to the modal are recorded on the way through.
vi.mock('../ClipCutTrimControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ClipCutTrimControls')>();
  const Real = real.ClipCutTrimControls;
  return {
    ...real,
    ClipCutTrimControls: (p: React.ComponentProps<typeof Real>) => (
      <Real
        {...p}
        onTrimStart={() => { h.tells.push(`start:${p.clipId}`); p.onTrimStart?.(); }}
        onTrimFailed={() => { h.tells.push(`failed:${p.clipId}`); p.onTrimFailed?.(); }}
        onTrimApplied={(m, b) => { h.tells.push(`applied:${p.clipId}:${m.url.replace('https://x/', '')}`); p.onTrimApplied(m, b); }}
      />
    ),
  };
});
vi.mock('../ClipTrimControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ClipTrimControls')>();
  const Real = real.ClipTrimControls;
  return {
    ...real,
    ClipTrimControls: (p: React.ComponentProps<typeof Real>) => (
      <Real
        {...p}
        onTrimStart={() => { h.tells.push(`start:${p.clipId}`); p.onTrimStart?.(); }}
        onTrimFailed={() => { h.tells.push(`failed:${p.clipId}`); p.onTrimFailed?.(); }}
        onTrimApplied={(m, b) => { h.tells.push(`applied:${p.clipId}:${m.url.replace('https://x/', '')}`); p.onTrimApplied(m, b); }}
      />
    ),
  };
});
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import { resetCutsSession } from '../__fixtures__/cutPanel';
import type { VideoClip } from '@/lib/api-client';

// ---- the fake server: one entry per clip ----
// A clip of one cut (the single-window trim): a trim moves its start from 10 to 12. Or a clip of three cuts (the
// per-cut panel): a trim removes cut 2 (the line "one"), a Reset brings it back.
const OLD = ['zero', 'one', 'two'];
const NEW = ['zero', 'two'];
type ClipSrv = { name: string; cuts: boolean; trimmed: boolean; renders: number; rev: number; overrides: Fix[]; job: JobState };
const SRV: Record<string, ClipSrv> = {};
const video = (s: ClipSrv) => (s.trimmed ? `https://x/${s.name}-trim${s.renders}.mp4` : `https://x/${s.name}-master.mp4`);
const range = (start: number, end: number) => ({ start, end });
function clipOf(id: string, over: Partial<ClipSrv> = {}): VideoClip {
  const s = { ...SRV[id], ...over };
  const common = {
    id, format: 'portrait', sortOrder: id === 'c1' ? 0 : 1,
    exports: [{ url: `https://x/${s.name}-master.mp4` }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
    captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true, captionRev: s.rev,
    captionConfig: { segmentOverrides: s.overrides.map((o) => ({ ...o })) },
    ...(s.trimmed ? { trimmedUrl: video(s), isTrimmed: true } : {}),
  };
  if (!s.cuts) {
    return {
      ...common, originalStartTime: 10, originalEndTime: 40, startTime: s.trimmed ? 12 : 10, endTime: 40, duration: s.trimmed ? 28 : 30,
    } as unknown as VideoClip;
  }
  return {
    ...common, originalStartTime: 10, originalEndTime: 60, startTime: 10, endTime: 60, duration: s.trimmed ? 20 : 30,
    sourceRanges: s.trimmed ? [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }] : [range(10, 20), range(30, 40), range(50, 60)],
    originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)],
  } as unknown as VideoClip;
}
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});
function serve(id: string, body: Body) {
  const s = SRV[id];
  const keys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined;
  if (keys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== s.rev) {
    return Promise.reject(statusError(409, 'CAPTION_CONFLICT', clipOf(id)));
  }
  if (body.segmentOverrides) s.overrides = body.segmentOverrides.map((o) => ({ ...o }));
  if (keys) s.rev += 1;
  return Promise.resolve({ data: { clip: clipOf(id) } });
}
/** A trim commits (here or elsewhere): a new render, the fixes on their line's new index, the rev moves. */
function commitTrim(id: string) {
  const s = SRV[id];
  if (s.cuts) {
    s.overrides = s.overrides.flatMap((o) => {
      const j = NEW.indexOf(OLD[o.index]);
      return j >= 0 ? [{ index: j, text: o.text }] : [];
    });
  }
  s.trimmed = true;
  s.renders += 1;
  s.rev += 1;
  s.job = 'idle';
}
/** A Reset commits: back on the master, the rev moves. */
function commitReset(id: string) {
  const s = SRV[id];
  s.trimmed = false;
  s.rev += 1;
  s.job = 'idle';
}
const cutOf = (n: number, start: number, end: number, removed = false) => ({ n, start, end, removed, originalStart: start, originalEnd: end });
function statusOf(id: string) {
  const s = SRV[id];
  return {
    data: {
      trimStatus: s.job, trimError: s.job === 'failed' ? 'The render failed.' : null, trimNotes: null,
      isTrimmed: s.trimmed, startTime: !s.cuts && s.trimmed ? 12 : 10, endTime: s.cuts ? 60 : 40,
      originalStartTime: 10, originalEndTime: s.cuts ? 60 : 40, duration: 30,
      media: { url: video(s), thumbnailUrl: null }, captionRev: s.rev,
      ...(s.cuts ? { rangeTrim: true, cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40, s.trimmed), cutOf(3, 50, 60)] } : {}),
    },
  };
}
const clipCtl = { plans: [] as Plan[], held: [] as Array<() => void> };
const saveCtl = { plans: [] as Plan[], held: [] as Array<() => void>, calls: 0 };
const startCtl = { plans: [] as StartPlan[], held: [] as Array<(how: 'ok' | '409') => void> };
const posted: string[][] = [];
let captionReads = 0;
function installServer() {
  h.getClip = (...a: unknown[]) => {
    const id = a[1] as string;
    const plan = clipCtl.plans.shift() ?? 'serve';
    if (plan === 'net') return Promise.reject(new Error('Network Error'));
    const now = { data: { clip: clipOf(id) } };
    if (plan === 'hold') return new Promise((res) => { clipCtl.held.push(() => res(now)); });
    if (plan === 'late') return new Promise((res) => { clipCtl.held.push(() => res({ data: { clip: clipOf(id) } })); });
    if (plan === 'holdNet') return new Promise((_res, rej) => { clipCtl.held.push(() => rej(new Error('Network Error'))); });
    return Promise.resolve(now);
  };
  h.getCaptions = (...a: unknown[]) => {
    captionReads += 1;
    const s = SRV[a[1] as string];
    return Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
        editSegments: (s.cuts && s.trimmed ? NEW : OLD).map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  };
  h.updateClip = ((...a: unknown[]) => {
    saveCtl.calls += 1;
    const id = a[1] as string;
    const plan = saveCtl.plans.shift() ?? 'serve';
    if (plan === 'late') {
      return new Promise((res, rej) => { saveCtl.held.push(() => { serve(id, a[2] as Body).then(res, rej); }); });
    }
    const answer = serve(id, a[2] as Body);
    if (plan !== 'hold') return answer;
    answer.catch(() => {});
    return new Promise((res, rej) => { saveCtl.held.push(() => { answer.then(res, rej); }); });
  }) as Call;
  h.trimStatus = async (...a: unknown[]) => statusOf(a[1] as string);
  h.start = (...a: unknown[]) => {
    const id = a[1] as string;
    const plan = startCtl.plans.shift() ?? 'ok';
    if (plan === 'net') return Promise.reject(new Error('Network Error'));
    // The server claimed the job: it runs, whatever the answer says.
    SRV[id].job = 'processing';
    if (plan === 'ok') return Promise.resolve({ success: true });
    return new Promise((res, rej) => {
      startCtl.held.push((how) => (how === '409' ? rej(statusError(409, 'IN_PROGRESS')) : res({ success: true })));
    });
  };
  h.goOut = ((...a: unknown[]) => {
    posted.push(((a[0] as { media_urls?: string[] }).media_urls ?? []).map((u) => u.replace('https://x/', '')));
    return Promise.resolve({ success: true, data: { failures: [] } });
  }) as Call;
}

// ---- the editor ----
const advance = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(50, left)); });
  }
};
const release = async (ctl: { held: Array<() => void> }) => {
  for (const answer of ctl.held.splice(0)) await act(async () => { answer(); });
};
const releaseStart = async (how: 'ok' | '409') => {
  for (const answer of startCtl.held.splice(0)) await act(async () => { answer(how); });
};
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const locked = () => listInputs().length > 0 && listInputs().every((i) => i.disabled);
const said = () => h.toasts.map((t) => t.text);
const text = () => document.body.textContent ?? '';
const inPoint = () => screen.getByLabelText('Trim in point').getAttribute('aria-valuenow');
/** The single-window trim: move the in point `nudges` tenths of a second later and Apply. */
async function nudgeApply(nudges = 20) {
  const handle = screen.getByLabelText('Trim in point');
  for (let i = 0; i < nudges; i += 1) fireEvent.keyDown(handle, { key: 'ArrowRight' });
  fireEvent.click(screen.getByText('Apply trim'));
  await advance(50);
}
async function openPanel() {
  fireEvent.click(screen.getByText('Adjust cuts'));
  await advance(50);
}
const done = async () => {
  fireEvent.click(screen.getByText('Done'));
  await advance(50);
};
async function postNow() {
  fireEvent.click(screen.getByText('Post now'));
  await advance(2000);
}
const editorFor = (clip: VideoClip) => (
  <ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />
);
const RECUT_ELSEWHERE = 'This clip was just re-cut, so nothing was posted. Check it, then post again.';
const FIX_DROPPED = 'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.';
const FIXES_REMOVED = 'This clip was trimmed, so your typo fixes were removed. Your caption position and size were kept.';

/** Both clips untrimmed and idle, with one cut each, or three (`cuts`). */
function setup(opts: { cuts?: boolean } = {}) {
  for (const k of Object.keys(SRV)) delete SRV[k];
  SRV.c1 = { name: 'a', cuts: !!opts.cuts, trimmed: false, renders: 0, rev: 3, overrides: [], job: 'idle' };
  SRV.c2 = { name: 'b', cuts: !!opts.cuts, trimmed: false, renders: 0, rev: 3, overrides: [], job: 'idle' };
  resetCutsSession();
  h.tells.length = 0;
  h.toasts.length = 0;
  h.player = null;
  posted.length = 0;
  captionReads = 0;
  Object.assign(clipCtl, { plans: [], held: [] });
  Object.assign(saveCtl, { plans: [], held: [], calls: 0 });
  Object.assign(startCtl, { plans: [], held: [] });
  installServer();
}

describe('fix wave 11', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("item 1 (MF5): after the trim count moved on A, B's own read on open lands", () => {
    for (const bump of ['a trim that lands on A', 'a Post now whose read sees A re-cut'] as const) {
      it(`after ${bump}, a lost Apply on a stale parent copy of B says "Network Error", not "Trim applied."`, async () => {
        setup();
        // B on the server: trimmed at 12 to 40 (in another tab or through MCP). The parent still holds B untrimmed.
        Object.assign(SRV.c2, { trimmed: true, renders: 1, rev: 4 });
        const staleB = clipOf('c2', { trimmed: false, rev: 3 });
        const view = render(editorFor(clipOf('c1')));
        await advance(100);
        if (bump === 'a trim that lands on A') {
          await nudgeApply(20);
          commitTrim('c1');
          await advance(3000);
          expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
        } else {
          commitTrim('c1');
          await postNow();
          expect(said()).toEqual([RECUT_ELSEWHERE]);
        }
        view.rerender(editorFor(staleB));
        await advance(500);
        h.tells.length = 0;
        // Apply on B: the request never reaches the server, and its answer is lost.
        startCtl.plans.push('net');
        await nudgeApply(40);
        await advance(10000);
        expect(SRV.c2.renders).toBe(1);
        expect(h.tells).toEqual(['start:c2', 'failed:c2']);
        expect(text()).toContain('Network Error');
        expect(text()).not.toContain('Trim applied.');
        view.unmount();
      });
    }
  });

  describe("item 2 (SW6): A's read-back still out when the editor moves to B", () => {
    it('does not land on B, and B shows its own video from the switch on', async () => {
      setup();
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      await nudgeApply(20);
      commitTrim('c1');
      // The read-back of A's landing is held.
      clipCtl.plans.push('hold');
      await advance(3000);
      expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
      expect(clipCtl.held).toHaveLength(1);
      expect(h.player?.src).toBe('https://x/a-trim1.mp4');
      view.rerender(editorFor(clipOf('c2')));
      await advance(500);
      // A's landed video stays with A.
      expect(h.player?.src).toBe('https://x/b-master.mp4');
      // A's read-back answers now: B keeps its own clip, and its typo list opens.
      await release(clipCtl);
      await advance(500);
      expect(h.player?.src).toBe('https://x/b-master.mp4');
      expect(inPoint()).toBe('10');
      expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
      expect(locked()).toBe(false);
      await postNow();
      expect(said()).toEqual([]);
      expect(posted).toEqual([['b-master.mp4']]);
      view.unmount();
    });

    it('a read-back lost after the switch does not lock B or tell B its captions failed to reload', async () => {
      setup();
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      await nudgeApply(20);
      commitTrim('c1');
      clipCtl.plans.push('holdNet');
      await advance(3000);
      expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
      expect(clipCtl.held).toHaveLength(1);
      view.rerender(editorFor(clipOf('c2')));
      await advance(500);
      await release(clipCtl);
      await advance(500);
      expect(text()).not.toContain('Could not reload the captions after the trim.');
      expect(locked()).toBe(false);
      expect(h.player?.src).toBe('https://x/b-master.mp4');
      await postNow();
      expect(said()).toEqual([]);
      expect(posted).toEqual([['b-master.mp4']]);
      view.unmount();
    });
  });

  describe('item 3 (SW1): a start answered after the editor moved to B is not followed on B', () => {
    for (const answer of ['ok', '409'] as const) {
      it(`single trim: A's Apply answered ${answer} on B; back on A, its read shows the trim and it posts`, async () => {
        setup();
        const first = clipOf('c1');
        const view = render(editorFor(first));
        await advance(100);
        startCtl.plans.push('hold');
        await nudgeApply(20);
        expect(h.tells).toEqual(['start:c1']);
        view.rerender(editorFor(clipOf('c2')));
        await advance(300);
        await releaseStart(answer);
        await advance(1000);
        // A's job commits while B is shown.
        commitTrim('c1');
        await advance(8000);
        expect(h.tells).toEqual(['start:c1']);
        expect(text()).not.toContain('Trim applied.');
        expect(text()).not.toContain('A trim is already running.');
        expect(text()).not.toContain('Re-cutting your clip');
        expect(inPoint()).toBe('10');
        expect(h.player?.src).toBe('https://x/b-master.mp4');
        view.rerender(editorFor(first));
        await advance(1000);
        expect(h.player?.src).toBe('https://x/a-trim1.mp4');
        await postNow();
        expect(said()).toEqual([]);
        expect(posted).toEqual([['a-trim1.mp4']]);
        view.unmount();
      });
    }

    it("single trim: A's Reset answered on B is not followed there", async () => {
      setup();
      Object.assign(SRV.c1, { trimmed: true, renders: 1 });
      const first = clipOf('c1');
      const view = render(editorFor(first));
      await advance(100);
      startCtl.plans.push('hold');
      fireEvent.click(screen.getByText('Reset to original'));
      await advance(50);
      expect(h.tells).toEqual(['start:c1']);
      view.rerender(editorFor(clipOf('c2')));
      await advance(300);
      await releaseStart('ok');
      await advance(1000);
      commitReset('c1');
      await advance(8000);
      expect(h.tells).toEqual(['start:c1']);
      expect(text()).not.toContain('Trim applied.');
      expect(h.player?.src).toBe('https://x/b-master.mp4');
      view.rerender(editorFor(first));
      await advance(1000);
      expect(h.player?.src).toBe('https://x/a-master.mp4');
      await postNow();
      expect(said()).toEqual([]);
      expect(posted).toEqual([['a-master.mp4']]);
      view.unmount();
    });

    for (const answer of ['ok', '409'] as const) {
      it(`cuts: A's Apply answered ${answer} on B leaves B's cuts alone; back on A it lands, told once`, async () => {
        setup({ cuts: true });
        const first = clipOf('c1');
        const view = render(editorFor(first));
        await advance(100);
        startCtl.plans.push('hold');
        await openPanel();
        fireEvent.click(screen.getByLabelText('Remove cut 2'));
        fireEvent.click(screen.getByText('Apply cuts'));
        await advance(50);
        await done();
        expect(h.tells).toEqual(['start:c1']);
        view.rerender(editorFor(clipOf('c2')));
        await advance(300);
        await releaseStart(answer);
        await advance(1000);
        commitTrim('c1');
        await advance(8000);
        // B's panel still shows B: all three cuts kept and nothing running.
        expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
        expect(text()).not.toContain('Re-cutting your clip');
        expect(h.tells).toEqual(['start:c1']);
        view.rerender(editorFor(first));
        await advance(3000);
        expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
        await postNow();
        expect(said()).toEqual([]);
        expect(posted).toEqual([['a-trim1.mp4']]);
        view.unmount();
      });
    }

    it("cuts: A's Reset answered on B leaves B's cuts alone", async () => {
      setup({ cuts: true });
      // Both clips are trimmed (cut 2 removed), so A's Reset landing on B would show all three cuts kept.
      Object.assign(SRV.c1, { trimmed: true, renders: 1 });
      Object.assign(SRV.c2, { trimmed: true, renders: 1 });
      const first = clipOf('c1');
      const view = render(editorFor(first));
      await advance(100);
      startCtl.plans.push('hold');
      await openPanel();
      fireEvent.click(screen.getByText('Reset all'));
      await advance(50);
      await done();
      expect(h.tells).toEqual(['start:c1']);
      view.rerender(editorFor(clipOf('c2')));
      await advance(300);
      await releaseStart('ok');
      await advance(1000);
      commitReset('c1');
      await advance(8000);
      expect(screen.getByText('2 of 3 cuts kept')).toBeInTheDocument();
      expect(h.tells).toEqual(['start:c1']);
      view.rerender(editorFor(first));
      await advance(3000);
      expect(h.tells).toEqual(['start:c1', 'applied:c1:a-master.mp4']);
      expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
      view.unmount();
    });
  });

  describe('item 4 (N2e): a 409 newer than the read after a landing here', () => {
    it("this tab's trim lands and is read back, another writer resets, then the 409: the editor takes the server's cut", async () => {
      setup();
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      // Another tab saves a caption, so this tab's next save meets the rev check.
      SRV.c1.rev += 1;
      // A typo fix goes out; it is answered as the server has the clip when released.
      saveCtl.plans.push('late');
      fireEvent.change(listInputs()[1], { target: { value: 'fix:one:A' } });
      await advance(700);
      expect(saveCtl.calls).toBe(1);
      // This tab's trim lands, and its read-back comes in.
      await nudgeApply(20);
      commitTrim('c1');
      await advance(3000);
      expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
      expect(h.player?.src).toBe('https://x/a-trim1.mp4');
      const readsBefore = captionReads;
      // Another writer resets the trim; then the 409 answers with the server's copy, at a newer rev.
      commitReset('c1');
      await release(saveCtl);
      await advance(500);
      expect(h.player?.src).toBe('https://x/a-master.mp4');
      expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
      expect(said()).toEqual([FIXES_REMOVED]);
      // The lists are read again for the server's cut.
      expect(captionReads).toBeGreaterThan(readsBefore);
      expect(saveCtl.calls).toBe(1);
      await postNow();
      expect(said()).toEqual([FIXES_REMOVED]);
      expect(posted).toEqual([['a-master.mp4']]);
      view.unmount();
    });

    it('guard: a 409 from before the trim that answers after the landing, before its read-back, keeps the trim', async () => {
      setup();
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      SRV.c1.rev += 1;
      // A typo fix goes out: the server answers 409 with its copy from before the trim, held.
      saveCtl.plans.push('hold');
      fireEvent.change(listInputs()[1], { target: { value: 'fix:one:A' } });
      await advance(700);
      await nudgeApply(20);
      commitTrim('c1');
      // The read-back of the landing is held: until it answers, the editor's rev is the one from before the trim.
      clipCtl.plans.push('hold');
      await advance(3000);
      expect(h.tells).toEqual(['start:c1', 'applied:c1:a-trim1.mp4']);
      await release(saveCtl);
      await advance(200);
      expect(h.player?.src).toBe('https://x/a-trim1.mp4');
      await release(clipCtl);
      await advance(500);
      expect(h.player?.src).toBe('https://x/a-trim1.mp4');
      expect(said()).toEqual([FIX_DROPPED]);
      await postNow();
      expect(said()).toEqual([FIX_DROPPED]);
      expect(posted).toEqual([['a-trim1.mp4']]);
      view.unmount();
    });
  });
});
