// Fix wave 9, on the real modal, both real trim panels (the per-cut panel, and the live single-window trim
// for a clip of one cut) and the real post buttons. A fake server holds the clip (rev check, saves, a trim
// and a Reset that commit with a remap), a fake trim job, and a GET clip that can be held, lost or refused.
//   Item 1 (T5): the editor opened on a parent copy that was stale on the trim. A lost Apply or Reset that
//                never reached the server says "Network Error", as on main, never "Trim applied.".
//   Item 2: Q12, Post now during this tab's read-back posts once with no stop; Q13, a lost re-trim of a
//           trimmed clip that moves only an inner edge lands applied with trim2.mp4.
//   Item 4 (Q7): the read before a post answers after this tab's trim landed: it reads again instead of
//                rolling the editor back.
//   Item 5 (Q1a): a read served before the server claimed a lost start does not say failed.
//   Item 6: the read before a post is tried once more after a network error, then fails open.
//   Item 7: while this tab's trim runs, Post now and Schedule stop with one plain message.
//   Nit: the stop for this tab's own re-cut (its read-back lost) says so.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';
/** How the next GET clip is answered: as the server has it, lost on the network, a 500, or held until released. */
type ClipPlan = 'serve' | 'net' | 'e500' | 'hold';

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
const clipCtl = { plans: [] as ClipPlan[], held: [] as Array<() => void>, calls: 0 };
const posted: string[][] = [];
function installServer() {
  h.getClip = () => {
    clipCtl.calls += 1;
    const plan = clipCtl.plans.shift() ?? 'serve';
    if (plan === 'net') return Promise.reject(new Error('Network Error'));
    if (plan === 'e500') return Promise.reject(statusError(500, 'GET_CLIP_FAILED'));
    // Read as the server has the clip now, even when the answer comes later.
    const now = { data: { clip: clipOf() } };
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
  h.updateClip = ((...a: unknown[]) => serve(a[2] as Body)) as Call;
  h.trimStatus = async () => statusOf();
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
/** The server claims the job, and the answer to the start (or Reset) is lost on the network. */
function claimThenLose() {
  h.trimPost = () => {
    jobState = 'processing';
    return Promise.reject(new Error('Network Error'));
  };
  h.resetPost = h.trimPost;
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
const release = async () => {
  for (const answer of clipCtl.held.splice(0)) await act(async () => { answer(); });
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
type How = 'postNow' | 'schedule';
async function post(how: How) {
  if (how === 'postNow') {
    fireEvent.click(screen.getByText('Post now'));
  } else {
    if (!screen.queryByText('Confirm schedule')) fireEvent.click(screen.getByText('Schedule'));
    fireEvent.change(document.querySelector('input[type="datetime-local"]')!, { target: { value: '2030-01-01T10:00' } });
    fireEvent.click(screen.getByText('Confirm schedule'));
  }
  await advance(2000);
}
const TRIM_RUNNING = 'Your trim is still running. Post when it finishes.';
const RECUT_ELSEWHERE = 'This clip was just re-cut, so nothing was posted. Check it, then post again.';
const OWN_RECUT = 'Your re-cut just finished. Check it, then post again.';

async function setup(opts: { trimmed?: boolean; job?: JobState; single?: boolean; staleParent?: boolean } = {}) {
  Object.assign(srv, {
    rev: 3, trimmed: !!opts.trimmed, renders: opts.trimmed ? 1 : 0, overrides: [{ index: 0, text: SAVED }], single: !!opts.single, cut1End: 20,
  });
  jobState = opts.job ?? 'idle';
  resetCutsSession();
  h.tells.length = 0;
  h.toasts.length = 0;
  h.player = null;
  posted.length = 0;
  Object.assign(clipCtl, { plans: [], held: [], calls: 0 });
  installServer();
  // The parent's copy: the server's, or one from before a trim made elsewhere.
  const parent = opts.staleParent ? untrimmedCopy() : clipOf();
  const view = render(<ClipEditorModal open onClose={() => {}} clip={parent} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />);
  await advance(100);
  return view;
}

describe('fix wave 9', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('item 1 (T5): the single-window trim, opened on a parent copy that was stale on the trim', () => {
    for (const how of ['apply', 'reset'] as const) {
      it(`a lost ${how === 'apply' ? 'Apply' : 'Reset'} that never reached the server says "Network Error", not "Trim applied."`, async () => {
        // Trimmed elsewhere (MCP or another tab) to 12 to 40; the parent still holds the untrimmed copy.
        const view = await setup({ single: true, trimmed: true, staleParent: true });
        expect(h.player?.src).toBe('https://x/trim1.mp4');
        neverReached();
        if (how === 'apply') {
          // The handles keep the parent's bounds (10 to 40, as on main), so 4 s in differs from 12.
          await applySingle(40);
        } else {
          // Offered again: the editor read a trimmed clip.
          fireEvent.click(screen.getByText('Reset to original'));
          await advance(50);
        }
        expect(h.tells).toEqual(['start']);
        await advance(10000);
        expect(h.tells).toEqual(['start', 'failed']);
        expect(screen.getByText('Network Error')).toBeInTheDocument();
        expect(screen.queryByText('Trim applied.')).not.toBeInTheDocument();
        expect(locked()).toBe(false);
        // The post carries the server's video.
        await post('postNow');
        expect(posted).toEqual([['https://x/trim1.mp4']]);
        view.unmount();
      });
    }
  });

  describe('item 2: two guards with no failing test before', () => {
    it("Q12: this tab's trim lands, and Post now pressed during its read-back posts once, with the new video and no stop", async () => {
      const view = await setup();
      await applyCuts();
      await done();
      await advance(1000);
      clipCtl.plans.push('hold');
      commitTrim();
      await advance(1600);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(clipCtl.held).toHaveLength(1);
      fireEvent.click(screen.getByText('Post now'));
      await advance(500);
      // It waits for the read-back, which is this tab's own landing, not a trim from elsewhere.
      expect(posted).toEqual([]);
      await release();
      await advance(1000);
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([]);
      view.unmount();
    });

    it('Q13: a lost re-trim of a trimmed clip that moves only an inner edge lands applied, with trim2.mp4', async () => {
      const view = await setup({ trimmed: true });
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      claimThenLose();
      await openPanel();
      fireEvent.click(screen.getByLabelText('Cut 1 end earlier'));
      fireEvent.click(screen.getByText('Apply cuts'));
      await advance(50);
      await done();
      await advance(3000);
      expect(h.tells).toEqual(['start']);
      // The job commits: a new render, and cut 1 ends 0.1 s earlier. The clip's outer bounds (10 to 60) and
      // its trim flag are as they were, so only the video and the cuts show the move.
      srv.renders += 1;
      srv.cut1End = 19.9;
      srv.rev += 1;
      jobState = 'idle';
      await advance(5000);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(h.player?.src).toBe('https://x/trim2.mp4');
      view.unmount();
    });
  });

  describe('item 4 (Q7): the read before a post answers after this tab\'s trim landed', () => {
    it('reads again: no rollback, no stop, and the post carries the new cut', async () => {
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
      expect(shown()).toEqual([SAVED, 'line two']);
      // The post's read now answers, with the clip as it was before the trim.
      await release();
      await advance(1000);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      expect(shown()).toEqual([SAVED, 'line two']);
      expect(said()).toEqual([]);
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      view.unmount();
    });
  });

  describe('item 5 (Q1a): a read served before the server claimed a lost start', () => {
    it('does not say failed: the job claimed after it is followed and lands applied, and the post carries it', async () => {
      const view = await setup();
      // The answer is lost; the server claims the job 3 s later and commits at 12 s.
      h.trimPost = () => {
        setTimeout(() => { jobState = 'processing'; }, 3000);
        setTimeout(() => commitTrim(), 12000);
        return Promise.reject(new Error('Network Error'));
      };
      await applyCuts();
      await done();
      await advance(2000);
      // The first read (1.5 s) came before the claim: not failed, still followed.
      expect(h.tells).toEqual(['start']);
      expect(locked()).toBe(true);
      await advance(12000);
      expect(h.tells).toEqual(['start', 'applied']);
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      expect(shown()).toEqual([SAVED, 'line two']);
      await post('postNow');
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([]);
      view.unmount();
    });
  });

  describe('item 6: the read before a post', () => {
    for (const how of ['postNow', 'schedule'] as const) {
      it(`(${how}) is tried once more after a network error: that read shows a trim from elsewhere, so the post stops`, async () => {
        const view = await setup();
        // Another tab (or MCP) trims after the editor read the clip; nothing here saves, so no 409 shows it.
        commitTrim();
        clipCtl.plans.push('net');
        const before = clipCtl.calls;
        await post(how);
        expect(clipCtl.calls - before).toBe(2);
        expect(posted).toEqual([]);
        expect(said()).toEqual([RECUT_ELSEWHERE]);
        expect(h.player?.src).toBe('https://x/trim1.mp4');
        view.unmount();
      });

      it(`(${how}) lost on the network twice: the post goes out as before`, async () => {
        const view = await setup();
        clipCtl.plans.push('net', 'net');
        const before = clipCtl.calls;
        await post(how);
        expect(clipCtl.calls - before).toBe(2);
        expect(posted).toEqual([['https://x/master.mp4']]);
        expect(said()).toEqual([]);
        view.unmount();
      });
    }

    it('answered with a server error (500): not tried again, and the post goes out', async () => {
      const view = await setup();
      clipCtl.plans.push('e500');
      const before = clipCtl.calls;
      await post('postNow');
      expect(clipCtl.calls - before).toBe(1);
      expect(posted).toEqual([['https://x/master.mp4']]);
      view.unmount();
    });
  });

  describe("item 7: while this tab's trim runs, Post now and Schedule stop", () => {
    for (const panel of ['cuts', 'single'] as const) {
      it(`(${panel === 'cuts' ? 'per-cut panel' : 'single-window trim'}) with one plain message each, sending nothing; once it lands, the post goes out`, async () => {
        const view = await setup({ single: panel === 'single' });
        if (panel === 'cuts') {
          await applyCuts();
          await done();
        } else {
          await applySingle();
        }
        expect(h.tells).toEqual(['start']);
        const before = clipCtl.calls;
        await post('postNow');
        await post('schedule');
        expect(posted).toEqual([]);
        expect(said()).toEqual([TRIM_RUNNING, TRIM_RUNNING]);
        // Stopped before the read: nothing was asked of the server.
        expect(clipCtl.calls).toBe(before);
        commitTrim();
        await advance(3000);
        expect(h.tells).toEqual(['start', 'applied']);
        // The stopped Schedule left its row open: Confirm schedule now goes out (and closes it), then Post now.
        await post('schedule');
        expect(posted).toEqual([['https://x/trim1.mp4']]);
        await post('postNow');
        expect(posted).toEqual([['https://x/trim1.mp4'], ['https://x/trim1.mp4']]);
        expect(said()).toEqual([TRIM_RUNNING, TRIM_RUNNING]);
        view.unmount();
      });
    }
  });

  describe("nit: the stop for this tab's own re-cut", () => {
    it('a landing whose read-back was lost: Post now stops with "Your re-cut just finished.", then posts', async () => {
      const view = await setup();
      await applyCuts();
      await done();
      await advance(1000);
      clipCtl.plans.push('net');
      commitTrim();
      await advance(2000);
      expect(h.tells).toEqual(['start', 'applied']);
      // The reload failed: the typo list stays locked with its retry line.
      expect(locked()).toBe(true);
      await post('postNow');
      expect(posted).toEqual([]);
      expect(said()).toEqual([OWN_RECUT]);
      expect(locked()).toBe(false);
      expect(shown()).toEqual([SAVED, 'line two']);
      await post('postNow');
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(said()).toEqual([OWN_RECUT]);
      view.unmount();
    });
  });
});
