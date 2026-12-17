'use client';

/**
 * ClipCutTrimControls: per-cut trim for a clip joined from several cuts.
 *
 * Each cut can be shortened inside its original part (tap the first and the last
 * word to keep, or nudge either edge by 0.1 s), or removed whole and brought back.
 * Apply sends one entry per cut of the master, in order, then polls the trim job
 * the same way the single-cut trim does. At least one cut always stays.
 *
 * Shown only when the server says per-cut trim is on for this user (GET .../trim
 * `rangeTrim`); otherwise it renders nothing and the editor is as it was.
 * While the panel is open the player shows the full original cuts (the modal
 * swaps the source), so the words and times here line up with what plays.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw, Scissors } from 'lucide-react';
import { api, type ClipTrimCut, type ClipTrimStatus } from '@/lib/api-client';
import { CUTS_TRIM_POLL_MAX_MS, CUTS_TRIM_SLOW_POLL_MS, extractApiError, trimMarkOf, useTrimJob } from './useTrimJob';
import { cutsSession } from './cutsSession';

interface ClipCutTrimControlsProps {
  uploadId: string;
  clipId: string;
  /** Changes when a trim landed elsewhere (the modal counts them): read the cuts again. */
  refreshKey: number;
  isTrimmed: boolean;
  trimStatus: 'idle' | 'processing' | 'failed';
  /** The modal's <video>, which plays the master while the panel is open. */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** The panel opened or closed: the modal plays the master while it is open and hides the overlay. */
  onOpenChange?: (open: boolean) => void;
  onTrimStart?: () => void;
  onTrimFailed?: () => void;
  onTrimApplied: (media: { url: string; thumbnailUrl: string | null }, bounds: { startTime: number; endTime: number }) => void;
}

/** How long a first read that failed waits before its one quiet second try. */
const QUIET_RETRY_MS = 2000;

/** A cut must keep at least this long (or all of it, when it was shorter). */
const MIN_CUT_SECONDS = 0.5;
/** A clip must stay at least this long in total. */
const MIN_TOTAL_SECONDS = 3;
const NUDGE_SECONDS = 0.1;
const MIN_CUT_HINT = 'A cut must be at least half a second';
/** Same tolerance as the server's NO_CHANGE and bounds checks. */
const TOLERANCE = 0.01;

interface CutEdit {
  start: number;
  end: number;
  removed: boolean;
}
type Timeline = Record<number, Array<{ word: string; start: number; end: number }>>;

const round3 = (v: number) => Math.round(v * 1000) / 1000;
const fmt = (v: number) => v.toFixed(1);

function editsFrom(cuts: ClipTrimCut[]): CutEdit[] {
  return cuts.map((c) => ({ start: c.start, end: c.end, removed: c.removed }));
}

function minLength(cut: ClipTrimCut): number {
  return Math.min(MIN_CUT_SECONDS, cut.originalEnd - cut.originalStart);
}

/** Where a cut starts in the master video: the lengths of the original cuts before it. */
function masterOffset(cuts: ClipTrimCut[], i: number): number {
  let base = 0;
  for (let j = 0; j < i; j++) base += cuts[j].originalEnd - cuts[j].originalStart;
  return base;
}

/** Plain text for the codes the trim route refuses with (the server's own text is a field path). */
function refusalText(code: string | undefined, index: number | undefined): string | undefined {
  const n = typeof index === 'number' ? index + 1 : undefined;
  switch (code) {
    case 'OUT_OF_RANGE':
      return n ? `Cut ${n} can only get shorter, inside its original part.` : 'A cut can only get shorter, inside its original part.';
    case 'TOO_SHORT_CUT':
      return n ? `Cut ${n} would be under half a second. Remove it instead.` : 'A cut would be under half a second. Remove it instead.';
    case 'TOO_SHORT':
      return 'The clip would be under 3 seconds.';
    case 'NO_CUTS_LEFT':
      return 'A clip needs at least one cut.';
    case 'RANGE_COUNT':
      return 'The cuts changed since this opened. Close the editor and open it again.';
    case 'MULTI_RANGE':
      return 'Trimming each cut is not on for this account yet.';
    default:
      return undefined;
  }
}

export function ClipCutTrimControls({
  uploadId,
  clipId,
  refreshKey,
  isTrimmed,
  trimStatus,
  videoRef,
  onOpenChange,
  onTrimStart,
  onTrimFailed,
  onTrimApplied,
}: ClipCutTrimControlsProps) {
  // What the server has: the cuts, whether the clip is trimmed, and whether this user has the editor.
  const [info, setInfo] = useState<{ rangeTrim: boolean; cuts: ClipTrimCut[]; isTrimmed: boolean } | null>(null);
  const [edits, setEdits] = useState<CutEdit[]>([]);
  const [open, setOpen] = useState(false);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [timelineFailed, setTimelineFailed] = useState(false);
  // The first tapped word of a cut, waiting for its last word.
  const [pick, setPick] = useState<{ n: number; index: number } | null>(null);
  const [applied, setApplied] = useState(false);
  // A pick the minimum refused: said once, cleared by the next edit or when the panel closes.
  const [hint, setHint] = useState<string | null>(null);
  // The first read failed and nothing has loaded yet: offer a retry instead of nothing.
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const hasInfoRef = useRef(false);
  // The one quiet second try after a first read failed for a user not yet known to have the editor.
  const quietRetriedRef = useRef(false);
  const quietRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped when an Apply or Reset goes out. A read sent before it is older than the job and is ignored.
  const applySeqRef = useRef(0);
  // The clip the modal was told has a trim running (onTrimStart), until that job lands or fails.
  const toldRunningRef = useRef<string | null>(null);
  // How many outcomes tellEnded has told. A read takes it when sent: a "processing" answer to a read sent
  // before the last outcome saw the job that ended, and must not open it again.
  const tellCountRef = useRef(0);
  // The last status the server gave (a read or a landing): the clip's cut before the next Apply or Reset.
  const lastReadRef = useRef<ClipTrimStatus | null>(null);
  // The clip whose Apply or Reset request is out. Until the server answers it, a read cannot tell this
  // tab's job from the state before the claim, so a read's job status is ignored: the answer starts the poll.
  const startingRef = useRef<string | null>(null);
  // The clip the panel shows now: a start answered after a clip change is followed when its clip shows again.
  const shownClipRef = useRef(clipId);
  useEffect(() => {
    shownClipRef.current = clipId;
    // "Cuts applied." is about the clip it landed on, as in the single panel.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setApplied(false);
  }, [clipId]);
  const openRef = useRef(false);
  const mountedRef = useRef(true);
  const loadTokenRef = useRef(0);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });
  const stopPlayRef = useRef<(() => void) | null>(null);

  /** Closes the panel and tells the modal, which then plays the clip's own video again. */
  const closePanel = useCallback((force = false) => {
    const wasOpen = openRef.current;
    openRef.current = false;
    setOpen(false);
    setPick(null);
    setHint(null);
    stopPlayRef.current?.();
    if (wasOpen || force) onOpenChangeRef.current?.(false);
  }, []);

  const takeServerCuts = useCallback(
    (cuts: ClipTrimCut[], trimmed: boolean, rangeTrim: boolean) => {
      // The component is about to hide: the modal must not keep playing the master with nothing to stop it.
      if (!rangeTrim) closePanel();
      hasInfoRef.current = true;
      quietRetriedRef.current = false;
      // Follows every read: after the kill switch, a later failed read says nothing again.
      cutsSession.sawRangeTrim = rangeTrim;
      setLoadFailed(false);
      setInfo({ rangeTrim, cuts, isTrimmed: trimmed });
      setEdits(editsFrom(cuts));
      setPick(null);
      setHint(null);
    },
    [closePanel],
  );

  const loadTimeline = useCallback(async () => {
    setTimelineFailed(false);
    try {
      const r = await api.clips.getTrimStatus(uploadId, clipId, { includeTimeline: true });
      if (!mountedRef.current) return;
      const t = r?.data?.timeline;
      if (!t) throw new Error('No timeline in the response');
      setTimeline(Object.fromEntries(t.cuts.map((c) => [c.n, c.words])));
    } catch {
      if (mountedRef.current) setTimelineFailed(true);
    }
  }, [uploadId, clipId]);

  // The one place the modal hears how a job ended, and only for the job it was told started: at most one
  // outcome per onTrimStart. The poll's landing (or a start that fails) is the only caller, so every path
  // that sees a job end (the poll, a re-read after a 409, Check again) ends up here once per start, with
  // the notes. The count lets a read sent before this tell drop a stale "processing" (follow-up 2).
  const tellEnded = (tell: () => void) => {
    if (toldRunningRef.current !== clipId) return;
    toldRunningRef.current = null;
    tellCountRef.current += 1;
    tell();
  };
  const job = useTrimJob({
    uploadId,
    clipId,
    trimStatus,
    isTrimmed,
    pollMaxMs: CUTS_TRIM_POLL_MAX_MS,
    // A job that ends after the cap still lands, and tells the editor, with no Check again (G6).
    slowPollMs: CUTS_TRIM_SLOW_POLL_MS,
    onFailed: () => tellEnded(() => onTrimFailed?.()),
    onApplied: (data: ClipTrimStatus) => {
      lastReadRef.current = data;
      if (data.cuts) takeServerCuts(data.cuts, data.isTrimmed, data.rangeTrim !== false);
      setApplied(true);
      tellEnded(() => onTrimApplied(data.media, { startTime: data.startTime, endTime: data.endTime }));
    },
  });
  const { status, error, notes, timedOut, startPolling, begin, handleStartError, setError } = job;
  // An Apply or Reset answered with an error after the panel moved to another clip. Kept, with the cuts
  // it was sent against, and handled when its clip shows again, after that clip's read: the same path a
  // same-clip answer takes, so a refusal says so, and a lost one lands failed when nothing moved.
  const droppedRef = useRef<{ clipId: string; err: unknown; mark: ReturnType<typeof trimMarkOf> | null; fallback: string } | null>(null);

  // Read the cuts on mount, for a different clip, and after a trim landed elsewhere.
  useEffect(() => {
    mountedRef.current = true;
    const token = ++loadTokenRef.current;
    const sentAtSeq = applySeqRef.current;
    const sentAtTells = tellCountRef.current;
    hasInfoRef.current = false;
    (async () => {
      try {
        const r = await api.clips.getTrimStatus(uploadId, clipId);
        if (token !== loadTokenRef.current || !mountedRef.current) return;
        // An Apply or Reset went out after this read: its answer is older than the job.
        if (sentAtSeq !== applySeqRef.current) return;
        const d = r?.data;
        if (!d) throw new Error('No status in the response');
        lastReadRef.current = d;
        takeServerCuts(d.cuts ?? [], d.isTrimmed, d.rangeTrim === true && Array.isArray(d.cuts));
        // This tab's start request is still out: an idle or failed read may predate the claim.
        if (startingRef.current === clipId) return;
        const dropped = droppedRef.current?.clipId === clipId ? droppedRef.current : null;
        if (dropped) {
          droppedRef.current = null;
          begin(dropped.mark);
          handleStartError(dropped.err, dropped.fallback);
          return;
        }
        if (d.trimStatus === 'processing') {
          // Sent before the last outcome was told: the job it saw running has ended since. Following it
          // would tell the modal a second start and outcome for it (S6).
          if (tellCountRef.current !== sentAtTells) return;
          // A job already running (started in an earlier session or another tab): follow it,
          // and lock the typo list the way a job started here does. A re-read of a job the modal
          // already knows about does not tell it again.
          job.setStatus('processing');
          if (toldRunningRef.current !== clipId) {
            toldRunningRef.current = clipId;
            onTrimStart?.();
          }
          startPolling();
        } else if (toldRunningRef.current === clipId) {
          // The job the modal was told about is over, and the poll has not landed it (it is between
          // reads, or gave up). Telling from here would make a second outcome when the poll lands, and
          // skip the trim notes. Keep the job open and poll once more: that landing tells, once.
          job.setStatus('processing');
          startPolling();
        } else {
          // The server's word beats the parent's copy, which can be stale after a save during a trim.
          job.setStatus(d.trimStatus);
        }
      } catch {
        if (token !== loadTokenRef.current || !mountedRef.current) return;
        // Keep the last good cuts. Only a first read that never loaded has nothing to show.
        if (hasInfoRef.current) return;
        if (cutsSession.sawRangeTrim) {
          setLoadFailed(true);
        } else if (!quietRetriedRef.current) {
          // Not known to have the editor: say nothing, and try once more in a moment.
          quietRetriedRef.current = true;
          quietRetryTimerRef.current = setTimeout(() => {
            quietRetryTimerRef.current = null;
            if (mountedRef.current) setReloadNonce((n) => n + 1);
          }, QUIET_RETRY_MS);
        }
      }
    })();
    return () => {
      mountedRef.current = false;
      loadTokenRef.current += 1;
      if (quietRetryTimerRef.current) {
        clearTimeout(quietRetryTimerRef.current);
        quietRetryTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadId, clipId, refreshKey, reloadNonce]);

  // The panel closes with the component, so the modal goes back to the clip's own video.
  useEffect(() => {
    return () => {
      stopPlayRef.current?.();
      if (openRef.current) onOpenChangeRef.current?.(false);
    };
  }, []);

  const setPanel = useCallback(
    (next: boolean) => {
      if (!next) {
        closePanel(true);
        return;
      }
      openRef.current = true;
      setOpen(true);
      onOpenChangeRef.current?.(true);
      if (!timeline) void loadTimeline();
    },
    [timeline, loadTimeline, closePanel],
  );

  const cuts = info?.cuts ?? [];
  const busy = status === 'processing';

  const updateEdit = useCallback((i: number, patch: Partial<CutEdit>) => {
    setEdits((prev) => prev.map((e, j) => (j === i ? { ...e, ...patch } : e)));
    setApplied(false);
    setHint(null);
  }, []);

  const nudge = useCallback(
    (i: number, edge: 'start' | 'end', delta: number) => {
      const c = cuts[i];
      const e = edits[i];
      if (!c || !e || e.removed || busy) return;
      const min = minLength(c);
      if (edge === 'start') {
        const next = Math.min(Math.max(round3(e.start + delta), c.originalStart), e.end - min);
        updateEdit(i, { start: round3(Math.max(next, c.originalStart)) });
      } else {
        const next = Math.max(Math.min(round3(e.end + delta), c.originalEnd), e.start + min);
        updateEdit(i, { end: round3(Math.min(next, c.originalEnd)) });
      }
    },
    [cuts, edits, busy, updateEdit],
  );

  const tapWord = useCallback(
    (i: number, wordIndex: number) => {
      const c = cuts[i];
      const e = edits[i];
      const words = timeline?.[c?.n] ?? [];
      const w = words[wordIndex];
      if (!c || !e || !w || e.removed || busy) return;
      // A pick belongs to one cut: a tap in another cut waits until that pick is finished.
      if (pick && pick.n !== c.n) return;
      const min = minLength(c);
      if (pick && wordIndex >= pick.index) {
        // Last word: keep from the first tapped word to the end of this one.
        const first = words[pick.index];
        const start = Math.max(first.start, c.originalStart);
        const end = Math.min(w.end, c.originalEnd);
        // The kept part must stay inside the cut and not shrink under the minimum.
        if (end - start < min - 1e-6) {
          setHint(MIN_CUT_HINT);
          return;
        }
        updateEdit(i, { start, end });
        setPick(null);
        return;
      }
      // First word (or an earlier word than the first: start the pick again).
      const start = Math.max(w.start, c.originalStart);
      if (c.originalEnd - start < min - 1e-6) {
        setHint(MIN_CUT_HINT);
        return;
      }
      // A start past the current end reopens the end to the cut's original end.
      updateEdit(i, e.end - start < min - 1e-6 ? { start, end: c.originalEnd } : { start });
      setPick({ n: c.n, index: wordIndex });
    },
    [cuts, edits, timeline, pick, busy, updateEdit],
  );

  const remove = useCallback(
    (i: number) => {
      // A half-finished pick on this cut must not block taps in the other cuts.
      setPick((p) => (p && p.n === cuts[i]?.n ? null : p));
      updateEdit(i, { removed: true });
    },
    [cuts, updateEdit],
  );
  const bringBack = useCallback(
    (i: number) => {
      const c = cuts[i];
      if (!c) return;
      // A removal that is only pending keeps the bounds the cut had before Remove.
      // A cut the server already removed has no bounds of its own: use the original ones.
      if (c.removed) updateEdit(i, { start: c.originalStart, end: c.originalEnd, removed: false });
      else updateEdit(i, { removed: false });
    },
    [cuts, updateEdit],
  );

  /** Plays the cut from the master, from its kept start to its kept end. */
  const playCut = useCallback(
    (i: number) => {
      const video = videoRef.current;
      const c = cuts[i];
      const e = edits[i];
      if (!video || !c || !e) return;
      stopPlayRef.current?.();
      const base = masterOffset(cuts, i);
      const from = base + (e.start - c.originalStart);
      const to = base + (e.end - c.originalStart);
      video.currentTime = from;
      const onTime = () => {
        if (video.currentTime >= to) {
          video.pause();
          stop();
        }
      };
      const stop = () => {
        video.removeEventListener('timeupdate', onTime);
        if (stopPlayRef.current === stop) stopPlayRef.current = null;
      };
      video.addEventListener('timeupdate', onTime);
      stopPlayRef.current = stop;
      try {
        void Promise.resolve(video.play()).catch(() => {});
      } catch {
        // Autoplay can be refused; the playhead is already on the cut.
      }
    },
    [cuts, edits, videoRef],
  );

  const keptCount = edits.filter((e) => !e.removed).length;
  const totalSeconds = edits.reduce((sum, e) => (e.removed ? sum : sum + (e.end - e.start)), 0);
  const tooShortTotal = keptCount > 0 && totalSeconds < MIN_TOTAL_SECONDS - 1e-6;
  const unchanged =
    cuts.length === 0 ||
    cuts.every((c, i) => {
      const e = edits[i];
      if (!e) return true;
      if (e.removed !== c.removed) return false;
      return e.removed || (Math.abs(e.start - c.start) <= TOLERANCE && Math.abs(e.end - c.end) <= TOLERANCE);
    });

  /** The start request was answered (either way): reads count again. */
  const startAnswered = useCallback(() => {
    if (startingRef.current === clipId) startingRef.current = null;
  }, [clipId]);

  // An answer that comes after the panel moved to another clip is dropped there: the read when the clip shows
  // again follows its job, and tells the outcome once.
  const handleApply = useCallback(async () => {
    applySeqRef.current += 1;
    const mark = lastReadRef.current ? trimMarkOf(lastReadRef.current) : null;
    begin(mark);
    droppedRef.current = null;
    toldRunningRef.current = clipId;
    startingRef.current = clipId;
    onTrimStart?.();
    try {
      await api.clips.trim(uploadId, clipId, {
        cuts: edits.map((e) => (e.removed ? { removed: true as const } : { start: e.start, end: e.end })),
      });
      startAnswered();
      if (shownClipRef.current !== clipId) return;
      startPolling();
    } catch (err) {
      startAnswered();
      if (shownClipRef.current !== clipId) {
        droppedRef.current = { clipId, err, mark, fallback: 'Failed to start trim' };
        return;
      }
      handleStartError(err, 'Failed to start trim');
      const { code, index } = extractApiError(err, '');
      const text = refusalText(code, index);
      if (text) setError(text);
    }
  }, [begin, onTrimStart, uploadId, clipId, edits, startAnswered, startPolling, handleStartError, setError]);

  const handleReset = useCallback(async () => {
    applySeqRef.current += 1;
    const mark = lastReadRef.current ? trimMarkOf(lastReadRef.current) : null;
    begin(mark);
    droppedRef.current = null;
    toldRunningRef.current = clipId;
    startingRef.current = clipId;
    onTrimStart?.();
    try {
      await api.clips.resetTrim(uploadId, clipId);
      startAnswered();
      if (shownClipRef.current !== clipId) return;
      startPolling();
    } catch (err) {
      startAnswered();
      if (shownClipRef.current !== clipId) {
        droppedRef.current = { clipId, err, mark, fallback: 'Failed to reset trim' };
        return;
      }
      handleStartError(err, 'Failed to reset trim');
    }
  }, [begin, onTrimStart, uploadId, clipId, startAnswered, startPolling, handleStartError]);

  const summary = useMemo(() => {
    const kept = cuts.filter((c) => !c.removed).length;
    return `${kept} of ${cuts.length} cuts kept`;
  }, [cuts]);

  if (!info && loadFailed) {
    return (
      <p className="text-[11px] text-muted-foreground">
        We could not load the cuts.{' '}
        <button type="button" onClick={() => setReloadNonce((n) => n + 1)} className="underline">
          Try again
        </button>
      </p>
    );
  }
  if (!info || !info.rangeTrim || cuts.length === 0) return null;

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/50 p-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Scissors className="h-3.5 w-3.5" />
            Cuts
          </h3>
          <p className="text-[11px] text-muted-foreground">{summary}</p>
          {timedOut ? (
            <p className="text-[11px] text-muted-foreground">Still processing, check back shortly.</p>
          ) : (
            busy && (
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                Re-cutting your clip
              </p>
            )
          )}
          {/* A trim that did not go through after Done says so here too, not only in the open panel. */}
          {status === 'failed' && error && (
            <p className="text-[11px] text-destructive">{`The cuts did not change. ${error}`}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => setPanel(true)}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-background"
        >
          Adjust cuts
        </button>
      </div>
    );
  }

  const lastKept = keptCount <= 1;

  return (
    <div className="space-y-3 rounded-lg border border-border bg-background/50 p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <Scissors className="h-3.5 w-3.5" />
          Adjust cuts
        </h3>
        <div className="flex items-center gap-3">
          {busy && (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Re-cutting your clip
            </span>
          )}
          {/* Always offered: closing keeps this mounted, so the poll and the landing still work. */}
          <button
            type="button"
            onClick={() => setPanel(false)}
            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Done
          </button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">Playing the full original cuts while you adjust</p>
      <p className="text-[11px] text-muted-foreground">
        Tap the first word to keep, then the last. Or nudge an edge by 0.1 s.
      </p>
      {hint && (
        <p role="status" className="text-[11px] text-muted-foreground">
          {hint}
        </p>
      )}
      {timelineFailed && (
        <p className="text-[11px] text-muted-foreground">
          We could not load the words. You can still nudge the edges.{' '}
          <button type="button" onClick={() => void loadTimeline()} className="underline">
            Try again
          </button>
        </p>
      )}

      <div className="space-y-3">
        {cuts.map((c, i) => {
          const e = edits[i] ?? { start: c.start, end: c.end, removed: c.removed };
          const words = timeline?.[c.n] ?? [];
          const waiting = !timeline && !timelineFailed;
          let notice: string | null = null;
          if (e.removed && !c.removed) {
            notice =
              "When you press Apply, this cut's captions and typo fixes go with it. Bring back or Reset restores the cut, not its typo fixes.";
          } else if (e.removed && c.removed) {
            notice =
              'Removed. Its typo fixes were deleted. Bring back restores the cut and its captions, not its typo fixes.';
          } else if (!e.removed && c.removed) {
            notice = 'This cut comes back when you press Apply. Its typo fixes are not restored.';
          }
          return (
            <div
              key={c.n}
              data-testid={`cut-${c.n}`}
              className={`space-y-2 rounded-lg border border-border p-2 ${e.removed ? 'opacity-60' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">Cut {c.n}</span>
                <span data-testid={`cut-${c.n}-range`} className="tabular-nums text-muted-foreground">
                  {e.removed ? 'Removed' : `${fmt(e.start)} to ${fmt(e.end)} (${fmt(e.end - e.start)}s)`}
                </span>
              </div>

              {!e.removed && (
                <>
                  <div className="flex max-h-[96px] flex-wrap gap-x-1 gap-y-0.5 overflow-y-auto rounded-lg border border-border bg-background/50 p-2 text-xs">
                    {waiting && <span className="text-muted-foreground">Loading words...</span>}
                    {!waiting && words.length === 0 && !timelineFailed && (
                      <span className="text-muted-foreground">No words in this cut.</span>
                    )}
                    {words.map((w, wi) => {
                      const isKept = w.start >= e.start - 0.02 && w.end <= e.end + 0.02;
                      const isPick = pick?.n === c.n && pick.index === wi;
                      return (
                        <button
                          key={wi}
                          type="button"
                          disabled={busy}
                          onClick={() => tapWord(i, wi)}
                          className={`rounded px-0.5 transition-colors hover:text-foreground ${
                            isPick ? 'bg-primary-interactive/30 text-foreground' : isKept ? 'text-foreground/90' : 'text-muted-foreground/50'
                          }`}
                        >
                          {w.word}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <NudgeButton label={`Cut ${c.n} start earlier`} text="Start -0.1" disabled={busy} onClick={() => nudge(i, 'start', -NUDGE_SECONDS)} />
                    <NudgeButton label={`Cut ${c.n} start later`} text="Start +0.1" disabled={busy} onClick={() => nudge(i, 'start', NUDGE_SECONDS)} />
                    <NudgeButton label={`Cut ${c.n} end earlier`} text="End -0.1" disabled={busy} onClick={() => nudge(i, 'end', -NUDGE_SECONDS)} />
                    <NudgeButton label={`Cut ${c.n} end later`} text="End +0.1" disabled={busy} onClick={() => nudge(i, 'end', NUDGE_SECONDS)} />
                    <NudgeButton label={`Play cut ${c.n}`} text="Play cut" disabled={busy} onClick={() => playCut(i)} />
                  </div>
                </>
              )}

              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                {e.removed ? (
                  <button
                    type="button"
                    aria-label={`Bring back cut ${c.n}`}
                    disabled={busy}
                    onClick={() => bringBack(i)}
                    className="font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-40"
                  >
                    Bring back
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={`Remove cut ${c.n}`}
                    disabled={busy || lastKept}
                    onClick={() => remove(i)}
                    className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40"
                  >
                    Remove cut
                  </button>
                )}
                {!e.removed && lastKept && cuts.length > 1 && (
                  <span className="text-muted-foreground">A clip needs at least one cut</span>
                )}
              </div>
              {notice && <p className="text-[11px] text-muted-foreground">{notice}</p>}
            </div>
          );
        })}
      </div>

      {tooShortTotal && <p className="text-[11px] text-destructive">The clip would be under 3 seconds.</p>}
      {error && <p className={`text-[11px] ${status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>{error}</p>}
      {timedOut && (
        <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
          Still processing, check back shortly.
          <button type="button" onClick={startPolling} className="underline-offset-2 hover:text-foreground hover:underline">
            Check again
          </button>
        </p>
      )}
      {applied && status === 'idle' && <p className="text-[11px] text-accent">Cuts applied.</p>}
      {notes?.includes('auto_clean_dropped') && (
        <p className="text-[11px] text-muted-foreground">Auto-clean was removed by this trim</p>
      )}
      {notes?.includes('split_screen_dropped') && (
        <p className="text-[11px] text-muted-foreground">Split-screen layout was removed by this trim</p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleApply}
          disabled={unchanged || busy || tooShortTotal || keptCount === 0}
          className="rounded-lg bg-primary-interactive px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          Apply cuts
        </button>
        {info.isTrimmed && (
          <button
            type="button"
            onClick={handleReset}
            disabled={busy}
            className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Reset all
          </button>
        )}
      </div>
    </div>
  );
}

function NudgeButton({ label, text, disabled, onClick }: { label: string; text: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-40"
    >
      {text}
    </button>
  );
}
