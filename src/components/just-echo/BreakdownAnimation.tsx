'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { BREAKDOWN, momentSegments, platformLabel, type BreakdownSample } from '@/lib/just-echo/breakdown-sample';
import { ClipCaptionLayer } from './thread/ClipCaptionLayer';

/** Milliseconds on the loop clock. One loop is LOOP long: scan, find, break down, kit, hold, fade. */
export const TIMELINE = {
  loop: 12600,
  fadeIn: 350,
  scanStart: 350,
  scanEnd: 3300,
  liftStart: 3700,
  liftStagger: 500,
  liftDur: 700,
  captionDur: 3000,
  /** The kit pieces (carousel, post, blog) replace the old text chips as the last beat. */
  piecesStart: 8300,
  pieceStagger: 550,
  pieceDur: 500,
  slideStagger: 130,
  fadeOutStart: 11700,
  /** Where the loop is parked for reduced motion: everything shown, nothing fading. */
  final: 11000,
} as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const easeOut = (p: number) => 1 - Math.pow(1 - clamp01(p), 3);
const easeBack = (p: number) => {
  const c = 1.9;
  const x = clamp01(p) - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};

/** Runs a loop clock in ms. Holds still when offscreen, when the tab is hidden, or for reduced motion. */
function useLoopClock(root: React.RefObject<HTMLElement | null>) {
  const [t, setT] = useState(0);
  const [reduced, setReduced] = useState(false);
  const [onscreen, setOnscreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const clock = useRef(0);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setOnscreen(last.isIntersecting);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const sync = () => setTabVisible(!document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  const playing = !reduced && onscreen && tabVisible;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last: number | null = null;
    let shown = clock.current;
    const tick = (now: number) => {
      if (last !== null) clock.current = (clock.current + Math.min(100, now - last)) % TIMELINE.loop;
      last = now;
      if (Math.abs(clock.current - shown) >= 30 || clock.current < shown) {
        shown = clock.current;
        setT(shown);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  return { t: reduced ? TIMELINE.final : t, playing, reduced };
}

function stepLabel(t: number): string {
  if (t < TIMELINE.scanEnd) return 'Finding the best moments';
  if (t < TIMELINE.piecesStart) return 'Cutting captioned clips';
  return 'Kit ready';
}

type Props = {
  /** Smaller type and card widths, for the first-visit card. */
  compact?: boolean;
  data?: BreakdownSample;
};

/**
 * One raw video breaking down into captioned clips and the rest of a kit. Stills only, no video.
 * A requestAnimationFrame clock drives it so it can pause offscreen and render a static final state.
 */
export function BreakdownAnimation({ compact = false, data = BREAKDOWN }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const { t, playing, reduced } = useLoopClock(root);
  const { source, moments, kit } = data;
  const total = Math.max(1, source.minutes * 60);

  const fade =
    t < TIMELINE.fadeIn ? easeOut(t / TIMELINE.fadeIn) : t > TIMELINE.fadeOutStart ? 1 - clamp01((t - TIMELINE.fadeOutStart) / (TIMELINE.loop - TIMELINE.fadeOutStart)) : 1;
  const scan = clamp01((t - TIMELINE.scanStart) / (TIMELINE.scanEnd - TIMELINE.scanStart));
  const showPlayhead = !reduced && t >= TIMELINE.scanStart && t <= TIMELINE.scanEnd + 200;
  const kenEnd = TIMELINE.piecesStart + 2200;

  return (
    <div
      ref={root}
      role="group"
      aria-label="One video becomes captioned clips, posts, a carousel and a blog"
      data-breakdown
      data-playing={playing ? 'true' : 'false'}
      data-reduced={reduced ? 'true' : 'false'}
      className="@container flex w-full flex-col gap-3"
      style={{ opacity: fade }}
    >
      <div className="flex flex-col gap-2 rounded-[16px] border border-je-hair bg-je-panel p-3">
        <div className="flex items-baseline justify-between gap-3">
          <p data-breakdown-source className={`font-black ${compact ? 'text-[14px]' : 'text-[15px]'}`}>
            Your <span className="je-mono">{source.minutes}</span> minute video
          </p>
          <span aria-hidden="true" className="text-[12px] font-bold text-je-accent">
            {stepLabel(t)}
          </span>
        </div>
        <div className="relative">
          <div className="flex overflow-hidden rounded-[8px] border border-je-faint" style={{ background: 'var(--je-thumb)' }}>
            {source.frames.map((f, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={`${i}:${f}`} src={f} alt="" draggable={false} className="aspect-video min-w-0 flex-1 object-cover" />
            ))}
          </div>
          {moments.map((m, i) => {
            const left = (m.start / total) * 100;
            const width = ((m.end - m.start) / total) * 100;
            const litAt = TIMELINE.scanStart + (m.end / total) * (TIMELINE.scanEnd - TIMELINE.scanStart);
            const lit = reduced || t >= litAt;
            const pop = reduced ? 1 : easeBack((t - litAt) / 380);
            return (
              <div key={i}>
                <span
                  data-segment={i}
                  data-lit={lit ? 'true' : 'false'}
                  className="pointer-events-none absolute -bottom-[3px] -top-[3px] rounded-[5px] border-2 border-je-accent"
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    minWidth: 12,
                    background: 'var(--je-tint)',
                    boxShadow: '0 0 14px var(--je-glow)',
                    opacity: lit ? clamp01(pop) : 0,
                  }}
                />
                <span
                  data-segment-score={i}
                  className="je-grad je-mono pointer-events-none absolute top-full mt-[7px] rounded-[7px] px-[7px] py-[2px] text-[11px] font-bold text-je-on-grad"
                  style={{
                    left: `${left + width / 2}%`,
                    transform: `translateX(-50%) scale(${lit ? Math.max(0, pop) : 0})`,
                    opacity: lit ? clamp01(pop) : 0,
                  }}
                >
                  {m.score}
                </span>
              </div>
            );
          })}
          {showPlayhead && (
            <span
              aria-hidden="true"
              data-playhead
              className="pointer-events-none absolute -bottom-[5px] -top-[5px] w-[2px] rounded-full bg-je-ink"
              style={{ left: `${scan * 100}%`, boxShadow: '0 0 10px var(--je-glow)' }}
            />
          )}
        </div>
        <div aria-hidden="true" className="h-[22px]" />
      </div>

      <ul className={`grid grid-cols-3 gap-2 @[420px]:gap-3 ${compact ? 'mx-auto w-full max-w-[420px]' : ''}`}>
        {moments.map((m, i) => {
          const liftAt = TIMELINE.liftStart + i * TIMELINE.liftStagger;
          const lift = reduced ? 1 : easeOut((t - liftAt) / TIMELINE.liftDur);
          const capStart = liftAt + TIMELINE.liftDur;
          const segs = momentSegments(m);
          const lastEnd = segs.length ? segs[segs.length - 1].end : 0;
          const firstEnd = segs.length ? segs[0].end : 0;
          const capTime = reduced
            ? Math.max(0, firstEnd - 0.01)
            : Math.min(lastEnd - 0.01, clamp01((t - capStart) / TIMELINE.captionDur) * lastEnd);
          const ken = reduced ? 0 : clamp01((t - liftAt) / (kenEnd - liftAt));
          const dir = i % 2 === 0 ? 1 : -1;
          const segCenter = (m.start + m.end) / 2 / total;
          const colCenter = (i + 0.5) / moments.length;
          const dx = (segCenter - colCenter) * moments.length * (1 - lift) * 100;
          const style: CSSProperties = {
            opacity: lift,
            transform: `translate(${dx}%, ${-70 * (1 - lift)}%) scale(${0.35 + 0.65 * lift})`,
            transformOrigin: '50% 0%',
          };
          return (
            <li key={i} data-moment-card={i} style={style} className="min-w-0">
              <div
                className="relative aspect-[9/16] w-full overflow-hidden rounded-[12px] border border-je-faint"
                style={{ background: 'var(--je-thumb)' }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={m.frame}
                  alt=""
                  draggable={false}
                  className="absolute inset-0 h-full w-full object-cover"
                  style={{ transform: `scale(${1.02 + 0.14 * ken}) translate(${dir * ken * -2.5}%, ${ken * -1.5}%)` }}
                />
                <ClipCaptionLayer clip={{ captions: segs, captionStyle: 'modern', captionsBurnedIn: false }} currentTime={capTime} />
                <span className="je-mono pointer-events-none absolute left-[6px] top-[6px] z-[3] rounded-[6px] bg-[rgba(8,9,13,.82)] px-[7px] py-[2px] text-[11px] font-bold text-[#F2F3F7]">
                  {m.score}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <KitPieces kit={kit} t={t} reduced={reduced} compact={compact} />
    </div>
  );
}

const pieceProgress = (t: number, i: number, reduced: boolean) =>
  reduced ? 1 : easeBack((t - (TIMELINE.piecesStart + i * TIMELINE.pieceStagger)) / TIMELINE.pieceDur);

/** The last beat: a carousel stack, a post and a blog from the same kit. Space is always reserved, so nothing shifts. */
function KitPieces({ kit, t, reduced, compact }: { kit: BreakdownSample['kit']; t: number; reduced: boolean; compact: boolean }) {
  const { carousel, post, blog } = kit;
  const stackIn = pieceProgress(t, 0, reduced);
  const postIn = pieceProgress(t, 1, reduced);
  const blogIn = pieceProgress(t, 2, reduced);
  const n = carousel.slides.length;
  // Compact keeps the stack and drops the post and blog until there is room for them.
  const side = compact ? 'hidden @[400px]:flex' : 'flex';
  const firstPara = post.text.split(/\n\s*\n/)[0];
  return (
    <div
      data-breakdown-pieces
      className={`grid items-start gap-3 ${compact ? 'grid-cols-1 justify-items-center @[400px]:grid-cols-[132px_1fr] @[400px]:justify-items-stretch' : 'grid-cols-[132px_1fr]'}`}
    >
      <div data-piece="carousel" className="relative w-[132px] pb-1" aria-label={`Carousel, ${carousel.slideCount} slides`}>
        <div className="relative ml-0 aspect-[4/5] w-[88px]">
          {carousel.slides
            .map((src, k) => ({ src, k }))
            .reverse()
            .map(({ src, k }) => {
              // Back slides deal in first, the cover lands last on top.
              const p = reduced ? 1 : easeOut((t - (TIMELINE.piecesStart + (n - 1 - k) * TIMELINE.slideStagger)) / 450);
              return (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={k}
                  src={src}
                  alt=""
                  draggable={false}
                  data-slide={k}
                  className="absolute inset-0 h-full w-full rounded-[8px] border border-je-faint object-cover shadow-[0_4px_14px_rgba(0,0,0,.35)]"
                  style={{
                    zIndex: n - k,
                    opacity: p,
                    transformOrigin: '0% 100%',
                    transform: `translate(${(k * 8 - 24 * (1 - p)).toFixed(2)}px, ${(-k * 2 + 12 * (1 - p)).toFixed(2)}px) rotate(${(k * 3 * p).toFixed(2)}deg) scale(${0.85 + 0.15 * p})`,
                  }}
                />
              );
            })}
          <span
            data-carousel-badge
            className="je-grad je-mono absolute -bottom-[6px] left-[6px] rounded-[7px] px-[7px] py-[2px] text-[11px] font-bold text-je-on-grad"
            style={{ zIndex: n + 1, opacity: clamp01(stackIn), transform: `scale(${Math.max(0, stackIn)})` }}
          >
            {carousel.slideCount} slides
          </span>
        </div>
      </div>
      <div className={`min-w-0 flex-col gap-2 ${side}`}>
        <article
          data-piece="post"
          className="rounded-[12px] border border-je-hair bg-je-item p-[10px]"
          style={{ opacity: clamp01(postIn), transform: `translateY(${(1 - Math.min(1, postIn)) * 12}px)` }}
        >
          <p className="mb-1 flex items-center gap-[6px] text-[11px] font-bold text-je-muted">
            {post.platform.toLowerCase() === 'linkedin' && (
              <span aria-hidden="true" className="flex h-[14px] w-[14px] items-center justify-center rounded-[3px] bg-je-tint text-[9px] font-black text-je-accent">
                in
              </span>
            )}
            {platformLabel(post.platform)} post
          </p>
          <p className="line-clamp-3 break-words text-[12px] leading-[1.4] text-je-ink-2">{firstPara}</p>
        </article>
        <article
          data-piece="blog"
          className="rounded-[12px] border border-je-hair bg-je-item p-[10px]"
          style={{ opacity: clamp01(blogIn), transform: `translateY(${(1 - Math.min(1, blogIn)) * 12}px)` }}
        >
          <p className="mb-1 text-[11px] font-bold text-je-muted">Blog</p>
          <p className="line-clamp-2 break-words text-[13px] font-black leading-[1.25]">{blog.title}</p>
          <p className="mt-1 line-clamp-2 break-words text-[12px] leading-[1.4] text-je-ink-2">{blog.excerpt}</p>
        </article>
      </div>
    </div>
  );
}
