'use client';

/**
 * ScheduledSyncNote
 *
 * The line under an output's Post/Schedule controls that says whether its
 * scheduled posts follow the edits made here: updating, updated, already
 * sending, or not updated. Says nothing when no linked post is tracked, and
 * nothing that promises an update unless the server says the post follows edits.
 */
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useLinkedScheduledPosts, type UseLinkedScheduledPostsArgs } from './useLinkedScheduledPosts';
import { buildSyncLines, notUpdatedCopy, type SyncLineTone } from './scheduled-sync-copy';
import { SCHEDULED_POSTS_CHANGED_EVENT } from './scheduled-sync-events';

const TONE_CLASS: Record<SyncLineTone, string> = {
  info: 'text-muted-foreground',
  success: 'text-green-600',
  warn: 'text-amber-600',
};

export function ScheduledSyncNote(props: UseLinkedScheduledPostsArgs) {
  const { posts, loaded, refresh } = useLinkedScheduledPosts(props);
  const lastState = useRef<Map<string, { state: string | null; updatedAt: string | null }>>(new Map());
  const seeded = useRef(false);

  // Toast when a post we were already watching moves to updated, too late or not updated.
  // One toast per distinct message, so a three-platform update says it once.
  useEffect(() => {
    if (!loaded) return;
    const prev = lastState.current;
    if (seeded.current) {
      const toasts = new Map<string, () => void>();
      for (const p of posts) {
        const was = prev.get(p.post_id);
        if (was === undefined) continue;
        const now = p.sync?.state ?? null;
        const updatedAt = p.sync?.updated_at ?? null;
        if (was.state === now && !(now === 'updated' && was.updatedAt !== updatedAt)) continue;
        if (now === 'updated') toasts.set('updated', () => toast.success('Scheduled post updated'));
        else if (now === 'too_late') toasts.set('too_late', () => toast('Already sending. Changes made now will not reach this post.'));
        else if (now === 'not_updated') {
          // The row's own reason: after a take-down the earlier version is NOT still scheduled.
          // A held row has no note of its own: its held text is on the calendar, so no toast.
          const copy = notUpdatedCopy(p.status, p.sync?.note);
          if (copy) toasts.set(`not_updated:${copy}`, () => toast.error(copy));
        }
      }
      toasts.forEach((fire) => fire());
    }
    prev.clear();
    for (const p of posts) prev.set(p.post_id, { state: p.sync?.state ?? null, updatedAt: p.sync?.updated_at ?? null });
    seeded.current = true;
  }, [posts, loaded]);

  // Reload when the editor's own schedule action adds a post.
  useEffect(() => {
    const onScheduled = () => { void refresh(); };
    window.addEventListener(SCHEDULED_POSTS_CHANGED_EVENT, onScheduled);
    return () => window.removeEventListener(SCHEDULED_POSTS_CHANGED_EVENT, onScheduled);
  }, [refresh]);

  const lines = buildSyncLines(posts);
  if (lines.length === 0) return null;

  return (
    <div className="space-y-0.5" role="status" aria-live="polite" data-testid="scheduled-sync-note">
      {lines.map((l) => (
        <p key={l.key} className={`text-[11px] leading-snug ${TONE_CLASS[l.tone]}`}>{l.text}</p>
      ))}
    </div>
  );
}
