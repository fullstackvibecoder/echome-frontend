import { describe, it, expect } from 'vitest';
import { timeLeftLine } from './upload-time-left';

describe('timeLeftLine', () => {
  it('waits for enough progress and time to judge', () => {
    expect(timeLeftLine(2, 60_000)).toBeNull();
    expect(timeLeftLine(50, 5_000)).toBeNull();
    expect(timeLeftLine(100, 60_000)).toBeNull();
  });

  it('projects from the pace so far', () => {
    expect(timeLeftLine(25, 60_000)).toBe('About 3 min left.');
    expect(timeLeftLine(90, 60_000)).toBe('Less than a minute left.');
    expect(timeLeftLine(10, 10 * 60_000)).toBe('About 1 h 30 min left.');
    expect(timeLeftLine(20, 15 * 60_000)).toBe('About 1 h left.');
  });
});
