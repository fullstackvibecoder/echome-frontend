import { describe, expect, it } from 'vitest';
import { findVideoLink } from './video-link';

describe('findVideoLink', () => {
  it('finds common video links inside text', () => {
    expect(findVideoLink('check https://www.youtube.com/watch?v=abc please')).toBe('https://www.youtube.com/watch?v=abc');
    expect(findVideoLink('https://youtu.be/abc123')).toBe('https://youtu.be/abc123');
    expect(findVideoLink('https://www.instagram.com/reel/Cxyz/')).toBe('https://www.instagram.com/reel/Cxyz/');
    expect(findVideoLink('https://www.tiktok.com/@a/video/1')).not.toBeNull();
  });
  it('finds public Google Drive file links', () => {
    expect(findVideoLink('my take https://drive.google.com/file/d/1AbCdEfGhIjKl/view?usp=sharing ok')).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKl/view?usp=sharing');
    expect(findVideoLink('https://drive.google.com/open?id=1AbCdEfGhIjKl')).not.toBeNull();
    expect(findVideoLink('https://drive.google.com/uc?id=1AbCdEfGhIjKl&export=download')).not.toBeNull();
    expect(findVideoLink('https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKl')).not.toBeNull();
    expect(findVideoLink('https://drive.google.com/drive/folders/1AbCdEfGhIjKl')).toBeNull();
  });
  it('ignores ordinary links and text', () => {
    expect(findVideoLink('https://example.com/post')).toBeNull();
    expect(findVideoLink('make it shorter')).toBeNull();
  });
});
