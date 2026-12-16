'use client';

/**
 * useLinkedScheduledPosts
 *
 * Loads the scheduled posts made from one output (a carousel, clip, reel or a
 * written post) so the editor can say whether they follow the edits made here.
 * Reads GET /social-posting/calendar filtered to the output, and keeps polling
 * every 30 s only while it matters: a linked post is updating, or goes out
 * within twice the server's cutoff. Failures are silent and never block the
 * editor.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api-client';
import type { PlatformSync } from '@/lib/api-client';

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
/** Used until the server tells us its cutoff. */
export const DEFAULT_CUTOFF_MINUTES = 10;

const ACTIVE_STATUSES = new Set(['scheduled', 'pending_finalize']);

export function shouldPoll(posts: LinkedScheduledPost[], cutoffMinutes: number, nowMs: number): boolean {
  return posts.some((p) => {
    if (!p.sync || !ACTIVE_STATUSES.has(p.status)) return false;
    if (p.sync.state === 'updating') return true;
    const until = new Date(p.scheduled_at).getTime() - nowMs;
    return until > 0 && until <= 2 * cutoffMinutes * 60_000;
  });
}

export function useLinkedScheduledPosts({ sourceOutputId, kitId, platform, outputKind, enabled = true }: UseLinkedScheduledPostsArgs) {
  const [posts, setPosts] = useState<LinkedScheduledPost[]>([]);
  const [cutoffMinutes, setCutoffMinutes] = useState(DEFAULT_CUTOFF_MINUTES);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);

  const canQuery = enabled && !!(sourceOutputId || kitId);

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
    if (nextPosts) {
      setPosts(nextPosts);
      setCutoffMinutes(nextCutoff);
    }
    setLoaded(true);
    if (nextPosts && shouldPoll(nextPosts, nextCutoff, Date.now())) {
      timer.current = setTimeout(() => { void load(); }, POLL_MS);
    }
  }, [canQuery, sourceOutputId, kitId, platform, outputKind]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
  }, [load]);

  return { posts, cutoffMinutes, loaded, refresh: load };
}
