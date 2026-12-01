import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BREAKDOWN, kitChips } from '../breakdown-sample';

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

describe('BREAKDOWN data', () => {
  it('has a source with frames and three moments with captions', () => {
    expect(BREAKDOWN.source.minutes).toBeGreaterThan(0);
    expect(BREAKDOWN.source.frames.length).toBeGreaterThanOrEqual(8);
    expect(BREAKDOWN.moments).toHaveLength(3);
    for (const m of BREAKDOWN.moments) {
      expect(m.caption.length).toBeGreaterThanOrEqual(2);
      expect(m.caption.length).toBeLessThanOrEqual(3);
      expect(m.end).toBeGreaterThan(m.start);
      expect(m.end).toBeLessThanOrEqual(BREAKDOWN.source.minutes * 60);
    }
  });

  it('moments sit in order without overlapping on the strip', () => {
    const ms = BREAKDOWN.moments;
    for (let i = 1; i < ms.length; i++) expect(ms[i].start).toBeGreaterThanOrEqual(ms[i - 1].end);
  });

  it('every frame exists under public/', () => {
    for (const f of [...BREAKDOWN.source.frames, ...BREAKDOWN.moments.map((m) => m.frame)]) {
      expect(existsSync(join(process.cwd(), 'public', f)), f).toBe(true);
    }
  });

  it('has no em dash, hash or hashtag in any string', () => {
    for (const s of strings(BREAKDOWN)) {
      expect(s).not.toContain('—');
      expect(s).not.toContain('#');
    }
  });

  it('chips come from the kit counts', () => {
    expect(kitChips({ clips: 5, posts: 3, carousel: true, blog: true })).toEqual(['5 clips', '3 posts', 'Carousel', 'Blog']);
    expect(kitChips({ clips: 1, posts: 0, carousel: false, blog: true })).toEqual(['1 clip', 'Blog']);
  });
});
