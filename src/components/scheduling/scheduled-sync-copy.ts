/**
 * Plain-language copy for scheduled posts that follow kit edits.
 *
 * The server's `sync.note` is a short code (or, from the calendar route, one of
 * the server's own sentences). Only the codes and sentences listed here ever
 * reach the screen: an unknown value shows nothing, so upstream text can never
 * leak through.
 */
import type { PlatformSync } from '@/lib/api-client';

export const TOO_LATE_COPY = 'This post is about to go out, so later changes will not reach it.';
export const FAILED_COPY = "We couldn't update this scheduled post. The earlier version stays scheduled.";
export const RESEND_REJECTED_COPY =
  'We took down the earlier version to post your change, but the platform did not accept the new one. Retry it from the calendar.';
export const MEDIA_KEPT_COPY =
  "This post keeps the images or video it was scheduled with, so kit changes to them won't reach it. Caption edits still do.";

/** Codes the backend writes (A: too_late, update_failed, resend_rejected; B adds MEDIA_KEPT_SCHEDULE_EDITS). Nothing else. */
const CODE_COPY: Record<string, string> = {
  too_late: TOO_LATE_COPY,
  update_failed: FAILED_COPY,
  resend_rejected: RESEND_REJECTED_COPY,
  media_kept_schedule_edits: MEDIA_KEPT_COPY,
};

/** Sentences the calendar route already maps for us (exact match only). */
const SERVER_SENTENCES = new Set<string>([TOO_LATE_COPY, FAILED_COPY, RESEND_REJECTED_COPY, MEDIA_KEPT_COPY]);

/**
 * The "not updated" wording for a row. A scheduled row falls back to the generic
 * line. A failed row never does: its earlier version is not still scheduled, so it
 * shows only its own note (a refused re-send), and a held row, whose note is null,
 * shows its held text elsewhere.
 */
export function notUpdatedCopy(status: string, note: string | null | undefined): string | null {
  const own = noteToCopy(note);
  if (own) return own;
  return status === 'failed' ? null : FAILED_COPY;
}

/** The kept-images-or-video line, when the row follows edits and keeps its media. */
export function keptNoteCopy(sync: PlatformSync | undefined): string | null {
  if (!sync?.follows_edits) return null;
  return noteToCopy(sync.kept_note) === MEDIA_KEPT_COPY ? MEDIA_KEPT_COPY : null;
}

/** Our wording for a stored note, or null when it is empty or not one we know. */
export function noteToCopy(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null;
  const trimmed = note.trim();
  if (!trimmed) return null;
  if (SERVER_SENTENCES.has(trimmed)) return trimmed;
  return CODE_COPY[trimmed.toLowerCase()] ?? null;
}

export interface SyncPostLike {
  post_id: string;
  platform: string;
  status: string;
  scheduled_at: string;
  sync?: PlatformSync;
}

export type SyncLineTone = 'info' | 'success' | 'warn';
export interface SyncLine {
  key: string;
  tone: SyncLineTone;
  text: string;
}

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** "2:41 PM" for today, "Tue, Dec 15 at 2:41 PM" for an earlier day. */
function updatedAtText(iso: string, nowMs: number): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date(nowMs).toDateString()) return `at ${clockTime(iso)}`;
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${day} at ${clockTime(iso)}`;
}

/**
 * The lines to show under an output for its linked scheduled posts. Pure, so it
 * is easy to test. Posts without `sync` (untracked, or an older server) say
 * nothing, and nothing here promises an update unless the server says the post
 * follows edits.
 */
export function buildSyncLines(posts: SyncPostLike[], nowMs: number = Date.now()): SyncLine[] {
  const lines: SyncLine[] = [];
  // A failed post only ever feeds the "not updated" lines: it never went out, so
  // "already sending" or "updated" would be wrong for it.
  const tracked = posts.filter((p) => p.sync && (p.status === 'scheduled' || p.status === 'pending_finalize' || p.status === 'failed'));
  const live = tracked.filter((p) => p.status !== 'failed');

  const updating = live.filter((p) => p.sync!.state === 'updating' && p.sync!.follows_edits);
  if (updating.length > 0) {
    lines.push({ key: 'updating', tone: 'info', text: 'Updating your scheduled post to this version.' });
  }

  const tooLate = live.filter((p) => p.sync!.state === 'too_late');
  if (tooLate.length > 0) {
    const goesOut = tooLate.map((p) => p.scheduled_at).sort()[0];
    lines.push({
      key: 'too_late',
      tone: 'warn',
      text: `Already sending. This post goes out at ${clockTime(goesOut)}, so changes you make now will not reach it.`,
    });
  }

  const notUpdated = tracked.filter((p) => p.sync!.state === 'not_updated');
  const notUpdatedTexts = notUpdated.map((p) => notUpdatedCopy(p.status, p.sync!.note)).filter((t): t is string => !!t);
  for (const text of unique(notUpdatedTexts)) {
    lines.push({ key: `not_updated:${text}`, tone: 'warn', text });
  }

  const updated = live
    .filter((p) => p.sync!.state === 'updated' && p.sync!.updated_at)
    .map((p) => p.sync!.updated_at as string)
    .sort();
  if (updated.length > 0 && updating.length === 0) {
    lines.push({ key: 'updated', tone: 'success', text: `Scheduled post updated ${updatedAtText(updated[updated.length - 1], nowMs)}.` });
  }

  // A note on a row whose state line does not already say it (for example the
  // "kept your schedule edits" note on a post that still follows captions). Only
  // while the post follows edits: with the switch off, "caption edits still do"
  // would promise an update that will not come.
  const stateOwnsNote = (p: SyncPostLike) => p.sync!.state === 'too_late' || p.sync!.state === 'not_updated';
  const extra = unique([
    ...live
      .filter((p) => !stateOwnsNote(p) && p.sync!.follows_edits)
      .map((p) => noteToCopy(p.sync!.note)),
    // The kept-media line sits beside any state's own line.
    ...live.map((p) => keptNoteCopy(p.sync)),
  ].filter((t): t is string => !!t));
  for (const text of extra) lines.push({ key: `note:${text}`, tone: 'info', text });

  return lines;
}

function unique<T>(xs: T[]): T[] {
  return Array.from(new Set(xs));
}
