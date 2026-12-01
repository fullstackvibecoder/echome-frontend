import data from './samples.data.json';
import type { CaptionSegment } from '@/lib/caption-parser';

export type SampleCaption = { text: string; start: number; end: number };

export type Sample = {
  slug: string;
  kitTitle: string;
  sourceMinutes: number;
  /** Real clip count of the kit this sample was taken from. */
  clipsInKit: number;
  clip: {
    title: string;
    score: number;
    seconds: number;
    thumb: string;
    video: string;
    captions: SampleCaption[];
  };
  /** A short excerpt of the kit's LinkedIn post, verbatim. */
  post: string;
};

/** Three real kits by the same agent, one featured clip each. Thumbs are in public/sample-kit/v2; videos are on R2. */
export const SAMPLES: Sample[] = (data as { samples: Sample[] }).samples;

export function sampleSegments(s: Sample): CaptionSegment[] {
  return s.clip.captions.map((c) => ({ ...c, words: [] }));
}

export function sampleSummary(s: Sample): string {
  return `${s.clipsInKit} clips, posts, a carousel and a blog`;
}
