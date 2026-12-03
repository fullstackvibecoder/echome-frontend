'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { ClipCaptionLayer, type ClipCaptionSource } from './ClipCaptionLayer';

export type ClipItem = {
  title: string;
  seconds: number;
  /** Null hides the badge. */
  score: number | null;
  /** Empty hides the line. */
  reason?: string;
  thumb?: string;
  video?: string;
} & ClipCaptionSource;

export type PostsData = { linkedin?: string; instagram?: string; email?: string };
export type BlogData = { lead: string; questions: string[] };

export const TRY_SAYING = [
  'Make the first clip shorter',
  'Swap the photo on slide 1',
  'Rewrite the blog for move-up buyers',
] as const;

export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.round(total));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function SectionHead({ title, note, action }: { title: ReactNode; note?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <span className="flex items-baseline gap-[10px]">
        <h3 className="text-[16px] font-bold">{title}</h3>
        {note && <span className="text-[14px] text-je-muted">{note}</span>}
      </span>
      {action}
    </div>
  );
}

const PLAY_FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]';

/** One clip plays at a time across everything that shares a player. */
export function usePlayOne() {
  const [playing, setPlaying] = useState<string | null>(null);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  return {
    playing,
    register: (id: string, el: HTMLVideoElement | null) => {
      if (el) videos.current.set(id, el);
      else videos.current.delete(id);
    },
    start: (id: string) => {
      videos.current.forEach((v, k) => {
        if (k !== id) v.pause();
      });
      setPlaying(id);
    },
    stop: (id: string) => setPlaying((cur) => (cur === id ? null : cur)),
    play: (id: string) => {
      // Not awaited: browsers may reject play() (autoplay policy, network); the clip stays on its poster.
      void videos.current.get(id)?.play()?.catch(() => undefined);
    },
  };
}

export type Player = ReturnType<typeof usePlayOne>;

/** The 9:16 frame of a clip: poster or video, captions on top, score and length badges. */
export function ClipFrame({ clip, id, player, playable }: { clip: ClipItem; id: string; player: Player; playable?: boolean }) {
  const [time, setTime] = useState<number | null>(null);
  const isPlaying = player.playing === id;
  const inline = !!(playable && clip.video);
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      const v = document.querySelector<HTMLVideoElement>(`video[data-clip-id="${id}"]`);
      if (v) setTime(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, id]);
  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-[14px]" style={{ background: 'var(--je-thumb)' }}>
      {inline ? (
        <>
          <video
            ref={(el) => player.register(id, el)}
            data-clip-id={id}
            src={clip.video}
            poster={clip.thumb}
            preload="none"
            playsInline
            controls={isPlaying}
            aria-label={`Clip: ${clip.title}`}
            onPlay={() => player.start(id)}
            onPause={() => player.stop(id)}
            onEnded={() => {
              player.stop(id);
              setTime(null);
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            className="block h-full w-full object-cover"
          />
          <ClipCaptionLayer clip={clip} currentTime={time} />
          {!isPlaying && (
            <button
              type="button"
              aria-label={`Play clip: ${clip.title}`}
              onClick={() => player.play(id)}
              className={`absolute inset-0 z-[2] flex cursor-pointer items-center justify-center bg-black/10 transition-colors hover:bg-black/25 ${PLAY_FOCUS}`}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(8,9,13,.78)] text-[#F2F3F7]">
                <Play size={22} strokeWidth={0} fill="currentColor" className="ml-[2px]" aria-hidden="true" />
              </span>
            </button>
          )}
        </>
      ) : clip.thumb ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={clip.thumb} alt={`Clip: ${clip.title}`} className="block h-full w-full object-cover" />
          <ClipCaptionLayer clip={clip} currentTime={null} />
        </>
      ) : clip.video ? (
        <video src={clip.video} muted playsInline preload="metadata" aria-label={`Clip: ${clip.title}`} className="block h-full w-full object-cover" />
      ) : null}
      {clip.score !== null && (
        <span className="je-mono pointer-events-none absolute left-2 top-2 z-[3] rounded-[7px] bg-[rgba(8,9,13,.82)] px-[9px] py-1 text-[13px] font-bold text-[#F2F3F7]">
          {clip.score}
        </span>
      )}
      {Number.isFinite(clip.seconds) && !isPlaying && (
        <span className="je-mono pointer-events-none absolute bottom-2 right-2 z-[3] rounded-[6px] bg-[rgba(8,9,13,.8)] px-2 py-[3px] text-[12px] font-bold text-[#F2F3F7]">
          {formatSeconds(clip.seconds)}
        </span>
      )}
    </div>
  );
}

export function ClipsSection({
  clips,
  onOpenClips,
  playable,
}: {
  clips: ClipItem[];
  onOpenClips?: () => void;
  /** Clips with a video play inline, one at a time. */
  playable?: boolean;
}) {
  const player = usePlayOne();
  if (clips.length === 0) return null;
  const scored = clips.some((c) => c.score !== null);
  return (
    <div data-kit-section="clips" className="@container flex flex-col gap-3">
      <SectionHead
        title={`${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}`}
        note={scored ? 'Scored out of 100, best first' : undefined}
        action={
          onOpenClips && (
            <button type="button" onClick={onOpenClips} className="text-[14px] font-bold text-je-accent">
              Open clips
            </button>
          )
        }
      />
      <ul className="grid grid-cols-2 gap-[14px] @lg:grid-cols-3 @3xl:grid-cols-5">
        {clips.map((clip, i) => (
          <li key={`${i}:${clip.title}`} className="flex flex-col gap-2">
            <ClipFrame clip={clip} id={String(i)} player={player} playable={playable} />
            {i === 0 && clip.score !== null && (
              <span className="je-grad w-fit rounded-[7px] px-[9px] py-[3px] text-[12px] font-bold text-je-on-grad">Best one</span>
            )}
            <span className="text-[14px] font-bold leading-[1.35]">{clip.title}</span>
            {clip.reason ? <span className="text-[13px] leading-[1.45] text-je-muted">{clip.reason}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CarouselStrip({ slides }: { slides: string[] }) {
  if (slides.length === 0) return null;
  return (
    <div data-kit-section="carousel" className="flex min-w-0 flex-col gap-3">
      <SectionHead title={`Carousel, ${slides.length} ${slides.length === 1 ? 'slide' : 'slides'}`} />
      <div className="grid grid-cols-4 gap-2">
        {slides.slice(0, 4).map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={`${i}:${src}`} src={src} alt={`Slide ${i + 1}`} className="aspect-[4/5] w-full rounded-[8px] object-cover" />
        ))}
      </div>
    </div>
  );
}

export function BlogCard({ blog }: { blog: BlogData }) {
  const n = blog.questions.length;
  return (
    <div data-kit-section="blog" className="flex min-w-0 flex-col gap-3">
      <SectionHead title="Search-ready blog" />
      <div className="flex flex-col gap-[10px] rounded-[14px] bg-je-ink p-[18px] text-je-canvas">
        <span className="text-[17px] font-bold leading-[1.3]">{blog.lead}</span>
        {n > 0 && (
          <span className="text-[14px] leading-[1.5] opacity-75">
            {`Answers ${n} ${n === 1 ? 'question' : 'questions'} people search: ${blog.questions.join(' ')}`}
          </span>
        )}
      </div>
    </div>
  );
}

const POST_LABELS: Array<[keyof PostsData, string]> = [
  ['linkedin', 'LinkedIn'],
  ['instagram', 'Instagram'],
  ['email', 'Email newsletter'],
];

export function postCount(posts: PostsData): number {
  return POST_LABELS.filter(([k]) => !!posts[k]?.trim()).length;
}

export function PostPreviews({ posts }: { posts: PostsData }) {
  const shown = POST_LABELS.filter(([k]) => !!posts[k]?.trim());
  if (shown.length === 0) return null;
  return (
    <div data-kit-section="posts" className="flex flex-col gap-3">
      <SectionHead title={`${shown.length} ${shown.length === 1 ? 'post' : 'posts'}`} />
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-3">
        {shown.map(([key, label]) => (
          <div key={key} className="flex flex-col gap-2 rounded-[14px] border border-je-hair bg-je-item p-[14px]">
            <span className="text-[13px] font-bold text-je-muted">{label}</span>
            <span className="line-clamp-5 whitespace-pre-wrap break-words text-[14px] leading-[1.5] text-je-ink-2">{posts[key]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TrySaying({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="flex flex-col gap-[10px]">
      <span className="text-[14px] text-je-muted">Try saying</span>
      <div className="flex flex-wrap gap-2">
        {TRY_SAYING.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => onPick(text)}
            className="h-9 rounded-full border border-je-faint bg-je-item px-[14px] text-[14px] font-medium text-je-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export type KitResultViewProps = {
  title: string;
  clips: ClipItem[];
  slides: string[];
  posts: PostsData;
  blog: BlogData | null;
  /** Static sample use: hides Schedule and the chips. */
  readOnly?: boolean;
  onSchedule?: () => void;
  onOpenKit?: () => void;
  onOpenClips?: () => void;
  onTry?: (text: string) => void;
};

export function KitResultView({ title, clips, slides, posts, blog, readOnly, onSchedule, onOpenKit, onOpenClips, onTry }: KitResultViewProps) {
  const hasSide = slides.length > 0 || !!blog;
  return (
    <div className="@container flex flex-col gap-[18px]">
      <section aria-label="Your kit" className="flex flex-col gap-7 rounded-[22px] border border-je-hair bg-je-panel p-4 @lg:p-[26px]">
        <div className="flex flex-wrap items-center justify-between gap-[14px]">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-[14px] font-bold text-je-ok">Ready</span>
            <h2 title={title} className="line-clamp-2 break-words text-[20px] font-black tracking-[-0.01em] @lg:text-[22px]">
              {title}
            </h2>
          </div>
          <div className="flex gap-[10px]">
            {!readOnly && onSchedule && (
              <Button variant="primary" onClick={onSchedule}>
                Schedule it this week
              </Button>
            )}
            {onOpenKit && <Button onClick={onOpenKit}>Open full kit</Button>}
          </div>
        </div>
        <ClipsSection clips={clips} onOpenClips={onOpenClips} playable={readOnly} />
        {hasSide && (
          <div className="flex flex-wrap gap-[22px]">
            {slides.length > 0 && (
              <div className="min-w-0 flex-[1_1_300px]">
                <CarouselStrip slides={slides} />
              </div>
            )}
            {blog && (
              <div className="min-w-0 flex-[1_1_260px]">
                <BlogCard blog={blog} />
              </div>
            )}
          </div>
        )}
        <PostPreviews posts={posts} />
      </section>
      {!readOnly && onTry && <TrySaying onPick={onTry} />}
    </div>
  );
}
