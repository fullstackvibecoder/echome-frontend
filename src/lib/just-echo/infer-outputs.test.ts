import { describe, it, expect } from 'vitest';
import { inferOutputs } from './infer-outputs';

describe('inferOutputs', () => {
  it('infer_clips_from_make_clips', () => {
    expect(inferOutputs('Make clips from this video')).toEqual(['clips']);
    expect(inferOutputs('MAKE A CLIP')).toEqual(['clips']);
  });
  it('infer_blog_from_blog', () => {
    expect(inferOutputs('write a blog about pricing')).toEqual(['blog']);
    expect(inferOutputs('write an article about pricing')).toEqual([]);
  });
  it('infer_full_kit_all_but_reel', () => {
    expect(inferOutputs('give me the full kit')).toEqual(['clips', 'posts', 'carousel', 'blog']);
    expect(inferOutputs('make the whole kit')).toEqual(['clips', 'posts', 'carousel', 'blog']);
  });
  it('casual_sentences_do_not_select_chips', () => {
    expect(inferOutputs('tell me everything')).toEqual([]);
    expect(inferOutputs('I want to post this later')).toEqual([]);
    expect(inferOutputs('my slides are due')).toEqual([]);
    expect(inferOutputs('add a caption to my kit of tools')).toEqual([]);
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
    expect(inferOutputs('a reel and a carousel plus posts')).toEqual(['posts', 'carousel', 'reel']);
  });
});
