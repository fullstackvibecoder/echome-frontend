import { describe, expect, it } from 'vitest';
import { clipPlayDuration } from './clip-duration';

// Real prod clip (12-10): 39.5s joined from three pieces spanning 317.7 -> 701.79.
const joined = {
  startTime: 317.7,
  endTime: 701.79,
  duration: 39.53,
  sourceRanges: [
    { start: 317.69998, end: 339.07 },
    { start: 376.88, end: 389.91503 },
    { start: 696.72503, end: 701.785 },
  ],
};

describe('clipPlayDuration', () => {
  it('uses the stored duration for a clip joined from several pieces, not the span', () => {
    expect(clipPlayDuration(joined)).toBe(39.53);
  });

  it('sums the pieces when no duration is stored', () => {
    expect(clipPlayDuration({ ...joined, duration: null })).toBeCloseTo(39.46, 1);
  });

  it('uses start and end for a single continuous clip', () => {
    expect(clipPlayDuration({ startTime: 10, endTime: 55, duration: 45, sourceRanges: null })).toBe(45);
    expect(clipPlayDuration({ startTime: 10, endTime: 55, sourceRanges: [{ start: 10, end: 55 }] })).toBe(45);
  });

  it('uses the trim bounds once the user trims a single continuous clip', () => {
    expect(clipPlayDuration({ startTime: 10, endTime: 55, duration: 45, sourceRanges: null }, { startTime: 20, endTime: 35 })).toBe(15);
  });

  it('a trimmed multi-cut clip reads its stored duration', () => {
    expect(clipPlayDuration(joined, { startTime: 320, endTime: 335 })).toBe(39.53);
    expect(clipPlayDuration({ ...joined, duration: 12.5 })).toBe(12.5);
  });

  it('a 3-cut master trimmed to one cut keeps the stored length, also while the bounds span all of it', () => {
    const master = [
      { start: 10, end: 20 },
      { start: 30, end: 40 },
      { start: 50, end: 60 },
    ];
    const oneLeft = { startTime: 30, endTime: 40, duration: 10, sourceRanges: [master[1]], originalSourceRanges: master };
    expect(clipPlayDuration(oneLeft)).toBe(10);
    // A cut comes back: the bounds are the master's span (50 s) until the fresh clip lands.
    expect(clipPlayDuration({ ...oneLeft, startTime: 10, endTime: 60 })).toBe(10);
    // No stored length: the sum of the kept cuts, never the span.
    expect(clipPlayDuration({ ...oneLeft, duration: null, startTime: 10, endTime: 60 })).toBe(10);
  });

  it('a one-cut master that was trimmed still uses its bounds', () => {
    const clip = { startTime: 12, endTime: 20, duration: 8, sourceRanges: [{ start: 12, end: 20 }], originalSourceRanges: [{ start: 10, end: 20 }] };
    expect(clipPlayDuration(clip)).toBe(8);
  });
});
