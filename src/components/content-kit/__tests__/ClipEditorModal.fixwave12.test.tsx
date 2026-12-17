// Fix wave 12, on the real modal, both real trim panels and the real post buttons: the fix wave 11 re-check's
// failing cases for MF6, MF7 and MF8, ported. Two clips of one kit, A (c1) and B (c2), each with its own trim, job,
// rev and video on a fake server. The editor moves between them in one instance by a re-render with the other clip.
// The page behind the editor is inert now, so no UI path does that any more: these cases guard the editor's own
// handling. Each tell to the modal is recorded with the clip the panel showed when it told.
//   MF6: a caption save for A answered after the switch does not bind the editor to A: B's own trim, Reset and
//        typo fix act on B, and Post now sends B's video.
//   MF7: a cut Apply on A refused or lost while B shows lands failed once when A shows again, never "Cuts applied.".
//   MF8: "Cuts applied." belongs to the clip it landed on.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';
/** How the next save is answered: as the server has it now, or held (as the server had it when asked). */
type Plan = 'serve' | 'hold';
/** How the next start or Reset is answered: OK (the server claims the job), or held, then refused (400) or lost. */
type StartPlan = 'ok' | 'hold400' | 'holdNet';

const h = vi.hoisted(() => ({
  toasts: [] as Array<{ kind: string; text: string }>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimStatus: null as unknown as (...a: unknown[]) => Promise<unknown>,
  start: null as unknown as (...a: unknown[]) => Promise<unknown>,
  goOut: null as unknown as (...a: unknown[]) => Promise<unknown>,
  tells: [] as string[],
  // The clip the single panel was last given, and each start or Reset as it was sent (`trim:c2`, `reset:c2`).
  panelClip: '' as string,
  starts: [] as string[],
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    clips: {
      getClip: (...a: unknown[]) => h.getClip(...a),
      getCaptions: (...a: unknown[]) => h.getCaptions(...a),
      updateClip: (...a: unknown[]) => h.updateClip(...a),
      getTrimStatus: (...a: unknown[]) => h.trimStatus(...a),
      trim: (...a: unknown[]) => h.start('trim', ...a),
      resetTrim: (...a: unknown[]) => h.start('reset', ...a),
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
    VideoPlayer: R.forwardRef((_p: Record<string, unknown>, ref: React.Ref<unknown>) => {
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
    ClipTrimControls: (p: React.ComponentProps<typeof Real>) => {
      h.panelClip = p.clipId;
      return (
        <Real
          {...p}
          onTrimStart={() => { h.tells.push(`start:${p.clipId}`); p.onTrimStart?.(); }}
          onTrimFailed={() => { h.tells.push(`failed:${p.clipId}`); p.onTrimFailed?.(); }}
          onTrimApplied={(m, b) => { h.tells.push(`applied:${p.clipId}:${m.url.replace('https://x/', '')}`); p.onTrimApplied(m, b); }}
        />
      );
    },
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
// A clip of one cut (the single-window trim): a trim moves its start from 10 to 12, `off` seconds later in the
// source. Or a clip of three cuts (the per-cut panel): a trim removes cut 2 (the line "one"), a Reset brings it back.
const OLD = ['zero', 'one', 'two'];
const NEW = ['zero', 'two'];
type ClipSrv = { name: string; cuts: boolean; off: number; trimmed: boolean; renders: number; rev: number; overrides: Fix[]; job: JobState };
const SRV: Record<string, ClipSrv> = {};
const video = (s: ClipSrv) => (s.trimmed ? `https://x/${s.name}-trim${s.renders}.mp4` : `https://x/${s.name}-master.mp4`);
const range = (start: number, end: number) => ({ start, end });
function clipOf(id: string): VideoClip {
  const s = SRV[id];
  const common = {
    id, format: 'portrait', sortOrder: id === 'c1' ? 0 : 1,
    exports: [{ url: `https://x/${s.name}-master.mp4` }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
    captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true, captionRev: s.rev,
    captionConfig: { segmentOverrides: s.overrides.map((o) => ({ ...o })) },
    ...(s.trimmed ? { trimmedUrl: video(s), isTrimmed: true } : {}),
  };
  if (!s.cuts) {
    const o = s.off;
    return {
      ...common, originalStartTime: 10 + o, originalEndTime: 40 + o, startTime: (s.trimmed ? 12 : 10) + o, endTime: 40 + o,
      duration: s.trimmed ? 28 : 30,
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
/** A trim commits: a new render, the fixes on their line's new index, the rev moves. */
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
/** Every job still running ends, as the last start or Reset sent for its clip. */
function finishJobs() {
  for (const id of ['c1', 'c2']) {
    if (SRV[id].job !== 'processing') continue;
    const kind = h.starts.filter((s) => s.endsWith(`:${id}`)).pop()?.split(':')[0];
    if (kind === 'reset') commitReset(id);
    else commitTrim(id);
  }
}
const cutOf = (n: number, start: number, end: number, removed = false) => ({ n, start, end, removed, originalStart: start, originalEnd: end });
function statusOf(id: string) {
  const s = SRV[id];
  const o = s.cuts ? 0 : s.off;
  return {
    data: {
      trimStatus: s.job, trimError: s.job === 'failed' ? 'The render failed.' : null, trimNotes: null,
      isTrimmed: s.trimmed, startTime: (!s.cuts && s.trimmed ? 12 : 10) + o, endTime: (s.cuts ? 60 : 40) + o,
      originalStartTime: 10 + o, originalEndTime: (s.cuts ? 60 : 40) + o, duration: 30,
      media: { url: video(s), thumbnailUrl: null }, captionRev: s.rev,
      ...(s.cuts ? { rangeTrim: true, cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40, s.trimmed), cutOf(3, 50, 60)] } : {}),
    },
  };
}
const saveCtl = { plans: [] as Plan[], held: [] as Array<() => void> };
const startCtl = { plans: [] as StartPlan[], held: [] as Array<() => void> };
const posted: string[][] = [];
function installServer() {
  h.getClip = (...a: unknown[]) => Promise.resolve({ data: { clip: clipOf(a[1] as string) } });
  h.getCaptions = (...a: unknown[]) => {
    const s = SRV[a[1] as string];
    return Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
        editSegments: (s.cuts && s.trimmed ? NEW : OLD).map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  };
  h.updateClip = ((...a: unknown[]) => {
    const plan = saveCtl.plans.shift() ?? 'serve';
    const answer = serve(a[1] as string, a[2] as Body);
    if (plan !== 'hold') return answer;
    answer.catch(() => {});
    return new Promise((res, rej) => { saveCtl.held.push(() => { answer.then(res, rej); }); });
  }) as Call;
  h.trimStatus = async (...a: unknown[]) => statusOf(a[1] as string);
  h.start = (...a: unknown[]) => {
    const id = a[2] as string;
    h.starts.push(`${a[0]}:${id}`);
    const plan = startCtl.plans.shift() ?? 'ok';
    if (plan === 'hold400') return new Promise((_res, rej) => { startCtl.held.push(() => rej(statusError(400, 'RANGE_COUNT'))); });
    if (plan === 'holdNet') return new Promise((_res, rej) => { startCtl.held.push(() => rej(new Error('Network Error'))); });
    // The server claimed the job: it runs.
    SRV[id].job = 'processing';
    return Promise.resolve({ success: true });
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
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const text = () => document.body.textContent ?? '';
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

/** Both clips untrimmed and idle, with one cut each (B `offB` seconds later in the source), or three (`cuts`). */
function setup(opts: { cuts?: boolean; offB?: number } = {}) {
  for (const k of Object.keys(SRV)) delete SRV[k];
  SRV.c1 = { name: 'a', cuts: !!opts.cuts, off: 0, trimmed: false, renders: 0, rev: 3, overrides: [], job: 'idle' };
  SRV.c2 = { name: 'b', cuts: !!opts.cuts, off: opts.offB ?? 0, trimmed: false, renders: 0, rev: 3, overrides: [], job: 'idle' };
  resetCutsSession();
  h.tells.length = 0;
  h.toasts.length = 0;
  h.panelClip = '';
  h.starts.length = 0;
  posted.length = 0;
  Object.assign(saveCtl, { plans: [], held: [] });
  Object.assign(startCtl, { plans: [], held: [] });
  installServer();
}

describe('fix wave 12', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("MF6: a caption save for A answered after the editor moved to B, then B's own trim lands", () => {
    it("Reset to original on B resets B, not A, and Post now sends B's master", async () => {
      setup({ offB: 40 });
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      saveCtl.plans.push('hold');
      fireEvent.change(listInputs()[1], { target: { value: 'fix:one:A' } });
      await advance(700);
      view.rerender(editorFor(clipOf('c2')));
      await advance(500);
      // A's answer, after B's own read.
      await release(saveCtl);
      await advance(300);
      await nudgeApply(20);
      commitTrim('c2');
      await advance(3000);
      expect(h.panelClip).toBe('c2');
      expect(text()).toContain('Trim applied.');
      fireEvent.click(screen.getByText('Reset to original'));
      await advance(300);
      expect(h.starts).toEqual(['trim:c2', 'reset:c2']);
      finishJobs();
      await advance(3000);
      expect(h.tells.filter((t) => t.includes(':c1'))).toEqual([]);
      expect(SRV.c1.trimmed).toBe(false);
      expect(SRV.c2.trimmed).toBe(false);
      await postNow();
      expect(posted.map((p) => p.join(','))).toEqual(['b-master.mp4']);
      view.unmount();
    });

    it("the next typo fix on B writes only B's fix to B", async () => {
      setup({ offB: 40 });
      const view = render(editorFor(clipOf('c1')));
      await advance(100);
      saveCtl.plans.push('hold');
      fireEvent.change(listInputs()[1], { target: { value: 'fix:one:A' } });
      await advance(700);
      view.rerender(editorFor(clipOf('c2')));
      await advance(500);
      await release(saveCtl);
      await advance(300);
      await nudgeApply(20);
      commitTrim('c2');
      await advance(3000);
      fireEvent.change(listInputs()[2], { target: { value: 'fix:two:B' } });
      await advance(800);
      expect(SRV.c2.overrides).toEqual([{ index: 2, text: 'fix:two:B' }]);
      view.unmount();
    });
  });

  describe('MF7: a cut Apply on A refused or lost while the editor shows B', () => {
    for (const how of ['hold400', 'holdNet'] as const) {
      it(`${how === 'hold400' ? 'refused (400)' : 'lost on the network'}: back on A with the panel open, one failed and no "Cuts applied."`, async () => {
        setup({ cuts: true });
        const first = clipOf('c1');
        const view = render(editorFor(first));
        await advance(100);
        startCtl.plans.push(how);
        await openPanel();
        fireEvent.click(screen.getByLabelText('Remove cut 2'));
        fireEvent.click(screen.getByText('Apply cuts'));
        await advance(50);
        view.rerender(editorFor(clipOf('c2')));
        await advance(300);
        await release(startCtl);
        await advance(8000);
        view.rerender(editorFor(first));
        await advance(8000);
        expect(text()).not.toContain('Cuts applied.');
        expect(h.tells.filter((t) => t.startsWith('applied'))).toEqual([]);
        expect(h.tells.filter((t) => t.startsWith('failed'))).toHaveLength(1);
        view.unmount();
      });
    }
  });

  describe('MF8: "Cuts applied." belongs to the clip it landed on', () => {
    it("B's cuts land, the editor moves to A, which nobody cut: A's cut panel does not say it", async () => {
      setup({ cuts: true });
      const view = render(editorFor(clipOf('c2')));
      await advance(100);
      await openPanel();
      fireEvent.click(screen.getByLabelText('Remove cut 2'));
      fireEvent.click(screen.getByText('Apply cuts'));
      await advance(300);
      commitTrim('c2');
      await advance(3000);
      expect(text()).toContain('Cuts applied.');
      await done();
      view.rerender(editorFor(clipOf('c1')));
      await advance(3000);
      await openPanel();
      expect(text()).not.toContain('Cuts applied.');
      view.unmount();
    });
  });
});
