import { parseSRT, type CaptionSegment } from '@/lib/caption-parser';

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

export function resetClipCaptionCache() {
  cache.clear();
}
