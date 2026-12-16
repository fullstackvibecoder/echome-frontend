/**
 * How long a clip plays, in seconds.
 *
 * An editor-built clip joins several pieces of the source (sourceRanges), so
 * endTime - startTime is the distance from the first piece to the last, not
 * the clip's length. A 40s clip cut from 5:17, 6:16 and 11:36 would read 6:24.
 * Use the stored duration, else the sum of the pieces. A trimmed single-cut clip is one
 * continuous range, so its bounds are the length.
 */
export function clipPlayDuration(
  clip: {
    startTime: number;
    endTime: number;
    duration?: number | null;
    sourceRanges?: Array<{ start: number; end: number }> | null;
    /** The master's cuts: a clip with one cut left is still a clip joined from several. */
    originalSourceRanges?: Array<{ start: number; end: number }> | null;
  },
  trim?: { startTime: number; endTime: number } | null,
): number {
  const ranges = clip.sourceRanges;
  const masterCuts = (clip.originalSourceRanges ?? ranges)?.length ?? 0;
  if (ranges && masterCuts > 1) {
    // Trimmed or not, the bounds are a span over several cuts: the stored duration is the length.
    if (clip.duration && clip.duration > 0) return clip.duration;
    return ranges.reduce((sum, r) => sum + Math.max(0, r.end - r.start), 0);
  }
  if (trim) return trim.endTime - trim.startTime;
  return clip.endTime - clip.startTime;
}
