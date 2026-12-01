'use client';

import { useEffect, useRef, useState } from 'react';
import { CaptionOverlay, type CaptionPosition } from '@/components/content-kit/CaptionOverlay';
import type { CaptionSegment, CaptionStylePreset } from '@/lib/caption-parser';
import { loadClipCaptions } from '@/lib/just-echo/clip-captions';

/** The overlay's font sizes are tuned for a player about this wide. */
const BASE_WIDTH = 360;

export type ClipCaptionSource = {
  /** Segments already in hand (the sample). */
  captions?: CaptionSegment[];
  /** Public SRT of a real clip. Fetched lazily. */
  captionUrl?: string;
  captionStyle?: CaptionStylePreset;
  captionPosition?: CaptionPosition;
  /** The video already carries its captions, so none are drawn on top. */
  captionsBurnedIn?: boolean;
  hasCaptions?: boolean;
};

/**
 * The overlay reveals a long line word by word. A poster should read as captioned at a glance,
 * so pick the moment in the first segment when its first line (up to 6 words) is fully shown.
 */
export function posterTime(first: CaptionSegment | undefined): number {
  if (!first) return 0;
  const n = Math.max(1, first.text.split(/\s+/).length);
  return first.start + ((Math.min(5, n - 1) + 0.5) / n) * (first.end - first.start);
}

/** True when this clip should get an overlay at all. */
export function wantsCaptionOverlay(c: ClipCaptionSource): boolean {
  if (c.captionsBurnedIn === true) return false;
  if (c.hasCaptions === false) return false;
  return !!(c.captions?.length || c.captionUrl);
}

/**
 * Captions drawn over a clip card. Fill the card's frame (it must be `relative`).
 * `currentTime` null means the poster: the first caption shows as a still.
 */
export function ClipCaptionLayer({ clip, currentTime }: { clip: ClipCaptionSource; currentTime: number | null }) {
  const root = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const [width, setWidth] = useState(0);
  const [fetched, setFetched] = useState<CaptionSegment[] | null>(null);
  const enabled = wantsCaptionOverlay(clip);

  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setNear(true);
        io.disconnect();
      }
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [enabled]);

  useEffect(() => {
    const el = root.current;
    if (!el || !enabled || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled]);

  const url = clip.captions?.length ? undefined : clip.captionUrl;
  useEffect(() => {
    if (!near || !url) return;
    let live = true;
    void loadClipCaptions(url).then((segs) => live && setFetched(segs));
    return () => {
      live = false;
    };
  }, [near, url]);

  if (!enabled) return null;
  const segments = clip.captions?.length ? clip.captions : (fetched ?? []);
  const time = currentTime ?? posterTime(segments[0]);
  const scale = width > 0 ? Math.min(1.15, Math.max(0.55, width / BASE_WIDTH)) : 0.6;
  return (
    <div ref={root} data-clip-captions className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {segments.length > 0 && (
        <CaptionOverlay
          segments={segments}
          currentTime={time}
          isVisible
          style={clip.captionStyle ?? 'modern'}
          viewMode="single"
          position={clip.captionPosition ?? 'bottom'}
          sizeScale={scale}
        />
      )}
    </div>
  );
}
