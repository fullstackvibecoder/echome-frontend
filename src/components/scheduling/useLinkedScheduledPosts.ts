'use client';

/**
 * useLinkedScheduledPosts
 *
 * Loads the scheduled posts made from one output (a carousel, clip, reel or a
 * written post) so the editor can say whether they follow the edits made here.
 * Reads GET /social-posting/calendar filtered to the output, and keeps polling
 * every 30 s only while it matters:
 *  - a linked post that follows edits is updating, or goes out within twice the
 *    server's cutoff (the plan's rule);
 *  - or an edit was just saved in the open editor. The server re-sends 1.5-2.5
 *    minutes after the last edit, so after an edit we watch for up to 5 minutes,
 *    until every linked row that follows edits shows an outcome for it (updating,
 *    then updated, not updated or too late).
 * A failed poll does not end polling while the last good state warranted it.
 * Failures are silent and never block the editor.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api-client';
import type { PlatformSync } from '@/lib/api-client';
import { OUTPUT_EDITED_EVENT, editMatches, type OutputEditedDetail } from './scheduled-sync-events';

export interface LinkedScheduledPost {
  post_id: string;
  platform: string;
  status: string;
  scheduled_at: string;
  sync?: PlatformSync;
}

export interface UseLinkedScheduledPostsArgs {
  /** e.g. `carousel:<kit>`, `clip:<id>`, `reel:<kit>`. Preferred filter. */
  sourceOutputId?: string;
  /** Used when the output has no source id (written posts). */
  kitId?: string;
  /** Keep only one platform (written posts are one platform each). */
  platform?: string;
  /** Keep only events of this kind (written posts pass 'written_post'). */
  outputKind?: string;
  enabled?: boolean;
}

export const POLL_MS = 30_000;
/** How long after the last saved edit we keep watching for the sync outcome. */
export const EDIT_WATCH_MS = 5 * 60_000;
/** Used until the server tells us its cutoff. */
export const DEFAULT_CUTOFF_MINUTES = 10;
/** Edit events within this window make one read, taken after the last of them. */
export const EDIT_COALESCE_MS = 2_000;

const ACTIVE_STATUSES = new Set(['scheduled', 'pending_finalize']);
const OUTCOME_STATES = new Set(['updated', 'not_updated', 'too_late']);
const NO_POSTS: LinkedScheduledPost[] = [];

export function shouldPoll(posts: LinkedScheduledPost[], cutoffMinutes: number, nowMs: number): boolean {
  return posts.some((p) => {
    if (!p.sync || !ACTIVE_STATUSES.has(p.status)) return false;
    if (p.sync.state === 'updating' && p.sync.follows_edits) return true;
    // The pre-post window only matters when the post follows edits; otherwise the note shows nothing.
    if (!p.sync.follows_edits) return false;
    const until = new Date(p.scheduled_at).getTime() - nowMs;
    return until > 0 && until <= 2 * cutoffMinutes * 60_000;
  });
}

/** What a row looked like when the edit was saved, and whether it has shown an outcome since. */
interface RowWatch {
  baseState: string | null;
  baseUpdatedAt: string | null;
  sawUpdating: boolean;
  done: boolean;
}

interface EditWatch {
  until: number;
  rows: Map<string, RowWatch>;
}

function baselineOf(posts: LinkedScheduledPost[]): Map<string, RowWatch> {
  const rows = new Map<string, RowWatch>();
  for (const p of posts) {
    rows.set(p.post_id, { baseState: p.sync?.state ?? null, baseUpdatedAt: p.sync?.updated_at ?? null, sawUpdating: false, done: false });
  }
  return rows;
}

/** Fold a fresh load into the watch: mark rows that have shown an outcome for the edit. */
function advanceWatch(watch: EditWatch, posts: LinkedScheduledPost[]): void {
  for (const p of posts) {
    if (!p.sync) continue;
    const state = p.sync.state;
    let w = watch.rows.get(p.post_id);
    if (!w) {
      // No baseline (the edit was heard before the first load returned): this first
      // sighting is the baseline, so an earlier outcome is never read as this edit's.
      w = { baseState: state, baseUpdatedAt: p.sync.updated_at ?? null, sawUpdating: state === 'updating', done: false };
      watch.rows.set(p.post_id, w);
      continue;
    }
    if (state === 'updating') { w.sawUpdating = true; continue; }
    if (OUTCOME_STATES.has(state ?? '') && (w.sawUpdating || state !== w.baseState || p.sync.updated_at !== w.baseUpdatedAt)) {
      w.done = true;
    }
  }
}

/** Is there a linked, still-scheduled row that follows edits? Only then does an edit need a read or a watch. */
function hasFollowingRow(posts: LinkedScheduledPost[]): boolean {
  return posts.some((p) => p.sync?.follows_edits === true && ACTIVE_STATUSES.has(p.status));
}

/** Does the edit watch still need polls? Some linked, still-scheduled row follows edits and has no outcome yet. */
function watchNeedsPoll(watch: EditWatch | null, posts: LinkedScheduledPost[], nowMs: number): boolean {
  if (!watch || nowMs >= watch.until) return false;
  return posts.some((p) => {
    if (!p.sync?.follows_edits || !ACTIVE_STATUSES.has(p.status)) return false;
    return !watch.rows.get(p.post_id)?.done;
  });
}

export function useLinkedScheduledPosts({ sourceOutputId, kitId, platform, outputKind, enabled = true }: UseLinkedScheduledPostsArgs) {
  const outputKey = `${sourceOutputId ?? ''}|${kitId ?? ''}|${platform ?? ''}|${outputKind ?? ''}`;
  // Posts are stored with the output they belong to, so after a switch (say to another
  // clip) the previous output's lines are never shown while the new one loads.
  const [data, setData] = useState<{ key: string; posts: LinkedScheduledPost[] }>({ key: '', posts: NO_POSTS });
  const posts = data.key === outputKey ? data.posts : NO_POSTS;
  const [cutoffMinutes, setCutoffMinutes] = useState(DEFAULT_CUTOFF_MINUTES);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);
  // The last good state, so one failed poll does not end polling.
  const lastGood = useRef<{ posts: LinkedScheduledPost[]; cutoff: number }>({ posts: [], cutoff: DEFAULT_CUTOFF_MINUTES });
  const watch = useRef<EditWatch | null>(null);
  // An edit heard before the first load returned: decided when that load comes back.
  const pendingEditUntil = useRef<number | null>(null);
  const firstLoadDone = useRef(false);
  const editTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canQuery = enabled && !!(sourceOutputId || kitId);

  const loadRef = useRef<() => Promise<void>>(async () => {});
  const scheduleEditRead = useCallback(() => {
    if (editTimer.current) clearTimeout(editTimer.current);
    editTimer.current = setTimeout(() => { editTimer.current = null; void loadRef.current(); }, EDIT_COALESCE_MS);
  }, []);

  const load = useCallback(async () => {
    if (!canQuery) return;
    const mine = ++seq.current;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    let nextPosts: LinkedScheduledPost[] | null = null;
    let nextCutoff = DEFAULT_CUTOFF_MINUTES;
    try {
      const resp = await api.socialPosting.getCalendar(
        sourceOutputId ? { source_output_id: sourceOutputId } : { kit_id: kitId },
      );
      if (resp?.success && resp.data) {
        nextCutoff = resp.data.sync_cutoff_minutes ?? DEFAULT_CUTOFF_MINUTES;
        nextPosts = resp.data.events
          .filter((e) => !e.is_reminder && (!outputKind || e.output_kind === outputKind))
          .flatMap((e) => e.platforms)
          .filter((p) => !platform || p.platform === platform)
          .map((p) => ({ post_id: p.post_id, platform: p.platform, status: p.status, scheduled_at: p.scheduled_at, sync: p.sync }));
      }
    } catch {
      // Non-critical: the editor works without the note.
    }
    if (!alive.current || mine !== seq.current) return;
    let readAgain = false;
    if (nextPosts) {
      lastGood.current = { posts: nextPosts, cutoff: nextCutoff };
      if (pendingEditUntil.current !== null) {
        // The edit came before this load: watch only if a post follows edits. No baseline
        // yet, so the first sighting of each row is its baseline.
        if (hasFollowingRow(nextPosts)) {
          watch.current = { until: pendingEditUntil.current, rows: new Map() };
          readAgain = true;
        }
      }
      if (watch.current) advanceWatch(watch.current, nextPosts);
      setData({ key: outputKey, posts: nextPosts });
      setCutoffMinutes(nextCutoff);
    }
    pendingEditUntil.current = null;
    firstLoadDone.current = true;
    setLoaded(true);
    // After a failed fetch, judge by the last good state.
    const basis = nextPosts ?? lastGood.current.posts;
    const basisCutoff = nextPosts ? nextCutoff : lastGood.current.cutoff;
    const now = Date.now();
    if (shouldPoll(basis, basisCutoff, now) || watchNeedsPoll(watch.current, basis, now)) {
      timer.current = setTimeout(() => { void load(); }, POLL_MS);
    }
    if (readAgain) scheduleEditRead();
  }, [canQuery, sourceOutputId, kitId, platform, outputKind, outputKey, scheduleEditRead]);

  useEffect(() => { loadRef.current = load; }, [load]);

  useEffect(() => {
    alive.current = true;
    // A different output: forget the previous one's state.
    lastGood.current = { posts: [], cutoff: DEFAULT_CUTOFF_MINUTES };
    watch.current = null;
    pendingEditUntil.current = null;
    firstLoadDone.current = false;
    void load();
    return () => {
      alive.current = false;
      if (editTimer.current) { clearTimeout(editTimer.current); editTimer.current = null; }
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
  }, [load]);

  // An edit was saved in the open editor: refresh now and watch for what the sync did with it.
  useEffect(() => {
    if (!canQuery) return;
    const onEdited = (e: Event) => {
      const detail = (e as CustomEvent<OutputEditedDetail | undefined>).detail;
      if (!editMatches(detail, { sourceOutputId, kitId })) return;
      const now = Date.now();
      if (!firstLoadDone.current) {
        // The first load has not returned: decide when it does.
        pendingEditUntil.current = now + EDIT_WATCH_MS;
        return;
      }
      // Posts that do not follow edits show nothing, so an edit costs no request.
      if (!hasFollowingRow(lastGood.current.posts)) return;
      watch.current = { until: now + EDIT_WATCH_MS, rows: baselineOf(lastGood.current.posts) };
      scheduleEditRead();
    };
    window.addEventListener(OUTPUT_EDITED_EVENT, onEdited);
    return () => window.removeEventListener(OUTPUT_EDITED_EVENT, onEdited);
  }, [canQuery, sourceOutputId, kitId, scheduleEditRead]);

  return { posts, cutoffMinutes, loaded, refresh: load };
}
