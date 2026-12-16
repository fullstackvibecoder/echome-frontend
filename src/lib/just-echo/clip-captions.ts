import { parseSRT, type CaptionSegment } from '@/lib/caption-parser';
import { api } from '@/lib/api-client';
import type { CaptionPagesByStyle, CaptionPageSettings } from '@/lib/caption-geometry';

const cache = new Map<string, Promise<CaptionSegment[]>>();

/** Fetches and parses a clip's SRT once per URL. A failed fetch is forgotten so a later visit can retry. */
export function loadClipCaptions(url: string): Promise<CaptionSegment[]> {
  const hit = cache.get(url);
  if (hit) return hit;
  const p = fetch(url)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
    .then((t) => parseSRT(t.replace(/\r/g, '')))
    .catch(() => {
      cache.delete(url);
      return [] as CaptionSegment[];
    });
  cache.set(url, p);
  return p;
}

export type ServedPages = { pages: CaptionPagesByStyle; settings: CaptionPageSettings | null };
const pagesCache = new Map<string, Promise<ServedPages | null>>();

/**
 * The burned screens of one caption style for a clip card, fetched once per
 * `clipId:captionRev:style` (updatedAt stands in when the server sends no rev).
 * A save or a trim bumps the rev, so the next card asks again. A failure is
 * forgotten so a later visit can retry.
 */
export function loadClipPages(
  uploadId: string,
  clipId: string,
  version: string | number,
  style: string,
): Promise<ServedPages | null> {
  const key = `${clipId}:${version}:${style}`;
  const hit = pagesCache.get(key);
  if (hit) return hit;
  const p = api.clips
    .getCaptions(uploadId, clipId, { style })
    .then((r) => (r?.data?.pages ? { pages: r.data.pages, settings: r.data.pageSettings ?? null } : null))
    .catch(() => {
      pagesCache.delete(key);
      return null;
    });
  pagesCache.set(key, p);
  return p;
}

export function resetClipCaptionCache() {
  cache.clear();
  pagesCache.clear();
}
