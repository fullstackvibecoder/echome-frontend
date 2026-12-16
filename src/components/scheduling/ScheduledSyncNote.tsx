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
import { buildSyncLines, type SyncLineTone } from './scheduled-sync-copy';

const TONE_CLASS: Record<SyncLineTone, string> = {
  info: 'text-muted-foreground',
  success: 'text-green-600',
  warn: 'text-amber-600',
};

export function ScheduledSyncNote(props: UseLinkedScheduledPostsArgs) {
  const { posts, loaded, refresh } = useLinkedScheduledPosts(props);
  const lastState = useRef<Map<string, string | null>>(new Map());
  const seeded = useRef(false);

  // Toast when a post we were already watching moves to updated, too late or not updated.
  useEffect(() => {
    if (!loaded) return;
    const prev = lastState.current;
    if (seeded.current) {
      for (const p of posts) {
        const was = prev.get(p.post_id);
        const now = p.sync?.state ?? null;
        if (was === undefined || was === now) continue;
        if (now === 'updated') toast.success('Scheduled post updated');
        else if (now === 'too_late') toast('Already sending. Changes made now will not reach this post.');
        else if (now === 'not_updated') toast.error("We couldn't update your scheduled post. The earlier version stays scheduled.");
      }
    }
    prev.clear();
    for (const p of posts) prev.set(p.post_id, p.sync?.state ?? null);
    seeded.current = true;
  }, [posts, loaded]);

  // Reload when the editor's own schedule action adds a post.
  useEffect(() => {
    const onScheduled = () => { void refresh(); };
    window.addEventListener('echome:scheduled-posts-changed', onScheduled);
    return () => window.removeEventListener('echome:scheduled-posts-changed', onScheduled);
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
