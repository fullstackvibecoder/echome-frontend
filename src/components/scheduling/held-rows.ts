/**
 * Held failed rows, shared by the calendar preview card, the list view and the
 * failed-posts panel. The server sends `held_until` on a failed row whose post
 * may still go out: Retry and dismiss are refused until then.
 */
import { useEffect, useState } from 'react';

export const HELD_TICK_MS = 30_000;

export interface HoldableRow {
  status: string;
  held_until?: string;
}

/** True while a failed row is held: now is before `held_until`. */
export function isHolding(p: HoldableRow, nowMs: number): boolean {
  if (p.status !== 'failed' || !p.held_until) return false;
  const until = Date.parse(p.held_until);
  return Number.isFinite(until) && nowMs < until;
}

/** "3:30 PM EST" today, or "Fri, Dec 18, 3:30 PM EST": browser zone, with its name. */
export function formatRetryTime(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
    : d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/** The latest `held_until` among rows that are still holding, or null. */
export function latestHold(rows: HoldableRow[], nowMs: number): string | null {
  let best: string | null = null;
  for (const r of rows) {
    if (isHolding(r, nowMs) && (best === null || Date.parse(r.held_until as string) > Date.parse(best))) best = r.held_until as string;
  }
  return best;
}

/**
 * A clock that ticks every 30 s while `active`, so a held row flips to a working
 * Retry on its own. Resets to the real time whenever it turns on.
 */
export function useNowWhile(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    // Catch up at once if the clock sat idle, then tick.
    const catchUp = setTimeout(() => setNowMs(Date.now()), 0);
    const t = setInterval(() => setNowMs(Date.now()), HELD_TICK_MS);
    return () => { clearTimeout(catchUp); clearInterval(t); };
  }, [active]);
  return nowMs;
}

/** Code the server sends when it refuses to dismiss a held row (HTTP 409). */
export const DISMISS_HELD_CODE = 'DISMISS_HELD_POST';

/** Code the server sends for a post that is being updated with the latest edits: nothing was changed, try again. */
export const SYNC_IN_PROGRESS_CODE = 'SYNC_IN_PROGRESS';
export const SYNC_IN_PROGRESS_COPY = 'This post is being updated with your latest edits. Try again in a few minutes.';
