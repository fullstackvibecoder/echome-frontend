/**
 * Builds the toast text for a schedule-fanout response that has `failures`.
 *
 * The backend refuses some rows up front (e.g. a carousel to TikTok) and says
 * why in `error`. No row exists for those, so "See the calendar to retry" is
 * wrong and hides the real reason. Those messages are shown as written.
 * Transient or save-time failures keep the old retry wording.
 */
export interface FanoutFailure {
  platform: string;
  error: string;
  /** Set by the backend when the platform was refused before any row was made. */
  refused?: boolean;
}

const PLATFORM_LABELS: Record<string, string> = {
  x: 'X',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  facebook: 'Facebook',
  pinterest: 'Pinterest',
  bluesky: 'Bluesky',
  threads: 'Threads',
  google_business: 'Google Business',
};

export function platformLabel(platform: string): string {
  return (
    PLATFORM_LABELS[platform] ??
    platform.charAt(0).toUpperCase() + platform.slice(1).replace(/_/g, ' ')
  );
}

// Server messages for failures that happen after the row was accepted
// (save errors, upstream errors). These keep the generic retry wording.
const NON_REFUSAL_PREFIXES = ['Failed to', 'The post was sent'];

export function isRefusal(f: FanoutFailure): boolean {
  const msg = (f.error ?? '').trim();
  if (!msg) return false;
  if (f.refused === true) return true;
  // Fallback for backends that predate the `refused` flag.
  return !NON_REFUSAL_PREFIXES.some((p) => msg.startsWith(p));
}

function sentence(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * @param lead   "Posted to" or "Scheduled", followed by "X of N platforms."
 */
export function buildFanoutFailureMessage(
  lead: 'Posted to' | 'Scheduled',
  total: number,
  failures: FanoutFailure[],
): string {
  const refused = failures.filter(isRefusal);
  const other = failures.filter((f) => !isRefusal(f));
  const okCount = total - failures.length;
  const parts: string[] = [];
  if (okCount > 0 || other.length > 0) {
    parts.push(`${lead} ${okCount} of ${total} platforms.`);
  }
  for (const f of refused) parts.push(sentence(`${platformLabel(f.platform)}: ${f.error}`));
  if (other.length > 0) {
    parts.push(`Failed: ${other.map((f) => f.platform).join(', ')}. See the calendar to retry.`);
  }
  return parts.join(' ');
}
