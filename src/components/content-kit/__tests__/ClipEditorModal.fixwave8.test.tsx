// Fix wave 8, follow-up 1: what Post now and Schedule send must be the cut the server has. On the real
// modal, the real cut panel and the real post buttons, with a fake server (rev check, saves, a trim and a
// Reset that commit with a remap) and a fake trim job.
//   L1: a start whose answer was lost after the server claimed the job. It is followed, lands applied,
//       and the post carries the trimmed video (it was told failed and posted master.mp4).
//   A5: a trim started in another tab after the editor read the clip, with no save to meet its 409. The
//       post's one status read sees the cut moved: it refreshes the editor and stops, sending nothing.
//   P3: the same as L1 for a Reset.
// And follow-up 2 (S6, S6b): after a failed landing, a re-read sent while the job ran answers "processing"
// late. It must not open the job again: the editor hears one start and one outcome.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import React from 'react';

type Fix = { index: number; text: string };
type Body = { segmentOverrides?: Fix[]; captionPositionXY?: { x: number; y: number } | null; expectedCaptionRev?: number };
type Call = (...a: unknown[]) => Promise<unknown>;
type JobState = 'processing' | 'idle' | 'failed';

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
  /** While set, the cut panel's next read for a new refreshKey is held (answered later, as it read). */
  holdReread: false,
  holdNextRead: false,
  lastRefreshKey: null as number | null,
  held: [] as Array<() => void>,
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
vi.mock('../ClipTrimControls', () => ({ ClipTrimControls: () => null }));
vi.mock('../ClipCutTrimControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ClipCutTrimControls')>();
  const Real = real.ClipCutTrimControls;
  return {
    ...real,
    ClipCutTrimControls: (p: React.ComponentProps<typeof Real>) => {
      // A new refreshKey makes the panel read again right after this render: hold that read when armed.
      if (h.holdReread && h.lastRefreshKey !== null && p.refreshKey !== h.lastRefreshKey) h.holdNextRead = true;
      h.lastRefreshKey = p.refreshKey;
      return (
        <Real
          {...p}
          onTrimStart={() => { h.tells.push('start'); p.onTrimStart?.(); }}
          onTrimFailed={() => { h.tells.push('failed'); p.onTrimFailed?.(); }}
          onTrimApplied={(m, b) => { h.tells.push('applied'); p.onTrimApplied(m, b); }}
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
import { CUTS_TRIM_POLL_MAX_MS } from '../useTrimJob';
import type { VideoClip } from '@/lib/api-client';

// ---- the fake server: three cuts; a trim removes cut 2 (the line "one"), a Reset brings it back ----
const OLD = ['zero', 'one', 'two'];
const NEW = ['zero', 'two'];
const range = (start: number, end: number) => ({ start, end });
const BASE = {
  id: 'c1', format: 'portrait', sortOrder: 0, startTime: 10, endTime: 60, duration: 30, originalStartTime: 10, originalEndTime: 60,
  exports: [{ url: 'https://x/master.mp4' }], thumbnailUrl: 'https://x/t.jpg', transcriptText: 'line zero line one line two',
  captionStyle: 'modern', captionsBurnedIn: false, hasCaptions: true,
};
const SAVED = 'fix:zero:S';
const srv = { rev: 3, trimmed: false, renders: 0, overrides: [] as Fix[] };
const lines = () => (srv.trimmed ? NEW : OLD);
const video = () => (srv.trimmed ? `https://x/trim${srv.renders}.mp4` : 'https://x/master.mp4');
function clipOf(): VideoClip {
  return {
    ...BASE,
    captionRev: srv.rev,
    captionConfig: { segmentOverrides: srv.overrides.map((o) => ({ ...o })) },
    sourceRanges: srv.trimmed
      ? [{ start: 10, end: 20, cut: 0 }, { start: 50, end: 60, cut: 2 }]
      : [range(10, 20), range(30, 40), range(50, 60)],
    originalSourceRanges: [range(10, 20), range(30, 40), range(50, 60)],
    ...(srv.trimmed ? { trimmedUrl: video(), duration: 20, isTrimmed: true } : {}),
  } as unknown as VideoClip;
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
  srv.overrides = srv.overrides.flatMap((o) => {
    const j = NEW.indexOf(OLD[o.index]);
    return j >= 0 ? [{ index: j, text: o.text }] : [];
  });
  srv.trimmed = true;
  srv.renders += 1;
  srv.rev += 1;
  jobState = 'idle';
}
/** A Reset commits: the fixes move back to the full list, the video is the master again. */
function commitReset() {
  srv.overrides = srv.overrides.map((o) => ({ index: OLD.indexOf(NEW[o.index]), text: o.text }));
  srv.trimmed = false;
  srv.rev += 1;
  jobState = 'idle';
}
const cutOf = (n: number, start: number, end: number, removed = false) => ({ n, start, end, removed, originalStart: start, originalEnd: end });
const posted: string[][] = [];
function installServer() {
  h.getClip = () => Promise.resolve({ data: { clip: clipOf() } });
  h.getCaptions = () =>
    Promise.resolve({
      data: {
        segments: [], pages: {}, pageSettings: { sizeScale: 1, positionXY: null, captionPosition: 'bottom' },
        editSegments: lines().map((c, i) => ({ start: i * 5, end: i * 5 + 4, text: `line ${c}` })),
      },
    });
  h.updateClip = ((...a: unknown[]) => serve(a[2] as Body)) as Call;
  h.trimStatus = async (...a: unknown[]) => {
    const answer = {
      data: {
        trimStatus: jobState, trimError: jobState === 'failed' ? 'The render failed.' : null, trimNotes: null,
        isTrimmed: srv.trimmed, startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
        media: { url: video(), thumbnailUrl: null }, rangeTrim: true, captionRev: srv.rev,
        cuts: [cutOf(1, 10, 20), cutOf(2, 30, 40, srv.trimmed), cutOf(3, 50, 60)],
      },
    };
    const opts = a[2] as { includeTimeline?: boolean } | undefined;
    if (!opts?.includeTimeline && h.holdNextRead) {
      h.holdNextRead = false;
      return new Promise((res) => { h.held.push(() => res(answer)); });
    }
    return answer;
  };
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

// ---- the editor ----
const advance = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(50, left)); });
  }
};
const listInputs = () => Array.from(document.querySelectorAll('[data-tour="clip-editor-transcript"] input')) as HTMLInputElement[];
const shown = () => listInputs().map((i) => i.value);
const locked = () => listInputs().length > 0 && listInputs().every((i) => i.disabled);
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
async function resetCuts() {
  await openPanel();
  fireEvent.click(screen.getByText('Reset all'));
  await advance(50);
}
const done = async () => {
  fireEvent.click(screen.getByText('Done'));
  await advance(50);
};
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
const stops = () => h.toasts.filter((t) => /nothing was posted/i.test(t.text)).map((t) => t.text);
const drag = (x: number, y: number) =>
  act(async () => { (h.player!.onCaptionPositionChange as (p: { x: number; y: number }) => void)({ x, y }); });

async function setup(opts: { trimmed?: boolean; job?: JobState } = {}) {
  Object.assign(srv, { rev: 3, trimmed: !!opts.trimmed, renders: opts.trimmed ? 1 : 0, overrides: [{ index: 0, text: SAVED }] });
  jobState = opts.job ?? 'idle';
  resetCutsSession();
  Object.assign(h, { holdReread: false, holdNextRead: false, lastRefreshKey: null });
  h.held.length = 0;
  h.tells.length = 0;
  h.toasts.length = 0;
  h.player = null;
  posted.length = 0;
  installServer();
  const view = render(<ClipEditorModal open onClose={() => {}} clip={clipOf()} uploadId="u1" onExport={() => {}} instagramCaption="a caption" />);
  await advance(100);
  return view;
}

describe('fix wave 8, follow-up 1: a post carries the cut the server has', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  for (const how of ['postNow', 'schedule'] as const) {
    it(`L1 (${how}): a start whose answer was lost is followed, lands applied, and the post carries the trimmed video`, async () => {
      const view = await setup();
      claimThenLose();
      await applyCuts();
      await done();
      // Not failed: the job is followed, and the typo list stays locked while it runs. (Soft, so that the
      // check on what was posted runs too.)
      expect.soft(h.tells).toEqual(['start']);
      await advance(3000);
      expect.soft(h.tells).toEqual(['start']);
      expect.soft(locked()).toBe(true);
      commitTrim();
      await advance(5000);
      expect.soft(h.tells).toEqual(['start', 'applied']);
      expect.soft(shown()).toEqual([SAVED, 'line two']);
      await post(how);
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(stops()).toEqual([]);
      view.unmount();
    });

    it(`A5 (${how}): a trim from another tab that no save ran into stops the post, says so once, sends nothing, and shows the new cut`, async () => {
      const view = await setup();
      // Another tab (or MCP) trims after the editor read the clip; nothing here saves, so no 409 shows it.
      jobState = 'processing';
      await advance(2000);
      commitTrim();
      await advance(5000);
      expect(h.player?.src).toBe('https://x/master.mp4');
      await post(how);
      expect(posted).toEqual([]);
      expect(stops()).toEqual(['This clip was just re-cut, so nothing was posted. Check it, then post again.']);
      // The editor now shows the server's cut: its video, its lines, its cuts.
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      expect(shown()).toEqual([SAVED, 'line two']);
      expect(screen.getByText('2 of 3 cuts kept')).toBeInTheDocument();
      expect(h.tells).toEqual([]);
      // Posting again sends it.
      await post(how);
      expect(posted).toEqual([['https://x/trim1.mp4']]);
      expect(stops()).toHaveLength(1);
      view.unmount();
    });

    it(`P3 (${how}): a Reset whose answer was lost is followed, lands applied, and the post carries the master again`, async () => {
      const view = await setup({ trimmed: true });
      expect(h.player?.src).toBe('https://x/trim1.mp4');
      claimThenLose();
      await resetCuts();
      await done();
      expect.soft(h.tells).toEqual(['start']);
      await advance(3000);
      expect.soft(h.tells).toEqual(['start']);
      commitReset();
      await advance(5000);
      expect.soft(h.tells).toEqual(['start', 'applied']);
      expect.soft(shown()).toEqual([SAVED, 'line one', 'line two']);
      await post(how);
      expect(posted).toEqual([['https://x/master.mp4']]);
      view.unmount();
    });
  }

  it('a start that never reached the server (lost answer, nothing claimed) lands failed once and unlocks', async () => {
    const view = await setup();
    h.trimPost = () => Promise.reject(new Error('Network Error'));
    await applyCuts();
    await done();
    expect(h.tells).toEqual(['start']);
    // Fix wave 9: the first read and 3 more (1.5 s apart) show nothing moved before it lands failed.
    await advance(5000);
    expect(h.tells).toEqual(['start']);
    await advance(2000);
    expect(h.tells).toEqual(['start', 'failed']);
    expect(locked()).toBe(false);
    await post('postNow');
    expect(posted).toEqual([['https://x/master.mp4']]);
    view.unmount();
  });

  it('a read before the post that fails lets the post go out as before', async () => {
    const view = await setup();
    const getClip = h.getClip;
    h.getClip = () => Promise.reject(new Error('Network Error'));
    await post('postNow');
    h.getClip = getClip;
    expect(posted).toEqual([['https://x/master.mp4']]);
    expect(stops()).toEqual([]);
    view.unmount();
  });
});

describe('fix wave 8, follow-up 2: a stale "processing" after a failed landing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  for (const v of [
    { name: 'S6', wait: CUTS_TRIM_POLL_MAX_MS + 10000, when: 'in the slow check' },
    { name: 'S6b', wait: 3000, when: 'before the cap' },
  ]) {
    it(`${v.name} (${v.when}): the late re-read does not open the job again; told start and failed, once each`, async () => {
      // A job started elsewhere (another tab or MCP) is running when the editor opens.
      const view = await setup({ job: 'processing' });
      expect(h.tells).toEqual(['start']);
      await advance(v.wait);
      // Another tab's trim commits and a second job starts at once. The drag meets the commit's 409, so the
      // cut panel reads again; that read is held, and it read "processing".
      commitTrim();
      jobState = 'processing';
      h.holdReread = true;
      await drag(0.4, 0.6);
      await advance(800);
      h.holdReread = false;
      expect(h.held).toHaveLength(1);
      jobState = 'failed';
      await advance(16000);
      expect(h.tells).toEqual(['start', 'failed']);
      for (const answer of h.held.splice(0)) await act(async () => { answer(); });
      await advance(20000);
      expect(h.tells).toEqual(['start', 'failed']);
      expect(locked()).toBe(false);
      view.unmount();
    });
  }
});
