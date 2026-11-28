import { describe, it, expect } from 'vitest';
import { hidesInstagramPost, visibleOutputs } from './visible-outputs';

describe('visibleOutputs', () => {
  it('shows everything for null', () => {
    expect(visibleOutputs(null)).toEqual({ posts: true, carousel: true, blog: true, clips: true, reel: true });
  });
  it('shows only what was requested', () => {
    expect(visibleOutputs(['blog'])).toEqual({ posts: false, carousel: false, blog: true, clips: false, reel: false });
  });
  it('hides the instagram post only for carousel without posts', () => {
    expect(hidesInstagramPost(['carousel'])).toBe(true);
    expect(hidesInstagramPost(['carousel', 'posts'])).toBe(false);
    expect(hidesInstagramPost(null)).toBe(false);
    expect(hidesInstagramPost(['blog'])).toBe(false);
  });
});
