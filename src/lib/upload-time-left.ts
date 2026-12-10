/**
 * "About 4 min left" for the shrink and upload progress lines, from how fast
 * the current step has gone so far. Null until there is enough to judge.
 */
export function timeLeftLine(percent: number, elapsedMs: number): string | null {
  if (!(percent >= 3) || percent >= 100 || !(elapsedMs >= 10_000)) return null;
  const leftSeconds = (elapsedMs / 1000) * ((100 - percent) / percent);
  if (leftSeconds < 60) return 'Less than a minute left.';
  const minutes = Math.round(leftSeconds / 60);
  if (minutes < 60) return `About ${minutes} min left.`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `About ${hours} h ${rest} min left.` : `About ${hours} h left.`;
}
