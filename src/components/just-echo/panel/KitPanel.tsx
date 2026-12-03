'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import { OutputCard } from '@/components/content-kit/OutputCard';
import { InlineWrittenContent } from '@/components/content-kit/InlineWrittenContent';
import SubstackEditorModal from '@/components/content-kit/SubstackEditorModal';
import Link from 'next/link';
import type { RequestedOutput } from '@/lib/just-echo-client';
import { partialKitNote } from '@/lib/just-echo/failed-platforms';
import { hidesInstagramPost, visibleOutputs } from '@/lib/just-echo/visible-outputs';
import { CarouselEditorHost } from './CarouselEditorHost';
import { ClipList } from './ClipList';
import { PanelNote, PanelSection } from './PanelSection';
import { usePanelData } from './usePanelData';

/** Output cards fill the panel width as more columns, not one stretched card. */
const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3';

export type KitData = Awaited<ReturnType<typeof api.contentKits.get>>['data'];

const POST_FIELDS = ['contentLinkedin', 'contentTwitter', 'contentTiktok', 'contentYoutube', 'contentEmail', 'contentVideoScript'] as const;

/** True while a requested output of this kit has not shown up yet. */
export function kitPending(data: KitData): boolean {
  const { kit, clips, carousel } = data;
  const requested = kit.requestedOutputs ?? null;
  const show = visibleOutputs(requested);
  const hasCarousel = !!carousel?.slides?.length;
  const status = kit.carouselStatus ?? 'none';
  if (show.carousel && !hasCarousel && (status === 'pending' || status === 'processing')) return true;
  if (!requested || isReelOnly(requested)) return false;
  const hasPosts = POST_FIELDS.some((f) => kit[f]?.trim());
  return !(
    (show.clips && clips.length > 0) ||
    (show.carousel && hasCarousel) ||
    (show.blog && !!kit.contentBlog) ||
    (show.posts && (hasPosts || !!kit.contentInstagram?.trim()))
  );
}

function isReelOnly(requested: RequestedOutput[]): boolean {
  return requested.length > 0 && requested.every((o) => o === 'reel');
}

export function KitPanel({ kitId, refreshKey }: { kitId: string; refreshKey: number }) {
  const router = useRouter();
  const { data, loading, error, reload } = usePanelData<KitData>(
    async () => {
      const r = await api.contentKits.get(kitId);
      if (!r.success) throw new Error('kit');
      return r.data;
    },
    kitId,
    refreshKey,
    kitPending,
  );
  const [carouselOpen, setCarouselOpen] = useState(false);
  const [blogOpen, setBlogOpen] = useState(false);

  if (loading && !data) return <PanelNote>Loading...</PanelNote>;
  if (error && !data) return <PanelNote>Could not load this kit.</PanelNote>;
  if (!data) return null;

  const { kit, clips, carousel } = data;
  const missingNote = partialKitNote(data.failedPlatforms);
  const requested = kit.requestedOutputs ?? null;
  const show = visibleOutputs(requested);
  const hasCarousel = !!carousel?.slides?.length;
  const hasPosts = POST_FIELDS.some((f) => kit[f]?.trim());
  const carouselStatus = kit.carouselStatus ?? 'none';
  const carouselPending = show.carousel && !hasCarousel && (carouselStatus === 'pending' || carouselStatus === 'processing');
  const carouselFailed = show.carousel && !hasCarousel && carouselStatus === 'failed';
  const showInstagram = show.posts && !hidesInstagramPost(requested) && !!kit.contentInstagram?.trim();
  const uploadId = kit.videoUploadId || clips[0]?.videoUploadId;

  const sections = [
    show.clips && clips.length > 0,
    show.carousel && (hasCarousel || carouselPending || carouselFailed),
    show.blog && !!kit.contentBlog,
    show.posts && (hasPosts || showInstagram),
  ];

  return (
    <div className="flex flex-col gap-[20px]">
      <p className="text-[15px] font-bold">{kit.title}</p>
      {missingNote && (
        <p role="status" data-testid="kit-partial-note" className="rounded-[10px] border border-je-hair bg-je-item p-3 text-[14px] text-je-ink-2">
          {missingNote}
        </p>
      )}

      {show.clips && clips.length > 0 && (
        <PanelSection title="Clips">
          <ClipList clips={clips} uploadId={uploadId} kitId={kit.id} instagramCaption={showInstagram ? kit.contentInstagram : undefined} />
        </PanelSection>
      )}

      {show.carousel && (hasCarousel || carouselPending || carouselFailed) && (
        <PanelSection title="Carousel">
          {hasCarousel && (
            <div className={CARD_GRID}>
            <OutputCard
              title="Instagram Carousel"
              subtitle={`${carousel.slides.length} slides`}
              thumbnailUrl={carousel.slides[0]?.publicUrl || carousel.slides[0]?.thumbnailUrl}
              platform="carousel"
              variant="visual"
              aspectRatio="1/1"
              badge={`${carousel.slides.length} slides`}
              onClick={() => setCarouselOpen(true)}
            />
            </div>
          )}
          {carouselPending && <PanelNote>Rendering slides...</PanelNote>}
          {carouselFailed && <PanelNote>The carousel did not finish. Ask Echo to try again.</PanelNote>}
        </PanelSection>
      )}

      {show.blog && !!kit.contentBlog && (
        <PanelSection title="Search-ready blog">
          <div className={CARD_GRID}>
          <OutputCard
            title="Blog"
            platform="substack"
            variant="text"
            thumbnailFallback={kit.contentBlog.slice(0, 150)}
            onClick={() => setBlogOpen(true)}
          />
          </div>
        </PanelSection>
      )}

      {show.posts && (hasPosts || showInstagram) && (
        <PanelSection title="Posts">
          {showInstagram && (
            <div className={CARD_GRID}>
            <OutputCard
              title="Instagram"
              platform="instagram"
              variant="text"
              thumbnailFallback={kit.contentInstagram}
              onClick={() => (hasCarousel ? setCarouselOpen(true) : router.push(`/app/library/${encodeURIComponent(kit.id)}`))}
            />
            </div>
          )}
          {hasPosts && (
            <InlineWrittenContent
              contentKitId={kit.id}
              contentKitTitle={kit.title}
              knowledgeBaseId={kit.knowledgeBaseId}
              content={{
                linkedin: kit.contentLinkedin,
                twitter: kit.contentTwitter,
                email: kit.contentEmail,
                tiktok: kit.contentTiktok,
                youtube: kit.contentYoutube,
                'video-script': kit.contentVideoScript,
              }}
              onContentUpdate={reload}
            />
          )}
        </PanelSection>
      )}

      {!sections.some(Boolean) &&
        (requested && isReelOnly(requested) ? (
          <PanelNote>
            Your reel is made on the full kit page.{' '}
            <Link href={`/app/library/${encodeURIComponent(kit.id)}`} className="underline">
              Open the kit
            </Link>
          </PanelNote>
        ) : (
          <PanelNote>Echo is still working on this. It shows up here when it is ready.</PanelNote>
        ))}

      {hasCarousel && (
        <CarouselEditorHost
          open={carouselOpen}
          onClose={() => setCarouselOpen(false)}
          carousel={carousel}
          kitId={kit.id}
          uploadId={clips[0]?.videoUploadId}
          fallbackCaption={showInstagram ? kit.contentInstagram : null}
          onUpdate={reload}
        />
      )}
      {show.blog && !!kit.contentBlog && (
        <SubstackEditorModal
          open={blogOpen}
          onClose={() => setBlogOpen(false)}
          content={kit.contentBlog}
          title={kit.title || 'Untitled'}
          contentKitId={kit.id}
          onContentUpdate={reload}
          blogSeo={kit.blogSeo ?? null}
        />
      )}
    </div>
  );
}
