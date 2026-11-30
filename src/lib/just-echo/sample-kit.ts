import data from './sample-kit.data.json';

export type SampleClip = {
  title: string;
  seconds: number;
  score: number;
  reason: string;
  thumb: string;
  video: string;
};

export type SampleKit = {
  title: string;
  sourceMinutes: number;
  clips: SampleClip[];
  slides: string[];
  posts: { linkedin: string; instagram: string; email: string };
  blog: { lead: string; questions: string[] };
};

/** A real finished kit, snapshotted once. Thumbs and slides live in public/sample-kit; videos are on R2. */
export const SAMPLE_KIT: SampleKit = {
  ...(data as SampleKit),
  clips: [...(data as SampleKit).clips].sort((a, b) => b.score - a.score),
};
