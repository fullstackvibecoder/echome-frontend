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

export function momentSegments(m: BreakdownMoment): CaptionSegment[] {
  return m.caption.map((c) => ({ ...c, words: [] }));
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
