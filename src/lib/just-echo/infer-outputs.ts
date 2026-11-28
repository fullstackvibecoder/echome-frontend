import type { RequestedOutput } from '@/lib/just-echo-client';

export const OUTPUT_ORDER: RequestedOutput[] = ['clips', 'posts', 'carousel', 'blog', 'reel'];

// Word-boundary, case-insensitive. `cut` is deliberately not a clips word:
// "cutting costs" / "cut the intro" are ordinary phrases, not output requests.
const PATTERNS: Record<RequestedOutput, RegExp> = {
  clips: /\bclips?\b/i,
  posts: /\b(posts?|linkedin|tweets?|captions?)\b/i,
  carousel: /\b(carousels?|slides)\b/i,
  blog: /\b(blogs?|articles?|seo)\b/i,
  reel: /\breels?\b/i,
};

const FULL_KIT = /\b(full kit|everything|kit)\b/i;

/** Guesses which outputs the typed text is asking for. Returns [] when nothing matches. */
export function inferOutputs(text: string): RequestedOutput[] {
  const hits = new Set<RequestedOutput>();
  if (FULL_KIT.test(text)) {
    for (const o of OUTPUT_ORDER) if (o !== 'reel') hits.add(o);
  }
  for (const o of OUTPUT_ORDER) if (PATTERNS[o].test(text)) hits.add(o);
  return OUTPUT_ORDER.filter((o) => hits.has(o));
}
