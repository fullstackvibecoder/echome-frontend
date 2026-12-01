import data from './breakdown-sample.data.json';
import type { CaptionSegment } from '@/lib/caption-parser';

export type BreakdownCue = { text: string; start: number; end: number };

export type BreakdownMoment = {
  /** Seconds in the source video, used to place the segment on the filmstrip. */
  start: number;
  end: number;
  score: number;
  /** Still frame for the clip card. */
  frame: string;
  title: string;
  caption: BreakdownCue[];
};

export type BreakdownSample = {
  source: { title: string; minutes: number; frames: string[] };
  moments: BreakdownMoment[];
  kit: { clips: number; posts: number; carousel: boolean; blog: boolean };
};

/**
 * One raw video breaking down into captioned clips and a kit. Swapping the source is a data and assets
 * change only: run scripts/make-breakdown-sample.sh, which rewrites breakdown-sample.data.json and public/sample-kit/breakdown.
 */
export const BREAKDOWN: BreakdownSample = data as BreakdownSample;

/** Most words on screen at once, so a caption stays within about two lines at card width. */
export const CAPTION_CHUNK_WORDS = 4;

/** Drops the ellipsis and cut-off word an auto-trimmed SRT cue can carry; real captions never show one. */
export function cleanCue(text: string): string {
  const raw = text.split(/\s+/).filter(Boolean);
  const cut = (w: string) => /(\.{2,}|\u2026)$/.test(w);
  if (raw.length > 1 && cut(raw[raw.length - 1]) && cut(raw[raw.length - 2])) raw.pop();
  return raw.map((w) => w.replace(/(\.{2,}|\u2026)+/g, '')).filter(Boolean).join(' ');
}

/** Cues split into short word chunks, each timed by its share of the cue, so captions step through like the product's. */
export function momentSegments(m: BreakdownMoment): CaptionSegment[] {
  return m.caption.flatMap((c) => {
    const words = cleanCue(c.text).split(' ').filter(Boolean);
    const n = Math.max(1, Math.ceil(words.length / CAPTION_CHUNK_WORDS));
    const per = Math.ceil(words.length / n);
    const span = (c.end - c.start) / n;
    return Array.from({ length: n }, (_, i) => ({
      text: words.slice(i * per, (i + 1) * per).join(' '),
      start: c.start + i * span,
      end: c.start + (i + 1) * span,
      words: [],
    })).filter((s) => s.text);
  });
}

/** "5 clips", "3 posts", "Carousel", "Blog": only what the data says the kit holds. */
export function kitChips(kit: BreakdownSample['kit']): string[] {
  const chips: string[] = [];
  if (kit.clips > 0) chips.push(`${kit.clips} ${kit.clips === 1 ? 'clip' : 'clips'}`);
  if (kit.posts > 0) chips.push(`${kit.posts} ${kit.posts === 1 ? 'post' : 'posts'}`);
  if (kit.carousel) chips.push('Carousel');
  if (kit.blog) chips.push('Blog');
  return chips;
}
