// Fix wave 6: F-R6 (the typo list stays locked after the cut panel's poll gave up) and U6 (a stopped post,
// a later retry that fails with the editor open, then a close: one message). The real cut panel runs
// against a fake server that holds the clip, the caption rev check and the trim job.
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
type Chip = 'ok' | 'retrying' | 'failed';

const h = vi.hoisted(() => ({
  seq: 0,
  toasts: [] as Array<{ kind: string; text: string; seq: number }>,
  busy: 0,
  cut: null as null | Record<string, (...a: unknown[]) => void>,
  player: null as null | Record<string, unknown>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  goOut: null as unknown as (...a: unknown[]) => Promise<unknown>,
  snapshot: (() => []) as () => string[],
  chip: (() => 'ok') as () => 'ok' | 'retrying' | 'failed',
  waits: [] as Array<{ ok: boolean; start: number; end: number; server: string[]; chip: 'ok' | 'retrying' | 'failed' }>,
}));

vi.mock('@/lib/api-client', () => ({
  api: {
    clips: {
      getClip: (...a: unknown[]) => h.getClip(...a),
      getCaptions: (...a: unknown[]) => h.getCaptions(...a),
      updateClip: (...a: unknown[]) => h.updateClip(...a),
      getTrimStatus: (...a: unknown[]) => (h as unknown as { trimStatus: (...a: unknown[]) => Promise<unknown> }).trimStatus(...a),
      trim: () => Promise.resolve({ success: true }),
      resetTrim: () => Promise.resolve({ success: true }),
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
    h.toasts.push({ kind, text: String(text), seq: ++h.seq });
  };
  return { toast: Object.assign(say('plain'), { warning: say('warning'), error: say('error'), success: () => {} }) };
});
vi.mock('@/lib/deploy-version', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/deploy-version')>()),
  markBusy: () => {
    h.busy += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      h.busy -= 1;
    };
  },
}));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({ PlatformMultiPicker: () => null }));
// The player: the caption drag comes in through it, and it shows the position the editor holds.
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

vi.mock('../ClipCleanBanner', () => ({ ClipCleanBanner: () => null }));
vi.mock('../CaptionStylePopover', () => ({ CaptionStylePopover: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/tour/tours/clip-editor', () => ({ ClipEditorTour: () => null }));
// The real Post now and Schedule, with the wait before them recorded: when it started and ended,
// how it ended, what the server held at that moment, and what the save chip said.
vi.mock('../VisualPostActions', async (importOriginal) => {
  const real = await importOriginal<typeof import('../VisualPostActions')>();
  const Real = real.VisualPostActions;
  return {
    VisualPostActions: (p: React.ComponentProps<typeof Real>) => {
      const wait = async () => {
        const start = ++h.seq;
        try {
          await p.beforeSubmit?.();
          h.waits.push({ ok: true, start, end: ++h.seq, server: h.snapshot(), chip: h.chip() });
        } catch (e) {
          h.waits.push({ ok: false, start, end: ++h.seq, server: h.snapshot(), chip: h.chip() });
          throw e;
        }
      };
      return <Real {...p} beforeSubmit={wait} />;
    },
  };
});

import ClipEditorModal from '../ClipEditorModal';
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
/** A caption position as an edit's text, so fixes and positions are checked the same way. */
const posText = (p: XY | null | undefined) => (p ? `pos:${p.x},${p.y}` : 'pos:none');

const srv = {
  rev: 3,
  trimmed: false,
  gone: false,
  overrides: [] as Fix[],
  posXY: undefined as XY | undefined,
  /** Every fix and position text any accepted write carried. */
  accepted: new Set<string>(),
  refusals: 0,
  violations: [] as string[],
};
const lines = () => (srv.trimmed ? NEW : OLD);
function resetServer() {
  Object.assign(srv, {
    rev: 3, trimmed: false, gone: false, overrides: [{ index: 0, text: SAVED }], posXY: undefined,
    accepted: new Set([SAVED]), refusals: 0, violations: [],
  });
}
function clipOf(): VideoClip {
  return {
    ...BASE,
    captionRev: srv.rev,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })), ...(srv.posXY ? { positionXY: srv.posXY } : {}) },
    sourceRanges: srv.trimmed
      ? [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }]
      : [range(10, 20), range(30, 40), range(50, 60)],
    ...(srv.trimmed
      ? { originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)], trimmedUrl: 'https://x/trim.mp4', duration: 20, isTrimmed: true }
      : {}),
  } as unknown as VideoClip;
}
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});
const networkError = () => new Error('Network Error');

/** What the PATCH route does with a body: refuse it, meet the rev check, or save it. */
function serve(body: Body): Reply {
  if (srv.gone) {
    srv.refusals += 1;
    return { ok: false, err: statusError(404, 'NOT_FOUND') };
  }
  // Validation runs before the rev check, like the route's schema.
  if (body.segmentOverrides?.some((o) => o.text.endsWith(':BAD'))) {
    srv.refusals += 1;
    return { ok: false, err: statusError(400, 'VALIDATION_ERROR') };
  }
  const captionKeys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined || body.captionSizeScale !== undefined;
  if (captionKeys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== srv.rev) {
    return { ok: false, err: statusError(409, 'CAPTION_CONFLICT', clipOf()) };
  }
  if (body.segmentOverrides) {
    for (const o of body.segmentOverrides) {
      const madeFor = o.text.split(':')[1];
      if (lines()[o.index] !== madeFor) {
        srv.violations.push(`(a) "${o.text}" was written onto line ${o.index} (${lines()[o.index] ?? 'no such line'})`);
      }
    }
    srv.overrides = body.segmentOverrides.map((o) => ({ ...o }));
    for (const o of body.segmentOverrides) srv.accepted.add(o.text);
  }
  if (body.captionPositionXY !== undefined) {
    srv.posXY = body.captionPositionXY ?? undefined;
    srv.accepted.add(posText(body.captionPositionXY));
  }
  if (captionKeys) srv.rev += 1;
  return { ok: true, value: { data: { clip: clipOf() } } };
}
/** The trim job commits: saved fixes move to their line's new index (a fix on a removed line goes). */
function serverTrim() {
  srv.overrides = srv.overrides.flatMap((o) => {
    const j = NEW.indexOf(OLD[o.index]);
    return j >= 0 ? [{ index: j, text: o.text }] : [];
  });
  srv.trimmed = true;
  srv.rev += 1;
}
/** Another tab or MCP saves the caption position: the rev moves, the lines do not. */
function otherTabSaves() {
  srv.posXY = { x: 0.7, y: 0.2 };
  srv.rev += 1;
}

/** How the next PATCH is answered: served now, held on the wire, lost on the network, or served after another tab saved. */
type Plan = 'serve' | 'hang' | 'net';
type PlanOrBump = Plan | 'bump';
const wire = {
  plans: [] as PlanOrBump[],
  down: false,
  hung: [] as Array<{ body: Body; answer: (r: Reply) => void }>,
  calls: 0,
  /** Every PATCH with the moment its answer reached the editor (null while it is on the wire). */
  log: [] as Array<{ body: Body; answered: number | null }>,
  wentOut: [] as Array<{ seq: number; server: string[] }>,
};
/** A slow read-back: GET clip held from the landing until the harness lets it go. It answers with the clip as it was asked for. */
const readBack = { hold: false, held: [] as Array<() => void> };
const chipNow = (): Chip => (screen.queryByText('Not saved') ? 'failed' : screen.queryByText(/retrying/i) ? 'retrying' : 'ok');
function installServer() {
  h.getClip = () => {
    const clip = clipOf();
    if (readBack.hold) return new Promise((res) => { readBack.held.push(() => res({ data: { clip } })); });
    return Promise.resolve({ data: { clip } });
  };
  h.getCaptions = () =>
    Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings,
        editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  h.updateClip = ((...a: unknown[]) => {
    const body = a[2] as Body;
    wire.calls += 1;
    const entry = { body, answered: null as number | null };
    wire.log.push(entry);
    const plan = wire.plans.shift() ?? (wire.down ? 'net' : 'serve');
    if (plan === 'net') {
      entry.answered = ++h.seq;
      return Promise.reject(networkError());
    }
    if (plan === 'hang') {
      return new Promise((resolve, reject) => {
        wire.hung.push({
          body,
          answer: (r) => {
            entry.answered = ++h.seq;
            if (r.ok) resolve(r.value);
            else reject(r.err);
          },
        });
      });
    }
    if (plan === 'bump') otherTabSaves();
    const r = serve(body);
    entry.answered = ++h.seq;
    return r.ok ? Promise.resolve(r.value) : Promise.reject(r.err);
  }) as Call;
  h.goOut = (() => {
    wire.wentOut.push({ seq: ++h.seq, server: h.snapshot() });
    return Promise.resolve({ success: true, data: { failures: [] } });
  }) as Call;
  h.snapshot = () => [...srv.overrides.map((o) => o.text), posText(srv.posXY)];
  h.chip = chipNow;
}

// ---- the editor ----

/** Like the real parents: closing the editor unmounts it. */
function Host({ clip }: { clip: VideoClip }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return <ClipEditorModal open onClose={() => setOpen(false)} clip={clip} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />;
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const inputFor = (line: string) => listInputs().find((i) => i.value === `line ${line}` || i.value.startsWith(`fix:${line}:`));
const editorOpen = () => !!document.querySelector('[data-tour="clip-editor-transcript"]');
/** The caption position the editor shows (the player's prop). */
const shownPosition = () => posText(h.player?.captionPositionXY as XY | undefined);


const cutOf = (n: number, start: number, end: number) => ({ n, start, end, removed: false, originalStart: start, originalEnd: end });
let jobState: 'processing' | 'idle' = 'processing';
(h as unknown as { trimStatus: () => Promise<unknown> }).trimStatus = async () => ({
  data: {
    trimStatus: jobState, trimError: null, trimNotes: null, isTrimmed: srv.trimmed,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'https://x/trim.mp4', thumbnailUrl: null }, rangeTrim: true, captionRev: srv.rev,
    cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40), cutOf(3, 50, 60)],
  },
});


async function setup(job: 'processing' | 'idle' = 'idle') {
  resetServer();
  Object.assign(wire, { plans: [], down: false, hung: [], calls: 0, log: [], wentOut: [] });
  Object.assign(readBack, { hold: false, held: [] });
  h.toasts.length = 0; h.waits.length = 0; h.busy = 0; h.player = null;
  installServer();
  jobState = job;
  const view = render(<Host clip={clipOf()} />);
  await advance(20);
  return view;
}
async function typeOn(line: string, tag: string) {
  for (let i = 0; i < 40 && !(inputFor(line) && !inputFor(line)!.disabled); i += 1) await advance(250);
  const el = inputFor(line);
  if (!el || el.disabled) throw new Error(`list locked on ${line}`);
  fireEvent.change(el, { target: { value: `fix:${line}:${tag}` } });
}

describe('F-R6: the poll gave up, the job landed unseen, a 409 re-reads the cuts', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('unlocks the typo list when the re-read says the job is done', async () => {
    const again = await setup('processing');
    await advance(50);
    expect(listInputs().every((i) => i.disabled)).toBe(true);
    await advance(6 * 60 * 1000 + 10000);
    expect(screen.queryByText(/Still processing/i)).not.toBeNull();
    // The job commits on the server; the poll has stopped, so this tab does not see it.
    serverTrim();
    jobState = 'idle';
    await act(async () => { (h.player!.onCaptionPositionChange as (p: XY) => void)({ x: 0.4, y: 0.6 }); });
    await advance(5000);
    expect(screen.queryByText(/Still processing/i)).toBeNull();
    expect(listInputs().length).toBeGreaterThan(0);
    expect(listInputs().map((i) => i.disabled)).toEqual(listInputs().map(() => false));
    expect(srv.posXY).toEqual({ x: 0.4, y: 0.6 });
    again.unmount();
  });
});

describe('U6: a close after a stopped post and a later failed retry', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('says the edit was lost once, not twice', async () => {
    await setup();
    wire.down = true;
    await typeOn('two', 'A');
    // Post now while the fix is still in the debounce: its two tries use attempts 1 and 2.
    fireEvent.click(screen.getByText('Post now'));
    await advance(0);
    await advance(50);
    expect(h.waits[0]?.ok).toBe(false);
    // The next retry (5 s) fails with the editor open; the chip still says retrying.
    await advance(5100);
    expect(chipNow()).toBe('retrying');
    fireEvent.click(screen.getByLabelText('Close'));
    await advance(60000);
    expect(h.toasts.map((m) => m.text)).toEqual(["Your last caption edit didn't save, so nothing was posted. Try again."]);
    expect(h.busy).toBe(0);
  });
});
