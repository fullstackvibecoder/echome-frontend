import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLE_KIT } from '../sample-kit';

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

describe('SAMPLE_KIT', () => {
  it('has 5 clips sorted by score descending', () => {
    expect(SAMPLE_KIT.clips).toHaveLength(5);
    const scores = SAMPLE_KIT.clips.map((c) => c.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('has 10 slides', () => {
    expect(SAMPLE_KIT.slides).toHaveLength(10);
  });

  it('every thumb and slide exists under public/', () => {
    const paths = [...SAMPLE_KIT.clips.map((c) => c.thumb), ...SAMPLE_KIT.slides];
    for (const p of paths) {
      expect(p.startsWith('/sample-kit/')).toBe(true);
      expect(existsSync(join(process.cwd(), 'public', p)), p).toBe(true);
    }
  });

  it('every clip video is an https URL', () => {
    for (const c of SAMPLE_KIT.clips) expect(c.video).toMatch(/^https:\/\//);
  });

  it('has no em dash or hash in any string', () => {
    for (const s of strings(SAMPLE_KIT)) {
      expect(s).not.toContain('—');
      expect(s).not.toContain('#');
    }
  });
});
