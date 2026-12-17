'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  Loader2,
  Pencil,
} from 'lucide-react';
import { downloadImage } from '@/lib/download';
import { showErrorToast } from '@/lib/toast';
import { extractErrorMessage } from '@/lib/error-utils';
import CarouselFilmstrip from './CarouselFilmstrip';
import { CarouselStyleEditor, type RestyledSlide } from './CarouselStyleEditor';
import { DraggableTextOverlay } from './DraggableTextOverlay';
import { PhotoPicker } from './PhotoPicker';
import {
  CANNOT_RECOMPOSE,
  canRebake,
  chooseDownloadStrategy,
  canShowPhotoPicker,
  shouldOfferApplyToAll,
  isPhotoRestyleTemplate,
  mergeEditsIntoSlides,
  foldRenderedSlides,
  showsSecondLineControl,
  sizeSaveErrorMessage,
  sizeSaveMayHaveLanded,
  saveMayHaveLanded,
  sizeAdoptedMessage,
  LIST_DOUBT_WATCH_MS,
  SIZE_DOUBT_WATCH_MS,
  SIZE_UNCONFIRMED_MESSAGE,
  SLIDE_SAVE_UNCONFIRMED_MESSAGE,
  SLIDE_SAVE_WAITING_MESSAGE,
  SendBlockedError,
  slideListFailureMessage,
  type RenderedSlideInput,
  slideListChangedMessage,
  sendBlockedMessage,
  toEditorSlide,
  type SlideListSync,
} from './carousel-editor-rules';
import { RedWordPicker } from './RedWordPicker';
import { PostCaptionBlock } from './PostCaptionBlock';
import { VisualPostActions, type FinalizationRecipe } from './VisualPostActions';
import { CarouselEditorTour } from '@/components/tour/tours/carousel-editor';
import { api } from '@/lib/api-client';
import { markBusy } from '@/lib/deploy-version';
import { toast } from 'sonner';
import {
  renderSlide,
  supportsClientRender,
  BRANDED_OVERLAY_PRESET,
  type SlideConfig,
  type TemplateType,
  type StructuredFields,
  type SecondLineSize,
} from '@/lib/carousel-renderer';
import { reorderSlides, insertBlankSlide, deleteSlide, isBlankSlide } from '@/lib/carousel-slide-ops';
import { notifyOutputEdited } from '@/components/scheduling/scheduled-sync-events';

export interface CarouselSlide {
  slideNumber: number;
  publicUrl: string;
  backgroundUrl?: string;
  /** Source photo URL — the photo used as the slide background (distinct
   *  from `backgroundUrl` which is the bg-PNG for two-phase templates). */
  backgroundImageUrl?: string;
  /** Photo parked while the slide's template does not draw photos. Never
   *  seed edits from it: that would trigger the photo auto-restyle. */
  keptPhotoUrl?: string;
  text: string;
  template?: string;
  /** LLM-parsed structured fields (headline/body/subtitle/cta/details).
   *  When present, the post-gen editor shows per-field inputs instead of
   *  a single textarea, and the live renderer uses these as the source of
   *  truth. Branded-overlay slides have these; legacy templates don't. */
  structured?: StructuredFields;
}

interface SlideEdit {
  /** Which slide this is, for the life of the editor. Never its text or its number:
   *  added slides all have blank text, and a failed save renumbers them. */
  id: number;
  text: string;
  position: { x: number; y: number };
  /** Per-slide photo override from the photo picker. Undefined = leave as-is. */
  backgroundImageUrl?: string;
  /** Per-slide red-emphasis word override (cover/last only). The compose-only
   *  backend strips any prior `**` markers and wraps this word with `**`. */
  redKeyword?: string;
  /** Editable structured fields. When the source slide has these, the editor
   *  prefers them over the plain text field and saves via PATCH. */
  structured?: StructuredFields;
}

interface CarouselEditorModalProps {
  open: boolean;
  onClose: () => void;
  slides: CarouselSlide[];
  contentKitId: string;
  designPreset?: string;
  uploadId?: string;
  onCarouselUpdate: () => void;
  /** Per-carousel Instagram post caption. Falls back to content_instagram if null. */
  suggestedCaption?: string | null;
  /** Kit-level Instagram caption, used as fallback when per-carousel caption is missing. */
  fallbackCaption?: string | null;
  /** The carousel's stored second line size. Left out by the server while its kill switch is on: the control is hidden then. */
  secondLineSize?: SecondLineSize;
}

const SIZE_OPTIONS: Array<{ value: SecondLineSize; label: string }> = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const TEMPLATE_TEXT_STYLES: Record<string, {
  color: string;
  fontSize: string;
  fontWeight: string;
  textShadow: string;
  backgroundColor?: string;
  padding?: string;
  borderRadius?: string;
}> = {
  'tweet-style': {
    color: '#0f1419',
    fontSize: '12px',
    fontWeight: '400',
    textShadow: 'none',
  },
  'text-box': {
    color: '#FFFFFF',
    fontSize: '13px',
    fontWeight: '800',
    textShadow: '0 2px 8px rgba(0,0,0,0.7)',
  },
  'photo-overlay': {
    color: '#FFFFFF',
    fontSize: '12px',
    fontWeight: '700',
    textShadow: 'none',
    backgroundColor: 'rgba(0,0,0,0.65)',
    padding: '6px 14px',
    borderRadius: '8px',
  },
};

// CANNOT_RECOMPOSE / picker / rebake eligibility live in
// carousel-editor-rules.ts so they're unit-testable without mounting
// this modal.

/** Seed one slide's edit from a server slide. Used on open and after any
 *  server rebuild (restyle, enable-drag) so structured copy stays editable. */
function seedEditFromSlide(s: CarouselSlide, id: number): SlideEdit {
  // Seed redKeyword from any existing **word** marker in the slide text
  // so AI-chosen emphasis doesn't silently disappear the moment a user
  // edits anything else. Only applies to cover and last templates per
  // the design rule. Body slides ignore red emphasis.
  const isCoverOrLast =
    s.template === 'branded-overlay-cover' || s.template === 'branded-overlay-last';
  const markerMatch = isCoverOrLast ? s.text.match(/\*\*(.+?)\*\*/) : null;
  return {
    id,
    text: s.text,
    position: { x: 0.5, y: 0.5 },
    backgroundImageUrl: s.backgroundImageUrl,
    redKeyword: markerMatch?.[1],
    structured: s.structured,
  };
}

/** True when the user changed this slide since its edit was seeded from `s`. */
function editChanged(e: SlideEdit, s: CarouselSlide | undefined): boolean {
  if (!s) return true;
  const seed = seedEditFromSlide(s, e.id);
  return (
    e.text !== seed.text ||
    JSON.stringify(e.structured ?? null) !== JSON.stringify(seed.structured ?? null) ||
    (e.backgroundImageUrl ?? '') !== (seed.backgroundImageUrl ?? '') ||
    (e.redKeyword ?? '') !== (seed.redKeyword ?? '') ||
    e.position.x !== seed.position.x ||
    e.position.y !== seed.position.y
  );
}

/** What a field save sends for this edit: the fields, or the text box of a slide without them. */
function fieldSavePatch(e: SlideEdit): { structured?: StructuredFields; text?: string } {
  return e.structured ? { structured: e.structured } : { text: e.text };
}

/** True when the server's copy of a slide is not what the editor's edit would save. */
function serverLacksEdit(e: SlideEdit, server: CarouselSlide): boolean {
  return e.structured
    ? JSON.stringify(e.structured) !== JSON.stringify(server.structured ?? null)
    : e.text !== server.text;
}

/** A slide's structured copy, independent of key order (the server merges field saves into it). */
function structuredKey(s: StructuredFields | undefined): string {
  const fields = (s ?? {}) as Record<string, unknown>;
  return JSON.stringify(
    Object.keys(fields)
      .filter((k) => fields[k] !== undefined)
      .sort()
      .map((k) => [k, fields[k]]),
  );
}

/**
 * True when `server` (a list read from the server) holds the copy of `sent`, slide
 * for slide in the same order. Copy only: a size render or a compose re-renders
 * every image, and leaves the copy alone. A sent slide without structured copy
 * is judged on its text (the server may fill structured in).
 */
function sameCopyList(server: CarouselSlide[], sent: CarouselSlide[]): boolean {
  return (
    server.length === sent.length &&
    server.every(
      (s, i) =>
        (s.text ?? '') === (sent[i].text ?? '') &&
        (sent[i].structured === undefined || structuredKey(s.structured) === structuredKey(sent[i].structured)),
    )
  );
}

/** True when two slides carry the same copy (text and structured fields). */
function sameSlideCopy(a: CarouselSlide, b: CarouselSlide): boolean {
  return (a.text ?? '') === (b.text ?? '') && structuredKey(a.structured) === structuredKey(b.structured);
}

/**
 * A slide-list save whose answer never came (no status, a timeout, or a 5xx
 * other than 502/503): the server may hold what was sent, or the list from
 * before, and may still commit it late. `seen` is set once a read showed the
 * server without it: then the editor took that list, and only watches for a
 * late commit, until `until` (LIST_DOUBT_WATCH_MS from then), and with one
 * more read after that (`final`). `reloaded`: that list was another writer's,
 * so the editor reloaded it with new ids and `sentIds` name no slide any more.
 * `kit`: the kit it was made on.
 */
type ListDoubt = {
  kit: string;
  sentIds: number[];
  payload: CarouselSlide[];
  priorIds: number[];
  prior: CarouselSlide[];
  seen: boolean;
  until?: number;
  reloaded?: boolean;
  final?: boolean;
};

/**
 * A size pick whose answer never came while the server still showed the old
 * size: its render may finish later, until `until` (SIZE_DOUBT_WATCH_MS from
 * when the editor gave up on it), and with one more read after that
 * (`final`). `kit`: the kit it was made on.
 */
type SizeDoubt = { kit: string; target: SecondLineSize; until: number; final?: boolean };

/**
 * Age a record: one made on another kit is cleared. One whose watch is over is
 * marked `final`: the next write or send still reads the server first, so a
 * commit or render that landed after the watch is found, and that read clears
 * the record (settleListDoubt, adoptServerSize).
 */
function dropSpentDoubt(ref: { current: { kit: string; until?: number; final?: boolean } | null }, kit: string) {
  const doubt = ref.current;
  if (!doubt) return;
  if (doubt.kit !== kit) ref.current = null;
  else if (doubt.until !== undefined && Date.now() > doubt.until) doubt.final = true;
}

/** A lost save a read showed the server without: from now on only a late commit is watched for. */
function watchForLateCommit(doubt: ListDoubt) {
  doubt.seen = true;
  if (doubt.until === undefined) doubt.until = Date.now() + LIST_DOUBT_WATCH_MS;
}

function sizeDoubtFor(kit: string, target: SecondLineSize): SizeDoubt {
  return { kit, target, until: Date.now() + SIZE_DOUBT_WATCH_MS };
}

const SAVE_ERROR_MESSAGE = 'Could not save changes. Try again.';

/** A send guard's refusal is a plain sentence, like Post now's; anything else is an error. */
function showSendError(err: unknown, context: string) {
  if (err instanceof SendBlockedError) toast.error(extractErrorMessage(err));
  else showErrorToast(err, context);
}

/** Keep every server field; normalize the two that arrive under two names. */
function normalizeServerSlide(s: RestyledSlide): CarouselSlide {
  return {
    ...s,
    template: s.template || s.slideType,
    backgroundUrl: s.backgroundUrl || s.background_url,
  } as CarouselSlide;
}

export default function CarouselEditorModal({
  open,
  onClose,
  slides: initialSlides,
  contentKitId,
  suggestedCaption,
  fallbackCaption,
  designPreset,
  uploadId,
  onCarouselUpdate,
  secondLineSize: serverSecondLineSize,
}: CarouselEditorModalProps) {
  const [slides, setSlides] = useState<CarouselSlide[]>(initialSlides);
  const [edits, setEdits] = useState<SlideEdit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [refreshingPreview, setRefreshingPreview] = useState(false);
  const [canvasRenderFailed, setCanvasRenderFailed] = useState(false);
  const [currentPreset, setCurrentPreset] = useState(designPreset || 'auto');
  // The slide label: whose field save runs, and the last save error or note
  // (see scheduleSlideSave). Up here because a reset sets the note too.
  const [savingSlide, setSavingSlide] = useState<number | null>(null);
  const [slideSaveError, setSlideSaveError] = useState<string | null>(null);
  // Editable per-carousel post caption. Null/empty falls through to the
  // kit-level Instagram caption (fallbackCaption) at post time. The local
  // mirror lets typing feel instant; we PATCH on a 600ms debounce.
  const [postCaptionDraft, setPostCaptionDraft] = useState<string>(suggestedCaption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  // Debounced server re-bake of the displayed/exported PNG (slide.publicUrl).
  // Client canvas preview updates instantly, but the filmstrip thumbnails and
  // the asset that Download/Post/Schedule export are the server-composed
  // publicUrl — which only refreshes via a composeOnly regenerate. Without
  // this, copy edits and applied photos look like they "didn't save" because
  // the thumbnails + export stay stale until a terminal action. Regression
  // from 4acd3c7 (client WYSIWYG) which left runComposeOnlyRefresh dead.
  // Called via ref so the edit handlers (defined above runComposeOnlyRefresh)
  // can trigger it without forward-reference ordering issues.
  const editsRef = useRef<SlideEdit[]>([]);
  const scheduleRebakeRef = useRef<() => void>(() => {});
  // Same for scheduleSlideSave, which a reset (defined above it) calls.
  const scheduleSlideSaveRef = useRef<(id: number) => void>(() => {});
  const applyPhotoToAllRef = useRef<(photoUrl?: string) => void>(() => {});
  const rebakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rebakeInFlight = useRef(false);
  const rebakeDirty = useRef(false);
  const [rebaking, setRebaking] = useState(false);

  // Latest slides/edits for code that runs later than the render that
  // created it (queued writes, debounce timers). Structural ops assign these
  // eagerly so a write built right after an op already sees its result.
  const slidesRef = useRef<CarouselSlide[]>(initialSlides);
  // Unfired field saves, keyed by slide id. `fire` hands the write to the
  // queue; unmount calls it instead of dropping the edit.
  const slideSaveTimersRef = useRef<
    Record<number, { timer: ReturnType<typeof setTimeout>; fire: () => void }>
  >({});
  // Bumped on every reorder/insert/delete/restyle/reset. A compose response is
  // only trusted to replace `slides` when this has not moved since the
  // request was sent: compose never decides slide order.
  const structVersionRef = useRef(0);

  // Slide identity. `serverIdsRef` lists the server's slides, by id and in the
  // server's order, as of the last write that reached it (set on open, on a
  // restyle, after a slide-list save lands, and by every reset). Writes are
  // serial, so a write that runs finds its slide's place on the server there.
  // `staleRef` is true when a write failed and the server could not be read
  // back: until it is read, nothing keyed by slide position is sent.
  const nextIdRef = useRef(1);
  const serverIdsRef = useRef<number[]>([]);
  const staleRef = useRef(false);
  // The server's slides, in its order, as of `serverIdsRef`. Only their copy is
  // kept current (landed field saves update it); it is what a slide-list save
  // whose answer was lost is judged against ("the list from before that save").
  const serverSlidesRef = useRef<CarouselSlide[]>(initialSlides);
  // A slide-list save whose answer never came (see ListDoubt). Until a read
  // settles it, or the first read after its watch for a late commit is over,
  // every write and send reads the server first (settleListDoubt). Cleared
  // when a slide-list save lands.
  const listDoubtRef = useRef<ListDoubt | null>(null);
  // A size pick whose answer never came (see SizeDoubt). Until a read (or a
  // restyle's answer) shows that size, a slide-list save lands (so no render
  // is running), or the first read after its watch is over, every write and
  // send reads the server first and takes the size and images it holds.
  const sizeDoubtRef = useRef<SizeDoubt | null>(null);
  // The slide whose field save is running now: a read inside it does not
  // schedule that slide's copy again (the running save sends it).
  const savingIdRef = useRef<number | null>(null);
  // Slides whose field save had to read the server first, and the read failed:
  // their typing is only in the editor. A close or a reopen keeps it and tries
  // the save again (the reseed), and so do an unmount and a restyle (they send
  // typing on its debounce too). Their own save landing clears them (and the
  // page re-reads the kit), and so does a slide-list save landing (it carries
  // every slide's copy). They belong to the kit they were typed on, and go
  // with their slide when a read or a reset drops it. The note goes with the
  // last of them.
  const waitingForReadRef = useRef<Set<number>>(new Set());
  // Bumped when a read shows a size another writer set, and how many sends are
  // waiting on their check: such a send refuses to go out, and its refusal is
  // the one message about it.
  const sizeAdoptSeqRef = useRef(0);
  const sendWaitingRef = useRef(0);
  // Bumped when a reset changes the slide list the user sees, so a send that
  // waited across one can refuse to go out.
  const resetSeqRef = useRef(0);
  // Lets memoized callbacks reach the latest server check and send guard
  // (set after each render, below readyToSend).
  const syncFnsRef = useRef<{
    confirmServerList: () => Promise<boolean>;
    readyToSend: (outcome: string) => Promise<void>;
    recheckList: () => void;
  }>({ confirmServerList: async () => true, readyToSend: async () => {}, recheckList: () => {} });
  const newIds = (count: number) => Array.from({ length: count }, () => nextIdRef.current++);

  // Every carousel write from this modal goes through ONE promise chain so
  // the server sees them in the order the user made them. Field saves look
  // their slide up when they run, and the server renumbers 1..N on a
  // structural write, so an out-of-order write would land on the wrong slide.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const inFlightWrites = useRef(0);
  // True while the last thing in the queue is a structural write that has not
  // started yet; further structural ops then ride along in it (it reads the
  // latest slides + edits when it starts).
  const structuralTailRef = useRef(false);

  // Second line size. `secondLineSize` is what the preview draws; `savedSizeRef`
  // is what the server last confirmed. `sizeTailRef` is true while a size write
  // is queued but has not started, so more clicks ride along in it.
  const [secondLineSize, setSecondLineSize] = useState<SecondLineSize>(serverSecondLineSize ?? 'small');
  const savedSizeRef = useRef<SecondLineSize>(serverSecondLineSize ?? 'small');
  const desiredSizeRef = useRef<SecondLineSize>(serverSecondLineSize ?? 'small');
  const sizeTailRef = useRef(false);
  const hasEditsRef = useRef(false);
  const sizePendingRef = useRef(0);
  // True while a size write is queued or running: slide-list edits are locked
  // (the server refuses them with 409 during a size render).
  const [sizeBusy, setSizeBusy] = useState(false);
  const releaseBusyRef = useRef<(() => void) | null>(null);
  // The edit lock: true while a rebuild runs, a restyle (from its slide check
  // to its answer) or Prepare. Its answer reseeds every slide, so typing and
  // other edits are refused meanwhile, with a note, instead of being taken and
  // then dropped. The ref counts the rebuilds running, so a second one that the
  // server refuses at once (it runs one per kit) cannot unlock while the first
  // still runs. A restyle goes on after its style editor closes with the modal.
  const [restyleBusy, setRestyleBusy] = useState(false);
  const restyleBusyRef = useRef(0);
  const handleRestyleBusy = useCallback((busy: boolean) => {
    restyleBusyRef.current = Math.max(0, restyleBusyRef.current + (busy ? 1 : -1));
    setRestyleBusy(restyleBusyRef.current > 0);
  }, []);

  // Keep the stale-deploy banner from reloading the page while a save is
  // waiting on its debounce or on the network.
  const syncBusy = useCallback(() => {
    const busy =
      inFlightWrites.current > 0 || Object.keys(slideSaveTimersRef.current).length > 0;
    if (busy && !releaseBusyRef.current) {
      releaseBusyRef.current = markBusy();
    } else if (!busy && releaseBusyRef.current) {
      releaseBusyRef.current();
      releaseBusyRef.current = null;
    }
  }, []);

  const cancelPendingFieldSaves = useCallback(() => {
    for (const t of Object.values(slideSaveTimersRef.current)) clearTimeout(t.timer);
    slideSaveTimersRef.current = {};
    syncBusy();
  }, [syncBusy]);

  const enqueueWrite = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      structuralTailRef.current = false;
      inFlightWrites.current += 1;
      syncBusy();
      const run = queueRef.current.then(task);
      queueRef.current = run
        .catch(() => undefined)
        .finally(() => {
          inFlightWrites.current -= 1;
          syncBusy();
        });
      return run;
    },
    [syncBusy],
  );

  // Drop a record made on another kit, and mark one whose watch is over for its
  // last read (see dropSpentDoubt). A lost save starts its watch once a read
  // shows the server without it.
  function dropSpentDoubts() {
    dropSpentDoubt(listDoubtRef, contentKitId);
    dropSpentDoubt(sizeDoubtRef, contentKitId);
  }

  // True when the editor must read the server before it writes or sends:
  // a failed write left it unread, or a lost save or size pick is in doubt.
  function needsRead() {
    dropSpentDoubts();
    return staleRef.current || listDoubtRef.current !== null || sizeDoubtRef.current !== null;
  }

  /**
   * The slides whose copy this editor saved after a lost slide-list save was
   * recorded (the server's copy as the editor knows it is neither the copy
   * that save sent nor the copy from before it). If that save commits late, it
   * writes their copy from before over them, so the editor keeps its own copy
   * of them and saves it again.
   */
  function copySavedSinceDoubt(): Set<number> {
    const doubt = listDoubtRef.current;
    const saved = new Set<number>();
    if (!doubt || doubt.reloaded) return saved;
    const ids = serverIdsRef.current;
    serverSlidesRef.current.forEach((s, i) => {
      const sentAt = doubt.sentIds.indexOf(ids[i]);
      if (sentAt < 0) return;
      const priorAt = doubt.priorIds.indexOf(ids[i]);
      const before = priorAt >= 0 ? doubt.prior[priorAt] : undefined;
      if (!sameSlideCopy(s, doubt.payload[sentAt]) && !(before && sameSlideCopy(s, before))) saved.add(ids[i]);
    });
    return saved;
  }

  // True when the editor's list is the server's list as it last knew it (no
  // slide-list change of the user's is waiting to be saved).
  function listIsServers() {
    const local = editsRef.current;
    const server = serverIdsRef.current;
    return local.length === server.length && local.every((e, i) => e.id === server[i]);
  }

  // True when the editor shows the server's slide list, in the server's order,
  // and nothing is in doubt.
  function inSync() {
    return !needsRead() && listIsServers();
  }

  /**
   * THE INVARIANT. After any slide-list save fails, and after any size pick or
   * restyle, the editor's slides are the server's slides for this kit at its
   * current size. The user's unsaved typed text is mapped onto the slide it
   * was typed on, by identity (SlideEdit.id), never by text match or slide
   * number. Post now, Schedule and Download send exactly that. Never: post
   * another slide's copy, post an empty slide the user did not make, post a
   * slide twice, or silently drop typed text.
   *
   * This takes `serverSlides` (the server's list, in its order) as the
   * editor's list. Server slide i is the slide that sat at i at the last sync
   * (`serverIdsRef`): a slide whose delete was refused comes back, a slide
   * whose insert was refused goes, and every kept slide keeps what the user
   * typed on it. Typed text the server lacks is saved again. Only another
   * writer can change the count; then nothing can be matched, so the
   * server's slides load as they are ('reloaded'). `reload` asks for that
   * even at the same count (a lost save left nothing to match against).
   * `keep` names slides whose copy a late commit wrote over (see
   * copySavedSinceDoubt): they keep the editor's copy, which is saved again.
   * Callers show ONE toast when the result is 'changed' or 'reloaded'.
   * A list from the server goes through takeServerList, which settles a lost
   * slide-list save against it first.
   */
  function takeServerSlides(serverSlides: CarouselSlide[], reload = false, keep?: Set<number>): SlideListSync {
    const prevSlides = slidesRef.current;
    const prevEdits = editsRef.current;
    const synced = serverIdsRef.current;
    const matched = !reload && serverSlides.length === synced.length;
    const ids = matched ? [...synced] : newIds(serverSlides.length);
    // New ids name the server's slides from here on: a lost save still watched
    // for names none of them, so a late commit of it loads as it is.
    if (!matched && listDoubtRef.current) listDoubtRef.current.reloaded = true;
    const local = new Map(prevEdits.map((e, i) => [e.id, { edit: e, slide: prevSlides[i] }]));
    const resave: number[] = [];
    const nextEdits = serverSlides.map((srv, i) => {
      const mine = matched ? local.get(ids[i]) : undefined;
      if (!mine || !(editChanged(mine.edit, mine.slide) || keep?.has(ids[i]))) {
        return seedEditFromSlide(srv, ids[i]);
      }
      // The field save running now (this read is inside it) sends this copy.
      if (serverLacksEdit(mine.edit, srv) && ids[i] !== savingIdRef.current) resave.push(ids[i]);
      return mine.edit;
    });
    const sameList =
      prevEdits.length === ids.length && prevEdits.every((e, i) => e.id === ids[i]);
    // Field saves waiting for a slide that is gone would find nothing; drop them.
    for (const key of Object.keys(slideSaveTimersRef.current)) {
      if (ids.includes(Number(key))) continue;
      clearTimeout(slideSaveTimersRef.current[Number(key)].timer);
      delete slideSaveTimersRef.current[Number(key)];
    }
    syncBusy();
    structVersionRef.current += 1;
    serverIdsRef.current = ids;
    // Typing that waited for a read on a slide this list does not have went
    // with that slide (the toast says the list went back or was reloaded), and
    // the note goes with the last of it.
    const waited = waitingForReadRef.current.size;
    for (const id of [...waitingForReadRef.current]) if (!ids.includes(id)) waitingForReadRef.current.delete(id);
    if (waited > 0 && waitingForReadRef.current.size === 0) {
      setSlideSaveError((m) => (m === SLIDE_SAVE_WAITING_MESSAGE ? null : m));
    }
    serverSlidesRef.current = serverSlides;
    staleRef.current = false;
    slidesRef.current = serverSlides;
    editsRef.current = nextEdits;
    setSlides(serverSlides);
    setEdits(nextEdits);
    // Stay on the slide the user was on, by identity.
    setActiveIndex((prev) => {
      const at = ids.indexOf(prevEdits[prev]?.id ?? -1);
      return at >= 0 ? at : Math.min(prev, Math.max(serverSlides.length - 1, 0));
    });
    for (const id of resave) scheduleSlideSaveRef.current(id);
    if (sameList) return 'same';
    resetSeqRef.current += 1;
    return matched ? 'changed' : 'reloaded';
  }

  /**
   * Settle a slide-list save whose answer was lost against a list read from the
   * server, before that list is mapped onto the editor's ids:
   * - the server holds what was sent: it landed, and its ids are the server's
   *   ('landed');
   * - the server holds the list from before it (or, once seen, anything else
   *   while the editor watches for a late commit): the editor's ids still hold
   *   ('kept'). When the watch is over (`final`), this was its last read: the
   *   save did not commit by now, and the record goes;
   * - neither: another writer changed the list, so nothing can be matched by
   *   position ('reload'). If the save commits even later, that list is loaded
   *   as it is too ('reload'): the editor's ids are new since.
   * Only the copy is compared (sameCopyList): a size render or a compose
   * re-renders every image in between.
   */
  function settleListDoubt(serverSlides: CarouselSlide[]): 'none' | 'landed' | 'kept' | 'reload' {
    const doubt = listDoubtRef.current;
    if (!doubt) return 'none';
    if (sameCopyList(serverSlides, doubt.payload)) {
      listDoubtRef.current = null;
      // After a reload the editor's slides are not the ones it sent: load the
      // list as it is ('reload') rather than map it by ids no slide has.
      if (doubt.reloaded) return 'reload';
      serverIdsRef.current = doubt.sentIds;
      return 'landed';
    }
    if (doubt.seen) {
      if (doubt.final) listDoubtRef.current = null;
      return 'kept';
    }
    // From here on the editor shows the server's list and only watches for the
    // save to commit late (the read may have run before it committed).
    watchForLateCommit(doubt);
    if (sameCopyList(serverSlides, doubt.prior)) {
      serverIdsRef.current = doubt.priorIds;
      return 'kept';
    }
    doubt.reloaded = true;
    return 'reload';
  }

  // Take a list read from the server as the editor's list, by identity, after
  // settling a lost slide-list save against it.
  function takeServerList(serverSlides: CarouselSlide[]): SlideListSync {
    const savedSince = copySavedSinceDoubt();
    const settled = settleListDoubt(serverSlides);
    const sync = takeServerSlides(serverSlides, settled === 'reload', settled === 'landed' ? savedSince : undefined);
    return settled === 'landed' && sync === 'changed' ? 'landed' : sync;
  }

  // The one toast for a list the editor took from the server (none for 'same'
  // or 'failed').
  function showListChange(sync: SlideListSync) {
    const message = slideListChangedMessage(sync);
    if (!message) return;
    if (sync === 'landed') toast.success(message);
    else showErrorToast(message);
  }

  // The size a read of the server (or a restyle's answer) shows. Settles a
  // size pick in doubt, and moves the control (with a toast) when the server
  // holds another size than the editor showed. While a size write of this
  // editor is queued, its pick stays on the control; only the saved size is
  // learned. Another writer's size stops a waiting send (readyToSend), whose
  // refusal is then the one message. A pick whose watch is over (`final`) ends
  // with this read when it shows another size: its render did not land by now.
  function adoptServerSize(size: SecondLineSize | undefined) {
    if (sizeDoubtRef.current?.final && sizeDoubtRef.current.target !== size) sizeDoubtRef.current = null;
    if (!size) return;
    const finished = sizeDoubtRef.current?.target === size;
    if (finished) sizeDoubtRef.current = null;
    if (size === savedSizeRef.current) return;
    savedSizeRef.current = size;
    if (sizePendingRef.current > 0) return;
    if (!finished) sizeAdoptSeqRef.current += 1;
    desiredSizeRef.current = size;
    setSecondLineSize(size);
    const message = sizeAdoptedMessage(size, finished);
    if (finished) toast.success(message);
    else if (sendWaitingRef.current === 0) showErrorToast(message);
  }

  // The server's slides and size, or null when they cannot be read.
  async function readServerCarousel(): Promise<{ slides: CarouselSlide[]; size?: SecondLineSize } | null> {
    try {
      const res = await api.contentKits.get(contentKitId);
      const carousel = res?.data?.carousel;
      if (!res?.success || !Array.isArray(carousel?.slides) || carousel.slides.length === 0) {
        throw new Error('The kit came back without slides');
      }
      return {
        slides: carousel.slides.map(
          (s: Parameters<typeof toEditorSlide>[0]) => toEditorSlide(s) as CarouselSlide,
        ),
        size: carousel.secondLineSize,
      };
    } catch (err) {
      console.error('[carousel] could not read the slides back', err);
      return null;
    }
  }

  // Take a read of the server: its size (see adoptServerSize) and its slides,
  // by identity. No read leaves the editor stale.
  function takeServerRead(read: { slides: CarouselSlide[]; size?: SecondLineSize } | null): SlideListSync {
    if (!read) {
      staleRef.current = true;
      return 'failed';
    }
    adoptServerSize(read.size);
    return takeServerList(read.slides);
  }

  async function reconcileWithServer(): Promise<SlideListSync> {
    return takeServerRead(await readServerCarousel());
  }

  /**
   * Read the server while a slide-list change of the user's is about to be
   * saved, and keep that change: settle what is in doubt, take the size the
   * server holds, and give each slide the images the server holds for it now,
   * by identity. The change then goes out on the server's current images.
   * When the read shows the editor's list is not the one the change was made
   * on (a lost save did not land, or the count changed), the editor takes the
   * server's list instead and the change is dropped, with a toast:
   * 'taken'. 'failed': the server could not be read.
   */
  async function refreshFromServer(): Promise<'kept' | 'taken' | 'failed'> {
    const read = await readServerCarousel();
    if (!read) {
      staleRef.current = true;
      return 'failed';
    }
    adoptServerSize(read.size);
    // Before this read the editor showed what a lost save sent, not knowing if
    // it landed. Otherwise (no doubt, or one already seen) it showed the list
    // from before that save.
    const showedLostSave = listDoubtRef.current !== null && !listDoubtRef.current.seen;
    const savedSince = copySavedSinceDoubt();
    const settled = settleListDoubt(read.slides);
    // The change stands only when the server holds the list it was made on.
    const changeStands =
      settled === 'none' ||
      (settled === 'landed' && showedLostSave) ||
      (settled === 'kept' && !showedLostSave);
    if (!changeStands || read.slides.length !== serverIdsRef.current.length) {
      const sync = takeServerSlides(read.slides, settled === 'reload', settled === 'landed' ? savedSince : undefined);
      // When a lost save committed after the editor went back to the list from
      // before it (the change was made on that list), the toast says both.
      const landedLate = settled === 'landed' && sync === 'changed';
      const message = landedLate ? slideListFailureMessage(null, 'landed') : null;
      if (message) showErrorToast(message);
      else showListChange(sync);
      return 'taken';
    }
    const ids = serverIdsRef.current;
    const onServer = new Map(ids.map((id, i) => [id, read.slides[i]]));
    const next = slidesRef.current.map((s, i) => {
      const srv = onServer.get(editsRef.current[i]?.id ?? -1);
      return srv ? { ...s, publicUrl: srv.publicUrl, backgroundUrl: srv.backgroundUrl } : s;
    });
    serverSlidesRef.current = read.slides;
    staleRef.current = false;
    slidesRef.current = next;
    setSlides(next);
    // Typing that waited for a read can go now (takeServerSlides sends it on
    // the other paths). Not the slide whose save runs this read (that save
    // sends it), nor one on its debounce.
    for (const id of waitingForReadRef.current) {
      if (id !== savingIdRef.current && !slideSaveTimersRef.current[id]) scheduleSlideSaveRef.current(id);
    }
    return 'kept';
  }

  // Inside a queued write: when the editor must read the server first, read
  // it. False means the server could not be read, so the write must not go.
  async function confirmServerList(): Promise<boolean> {
    if (!needsRead()) return true;
    // A slide-list change of the user's is queued behind this write (a lost
    // save the editor still shows, or a change made after this write was
    // queued): keep it, and refresh what the server holds under it.
    if (!listIsServers() && !(staleRef.current && !listDoubtRef.current)) {
      return (await refreshFromServer()) !== 'failed';
    }
    const sync = await reconcileWithServer();
    showListChange(sync);
    return sync !== 'failed';
  }

  // Wait until no write is queued or running (a running write can queue more).
  async function settleQueue() {
    let current: Promise<unknown>;
    do {
      current = queueRef.current;
      await current;
    } while (current !== queueRef.current);
  }

  // Before Post now, Schedule, Download, a restyle or a rebuild: wait for every
  // write, then make sure the editor holds the server's list. Throws (and the
  // caller sends nothing) when the server cannot be read, or when the list or
  // the size changed while this waited: the user has not seen what would go out.
  async function readyToSend(outcome: string) {
    const seq = resetSeqRef.current;
    const sizeSeq = sizeAdoptSeqRef.current;
    sendWaitingRef.current += 1;
    try {
      await settleQueue();
      if (!inSync()) {
        const sync = await enqueueWrite(() => reconcileWithServer());
        if (sync === 'failed' || sync === 'reloaded') {
          // The note about a size taken from another writer waited for this
          // send's refusal (adoptServerSize). This one is about the list, so
          // say the size too.
          if (sizeAdoptSeqRef.current !== sizeSeq) showErrorToast(sizeAdoptedMessage(savedSizeRef.current, false));
          throw new SendBlockedError(sendBlockedMessage(sync, outcome));
        }
      }
      if (sizeAdoptSeqRef.current !== sizeSeq) {
        throw new SendBlockedError(sendBlockedMessage('size', outcome, savedSizeRef.current));
      }
      if (resetSeqRef.current !== seq) throw new SendBlockedError(sendBlockedMessage('changed', outcome));
    } finally {
      sendWaitingRef.current -= 1;
    }
  }

  // Read the server after this editor's writes and take its list by identity.
  // When the count really changed, nothing can be matched: the editor reloads
  // the server's slides and the toast says so (typing still waiting on its
  // debounce cannot be placed, and is not sent by position).
  function recheckList() {
    void enqueueWrite(async () => showListChange(await reconcileWithServer()));
  }

  useEffect(() => {
    syncFnsRef.current = { confirmServerList, readyToSend, recheckList };
  });

  function enqueueStructuralPersist() {
    if (structuralTailRef.current) return;
    enqueueWrite(async () => {
      // Short wait so a burst of drags/inserts becomes one request. It sits
      // inside the queue, so no later field save can overtake it.
      await new Promise((resolve) => setTimeout(resolve, 300));
      structuralTailRef.current = false;
      dropSpentDoubts();
      if (staleRef.current && !listDoubtRef.current) {
        // An earlier failure left the server unread: read it first. The list
        // it brings back replaces this change, so there is nothing to send.
        const sync = await reconcileWithServer();
        const message =
          sync === 'failed'
            ? SAVE_ERROR_MESSAGE
            : slideListFailureMessage(null, sync) ?? null;
        if (message) {
          setSlideSaveError(message);
          showErrorToast(message);
        }
        return;
      }
      if (needsRead()) {
        // A lost save or a size pick is in doubt: read the server first. This
        // change still goes, on the images the server holds now, unless the
        // read shows it was made on a list the server does not have.
        const refreshed = await refreshFromServer();
        if (refreshed === 'failed') {
          setSlideSaveError(SAVE_ERROR_MESSAGE);
          showErrorToast(SAVE_ERROR_MESSAGE);
        }
        if (refreshed !== 'kept') return;
      }
      const sentIds = editsRef.current.map((e) => e.id);
      const priorIds = serverIdsRef.current;
      const prior = serverSlidesRef.current;
      const payload = mergeEditsIntoSlides(slidesRef.current, editsRef.current);
      try {
        await api.contentKits.updateCarouselSlides(
          contentKitId,
          payload as unknown as Parameters<typeof api.contentKits.updateCarouselSlides>[1],
        );
      } catch (err) {
        console.error('[carousel] failed to persist slide order', err);
        // Read the server back now, inside this write, so nothing queued after
        // it runs on a list the server does not have.
        const read = await readServerCarousel();
        if (!saveMayHaveLanded(err)) {
          // A clear refusal: nothing was saved.
          const sync = takeServerRead(read);
          const message = slideListFailureMessage(err, sync) ?? SAVE_ERROR_MESSAGE;
          setSlideSaveError(message);
          showErrorToast(message);
          return;
        }
        if (read && sameCopyList(read.slides, payload)) {
          // The answer was lost after the server saved: it holds what was sent.
          savedSlideList(sentIds, payload);
          return;
        }
        // No answer: the server may hold what was sent, now or later. Keep the
        // save in doubt until a read settles it (settleListDoubt).
        listDoubtRef.current = { kit: contentKitId, sentIds, payload, priorIds, prior, seen: false };
        if (!read) {
          staleRef.current = true;
          setSlideSaveError(SLIDE_SAVE_UNCONFIRMED_MESSAGE);
          showErrorToast(SLIDE_SAVE_UNCONFIRMED_MESSAGE);
          return;
        }
        const sync = takeServerRead(read);
        const message = slideListFailureMessage(err, sync) ?? SAVE_ERROR_MESSAGE;
        setSlideSaveError(message);
        showErrorToast(message);
        return;
      }
      savedSlideList(sentIds, payload);
    });
    structuralTailRef.current = true;
  }

  // A slide-list save landed: the server holds `payload`, in the editor's ids.
  // Nothing is in doubt any more: the server's whole list is the one sent, and
  // it saved, so no size render was running.
  function savedSlideList(sentIds: number[], payload: CarouselSlide[]) {
    notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
    serverIdsRef.current = sentIds;
    serverSlidesRef.current = payload;
    listDoubtRef.current = null;
    sizeDoubtRef.current = null;
    // It carried every slide's copy, typing that waited for a read included,
    // so the note that it waits goes too.
    waitingForReadRef.current.clear();
    setSlideSaveError((m) => (m === SLIDE_SAVE_WAITING_MESSAGE ? null : m));
    // The page under the editor re-reads the kit, so a reopen starts from it.
    onCarouselUpdate();
  }

  function applyStructuralChange(nextSlides: CarouselSlide[], nextEdits: SlideEdit[], nextActive: number) {
    structVersionRef.current += 1;
    slidesRef.current = nextSlides;
    editsRef.current = nextEdits;
    setSlides(nextSlides);
    setEdits(nextEdits);
    setActiveIndex(nextActive);
    // Unfired field saves are keyed by the old slideNumbers. Their content
    // rides in the merged payload below, so drop them.
    cancelPendingFieldSaves();
    enqueueStructuralPersist();
  }

  function handleReorder(from: number, to: number) {
    if (sizePendingRef.current > 0 || restyleBusyRef.current) return;
    const next = reorderSlides(slidesRef.current, from, to, currentPreset) as CarouselSlide[];
    const nextEdits = [...editsRef.current];
    const [moved] = nextEdits.splice(from, 1);
    nextEdits.splice(to, 0, moved);
    applyStructuralChange(next, nextEdits, to);
  }

  function handleInsert(index: number) {
    if (sizePendingRef.current > 0 || restyleBusyRef.current) return;
    const makeBlank = (): CarouselSlide =>
      ({
        slideNumber: 0,
        text: '',
        imageUrl: '',
        publicUrl: '',
        template: 'tweet-style',
        backgroundUrl: '',
        structured: { headline: '', body: '' },
      } as unknown as CarouselSlide);
    const next = insertBlankSlide(slidesRef.current, index, makeBlank, currentPreset) as CarouselSlide[];
    const blankEdit: SlideEdit = {
      id: newIds(1)[0],
      text: '',
      position: { x: 0.5, y: 0.5 },
      backgroundImageUrl: undefined,
      redKeyword: undefined,
      structured: { headline: '', body: '' },
    };
    const nextEdits = [...editsRef.current];
    nextEdits.splice(index, 0, blankEdit);
    applyStructuralChange(next, nextEdits, index);
  }

  function handleDelete(index: number) {
    if (sizePendingRef.current > 0 || restyleBusyRef.current) return;
    const target = slidesRef.current[index];
    const targetEdit = editsRef.current[index];
    // Judge "blank" on what the user sees (their edit), not the server copy.
    if (!isBlankSlide({ ...target, text: targetEdit?.text ?? target.text, structured: targetEdit?.structured ?? target.structured })) {
      const ok = window.confirm('Delete this slide? Its text will be lost.');
      if (!ok) return;
    }
    const next = deleteSlide(slidesRef.current, index, currentPreset) as CarouselSlide[];
    const nextEdits = [...editsRef.current];
    nextEdits.splice(index, 1);
    applyStructuralChange(next, nextEdits, Math.min(index, next.length - 1));
  }

  // Pick a size: the preview redraws at once, then one queued write re-renders
  // the stored images. Clicks while a write is queued but not started only move
  // the target; the task reads the latest target when it starts.
  function handlePickSize(next: SecondLineSize) {
    if (restyleBusyRef.current) return;
    const idle = sizePendingRef.current === 0;
    setSecondLineSize(next);
    desiredSizeRef.current = next;
    if (sizeTailRef.current) return;
    sizeTailRef.current = true;
    sizePendingRef.current += 1;
    setSizeBusy(true);
    // Clicking the size the carousel already has still records it as the user's pick.
    const force = idle && next === savedSizeRef.current;
    let attemptedSize: SecondLineSize | null = null;
    // Set when the pick got no clear answer and the server still showed the old size.
    let inDoubt = false;
    enqueueWrite(async () => {
      sizeTailRef.current = false;
      // Read the server first when something is in doubt, so the saved size
      // and the slide ids below are the server's. The answer is the server's
      // full list anyway, so the pick still goes when the read fails.
      if (needsRead()) await confirmServerList();
      const target = desiredSizeRef.current;
      attemptedSize = target;
      if (!force && target === savedSizeRef.current) return;
      const startVersion = structVersionRef.current;
      let rendered: RenderedSlideInput[] | undefined;
      try {
        const response = await api.contentKits.setSecondLineSize(contentKitId, target);
        rendered = response?.data?.slides;
      } catch (err) {
        // No clear answer (a dropped connection or the long timeout): the
        // server may have saved the size anyway. Read it back. If it did,
        // carry on as if the answer had come. If not, its render may still
        // finish: keep the pick in doubt, so the next write or send reads the
        // server first and takes the size and images it holds (adoptServerSize).
        if (!sizeSaveMayHaveLanded(err)) throw err;
        const read = await readServerCarousel();
        if (!read || read.size !== target) {
          // The slide list is unchanged (a render keeps it); the doubt alone
          // makes the next write or send read the server first.
          sizeDoubtRef.current = sizeDoubtFor(contentKitId, target);
          inDoubt = true;
          if (read) {
            if (read.size) savedSizeRef.current = read.size;
            showListChange(takeServerList(read.slides));
          }
          throw err;
        }
        rendered = read.slides;
      }
      savedSizeRef.current = target;
      sizeDoubtRef.current = null;
      // The size is saved (it is a fingerprinted field of the post): tell the note.
      notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
      let sync: SlideListSync = 'same';
      if (
        rendered &&
        structVersionRef.current === startVersion &&
        inSync() &&
        rendered.length === slidesRef.current.length
      ) {
        // The editor holds the server's list in the server's order, so the
        // new images fold in by position.
        const folded = foldRenderedSlides(slidesRef.current, rendered);
        slidesRef.current = folded;
        setSlides(folded);
      } else if (rendered && structVersionRef.current === startVersion) {
        // The editor's list is not the server's (an earlier slide-list save
        // failed and the server could not be read then, or a lost save is in
        // doubt). Folding by position would pair images and copy from
        // different slides, so take the server's slides by identity instead,
        // after judging a lost save against them (see takeServerList).
        sync = takeServerList(rendered.map((raw) => normalizeServerSlide(raw as RestyledSlide)));
      } else {
        // No slides in the answer, or the list moved while the size rendered
        // (a reopen reseeded it; this answer may be older): read the server.
        sync = await reconcileWithServer();
      }
      showListChange(sync);
      onCarouselUpdate();
    })
      .catch((err) => {
        console.error('[carousel] failed to change the second line size', err);
        // Revert only this write's own pick. A later click (a new queued write)
        // keeps its target and runs next.
        if (desiredSizeRef.current === attemptedSize) {
          sizeTailRef.current = false;
          desiredSizeRef.current = savedSizeRef.current;
          setSecondLineSize(savedSizeRef.current);
        }
        const plain = inDoubt ? SIZE_UNCONFIRMED_MESSAGE : sizeSaveErrorMessage(err);
        if (plain) showErrorToast(plain);
        else showErrorToast(err, 'changing the text size');
      })
      .finally(() => {
        sizePendingRef.current -= 1;
        if (sizePendingRef.current === 0) setSizeBusy(false);
      });
  }

  const hasBackground = slides.some(s => !!s.backgroundUrl);
  // hasEdits drives whether the download flow flushes overrides to the
  // backend re-render path. Must detect ANY editable change — text,
  // structured fields, position, photo, redKeyword — otherwise stale
  // cached publicUrls get served when the user edits only a structured
  // field (e.g., just the headline) and clicks Download.
  const hasEdits = edits.some((e, i) => {
    const s = slides[i];
    if (!s) return false;
    if (e.text !== s.text) return true;
    if (e.backgroundImageUrl && e.backgroundImageUrl !== s.backgroundImageUrl) return true;
    if (e.redKeyword) return true;
    if (e.position && (e.position.x !== 0.5 || e.position.y !== 0.5)) return true;
    if (e.structured && JSON.stringify(e.structured) !== JSON.stringify(s.structured ?? {})) {
      return true;
    }
    return false;
  });

  // Download reads this after it waits for the queue, so text typed during the
  // wait counts (the click-time hasEdits would be stale).
  hasEditsRef.current = hasEdits;

  const seededForRef = useRef<{ open: boolean; kit: string } | null>(null);
  useEffect(() => {
    const prev = seededForRef.current;
    seededForRef.current = { open, kit: contentKitId };
    // Seeded while closed too, so the first render after opening has its slides.
    const reopened = !prev || prev.open !== open || prev.kit !== contentKitId;
    // Only the count changed while open, and it matches the server's list as
    // this editor last saw it: the parent re-read the server after this
    // editor's own write. Keep local state, or unsaved typing would be wiped.
    if (!reopened && initialSlides.length === serverIdsRef.current.length) return;
    if (!reopened) {
      // The page re-read the kit while the editor is open, and its count is
      // not the server's as this editor knows it: another writer changed it,
      // or the re-read is older than this editor's own save. Read the server
      // instead of trusting the page (see recheckList).
      syncFnsRef.current.recheckList();
      return;
    }
    // A record of a lost save or a size pick belongs to the kit it was made on,
    // and so does typing that waits for a read.
    dropSpentDoubt(listDoubtRef, contentKitId);
    if (prev?.kit !== contentKitId && waitingForReadRef.current.size > 0) {
      waitingForReadRef.current.clear();
      setSlideSaveError((m) => (m === SLIDE_SAVE_WAITING_MESSAGE ? null : m));
    }
    // Typing that waits for a read is tried again now (its save reads first).
    for (const id of waitingForReadRef.current) {
      if (!slideSaveTimersRef.current[id]) scheduleSlideSaveRef.current(id);
    }
    // Typing still waiting on its debounce goes out first, as typed.
    const waiting = slideSaveTimersRef.current;
    slideSaveTimersRef.current = {};
    for (const t of Object.values(waiting)) {
      clearTimeout(t.timer);
      t.fire();
    }
    // A lost slide-list save still in doubt was recorded against the slides
    // the ids named before this reseed.
    const doubt = listDoubtRef.current;
    // The page shows what that save sent: it landed, so the save's own ids
    // name the page's slides (a field save fired above then finds its own
    // slide, not the one that sat at its old place). That commit wrote the
    // copy from before over copy this editor saved after the record: those
    // slides keep the editor's copy, and it is saved again.
    const sent = doubt && !doubt.reloaded && sameCopyList(initialSlides, doubt.payload) ? doubt : null;
    const savedSince = sent ? copySavedSinceDoubt() : new Set<number>();
    // Same count as the server list the editor knew: keep those ids, so a
    // field save still waiting in the queue finds its slide.
    const keptIds = initialSlides.length === serverIdsRef.current.length;
    const ids = sent ? [...sent.sentIds] : keptIds ? [...serverIdsRef.current] : newIds(initialSlides.length);
    const typed = new Map(editsRef.current.map((e) => [e.id, e]));
    // Typing that waits for a read keeps its slide's copy too, so a save that
    // fails again leaves it in the editor, to go out later.
    const keep = (id: number) => savedSince.has(id) || waitingForReadRef.current.has(id);
    const seeded = initialSlides.map((s, i) => {
      const seed = seedEditFromSlide(s, ids[i]);
      const mine = keep(ids[i]) ? typed.get(ids[i]) : undefined;
      return mine ? { ...seed, text: mine.text, structured: mine.structured } : seed;
    });
    if (sent) {
      listDoubtRef.current = null;
    } else if (doubt) {
      // The editor now shows another list than the one it sent: only watch
      // for a late commit. The ids still name the slides they named in the
      // record only when the page shows the server's list as this editor
      // knew it, slide for slide: with its own field saves, or from before
      // them (the page may have re-read before one landed). Otherwise that
      // commit is loaded as it is (settleListDoubt).
      watchForLateCommit(doubt);
      const known = serverSlidesRef.current;
      const pageIsKnown =
        keptIds &&
        initialSlides.every(
          (s, i) =>
            (known[i] !== undefined && sameSlideCopy(s, known[i])) ||
            (doubt.prior[i] !== undefined && sameSlideCopy(s, doubt.prior[i])),
        );
      if (!pageIsKnown) doubt.reloaded = true;
    }
    structVersionRef.current += 1;
    serverIdsRef.current = ids;
    serverSlidesRef.current = initialSlides;
    staleRef.current = false;
    slidesRef.current = initialSlides;
    editsRef.current = seeded;
    setSlides(initialSlides);
    setEdits(seeded);
    // Typing fired above carries its own copy.
    for (const id of savedSince) if (!(id in waiting)) scheduleSlideSaveRef.current(id);
    // Clamp activeIndex when slides shrink (e.g., post-restyle: original 10
    // branded-overlay → user picks Tweet Card → regenerate returns 5 slides
    // via text-parsing fallback). Without this, activeIndex stays out of
    // bounds, slides[activeIndex] becomes undefined, the modal early-returns
    // null, and the parent's open state stays stuck → carousel card looks
    // dead because clicking re-sets an already-true state. Bug 4 from the
    // 2026-05-07 test surface.
    if (initialSlides.length > 0) {
      setActiveIndex((prev) => Math.min(prev, initialSlides.length - 1));
    }
    // Re-init only when the modal opens, the kit changes, or the slide count
    // changes (e.g. post-regen). NOT on every initialSlides reference change —
    // the parent rebuilds that array on every render, so depending on it would
    // wipe local edits any time React re-rendered the parent (e.g. subscription
    // poll between typing and clicking Post Now). The local add/delete/reorder
    // ops update setEdits directly, so they're unaffected.
  }, [open, contentKitId, initialSlides.length]);

  // Whether the editor was open on this kit when the page's size last came in.
  const sizeSeenForRef = useRef<{ open: boolean; kit: string } | null>(null);
  useEffect(() => {
    const seen = sizeSeenForRef.current;
    sizeSeenForRef.current = { open, kit: contentKitId };
    if (sizePendingRef.current > 0) return;
    const next = serverSecondLineSize ?? 'small';
    const stayedOpen = open && seen?.open === true && seen.kit === contentKitId;
    if (stayedOpen && next !== savedSizeRef.current) {
      // The page re-read shows a size this editor did not save: another writer
      // changed it, a size pick in doubt finished, or the re-read is older. Its
      // images are not in the editor, so read the server and take its size and
      // images together (adoptServerSize moves the control, with a toast, and
      // settles the pick in doubt when it shows that size).
      syncFnsRef.current.recheckList();
      return;
    }
    // The page shows the size this editor knows, or the editor opened, closed
    // or moved to another kit (the reseed took the page's slides, so the
    // page's size goes with them). A page size that is the one a pick in
    // doubt asked for settles that pick.
    dropSpentDoubt(sizeDoubtRef, contentKitId);
    const doubt = sizeDoubtRef.current;
    if (doubt && next === doubt.target) {
      sizeDoubtRef.current = null;
      if (open && next !== savedSizeRef.current) toast.success(sizeAdoptedMessage(next, true));
    }
    savedSizeRef.current = next;
    desiredSizeRef.current = next;
    setSecondLineSize(next);
  }, [open, contentKitId, serverSecondLineSize]);

  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      const el = document.activeElement;
      const isTyping = el?.tagName === 'TEXTAREA' || el?.tagName === 'INPUT';
      if (e.key === 'ArrowLeft' && !isTyping) setActiveIndex((p) => Math.max(0, p - 1));
      if (e.key === 'ArrowRight' && !isTyping) setActiveIndex((p) => Math.min(slides.length - 1, p + 1));
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose, slides.length]);

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === backdropRef.current) onClose();
  };

  // Patch one slide's edit, by identity: a handler from the last render can run
  // after a reset reordered the list and before React rendered it, and its
  // index would then point at another slide. Refused while a rebuild runs (a
  // restyle or Prepare: see restyleBusyRef).
  const updateEdit = useCallback((id: number, patch: Partial<SlideEdit>) => {
    if (restyleBusyRef.current) return false;
    editsRef.current = editsRef.current.map((e) => (e.id === id ? { ...e, ...patch } : e));
    setEdits((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    return true;
  }, []);

  // Debounced PATCH for per-slide edits (structured fields, or the legacy
  // text box). 600ms cadence matches the post-caption pattern; long enough
  // for a fast typist to finish a thought, short enough that "Saving…"
  // feedback feels real. Timers are keyed by slide id. A timer that fires
  // takes the slide's text as typed and hands the write to the shared queue;
  // the write finds the slide's place on the server when it runs (earlier
  // writes in the queue can move it). Structural ops cancel unfired timers:
  // their text rides in the slide-list save. `savingSlide` holds a slide id.
  const scheduleSlideSave = useCallback(
    (id: number) => {
      const existing = slideSaveTimersRef.current[id];
      if (existing) clearTimeout(existing.timer);
      const fire = () => {
        const edit = editsRef.current.find((e) => e.id === id);
        if (!edit) return;
        const patch = fieldSavePatch(edit);
        void enqueueWrite(async () => {
          // A read below sees the server without this copy: this save sends it.
          savingIdRef.current = id;
          try {
            if (!(await syncFnsRef.current.confirmServerList())) {
              // Nothing was sent: the label says so (not "Saved", nor an older error).
              waitingForReadRef.current.add(id);
              setSlideSaveError(SLIDE_SAVE_WAITING_MESSAGE);
              return;
            }
            // Not on the server (an added slide whose save has not landed, or a
            // slide the server no longer has): nothing to address. Its text
            // rides in the next slide-list save, or the reset kept it locally.
            // Either way it no longer waits for a read.
            const at = serverIdsRef.current.indexOf(id);
            if (at < 0) {
              if (waitingForReadRef.current.delete(id) && waitingForReadRef.current.size === 0) {
                setSlideSaveError((m) => (m === SLIDE_SAVE_WAITING_MESSAGE ? null : m));
              }
              return;
            }
            setSavingSlide(id);
            setSlideSaveError(null);
            try {
              await api.contentKits.updateSlide(contentKitId, at + 1, patch);
              notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
              // Typing that waited for a read is saved now (at a close, say), and
              // the page under the editor has not seen it: it re-reads the kit,
              // so a reopen starts from this copy, not the one before it.
              if (waitingForReadRef.current.delete(id)) onCarouselUpdate();
              // The server's copy of that slide is now the patch (merged, as the server merges it).
              serverSlidesRef.current = serverSlidesRef.current.map((s, i) =>
                i !== at
                  ? s
                  : {
                      ...s,
                      ...(patch.text !== undefined ? { text: patch.text } : {}),
                      ...(patch.structured ? { structured: { ...(s.structured || {}), ...patch.structured } } : {}),
                    },
              );
            } catch (err) {
              console.error('Failed to save slide edit', err);
              setSlideSaveError(SAVE_ERROR_MESSAGE);
            } finally {
              setSavingSlide((curr) => (curr === id ? null : curr));
            }
          } finally {
            savingIdRef.current = null;
          }
        });
      };
      const timer = setTimeout(() => {
        delete slideSaveTimersRef.current[id];
        fire();
      }, 600);
      slideSaveTimersRef.current[id] = { timer, fire };
      syncBusy();
    },
    [contentKitId, enqueueWrite, syncBusy, onCarouselUpdate],
  );
  useEffect(() => {
    scheduleSlideSaveRef.current = scheduleSlideSave;
  }, [scheduleSlideSave]);

  const handleStructuredFieldChange = useCallback(
    (slideIndex: number, field: keyof StructuredFields, value: string) => {
      const shown = edits[slideIndex];
      if (!shown) return;
      // The slide the user typed on, as it is now (a reset may have moved it).
      const edit = editsRef.current.find((e) => e.id === shown.id) ?? shown;
      const merged: StructuredFields = {
        ...(edit.structured || {}),
        [field]: value,
      };
      // updateEdit also sets the ref: the timer reads the edit when it fires.
      if (!updateEdit(edit.id, { structured: merged })) return;
      // Re-bake the displayed/exported PNG after the jsonb PATCH settles so
      // the filmstrip + export reflect the copy edit instead of going stale.
      scheduleRebakeRef.current();
      scheduleSlideSave(edit.id);
    },
    [edits, scheduleSlideSave, updateEdit],
  );

  // Legacy (non-structured) slides edit one text box. It used to be local
  // state only, so the edit vanished on refresh.
  const handleLegacyTextChange = useCallback(
    (slideIndex: number, value: string) => {
      const edit = edits[slideIndex];
      if (!edit) return;
      if (!updateEdit(edit.id, { text: value })) return;
      scheduleSlideSave(edit.id);
    },
    [edits, scheduleSlideSave, updateEdit],
  );

  // On unmount, send every unfired field save into the queue instead of
  // dropping it (closing the editor within the debounce window used to lose
  // the last edit). The reload guard is released by the queue draining
  // (syncBusy in enqueueWrite), not here, so queued writes stay protected.
  useEffect(() => {
    // One Set for the editor's life: it is only changed in place.
    const waitingForRead = waitingForReadRef.current;
    return () => {
      // Typing that waits for a read gets one more try too (its save reads first).
      for (const id of waitingForRead) {
        if (!slideSaveTimersRef.current[id]) scheduleSlideSaveRef.current(id);
      }
      const pending = Object.values(slideSaveTimersRef.current);
      slideSaveTimersRef.current = {};
      for (const t of pending) {
        clearTimeout(t.timer);
        t.fire();
      }
      if (rebakeTimer.current) clearTimeout(rebakeTimer.current);
      syncBusy();
    };
  }, [syncBusy]);

  // Debounced PATCH for the per-carousel post caption. Mirrors the clip
  // editor's pattern (ClipEditorModal:195-208). 600ms cadence lets a fast
  // typist edit without firing a save per keystroke. The local
  // postCaptionDraft is the source of truth for what the user sees while
  // they type; the PATCH catches up after they pause.
  const captionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlePostCaptionChange = useCallback(
    (next: string) => {
      setPostCaptionDraft(next);
      if (captionSaveTimerRef.current) clearTimeout(captionSaveTimerRef.current);
      captionSaveTimerRef.current = setTimeout(async () => {
        setSavingCaption(true);
        try {
          await api.contentKits.update(contentKitId, { carouselSuggestedCaption: next });
          notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
        } catch (err) {
          console.error('Failed to save carousel caption', err);
          showErrorToast('Could not save caption changes. Please try again.');
        } finally {
          setSavingCaption(false);
        }
      }, 600);
    },
    [contentKitId],
  );

  // A compose or regenerate response rendered at a size other than the saved
  // one (another replica raced the size save) must not be folded in.
  const rendersAtOtherSize = (carousel: unknown) => {
    const size = (carousel as { secondLineSize?: string } | null | undefined)?.secondLineSize;
    return size !== undefined && size !== savedSizeRef.current;
  };

  /**
   * Run a compose-only regenerate using the given overrides and swap the
   * resulting slide URLs into local state. Shared by handlePhotoSelect
   * (immediate, photo swap) and the auto-debounced text-edit watcher
   * below. composeOnly:true skips the LLM and the full canvas pipeline
   * for two-phase templates; for branded-overlay it re-renders single-pass
   * via renderSlideToBuffer (~2-3s for 10 slides).
   */
  const runComposeOnlyRefresh = useCallback(
    async (overrides: Array<{ text: string; textPosition: { x: number; y: number }; structured?: StructuredFields; backgroundImageUrl?: string; redKeyword?: string }>) => {
      const startVersion = structVersionRef.current;
      const response = await api.contentKits.regenerateCarousel(contentKitId, {
        designPreset: (currentPreset as 'auto' | 'tweet-style' | 'text-box' | 'branded-overlay' | 'quote-card' | 'stats-card') || 'auto',
        composeOnly: true,
        slideOverrides: overrides,
      });
      if (response.success && response.data?.carousel?.slides) {
        const composed = response.data.carousel.slides;
        // The server saved the compose (a photo is a fingerprinted field): tell the note.
        notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
        // A reorder/insert/delete/restyle happened while this request was in
        // flight: its slides are in the old order, so applying them would
        // corrupt local state (and the next structural payload). Drop it and
        // bake again from the current state.
        if (structVersionRef.current !== startVersion) {
          rebakeDirty.current = true;
          return;
        }
        // Same version but a different count: the server and this editor
        // disagree (e.g. an insert whose write failed). Drop the response and
        // do NOT re-arm, or every bake would loop on the same mismatch.
        if (composed.length !== slidesRef.current.length) return;
        // Not folded, but the parent re-reads the server so a photo change still shows.
        if (rendersAtOtherSize(response.data.carousel)) {
          onCarouselUpdate();
          return;
        }
        setSlides((prev) => foldRenderedSlides(prev, composed));
        onCarouselUpdate();
      }
    },
    [contentKitId, currentPreset, onCarouselUpdate],
  );

  // Keep a live ref to edits so the debounced re-bake reads the latest
  // values, not the snapshot captured when the timer was scheduled.
  useEffect(() => {
    editsRef.current = edits;
  }, [edits]);
  useEffect(() => {
    slidesRef.current = slides;
  }, [slides]);

  // Build the canonical slideOverrides payload from the current edits.
  // Mirrors the handleDownload override shape so the on-edit re-bake and the
  // terminal-action bake produce identical PNGs.
  const buildOverrides = useCallback(
    () =>
      editsRef.current.map((e) => ({
        text: e.text,
        textPosition: e.position,
        structured: e.structured,
        backgroundImageUrl: e.backgroundImageUrl,
        redKeyword: e.redKeyword,
      })),
    [],
  );

  // Run a re-bake now. Overlap guard: if a bake is already in flight, mark
  // dirty and let the in-flight one reschedule on completion, so we always
  // converge on the latest edits without stacking requests.
  const runRebake = useCallback(async () => {
    if (rebakeInFlight.current) {
      rebakeDirty.current = true;
      return;
    }
    // Eligibility is checked at FIRE time, not schedule time:
    // handlePhotoSelect calls scheduleRebake synchronously after setEdits,
    // so a schedule-time check would read pre-photo state and skip the very
    // first photo picked on an all-tweet-style carousel. By the debounce
    // deadline editsRef has settled and the photo override unlocks the
    // server-side restyle rebake (legacy → branded-overlay). Text-only edits
    // on single-pass carousels still no-op here and keep the manual
    // "Refresh preview" banner.
    const overrides = buildOverrides();
    if (!canRebake(slides, overrides)) return;
    rebakeInFlight.current = true;
    setRebaking(true);
    try {
      // Queued so it never reads the server before a pending save or
      // structural write has landed; overrides are rebuilt at send time.
      await enqueueWrite(async () => {
        // Compose pairs overrides with the server's slides by position: never
        // send it while the editor's list is not the server's.
        if (!(await syncFnsRef.current.confirmServerList())) return;
        if (!listIsServers()) {
          // A slide-list save is queued behind this bake: bake after it.
          // (Not inSync(): while a lost save is only watched for, the list
          // is the server's and the bake must still run.)
          rebakeDirty.current = true;
          return;
        }
        return runComposeOnlyRefresh(buildOverrides());
      });
    } catch (err) {
      console.error('Failed to refresh carousel preview', err);
    } finally {
      rebakeInFlight.current = false;
      setRebaking(false);
      if (rebakeDirty.current) {
        rebakeDirty.current = false;
        scheduleRebakeRef.current();
      }
    }
  }, [slides, buildOverrides, runComposeOnlyRefresh, enqueueWrite]);

  // Debounced trigger for the server re-bake of slide.publicUrl. Always
  // schedules; runRebake decides eligibility at fire time (canRebake in
  // carousel-editor-rules.ts) so a just-picked photo override is visible to
  // the check. 1000ms cadence sits above the 600ms structured PATCH so the
  // jsonb persists first.
  const scheduleRebake = useCallback(() => {
    if (rebakeTimer.current) clearTimeout(rebakeTimer.current);
    rebakeTimer.current = setTimeout(() => {
      void runRebake();
    }, 1000);
  }, [runRebake]);

  // Expose the latest scheduleRebake through a ref so the edit handlers
  // defined above (handleStructuredFieldChange) can fire it without a
  // forward reference.
  useEffect(() => {
    scheduleRebakeRef.current = scheduleRebake;
  }, [scheduleRebake]);

  /**
   * User picked a different photo from the rail. Update local state — the
   * preview canvas re-renders automatically via the renderSlide effect.
   * No server round-trip; the new photo is baked into the export at
   * Download / Post / Schedule time.
   */
  const handlePhotoSelect = useCallback(
    (slideIndex: number, photoUrl: string) => {
      const edit = edits[slideIndex];
      if (!edit || !updateEdit(edit.id, { backgroundImageUrl: photoUrl })) return;
      // Bake the applied photo into the server PNG now, not just at export.
      scheduleRebakeRef.current();
      // Offer "Apply to all" on the first photo picked (FUL-29: users missed
      // the button). Once another slide has a photo the user is choosing
      // per-slide photos (FUL-48), so stay quiet rather than invite them to
      // overwrite those choices. Fixed toast id dedupes repeat prompts.
      const effectiveBackgrounds = slides.map(
        (s, i) => editsRef.current[i]?.backgroundImageUrl ?? s.backgroundImageUrl,
      );
      if (shouldOfferApplyToAll(slideIndex, effectiveBackgrounds)) {
        toast(`Apply this photo to all ${slides.length} slides?`, {
          id: 'carousel-apply-photo-all',
          action: {
            label: 'Apply to all',
            onClick: () => applyPhotoToAllRef.current(photoUrl),
          },
        });
      }
    },
    [slides, edits, updateEdit],
  );

  /**
   * Apply the active slide's photo to every slide. Body slides render the
   * photo with a heavier dark overlay (renderBrandedOverlayBody), so text
   * stays readable. Same local-state-only mechanics as handlePhotoSelect:
   * the per-slide overrides are baked in at Download / Post / Schedule.
   */
  const handleApplyPhotoToAll = useCallback(
    (photoUrl?: string) => {
      const url =
        photoUrl ?? edits[activeIndex]?.backgroundImageUrl ?? slides[activeIndex]?.backgroundImageUrl;
      if (!url || restyleBusyRef.current) return;
      editsRef.current = editsRef.current.map((e) => ({ ...e, backgroundImageUrl: url }));
      setEdits((prev) => prev.map((e) => ({ ...e, backgroundImageUrl: url })));
      scheduleRebakeRef.current();
    },
    [activeIndex, edits, slides],
  );

  // Expose the latest apply-to-all through a ref so the photo-pick prompt
  // toast (whose callback captures a stale activeIndex) always applies the
  // photo it was raised for.
  useEffect(() => {
    applyPhotoToAllRef.current = handleApplyPhotoToAll;
  }, [handleApplyPhotoToAll]);

  /**
   * Client-side preview render. Mirrors the backend canvas pipeline so
   * what shows in the editor IS what gets exported. Replaced the old
   * 1.5s auto-debounced server compose — we no longer round-trip on
   * every keystroke.
   *
   * Only branded-overlay templates render client-side (the legacy
   * single-pass templates bake text into the cached background PNG and
   * can't be recomposed without the full server pipeline). For those,
   * the preview falls back to the server's publicUrl + DraggableTextOverlay.
   *
   * Server-side compose still runs at terminal moments: Download (handleDownload)
   * and the VisualPostActions Post-now / Schedule paths. Those send the
   * current edits as overrides so the final asset matches the editor preview.
   */
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    const slide = slides[activeIndex];
    const edit = edits[activeIndex];
    if (!canvas || !slide || !edit) return;
    if (!supportsClientRender(slide.template)) return;

    const config: SlideConfig = {
      templateType: slide.template as TemplateType,
      text: edit.text,
      slideNumber: slide.slideNumber,
      totalSlides: slides.length,
      aspectRatio: '4:5',
      backgroundImageUrl: edit.backgroundImageUrl ?? slide.backgroundImageUrl,
      designSystem: BRANDED_OVERLAY_PRESET,
      redKeyword: edit.redKeyword,
      // Pass structured edits through so the renderer uses headline/body/subtitle
      // as the source of truth instead of falling back to plain text parsing.
      // Branded-overlay templates only — legacy templates ignore `structured`.
      structured: edit.structured,
      secondLineSize,
    };
    setCanvasRenderFailed(false);
    let cancelled = false;
    renderSlide(canvas, config).catch((err) => {
      if (!cancelled) {
        console.warn('Carousel preview render failed', err);
        setCanvasRenderFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, activeIndex, slides, edits, secondLineSize]);

  // Prepare backgrounds for drag editing (only for non-tweet templates)
  const handlePrepareEditing = useCallback(async () => {
    if (preparing || hasBackground) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPreparing(true);
    // Its answer reseeds every slide, like a restyle's: edits wait for it.
    handleRestyleBusy(true);
    try {
      // Overrides pair with the server's slides by position.
      await syncFnsRef.current.readyToSend('the editor was not prepared');
      const response = await api.contentKits.regenerateCarousel(contentKitId, {
        designPreset: (currentPreset as any) || 'auto',
        // Without overrides the server rebuilds from stored content and the
        // user's edits are lost.
        slideOverrides: editsRef.current.map((e) => ({ text: e.text, structured: e.structured })),
      });
      if (controller.signal.aborted) return;
      if (response.success && response.data?.carousel?.slides) {
        const newSlides = response.data.carousel.slides.map(normalizeServerSlide);
        structVersionRef.current += 1;
        cancelPendingFieldSaves();
        slidesRef.current = newSlides;
        setSlides(newSlides);
        const ids = newIds(newSlides.length);
        const newEdits = newSlides.map((s: CarouselSlide, i: number) => seedEditFromSlide(s, ids[i]));
        editsRef.current = newEdits;
        serverIdsRef.current = ids;
        serverSlidesRef.current = newSlides;
        listDoubtRef.current = null;
        staleRef.current = false;
        setEdits(newEdits);
        // The answer's images are at the size it carries (see handleRestyleComplete).
        adoptServerSize(response.data.carousel.secondLineSize);
        // And in the style it carries: the server resolves 'auto' to one.
        if (response.data.carousel.designPreset) setCurrentPreset(response.data.carousel.designPreset);
        // It saved the backgrounds it made: tell the note.
        notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
        onCarouselUpdate();
        if (newSlides.some((s: CarouselSlide) => s.backgroundUrl)) {
          toast.success('Drag text to reposition');
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) showSendError(err, 'preparing editor');
    } finally {
      if (!controller.signal.aborted) setPreparing(false);
      handleRestyleBusy(false);
    }
  }, [preparing, hasBackground, contentKitId, currentPreset, onCarouselUpdate, cancelPendingFieldSaves, handleRestyleBusy]);

  /**
   * Refresh preview for single-pass templates (tweet-style). Calls the
   * backend regenerate with the current text overrides, then swaps the
   * slide image URLs in state so the preview reflects the user's edits.
   * Same code path as the download fallback but doesn't trigger a file
   * download. ~15-30s on the backend (full re-render of all slides).
   */
  const handleRefreshPreview = async () => {
    if (refreshingPreview) return;
    setRefreshingPreview(true);
    try {
      // Overrides pair with the server's slides by position.
      await readyToSend('the preview was not refreshed');
      // Queued behind pending saves and structural writes, and overrides are
      // read at send time, so the rebuild uses what the server now holds.
      let startVersion = structVersionRef.current;
      const response = await enqueueWrite(() => {
        startVersion = structVersionRef.current;
        return api.contentKits.regenerateCarousel(contentKitId, {
          designPreset: (currentPreset as any) || 'auto',
          // structured must ride along — tweet-style edits come through the
          // structured editor (headline/body), and a text-only override list
          // re-rendered the OLD copy while the user's fields said "Saved"
          // (founder repro 2026-07-05). Matches the download path's overrides.
          slideOverrides: editsRef.current.map((e) => ({ text: e.text, structured: e.structured })),
        });
      });
      if (response?.success && response.data?.carousel?.slides) {
        const composed = response.data.carousel.slides;
        // A reorder/insert/delete/restyle landed during the rebuild: its
        // queued write carries the user's order, so keep local state.
        if (structVersionRef.current !== startVersion || composed.length !== slidesRef.current.length) {
          scheduleRebakeRef.current();
          onCarouselUpdate();
          return;
        }
        if (rendersAtOtherSize(response.data.carousel)) {
          onCarouselUpdate();
          return;
        }
        setSlides((prev) => foldRenderedSlides(prev, composed));
        toast.success('Preview updated');
        onCarouselUpdate();
      }
    } catch (err) {
      showSendError(err, 'refreshing preview');
    } finally {
      setRefreshingPreview(false);
    }
  };

  // Download: compose-only for every carousel compose can render, full regenerate
  // only for tweet-style, stored images when nothing changed (chooseDownloadStrategy).
  // We always flush the current edits.structured into the slideOverrides so that
  // download/share renders match the live editor preview — even if the debounced
  // updateSlide PATCH hasn't landed yet. Backend prefers override.structured over
  // the persisted slide.structured at render time.
  const handleDownload = async (slideIndex?: number) => {
    // Every queued write lands first (a pending size save re-renders the stored
    // images), and the editor must hold the server's list.
    setDownloading(true);
    try {
      await readyToSend('nothing was downloaded');
    } catch (err) {
      showSendError(err, 'downloading carousel');
      setDownloading(false);
      return;
    }
    const strategy = chooseDownloadStrategy(slidesRef.current, buildOverrides(), hasEditsRef.current);
    const startVersion = structVersionRef.current;
    // Still download what was rendered, but never let a response from before a
    // structural change overwrite the current slide order.
    const structureMoved = (renderedCount: number) =>
      structVersionRef.current !== startVersion || renderedCount !== slidesRef.current.length;
    try {
      if (strategy === 'compose-only') {
        // Compose onto the stored carousel with every override so photos,
        // red keyword and position survive (no LLM, no rebuild)
        const response = await api.contentKits.regenerateCarousel(contentKitId, {
          designPreset: (currentPreset as any) || 'auto',
          composeOnly: true,
          slideOverrides: editsRef.current.map((e) => ({
            text: e.text,
            textPosition: e.position,
            structured: e.structured,
            backgroundImageUrl: e.backgroundImageUrl,
            redKeyword: e.redKeyword,
          })),
        });
        if (response.success && response.data?.carousel?.slides) {
          const composed = response.data.carousel.slides;
          // Compose saves the photos it was given, so a photo picked just before Download is saved here.
          notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
          if (slideIndex !== undefined) {
            const s = composed[slideIndex];
            if (s) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
          } else {
            for (const s of composed) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
          }
          if (!structureMoved(composed.length) && !rendersAtOtherSize(response.data.carousel)) {
            setSlides((prev) => foldRenderedSlides(prev, composed));
          }
        }
      } else if (strategy === 'full-regenerate') {
        // Single-pass tweet-style that compose-only can't render: full regenerate with text + structured overrides
        const response = await api.contentKits.regenerateCarousel(contentKitId, {
          designPreset: (currentPreset as any) || 'auto',
          slideOverrides: editsRef.current.map((e) => ({
            text: e.text,
            structured: e.structured,
          })),
        });
        if (response.success && response.data?.carousel?.slides) {
          const composed = response.data.carousel.slides;
          if (slideIndex !== undefined) {
            const s = composed[slideIndex];
            if (s) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
          } else {
            for (const s of composed) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
          }
          // Update slides with new renders (structured included so the
          // refresh-banner dirty check clears — same as handleRefreshPreview)
          if (!structureMoved(composed.length) && !rendersAtOtherSize(response.data.carousel)) {
            setSlides((prev) => foldRenderedSlides(prev, composed));
          }
        }
      } else {
        // No edits: download existing composites
        if (slideIndex !== undefined) {
          const s = slidesRef.current[slideIndex];
          if (s) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
        } else {
          for (const s of slidesRef.current) await downloadImage(s.publicUrl, `carousel-slide-${s.slideNumber}.png`);
        }
      }
      toast.success(slideIndex !== undefined ? 'Slide downloaded' : 'All slides downloaded');
    } catch (err) {
      showErrorToast(err, 'downloading carousel');
    } finally {
      setDownloading(false);
    }
  };

  // A restyle rebuilds the slides from what the server holds: send typed text
  // still waiting on its debounce (or for a read) first, and make sure the list
  // is the server's.
  // Resolves false when the slide check refused (its toast says why), which
  // cancels the restyle quietly.
  const prepareRestyle = async () => {
    // Typing that waits for a read goes out too (its save reads first).
    for (const id of waitingForReadRef.current) {
      if (!slideSaveTimersRef.current[id]) scheduleSlideSaveRef.current(id);
    }
    const waiting = Object.values(slideSaveTimersRef.current);
    slideSaveTimersRef.current = {};
    for (const t of waiting) {
      clearTimeout(t.timer);
      t.fire();
    }
    syncBusy();
    try {
      await readyToSend('the style was not changed');
    } catch (err) {
      if (!(err instanceof SendBlockedError)) throw err;
      toast.error(extractErrorMessage(err));
      return false;
    }
    return true;
  };

  // What Post now and Schedule hand the finalizer: one override per slide of
  // `list`, in order. Read after the send guard, so it is the server's list.
  const buildRecipe = (list: SlideEdit[]): FinalizationRecipe => ({
    kind: 'carousel',
    kit_id: contentKitId,
    design_preset: (currentPreset === 'photo-overlay' ? 'auto' : currentPreset) as 'auto' | 'tweet-style' | 'text-box' | 'branded-overlay' | 'quote-card' | 'stats-card',
    // Flush every editable field. Backend finalizer prefers
    // override-wins precedence so a click between editing and
    // posting still ships the right pixels even before the
    // debounced updateSlide PATCH lands.
    slide_overrides: list.map((e) => ({
      text: e.text,
      text_position: e.position,
      structured: e.structured,
      backgroundImageUrl: e.backgroundImageUrl,
      redKeyword: e.redKeyword,
    })),
  });

  const handleRestyleComplete = (carousel: {
    slides: RestyledSlide[];
    designPreset?: string;
    secondLineSize?: SecondLineSize;
  }) => {
    const previous = slidesRef.current;
    const typed = editsRef.current;
    const sameCount = carousel.slides.length === previous.length;
    // A photo ("My Image") restyle goes through compose-only, whose answer
    // carries no `structured` (carousel-edit-service.ts:340-347). The copy is
    // the editor's own: prepareRestyle sent every waiting save and checked that
    // the editor holds the server's list with every write landed, and edits
    // are locked while the restyle runs, so edit i is what the server holds
    // for slide i. (The base slide is older: typing only changes the edit.)
    // Without structured the editor would fall back to the textarea, whose
    // `text` saves the renderer ignores.
    const newSlides = carousel.slides.map((raw, i) => {
      const s = normalizeServerSlide(raw);
      return {
        ...s,
        structured: s.structured ?? (sameCount ? typed[i]?.structured ?? previous[i]?.structured : undefined),
      };
    });
    structVersionRef.current += 1;
    cancelPendingFieldSaves();
    slidesRef.current = newSlides;
    setSlides(newSlides);
    const ids = newIds(newSlides.length);
    const newEdits = newSlides.map((s, i) => seedEditFromSlide(s, ids[i]));
    editsRef.current = newEdits;
    serverIdsRef.current = ids;
    serverSlidesRef.current = newSlides;
    // The restyle answered with the server's whole list. An older lost save is
    // no longer watched for: it would have to commit after this restyle.
    listDoubtRef.current = null;
    staleRef.current = false;
    resetSeqRef.current += 1;
    setEdits(newEdits);
    // Its images are at the size it carries, so the control moves with them.
    // When that is the size a pick in doubt asked for, the pick finished
    // (adoptServerSize settles it). Any other size leaves the pick in doubt:
    // the server's carousel lock is per process, so during a deploy a render
    // on the other instance can still land after this answer (its watch,
    // SIZE_DOUBT_WATCH_MS, bounds that).
    adoptServerSize(carousel.secondLineSize);
    // Clamp activeIndex so we don't end up out of bounds when the new
    // carousel has fewer slides than the old one (Tweet Card text-parsing
    // gives ~5 slides; original branded-overlay was 10).
    if (newSlides.length > 0) {
      setActiveIndex((prev) => Math.min(prev, newSlides.length - 1));
    }
    if (carousel.designPreset) {
      setCurrentPreset(carousel.designPreset);
    }
    // The restyle saved a new template and background: tell the note.
    notifyOutputEdited({ sourceOutputId: `carousel:${contentKitId}`, kitId: contentKitId });
    onCarouselUpdate();
  };

  const activeSlide = slides[activeIndex];
  const activeEdit = edits[activeIndex];
  const coverNeedsEmphasis =
    activeIndex === 0 &&
    activeSlide?.template === 'branded-overlay-cover' &&
    !activeEdit?.redKeyword;
  // Defensive: if `open` says we should be visible but state is invalid (no
  // slides, or activeIndex out of bounds), fire onClose so the parent's
  // open state syncs with reality. Without this, the parent thinks the
  // modal is open but it's rendering null — clicking the carousel card
  // becomes a no-op (re-setting an already-true state). Bug 4 second-layer
  // safety net; the activeIndex clamp above is the primary fix.
  if (open && (slides.length === 0 || !activeSlide || !activeEdit)) {
    queueMicrotask(() => onClose());
    return null;
  }
  if (!open || slides.length === 0 || !activeSlide || !activeEdit) return null;

  const previewImageUrl = (activeSlide.backgroundUrl && hasBackground) ? activeSlide.backgroundUrl : activeSlide.publicUrl;
  const templateStyle = TEMPLATE_TEXT_STYLES[activeSlide.template || 'text-box'] || TEMPLATE_TEXT_STYLES['text-box'];
  const supportsDrag = hasBackground && !!activeSlide.backgroundUrl;
  // Branded-overlay templates render fully client-side (canvas pixel-parity
  // with the backend). Legacy single-pass templates (tweet-style, text-box,
  // photo-overlay) bake text into the cached PNG and can't be recomposed
  // without the server pipeline, so they fall back to the publicUrl <img>
  // + DraggableTextOverlay for repositioning hints.
  const useClientCanvas = supportsClientRender(activeSlide.template);

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onClick={handleBackdropClick}
    >
      <CarouselEditorTour />
      <div className="relative flex w-full max-w-[920px] max-h-[90vh] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in slide-in-from-bottom-4 duration-300">
        <div className="flex flex-col lg:flex-row w-full overflow-y-auto">
          {/* Left: Preview.
              min-w-0 is required so flex children (specifically the thumbnail
              strip below) can't push the column past its declared 45% by
              their intrinsic content width. Without it, 10 thumbnails at
              ~64px each (incl. gap) drag the column to ~640px and overflow
              into the right edit pane. */}
          <div className="flex flex-col items-center justify-center p-6 lg:w-[45%] shrink-0 min-w-0 bg-background/50">
            <div className="relative w-full max-w-[300px]" ref={previewContainerRef}>
              <div className="relative rounded-xl overflow-hidden border border-border">
                {useClientCanvas && !canvasRenderFailed ? (
                  <canvas
                    ref={previewCanvasRef}
                    className="w-full block"
                    aria-label={`Slide ${activeSlide.slideNumber}`}
                  />
                ) : useClientCanvas && canvasRenderFailed ? (
                  <>
                    <img src={activeSlide.publicUrl} alt={`Slide ${activeSlide.slideNumber}`} className="w-full" draggable={false} />
                    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-black/60 text-white text-[10px] px-2 py-0.5 rounded-full whitespace-nowrap">
                      preview unavailable
                    </div>
                  </>
                ) : (
                  <>
                    <img src={previewImageUrl} alt={`Slide ${activeSlide.slideNumber}`} className="w-full" draggable={false} />
                    {supportsDrag && (
                      <DraggableTextOverlay
                        text={activeEdit.text}
                        position={activeEdit.position}
                        onPositionChange={(pos) => updateEdit(activeEdit.id, { position: pos })}
                        containerRef={previewContainerRef}
                        style={templateStyle}
                      />
                    )}
                  </>
                )}
              </div>
              {slides.length > 1 && (
                <>
                  <button type="button" onClick={() => setActiveIndex((p) => Math.max(0, p - 1))} disabled={activeIndex === 0}
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center text-white disabled:opacity-30 hover:bg-black/70 transition-colors z-20">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => setActiveIndex((p) => Math.min(slides.length - 1, p + 1))} disabled={activeIndex === slides.length - 1}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 backdrop-blur-sm flex items-center justify-center text-white disabled:opacity-30 hover:bg-black/70 transition-colors z-20">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
            <CarouselFilmstrip
              slides={slides}
              activeIndex={activeIndex}
              onSelect={setActiveIndex}
              onReorder={handleReorder}
              onInsert={handleInsert}
              onDelete={handleDelete}
              disabled={sizeBusy || restyleBusy}
            />
            <p className="text-[11px] text-muted-foreground mt-2">{activeIndex + 1} / {slides.length}</p>
          </div>

          {/* Right: Controls */}
          <div className="flex flex-col gap-4 p-6 lg:w-[55%] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">Carousel Editor</h2>
              <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground transition-colors" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Text editor.
                When slide.structured exists (branded-overlay templates with
                LLM-parsed grammar), show per-field inputs that map 1:1 to the
                renderer's drawing logic. Otherwise fall back to a single
                textarea for legacy templates. Both save via PATCH on a 600ms
                debounce through the shared write queue. */}
            {restyleBusy && (
              <p role="status" className="text-[11px] text-muted-foreground bg-background rounded px-2 py-1 border border-border">
                {preparing
                  ? 'Preparing drag positioning. You can edit again when it finishes.'
                  : 'Changing the style. You can edit again when it finishes.'}
              </p>
            )}
            {activeEdit.structured ? (
              <div data-tour="carousel-editor-text" className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">
                    Slide {activeSlide.slideNumber} content
                  </label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {savingSlide === activeEdit.id
                      ? 'Saving…'
                      : rebaking
                      ? 'Updating preview…'
                      : slideSaveError
                      ? <span className="text-red-500">{slideSaveError}</span>
                      : 'Saved'}
                  </span>
                </div>

                {coverNeedsEmphasis && (
                  <p className="text-[11px] text-muted-foreground bg-background rounded px-2 py-1 mb-2 border border-border">
                    Cover slides shine with one emphasized word. Pick one below.
                  </p>
                )}

                {/* Headline — always present on branded-overlay slides */}
                <div className="space-y-1">
                  <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Headline</label>
                  <textarea
                    value={activeEdit.structured.headline ?? ''}
                    onChange={(e) =>
                      handleStructuredFieldChange(activeIndex, 'headline', e.target.value)
                    }
                    rows={2}
                    readOnly={restyleBusy}
                    placeholder="Main headline"
                    className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50 resize-none"
                  />
                </div>

                {/* Body — branded-overlay-body */}
                {(activeEdit.structured.body !== undefined ||
                  activeSlide.template === 'branded-overlay-body') && (
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Body</label>
                    <textarea
                      value={activeEdit.structured.body ?? ''}
                      onChange={(e) =>
                        handleStructuredFieldChange(activeIndex, 'body', e.target.value)
                      }
                      rows={4}
                      readOnly={restyleBusy}
                      placeholder="Supporting paragraph"
                      className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50 resize-none"
                    />
                  </div>
                )}

                {/* Subtitle — branded-overlay-cover */}
                {(activeEdit.structured.subtitle !== undefined ||
                  activeSlide.template === 'branded-overlay-cover') && (
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Subtitle</label>
                    <input
                      type="text"
                      value={activeEdit.structured.subtitle ?? ''}
                      onChange={(e) =>
                        handleStructuredFieldChange(activeIndex, 'subtitle', e.target.value)
                      }
                      readOnly={restyleBusy}
                      placeholder="Optional subtitle"
                      className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50"
                    />
                  </div>
                )}

                {/* CTA — branded-overlay-last */}
                {(activeEdit.structured.cta !== undefined ||
                  activeSlide.template === 'branded-overlay-last') && (
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Call to action</label>
                    <input
                      type="text"
                      value={activeEdit.structured.cta ?? ''}
                      onChange={(e) =>
                        handleStructuredFieldChange(activeIndex, 'cta', e.target.value)
                      }
                      readOnly={restyleBusy}
                      placeholder="e.g., Save this for later"
                      className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50"
                    />
                  </div>
                )}

                {/* Details — optional, only render if already populated */}
                {activeEdit.structured.details !== undefined && (
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase tracking-wide text-muted-foreground">Details</label>
                    <textarea
                      value={activeEdit.structured.details ?? ''}
                      onChange={(e) =>
                        handleStructuredFieldChange(activeIndex, 'details', e.target.value)
                      }
                      rows={2}
                      readOnly={restyleBusy}
                      placeholder="Additional details"
                      className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50 resize-none"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">Slide {activeSlide.slideNumber} Text</label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {savingSlide === activeEdit.id
                      ? 'Saving…'
                      : slideSaveError
                      ? <span className="text-red-500">{slideSaveError}</span>
                      : 'Saved'}
                  </span>
                </div>
                <textarea
                  value={activeEdit.text}
                  onChange={(e) => handleLegacyTextChange(activeIndex, e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary-interactive/50 resize-none"
                  rows={3}
                  readOnly={restyleBusy}
                  placeholder="Slide text..."
                />
              </div>
            )}
            {showsSecondLineControl(serverSecondLineSize, slides) && (
              <div data-tour="carousel-editor-size" className="space-y-2">
                <div className="flex items-center justify-between">
                  <span id="second-line-size-label" className="text-sm font-medium text-foreground">Second line size</span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">{sizeBusy ? 'Saving…' : 'Saved'}</span>
                </div>
                <div role="radiogroup" aria-labelledby="second-line-size-label" className="grid grid-cols-3 gap-2">
                  {SIZE_OPTIONS.map((o) => {
                    const selected = secondLineSize === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => handlePickSize(o.value)}
                        disabled={downloading || restyleBusy}
                        className={`min-h-[44px] rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                          selected
                            ? 'border-primary-interactive bg-primary-interactive/10 text-foreground'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {o.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  The smaller text under each headline, on every slide. New carousels start at your last choice.
                </p>
              </div>
            )}
            <div className="space-y-2">
              {supportsDrag && (
                <p className="text-[11px] text-muted-foreground/60">Drag the text on the preview to reposition</p>
              )}
              {/* Single-pass templates (tweet-style) bake text into the image
                  at render time, so the live preview can't reflect edits in
                  real time. Surface the constraint + a manual refresh path
                  so the user isn't left wondering why their edit isn't
                  showing on the card. */}
              {CANNOT_RECOMPOSE.has(activeSlide.template || '') &&
                (activeEdit.text.trim() !== (activeSlide.text || '').trim() ||
                  // Structured edits (headline/body) must ALSO surface the
                  // refresh banner — they're the primary edit path for
                  // tweet-style, and without this clause the user edits,
                  // sees "Saved", and the card never changes with no hint.
                  JSON.stringify(activeEdit.structured ?? {}) !==
                    JSON.stringify(activeSlide.structured ?? {})) && (
                <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2">
                  <p className="text-[11px] text-amber-700 dark:text-amber-200 flex-1 leading-relaxed">
                    Text is baked into the tweet card layout for this style. The preview will refresh on download &mdash; or click below to refresh now.
                  </p>
                  <button
                    type="button"
                    onClick={handleRefreshPreview}
                    disabled={refreshingPreview}
                    className="flex items-center gap-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-200 disabled:opacity-50 transition-colors flex-shrink-0"
                  >
                    {refreshingPreview ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Refreshing...
                      </>
                    ) : (
                      'Refresh preview'
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Enable drag editing — only for templates that support it and don't have backgrounds yet.
                Branded-overlay AND quote-card templates bake text into the composed PNG (no separate bg
                layer to drag text over), so this button is a no-op for them. The proper fix (universal
                edit pipeline) is in progress; this exclusion keeps the affordance from misleading users
                until it lands. */}
            {!hasBackground
              && !['tweet-style'].includes(activeSlide.template || '')
              && !(activeSlide.template || '').startsWith('branded-overlay')
              && !(activeSlide.template || '').startsWith('quote-card')
              && !(activeSlide.template || '').startsWith('stats-card') && (
              <button type="button" onClick={handlePrepareEditing} disabled={preparing || restyleBusy}
                className="flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary-interactive/40 bg-primary-interactive/5 px-4 py-3 text-sm font-medium text-primary-interactive hover:bg-primary-interactive/10 transition-colors disabled:opacity-50">
                {preparing ? (<><Loader2 className="h-4 w-4 animate-spin" />Preparing...</>) : (<><Pencil className="h-4 w-4" />Enable drag positioning</>)}
              </button>
            )}

            {/* Photo picker — every branded-overlay slide (cover, body, last)
                takes its own photo; body slides draw it under a heavier
                overlay. Legacy templates (tweet-style, text-box,
                photo-overlay) get it on every slide too: the backend promotes
                the whole carousel to branded-overlay when a photo override
                lands (compose-template-remap.ts), so picking one restyles the
                carousel. */}
            {canShowPhotoPicker(activeSlide.template) && (
              <div data-tour="carousel-editor-photo" className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-foreground">Background photo</h4>
                  {refreshingPreview && (
                    <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                  )}
                </div>
                <p className="text-xs text-text-tertiary">
                  Click a photo to swap it on slide {activeSlide.slideNumber}.
                </p>
                {isPhotoRestyleTemplate(activeSlide.template) && (
                  <p className="text-xs text-text-tertiary">
                    Adding a photo switches this carousel to the photo-friendly layout.
                  </p>
                )}
                <PhotoPicker
                  kitId={contentKitId}
                  uploadId={uploadId}
                  currentPhotoUrl={
                    edits[activeIndex]?.backgroundImageUrl ?? activeSlide.backgroundImageUrl
                  }
                  onSelect={(url) => handlePhotoSelect(activeIndex, url)}
                />
                {(edits[activeIndex]?.backgroundImageUrl ?? activeSlide.backgroundImageUrl) &&
                  slides.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleApplyPhotoToAll()}
                      className="w-full rounded-lg bg-primary-interactive px-3 py-2 text-xs font-semibold text-white hover:bg-primary-interactive/90 transition-colors"
                    >
                      Apply this photo to all {slides.length} slides
                    </button>
                  )}
              </div>
            )}

            {/* Red-word picker — cover (slide 1) and last slide only. Body
                slides forbid emphasis per the design rules so the picker is
                hidden for them. The auto-debounced compose-only effect
                picks up the new redKeyword and re-renders the slide. */}
            {(activeSlide.template === 'branded-overlay-cover' ||
              activeSlide.template === 'branded-overlay-last') && (
              <RedWordPicker
                text={edits[activeIndex]?.text ?? activeSlide.text ?? ''}
                selectedWord={edits[activeIndex]?.redKeyword}
                onChange={(word) => updateEdit(activeEdit.id, { redKeyword: word })}
              />
            )}

            {/* Style editor */}
            <CarouselStyleEditor kitId={contentKitId} currentDesignPreset={currentPreset} uploadId={uploadId} slideCount={slides.length} onRestyleComplete={handleRestyleComplete} beforeApply={prepareRestyle} onBusyChange={handleRestyleBusy} locked={restyleBusy} />

            {/* Post caption — the text to paste into Instagram when uploading.
                Editable: typing persists to generated_carousels.suggested_caption
                via the kit PATCH endpoint (debounced 600ms). Falls back to the
                kit-level Instagram caption when the per-carousel value is empty,
                so unedited carousels still inherit the kit default. */}
            <PostCaptionBlock
              caption={postCaptionDraft}
              fallback={fallbackCaption}
              onChange={handlePostCaptionChange}
              saving={savingCaption}
            />

            {/* Download — deliberately quiet. Posting/scheduling below is the
                primary action; a loud Download button pulled eyes away from it
                (founder call 2026-07-05: the post actions own the visual weight). */}
            <div className="flex items-center justify-end gap-1 pt-1">
              <button type="button" onClick={() => handleDownload(activeIndex)} disabled={downloading}
                title="Download this slide"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50">
                {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                Slide
              </button>
              <button type="button" onClick={() => handleDownload()} disabled={downloading}
                title={`Download all ${slides.length} slides`}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50">
                {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5" />}
                All ({slides.length})
              </button>
            </div>

            {/* Multi-platform post actions — appear after edits are final so the user commits
                to a platform only once they know what the asset looks like. The finalization
                recipe ensures the backend worker recomposes slides with the user's latest
                text/position edits right before posting; without it, Outstand would receive
                whatever slide URLs happened to be in state, which may be stale. */}
            <VisualPostActions
              contentKitId={contentKitId}
              sourceOutputId={`carousel:${contentKitId}`}
              caption={postCaptionDraft || fallbackCaption || ''}
              mediaUrls={slides.map((s) => s.publicUrl).filter(Boolean)}
              getMediaUrls={() => slidesRef.current.map((s) => s.publicUrl).filter(Boolean)}
              outputKind="carousel"
              beforeSubmit={() => readyToSend('nothing was sent')}
              disabledReasons={{
                youtube: 'YouTube posting supports vertical video clips, not carousels.',
                tiktok: 'TikTok only takes video. Schedule a clip to TikTok instead.',
              }}
              finalizationRecipe={buildRecipe(edits)}
              getFinalizationRecipe={() => buildRecipe(editsRef.current)}
            />

          </div>
        </div>
      </div>
    </div>
  );
}

