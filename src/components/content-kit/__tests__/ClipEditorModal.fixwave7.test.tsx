// Fix wave 7: invariant A, one tell per trim job. For each job the cut panel starts or learns about, the
// editor hears at most one outcome (applied or failed), and hears it once when the job ends, whichever
// path sees the end first: the poll, a re-read after a 409, Check again after the poll gave up, or the
// slow check that follows the cap. A read taken while this tab's start request is out never ends the job.
// The real cut panel runs against a fake server that holds the clip, the caption rev check and the job.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React, { useState } from 'react';

type Fix = { index: number; text: string };
type XY = { x: number; y: number };
type Body = {
  segmentOverrides?: Fix[];
  captionPositionXY?: XY | null;
  captionSizeScale?: number;
  expectedCaptionRev?: number;
};
type Reply = { ok: true; value: unknown } | { ok: false; err: unknown };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';

const h = vi.hoisted(() => ({
  seq: 0,
  toasts: [] as Array<{ kind: string; text: string; seq: number }>,
  player: null as null | Record<string, unknown>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimStatus: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimPost: null as unknown as () => Promise<unknown>,
  /** What the cut panel told the editor, in order, with the fake time. */
  tells: [] as Array<{ kind: 'start' | 'applied' | 'failed'; at: number; seq: number }>,
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    clips: {
      getClip: (...a: unknown[]) => h.getClip(...a),
      getCaptions: (...a: unknown[]) => h.getCaptions(...a),
      updateClip: (...a: unknown[]) => h.updateClip(...a),
      getTrimStatus: (...a: unknown[]) => h.trimStatus(...a),
      trim: () => h.trimPost(),
      resetTrim: () => h.trimPost(),
    },
    socialPosting: {
      listAccounts: () => Promise.resolve({ success: true, data: { accounts: [{ platform: 'instagram' }] } }),
      scheduleFanout: () => Promise.resolve({ success: true, data: { failures: [] } }),
      createReminder: () => Promise.resolve({ success: true, data: { failures: [] } }),
    },
  },
}));
vi.mock('sonner', () => {
  const say = (kind: string) => (text: unknown) => {
    h.toasts.push({ kind, text: String(text), seq: ++h.seq });
  };
  return { toast: Object.assign(say('plain'), { warning: say('warning'), error: say('error'), success: () => {} }) };
});
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({ PlatformMultiPicker: () => null }));
// The player: the caption drag comes in through it.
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
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
// The real cut panel, with what it tells the editor recorded.
vi.mock('../ClipCutTrimControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ClipCutTrimControls')>();
  const Real = real.ClipCutTrimControls;
  const tell = (kind: 'start' | 'applied' | 'failed') => h.tells.push({ kind, at: Date.now(), seq: ++h.seq });
  return {
    ...real,
    ClipCutTrimControls: (p: React.ComponentProps<typeof Real>) => (
      <Real
        {...p}
        onTrimStart={() => { tell('start'); p.onTrimStart?.(); }}
        onTrimFailed={() => { tell('failed'); p.onTrimFailed?.(); }}
        onTrimApplied={(m, b) => { tell('applied'); p.onTrimApplied(m, b); }}
      />
    ),
  };
});
vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));

import ClipEditorModal from '../ClipEditorModal';
import { resetCutsSessionForTests } from '../ClipCutTrimControls';
import type { VideoClip } from '@/lib/api-client';

// ---- the fake server ----

/** The clip's lines before the trim, and after it (the trim removes cut 2, the line "one"). */
const OLD = ['zero', 'one', 'two'];
const NEW = ['zero', 'two'];
const range = (start: number, end: number) => ({ start, end });
const BASE = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
};
const pageSettings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' };
/** A typo fix already saved on the server when the editor opens. */
const SAVED = 'fix:zero:S';

const srv = {
  rev: 3,
  /** 0: not trimmed; 1: cut 2 removed; 2 and up: the same lines, rendered again. */
  trims: 0,
  overrides: [] as Fix[],
  posXY: undefined as XY | undefined,
  violations: [] as string[],
};
const lines = () => (srv.trims > 0 ? NEW : OLD);
function resetServer() {
  Object.assign(srv, { rev: 3, trims: 0, overrides: [{ index: 0, text: SAVED }], posXY: undefined, violations: [] });
}
function clipOf(): VideoClip {
  const trimmed = srv.trims > 0;
  return {
    ...BASE,
    captionRev: srv.rev,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })), ...(srv.posXY ? { positionXY: srv.posXY } : {}) },
    sourceRanges: trimmed
      ? [{ start: 10, end: srv.trims > 1 ? 19 : 20, cut: 0 }, { start: 50, end: 60, cut: 2 }]
      : [range(10, 20), range(30, 40), range(50, 60)],
    ...(trimmed
      ? {
          originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)],
          trimmedUrl: `https://x/trim${srv.trims}.mp4`, duration: 20, isTrimmed: true,
        }
      : {}),
  } as unknown as VideoClip;
}
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});

/** What the PATCH route does with a body: meet the rev check, or save it. */
function serve(body: Body): Reply {
  const captionKeys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined || body.captionSizeScale !== undefined;
  if (captionKeys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== srv.rev) {
    return { ok: false, err: statusError(409, 'CAPTION_CONFLICT', clipOf()) };
  }
  if (body.segmentOverrides) {
    for (const o of body.segmentOverrides) {
      const madeFor = o.text.split(':')[1];
      if (lines()[o.index] !== madeFor) srv.violations.push(`"${o.text}" was written onto line ${o.index} (${lines()[o.index] ?? 'none'})`);
    }
    srv.overrides = body.segmentOverrides.map((o) => ({ ...o }));
  }
  if (body.captionPositionXY !== undefined) srv.posXY = body.captionPositionXY ?? undefined;
  if (captionKeys) srv.rev += 1;
  return { ok: true, value: { data: { clip: clipOf() } } };
}

// ---- the trim job ----

let jobState: JobState = 'idle';
let notesNow: string[] | null = null;
/**
 * A trim commits and its job ends: saved fixes move to their line's new index (a fix on a removed line
 * goes), the rev moves once, and the job reads idle. The first trim removes cut 2; a later one renders the
 * same lines again.
 */
function commitTrim() {
  if (srv.trims === 0) {
    srv.overrides = srv.overrides.flatMap((o) => {
      const j = NEW.indexOf(OLD[o.index]);
      return j >= 0 ? [{ index: j, text: o.text }] : [];
    });
  }
  srv.trims += 1;
  srv.rev += 1;
  jobState = 'idle';
}
const cutOf = (n: number, start: number, end: number, removed = false) => ({
  n, start, end, removed, originalStart: start, originalEnd: end,
});

const wire = { plans: [] as Array<'serve' | 'hang'>, hung: [] as Array<{ body: Body; answer: (r: Reply) => void }> };
function installServer() {
  h.getClip = () => Promise.resolve({ data: { clip: clipOf() } });
  h.getCaptions = () =>
    Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings,
        editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  h.updateClip = ((...a: unknown[]) => {
    const body = a[2] as Body;
    const plan = wire.plans.shift() ?? 'serve';
    if (plan === 'hang') {
      return new Promise((resolve, reject) => {
        wire.hung.push({ body, answer: (r) => (r.ok ? resolve(r.value) : reject(r.err)) });
      });
    }
    const r = serve(body);
    return r.ok ? Promise.resolve(r.value) : Promise.reject(r.err);
  }) as Call;
  h.trimStatus = async () => ({
    data: {
      trimStatus: jobState, trimError: jobState === 'failed' ? 'The render failed.' : null, trimNotes: notesNow,
      isTrimmed: srv.trims > 0, startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
      media: { url: `https://x/trim${srv.trims}.mp4`, thumbnailUrl: null }, rangeTrim: true, captionRev: srv.rev,
      cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40, srv.trims > 0), cutOf(3, 50, 60)],
    },
  });
  // The server claims the job and answers the start request.
  h.trimPost = () => {
    jobState = 'processing';
    return Promise.resolve({ success: true });
  };
}

// ---- the editor ----

/** Like the real parents: closing the editor unmounts it. */
function Host({ clip }: { clip: VideoClip }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return <ClipEditorModal open onClose={() => setOpen(false)} clip={clip} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />;
}
// Fine steps, each in its own act, so React work (effects, re-reads) runs close to when it would in a browser.
const advance = async (ms: number) => {
  let left = ms;
  while (left > 0) {
    const step = Math.min(50, left);
    await act(async () => { await vi.advanceTimersByTimeAsync(step); });
    left -= step;
  }
};
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const inputFor = (line: string) => listInputs().find((i) => i.value === `line ${line}` || i.value.startsWith(`fix:${line}:`));
const locked = () => listInputs().length > 0 && listInputs().every((i) => i.disabled);
const unlocked = () => listInputs().length > 0 && listInputs().every((i) => !i.disabled);
const tellKinds = () => h.tells.map((t) => t.kind);
/** A caption drag: its save goes out after the 600 ms debounce. */
const drag = (x: number, y: number) => act(async () => { (h.player!.onCaptionPositionChange as (p: XY) => void)({ x, y }); });
async function typeOn(line: string, tag: string) {
  for (let i = 0; i < 200 && !(inputFor(line) && !inputFor(line)!.disabled); i += 1) await advance(50);
  const el = inputFor(line);
  if (!el || el.disabled) throw new Error(`the list stayed locked on "${line}"`);
  fireEvent.change(el, { target: { value: `fix:${line}:${tag}` } });
}
/** Applies a cut trim from the open panel (remove cut 2), then closes the panel. */
async function applyCuts() {
  fireEvent.click(screen.getByText('Adjust cuts'));
  await advance(50);
  fireEvent.click(screen.getByLabelText('Remove cut 2'));
  fireEvent.click(screen.getByText('Apply cuts'));
  await advance(50);
  fireEvent.click(screen.getByText('Done'));
  await advance(50);
}
/** Presses Check again in the open panel, then closes it. */
async function checkAgain() {
  fireEvent.click(screen.getByText('Adjust cuts'));
  await advance(50);
  fireEvent.click(screen.getByText('Check again'));
  fireEvent.click(screen.getByText('Done'));
  await advance(50);
}
const PAST_THE_CAP = 6 * 60 * 1000 + 10000;

async function setup(job: JobState = 'idle') {
  resetServer();
  resetCutsSessionForTests();
  h.tells.length = 0;
  h.toasts.length = 0;
  h.player = null;
  notesNow = null;
  Object.assign(wire, { plans: [], hung: [] });
  installServer();
  jobState = job;
  const view = render(<Host clip={clipOf()} />);
  await advance(100);
  return view;
}

describe('R6-1: a re-read that sees the job over while the poll still runs', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  /** A cut trim runs with the poll on. It commits, and a caption drag meets its 409 before the poll's next read. */
  async function commitSeenFirstByA409() {
    const view = await setup('processing');
    await advance(3000); // the poll's reads so far said processing
    commitTrim();
    await drag(0.4, 0.6);
    return view;
  }

  it('tells the editor once per job', async () => {
    const view = await commitSeenFirstByA409();
    await advance(10000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    view.unmount();
  });

  it('a fix typed on the new lines is not lost silently', async () => {
    const view = await commitSeenFirstByA409();
    // Type as soon as the list opens on the new lines.
    for (let i = 0; i < 200 && !(inputFor('two') && !inputFor('two')!.disabled); i += 1) await advance(50);
    const el = inputFor('two');
    expect(el && !el.disabled).toBe(true);
    wire.plans.push('hang');
    fireEvent.change(el!, { target: { value: 'fix:two:A' } });
    await advance(650); // its save is on the wire
    expect(wire.hung.length).toBe(1);
    await advance(3000);
    // The server takes it; the answer comes back.
    const t = wire.hung.shift()!;
    const r = serve(t.body);
    await act(async () => { t.answer(r); });
    await advance(100);
    // A later fix on another line.
    fireEvent.change(inputFor('zero')!, { target: { value: 'fix:zero:B' } });
    await advance(5000);
    const kept = srv.overrides.some((o) => o.text === 'fix:two:A');
    const said = h.toasts.some((m) => /fix/i.test(m.text));
    expect(kept || said).toBe(true);
    expect(srv.violations).toEqual([]);
    view.unmount();
  });

  it('the panel stays busy until the poll lands the job, and the editor hears it from that landing', async () => {
    const view = await commitSeenFirstByA409();
    await advance(700); // the drag's save met the 409; the re-read saw the job over
    // Nothing is told by the re-read: the editor still has the job open, and the panel still says so.
    expect(tellKinds()).toEqual(['start']);
    expect(locked()).toBe(true);
    await advance(2000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    view.unmount();
  });
});

describe('G4: the trim notes are said when the job lands after a re-read', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a fix on trimmed words: the poll gave up, the job landed unseen, a 409 re-reads', async () => {
    const view = await setup('processing');
    srv.overrides = [{ index: 0, text: SAVED }, { index: 1, text: 'fix:one:S' }];
    await advance(PAST_THE_CAP);
    expect(screen.queryByText(/Still processing/i)).not.toBeNull();
    commitTrim();
    notesNow = ['typo_fixes_dropped:1'];
    await drag(0.4, 0.6);
    await advance(5000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    const notes = h.toasts.filter((m) => m.text === 'A typo fix was on words you trimmed, so it was removed.');
    expect(notes).toHaveLength(1);
    // Said by the landing that told the editor, not after it.
    expect(notes[0].seq).toBeLessThan(h.tells[1].seq);
    expect(unlocked()).toBe(true);
    view.unmount();
  });
});

describe('Check again after the poll gave up', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('the resumed poll and a 409 re-read that sees the commit first: told once', async () => {
    const view = await setup('processing');
    await advance(PAST_THE_CAP);
    await checkAgain();
    await advance(1600); // one resumed read said processing
    commitTrim();
    await drag(0.4, 0.6);
    await advance(10000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    expect(unlocked()).toBe(true);
    view.unmount();
  });
});

describe("G3: a stale re-read while this tab's start request is out", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("a read before the server claims this tab's job keeps the typo list locked until that job ends", async () => {
    const view = await setup('idle');
    // The start request stays out until the server claims the job.
    let claim: (() => void) | null = null;
    h.trimPost = () => new Promise((res) => {
      claim = () => {
        jobState = 'processing';
        res({ success: true });
      };
    });
    await applyCuts();
    expect(tellKinds()).toEqual(['start']);
    expect(locked()).toBe(true);
    // Another tab's trim committed just before this Apply; this tab still holds the old copy. The server
    // has not claimed this tab's job, so its status reads idle.
    commitTrim();
    await drag(0.4, 0.6);
    await advance(700); // the drag's save met that trim's 409, and the cut panel read the status again
    await advance(4000); // the start request is still out
    expect(tellKinds()).toEqual(['start']);
    expect(locked()).toBe(true);
    // The server claims this tab's job and answers; the job runs.
    await act(async () => { claim!(); });
    await advance(4000);
    expect(tellKinds()).toEqual(['start']);
    expect(locked()).toBe(true);
    // The job ends.
    const endedAt = Date.now();
    commitTrim();
    await advance(3000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    expect(h.tells[1].at).toBeGreaterThan(endedAt);
    // The list is on the new lines and a fix saves without a message.
    const before = h.toasts.length;
    await typeOn('two', 'N');
    await advance(3000);
    expect(srv.overrides.map((o) => o.text)).toContain('fix:two:N');
    expect(h.toasts.slice(before)).toEqual([]);
    expect(srv.violations).toEqual([]);
    view.unmount();
  });
});

describe('G6: the poll gave up, then the job ended', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a job that failed unlocks the typo list with no Check again and no re-read', async () => {
    const view = await setup('processing');
    await advance(PAST_THE_CAP);
    expect(screen.queryByText(/Still processing/i)).not.toBeNull();
    expect(locked()).toBe(true);
    jobState = 'failed';
    await advance(20000);
    expect(tellKinds()).toEqual(['start', 'failed']);
    expect(unlocked()).toBe(true);
    expect(screen.queryByText(/Still processing/i)).toBeNull();
    view.unmount();
  });

  it('a job that applied lands, with the editor told once, with no Check again and no re-read', async () => {
    const view = await setup('processing');
    await advance(PAST_THE_CAP);
    commitTrim();
    await advance(20000);
    expect(tellKinds()).toEqual(['start', 'applied']);
    expect(unlocked()).toBe(true);
    await typeOn('two', 'N');
    await advance(3000);
    expect(srv.overrides.map((o) => o.text)).toContain('fix:two:N');
    view.unmount();
  });

  it('a job still running keeps the list locked and says "Still processing"', async () => {
    const view = await setup('processing');
    await advance(PAST_THE_CAP + 60000);
    expect(tellKinds()).toEqual(['start']);
    expect(locked()).toBe(true);
    expect(screen.queryByText(/Still processing/i)).not.toBeNull();
    view.unmount();
  });
});
