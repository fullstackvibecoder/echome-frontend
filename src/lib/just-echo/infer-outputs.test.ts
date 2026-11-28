import { describe, it, expect } from 'vitest';
import { inferOutputs } from './infer-outputs';

describe('inferOutputs', () => {
  it('infer_clips_from_make_clips', () => {
    expect(inferOutputs('Make clips from this video')).toEqual(['clips']);
    expect(inferOutputs('MAKE A CLIP')).toEqual(['clips']);
  });
  it('infer_blog_from_article', () => {
    expect(inferOutputs('write an article about pricing')).toEqual(['blog']);
    expect(inferOutputs('something for SEO')).toEqual(['blog']);
  });
  it('infer_full_kit_all_but_reel', () => {
    expect(inferOutputs('give me the full kit')).toEqual(['clips', 'posts', 'carousel', 'blog']);
    expect(inferOutputs('everything please')).toEqual(['clips', 'posts', 'carousel', 'blog']);
  });
  it('infer_none_returns_empty', () => {
    expect(inferOutputs('')).toEqual([]);
    expect(inferOutputs('hello there')).toEqual([]);
  });
  it('matches whole words only', () => {
    expect(inferOutputs('cutting costs, postal code, blogger, reeling')).toEqual([]);
    expect(inferOutputs('cut the intro')).toEqual([]);
  });
  it('combines several outputs and reel', () => {
    expect(inferOutputs('a reel and a carousel plus a linkedin post')).toEqual(['posts', 'carousel', 'reel']);
  });
});
