import type { CaptionSegment } from '@/lib/caption-parser';

/**
 * "Show original" plays the uncleaned video, whose timeline is the GET captions
 * `segments`. The typo list stays on `editSegments` (the list saved fixes index
 * into), so each edit line is matched to the original segment it came from.
 * Same length: same index. Otherwise the original segment with the most words
 * in common, ties to the one nearest the same relative place in the list.
 */
export function originalIndexFor(
  i: number,
  edit: ReadonlyArray<{ text: string }>,
  original: ReadonlyArray<{ text: string }>,
): number {
  if (original.length === 0 || i < 0) return -1;
  if (edit.length === original.length) return i;
  const words = (t: string) => new Set(t.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}']/gu, '')).filter(Boolean));
  const mine = words(edit[i]?.text ?? '');
  const proportional = edit.length > 1 ? Math.round((i / (edit.length - 1)) * (original.length - 1)) : 0;
  let best = proportional;
  let bestScore = -1;
  let bestDist = Infinity;
  original.forEach((o, j) => {
    const theirs = words(o.text);
    let shared = 0;
    for (const w of mine) if (theirs.has(w)) shared++;
    const union = mine.size + theirs.size - shared;
    const score = union > 0 ? shared / union : 0;
    const dist = Math.abs(j - proportional);
    if (score > bestScore || (score === bestScore && dist < bestDist)) {
      best = j;
      bestScore = score;
      bestDist = dist;
    }
  });
  return best;
}

/** CaptionSegment[] from the GET `segments` (original timeline). Words are spread evenly when the server sent none. */
export function segmentsFromOriginal(
  list: Array<{ text: string; start: number; end: number; words?: Array<{ word: string; start: number; end: number }> }>,
): CaptionSegment[] {
  return list.map((s) => {
    if (s.words && s.words.length > 0) {
      return { text: s.text, start: s.start, end: s.end, words: s.words.map((w) => ({ word: w.word, start: w.start, end: w.end })) };
    }
    const texts = s.text.trim().split(/\s+/).filter(Boolean);
    const step = texts.length > 0 ? (s.end - s.start) / texts.length : 0;
    return {
      text: s.text,
      start: s.start,
      end: s.end,
      words: texts.map((word, i) => ({ word, start: s.start + i * step, end: s.start + (i + 1) * step })),
    };
  });
}
