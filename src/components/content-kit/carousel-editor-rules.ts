/**
 * Pure eligibility rules for the carousel editor. Extracted from
 * CarouselEditorModal so they can be unit-tested without mounting the modal.
 *
 * Server contract these mirror (backend compose-template-remap.ts):
 * when any slide override carries a backgroundImageUrl and the request does
 * not name a role family, the WHOLE carousel is promoted to branded-overlay
 * and every slide is remapped by role (cover/body/last). So legacy carousels
 * gain a photo path — picking a photo restyles the carousel rather than
 * failing silently.
 */

/**
 * Templates rendered single-pass (text burned into the slide image — no
 * separate background layer). Compose-only re-render can't reflect text
 * edits for these; the only refresh path is a full server re-render — UNLESS
 * a photo override is present, which promotes the carousel to the
 * branded-overlay family server-side (see canRebake). Mirrors the backend's
 * cf63c01 fix ("single-pass for tweet-style, two-phase for others").
 */
export const CANNOT_RECOMPOSE = new Set(['tweet-style']);

/**
 * Legacy families that auto-restyle to branded-overlay when a photo is
 * applied. quote-card / stats-card are NOT here: an explicit role-family
 * preset wins server-side and the photo would simply not render.
 */
const PHOTO_RESTYLE_TEMPLATES = new Set(['tweet-style', 'text-box', 'photo-overlay']);

export function isPhotoRestyleTemplate(template: string | undefined): boolean {
  return PHOTO_RESTYLE_TEMPLATES.has(template || '');
}

/**
 * Photo picker visibility. Every branded-overlay slide draws a photo
 * background (body slides under a heavier overlay, renderBrandedOverlayBody),
 * and the compose route honors a per-slide backgroundImageUrl, so each slide
 * can carry its own photo. Legacy restylable templates get the picker on
 * every slide too: picking a photo anywhere promotes the whole carousel to
 * branded-overlay, and every position keeps the picker after the restyle.
 *
 * Until 2026-10-16 this was cover/last only, which left body slides stuck on
 * the cover photo or none (FUL-29, FUL-48: users want a different photo on
 * each slide).
 */
export function canShowPhotoPicker(template: string | undefined): boolean {
  if (
    template === 'branded-overlay-cover' ||
    template === 'branded-overlay-body' ||
    template === 'branded-overlay-last'
  ) {
    return true;
  }
  return isPhotoRestyleTemplate(template);
}

/**
 * Whether picking a photo should offer "Apply to all". Only for the first
 * photo in the carousel: once another slide already has a photo, the user is
 * choosing per-slide photos and the prompt would invite overwriting them.
 */
export function shouldOfferApplyToAll(
  slideIndex: number,
  effectiveBackgrounds: Array<string | undefined | null>,
): boolean {
  if (effectiveBackgrounds.length < 2) return false;
  return effectiveBackgrounds.every((bg, i) => i === slideIndex || !bg);
}

/**
 * Auto-rebake eligibility. Any composable (non-single-pass) slide makes the
 * carousel rebakeable. An all-single-pass carousel becomes rebakeable the
 * moment a photo override lands: the server promotes it to branded-overlay,
 * which CAN compose. Without that clause, the first photo picked on a
 * tweet-style carousel would never re-bake and the user would see nothing
 * change.
 */
export function canRebake(
  slides: Array<{ template?: string }>,
  overrides: Array<{ backgroundImageUrl?: string }>,
): boolean {
  if (slides.some((s) => !CANNOT_RECOMPOSE.has(s.template || ''))) return true;
  return overrides.some((o) => !!o.backgroundImageUrl);
}

export type DownloadStrategy = 'stored' | 'compose-only' | 'full-regenerate';

/**
 * How Download (and any terminal bake) should produce its PNGs.
 *
 * compose-only keeps everything the user set (photos, red keyword, text
 * position, structured fields) because the server re-renders from the stored
 * carousel plus our overrides. Full regenerate deletes and rebuilds the
 * carousel from text + structured only, so it is reserved for single-pass
 * tweet-style carousels that compose-only cannot render (canRebake false).
 *
 * Legacy two-phase carousels (cached backgroundUrl) always compose, edited or
 * not, as before. Everything else with no edits downloads the stored images.
 */
export function chooseDownloadStrategy(
  slides: Array<{ template?: string; backgroundUrl?: string }>,
  overrides: Array<{ backgroundImageUrl?: string }>,
  hasEdits: boolean,
): DownloadStrategy {
  if (slides.some((s) => !!s.backgroundUrl)) return 'compose-only';
  if (!hasEdits) return 'stored';
  return canRebake(slides, overrides) ? 'compose-only' : 'full-regenerate';
}

/**
 * Fold the user's local edits into the server slide array so a structural
 * write (reorder / insert / delete) carries their text. `edits` is
 * index-aligned with `slides`. The server replaces the whole array with this
 * payload, so sending bare `slides` reverts every edited slide to its
 * original copy. A parked photo (`keptPhotoUrl`) rides along untouched; a
 * newly picked photo replaces it (a slide holds at most one of the two).
 */
export function mergeEditsIntoSlides<
  S extends { text: string; structured?: unknown; backgroundImageUrl?: string; keptPhotoUrl?: string },
>(
  slides: S[],
  edits: Array<{ text?: string; structured?: S['structured']; backgroundImageUrl?: string } | undefined>,
): S[] {
  return slides.map((slide, i) => {
    const pickedPhoto = edits[i]?.backgroundImageUrl;
    const merged: S = {
      ...slide,
      structured: edits[i]?.structured ?? slide.structured,
      text: edits[i]?.text ?? slide.text,
      backgroundImageUrl: pickedPhoto ?? slide.backgroundImageUrl,
    };
    if (pickedPhoto) delete merged.keptPhotoUrl;
    return merged;
  });
}

/** Slide shape the server returns from regenerate (camel or snake keys). */
export interface RenderedSlideInput {
  slideNumber: number;
  publicUrl: string;
  backgroundUrl?: string;
  background_url?: string;
  backgroundImageUrl?: string;
  keptPhotoUrl?: string;
  text: string;
  template?: string;
  slideType?: string;
  structured?: unknown;
}

/** Editor-side slide fields that foldRenderedSlides reads and writes. */
export interface FoldableSlide {
  slideNumber: number;
  publicUrl: string;
  backgroundUrl?: string;
  backgroundImageUrl?: string;
  keptPhotoUrl?: string;
  text: string;
  template?: string;
  structured?: unknown;
}

/**
 * Fold a regenerate / compose response into the editor's slide array.
 * Starts from the previous slide at the same index so no field is dropped,
 * then overlays what the server rendered. The photo pair is taken as one
 * unit: a response that carries either key replaces both (an absent key
 * means none), while a response with neither key (older server during a
 * deploy) keeps the previous pair. `structured` falls back to the previous
 * value so the dirty check keeps its baseline.
 */
export function foldRenderedSlides<S extends FoldableSlide>(
  prev: S[],
  rendered: RenderedSlideInput[],
): S[] {
  // Decided once per response: if any slide carries a photo key the server is
  // photo-aware, so an absent key on a slide means "no photo". If none does
  // (older server during a deploy), keep the previous photo fields.
  const photoAware = rendered.some((r) => 'backgroundImageUrl' in r || 'keptPhotoUrl' in r);
  return rendered.map((r, i) => {
    const base = prev[i];
    const next = {
      ...base,
      slideNumber: r.slideNumber,
      publicUrl: r.publicUrl,
      backgroundUrl: r.backgroundUrl ?? r.background_url,
      text: r.text,
      template: r.template || r.slideType,
      structured: r.structured ?? base?.structured,
    } as S;
    if (photoAware) {
      delete next.backgroundImageUrl;
      delete next.keptPhotoUrl;
      if (r.backgroundImageUrl) next.backgroundImageUrl = r.backgroundImageUrl;
      if (r.keptPhotoUrl) next.keptPhotoUrl = r.keptPhotoUrl;
    }
    return next;
  });
}

/**
 * Map one API carousel slide (camel or snake keys) onto the editor's slide
 * shape. Single place for every host that opens the editor, so a new server
 * field (like keptPhotoUrl) cannot be dropped by one copy.
 */
export function toEditorSlide(s: {
  slideNumber: number;
  publicUrl: string;
  backgroundUrl?: string;
  background_url?: string;
  backgroundImageUrl?: string;
  keptPhotoUrl?: string;
  text?: string;
  template?: string;
  slideType?: string;
  structured?: unknown;
}) {
  return {
    slideNumber: s.slideNumber,
    publicUrl: s.publicUrl,
    backgroundUrl: s.backgroundUrl || s.background_url,
    // SOURCE photo the slide draws (not the cached two-phase background).
    backgroundImageUrl: s.backgroundImageUrl,
    // Photo parked while the template does not draw photos. Never seed edits
    // from it: that would trigger the photo auto-restyle.
    keptPhotoUrl: s.keptPhotoUrl,
    text: s.text || '',
    template: s.template || s.slideType,
    // Without structured the modal falls back to the local-only textarea,
    // where copy edits never PATCH.
    structured: s.structured,
  };
}

/** Templates whose second line scales with the size setting. */
const SECOND_LINE_FAMILY = /^(branded-overlay|quote-card|stats-card)-/;

/**
 * Show the "Second line size" control only when the server sent a size (an older
 * server or the kill switch leaves it out) and at least one slide scales.
 */
export function showsSecondLineControl(
  serverSize: string | undefined | null,
  slides: Array<{ template?: string }>,
): boolean {
  if (!serverSize) return false;
  return slides.some((s) => SECOND_LINE_FAMILY.test(s.template || ''));
}

function statusOf(err: unknown): number | null {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' ? status : null;
}

/** Plain wording for the size route's refusals. Null means "use the generic toast". */
export function sizeSaveErrorMessage(err: unknown): string | null {
  switch (statusOf(err)) {
    case 502:
      return 'The slides could not be redrawn at that size. Nothing was changed. Try again.';
    case 503:
      return 'Text size changes are paused right now. Try again later.';
    case 409:
      return 'The carousel is busy with another change. Try again in a moment.';
    default:
      return null;
  }
}

/**
 * A carousel write that failed without a clear refusal (no answer at all, a
 * client timeout, or a 5xx other than the routes' own 502 and 503) may still
 * have saved on the server, so the editor reads the server back before
 * trusting it.
 */
export function saveMayHaveLanded(err: unknown): boolean {
  const status = statusOf(err);
  return status === null || (status >= 500 && status !== 502 && status !== 503);
}

/** The size PATCH's case of saveMayHaveLanded. */
export function sizeSaveMayHaveLanded(err: unknown): boolean {
  return saveMayHaveLanded(err);
}

const SIZE_LABEL: Record<string, string> = { small: 'Small', medium: 'Medium', large: 'Large' };

/** A size pick whose answer never came, while the server still showed the old size. */
export const SIZE_UNCONFIRMED_MESSAGE =
  'Could not confirm the text size change. If it finishes, the editor will switch to it.';

/**
 * The toast when a read of the server shows another size than the editor's:
 * the pick in doubt finished after all, or another writer changed it.
 */
export function sizeAdoptedMessage(size: string, wasInDoubt: boolean): string {
  const label = SIZE_LABEL[size] ?? size;
  return wasInDoubt
    ? `The text size change to ${label} finished after all, so the slides now show it.`
    : `The text size was changed somewhere else, so the slides now show ${label}.`;
}

/** A slide-list save whose answer never came, while the server could not be read. */
export const SLIDE_SAVE_UNCONFIRMED_MESSAGE =
  'Could not confirm your slide change was saved. The editor will check before it saves or sends anything else.';

/**
 * Typed text whose save had to read the server first, and the read failed: it
 * waits in the editor, and goes out at the next edit, close or reopen.
 */
export const SLIDE_SAVE_WAITING_MESSAGE =
  'Not saved yet. The server did not answer. Keep the editor open and edit again to retry.';

/**
 * Why Post now, Schedule, Download, a restyle or a rebuild did nothing. Shown
 * as a plain sentence (no "Error ..." title).
 */
export class SendBlockedError extends Error {}

/** Backend wording of the size-render 409 (content-kits slide-list route). */
const SIZE_RENDER_409 = /text size is still updating/i;

function conflictReason(err: unknown): string | null {
  if (statusOf(err) !== 409) return null;
  const backend = (err as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error;
  return typeof backend === 'string' && SIZE_RENDER_409.test(backend)
    ? 'The text size is still updating'
    : 'The carousel changed at the same time';
}

/**
 * The slide-list PATCH answers 409 for two reasons: a size render is running, or
 * the save lost a race with another save. Only the first is about the text size.
 */
export function slideListConflictMessage(err: unknown): string | null {
  const reason = conflictReason(err);
  return reason ? `${reason}, so your slide change was not saved. Try the change again in a moment.` : null;
}

/**
 * What re-reading the server did to the editor's slide list: nothing to change
 * ('same'), the server's list came back with each slide's typing kept
 * ('changed'), a slide-list save whose answer was lost turned out to have
 * saved and the editor now shows it ('landed'), the list was changed somewhere
 * else and was reloaded ('reloaded'), or the server could not be read
 * ('failed').
 */
export type SlideListSync = 'same' | 'changed' | 'landed' | 'reloaded' | 'failed';

const RELOADED = 'This carousel was changed somewhere else, so the editor now shows the saved slides.';

/**
 * The one toast for a failed slide-list save, after the editor re-read the
 * server. Null means "use the generic save error".
 */
export function slideListFailureMessage(err: unknown, sync: SlideListSync): string | null {
  if (sync === 'reloaded') return `${RELOADED} Your slide change was not saved.`;
  if (sync === 'landed') {
    return 'An earlier slide change was saved after all, so the editor now shows it. Your last slide change was not saved. Try it again.';
  }
  if (sync !== 'changed') return slideListConflictMessage(err);
  const reason = conflictReason(err);
  return reason
    ? `${reason}, so your slide change was not saved and the slides are back to the last saved version. Try the change again in a moment.`
    : 'Your slide change was not saved, so the slides are back to the last saved version. Try again.';
}

/** The toast when a size answer or a re-read changed the slide list. Null: say nothing. */
export function slideListChangedMessage(sync: SlideListSync): string | null {
  if (sync === 'changed') return 'Your last slide change was not saved, so the slides are back to the last saved version.';
  if (sync === 'landed') return 'Your slide change was saved after all, so the editor now shows it.';
  if (sync === 'reloaded') return RELOADED;
  return null;
}

/**
 * Why Post now, Schedule, Download or a restyle did nothing: the server could
 * not be read to confirm the slides, the slide list changed while it waited,
 * or another writer changed the carousel and the editor reloaded it.
 * `outcome` says what did not happen, e.g. "nothing was sent".
 */
export function sendBlockedMessage(
  reason: 'failed' | 'changed' | 'reloaded' | 'size',
  outcome: string,
  size?: string,
): string {
  if (reason === 'failed') return `Could not check your slides with the server, so ${outcome}. Try again in a moment.`;
  if (reason === 'reloaded') {
    return `This carousel was changed somewhere else, so the editor now shows the saved slides and ${outcome}. Check them, then try again.`;
  }
  if (reason === 'size') {
    const label = SIZE_LABEL[size ?? ''] ?? size;
    return `The text size was changed somewhere else, so the slides now show ${label} and ${outcome}. Check them, then try again.`;
  }
  return `Your slides changed while this waited, so ${outcome}. Check them, then try again.`;
}

/**
 * How long the editor watches for a lost slide-list save to commit late, from
 * the first read that showed the server without it. Until then every write and
 * send reads the server first, and the first one after reads once more (a
 * commit since is still found), then the record goes. That save renders
 * nothing (one kit read, then at most 4 compare-and-set rounds), and the
 * client gives up on it after 15 s, so 2 minutes is 8 times the longest the
 * client waits for it. A commit after that last read needs a database call
 * stalled for minutes; a list version on the slide-list PATCH (backend) would
 * close that.
 */
export const LIST_DOUBT_WATCH_MS = 2 * 60 * 1000;

/**
 * How long a size pick whose answer never came stays in doubt, from when the
 * editor gave up on it; the first write or send after reads once more, then
 * the record goes. The render redraws at most 20 slides and has no server
 * timeout; the client already waited 180 s for it, and 10 more minutes is over
 * 3 times that.
 */
export const SIZE_DOUBT_WATCH_MS = 10 * 60 * 1000;
