/**
 * Window events that tie the editors to the scheduled-post note.
 *
 * - SCHEDULED_POSTS_CHANGED: an editor scheduled something, so the note reloads.
 * - OUTPUT_EDITED: an editor saved an edit (slides, caption, clip), so a note for
 *   the same output refreshes and keeps watching until the post shows what
 *   happened to the edit.
 */
export const SCHEDULED_POSTS_CHANGED_EVENT = 'echome:scheduled-posts-changed';
export const OUTPUT_EDITED_EVENT = 'echome:output-edited';

export interface OutputEditedDetail {
  /** e.g. `carousel:<kit>`, `clip:<id>`, `reel:<kit>`. */
  sourceOutputId?: string;
  kitId?: string;
}

/** Call after an edit has been saved to the server. Safe on the server side of SSR. */
export function notifyOutputEdited(detail: OutputEditedDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OutputEditedDetail>(OUTPUT_EDITED_EVENT, { detail }));
}

/** True when an edit event is for this note's output (or names no output). */
export function editMatches(detail: OutputEditedDetail | null | undefined, mine: { sourceOutputId?: string; kitId?: string }): boolean {
  if (!detail) return true;
  if (detail.sourceOutputId && mine.sourceOutputId) return detail.sourceOutputId === mine.sourceOutputId;
  if (detail.kitId && mine.kitId) return detail.kitId === mine.kitId;
  return true;
}
