import type { RequestedOutput } from '@/lib/just-echo-client';

export const OUTPUT_ORDER: RequestedOutput[] = ['clips', 'posts', 'carousel', 'blog', 'reel'];

// Explicit phrases only, so casual words ("tell me everything", "post this later")
// never pick outputs. Word-boundary, case-insensitive. `cut` is deliberately not a clips word:
// "cutting costs" / "cut the intro" are ordinary phrases, not output requests.
const PATTERNS: Record<RequestedOutput, RegExp> = {
  clips: /\bclips?\b/i,
  posts: /\bposts\b/i,
  carousel: /\bcarousels?\b/i,
  blog: /\bblogs?\b/i,
  reel: /\breels?\b/i,
};

const FULL_KIT = /\b(full|whole) kit\b/i;

/** Guesses which outputs the typed text is asking for. Returns [] when nothing matches. */
export function inferOutputs(text: string): RequestedOutput[] {
  const hits = new Set<RequestedOutput>();
  if (FULL_KIT.test(text)) {
    for (const o of OUTPUT_ORDER) if (o !== 'reel') hits.add(o);
  }
  for (const o of OUTPUT_ORDER) if (PATTERNS[o].test(text)) hits.add(o);
  return OUTPUT_ORDER.filter((o) => hits.has(o));
}
