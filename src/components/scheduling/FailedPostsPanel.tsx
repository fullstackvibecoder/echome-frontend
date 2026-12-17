'use client';

/**
 * FailedPostsPanel
 *
 * Side-panel invoked from the "N failed" counter in calendar headers. Lists
 * every event with at least one failed platform, each with a per-event Dismiss
 * button plus a "Dismiss all" at the bottom. The dismiss action is implemented
 * as a soft-delete: it cancels the failed rows (status → 'cancelled'), which
 * the calendar SQL filter already hides. DB rows stay for audit; the user just
 * clears visual clutter.
 *
 * Kept small and dependency-free so both WeekGrid and MonthGrid can mount it
 * without extra state machinery.
 */
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { toast } from 'sonner';
import { extractError, extractErrorMessage } from '@/lib/error-utils';
import { isHolding, formatRetryTime, latestHold, useNowWhile, DISMISS_HELD_CODE } from './held-rows';
import { X, AlertTriangle, Loader2 } from 'lucide-react';
import { platformLabel } from '@/components/content-kit/fanout-failures';

interface FailedEvent {
  fanout_id: string;
  content_preview: string;
  platforms: Array<{
    post_id: string;
    platform: string;
    status: string;
    scheduled_at: string;
    error_message?: string;
    /** ISO time. Present only on a held failed row: it cannot be dismissed until then. */
    held_until?: string;
  }>;
}

interface Props {
  events: FailedEvent[];
  onClose: () => void;
  onDismissed: () => void;
}

/** What happened to a batch of dismissals, counted per platform row. */
interface DismissTally {
  dismissed: number;
  /** Refused because the post may still go out (server code DISMISS_HELD_POST). */
  held: number;
  /** Failed for any other reason. */
  failed: number;
  /** The server's own text for each held refusal. */
  heldMessages: string[];
  /** The server's own text for any other refusal (409), such as a post being updated. */
  refusalMessages: string[];
}

function tallyDismissals(results: PromiseSettledResult<unknown>[]): DismissTally {
  const tally: DismissTally = { dismissed: 0, held: 0, failed: 0, heldMessages: [], refusalMessages: [] };
  const add = (list: string[], text: string) => { if (text && !list.includes(text)) list.push(text); };
  for (const r of results) {
    if (r.status === 'fulfilled' && (r.value as { success?: boolean } | undefined)?.success !== false) {
      tally.dismissed += 1;
    } else if (r.status === 'rejected' && extractError(r.reason).code === DISMISS_HELD_CODE) {
      tally.held += 1;
      add(tally.heldMessages, extractErrorMessage(r.reason, ''));
    } else {
      tally.failed += 1;
      if (r.status === 'rejected' && extractError(r.reason).status === 409) add(tally.refusalMessages, extractErrorMessage(r.reason, ''));
    }
  }
  return tally;
}

const rows = (n: number) => `${n} post${n === 1 ? '' : 's'}`;

function reportDismissals(t: DismissTally, heldLocally: number, allDone: string): boolean {
  const held = t.held + heldLocally;
  if (t.failed === 0 && held === 0) {
    toast.success(allDone);
    return true;
  }
  const parts: string[] = [];
  if (t.dismissed > 0) parts.push(`Dismissed ${rows(t.dismissed)}.`);
  // The server's text says why a row was refused and when to try again: show it rather than our guess.
  if (held > 0) {
    const why = t.heldMessages.length > 0
      ? t.heldMessages.join(' ')
      : `${held === 1 ? 'it' : 'they'} may still post, so you can dismiss ${held === 1 ? 'it' : 'them'} after the retry time.`;
    parts.push(`${held} held: ${why}`);
  }
  if (t.failed > 0) parts.push(`We couldn't dismiss ${rows(t.failed)}. ${t.refusalMessages.join(' ') || 'Try again in a minute.'}`);
  const text = parts.join(' ');
  if (t.dismissed > 0) toast.warning(text);
  else toast.error(text);
  return false;
}

export function FailedPostsPanel({ events, onClose, onDismissed }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const hasHeld = events.some((e) => e.platforms.some((p) => p.status === 'failed' && p.held_until));
  const nowMs = useNowWhile(hasHeld);

  const dismissEvent = async (fanoutId: string) => {
    const target = events.find((e) => e.fanout_id === fanoutId);
    if (!target) return;
    const failedRows = target.platforms.filter((p) => p.status === 'failed');
    const heldRows = failedRows.filter((p) => isHolding(p, nowMs));
    const toCancel = failedRows.filter((p) => !isHolding(p, nowMs));
    if (toCancel.length === 0) return;
    setBusy(fanoutId);
    try {
      const results = await Promise.allSettled(toCancel.map((p) => api.socialPosting.cancelPost(p.post_id)));
      const tally = tallyDismissals(results);
      reportDismissals(tally, heldRows.length, 'Dismissed');
      if (tally.dismissed > 0 || tally.held > 0) onDismissed();
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, 'Dismiss failed'));
    } finally {
      setBusy(null);
    }
  };

  const dismissAll = async () => {
    if (events.length === 0) return;
    const ok = window.confirm(
      `Dismiss ${events.length} failed event${events.length === 1 ? '' : 's'} from your calendar? Records are kept in the database for audit.`,
    );
    if (!ok) return;
    setBusy('__all__');
    try {
      const allFailedRows = events.flatMap((e) => e.platforms.filter((p) => p.status === 'failed'));
      const heldRows = allFailedRows.filter((p) => isHolding(p, nowMs));
      const toCancel = allFailedRows.filter((p) => !isHolding(p, nowMs));
      const results = await Promise.allSettled(toCancel.map((p) => api.socialPosting.cancelPost(p.post_id)));
      const tally = tallyDismissals(results);
      const allDone = reportDismissals(tally, heldRows.length, `Dismissed ${events.length} event${events.length === 1 ? '' : 's'}`);
      if (tally.dismissed > 0 || tally.held > 0) onDismissed();
      if (allDone) onClose();
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, 'Dismiss-all failed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-lg max-h-[80vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b border-border">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-500" />
            <h2 className="text-sm font-medium text-foreground">
              {events.length} failed event{events.length === 1 ? '' : 's'}
            </h2>
          </div>
          <button onClick={onClose} className="p-1 rounded-md hover:bg-background" aria-label="Close">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {events.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              Nothing to clean up here.
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {events.map((e) => {
                const earliest = e.platforms.reduce(
                  (min, p) => (p.scheduled_at < min ? p.scheduled_at : min),
                  e.platforms[0]?.scheduled_at ?? '',
                );
                const failedPlatforms = e.platforms.filter((p) => p.status === 'failed');
                const holdingRows = failedPlatforms.filter((p) => isHolding(p, nowMs));
                const allHolding = failedPlatforms.length > 0 && holdingRows.length === failedPlatforms.length;
                const hold = latestHold(failedPlatforms, nowMs);
                // A held row's own text comes first: it says why the post may still go out.
                const firstError = (holdingRows.find((p) => p.error_message) ?? failedPlatforms.find((p) => p.error_message))?.error_message;
                const isBusy = busy === e.fanout_id || busy === '__all__';
                return (
                  <li key={e.fanout_id} className="px-5 py-3 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-muted-foreground text-[11px] mb-0.5">
                          {formatShort(earliest)} · {failedPlatforms.map((p) => platformLabel(p.platform)).join(', ')}
                        </div>
                        <div className="text-foreground line-clamp-2">
                          {e.content_preview || <span className="italic text-muted-foreground">No caption</span>}
                        </div>
                        {firstError && (
                          <div className="mt-1 text-[10px] text-red-500/80 line-clamp-2">{firstError}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => dismissEvent(e.fanout_id)}
                        disabled={isBusy || allHolding}
                        title={allHolding && hold ? `You can dismiss this after ${formatRetryTime(hold)}` : undefined}
                        className="text-[11px] text-muted-foreground hover:text-red-500 disabled:opacity-30 px-2 py-1 rounded-md hover:bg-background flex-shrink-0"
                      >
                        {busy === e.fanout_id ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Dismiss'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {events.length > 0 && (
          <div className="p-4 border-t border-border flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">Records stay in DB — this only hides from the calendar.</span>
            <button
              type="button"
              onClick={dismissAll}
              disabled={busy === '__all__'}
              className="inline-flex items-center gap-1.5 text-[11px] px-3 py-1.5 rounded-md bg-red-500/10 text-red-500 hover:bg-red-500/20 disabled:opacity-50"
            >
              {busy === '__all__' ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
              Dismiss all
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function formatShort(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}
