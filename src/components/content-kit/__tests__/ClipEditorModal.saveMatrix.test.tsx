// The caption save, trim and post logic of the clip editor, as one matrix. Rows are what the editor
// holds when something happens; columns are what happens. Every cell checks the same five rules:
//   (a) no typo fix is ever written onto a line it was not made for;
//   (b) every lost edit (a typo fix or a caption position) has its own message: one said after the
//       edit's last answer, or the stopped post's "didn't save" for an edit it named when the editor
//       closes during or right after the stop (before the chip says "Not saved"); a drag the user
//       replaced with a later one is not lost; and no more messages than lost or shown-unsaved edits,
//       where a loss after a stopped post gets its own;
//   (c) Post now or Schedule never goes out while an edit is unsaved or was lost, and a stopped post
//       says so in exactly one message that says nothing was posted and names its cause (never the
//       generic fallback); a post with nothing lost or refused (no event, one network blip, or one
//       rev-only 409) goes out, exactly once; and what goes out carries the video of the cut the
//       server has at that moment, never the one from before a trim (fix wave 8); and nothing goes out
//       while this tab's own trim runs: a post whose wait ends then stops with the one plain message
//       "Your trim is still running." (fix wave 9), never said when no job of this tab runs;
//   (d) the save chip ends true: never "retrying" with nothing to retry, and its Retry saves;
//   (e) nothing typed after a reseed is dropped;
//   (f) one tell per trim job (invariant A): for each job the cut panel told the editor started, the
//       editor hears at most one outcome (applied or failed), and exactly one when the job ends in the
//       cell, and the typo list stays locked while this tab's job runs. An editor closed mid-job tells
//       nothing more; the one opened after it tells that job's start and outcome, once each.
// The cut panel is the real one: Apply in its open panel starts the job, its poll lands it, and the
// re-read after a 409, Check again and a read while the start request is out are its own code.
// A fake server holds the clip: the caption rev check (409 CAPTION_CONFLICT with the fresh clip), the
// trim (moves saved fixes to the new lines and bumps the rev), and refusals (400 for a bad text, 404
// once the clip is gone), and the trim job (claimed by the start request, committed by the harness).
// A typo fix reads "fix:<line>:<tag>", so the server can tell which line it
// was made for. Post now and Schedule are the real buttons; the wait before them is recorded, and a
// trim that comes with a post is checked to land inside that wait.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React, { useEffect, useState } from 'react';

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
  /** What the cut panel told the editor, in order. */
  tells: [] as Array<{ kind: 'start' | 'applied' | 'failed'; seq: number }>,
  player: null as null | Record<string, unknown>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimStatus: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimPost: null as unknown as () => Promise<unknown>,
  goOut: null as unknown as (...a: unknown[]) => Promise<unknown>,
  snapshot: (() => []) as () => string[],
  chip: (() => 'ok') as () => 'ok' | 'retrying' | 'failed',
  waits: [] as Array<{ ok: boolean; start: number; end: number; server: string[]; chip: 'ok' | 'retrying' | 'failed' }>,
  /** While set, the cut panel's next read for a new refreshKey is held (the staleRead column). */
  holdReread: false,
  holdNextRead: false,
  lastRefreshKey: null as number | null,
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
// The real cut panel, with what it tells the editor recorded.
vi.mock('../ClipCutTrimControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ClipCutTrimControls')>();
  const Real = real.ClipCutTrimControls;
  const tell = (kind: 'start' | 'applied' | 'failed') => h.tells.push({ kind, seq: ++h.seq });
  return {
    ...real,
    ClipCutTrimControls: (p: React.ComponentProps<typeof Real>) => {
      // A new refreshKey makes the panel read again, right after this render: hold that read when armed.
      if (h.holdReread && h.lastRefreshKey !== null && p.refreshKey !== h.lastRefreshKey) h.holdNextRead = true;
      h.lastRefreshKey = p.refreshKey;
      return (
        <Real
          {...p}
          onTrimStart={() => { tell('start'); p.onTrimStart?.(); }}
          onTrimFailed={() => { tell('failed'); p.onTrimFailed?.(); }}
          onTrimApplied={(m, b) => { tell('applied'); p.onTrimApplied(m, b); }}
        />
      );
    },
  };
});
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
import { resetCutsSession } from '../__fixtures__/cutPanel';
import { CUTS_TRIM_POLL_MAX_MS } from '../useTrimJob';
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
  /** 0: not trimmed; 1: cut 2 removed; 2 and up: the same lines, rendered again. */
  trims: 0,
  gone: false,
  overrides: [] as Fix[],
  posXY: undefined as XY | undefined,
  /** Every fix and position text any accepted write carried. */
  accepted: new Set<string>(),
  refusals: 0,
  violations: [] as string[],
};
const lines = () => (srv.trims > 0 ? NEW : OLD);
function resetServer() {
  Object.assign(srv, {
    rev: 3, trims: 0, gone: false, overrides: [{ index: 0, text: SAVED }], posXY: undefined,
    accepted: new Set([SAVED]), refusals: 0, violations: [],
  });
}
function clipOf(): VideoClip {
  return {
    ...BASE,
    captionRev: srv.rev,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })), ...(srv.posXY ? { positionXY: srv.posXY } : {}) },
    sourceRanges: srv.trims > 0
      ? [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }]
      : [range(10, 20), range(30, 40), range(50, 60)],
    ...(srv.trims > 0
      ? {
          originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)],
          trimmedUrl: `https://x/trim${srv.trims}.mp4`, duration: 20, isTrimmed: true,
        }
      : {}),
  } as unknown as VideoClip;
}
/** The video a post of the clip must carry: the server's cut (trimmedUrl, else the master). */
const serverMedia = () => (srv.trims > 0 ? `https://x/trim${srv.trims}.mp4` : 'https://x/master.mp4');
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
/**
 * The trim job, as GET .../trim reads it. A start request claims it (held while `hold`, until released;
 * with `lose`, claimed and then its answer lost on the network).
 */
type JobState = 'idle' | 'processing' | 'failed';
const job = { state: 'idle' as JobState, hold: false, lose: false, claims: [] as Array<() => void> };
/**
 * A trim job commits (this tab's or another's): saved fixes move to their line's new index (a fix on a
 * removed line goes), the rev moves once, and the job reads idle. A later trim renders the same lines again.
 */
function serverTrim() {
  if (srv.trims === 0) {
    srv.overrides = srv.overrides.flatMap((o) => {
      const j = NEW.indexOf(OLD[o.index]);
      return j >= 0 ? [{ index: j, text: o.text }] : [];
    });
  }
  srv.trims += 1;
  srv.rev += 1;
  job.state = 'idle';
}
const cutOf = (n: number, start: number, end: number, removed = false) => ({
  n, start, end, removed, originalStart: start, originalEnd: end,
});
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
  wentOut: [] as Array<{ seq: number; server: string[]; media: string[]; serverMedia: string }>,
};
/** Cut-panel reads held by the staleRead column, answered later with the state they read. */
const statusHold = { held: [] as Array<() => void> };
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
  h.trimStatus = async (...a: unknown[]) => {
    const answer = {
      data: {
        trimStatus: job.state, trimError: job.state === 'failed' ? 'The render failed.' : null, trimNotes: null,
        isTrimmed: srv.trims > 0, startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
        media: { url: serverMedia(), thumbnailUrl: null },
        rangeTrim: true, captionRev: srv.rev,
        cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40, srv.trims > 0), cutOf(3, 50, 60)],
      },
    };
    const opts = a[2] as { includeTimeline?: boolean } | undefined;
    if (!opts?.includeTimeline && h.holdNextRead) {
      h.holdNextRead = false;
      return new Promise((res) => { statusHold.held.push(() => res(answer)); });
    }
    return answer;
  };
  h.trimPost = () => {
    if (job.lose) {
      job.state = 'processing';
      return Promise.reject(networkError());
    }
    if (!job.hold) {
      job.state = 'processing';
      return Promise.resolve({ success: true });
    }
    return new Promise((res) => {
      job.claims.push(() => {
        job.state = 'processing';
        res({ success: true });
      });
    });
  };
  h.goOut = ((...a: unknown[]) => {
    const req = a[0] as { media_urls?: string[] };
    wire.wentOut.push({ seq: ++h.seq, server: h.snapshot(), media: req.media_urls ?? [], serverMedia: serverMedia() });
    return Promise.resolve({ success: true, data: { failures: [] } });
  }) as Call;
  h.snapshot = () => [...srv.overrides.map((o) => o.text), posText(srv.posXY)];
  h.chip = chipNow;
}

// ---- the editor ----

/** Like the real parents: closing the editor unmounts it; opening it again mounts a fresh one from their (stale) copy. */
const host = { reopen: null as null | (() => void) };
function Host({ clip }: { clip: VideoClip }) {
  const [s, setS] = useState({ open: true, n: 0 });
  // The host stays mounted while the editor is closed, so this stays set.
  useEffect(() => {
    host.reopen = () => setS((x) => ({ open: true, n: x.n + 1 }));
  }, []);
  if (!s.open) return null;
  return (
    <ClipEditorModal
      key={s.n}
      open
      onClose={() => setS((x) => ({ ...x, open: false }))}
      clip={clip}
      uploadId="u1"
      onExport={() => {}}
      instagramCaption="a caption"
    />
  );
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const inputFor = (line: string) => listInputs().find((i) => i.value === `line ${line}` || i.value.startsWith(`fix:${line}:`));
const editorOpen = () => !!document.querySelector('[data-tour="clip-editor-transcript"]');
const listLocked = () => listInputs().length > 0 && listInputs().every((i) => i.disabled);
/** The caption position the editor shows (the player's prop). */
const shownPosition = () => posText(h.player?.captionPositionXY as XY | undefined);

// ---- the matrix ----

/**
 * Rows: what the editor holds.
 *   idle             a fix saved earlier, nothing pending
 *   debounce         a typo fix waiting in the 600 ms debounce
 *   inflight         a typo fix on the wire
 *   inflightWaiting  a typo fix on the wire, and another edit waiting behind it
 *   retry            a typo fix lost on the network, its retry timer running
 *   failed           the retries used up: "Not saved" with Retry
 *   refused          a typo fix the server refused (400), already reported
 *   position         a caption position change (a drag) on the wire
 */
type Row = 'idle' | 'debounce' | 'inflight' | 'inflightWaiting' | 'retry' | 'failed' | 'refused' | 'position';
/**
 * Columns: what happens. Each runs without a post, and with Post now or Schedule pressed first (so the
 * post waits through it); 'none' with a post is the plain Post now and Schedule columns.
 *   trimHere          a trim lands in this tab: Apply in the cut panel, the job commits, the poll lands
 *                     it. With a save on the wire, its answer comes at one of
 *                     six times: served and answered before the landing (ok-early), a 409 before the
 *                     landing (409-early, which is the 409's re-read of the cuts seeing the job over
 *                     before the poll does), a 409 after it (409-late), a network failure after it
 *                     (net-late), served before the trim but answered after the landing
 *                     (stale-ok-late), or served before the trim with the answer lost after the
 *                     landing (stale-net-late). The late ones type a fix on the new lines first.
 *                     In the debounce, retry and failed rows a post's own save is held on the wire,
 *                     so the trim lands inside the post's wait and that save meets a 409 after it.
 *   trimHere:slow     the same trim with a slow read-back. A save on the wire is answered while the
 *                     read-back is out (a 409, or a network failure for slow-net), then the caption is
 *                     dragged and its save goes out before the read-back lands. The read-back lands, a
 *                     fix is typed on the new lines, and only then is the drag's save answered.
 *   trimHere:reread   the rows with nothing on the wire: the job commits between two poll reads and a
 *                     save meets its 409 first (the row's own save, or a drag in idle and refused), so
 *                     the 409's re-read of the cuts sees the job over before the poll does.
 *   trimHere:checkAgain  the poll gives up at the cap; the job commits; Check again resumes the poll,
 *                     and a save meets the commit's 409 before the resumed poll's first read, so the
 *                     409's re-read races it.
 *   trimHere:gaveUp   the poll gives up at the cap; the job commits (or fails, gaveUp-failed) after it
 *                     and the slow check that follows the cap lands it. These three only in the rows
 *                     that keep their state for the 6 minutes (not debounce or retry, whose save goes
 *                     out within 17 s).
 *   trimHere:staleStart  another tab's trim commits just before this tab's Apply; the start request
 *                     stays out (the server has not claimed it) while a save meets that trim's 409, so
 *                     the cut panel reads the cuts during the start request; then the server claims the
 *                     job, and it commits.
 *   trimHere:lostStart  the server claims the job but the start's answer is lost on the network: the
 *                     editor follows the job (the list stays locked) and it lands applied once it commits.
 *   trimHere:reopen   the editor closes while this tab's job runs and opens again (a fresh editor from
 *                     the parent's stale copy); the job lands in the new one. No post: a post waiting
 *                     across a close is the close:* columns.
 *   trimHere:staleRead  another tab's trim commits while this tab's job runs, and a save meets its 409,
 *                     so the cut panel reads again; that read is held (it read "processing"). This tab's
 *                     job then fails and lands; only then does the held read answer.
 *   trimElsewhere     a trim in another tab or MCP: the save meets a 409 whose clip was trimmed
 *   revOnly409        another tab saved: one 409, the lines did not move
 *   second409         another tab saved twice: the re-send meets a 409 too
 *   network:blip|down one failure, or the network stays down until the end
 *   refuse:400|404    the server refuses the save (a bad text, or the clip is gone)
 *   close:healthy|down  the editor closes
 *   close:late        the network goes down and stays down; the retries run out with the editor open
 *                     ("Not saved"), and only then does the editor close
 */
type Event =
  | 'none'
  | 'trimHere'
  | 'trimHere:ok-early'
  | 'trimHere:409-early'
  | 'trimHere:409-late'
  | 'trimHere:net-late'
  | 'trimHere:stale-ok-late'
  | 'trimHere:stale-net-late'
  | 'trimHere:slow'
  | 'trimHere:slow-net'
  | 'trimHere:reread'
  | 'trimHere:checkAgain'
  | 'trimHere:gaveUp'
  | 'trimHere:gaveUp-failed'
  | 'trimHere:staleStart'
  | 'trimHere:lostStart'
  | 'trimHere:reopen'
  | 'trimHere:staleRead'
  | 'trimElsewhere'
  | 'revOnly409'
  | 'second409'
  | 'network:blip'
  | 'network:down'
  | 'refuse:400'
  | 'refuse:404'
  | 'close:healthy'
  | 'close:down'
  | 'close:late';
type Post = 'none' | 'postNow' | 'schedule';

const ROWS: Row[] = ['idle', 'debounce', 'inflight', 'inflightWaiting', 'retry', 'failed', 'refused', 'position'];
const POSTS: Post[] = ['none', 'postNow', 'schedule'];
const ANSWERS: Event[] = ['trimElsewhere', 'revOnly409', 'second409', 'network:blip', 'network:down', 'refuse:400', 'refuse:404'];
const LATE_TRIMS: Event[] = [
  'trimHere:ok-early', 'trimHere:409-early', 'trimHere:409-late', 'trimHere:net-late', 'trimHere:stale-ok-late', 'trimHere:stale-net-late',
];
/** Columns past the poll's cap. */
const CAPPED: Event[] = ['trimHere:checkAgain', 'trimHere:gaveUp', 'trimHere:gaveUp-failed'];
/** Columns where nothing is lost or refused: a waiting post must go out, once. */
const RECOVERS: Event[] = ['none', 'network:blip', 'revOnly409'];
const onTheWire = (row: Row) => row === 'inflight' || row === 'inflightWaiting' || row === 'position';
const nothingPending = (row: Row) => row === 'idle' || row === 'refused';

function eventsFor(row: Row): Event[] {
  // Only a save already on the wire when the trim starts can be answered at different times around
  // the landing. In the debounce row the list locks at trim start and the debounced save goes out
  // within 600 ms, before the first poll (1.5 s) can see the job land, so it is answered first; in
  // the retry and failed rows the save waits for a timer or a click. A save there that meets the
  // trim's commit before this tab sees it is the trimElsewhere column. With a post, the post's own
  // save is the one on the wire (see trimHere).
  // A save on the wire meets the 409 of a commit the poll has not read yet in 409-early; the other rows
  // get trimHere:reread for it.
  const trims: Event[] = onTheWire(row)
    ? [...LATE_TRIMS, 'trimHere:slow', 'trimHere:slow-net']
    : ['trimHere', 'trimHere:slow', 'trimHere:reread'];
  // A debounced save goes out within 600 ms and a retry within 17 s: by the 6 minute cap those rows
  // are another row.
  const capped = row === 'debounce' || row === 'retry' ? [] : CAPPED;
  // A position save carries no text, and the server clamps positions: it is never refused with a 400.
  const answers = row === 'position' ? ANSWERS.filter((e) => e !== 'refuse:400') : ANSWERS;
  return [
    'none', ...trims, ...capped, 'trimHere:staleStart', 'trimHere:lostStart', 'trimHere:reopen', 'trimHere:staleRead',
    ...answers, 'close:healthy', 'close:down', 'close:late',
  ];
}

/** Why a cell cannot happen, or null when it can. */
function cannotHappen(row: Row, event: Event, post: Post): string | null {
  if (event === 'none' && post === 'none') return 'no column: nothing happens';
  if (event === 'trimHere:reopen' && post !== 'none') return 'the column follows the job across a reopen; a post waiting across a close is the close:* columns';
  if (nothingPending(row)) {
    // A 409, a network failure or a refusal answers a request. With nothing pending there is none on
    // the wire, and the first edit afterwards makes this the debounce row (trimElsewhere, which needs
    // no request to happen, is kept: its first edit meets the 409).
    if (ANSWERS.includes(event) && event !== 'trimElsewhere') return 'no request on the wire for the answer to land on';
    // With nothing pending the post does not wait: it is out before anything else can happen, which
    // is the plain Post now and Schedule columns.
    if (event !== 'none' && post !== 'none') return 'the post does not wait, so nothing can happen during it';
    // Closing sends nothing when nothing is pending, so the network has no part in it.
    if (event === 'close:down' || event === 'close:late') return 'nothing is sent on close, so it is close:healthy';
  }
  return null;
}

type Phase = 'pre' | 'during' | 'reseed' | 'after';
/** `replaced`: the user typed over it before any answer came for it, so it is not a loss. */
type Edit = { kind: 'fix' | 'pos'; line: string; text: string; phase: Phase; seq: number; replaced?: boolean };
const DIDNT_SAVE = "Your last caption edit didn't save, so nothing was posted. Try again.";
const FALLBACK = 'Your caption edits were not saved.';
const TRIM_RUNNING = 'Your trim is still running. Post when it finishes.';

async function runCell(row: Row, event: Event, post: Post): Promise<string[]> {
  const problems: string[] = [];
  resetServer();
  Object.assign(wire, { plans: [], down: false, hung: [], calls: 0, log: [], wentOut: [] });
  Object.assign(readBack, { hold: false, held: [] });
  h.toasts.length = 0;
  h.waits.length = 0;
  h.busy = 0;
  h.tells.length = 0;
  h.player = null;
  Object.assign(job, { state: 'idle', hold: false, lose: false, claims: [] });
  Object.assign(h, { holdReread: false, holdNextRead: false, lastRefreshKey: null });
  statusHold.held.length = 0;
  resetCutsSession();
  installServer();
  const edits: Edit[] = [];
  let phase: Phase = 'pre';
  let pressSeq = Infinity;
  /** What the save chip said when the editor was closed (null: not closed). */
  let closeChip: Chip | null = null;
  /** When this tab's trim job ended for the editor (null: no landing). */
  let landedAt: number | null = null;
  /** The first time the typo list was open while this tab's trim job ran (null: never). */
  let openWhileRunning: string | null = null;
  /** When the editor was opened again after a close (trimHere:reopen; null: never). */
  let reopenSeq: number | null = null;
  const checkLocked = (when: string) => {
    if (openWhileRunning === null && editorOpen() && !listLocked()) openWhileRunning = when;
  };

  /** Types a fix on a line, waiting for the list to unlock first (a trim locks it until it reloads). */
  const type = async (line: string, tag: string, as?: Phase) => {
    for (let i = 0; i < 40 && !(inputFor(line) && !inputFor(line)!.disabled); i += 1) await advance(250);
    const el = inputFor(line);
    if (!el || el.disabled) {
      problems.push(`(e) could not type on line "${line}": the list stayed locked`);
      return;
    }
    const text = `fix:${line}:${tag}`;
    // Typing over a fix the list still shows, before any answer came for it, replaces it.
    const over = edits.find((x) => x.kind === 'fix' && x.text === el.value);
    if (over && !wire.log.some((r) => r.answered !== null && !!r.body.segmentOverrides?.some((o) => o.text === over.text))) {
      over.replaced = true;
    }
    fireEvent.change(el, { target: { value: text } });
    edits.push({ kind: 'fix', line, text, phase: as ?? phase, seq: ++h.seq });
  };
  /** Drags the caption to a new place (its save follows the 600 ms debounce). */
  const drag = async (x: number, y: number, as?: Phase) => {
    const move = h.player?.onCaptionPositionChange as undefined | ((p: XY) => void);
    if (!move) {
      problems.push('harness: no player to drag on');
      return;
    }
    await act(async () => { move({ x, y }); });
    edits.push({ kind: 'pos', line: 'pos', text: posText({ x, y }), phase: as ?? phase, seq: ++h.seq });
  };
  const answerHung = async (how: 'serve' | 'net') => {
    const t = wire.hung.shift();
    if (!t) {
      problems.push('harness: no request on the wire');
      return;
    }
    await act(async () => {
      t.answer(how === 'serve' ? serve(t.body) : { ok: false, err: networkError() });
    });
    await advance(0);
  };
  const clickRetry = () => {
    const button = screen.queryByText('Not saved')?.parentElement?.querySelector('button');
    if (button) fireEvent.click(button);
    return !!button;
  };
  const pressPost = async () => {
    if (post === 'none') return;
    pressSeq = ++h.seq;
    phase = 'during';
    if (post === 'postNow') {
      fireEvent.click(screen.getByText('Post now'));
    } else {
      fireEvent.click(screen.getByText('Schedule'));
      fireEvent.change(document.querySelector('input[type="datetime-local"]')!, { target: { value: '2030-01-01T10:00' } });
      fireEvent.click(screen.getByText('Confirm schedule'));
    }
    await advance(0);
  };
  /** Sends the save the event acts on, unless it is already on the wire or the post's flush sent it. */
  const sendTarget = async (how: 'serve' | 'net' = 'serve') => {
    if (onTheWire(row)) return answerHung(how);
    if (post !== 'none') return;
    if (row === 'debounce') await advance(650);
    else if (row === 'retry') await advance(2100);
    else if (row === 'failed') {
      clickRetry();
      await advance(0);
    }
  };
  /** Apply in the cut panel's open panel (cut 2 removed), then Done: the editor is told the trim started. */
  const trimStart = async () => {
    const adjust = screen.queryByText('Adjust cuts');
    if (!adjust) {
      problems.push('harness: no cut panel to apply from');
      return;
    }
    fireEvent.click(adjust);
    await advance(0);
    const remove = screen.queryByLabelText('Remove cut 2') as HTMLButtonElement | null;
    if (!remove || remove.disabled) {
      problems.push('harness: cut 2 could not be removed');
      return;
    }
    fireEvent.click(remove);
    fireEvent.click(screen.getByText('Apply cuts'));
    await advance(0);
    fireEvent.click(screen.getByText('Done'));
    await advance(0);
    if (!h.tells.some((t) => t.kind === 'start')) problems.push('harness: the editor was not told the trim started');
    checkLocked('when the trim started');
  };
  /** Check again in the open cut panel (after the poll gave up), then Done. */
  const checkAgain = async () => {
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(0);
    const again = screen.queryByText('Check again');
    if (!again) problems.push('harness: no Check again after the cap');
    else fireEvent.click(again);
    fireEvent.click(screen.getByText('Done'));
    await advance(0);
  };
  /**
   * Waits (in small steps) for this tab's job to end for the editor, as its poll lands it. The typo list
   * must stay locked until then.
   */
  const landTrim = async (within = 4000) => {
    const ended = () => h.tells.find((t) => t.kind !== 'start');
    for (let waited = 0; waited < within && !ended(); waited += 50) {
      checkLocked('before the job ended');
      await advance(50);
    }
    const t = ended();
    if (!t) problems.push(`harness: the trim job did not end for the editor within ${within} ms`);
    else landedAt = t.seq;
  };
  const trimLand = async (within?: number) => {
    await landTrim(within);
    await advance(50);
  };
  /** The trim lands and its read-back (GET clip) is held until releaseReadBack. */
  const trimLandSlow = async () => {
    readBack.hold = true;
    await landTrim();
    readBack.hold = false;
    await advance(50);
  };
  /** The save that meets a 409: the one on the wire (or held by the post), the row's own, or a drag. */
  const meet409 = async () => {
    if (onTheWire(row) || post !== 'none') return answerHung('serve');
    if (row === 'debounce') return advance(650);
    if (row === 'retry') return advance(2000);
    if (row === 'failed') {
      clickRetry();
      return advance(0);
    }
    await drag(0.43, 0.63);
    await advance(650);
  };
  const releaseReadBack = async () => {
    const held = readBack.held.splice(0);
    if (!held.length) problems.push('harness: no read-back was held');
    await act(async () => { held.forEach((answer) => answer()); });
    await advance(50);
  };

  const view = render(<Host clip={clipOf()} />);
  await advance(20);
  if (listInputs().length !== 3 || listInputs().some((i) => i.disabled) || !screen.queryByText('Post now') || !screen.queryByText('Adjust cuts')) {
    view.unmount();
    return ['harness: the editor did not load'];
  }

  // ---- the row ----
  const aTag = event === 'refuse:400' ? 'BAD' : 'A';
  switch (row) {
    case 'idle':
      break;
    case 'debounce':
      await type('two', aTag);
      break;
    case 'inflight':
      wire.plans.push('hang');
      await type('two', aTag);
      await advance(650);
      break;
    case 'inflightWaiting':
      wire.plans.push('hang');
      await type('two', aTag);
      await advance(650);
      await type('zero', 'B');
      await advance(650);
      break;
    case 'retry':
      wire.plans.push('net');
      await type('two', aTag);
      await advance(650);
      break;
    case 'failed':
      wire.plans.push('net', 'net', 'net', 'net');
      await type('two', aTag);
      await advance(650 + 2000 + 5000 + 10000 + 100);
      break;
    case 'refused':
      await type('two', 'BAD');
      await advance(650);
      break;
    case 'position':
      wire.plans.push('hang');
      await drag(0.41, 0.61);
      await advance(650);
      break;
  }
  const rowOk =
    (row === 'idle' && wire.calls === 0) ||
    (row === 'debounce' && wire.calls === 0) ||
    (onTheWire(row) && wire.hung.length === 1) ||
    (row === 'retry' && !!screen.queryByText(/retrying/i)) ||
    (row === 'failed' && !!screen.queryByText('Not saved')) ||
    (row === 'refused' && h.toasts.length === 1);
  if (!rowOk) {
    view.unmount();
    return [`harness: the row did not reach its state (${wire.calls} calls, ${h.toasts.length} messages)`];
  }

  // ---- the event ----
  switch (event) {
    case 'none':
      await pressPost();
      await sendTarget();
      break;
    case 'trimHere': {
      // With a post, its own save is held on the wire so the trim lands inside the post's wait.
      const heldByPost = post !== 'none';
      if (heldByPost) wire.plans.push('hang');
      await pressPost();
      await trimStart();
      // The debounced save goes out, and is answered, before the job lands.
      if (row === 'debounce' && post === 'none') await advance(650);
      serverTrim();
      await trimLand();
      if (heldByPost) {
        await type('zero', 'C', 'reseed');
        await advance(650);
        await answerHung('serve');
      }
      break;
    }
    case 'trimHere:ok-early':
      await pressPost();
      await trimStart();
      await answerHung('serve');
      serverTrim();
      await trimLand();
      break;
    case 'trimHere:409-early':
      await pressPost();
      await trimStart();
      serverTrim();
      await answerHung('serve');
      await trimLand();
      break;
    case 'trimHere:409-late':
    case 'trimHere:net-late':
    case 'trimHere:stale-ok-late':
    case 'trimHere:stale-net-late': {
      await pressPost();
      await trimStart();
      const t = wire.hung.shift();
      if (!t) {
        problems.push('harness: no request on the wire');
        break;
      }
      // stale-*: the server saved it before the trim; the answer comes (or is lost) after the landing.
      const stale = event === 'trimHere:stale-ok-late' || event === 'trimHere:stale-net-late';
      const early = stale ? serve(t.body) : null;
      serverTrim();
      await trimLand();
      await type('zero', 'C', 'reseed');
      await advance(650);
      const lost = event === 'trimHere:net-late' || event === 'trimHere:stale-net-late';
      await act(async () => {
        t.answer(lost ? { ok: false, err: networkError() } : early ?? serve(t.body));
      });
      await advance(0);
      break;
    }
    case 'trimHere:slow':
    case 'trimHere:slow-net': {
      // Rows with nothing on the wire: a post's own save is held, so the trim lands inside its wait.
      if (!onTheWire(row) && post !== 'none') wire.plans.push('hang');
      await pressPost();
      await trimStart();
      if (row === 'debounce' && post === 'none') await advance(650);
      serverTrim();
      await trimLandSlow();
      // While the read-back is out: the answer for a save sent before the landing.
      if (wire.hung.length) await answerHung(event === 'trimHere:slow-net' ? 'net' : 'serve');
      // While the read-back is out: a drag, whose save goes out now and is answered last.
      wire.plans.push('hang');
      await drag(0.42, 0.62, phase === 'pre' ? 'reseed' : phase);
      await advance(650);
      await releaseReadBack();
      await type('zero', 'C', 'reseed');
      await advance(650);
      await answerHung('serve');
      break;
    }
    case 'trimHere:reread': {
      // Rows with nothing on the wire. With a post, its own save is held on the wire.
      if (post !== 'none') wire.plans.push('hang');
      await pressPost();
      await trimStart();
      // The retry row's retry goes out 1950 ms from here: commit after the poll's first read (1500 ms).
      if (row === 'retry' && post === 'none') await advance(1550);
      serverTrim();
      if (row === 'retry' && post === 'none') await advance(450);
      else await meet409();
      await trimLand();
      break;
    }
    case 'trimHere:checkAgain':
    case 'trimHere:gaveUp':
    case 'trimHere:gaveUp-failed': {
      // Rows that keep their state through the cap. With a post, its own save is held on the wire.
      if (!onTheWire(row) && post !== 'none') wire.plans.push('hang');
      await pressPost();
      await trimStart();
      await advance(CUTS_TRIM_POLL_MAX_MS + 5000);
      if (!screen.queryByText(/Still processing/)) problems.push('harness: the poll did not give up');
      checkLocked('after the poll gave up');
      if (event === 'trimHere:gaveUp-failed') job.state = 'failed';
      else serverTrim();
      if (event === 'trimHere:checkAgain') {
        await checkAgain();
        await meet409();
        await trimLand();
      } else {
        // Nothing pressed: the slow check that follows the cap lands it.
        await trimLand(20000);
      }
      // After a failed job nothing was reseeded: the list is the one from before the trim.
      await type('zero', 'C', event === 'trimHere:gaveUp-failed' ? undefined : 'reseed');
      await advance(650);
      if (wire.hung.length) await answerHung('serve');
      break;
    }
    case 'trimHere:staleStart': {
      if (!onTheWire(row) && post !== 'none') wire.plans.push('hang');
      await pressPost();
      // Another tab's trim committed; this tab still holds the clip from before it.
      serverTrim();
      job.hold = true;
      await trimStart();
      job.hold = false;
      // A save meets that trim's 409: the cut panel reads the cuts while the start request is out.
      await meet409();
      await advance(3000);
      checkLocked('while the start request was out');
      if (h.tells.some((t) => t.kind !== 'start')) problems.push('(f) a read during the start request ended the job');
      // The server claims this tab's job and answers; a poll read says processing; the job commits.
      const claim = job.claims.shift();
      if (!claim) problems.push('harness: no start request was held');
      else await act(async () => { claim(); });
      await advance(1600);
      checkLocked('while the job ran');
      serverTrim();
      await trimLand();
      break;
    }
    case 'trimHere:lostStart': {
      // With a post, its own save is held on the wire, so the job lands inside the post's wait.
      if (!onTheWire(row) && post !== 'none') wire.plans.push('hang');
      await pressPost();
      job.lose = true;
      await trimStart();
      job.lose = false;
      await advance(2000);
      checkLocked("after the start's answer was lost");
      serverTrim();
      await trimLand();
      await type('zero', 'C', 'reseed');
      await advance(650);
      if (wire.hung.length) await answerHung('serve');
      break;
    }
    case 'trimHere:reopen': {
      await trimStart();
      await advance(2000);
      checkLocked('while the job ran');
      fireEvent.click(screen.getByLabelText('Close'));
      await advance(3000);
      reopenSeq = ++h.seq;
      await act(async () => { host.reopen!(); });
      await advance(100);
      checkLocked('after the editor opened again, while the job ran');
      serverTrim();
      await trimLand();
      await type('zero', 'C', 'reseed');
      await advance(650);
      if (wire.hung.length) await answerHung('serve');
      break;
    }
    case 'trimHere:staleRead': {
      if (!onTheWire(row) && post !== 'none') wire.plans.push('hang');
      await pressPost();
      await trimStart();
      // Another tab's trim commits; this tab's job keeps running.
      serverTrim();
      job.state = 'processing';
      h.holdReread = true;
      await meet409();
      h.holdReread = false;
      if (statusHold.held.length !== 1) problems.push(`harness: ${statusHold.held.length} re-reads held, want 1`);
      job.state = 'failed';
      await trimLand();
      for (const answer of statusHold.held.splice(0)) await act(async () => { answer(); });
      await advance(5000);
      await type('zero', 'C', 'reseed');
      await advance(650);
      if (wire.hung.length) await answerHung('serve');
      break;
    }
    case 'trimElsewhere':
      serverTrim();
      if (row === 'idle') {
        // The first edit after it is made on the old list, and meets the 409.
        await type('zero', 'E1');
        await advance(650);
      } else if (row === 'refused') {
        // The user corrects the refused line on the old list: it meets the 409.
        await type('two', 'GOOD');
        await advance(650);
      } else {
        await pressPost();
        await sendTarget();
      }
      break;
    case 'revOnly409':
      otherTabSaves();
      await pressPost();
      await sendTarget();
      break;
    case 'second409':
      otherTabSaves();
      if (!onTheWire(row)) wire.plans.push('serve');
      wire.plans.push('bump');
      await pressPost();
      await sendTarget();
      break;
    case 'network:blip':
      if (!onTheWire(row)) wire.plans.push('net');
      await pressPost();
      await sendTarget('net');
      break;
    case 'network:down':
      wire.down = true;
      await pressPost();
      await sendTarget('net');
      break;
    case 'refuse:400':
      await pressPost();
      await sendTarget();
      break;
    case 'refuse:404':
      srv.gone = true;
      await pressPost();
      await sendTarget();
      break;
    case 'close:healthy':
    case 'close:down':
      if (event === 'close:down') wire.down = true;
      await pressPost();
      closeChip = chipNow();
      fireEvent.click(screen.getByLabelText('Close'));
      await advance(0);
      if (onTheWire(row)) await answerHung(event === 'close:down' ? 'net' : 'serve');
      break;
    case 'close:late':
      wire.down = true;
      await pressPost();
      if (onTheWire(row)) await answerHung('net');
      await advance(30000);
      closeChip = chipNow();
      fireEvent.click(screen.getByLabelText('Close'));
      await advance(0);
      break;
  }

  // ---- settle: every timer runs (the last automatic retry is 17 s after the first failure) ----
  await advance(30000);
  if (editorOpen() && screen.queryByText(/retrying/i)) problems.push('(d) the chip still says "retrying" after every timer ran');
  wire.down = false;
  wire.plans.length = 0;
  if (editorOpen() && screen.queryByText('Not saved')) {
    const before = wire.calls;
    clickRetry();
    await advance(30000);
    if (wire.calls === before) problems.push('(d) "Not saved" with nothing to retry');
    if (screen.queryByText('Not saved') || screen.queryByText(/retrying/i)) problems.push('(d) Retry did not save with the network back');
  }
  if (wire.hung.length) problems.push('harness: a request was left on the wire');

  // ---- (b): every edit lost or left unsaved was said, each on its own, and nothing more was said ----
  const shownFixes = new Set(editorOpen() ? listInputs().map((i) => i.value) : []);
  const shownPos = editorOpen() ? shownPosition() : null;
  const isShown = (e: Edit) => (e.kind === 'fix' ? shownFixes.has(e.text) : shownPos === e.text);
  const onServer = (text: string) => (text.startsWith('pos:') ? posText(srv.posXY) === text : srv.overrides.some((o) => o.text === text));
  const latestOnLine = (e: Edit) => !edits.some((x) => x.line === e.line && x.seq > e.seq);
  const carries = (b: Body, e: Edit) =>
    e.kind === 'fix' ? !!b.segmentOverrides?.some((o) => o.text === e.text) : b.captionPositionXY !== undefined && posText(b.captionPositionXY) === e.text;
  /** When the edit's fate was sealed at the earliest: the last answer to a request that carried it. */
  const lastAnswer = (e: Edit) =>
    wire.log.reduce((last, r) => (r.answered !== null && carries(r.body, e) ? Math.max(last, r.answered) : last), e.seq);
  const messages = [...h.toasts];
  const said = messages.map((m) => m.text).join(' | ');
  const wait = h.waits[0];
  const stopped = !!wait && !wait.ok;
  const stopMessage = stopped ? messages.find((m) => m.seq > wait.end && /nothing was posted/i.test(m.text)) : undefined;
  // A post stopped because the last edit didn't save names that edit. A close during or right after
  // the stop (before the chip turns "Not saved" with the editor open) lets it go with no second message.
  const stopCovers = (e: Edit) =>
    stopMessage?.text === DIDNT_SAVE &&
    e.seq < pressSeq &&
    !wait.server.includes(e.text) &&
    closeChip !== null &&
    (closeChip !== 'failed' || wait.chip === 'failed');
  let lost = 0;
  let unsavedShown = 0;
  // Lost after a stopped post, and not covered by its message (a later close): said on their own.
  let lostAfterStop = 0;
  const unsaid: string[] = [];
  for (const e of edits) {
    // A position is one value: an earlier drag the user replaced with a later one is not lost. Nor is a
    // fix the user typed over before it was answered.
    if ((e.kind === 'pos' && !latestOnLine(e)) || e.replaced) continue;
    let missing = false;
    if (isShown(e)) {
      if (!onServer(e.text)) {
        unsavedShown += 1;
        missing = true;
      }
    } else if (!srv.accepted.has(e.text)) {
      lost += 1;
      missing = true;
    } else if (!onServer(e.text) && latestOnLine(e)) {
      lost += 1;
      missing = true;
      problems.push(`(b) "${e.text}" was saved, then a later write removed it`);
    }
    if (missing && !messages.some((m) => m.seq > lastAnswer(e)) && !stopCovers(e)) unsaid.push(e.text);
    if (missing && stopped && lastAnswer(e) > wait.end && !stopCovers(e)) lostAfterStop += 1;
  }
  const saidBeforePress = messages.filter((m) => m.seq < pressSeq).length;
  const allowed =
    post === 'none'
      ? lost + unsavedShown
      : Math.max(lost + unsavedShown - lostAfterStop, stopped ? 1 : 0) + lostAfterStop + saidBeforePress;
  if (messages.length > allowed) {
    problems.push(`(b) ${messages.length} messages for ${lost} lost and ${unsavedShown} unsaved edits: ${said}`);
  }
  if (unsaid.length) problems.push(`(b) lost or unsaved with no message after it: ${unsaid.join(', ')}${said ? ` (said: ${said})` : ''}`);
  if (unsavedShown > 0 && srv.refusals === 0) {
    problems.push(`(b) the editor shows ${unsavedShown} edits the server does not have, and nothing will send them`);
  }

  // ---- (c): the post ----
  if (post !== 'none') {
    const pre = edits.filter(
      (e) => e.phase === 'pre' && !e.replaced && !edits.some((x) => x.phase === 'pre' && x.line === e.line && x.seq > e.seq),
    );
    const stopSaid = messages.filter((m) => /nothing was posted/i.test(m.text) || m.text === TRIM_RUNNING);
    /** This tab's job ran at `seq`: the editor was told it started, and no outcome came after that start. */
    const jobRunsAt = (seq: number) => h.tells.reduce((on, t) => (t.seq < seq ? t.kind === 'start' : on), false);
    if (!wait) {
      problems.push('(c) the post never finished waiting');
    } else {
      const inWait = messages.filter((m) => m.seq > wait.start && m.seq < wait.end);
      if (inWait.length) problems.push(`(c) ${inWait.length} messages while the post waited: ${inWait.map((m) => m.text).join(' | ')}`);
      if (wait.ok) {
        const out = wire.wentOut[0];
        if (!out) problems.push('(c) the wait ended but nothing went out');
        const missing = out ? pre.filter((e) => !out.server.includes(e.text)) : [];
        if (missing.length) problems.push(`(c) went out while ${missing.map((e) => e.text).join(', ')} was unsaved or lost`);
        if (out && out.media[0] !== out.serverMedia) {
          problems.push(`(c) went out with ${out.media.join(', ') || 'no video'} while the server had ${out.serverMedia}`);
        }
        if (stopSaid.length) problems.push('(c) said nothing was posted, but it posted');
        if (jobRunsAt(wait.end)) problems.push("(c) went out while this tab's trim was still running");
      } else {
        if (wire.wentOut.length) problems.push('(c) stopped, yet it went out');
        if (stopSaid.length !== 1) problems.push(`(c) ${stopSaid.length} messages say nothing was posted: ${said}`);
        if (stopSaid.some((m) => m.text.startsWith(FALLBACK))) problems.push(`(c) the stop gave the generic text, not its cause: ${said}`);
        const unsavedAtStop = pre.filter((e) => !wait.server.includes(e.text));
        // The trim stop names its own cause: this tab's job, still running when the wait ended.
        const trimStop = stopSaid.some((m) => m.text === TRIM_RUNNING);
        if (trimStop && !jobRunsAt(wait.end)) problems.push("(c) said the trim is still running, but no job of this tab ran");
        if (!trimStop && unsavedAtStop.length === 0 && lost === 0) problems.push('(c) stopped with every edit saved');
      }
      // The late and slow trims (and every trim in a row with nothing on the wire) land inside the wait.
      const landsInWait = event === 'trimHere' || event === 'trimHere:slow' || event === 'trimHere:slow-net' ||
        event === 'trimHere:409-late' || event === 'trimHere:net-late' || event.startsWith('trimHere:stale-') ||
        event === 'trimHere:gaveUp' || event === 'trimHere:gaveUp-failed' || event === 'trimHere:lostStart';
      if (landsInWait && !(landedAt !== null && landedAt > wait.start && landedAt < wait.end)) {
        problems.push('harness: the trim did not land inside the post\'s wait');
      }
      // Liveness: with nothing lost or refused, the post goes out once the save recovers.
      if (RECOVERS.includes(event) && row !== 'refused' && !wait.ok) problems.push(`(c) nothing was lost, yet the post stopped: ${said}`);
    }
    if (wire.wentOut.length > 1) problems.push(`(c) the post went out ${wire.wentOut.length} times`);
  }

  // ---- (f): one tell per trim job, and the typo list locked while this tab's job ran ----
  let running = false;
  let crossed = false;
  for (const t of h.tells) {
    if (!crossed && reopenSeq !== null && t.seq > reopenSeq) {
      // A fresh editor: the closed one's job is the new one's to tell.
      crossed = true;
      running = false;
    }
    if (t.kind === 'start') {
      if (running) problems.push('(f) told a start twice with no outcome between');
      running = true;
    } else {
      if (!running) problems.push(`(f) told ${t.kind} with no start before it`);
      running = false;
    }
  }
  const told = h.tells.map((t) => t.kind).join(',');
  const startsHere = event.startsWith('trimHere');
  const want = !startsHere
    ? ''
    : event === 'trimHere:reopen'
      ? 'start,start,applied'
      : event === 'trimHere:gaveUp-failed' || event === 'trimHere:staleRead'
        ? 'start,failed'
        : 'start,applied';
  if (told !== want) problems.push(`(f) told [${told}], want [${want}]`);
  if (openWhileRunning) problems.push(`(f) the typo list was open ${openWhileRunning}`);

  // ---- (e): a fix typed after the reseed is saved ----
  for (const e of edits.filter((x) => x.phase === 'reseed')) {
    if (!onServer(e.text) && latestOnLine(e)) problems.push(`(e) "${e.text}", typed after the reseed, was dropped`);
  }
  // The next fix saves on its line with no message. Skipped once the editor is closed, and after a
  // 404 (the clip is gone, so every save is refused and says so).
  if (editorOpen() && event !== 'refuse:404') {
    const before = h.toasts.length;
    await type('two', 'E', 'after');
    await advance(3000);
    if (!onServer('fix:two:E')) problems.push('(e) the next fix did not save');
    if (h.toasts.length > before) problems.push(`(e) the next fix showed a message: ${h.toasts.slice(before).map((m) => m.text).join(' | ')}`);
    if (screen.queryByText(/retrying/i) || screen.queryByText('Not saved')) problems.push('(d) the chip is up after the next fix saved');
  }
  if (h.busy !== 0) problems.push(`(d) the page is still held busy (${h.busy})`);
  problems.push(...srv.violations);
  view.unmount();
  await advance(0);
  return problems;
}

describe('caption save matrix: rows x columns, each cell checks rules (a) to (e)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  for (const row of ROWS) {
    describe(`row ${row}`, () => {
      for (const event of eventsFor(row)) {
        for (const post of POSTS) {
          if (cannotHappen(row, event, post)) continue;
          it(`${event} | post: ${post}`, async () => {
            expect(await runCell(row, event, post)).toEqual([]);
          });
        }
      }
    });
  }
});
