// Fix wave 10, on the real modal, both real trim panels and the real post buttons (the fix wave 9 harness).
//   Must-fix: the editor opened on a parent copy that was stale on the trim, and Apply was pressed before the
//             editor's own read of the clip landed (slow) or after it failed. A lost Apply that never reached
//             the server says "Network Error", as on main, never "Trim applied.".
//   Follow-up 1: a clip change inside one editor clears this tab's running trim, so back on the first clip
//                Post now goes out once its job has ended.
//   Follow-up 2: a third writer between this tab's landing and the second read before a post stops the post
//                (pins the second read); a 409 job with the cut panel collapsed shows no "did not change" line.
//   Nits: past the single trim's cap, the stop points at Check again; a 409 answered from before a trim that
//         has since landed here keeps the editor's copy, and drops the fix sent before the trim, said once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';
/** How the next GET clip or save is answered: as the server has it, lost on the network, or held until released. */
type Plan = 'serve' | 'net' | 'hold';

const h = vi.hoisted(() => ({
  toasts: [] as Array<{ kind: string; text: string }>,
  player: null as null | Record<string, unknown>,
  getClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  getCaptions: null as unknown as (...a: unknown[]) => Promise<unknown>,
  updateClip: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimStatus: null as unknown as (...a: unknown[]) => Promise<unknown>,
  trimPost: null as unknown as () => Promise<unknown>,
  resetPost: null as unknown as () => Promise<unknown>,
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
      trim: () => h.trimPost(),
      resetTrim: () => h.resetPost(),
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
        onTrimStart={() => { h.tells.push('start'); p.onTrimStart?.(); }}
        onTrimFailed={() => { h.tells.push('failed'); p.onTrimFailed?.(); }}
        onTrimApplied={(m, b) => { h.tells.push('applied'); p.onTrimApplied(m, b); }}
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
        onTrimStart={() => { h.tells.push('start'); p.onTrimStart?.(); }}
        onTrimFailed={() => { h.tells.push('failed'); p.onTrimFailed?.(); }}
        onTrimApplied={(m, b) => { h.tells.push('applied'); p.onTrimApplied(m, b); }}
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

// ---- the fake server ----
// A clip of three cuts (the per-cut panel): a trim removes cut 2 (the line "one"), a Reset brings it back.
// Or a clip of one cut (`single`, the single-window trim): a trim moves its start from 10 to 12.
const OLD = ['zero', 'one', 'two'];
const NEW = ['zero', 'two'];
const range = (start: number, end: number) => ({ start, end });
const BASE = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
};
const SAVED = 'fix:zero:S';
const srv = { rev: 3, trimmed: false, renders: 0, overrides: [] as Fix[], single: false, cut1End: 20 };
const lines = () => (srv.trimmed && !srv.single ? NEW : OLD);
const video = () => (srv.trimmed ? `https://x/trim${srv.renders}.mp4` : 'https://x/master.mp4');
function clipOf(): VideoClip {
  const common = { ...BASE, captionRev: srv.rev, captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })) } };
  if (srv.single) {
    return {
      ...common, startTime: srv.trimmed ? 12 : 10, endTime: 40, duration: srv.trimmed ? 28 : 30, originalStartTime: 10, originalEndTime: 40,
      ...(srv.trimmed ? { trimmedUrl: video(), isTrimmed: true } : {}),
    } as unknown as VideoClip;
  }
  return {
    ...common,
    sourceRanges: srv.trimmed
      ? [{ start: 10, end: srv.cut1End, cut: 0 }, { start: 50, end: 60, cut: 2 }]
      : [range(10, 20), range(30, 40), range(50, 60)],
    originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)],
    ...(srv.trimmed ? { trimmedUrl: video(), duration: 20, isTrimmed: true } : {}),
  } as unknown as VideoClip;
}
/** The clip as the server had it before any trim: a parent's stale copy. */
function untrimmedCopy(): VideoClip {
  const was = srv.trimmed;
  srv.trimmed = false;
  const c = clipOf();
  srv.trimmed = was;
  return c;
}
/** Clip B, another clip of the kit (one cut or three, like clip A): idle, untrimmed, its own video. */
const otherClip = () => ({ ...untrimmedCopy(), id: 'c2', exports: [{ url: 'https://x/b.mp4' }] }) as VideoClip;
const statusError = (status: number, code: string, clip?: VideoClip) => ({
  response: { status, data: { success: false, error: { code, message: 'x' }, ...(clip ? { data: { clip } } : {}) } },
});
function serve(body: Body) {
  const keys = body.segmentOverrides !== undefined || body.captionPositionXY !== undefined;
  if (keys && body.expectedCaptionRev !== undefined && body.expectedCaptionRev !== srv.rev) {
    return Promise.reject(statusError(409, 'CAPTION_CONFLICT', clipOf()));
  }
  if (body.segmentOverrides) srv.overrides = body.segmentOverrides.map((o) => ({ ...o }));
  if (keys) srv.rev += 1;
  return Promise.resolve({ data: { clip: clipOf() } });
}
let jobState: JobState = 'idle';
/** A trim commits: the fixes move to their line's new index, the video is a new render, the rev moves. */
function commitTrim() {
  if (!srv.single) {
    srv.overrides = srv.overrides.flatMap((o) => {
      const j = NEW.indexOf(OLD[o.index]);
      return j >= 0 ? [{ index: j, text: o.text }] : [];
    });
  }
  srv.trimmed = true;
  srv.renders += 1;
  srv.rev += 1;
  jobState = 'idle';
}
const cutOf = (n: number, start: number, end: number, removed = false, originalEnd = end) => ({
  n, start, end, removed, originalStart: start, originalEnd,
});
function statusOf() {
  return {
    data: {
      trimStatus: jobState, trimError: jobState === 'failed' ? 'The render failed.' : null, trimNotes: null,
      isTrimmed: srv.trimmed, startTime: srv.single && srv.trimmed ? 12 : 10, endTime: srv.single ? 40 : 60,
      originalStartTime: 10, originalEndTime: srv.single ? 40 : 60, duration: 30,
      media: { url: video(), thumbnailUrl: null }, captionRev: srv.rev,
      ...(srv.single
        ? {}
        : { rangeTrim: true, cuts: [cutOf(1, 10, srv.cut1End, false, 20), cutOf(2, 30, 40, srv.trimmed), cutOf(3, 50, 60)] }),
    },
  };
}
/** Clip B's trim status: idle and untrimmed, whatever clip A's job does. */
function otherStatus() {
  const was = { trimmed: srv.trimmed, jobState };
  srv.trimmed = false;
  jobState = 'idle';
  const s = statusOf();
  srv.trimmed = was.trimmed;
  jobState = was.jobState;
  return s;
}
const clipCtl = { plans: [] as Plan[], held: [] as Array<() => void>, calls: 0 };
const saveCtl = { plans: [] as Plan[], held: [] as Array<() => void>, calls: 0 };
const posted: string[][] = [];
function installServer() {
  h.getClip = (...a: unknown[]) => {
    clipCtl.calls += 1;
    const plan = clipCtl.plans.shift() ?? 'serve';
    if (plan === 'net') return Promise.reject(new Error('Network Error'));
    // Read as the server has the clip now, even when the answer comes later.
    const now = { data: { clip: a[1] === 'c2' ? otherClip() : clipOf() } };
    if (plan === 'hold') return new Promise((res) => { clipCtl.held.push(() => res(now)); });
    return Promise.resolve(now);
  };
  h.getCaptions = () =>
    Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
        editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  h.updateClip = ((...a: unknown[]) => {
    saveCtl.calls += 1;
    const plan = saveCtl.plans.shift() ?? 'serve';
    // Answered as the server has the clip when the save arrives, even when the answer comes later.
    const answer = serve(a[2] as Body);
    if (plan !== 'hold') return answer;
    answer.catch(() => {});
    return new Promise((res, rej) => { saveCtl.held.push(() => { answer.then(res, rej); }); });
  }) as Call;
  h.trimStatus = async (...a: unknown[]) => (a[1] === 'c2' ? otherStatus() : statusOf());
  h.trimPost = () => {
    jobState = 'processing';
    return Promise.resolve({ success: true });
  };
  h.resetPost = h.trimPost;
  h.goOut = ((...a: unknown[]) => {
    posted.push((a[0] as { media_urls?: string[] }).media_urls ?? []);
    return Promise.resolve({ success: true, data: { failures: [] } });
  }) as Call;
}
/** The start (or Reset) is lost on the network before the server sees it. */
function neverReached() {
  h.trimPost = () => Promise.reject(new Error('Network Error'));
  h.resetPost = h.trimPost;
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
const shown = () => listInputs().map((i) => i.value);
const locked = () => listInputs().length > 0 && listInputs().every((i) => i.disabled);
const said = () => h.toasts.map((t) => t.text);
async function openPanel() {
  fireEvent.click(screen.getByText('Adjust cuts'));
  await advance(50);
}
async function applyCuts() {
  await openPanel();
  fireEvent.click(screen.getByLabelText('Remove cut 2'));
  fireEvent.click(screen.getByText('Apply cuts'));
  await advance(50);
}
const done = async () => {
  fireEvent.click(screen.getByText('Done'));
  await advance(50);
};
/** The single-window trim: move the in point `nudges` tenths of a second later and Apply. */
async function applySingle(nudges = 20) {
  const handle = screen.getByLabelText('Trim in point');
  for (let i = 0; i < nudges; i += 1) fireEvent.keyDown(handle, { key: 'ArrowRight' });
  fireEvent.click(screen.getByText('Apply trim'));
  await advance(50);
}
async function postNow() {
  fireEvent.click(screen.getByText('Post now'));
  await advance(2000);
}
const editorFor = (clip: VideoClip) => (
  <ClipEditorModal open onClose={() => {}} clip={clip} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />
);
const TRIM_RUNNING = 'Your trim is still running. Post when it finishes.';
const TRIM_CHECK_AGAIN = 'Your trim is taking longer than usual. Press Check again, then post when it finishes.';
const RECUT_ELSEWHERE = 'This clip was just re-cut, so nothing was posted. Check it, then post again.';
const FIX_DROPPED = 'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.';

async function setup(opts: { trimmed?: boolean; single?: boolean; staleParent?: boolean; open?: Plan } = {}) {
  Object.assign(srv, {
    rev: 3, trimmed: !!opts.trimmed, renders: opts.trimmed ? 1 : 0, overrides: [{ index: 0, text: SAVED }], single: !!opts.single, cut1End: 20,
  });
  jobState = 'idle';
  resetCutsSession();
  h.tells.length = 0;
  h.toasts.length = 0;
  h.player = null;
  posted.length = 0;
  // `open`: how the editor's own read of the clip on open is answered.
  Object.assign(clipCtl, { plans: opts.open ? [opts.open] : [], held: [], calls: 0 });
  Object.assign(saveCtl, { plans: [], held: [], calls: 0 });
  installServer();
  // The parent's copy: the server's, or one from before a trim made elsewhere.
  const view = render(editorFor(opts.staleParent ? untrimmedCopy() : clipOf()));
  await advance(100);
  return view;
}

describe('fix wave 10', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("must-fix: the single-window trim, a stale parent copy, and Apply pressed before the editor's own read", () => {
    // The parent's copy says untrimmed (a trim made in another tab or through MCP, or one that finished after
    // the editor closed mid-job); the server has 12 to 40. Apply's request never reaches the server.
    for (const read of ['slow', 'failed'] as const) {
      it(`the editor's read is ${read}: the lost Apply says "Network Error", not "Trim applied."`, async () => {
        const view = await setup({ single: true, trimmed: true, staleParent: true, open: read === 'slow' ? 'hold' : 'net' });
        neverReached();
        await applySingle(40);
        if (read === 'slow') {
          await advance(500);
          await release(clipCtl);
        }
        await advance(10000);
        expect(h.tells).toEqual(['start', 'failed']);
        expect(document.body.textContent).toContain('Network Error');
        expect(document.body.textContent).not.toContain('Trim applied.');
        // The read before a post catches the trim the server made: the post carries its video.
        await postNow();
        if (read === 'failed') {
          // The editor still held the parent's copy: it stops once and shows the server's cut.
          expect(posted).toEqual([]);
          expect(said()).toEqual([RECUT_ELSEWHERE]);
          await postNow();
        }
        expect(h.player?.src).toBe('https://x/trim1.mp4');
        expect(posted).toEqual([['https://x/trim1.mp4']]);
        view.unmount();
      });
    }
  });

  describe('follow-up 1: a clip change inside one editor (only the keyboard reaches the cards behind the dialog)', () => {
    it("clears this tab's running trim: back on the first clip, Post now goes out once its job has ended", async () => {
      const view = await setup({ single: true });
      const first = clipOf();
      await applySingle();
      expect(h.tells).toEqual(['start']);
      // Clip B, then A again, in the same editor.
      view.rerender(editorFor(otherClip()));
      await advance(200);
      // A's job commits meanwhile. The editor stopped following it at the switch, so it tells nothing more.
      commitTrim();
      await advance(3000);
      view.rerender(editorFor(first));
      await advance(200);
      expect(h.tells).toEqual(['start']);
      expect(locked()).toBe(false);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      await postNow();
      expect(said()).toEqual([]);
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      view.unmount();
    });

    it('both clips have cuts: the cut panel follows the job again on return, so posts stop until it lands', async () => {
      const view = await setup();
      const first = clipOf();
      await applyCuts();
      await done();
      expect(h.tells).toEqual(['start']);
      view.rerender(editorFor(otherClip()));
      await advance(500);
      view.rerender(editorFor(first));
      await advance(3000);
      // Back on A while its job still runs: the typo list stays locked and Post now stops.
      expect(locked()).toBe(true);
      await postNow();
      expect(posted).toEqual([]);
      expect(said()).toEqual([TRIM_RUNNING]);
      commitTrim();
      await advance(3000);
      expect(h.tells).toEqual(['start', 'applied']);
      await postNow();
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([TRIM_RUNNING]);
      view.unmount();
    });
  });

  describe('follow-up 2: two guards with no failing test before', () => {
    it("a third writer re-cuts between this tab's landing and the second read before a post: the post stops", async () => {
      const view = await setup();
      clipCtl.plans.push('hold');
      fireEvent.click(screen.getByText('Post now'));
      await advance(50);
      expect(clipCtl.held).toHaveLength(1);
      // While that read is out, this tab trims: the job commits and lands, and its read-back comes in.
      await applyCuts();
      await done();
      commitTrim();
      await advance(3000);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      // Then another tab (or MCP) re-cuts: cut 1 ends earlier, in a new render.
      srv.renders += 1;
      srv.cut1End = 19.9;
      srv.rev += 1;
      // The first read answers with the clip from before this tab's trim, so it is read again.
      await release(clipCtl);
      await advance(1000);
      expect(posted).toEqual([]);
      expect(said()).toEqual([RECUT_ELSEWHERE]);
      expect(h.player?.src).toBe('https://x/trim2.mp4');
      view.unmount();
    });

    it('a 409 job with the cut panel collapsed shows no "did not change" line, while it runs or after it lands', async () => {
      const view = await setup();
      // A job started elsewhere is running: Apply is answered 409, and the panel follows that job.
      h.trimPost = () => {
        jobState = 'processing';
        return Promise.reject(statusError(409, 'IN_PROGRESS'));
      };
      await applyCuts();
      await done();
      await advance(1000);
      expect(h.tells).toEqual(['start']);
      expect(screen.getByText('Adjust cuts')).toBeInTheDocument();
      expect(screen.queryByText(/The cuts did not change/)).not.toBeInTheDocument();
      commitTrim();
      await advance(3000);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(screen.queryByText(/The cuts did not change/)).not.toBeInTheDocument();
      view.unmount();
    });
  });

  describe("nit: past the single trim's cap", () => {
    it('the stop points at Check again; after Check again it says the trim is running; once it lands, the post goes out', async () => {
      const view = await setup({ single: true });
      await applySingle();
      for (let i = 0; i < 19; i += 1) await advance(10000);
      expect(screen.getByText('Check again')).toBeInTheDocument();
      await postNow();
      expect(said()).toEqual([TRIM_CHECK_AGAIN]);
      // Followed again: until the next cap, the plain wording.
      fireEvent.click(screen.getByText('Check again'));
      await advance(50);
      await postNow();
      expect(said()).toEqual([TRIM_CHECK_AGAIN, TRIM_RUNNING]);
      commitTrim();
      await advance(3000);
      expect(h.tells).toEqual(['start', 'applied']);
      await postNow();
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([TRIM_CHECK_AGAIN, TRIM_RUNNING]);
      view.unmount();
    });
  });

  describe('nit: a 409 answered from before a trim that has since landed here', () => {
    it("keeps the editor's copy and the trim flag, and drops the fix sent before the trim, said once", async () => {
      const view = await setup({ single: true });
      // Another tab saves a caption, so this tab's next save meets the rev check.
      srv.rev += 1;
      // A typo fix goes out. The server answers 409 with its copy (untrimmed), and the answer is held.
      saveCtl.plans.push('hold', 'hold');
      fireEvent.change(listInputs()[1], { target: { value: 'fix:one:A' } });
      await advance(700);
      expect(saveCtl.calls).toBe(1);
      // This tab's trim lands meanwhile, and its read-back comes in.
      await applySingle();
      commitTrim();
      await advance(3000);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      expect(screen.getByText('Reset to original')).toBeInTheDocument();
      // The 409 answers now, with the copy from before the trim.
      await release(saveCtl);
      await advance(100);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      expect(screen.getByText('Reset to original')).toBeInTheDocument();
      expect(said()).toEqual([FIX_DROPPED]);
      // Nothing is sent again: the fix was made on the lines from before the trim.
      expect(saveCtl.calls).toBe(1);
      expect(srv.overrides).toEqual([{ index: 0, text: SAVED }]);
      expect(shown()).toEqual([SAVED, 'line one', 'line two']);
      await postNow();
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([FIX_DROPPED]);
      view.unmount();
    });
  });
});
