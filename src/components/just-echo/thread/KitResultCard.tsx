'use client';

import { api, type VideoClip } from '@/lib/api-client';
import type { PanelTarget } from '@/lib/just-echo-client';
import { hidesInstagramPost, visibleOutputs } from '@/lib/just-echo/visible-outputs';
import { kitPending, type KitData } from '../panel/KitPanel';
import { usePanelData } from '../panel/usePanelData';
import { KitResultView, type BlogData, type ClipItem, type PostsData } from './KitSections';

/** Best score first; clips without a score go last; ties keep their original order. */
export function sortClips(clips: VideoClip[]): VideoClip[] {
  return clips
    .map((clip, index) => ({ clip, index }))
    .sort((a, b) => {
      const sa = a.clip.qualityScore ?? null;
      const sb = b.clip.qualityScore ?? null;
      if (sa === sb) return a.index - b.index;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sb - sa || a.index - b.index;
    })
    .map((x) => x.clip);
}

function blogFrom(kit: KitData['kit']): BlogData | null {
  const text = kit.contentBlog?.trim();
  if (!text) return null;
  const heading = text.split('\n').find((l) => /^#\s+\S/.test(l));
  const firstLine = text.split('\n').find((l) => l.trim());
  const lead = kit.blogSeo?.seoTitle || (heading ?? firstLine ?? '').replace(/^#+\s*/, '').trim() || kit.title;
  const questions = text
    .split('\n')
    .map((l) => /^#{2,3}\s+(.+\?)\s*$/.exec(l)?.[1])
    .filter((q): q is string => !!q);
  return { lead, questions };
}

/** Maps the real kit payload onto the plain props the sections take. */
export function adaptKit(data: KitData) {
  const { kit, clips, carousel } = data;
  const requested = kit.requestedOutputs ?? null;
  const show = visibleOutputs(requested);
  const clipItems: ClipItem[] = show.clips
    ? sortClips(clips).map((c, i) => ({
        title: c.title || `Clip ${i + 1}`,
        seconds: c.duration,
        score: c.qualityScore ?? null,
        reason: c.selectionReason?.trim() || undefined,
        thumb: c.thumbnailUrl,
        captionUrl: c.captionUrl,
        captionStyle: c.captionStyle,
        captionPosition: c.captionPosition,
        captionConfig: c.captionConfig,
        // With both ids the card fetches the burned pages, as the panel list does.
        uploadId: c.videoUploadId || kit.videoUploadId,
        clipId: c.id,
        captionRev: c.captionRev,
        updatedAt: c.updatedAt,
        captionsBurnedIn: c.captionsBurnedIn,
        hasCaptions: c.hasCaptions,
      }))
    : [];
  const slides = show.carousel ? (carousel?.slides ?? []).map((s: { publicUrl?: string; imageUrl?: string }) => s.publicUrl || s.imageUrl || '').filter(Boolean) : [];
  const posts: PostsData = show.posts
    ? {
        linkedin: kit.contentLinkedin,
        instagram: hidesInstagramPost(requested) ? undefined : kit.contentInstagram,
        email: kit.contentEmail,
      }
    : {};
  const blog = show.blog ? blogFrom(kit) : null;
  return { title: kit.title, clips: clipItems, slides, posts, blog, uploadId: kit.videoUploadId || clips[0]?.videoUploadId };
}

export function KitResultCard({
  kitId,
  onOpenPanel,
  setDraft,
}: {
  /** The kit to show. F2 passes the finished job's kit id. */
  kitId: string;
  onOpenPanel: (t: PanelTarget) => void;
  /** Fills the Echo box without sending. Omit to hide the "Try saying" chips. */
  setDraft?: (v: string) => void;
}) {
  const { data, loading, error } = usePanelData<KitData>(
    async () => {
      const r = await api.contentKits.get(kitId);
      if (!r.success) throw new Error('kit');
      return r.data;
    },
    kitId,
    0,
    kitPending,
  );
  if (loading && !data) return <p className="text-[14px] text-je-muted">Loading your kit...</p>;
  if (!data) return error ? <p className="text-[14px] text-je-muted">Could not load this kit.</p> : null;

  const v = adaptKit(data);
  return (
    <KitResultView
      title={v.title}
      clips={v.clips}
      slides={v.slides}
      posts={v.posts}
      blog={v.blog}
      onSchedule={() => onOpenPanel({ kind: 'calendar' })}
      onOpenKit={() => onOpenPanel({ kind: 'kit', id: kitId })}
      onOpenClips={v.uploadId && v.clips.length > 0 ? () => onOpenPanel({ kind: 'clips', id: v.uploadId }) : undefined}
      onTry={setDraft}
    />
  );
}
