'use client';

import { useEffect, useRef, useState } from 'react';
import { CaptionOverlay, type CaptionPosition } from '@/components/content-kit/CaptionOverlay';
import type { CaptionSegment, CaptionStylePreset } from '@/lib/caption-parser';
import { pageSettingsMatch, type CaptionPagesByStyle, type CaptionPageSettings } from '@/lib/caption-geometry';
import { loadClipCaptions, loadClipPages } from '@/lib/just-echo/clip-captions';

export type ClipCaptionSource = {
  /** Segments already in hand (the sample). */
  captions?: CaptionSegment[];
  /** Public SRT of a real clip. Fetched lazily. */
  captionUrl?: string;
  captionStyle?: CaptionStylePreset;
  /** Exact burned screens per style (GET captions `pages`), when known. */
  captionPages?: CaptionPagesByStyle;
  captionPosition?: CaptionPosition;
  /** Saved drag position and size (clip.captionConfig). */
  captionConfig?: { positionXY?: { x: number; y: number }; sizeScale?: number };
  /** With clipId: the layer fetches the burned screens (GET captions `pages`) for a real clip. */
  uploadId?: string;
  clipId?: string;
  /** The clip's caption version (captionRev) or last update; keys the cache of fetched pages. */
  captionRev?: number;
  updatedAt?: string;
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
  const [fetched, setFetched] = useState<CaptionSegment[] | null>(null);
  const [served, setServed] = useState<{ pages: CaptionPagesByStyle; settings: CaptionPageSettings | null } | null>(null);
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

  const url = clip.captions?.length ? undefined : clip.captionUrl;
  useEffect(() => {
    if (!near || !url) return;
    let live = true;
    void loadClipCaptions(url).then((segs) => live && setFetched(segs));
    return () => {
      live = false;
    };
  }, [near, url]);

  // Real clips: the exact screens the export burns, so the card draws them the same way the editor does.
  const { uploadId, clipId } = clip;
  const wantsServedPages = !clip.captionPages && !!uploadId && !!clipId;
  const wantedStyle = clip.captionStyle ?? 'modern';
  const version = clip.captionRev ?? clip.updatedAt ?? '';
  useEffect(() => {
    if (!near || !enabled || !wantsServedPages) return;
    let live = true;
    // One style per card: the server builds only that one, and a card reuses the
    // response of any other card of the same clip, rev and style.
    void loadClipPages(uploadId as string, clipId as string, version, wantedStyle).then((r) => {
      if (live && r) setServed(r);
    });
    return () => {
      live = false;
    };
  }, [near, enabled, wantsServedPages, uploadId, clipId, version, wantedStyle]);

  if (!enabled) return null;
  const style = clip.captionStyle ?? 'modern';
  const cfg = clip.captionConfig;
  // Served pages describe the saved size, drag and placement; use them only when they match this clip.
  const servedPages =
    served &&
    pageSettingsMatch(served.settings, {
      sizeScale: cfg?.sizeScale,
      positionXY: cfg?.positionXY ?? null,
      captionPosition: clip.captionPosition ?? 'bottom',
    })
      ? served.pages[style]
      : undefined;
  const pages = clip.captionPages?.[style] ?? servedPages;
  const segments = clip.captions?.length ? clip.captions : (fetched ?? []);
  const time =
    currentTime ?? (pages && pages.length > 0 ? (pages[0].start + pages[0].end) / 2 : posterTime(segments[0]));
  return (
    <div ref={root} data-clip-captions className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {(segments.length > 0 || (pages && pages.length > 0)) && (
        <CaptionOverlay
          segments={segments}
          pages={pages}
          currentTime={time}
          isVisible
          style={style}
          viewMode="single"
          position={clip.captionPosition ?? 'bottom'}
          positionXY={cfg?.positionXY}
          sizeScale={cfg?.sizeScale}
        />
      )}
    </div>
  );
}
