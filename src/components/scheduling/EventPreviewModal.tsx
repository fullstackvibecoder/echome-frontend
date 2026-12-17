'use client';

/**
 * EventPreviewModal
 *
 * Click-to-preview for a fanout event. Shows the full content, media thumbnails,
 * per-platform status with per-platform retry/cancel actions, and a "From kit"
 * jump link back to the source kit.
 *
 * Data comes from the /social-posting/calendar response — no additional fetch
 * on click (the backend already returns content_full + media_urls per event).
 */
import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api-client';
import type { PlatformSync } from '@/lib/api-client';
import { toast } from 'sonner';
import { extractError, extractErrorMessage } from '@/lib/error-utils';
import { noteToCopy, notUpdatedCopy, keptNoteCopy, TOO_LATE_COPY } from './scheduled-sync-copy';
import { isHolding, formatRetryTime, latestHold, useNowWhile, DISMISS_HELD_CODE } from './held-rows';
import { platformLabel } from '@/components/content-kit/fanout-failures';
import {
  X, CheckCircle, AlertTriangle, Clock, RefreshCw, ExternalLink, Sparkles,
  Loader2,
  Instagram, Linkedin, Facebook, AtSign,
  Twitter, Music2, Youtube, Pin, CloudSun, MapPin,
  type LucideIcon,
} from 'lucide-react';

const PLATFORM_ICON: Record<string, LucideIcon> = {
  instagram: Instagram, linkedin: Linkedin, facebook: Facebook, threads: AtSign,
  x: Twitter, tiktok: Music2, youtube: Youtube, pinterest: Pin, bluesky: CloudSun, google_business: MapPin,
};

export interface FanoutEventForPreview {
  fanout_id: string;
  content_kit_id?: string;
  kit_title?: string;
  source_output_id?: string;
  content_preview: string;
  content_full?: string;
  media_urls?: string[];
  output_kind: 'written_post' | 'carousel' | 'clip' | 'reel' | 'other';
  platforms: Array<{
    post_id: string;
    platform: string;
    status: string;
    scheduled_at: string;
    posted_at?: string;
    platform_post_url?: string;
    error_message?: string;
    /** Edit-following state for this row (absent when the server does not track it). */
    sync?: PlatformSync;
    /** ISO time. Present only on a held failed row: Retry is refused until then. */
    held_until?: string;
  }>;
  aggregate_status: string;
  ai_suggested: boolean;
  is_reminder: boolean;
}

interface Props {
  event: FanoutEventForPreview | null;
  onClose: () => void;
  onChanged: () => void; // fires after retry/cancel so parent can refetch
}

export function EventPreviewModal({ event, onClose, onChanged }: Props) {
  const [busyPostId, setBusyPostId] = useState<string | null>(null);

  // Held rows flip from "retry after" to a working Retry (and dismiss) on their own.
  const hasHeld = !!event?.platforms.some((p) => p.status === 'failed' && p.held_until);
  const nowMs = useNowWhile(hasHeld);

  if (!event) return null;

  const eventHold = latestHold(event.platforms, nowMs);
  const content = event.content_full || event.content_preview;
  const earliest = event.platforms.reduce(
    (min, p) => (p.scheduled_at < min ? p.scheduled_at : min),
    event.platforms[0]?.scheduled_at ?? '',
  );

  const handleRetry = async (postId: string) => {
    setBusyPostId(postId);
    try {
      await api.socialPosting.retryPost(postId);
      toast.success('Retrying post');
      onChanged();
    } catch (e: unknown) {
      // A held row's refusal is a 409 whose error is the held text: show it as written.
      toast.error(extractErrorMessage(e, 'Retry failed'));
      if (extractError(e).status === 409) onChanged();
    } finally {
      setBusyPostId(null);
    }
  };

  const handleCancel = async (postId: string) => {
    setBusyPostId(postId);
    try {
      await api.socialPosting.cancelPost(postId);
      toast.success('Dismissed');
      onChanged();
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, 'Dismiss failed'));
      // A held row's refusal changes nothing here, but the calendar may be out of step with the hold
      // (clock skew), so refresh it, as Retry does.
      if (extractError(e).code === DISMISS_HELD_CODE) onChanged();
    } finally {
      setBusyPostId(null);
    }
  };

  /**
   * Dismiss the entire event — walks every non-cancelled platform row and flips
   * each to cancelled. The calendar SQL filter hides events with only cancelled
   * rows, so the card disappears after this. Kept as best-effort: if one row
   * fails to dismiss (e.g. Outstand cancel call errors), the rest still proceed.
   */
  const handleDismissEvent = async () => {
    if (!event) return;
    const toDismiss = event.platforms.filter((p) => p.status !== 'cancelled');
    if (toDismiss.length === 0) return;
    // A held row may still post: it cannot be dismissed until its hold ends.
    if (toDismiss.some((p) => isHolding(p, nowMs))) return;
    const ok = window.confirm(
      `Dismiss this ${toDismiss.length}-platform event from your calendar? The database record is kept.`,
    );
    if (!ok) return;
    setBusyPostId('__all__');
    try {
      const results = await Promise.allSettled(toDismiss.map((p) => api.socialPosting.cancelPost(p.post_id)));
      const failed = toDismiss.filter((_, i) => {
        const r = results[i];
        return r.status === 'rejected' || r.value?.success === false;
      });
      if (failed.length === 0) {
        toast.success('Event dismissed');
        onChanged();
        onClose();
      } else {
        const names = failed.map((p) => platformLabel(p.platform)).join(', ');
        // A refusal (a held row, or a post being updated) carries the server's own text: say that, not "try again in a minute".
        const heldText = failed
          .map((p) => results[toDismiss.indexOf(p)])
          .map((r) => (r.status === 'rejected' && extractError(r.reason).status === 409 ? extractErrorMessage(r.reason, '') : ''))
          .find((t) => !!t);
        const advice = heldText || `Try ${failed.length === 1 ? 'that one' : 'those'} again in a minute.`;
        toast.error(
          failed.length === toDismiss.length
            ? `We couldn't dismiss this event (${names}). ${heldText || 'Try again in a minute.'}`
            : `Dismissed some platforms, but not ${names}. ${advice}`,
        );
        // Refresh the calendar for whatever did go through. The parents' onChanged also
        // closes this card (WeekGrid and MonthGrid reset the selected event), and the toast
        // above carries the message.
        if (failed.length < toDismiss.length) onChanged();
      }
    } catch (e: unknown) {
      toast.error(extractErrorMessage(e, 'Dismiss failed'));
    } finally {
      setBusyPostId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between p-5 border-b border-border gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground mb-1">
              <span>{formatDateTime(earliest)}</span>
              {event.ai_suggested && (
                <span className="inline-flex items-center gap-1 text-foreground/80">
                  <Sparkles className="w-3 h-3" /> AI-suggested
                </span>
              )}
              {event.is_reminder && (
                <span className="uppercase tracking-wide text-[10px] bg-muted px-1.5 py-0.5 rounded">Reminder</span>
              )}
            </div>
            {event.kit_title && event.content_kit_id ? (
              <Link
                href={`/app/library/${event.content_kit_id}`}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
              >
                From kit: <span className="text-foreground">{event.kit_title}</span>
                <ExternalLink className="w-3 h-3" />
              </Link>
            ) : null}
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={handleDismissEvent}
              disabled={busyPostId === '__all__' || eventHold !== null}
              className="text-[11px] text-muted-foreground hover:text-red-500 px-2 py-1 rounded-md hover:bg-background disabled:opacity-30"
              title={eventHold ? `You can dismiss this event after ${formatRetryTime(eventHold)}` : 'Remove this event from the calendar (database record is kept)'}
            >
              Dismiss event
            </button>
            <button onClick={onClose} className="p-1 rounded-md hover:bg-background" aria-label="Close">
              <X className="w-4 h-4 text-muted-foreground" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Media thumbnails */}
          {event.media_urls && event.media_urls.length > 0 && (
            <div>
              <label className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2 block">
                {event.output_kind === 'carousel' ? `Carousel · ${event.media_urls.length} slides` : event.output_kind === 'reel' ? 'Reel' : event.output_kind === 'clip' ? 'Clip' : 'Media'}
              </label>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {event.media_urls.map((url, idx) => (
                  <MediaThumb key={`${idx}-${url}`} url={url} />
                ))}
              </div>
            </div>
          )}

          {/* Content */}
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2 block">Caption</label>
            <div className="bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">
              {content || <span className="text-muted-foreground/60 italic">No caption</span>}
            </div>
          </div>

          {/* Per-platform status */}
          <div>
            <label className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2 block">Platforms</label>
            <div className="space-y-1.5">
              {event.platforms.map((p) => {
                const Icon = PLATFORM_ICON[p.platform];
                const isBusy = busyPostId === p.post_id;
                return (
                  <div key={p.post_id} className="flex items-center gap-2 border border-border rounded-lg px-3 py-2 text-xs">
                    {Icon && <Icon className="w-4 h-4 text-muted-foreground" />}
                    <span className="capitalize text-foreground font-medium">{p.platform.replace('_', ' ')}</span>
                    <StatusBadge status={p.status} />
                    <SyncBadge sync={p.sync} status={p.status} />
                    <span className="text-muted-foreground ml-auto">{formatDateTime(p.scheduled_at)}</span>

                    {p.status === 'posted' && p.platform_post_url && (
                      <a
                        href={p.platform_post_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                        title="View live post"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}

                    {p.status === 'failed' && (() => {
                      const holding = isHolding(p, nowMs);
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRetry(p.post_id)}
                            disabled={isBusy || holding}
                            className={`text-[11px] text-red-500 underline disabled:opacity-50 ${holding ? 'no-underline' : ''}`}
                            title={holding ? `You can retry after ${formatRetryTime(p.held_until as string)}` : (p.error_message || 'Retry this post')}
                          >
                            retry
                          </button>
                          {holding && (
                            <span className="text-[10px] text-muted-foreground" data-testid="retry-after">
                              You can retry after {formatRetryTime(p.held_until as string)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCancel(p.post_id)}
                            disabled={isBusy || holding}
                            className="text-[11px] text-muted-foreground hover:text-red-500 disabled:opacity-30"
                            title={holding ? `You can dismiss this after ${formatRetryTime(p.held_until as string)}` : 'Dismiss this failure (hide from calendar, keeps audit row)'}
                          >
                            dismiss
                          </button>
                        </>
                      );
                    })()}

                    {p.status === 'posted' && (
                      <button
                        type="button"
                        onClick={() => handleCancel(p.post_id)}
                        disabled={isBusy}
                        className="text-[11px] text-muted-foreground hover:text-red-500 disabled:opacity-30"
                        title="Hide this posted row from the calendar (keeps DB record)"
                      >
                        dismiss
                      </button>
                    )}

                    {(p.status === 'scheduled' || p.status === 'publishing' || p.status === 'pending_finalize') && (
                      <button
                        type="button"
                        onClick={() => handleCancel(p.post_id)}
                        disabled={isBusy}
                        className="text-[11px] text-muted-foreground hover:text-red-500 disabled:opacity-30"
                        title="Cancel this post"
                      >
                        cancel
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Error details if any platform failed. A held row carries its own message, shown per platform. */}
          {event.platforms.some((p) => p.status === 'failed' && p.error_message && !p.held_until) && (
            <div className="text-xs text-red-500/90 bg-red-500/5 border border-red-500/20 rounded-lg px-3 py-2">
              <div className="font-medium mb-1">Error</div>
              {event.platforms.find((p) => p.error_message && !p.held_until)?.error_message}
            </div>
          )}
          {event.platforms
            .filter((p) => p.status === 'failed' && p.held_until && p.error_message)
            .map((p) => (
              <div key={`held-${p.post_id}`} className="text-xs text-amber-700 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2" data-testid="held-message">
                <div className="font-medium mb-1">{platformLabel(p.platform)}</div>
                {p.error_message}
              </div>
            ))}

          {/* What happened to the edits made after scheduling */}
          {event.platforms
            .map((p) => ({ p, copy: syncNoteFor(p) }))
            .filter((x): x is { p: (typeof event.platforms)[number]; copy: string } => !!x.copy)
            .map(({ p, copy }) => (
              <div key={`sync-${p.post_id}`} className="text-xs text-muted-foreground bg-muted/50 border border-border rounded-lg px-3 py-2" data-testid="sync-note">
                <span className="font-medium text-foreground">{platformLabel(p.platform)}: </span>
                {copy}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

function MediaThumb({ url }: { url: string }) {
  const isVideo = /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url);
  if (isVideo) {
    return (
      <div className="relative w-20 h-20 rounded-md bg-muted overflow-hidden flex-shrink-0">
        <video
          src={url}
          className="w-full h-full object-cover"
          muted
          playsInline
          preload="metadata"
        />
        <div className="absolute bottom-0.5 right-0.5 text-[8px] uppercase bg-black/60 text-white px-1 rounded">video</div>
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      className="w-20 h-20 rounded-md object-cover bg-muted flex-shrink-0"
      loading="lazy"
    />
  );
}

/** One line of our own words for a row's sync note, or null. */
function syncNoteFor(p: FanoutEventForPreview['platforms'][number]): string | null {
  const sync = p.sync;
  if (!sync) return null;
  const parts: string[] = [];
  if (sync.state === 'not_updated') {
    // A held row has no note of its own: its held text is shown above, so nothing here.
    const copy = notUpdatedCopy(p.status, sync.note);
    if (copy) parts.push(copy);
  } else if (sync.state === 'too_late') {
    parts.push(noteToCopy(sync.note) ?? TOO_LATE_COPY);
  } else if (sync.follows_edits) {
    // Any other note promises caption updates, so it shows only while the post still follows edits.
    const copy = noteToCopy(sync.note);
    if (copy) parts.push(copy);
  }
  // The kept-images-or-video line sits beside any state's own note.
  const kept = keptNoteCopy(sync);
  if (kept && !parts.includes(kept)) parts.push(kept);
  return parts.length > 0 ? parts.join(' ') : null;
}

function SyncBadge({ sync, status }: { sync?: PlatformSync; status: string }) {
  if (!sync || !sync.state) return null;
  if (status !== 'scheduled' && status !== 'pending_finalize' && status !== 'failed') return null;
  // No promise of an update once the post stopped following edits.
  if (sync.state === 'updating' && !sync.follows_edits) return null;
  // A failed post never went out: only "Not updated" can be true for it.
  if (status === 'failed' && sync.state !== 'not_updated' && sync.state !== 'too_late') return null;
  const config: Record<string, { label: string; color: string }> = {
    updated: { label: 'Updated', color: 'text-green-600 bg-green-500/10' },
    updating: { label: 'Updating', color: 'text-blue-500 bg-blue-500/10' },
    not_updated: { label: 'Not updated', color: 'text-amber-600 bg-amber-500/10' },
    too_late: { label: 'Not updated', color: 'text-amber-600 bg-amber-500/10' },
  };
  const c = config[sync.state];
  if (!c) return null;
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] ${c.color}`} data-testid="sync-badge">
      {c.label}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const config: Record<string, { icon: LucideIcon; label: string; color: string }> = {
    posted: { icon: CheckCircle, label: 'Posted', color: 'text-green-600 bg-green-500/10' },
    published: { icon: CheckCircle, label: 'Posted', color: 'text-green-600 bg-green-500/10' },
    partial: { icon: AlertTriangle, label: 'Partial', color: 'text-amber-600 bg-amber-500/10' },
    failed: { icon: AlertTriangle, label: 'Failed', color: 'text-red-500 bg-red-500/10' },
    publishing: { icon: RefreshCw, label: 'Publishing', color: 'text-blue-500 bg-blue-500/10' },
    pending_finalize: { icon: Loader2, label: 'Preparing media…', color: 'text-amber-600 bg-amber-500/10' },
    scheduled: { icon: Clock, label: 'Scheduled', color: 'text-foreground bg-muted' },
    cancelled: { icon: X, label: 'Cancelled', color: 'text-muted-foreground bg-muted line-through' },
  };
  const c = config[status] || { icon: Clock, label: status, color: 'text-foreground bg-muted' };
  const Icon = c.icon;
  const spinning = status === 'publishing' || status === 'pending_finalize';
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] ${c.color}`}>
      <Icon className={`w-2.5 h-2.5 ${spinning ? 'animate-spin' : ''}`} />
      {c.label}
    </span>
  );
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}
