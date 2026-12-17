'use client';

/**
 * useTrimJob: starts a trim or reset and polls GET .../trim until the background
 * job leaves 'processing'. Shared by the single-cut trim (ClipTrimControls) and
 * the per-cut editor (ClipCutTrimControls).
 *
 * The poll survives a failed request (a job may well have landed), ignores
 * answers that arrive after a stop or unmount, and ends at `pollMaxMs`, or,
 * with `slowPollMs`, says "Still processing" there and keeps a slow check.
 *
 * A start or Reset whose answer never came may have reached the server, so it is
 * followed like a running job: its landing says applied only if the read shows
 * the clip's cut moved since the request went out, and failed otherwise.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, type ClipTrimStatus } from '@/lib/api-client';

export type TrimJobStatus = 'idle' | 'processing' | 'failed';

const POLL_INTERVAL_MS = 1500;
/** Backoff after a failed status poll: 1.5s, 3s, 6s, then 8s. */
const POLL_ERROR_MAX_MS = 8000;
/**
 * After a start or Reset whose answer was lost, a read that shows nothing moved may have been served
 * before the server claimed the job. Follow this many more such reads (about 4.5 s) before saying failed.
 */
const LOST_EXTRA_READS = 3;
/** A single-cut trim re-encodes one window. */
export const SINGLE_TRIM_POLL_MAX_MS = 3 * 60 * 1000;
/** A per-cut trim re-encodes several cuts, so it gets longer. */
export const CUTS_TRIM_POLL_MAX_MS = 6 * 60 * 1000;
/**
 * After the cap, the per-cut editor checks this often until the job ends: its typo list stays locked
 * while the job runs, and must open when the job ends without anyone pressing Check again. The server
 * reports a claim older than 15 minutes as failed, so the slow check always ends.
 */
export const CUTS_TRIM_SLOW_POLL_MS = 15 * 1000;

function noteCount(notes: string[] | null | undefined, name: string): number {
  for (const note of notes ?? []) {
    const m = new RegExp(`^${name}:(\\d+)$`).exec(note);
    if (m) return Number(m[1]);
  }
  return 0;
}

/** `typo_fixes_dropped:<n>` in the trim notes: fixes that sat on words the trim removed. */
export const droppedTypoFixes = (notes: string[] | null | undefined) => noteCount(notes, 'typo_fixes_dropped');
/** `cut_fixes_dropped:<n>` in the trim notes: fixes that sat on a cut that was removed. */
export const droppedCutFixes = (notes: string[] | null | undefined) => noteCount(notes, 'cut_fixes_dropped');

/**
 * The clip's cut as a status read gave it, taken before a start or Reset goes out. A commit always moves
 * it: every trim renders to a new video URL and new bounds or cuts, and a Reset clears the trim. The
 * caption rev is left out on purpose: a caption save moves it too, which would read as a trim.
 */
export interface TrimMark {
  startTime: number;
  endTime: number;
  isTrimmed: boolean;
  /** The video the read pointed at, when the caller has a read (the per-cut editor does). */
  mediaUrl?: string | null;
  /** The cuts the read gave, when the caller has them. */
  cuts?: ClipTrimStatus['cuts'];
}

/** The mark of a status read. */
export function trimMarkOf(d: ClipTrimStatus): TrimMark {
  return { startTime: d.startTime, endTime: d.endTime, isTrimmed: d.isTrimmed, mediaUrl: d.media?.url ?? null, cuts: d.cuts };
}

/** Same tolerance as the server's NO_CHANGE check. */
const MARK_TOLERANCE = 0.01;
const cutsKey = (cuts: ClipTrimStatus['cuts']) =>
  JSON.stringify((cuts ?? []).map((c) => [c.n, c.removed, Math.round(c.start * 1000), Math.round(c.end * 1000)]));

/** True when `d` shows a trim or Reset committed since `before` was taken. */
export function trimMoved(before: TrimMark, d: ClipTrimStatus): boolean {
  if (d.isTrimmed !== before.isTrimmed) return true;
  if (Math.abs(d.startTime - before.startTime) > MARK_TOLERANCE || Math.abs(d.endTime - before.endTime) > MARK_TOLERANCE) return true;
  if (before.mediaUrl !== undefined && (d.media?.url ?? null) !== before.mediaUrl) return true;
  if (before.cuts !== undefined && cutsKey(d.cuts) !== cutsKey(before.cuts)) return true;
  return false;
}

export interface ApiErrorInfo {
  message: string;
  code?: string;
  status?: number;
  index?: number;
}

/**
 * Every clips route (including trim/trim/reset) nests the error code inside
 * `error.code`, matching the sibling clip endpoints, never top-level. A
 * top-level `code` is checked too in case a proxy ever flattens it.
 */
export function extractApiError(err: unknown, fallback: string): ApiErrorInfo {
  const withResponse = err as {
    response?: {
      status?: number;
      data?: { error?: { message?: string; code?: string; index?: number }; code?: string };
    };
  };
  const code = withResponse?.response?.data?.error?.code ?? withResponse?.response?.data?.code;
  const message = withResponse?.response?.data?.error?.message || (err instanceof Error ? err.message : fallback);
  const status = withResponse?.response?.status;
  const index = withResponse?.response?.data?.error?.index;
  return { message, code, status, index };
}

interface UseTrimJobOptions {
  uploadId: string;
  clipId: string;
  trimStatus: TrimJobStatus;
  isTrimmed: boolean;
  pollMaxMs: number;
  /** Past `pollMaxMs`, keep checking this often (instead of stopping) until the job ends. */
  slowPollMs?: number;
  /** The job finished and left the clip idle. */
  onApplied: (data: ClipTrimStatus) => void;
  /** The job did not start or finished as failed: nothing changed. */
  onFailed?: () => void;
}

export function useTrimJob({ uploadId, clipId, trimStatus, isTrimmed, pollMaxMs, slowPollMs, onApplied, onFailed }: UseTrimJobOptions) {
  const [status, setRawStatus] = useState<TrimJobStatus>(trimStatus);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[] | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  // A read or poll that says the job is no longer processing also ends "Still processing".
  const setStatus = useCallback((next: TrimJobStatus) => {
    setRawStatus(next);
    if (next !== 'processing') setTimedOut(false);
  }, []);
  // Mirrors `isTrimmed` but also follows a completed trim or reset poll, so the
  // Reset button does not stay stuck on stale parent state.
  const [trimmedFlag, setTrimmedFlag] = useState(isTrimmed);
  // The caller's copy can be stale when the panel mounts (a trim or Reset made elsewhere). When it
  // changes (the caller read the clip again), the flag follows it, so the mark a start takes and Reset
  // to original read the clip as the caller has it now. Between changes the flag keeps what this
  // panel's own landing read: the caller's copy can lag behind a landing until its read-back comes in.
  const [seenIsTrimmed, setSeenIsTrimmed] = useState(isTrimmed);
  if (seenIsTrimmed !== isTrimmed) {
    setSeenIsTrimmed(isTrimmed);
    setTrimmedFlag(isTrimmed);
  }

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollStartedAtRef = useRef(0);
  const pollErrorsRef = useRef(0);
  const mountedRef = useRef(true);
  // Bumped on every stop/start. A request captures it when issued; if it moved on
  // by the time the answer arrives, the stale answer is discarded.
  const pollTokenRef = useRef(0);
  // The clip's cut before this tab's start or Reset went out (from `begin`).
  const beforeRef = useRef<TrimMark | null>(null);
  // Set when that request's answer never came: the job may be running, so the poll follows it and its
  // landing checks the mark. Holds the request's error, said if nothing moved, and how many more reads
  // that show nothing moved are followed before saying so (`LOST_EXTRA_READS`).
  const lostRef = useRef<{ before: TrimMark | null; message: string; reads: number } | null>(null);
  const onAppliedRef = useRef(onApplied);
  const onFailedRef = useRef(onFailed);
  useEffect(() => {
    onAppliedRef.current = onApplied;
    onFailedRef.current = onFailed;
  });

  const stopPolling = useCallback(() => {
    pollTokenRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  // A different clip in the same instance: start from that clip's state. The old clip's poll stops
  // here, so its landing (cuts, notes, outcome) never reaches the new clip.
  useEffect(() => {
    stopPolling();
    beforeRef.current = null;
    lostRef.current = null;
    setStatus(trimStatus);
    setError(null);
    setNotes(null);
    setTimedOut(false);
    setTrimmedFlag(isTrimmed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId]);

  const startPolling = useCallback(() => {
    stopPolling();
    setTimedOut(false);
    pollStartedAtRef.current = Date.now();
    pollErrorsRef.current = 0;
    const token = pollTokenRef.current;

    const pastCap = () => Date.now() - pollStartedAtRef.current > pollMaxMs;
    const tick = (delay: number = POLL_INTERVAL_MS) => {
      // Past the cap with a slow check: no faster than the slow check, error backoff included.
      const wait = slowPollMs && pastCap() ? Math.max(delay, slowPollMs) : delay;
      pollTimerRef.current = setTimeout(async () => {
        if (token !== pollTokenRef.current || !mountedRef.current) return;

        if (pastCap()) {
          setTimedOut(true);
          if (!slowPollMs) {
            stopPolling();
            return;
          }
        }

        try {
          const res = await api.clips.getTrimStatus(uploadId, clipId);
          if (token !== pollTokenRef.current || !mountedRef.current) return;

          pollErrorsRef.current = 0;
          const data = res.data;
          if (data.trimStatus === 'processing') {
            tick();
            return;
          }
          const lost = lostRef.current;
          const unmoved = !!lost && !(lost.before && trimMoved(lost.before, data));
          if (lost && unmoved && lost.reads > 0) {
            // Nothing moved since the request went out. A read the server answered before it claimed
            // the job looks the same as a request that never arrived, so keep following for a while.
            lost.reads -= 1;
            tick();
            return;
          }
          stopPolling();
          lostRef.current = null;
          if (lost && unmoved && data.trimStatus === 'idle') {
            // The request whose answer was lost never ran: nothing moved since it went out.
            setStatus('failed');
            setError(lost.message);
            setNotes(null);
            setTrimmedFlag(data.isTrimmed);
            onFailedRef.current?.();
            return;
          }
          setStatus(data.trimStatus);
          setError(data.trimError);
          setNotes(data.trimNotes);
          setTrimmedFlag(data.isTrimmed);
          const dropped = droppedTypoFixes(data.trimNotes);
          if (dropped > 0) {
            toast.warning(
              dropped === 1
                ? 'A typo fix was on words you trimmed, so it was removed.'
                : `${dropped} typo fixes were on words you trimmed, so they were removed.`,
            );
          }
          const cutDropped = droppedCutFixes(data.trimNotes);
          if (cutDropped > 0) {
            toast.warning(
              cutDropped === 1
                ? '1 typo fix was on the removed cut and was deleted.'
                : `${cutDropped} typo fixes were on the removed cut and were deleted.`,
            );
          }
          if (data.trimStatus === 'failed') onFailedRef.current?.();
          if (data.trimStatus === 'idle') onAppliedRef.current(data);
        } catch {
          if (token !== pollTokenRef.current || !mountedRef.current) return;
          // One failed poll does not mean the job failed: keep polling with a
          // short backoff; the overall cap still ends the loop.
          pollErrorsRef.current += 1;
          tick(Math.min(POLL_INTERVAL_MS * 2 ** (pollErrorsRef.current - 1), POLL_ERROR_MAX_MS));
        }
      }, wait);
    };

    tick();
  }, [uploadId, clipId, stopPolling, pollMaxMs, slowPollMs, setStatus]);

  /**
   * Call right before the start request goes out, with the clip's cut as the caller last read it, or null
   * when it has no read of its own: a lost answer then always lands failed, as on main, even if the job ran
   * (the poll follows a running job, then counts a null mark as unmoved). The read before a post catches a
   * trim the server made.
   */
  const begin = useCallback(
    (before: TrimMark | null) => {
      beforeRef.current = before;
      lostRef.current = null;
      setError(null);
      setNotes(null);
      setStatus('processing');
    },
    [setStatus],
  );

  // A second trim/reset while one is already running comes back as 400 or 409
  // IN_PROGRESS depending on the route: a job really is running server-side, so
  // poll for it. NO_CHANGE and NOT_TRIMMED mean the server already holds the
  // state asked for (an earlier request landed while its poll was lost): poll too,
  // so the landed state reaches onApplied.
  const handleStartError = useCallback(
    (err: unknown, fallback: string) => {
      const { message, code, status: http } = extractApiError(err, fallback);
      if (http === 409 || code === 'IN_PROGRESS' || code === 'NO_CHANGE' || code === 'NOT_TRIMMED') {
        setError(code === 'NO_CHANGE' || code === 'NOT_TRIMMED' ? null : 'A trim is already running.');
        setStatus('processing');
        startPolling();
        return;
      }
      if (http === undefined) {
        // No answer at all (network error, timeout): the server may have taken the request and claimed
        // the job, so this is unknown, not failed. Follow it like IN_PROGRESS; the landing decides.
        lostRef.current = { before: beforeRef.current, message, reads: LOST_EXTRA_READS };
        setStatus('processing');
        startPolling();
        return;
      }
      // This start failed, not the job the poll gave up on: that one may still be running, so keep
      // "Still processing" and its Check again.
      setRawStatus('failed');
      setError(message);
      onFailedRef.current?.();
    },
    [startPolling, setStatus],
  );

  return {
    status,
    setStatus,
    error,
    setError,
    notes,
    setNotes,
    timedOut,
    trimmedFlag,
    setTrimmedFlag,
    startPolling,
    stopPolling,
    begin,
    handleStartError,
  };
}
