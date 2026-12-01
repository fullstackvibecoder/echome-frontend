import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLES } from '../samples';

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

describe('SAMPLES', () => {
  it('has three kits with embedded caption segments', () => {
    expect(SAMPLES).toHaveLength(3);
    for (const s of SAMPLES) {
      expect(s.clip.captions.length).toBeGreaterThan(5);
      expect(s.clip.captions[0].start).toBeLessThan(1);
      expect(s.clipsInKit).toBeGreaterThan(0);
    }
  });

  it('every thumb exists under public/ and every video is https', () => {
    for (const s of SAMPLES) {
      expect(existsSync(join(process.cwd(), 'public', s.clip.thumb)), s.clip.thumb).toBe(true);
      expect(s.clip.video).toMatch(/^https:\/\//);
    }
  });

  it('has no em dash, hash or hashtag in any string', () => {
    for (const s of strings(SAMPLES)) {
      expect(s).not.toContain('—');
      expect(s).not.toContain('#');
    }
  });

  it('excerpts are short', () => {
    for (const s of SAMPLES) expect(s.post.length).toBeLessThan(320);
  });
});
