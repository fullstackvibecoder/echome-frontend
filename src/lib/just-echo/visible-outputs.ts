import type { RequestedOutput } from '@/lib/just-echo-client';

/**
 * Which output sections a kit shows. Port of the backend rules in
 * src/services/content-generation/requested-outputs.ts: keep the two in step.
 * A null list is an old kit (or one made without chips): show everything.
 */
export interface VisibleOutputs {
  posts: boolean;
  carousel: boolean;
  blog: boolean;
  clips: boolean;
  reel: boolean;
}

export function visibleOutputs(requested: RequestedOutput[] | null | undefined): VisibleOutputs {
  if (!requested) return { posts: true, carousel: true, blog: true, clips: true, reel: true };
  return {
    posts: requested.includes('posts'),
    carousel: requested.includes('carousel'),
    blog: requested.includes('blog'),
    clips: requested.includes('clips'),
    reel: requested.includes('reel'),
  };
}

/** True when the Instagram post text is hidden (carousel asked for, posts not). */
export function hidesInstagramPost(requested: RequestedOutput[] | null | undefined): boolean {
  return !!requested && requested.includes('carousel') && !requested.includes('posts');
}
