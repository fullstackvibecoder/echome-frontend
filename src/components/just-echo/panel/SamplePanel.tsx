import { useEffect, useRef } from 'react';
import { Button } from '@/components/ds/Button';
import { SAMPLES, sampleSegments, sampleSummary, type Sample } from '@/lib/just-echo/samples';
import { ClipFrame, usePlayOne, type ClipItem, type Player } from '../thread/KitSections';

function toClip(s: Sample): ClipItem {
  return {
    title: s.clip.title,
    seconds: s.clip.seconds,
    score: s.clip.score,
    thumb: s.clip.thumb,
    video: s.clip.video,
    captions: sampleSegments(s),
    captionStyle: 'modern',
    captionsBurnedIn: false,
  };
}

function SampleCard({ sample, player }: { sample: Sample; player: Player }) {
  return (
    <article
      data-sample-kit={sample.slug}
      aria-label={sample.kitTitle}
      className="flex flex-col gap-3 rounded-[22px] border border-je-hair bg-je-panel p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 className="text-[16px] font-black leading-[1.25]">{sample.kitTitle}</h3>
        <p className="text-[13px] text-je-muted">
          From an <span className="je-mono">{sample.sourceMinutes}</span> minute video
        </p>
        <p className="text-[13px] text-je-muted">{sampleSummary(sample)}</p>
      </div>
      <div className="mx-auto w-full max-w-[220px]">
        <ClipFrame clip={toClip(sample)} id={sample.slug} player={player} playable />
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-[1.5] text-je-ink-2">{sample.post}</p>
    </article>
  );
}

/** Three real kits, one featured captioned clip each, so new users see what Echo makes before uploading. */
export function SamplePanel({
  onMakeYourOwn,
  kit,
  scrollKey,
}: {
  onMakeYourOwn: () => void;
  /** Scrolls this kit (a sample slug) into view. */
  kit?: string;
  /** Changes on every open, so asking for the same kit again scrolls again. */
  scrollKey?: unknown;
}) {
  const root = useRef<HTMLDivElement>(null);
  const player = usePlayOne();
  useEffect(() => {
    if (!kit) return;
    root.current?.querySelector<HTMLElement>(`[data-sample-kit="${kit}"]`)?.scrollIntoView?.({ block: 'start' });
  }, [kit, scrollKey]);
  return (
    <div ref={root} className="@container flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <h2 className="text-[18px] font-black">Made by Echo</h2>
          <span className="rounded-full border border-je-faint px-[10px] py-1 text-[12px] font-bold text-je-muted">Sample</span>
        </span>
        <Button variant="primary" onClick={onMakeYourOwn}>
          Make your own
        </Button>
      </div>
      <p className="text-[13px] text-je-muted">Three real agents, three real days. Raw phone video, captions included.</p>
      <div className="flex flex-col gap-4">
        {SAMPLES.map((s) => (
          <SampleCard key={s.slug} sample={s} player={player} />
        ))}
      </div>
    </div>
  );
}
