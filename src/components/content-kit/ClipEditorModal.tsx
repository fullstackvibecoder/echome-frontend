'use client';

/**
 * ClipEditorModal — Modal for viewing a video clip with caption controls and export.
 *
 * Left side: VideoPlayer with live caption preview (when captions are not burned in).
 * Right side: Caption style/position controls, transcript preview, and export button.
 */

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { X, Download, Film, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { api, type VideoClip } from '@/lib/api-client';
import { selectClipVideoSrc } from './clip-video-src';
import { clipPlayDuration } from './clip-duration';
import { markBusy } from '@/lib/deploy-version';
import { ClipCleanBanner } from './ClipCleanBanner';
import { ClipTrimControls } from './ClipTrimControls';
import { ClipCutTrimControls } from './ClipCutTrimControls';
import { originalIndexFor, segmentsFromOriginal } from './original-timeline';
import { formatDuration } from '@/lib/content-kit-utils';
import { VideoPlayer, type VideoPlayerHandle } from './VideoPlayer';
import { CaptionStylePopover } from './CaptionStylePopover';
import type { CaptionStylePreset } from '@/lib/caption-parser';
import type { CaptionSegment } from '@/lib/caption-parser';
import { pageSettingsMatch, type CaptionPageSettings, type CaptionPagesByStyle } from '@/lib/caption-geometry';
import { PostCaptionBlock } from './PostCaptionBlock';
import { VisualPostActions } from './VisualPostActions';
import { youtubeShortBlockReason } from '@/components/scheduling/youtube-short-eligibility';
import { ClipEditorTour } from '@/components/tour/tours/clip-editor';
import { notifyOutputEdited } from '@/components/scheduling/scheduled-sync-events';

interface ClipEditorModalProps {
  open: boolean;
  onClose: () => void;
  clip: VideoClip;
  uploadId: string;
  /**
   * Fired when the user clicks Download. Includes the current viewMode
   * (single vs split-screen) AND the current caption style so the parent
   * can route the export through the matching encoder pipeline. The
   * modal is the source of truth for both — the parent shouldn't guess
   * or pull from a separate state. (caption style is also persisted to
   * the DB on every change, but threading it explicitly here avoids a
   * race where Download fires before the persistStyle PATCH lands.)
   */
  /**
   * Fired when the user clicks Download or "Download without captions".
   * `skipCaptions=true` is the no-burn variant — the export route returns
   * the raw clip URL without ffmpeg, useful when the user wants to caption
   * elsewhere or post a clean version to a system that adds its own.
   */
  onExport: (clipId: string, viewMode: 'single' | 'split', captionStyle: CaptionStylePreset, skipCaptions?: boolean) => void;
  contentKitId?: string;
  instagramCaption?: string;
  /**
   * The server's latest copy of this clip after the editor changed it (a caption
   * save, a trim, a conflict). The parent keeps it so the next open, and the
   * cards, do not show the pre-edit object. Works after the modal closed.
   */
  onClipUpdated?: (clip: VideoClip) => void;
}

type PendingSave = {
  overrides?: Array<{ index: number; text: string }>;
  posXY?: { x: number; y: number } | null;
  scale?: number;
};
const hasPendingSave = (p: PendingSave) =>
  p.overrides !== undefined || p.posXY !== undefined || p.scale !== undefined;

/** Seconds to wait before each automatic retry of a failed caption save. */
const RETRY_DELAYS_MS = [2000, 5000, 10000];

interface SaveErrorInfo {
  status?: number;
  code?: string;
  message?: string;
  freshClip?: VideoClip;
}
function saveErrorInfo(err: unknown): SaveErrorInfo {
  const r = (err as { response?: { status?: number; data?: { error?: { code?: string; message?: string }; data?: { clip?: VideoClip } } } })?.response;
  return { status: r?.status, code: r?.data?.error?.code, message: r?.data?.error?.message, freshClip: r?.data?.data?.clip };
}

/** Post now and Schedule while this tab's own trim or Reset is running: the cut is about to change. */
const TRIM_RUNNING_STOP = 'Your trim is still running. Post when it finishes.';
/** The same, past the single trim's poll cap, where its panel shows Check again. */
const TRIM_CHECK_AGAIN_STOP = 'Your trim is taking longer than usual. Press Check again, then post when it finishes.';
/** Reads of the clip before a post, when trims keep landing here while a read is out. */
const POST_CHECK_MAX_READS = 3;

/** How many cuts the clip's master has: the first trim keeps the original list, so this does not shrink when a cut is removed. */
function masterCutCount(clip: Pick<VideoClip, 'sourceRanges' | 'originalSourceRanges'>): number {
  return (clip.originalSourceRanges ?? clip.sourceRanges)?.length ?? 0;
}

/** True when the trim state the captions index into differs between two copies of a clip. */
function trimStateDiffers(a: VideoClip, b: VideoClip): boolean {
  return (
    JSON.stringify(a.sourceRanges ?? null) !== JSON.stringify(b.sourceRanges ?? null) ||
    a.startTime !== b.startTime ||
    a.endTime !== b.endTime ||
    (a.trimmedUrl ?? null) !== (b.trimmedUrl ?? null) ||
    (a.cleanedUrl ?? null) !== (b.cleanedUrl ?? null)
  );
}

/**
 * A request's answer was lost after a trim landed, so the server may have taken it before the trim.
 * True when `after`, a copy the server gave after that trim, shows the request already applied: every
 * fix it added or changed is there (the trim moved it to its new line) and every fix it removed or
 * replaced is gone. Only a text on one line, in what was sent and in what it replaced, counts as proof:
 * a text on two lines could come from the other one, so that answers false and the drop is said.
 */
function fixesInPlace(sent: Array<{ index: number; text: string }>, sentWith: VideoClip, after: VideoClip): boolean {
  if (after.id !== sentWith.id || !trimStateDiffers(sentWith, after)) return false;
  const base = sentWith.captionConfig?.segmentOverrides ?? [];
  const baseAt = new Map(base.map((o) => [o.index, o.text]));
  const sentAt = new Map(sent.map((o) => [o.index, o.text]));
  const now = new Set((after.captionConfig?.segmentOverrides ?? []).map((o) => o.text));
  const count = (list: Array<{ text: string }>, text: string) => list.filter((o) => o.text === text).length;
  for (const o of sent) {
    if (baseAt.get(o.index) === o.text) continue;
    if (count(sent, o.text) !== 1 || count(base, o.text) !== 0 || !now.has(o.text)) return false;
  }
  for (const o of base) {
    if (sentAt.get(o.index) === o.text) continue;
    if (count(base, o.text) !== 1 || count(sent, o.text) !== 0 || now.has(o.text)) return false;
  }
  return true;
}

/** How many lines' typo fixes differ between two fix lists (added, changed or removed). */
function changedFixCount(next: Array<{ index: number; text: string }>, base: Array<{ index: number; text: string }>): number {
  const a = new Map(next.map((o) => [o.index, o.text]));
  const b = new Map(base.map((o) => [o.index, o.text]));
  let n = 0;
  for (const i of new Set([...a.keys(), ...b.keys()])) if (a.get(i) !== b.get(i)) n += 1;
  return n;
}

/**
 * Build CaptionSegment[] from the clip's transcriptText for the overlay.
 * Uses simple sentence splitting since we don't have word-level timing on clips.
 */
function buildCaptionSegments(clip: VideoClip, useCleaned = false): CaptionSegment[] {
  // The cleaned render has real word timings on its own timeline, and the
  // fillers and repeats are already gone from them. Use those as-is.
  if (useCleaned && clip.cleanedSegments && clip.cleanedSegments.length > 0) {
    return clip.cleanedSegments.map((s) => ({
      text: s.text,
      start: s.start,
      end: s.end,
      words: (s.words ?? []).map((w) => ({ word: w.word, start: w.start, end: w.end })),
    }));
  }
  if (!clip.transcriptText) return [];

  const text = clip.transcriptText.trim();
  if (!text) return [];

  // Split transcript into roughly sentence-sized chunks
  const sentences = text.match(/[^.!?]+[.!?]?\s*/g) || [text];
  const totalDuration = clip.duration || (clip.endTime - clip.startTime);
  const totalChars = text.length;
  let currentTime = 0;

  return sentences.map((sentence) => {
    const trimmed = sentence.trim();
    if (!trimmed) return null;

    const proportion = trimmed.length / totalChars;
    const segDuration = proportion * totalDuration;
    const start = currentTime;
    const end = currentTime + segDuration;
    currentTime = end;

    // Build approximate word timings within the segment
    const wordTexts = trimmed.split(/\s+/);
    const wordDuration = segDuration / wordTexts.length;
    const words = wordTexts.map((word, i) => ({
      word,
      start: start + i * wordDuration,
      end: start + (i + 1) * wordDuration,
    }));

    return { text: trimmed, start, end, words };
  }).filter(Boolean) as CaptionSegment[];
}

/**
 * Segments from the server's editSegments: the exact list saved typo fixes
 * index into. Words are spread evenly, the same as the transcript fallback.
 */
function segmentsFromEdit(list: Array<{ start: number; end: number; text: string }>): CaptionSegment[] {
  return list.map((e) => {
    const texts = e.text.trim().split(/\s+/).filter(Boolean);
    const step = texts.length > 0 ? (e.end - e.start) / texts.length : 0;
    return {
      text: e.text,
      start: e.start,
      end: e.end,
      words: texts.map((word, i) => ({ word, start: e.start + i * step, end: e.start + (i + 1) * step })),
    };
  });
}

const FORMAT_LABELS: Record<string, string> = {
  portrait: 'Portrait (9:16)',
  landscape: 'Landscape (16:9)',
  square: 'Square (1:1)',
};

const FORMAT_TO_ASPECT: Record<string, '9:16' | '16:9' | '1:1'> = {
  portrait: '9:16',
  landscape: '16:9',
  square: '1:1',
};

export default function ClipEditorModal({
  open,
  onClose,
  clip: clipProp,
  uploadId,
  onExport,
  contentKitId,
  instagramCaption,
  onClipUpdated,
}: ClipEditorModalProps) {
  // The clip as the server has it now. The prop is only the first guess: parents
  // keep their pre-edit object, so on open this is read again (GET clip) and all
  // seeds and derived values come from it.
  const [live, setLive] = useState<VideoClip>(clipProp);
  const liveRef = useRef<VideoClip>(clipProp);
  const clip = live;
  // 'loading' until the first GET lands; 'failed' falls back to the prop clip.
  const [liveStatus, setLiveStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [liveNonce, setLiveNonce] = useState(0);
  // The caption version the server last gave us; every caption save sends it.
  const revRef = useRef<number | undefined>(clipProp.captionRev);
  // A save's answer was lost, so the server may have taken it and moved the rev past revRef. Until a
  // server answer gives the rev again, a request sent with revRef cannot vouch for itself by rev count.
  const revUnsureRef = useRef(false);
  const onClipUpdatedRef = useRef(onClipUpdated);
  useEffect(() => {
    onClipUpdatedRef.current = onClipUpdated;
  }, [onClipUpdated]);
  const styleTouchedRef = useRef(false);
  const [captionStyle, setCaptionStyle] = useState<CaptionStylePreset>(clipProp.captionStyle || 'modern');
  // Free-form drag-to-position. undefined → fall back to viewMode/style default.
  const [captionPositionXY, setCaptionPositionXY] = useState<{ x: number; y: number } | undefined>(
    clipProp.captionConfig?.positionXY,
  );
  // User-resized caption box scale. undefined → preset default (1.0). Persists
  // independently from positionXY so a user can resize without first dragging.
  const [captionSizeScale, setCaptionSizeScale] = useState<number | undefined>(
    typeof clipProp.captionConfig?.sizeScale === 'number' ? clipProp.captionConfig.sizeScale : undefined,
  );
  // Per-segment text overrides (typo fixes). Map keyed by filtered-segment index.
  const [segmentEdits, setSegmentEdits] = useState<Map<number, string>>(() => {
    const initial = new Map<number, string>();
    for (const o of clipProp.captionConfig?.segmentOverrides ?? []) initial.set(o.index, o.text);
    return initial;
  });
  const [viewMode, setViewMode] = useState<'single' | 'split'>('single');
  const [saving, setSaving] = useState(false);
  // When auto-clean ran, the player shows the cleaned render by default;
  // this flips it to the original for comparison.
  const [showOriginal, setShowOriginal] = useState(false);
  // The per-cut editor is open: the player shows the full original cuts and no captions.
  const [cutsOpen, setCutsOpen] = useState(false);

  // Reset the compare-to-original view when switching to a different clip.
  useEffect(() => {
    setShowOriginal(false);
  }, [clip.id]);

  // Editable post caption (text accompanying the clip on social platforms).
  // Local mirror of clip.suggestedCaption — empty string means "user cleared
  // the per-clip caption" so the kit-level fallback (instagramCaption prop)
  // shows through at post-time. Persisted via debounced PATCH.
  const [postCaption, setPostCaption] = useState<string>(clipProp.suggestedCaption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);

  // The new trim's video, from the moment a trim or reset lands until the fresh
  // clip (GET clip) arrives. After that everything reads `live`.
  const [pendingMedia, setPendingMediaState] = useState<{ url: string } | null>(null);
  // The same, for Post now and Schedule: they read the video after their wait, and a trim can land during it.
  const pendingMediaRef = useRef<{ url: string } | null>(null);
  const setPendingMedia = useCallback((media: { url: string } | null) => {
    pendingMediaRef.current = media;
    setPendingMediaState(media);
  }, []);
  const effectiveStartTime = live.startTime;
  const effectiveEndTime = live.endTime;
  const effectiveDuration = clipPlayDuration(live);
  const effectiveThumbnailUrl = live.thumbnailUrl;

  const backdropRef = useRef<HTMLDivElement>(null);
  // Imperative handle on the video player so we can jump to a transcript
  // segment's start time when the user focuses/clicks that segment's input.
  // This keeps the live caption preview in sync with what the user is editing
  // — they see their typo fix on-frame instead of having to scrub manually.
  const playerRef = useRef<VideoPlayerHandle>(null);
  // Wraps the VideoPlayer so ClipTrimControls can read the raw <video>
  // element's currentTime for "Set at playhead" — VideoPlayerHandle only
  // exposes seekTo, not a time getter, so we grab the DOM node directly
  // instead of extending that shared component for this one control.
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const trimVideoElRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    trimVideoElRef.current = playerContainerRef.current?.querySelector('video') ?? null;
  });
  // Refs for the per-segment <input> elements so focus survives a re-render
  // when the user types fast (overlay updates → re-render → naive React would
  // unmount-and-remount the input). Storing keyed by index lets us key the
  // input by the same index and avoid the React reconciliation cost.

  // Build caption segments from transcript text, then apply user overrides on top.
  // Live preview reflects edits because captionSegments is derived from segmentEdits.
  // Duration reflects an active trim so overlay timing stays in sync with the
  // shorter clip instead of the pre-trim segments spilling past the end.
  // Captions follow the video that is actually playing: the cleaned render
  // (see selectClipVideoSrc) unless split view, the original, or a trim is shown.
  const playingSplit = viewMode === 'split' && !!(clip as unknown as Record<string, unknown>).splitScreenUrl;
  const useCleanedCaptions = !!clip.autoCleanApplied && !!clip.cleanedUrl && !showOriginal && !pendingMedia && !playingSplit;
  // The server says which list a saved typo fix lands on; use it when present
  // so the fix hits the segment the export changes. Old servers: our own split.
  const [capsFor, setCapsFor] = useState<{
    clipId: string;
    saveCount: number;
    /** Which trim the lists were fetched for (counts applied trims). */
    trimCount: number;
    /** GET `segments`: the original video's timeline. */
    segments: Array<{ text: string; start: number; end: number; words?: Array<{ word: string; start: number; end: number }> }> | null;
    pages: CaptionPagesByStyle | null;
    pageSettings: CaptionPageSettings | null;
    editSegments: Array<{ start: number; end: number; text: string }> | null;
    /** The fetch for this trim failed: there is no list for the trimmed clip. */
    failed?: boolean;
  } | null>(null);
  // Counts applied trims. The lists are fetched again after each one; only
  // lists fetched after the latest trim describe the trimmed clip.
  const [trimCount, setTrimCount] = useState(0);
  // A trim or reset job is running (from the start click until it lands or fails).
  // Held as the clip id, so another clip does not see it; a clip change lets it go (the effect below).
  const [trimRunningClip, setTrimRunningClipState] = useState<string | null>(null);
  const trimRunning = trimRunningClip === clip.id;
  // The same, for Post now and Schedule: they stop while this tab's trim runs, and read it after their wait.
  const trimRunningRef = useRef<string | null>(null);
  const setTrimRunningClip = useCallback((id: string | null) => {
    trimRunningRef.current = id;
    setTrimRunningClipState(id);
  }, []);
  const shownIdRef = useRef(clipProp.id);
  useEffect(() => {
    shownIdRef.current = clipProp.id;
  }, [clipProp.id]);
  const trimRunsHere = useCallback(() => trimRunningRef.current !== null && trimRunningRef.current === liveRef.current.id, []);
  // The single trim is past its poll cap and shows Check again: nothing lands until it is pressed.
  const trimCheckAgainRef = useRef(false);
  const noteTrimTimedOut = useCallback((timedOut: boolean) => {
    trimCheckAgainRef.current = timedOut;
  }, []);
  // The trim count whose saved fixes were read back from the server.
  const [readBackCount, setReadBackCount] = useState(0);
  const [readBackFailed, setReadBackFailed] = useState(false);
  // The read-back (GET clip after a landing) while it is out: until it answers, the editor's copy of the
  // clip has the new bounds but not the new video or cuts, so a post waits for it before comparing.
  const readBackRef = useRef<Promise<void> | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const capsFresh = capsFor?.clipId === clip.id && capsFor.trimCount === trimCount;
  const serverEdit = capsFresh ? capsFor.editSegments : null;
  // The typo list is the one saved fixes index into. No fix is saved from the
  // moment a trim starts until both the saved fixes were read back and the new
  // list arrived. A failure keeps it locked (never the stale or fallback list).
  const capsFailed = capsFresh && !!capsFor?.failed;
  const typoListStale =
    trimRunning ||
    liveStatus === 'loading' ||
    (trimCount > 0 && (!capsFresh || capsFailed || readBackCount !== trimCount));
  const typoReloadError = !trimRunning && trimCount > 0 && (capsFailed || readBackFailed);
  const baseSegments = useMemo(
    () =>
      serverEdit && serverEdit.length > 0
        ? segmentsFromEdit(serverEdit)
        : buildCaptionSegments(clip, useCleanedCaptions),
    [clip, useCleanedCaptions, serverEdit],
  );
  const captionSegments = useMemo(() => {
    if (segmentEdits.size === 0) return baseSegments;
    return baseSegments.map((seg, i) => {
      const edit = segmentEdits.get(i);
      return edit !== undefined ? { ...seg, text: edit } : seg;
    });
  }, [baseSegments, segmentEdits]);

  // "Show original" and split view play the uncleaned video: the overlay and the
  // line seeks use the original timeline (GET `segments`). The typo list keeps baseSegments.
  const originalView = !!clip.autoCleanApplied && !!clip.cleanedUrl && (showOriginal || playingSplit) && !pendingMedia;
  const originalSegments = useMemo(
    () => (originalView && capsFresh && capsFor?.segments?.length ? segmentsFromOriginal(capsFor.segments) : null),
    [originalView, capsFresh, capsFor],
  );
  // For each typo line, the original segment it matches (null outside the original view).
  const originalIdx = useMemo(
    () => (originalSegments ? baseSegments.map((_, i) => originalIndexFor(i, baseSegments, originalSegments)) : null),
    [originalSegments, baseSegments],
  );
  const overlaySegments = useMemo(() => {
    if (!originalSegments || !originalIdx) return captionSegments;
    const out = originalSegments.map((seg) => ({ ...seg }));
    segmentEdits.forEach((text, i) => {
      const j = originalIdx[i];
      if (j !== undefined && j >= 0 && out[j]) out[j] = { ...out[j], text };
    });
    return out;
  }, [originalSegments, originalIdx, captionSegments, segmentEdits]);
  /** A typo line seeks in clip seconds, but the cuts panel plays the master: skip the jump then. */
  const seekToLine = (time: number, opts?: { play?: boolean }) => {
    if (cutsOpen) return;
    if (opts) playerRef.current?.seekTo(time, opts);
    else playerRef.current?.seekTo(time);
  };
  /** Where a typo line seeks the player: its own start, or on the original timeline in that view. */
  const seekTimeFor = (i: number, fallback: number) => {
    const j = originalIdx?.[i];
    return originalSegments && j !== undefined && j >= 0 ? originalSegments[j].start : fallback;
  };
  // Determine video source: split view, then cleaned-vs-original (see selectClipVideoSrc),
  // then an applied trim (which replaces whichever of those was showing).
  const hasSplitScreen = !!(clip as unknown as Record<string, unknown>).splitScreenUrl;
  const cleanedAvailable = !!clip.autoCleanApplied && !!clip.cleanedUrl;
  const masterSrc = clip.exports?.[0]?.url;
  // What the clip plays with the cuts panel closed. Posts and reminders always carry this,
  // never the master that the preview shows while the cuts panel is open.
  const clipVideoSrc = pendingMedia?.url ?? selectClipVideoSrc(clip, viewMode, showOriginal);
  const videoSrc = (cutsOpen && masterSrc) || clipVideoSrc;
  // The player frame follows the clip's real shape, not a fixed 9:16 box.
  const aspectRatio = FORMAT_TO_ASPECT[clip.format] || '9:16';
  const youtubeDisabledReasons = (() => {
    const reason = youtubeShortBlockReason(effectiveDuration, aspectRatio);
    return reason ? { youtube: reason } : undefined;
  })();
  // EchoMe captions can be switched off for videos that already carry their
  // own on-screen captions (FUL-49: double captions). Drives the preview,
  // the main download, and the posting recipe.
  const [addCaptions, setAddCaptions] = useState(true);
  // Counts successful saves. The pages are fetched again after each one, and
  // only pages fetched after the latest save are shown.
  const [saveCount, setSaveCount] = useState(0);
  // What the server last accepted as typo fixes (props go stale after a save).
  const [savedOverrides, setSavedOverrides] = useState<Array<{ index: number; text: string }>>(
    clipProp.captionConfig?.segmentOverrides ?? [],
  );
  // Counts applied trims (declared here because the fetches below key on it).
  const trimCountRef = useRef(0);
  // A refused save (400 or 404) leaves the editor showing fixes the server does not have, so Post now
  // and Schedule stop on it (with this text) until the fixes save or are reseeded from the server.
  const refusedRef = useRef<string | null>(null);
  // The clip whose lines the typo list was last seeded from: fixes typed since are on its lines.
  const seededForRef = useRef<VideoClip>(clipProp);
  // Seeds the fixes list from a clip the server just gave us.
  const seedFixes = useCallback((fresh: VideoClip) => {
    const saved = fresh.captionConfig?.segmentOverrides ?? [];
    seededForRef.current = fresh;
    refusedRef.current = null;
    setSavedOverrides(saved);
    setSegmentEdits(new Map(saved.map((o) => [o.index, o.text])));
  }, []);
  // Seeds the caption position and size from a clip the server just gave us.
  const seedPlacement = useCallback((fresh: VideoClip) => {
    setCaptionPositionXY(fresh.captionConfig?.positionXY);
    setCaptionSizeScale(typeof fresh.captionConfig?.sizeScale === 'number' ? fresh.captionConfig.sizeScale : undefined);
  }, []);
  /** Takes the server's copy as the truth: the clip, its rev, and the parent's copy. */
  const applyFresh = useCallback((fresh: VideoClip, notify = true) => {
    liveRef.current = fresh;
    setLive(fresh);
    if (typeof fresh.captionRev === 'number') {
      revRef.current = fresh.captionRev;
      revUnsureRef.current = false;
    }
    if (notify) onClipUpdatedRef.current?.(fresh);
  }, []);
  // A different clip in the same instance starts from its prop again.
  useEffect(() => {
    if (clipProp.id === liveRef.current.id) return;
    // This tab's running trim is let go: the panel stops following its job here (a cut panel mounted again
    // tells it again). Unless both clips have cuts: the cut panel stays, follows the job again on the way back
    // without telling it again, and its landing clears it.
    if (masterCutCount(liveRef.current) <= 1 || masterCutCount(clipProp) <= 1) setTrimRunningClip(null);
    // A video that landed on the last clip stays with it.
    setPendingMedia(null);
    liveRef.current = clipProp;
    setLive(clipProp);
    revRef.current = clipProp.captionRev;
    setLiveStatus('loading');
  }, [clipProp, setTrimRunningClip, setPendingMedia]);
  // Read the clip fresh on open. Typo inputs stay read-only until it lands; if it
  // fails the editor falls back to the prop clip (the old behavior) with a Retry notice.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLiveStatus('loading');
    // The trim count moves when a trim lands here (or a read shows one), and after a clip change it is the
    // last clip's: so compare with the count when this read goes out, not with 0.
    const sentAt = trimCountRef.current;
    Promise.resolve()
      .then(() => api.clips.getClip(uploadId, clipProp.id))
      .then((r) => {
        if (!alive) return;
        const fresh = r?.data?.clip;
        if (!fresh) throw new Error('No clip in the response');
        // A trim that landed while this read was out owns the list from here (its own reload reseeds).
        if (trimCountRef.current === sentAt) {
          // A read that started before a save landed is older than what we hold: skip it.
          const olderThanHeld =
            typeof fresh.captionRev === 'number' && typeof revRef.current === 'number' && fresh.captionRev < revRef.current;
          if (!olderThanHeld) {
            // Anything waiting, on the wire, queued for retry or failed is newer than this read.
            const localEdits =
              hasPendingSave(pendingRef.current) ||
              !!inflightRef.current ||
              !!saveTimerRef.current ||
              !!retryTimerRef.current ||
              failedRef.current;
            applyFresh(fresh, false);
            if (!localEdits) {
              seedFixes(fresh);
              seedPlacement(fresh);
            }
            if (!styleTouchedRef.current && fresh.captionStyle) setCaptionStyle(fresh.captionStyle);
          }
        }
        setLiveStatus('ready');
      })
      .catch(() => {
        if (alive) setLiveStatus('failed');
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, uploadId, clipProp.id, liveNonce]);
  useEffect(() => {
    if (!open || clip.captionsBurnedIn) return;
    let live = true;
    api.clips
      .getCaptions(uploadId, clip.id)
      .then((r) => {
        if (!live) return;
        setCapsFor({
          clipId: clip.id,
          saveCount,
          trimCount,
          segments: r?.data?.segments ?? null,
          pages: r?.data?.pages ?? null,
          pageSettings: r?.data?.pageSettings ?? null,
          editSegments: r?.data?.editSegments ?? null,
        });
      })
      .catch(() => {
        if (!live) return;
        // A failed refetch after a trim leaves no list for the trimmed clip.
        setCapsFor((prev) =>
          prev && prev.clipId === clip.id && prev.trimCount === trimCount
            ? prev
            : { clipId: clip.id, saveCount, trimCount, segments: null, pages: null, pageSettings: null, editSegments: null, failed: true },
        );
      });
    return () => {
      live = false;
    };
  }, [open, uploadId, clip.id, clip.captionsBurnedIn, saveCount, trimCount, reloadNonce]);
  // Pages describe the saved export. Use them only when the preview shows the
  // same thing: the settings they were built for equal the current ones, no
  // unsaved typo edits, no local trim, the cleaned timeline when the clip was
  // auto-cleaned, and they were fetched after the latest save.
  const hasUnsavedEdits =
    segmentEdits.size !== savedOverrides.length ||
    savedOverrides.some((o) => segmentEdits.get(o.index) !== o.text);
  const pagesFresh = capsFor?.clipId === clip.id && capsFor.saveCount === saveCount && !capsFor.failed;
  const pagesMatchPreview =
    pagesFresh &&
    capsFresh &&
    !hasUnsavedEdits &&
    (!clip.autoCleanApplied || useCleanedCaptions || !!pendingMedia) &&
    pageSettingsMatch(capsFor?.pageSettings, {
      sizeScale: captionSizeScale,
      positionXY: captionPositionXY,
      captionPosition: clip.captionPosition,
    });
  const captionPages = pagesMatchPreview ? capsFor?.pages?.[captionStyle] : undefined;
  const canBurnCaptions = !clip.captionsBurnedIn && captionSegments.length > 0;
  // The cuts editor plays the master, whose timeline the captions do not follow.
  const showCaptionOverlay = canBurnCaptions && addCaptions && !cutsOpen;

  // Debounced save for transcript edits, drag positions, and box resize.
  // Style change still saves immediately (it's a discrete pick). Edits to
  // text/position/size fire many state updates; debounce so we PATCH once
  // after the user pauses.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Fields waiting for the debounce. Edits made inside the window merge here
  // instead of replacing each other, so a reset is never dropped by the next
  // edit. A reset position is an explicit null.
  const pendingRef = useRef<PendingSave>({});
  // The save request that is on the wire right now. It never rejects and resolves
  // to true when that request saved. Export and close wait for it, because it
  // already took its edits out of pendingRef.
  const inflightRef = useRef<Promise<boolean> | null>(null);
  // "Not saved, retrying..." then "Not saved" with a Retry button.
  const [saveState, setSaveState] = useState<'ok' | 'retrying' | 'failed'>('ok');
  const attemptsRef = useRef(0);
  // Set when a save run told the user what happened (a toast), or dropped typo fixes. Post now and
  // Schedule read them to stop without adding a second message. Reset at the start of each post wait.
  const saveReportedRef = useRef(false);
  const saveDroppedFixesRef = useRef(false);
  // While a Post now or Schedule waits on the save, the save path records its message here
  // instead of showing it: saveBeforePost throws it as the one message, with "Nothing was posted."
  const postWaitRef = useRef(false);
  const postMessageRef = useRef<string | null>(null);
  // A post that stopped because the last edit didn't save already said so: if the editor closes during
  // or right after that stop and the retries run out, the closed give-up stays quiet, so the edit gets
  // one message. A newer edit, a save that lands, or the chip reaching "Not saved" with the editor open
  // clears it: a later close says the edit was not saved again.
  const postToldUnsavedRef = useRef(false);
  const reportSave = useCallback((kind: 'warning' | 'error', text: string) => {
    if (postWaitRef.current) {
      if (postMessageRef.current === null) postMessageRef.current = text;
    } else {
      toast[kind](text);
    }
  }, []);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failedRef = useRef(false);
  // False once the modal closed or unmounted: saves still run from refs then, but nothing shows.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  // Always the latest flushPending, so a retry timer or a close still runs the current one.
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  // Post-caption saves (declared with the post caption below) count as unsaved work too.
  const pendingCaptionRef = useRef<string | null>(null);
  const captionInflightRef = useRef<Promise<void> | null>(null);
  // Holds the stale-deploy auto-reload off while anything is unsaved.
  const busyReleaseRef = useRef<(() => void) | null>(null);
  const syncBusy = useCallback(() => {
    const unsaved =
      hasPendingSave(pendingRef.current) ||
      !!inflightRef.current ||
      !!saveTimerRef.current ||
      !!retryTimerRef.current ||
      failedRef.current ||
      pendingCaptionRef.current !== null ||
      !!captionInflightRef.current;
    if (unsaved && !busyReleaseRef.current) busyReleaseRef.current = markBusy();
    else if (!unsaved && busyReleaseRef.current) {
      busyReleaseRef.current();
      busyReleaseRef.current = null;
    }
  }, []);
  // Merges what a save response says about the clip into the latest copy, and tells the parent.
  const noteSaved = useCallback((saved: Partial<VideoClip> | undefined) => {
    if (!saved || typeof saved !== 'object') return;
    if (typeof saved.captionRev === 'number') {
      revRef.current = saved.captionRev;
      revUnsureRef.current = false;
    }
    const merged = { ...liveRef.current, ...saved } as VideoClip;
    liveRef.current = merged;
    onClipUpdatedRef.current?.(merged);
  }, []);
  // A save without caption keys (post caption, style) is not checked or bumped by the
  // server, so its response says nothing about the lines the editor shows. Tell the
  // parent only: the rev and trim state the editor holds stay as they were, so the next
  // typo save still meets the 409 check if a trim happened elsewhere.
  const noteSavedNoCaptionKeys = useCallback((saved: Partial<VideoClip> | undefined) => {
    if (!saved || typeof saved !== 'object') return;
    onClipUpdatedRef.current?.({ ...liveRef.current, ...saved } as VideoClip);
  }, []);
  /**
   * Sends what is waiting, with the rev the editor last saw. Everything it needs
   * comes from refs, so it keeps working after the modal closed: a 409 gets one
   * re-send with the new rev (or drops the typo fixes when a trim got there first),
   * and a network failure retries on a timer.
   * Resolves to true when the edits are saved or deliberately dropped. Never throws.
   */
  const sendPending = useCallback(
    async (pending: PendingSave): Promise<boolean> => {
      let p = pending;
      let resent = false;
      // A run that ended for good (saved, dropped or refused): clear the retry chip and the held reload.
      const endRun = () => {
        attemptsRef.current = 0;
        failedRef.current = false;
        setSaveState('ok');
        syncBusy();
      };
      for (;;) {
        // The trim state this request goes out with: a 409 is judged against it, not against
        // whatever the editor holds when the answer comes back (a trim may have landed since).
        const sentWith = liveRef.current;
        // A trim that lands in this tab while the request is out moves the lines under its typo fixes.
        const sentTrimCount = trimCountRef.current;
        // The rev this request was sent against. A save and a trim each bump it once.
        const sentRev = revRef.current;
        // Whether that rev is the server's (no answer lost since the last one that gave it).
        const sentRevSure = !revUnsureRef.current;
        const payload: Parameters<typeof api.clips.updateClip>[2] = {};
        if (p.overrides !== undefined) payload.segmentOverrides = p.overrides;
        if (p.posXY !== undefined) payload.captionPositionXY = p.posXY;
        if (p.scale !== undefined) payload.captionSizeScale = p.scale;
        if (revRef.current !== undefined) payload.expectedCaptionRev = revRef.current;
        try {
          const r = await api.clips.updateClip(uploadId, clipProp.id, payload);
          // A trim that landed in this tab while this was out makes its read-back the newer copy: this
          // answer describes the clip before the trim (its rev and its fix indexes), so keep it out.
          if (trimCountRef.current === sentTrimCount) {
            noteSaved(r?.data?.clip);
            if (p.overrides !== undefined) setSavedOverrides(p.overrides);
          }
          if (p.overrides !== undefined) refusedRef.current = null;
          postToldUnsavedRef.current = false;
          setSaveCount((n) => n + 1);
          attemptsRef.current = 0;
          failedRef.current = false;
          setSaveState('ok');
          notifyOutputEdited({ sourceOutputId: `clip:${clipProp.id}` });
          return true;
        } catch (err) {
          const info = saveErrorInfo(err);
          if (info.status === 409 && info.code === 'CAPTION_CONFLICT' && info.freshClip) {
            const fresh = info.freshClip;
            const before = sentWith;
            // A trim landed here while this was out (or a read showed one), the editor read the clip after it (no
            // landed video waits for its read-back), and this answer's rev is above that read's: it is newer than
            // the editor's copy. When its cut differs from that copy (another writer reset or re-cut since; a trim
            // and a Reset each move the rev), it is taken and the lists are read again (below), even if it shows
            // the cut this request was sent with.
            const newerCut =
              trimCountRef.current !== sentTrimCount &&
              pendingMediaRef.current === null &&
              typeof fresh.captionRev === 'number' &&
              typeof revRef.current === 'number' &&
              fresh.captionRev > revRef.current &&
              trimStateDiffers(liveRef.current, fresh);
            // Otherwise, when the editor took in a newer cut while this was out and this answer still shows the
            // cut it was sent with, it is older, so the editor keeps its copy, as the read-back and the read before
            // a post do. This request was made on the old lines, so its fixes are dropped below.
            const older = trimCountRef.current !== sentTrimCount && !newerCut && !trimStateDiffers(before, fresh);
            if (!older) applyFresh(fresh);
            if (resent && !older) {
              // Lost the race twice: show what the server has and say so.
              seedFixes(fresh);
              seedPlacement(fresh);
              reportSave('warning', 'This clip changed while you were editing, so your last edit was not saved. The latest version is showing.');
              saveReportedRef.current = true;
              // Everything still waiting was made against the version just replaced.
              pendingRef.current = {};
              endRun();
              return false;
            }
            if (!older) resent = true;
            if (older || (trimStateDiffers(before, fresh) && !trimStateDiffers(seededForRef.current, fresh))) {
              // The typo list was last seeded from this trim state (a trim read back here), so what waits was
              // typed on its lines. Only this request was made on the old ones, whether it went out before the
              // landing or between the landing and the read-back: drop its fixes, keep what waits.
              const rest: PendingSave = { ...p };
              delete rest.overrides;
              if (p.overrides !== undefined) {
                reportSave('warning', 'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.');
                saveReportedRef.current = true;
                saveDroppedFixesRef.current = true;
              }
              if (!hasPendingSave(rest)) {
                endRun();
                return true;
              }
              p = rest;
              continue;
            }
            if (trimStateDiffers(before, fresh) || newerCut) {
              // A trim moved the lines under the fixes: they cannot be placed, so drop them.
              // Position and size do not depend on the lines and are sent again.
              seedFixes(fresh);
              const count = trimCountRef.current + 1;
              trimCountRef.current = count;
              setTrimCount(count);
              setReadBackCount(count);
              setReadBackFailed(false);
              // The trim's own refetch is superseded by this count, so drop its stand-in video.
              setPendingMedia(null);
              const { overrides, ...rest } = p;
              // Fixes still waiting were written against the old lines too: drop them with these.
              // What waits is the whole fix list, so count only the lines that differ from what this
              // request carried (or, when it carried no fixes, from what the server had).
              const waitingList = pendingRef.current.overrides;
              const waiting = waitingList
                ? changedFixCount(waitingList, overrides ?? sentWith.captionConfig?.segmentOverrides ?? [])
                : 0;
              pendingRef.current = { ...pendingRef.current, overrides: undefined };
              if (overrides !== undefined || waiting > 0) {
                const also = overrides !== undefined ? ' too' : '';
                reportSave(
                  'warning',
                  `This clip was trimmed, so your typo fixes were removed${
                    waiting > 0 ? ` (${waiting} waiting ${waiting === 1 ? 'fix was' : 'fixes were'} dropped${also})` : ''
                  }. Your caption position and size were kept.`,
                );
                saveReportedRef.current = true;
                saveDroppedFixesRef.current = true;
              }
              if (!hasPendingSave(rest)) {
                endRun();
                return true;
              }
              p = rest;
            }
            continue;
          }
          if (info.status === 400 || info.status === 404) {
            // The server will never accept this body: say why and drop it.
            // The server's text is a field path; show plain copy instead.
            const refusal =
              info.status === 400
                ? 'That change could not be saved. Check the caption and try again.'
                : "Your caption edits couldn't be saved.";
            reportSave('error', refusal);
            refusedRef.current = refusal;
            saveReportedRef.current = true;
            endRun();
            return false;
          }
          // Network error, timeout or 5xx: keep what failed to save (unless a newer edit
          // already replaced it) and try again on a timer.
          // The server may have taken this one, so the rev the editor holds may be behind.
          revUnsureRef.current = true;
          if (p.overrides !== undefined && trimCountRef.current !== sentTrimCount) {
            // A trim landed in this tab while this was out: its typo fixes were made on the old lines
            // and cannot go again. Say so once; position, size and what waits are still sent. Unless the
            // list read back after the trim already shows them: the server took this before the trim and
            // only the answer was lost, so nothing was dropped.
            const after = seededForRef.current;
            // Kept only if the rev moved twice (this save, then the trim). A text match alone can come from
            // another fix that the trim shortened to the same words. The count only holds for a rev the
            // server gave: after an earlier lost answer, that save may be the bump (F-Q8).
            // Known residual (Q2): another tab's caption save between this send and the read-back can also
            // stand in for this save's bump. Closing it needs a receipt the read-back can show.
            const kept =
              sentRevSure &&
              fixesInPlace(p.overrides, sentWith, after) &&
              typeof sentRev === 'number' && typeof after.captionRev === 'number' && after.captionRev >= sentRev + 2;
            const rest: PendingSave = { ...p };
            delete rest.overrides;
            p = rest;
            if (!kept) {
              reportSave('warning', 'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.');
              saveReportedRef.current = true;
              saveDroppedFixesRef.current = true;
            }
            if (!hasPendingSave(p) && !hasPendingSave(pendingRef.current)) {
              // Nothing is left to retry: the chip and the held reload go too.
              endRun();
              return true;
            }
          }
          pendingRef.current = { ...p, ...pendingRef.current };
          console.error('Failed to save caption edits', err);
          attemptsRef.current += 1;
          const delay = RETRY_DELAYS_MS[attemptsRef.current - 1];
          if (delay === undefined) {
            if (openRef.current) {
              failedRef.current = true;
              setSaveState('failed');
              // The chip now says "Not saved": that is the latest word on this edit, not the post's stop.
              postToldUnsavedRef.current = false;
            } else {
              // The modal is gone, so there is no chip or Retry button: say it and let go.
              // While a post waits, its own "nothing was posted" is the one message.
              pendingRef.current = {};
              failedRef.current = false;
              if (postToldUnsavedRef.current) postToldUnsavedRef.current = false;
              else reportSave('error', 'Your caption change was not saved. Open the clip and try again.');
              syncBusy();
            }
          } else {
            setSaveState('retrying');
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              void flushRef.current();
            }, delay);
          }
          return false;
        }
      }
    },
    [uploadId, clipProp.id, noteSaved, applyFresh, seedFixes, seedPlacement, syncBusy, reportSave, setPendingMedia],
  );
  /**
   * Waits for a save already in flight, then sends whatever is still waiting.
   * Resolves to true when what it was responsible for is saved: its own send if
   * it sent something, else the last in-flight request it waited for, else true.
   * Never throws.
   */
  const flushPending = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    let waitedResult = true;
    while (inflightRef.current) {
      const running = inflightRef.current;
      waitedResult = await running;
      if (inflightRef.current === running) inflightRef.current = null;
    }
    const pending = pendingRef.current;
    if (!hasPendingSave(pending)) {
      syncBusy();
      return waitedResult;
    }
    pendingRef.current = {};
    setSaving(true);
    const request = (async () => {
      try {
        return await sendPending(pending);
      } finally {
        setSaving(false);
      }
    })();
    inflightRef.current = request;
    syncBusy();
    const saved = await request;
    if (inflightRef.current === request) inflightRef.current = null;
    syncBusy();
    return saved;
  }, [sendPending, syncBusy]);
  // The Retry button after the automatic tries ran out.
  const retrySave = useCallback(() => {
    attemptsRef.current = 0;
    failedRef.current = false;
    setSaveState('ok');
    void flushRef.current();
  }, []);
  // The ref is the real guard (it flips synchronously); the state mirrors it so
  // the Download buttons can show that a save is being waited on.
  const exportWaitingRef = useRef(false);
  const [exportWaiting, setExportWaiting] = useState(false);
  /** Export reads position, size and fixes from the DB, so save what is waiting first. */
  const exportAfterSave = useCallback(
    async (skipCaptions: boolean) => {
      // A second click while the first still waits on the save must not export twice.
      if (exportWaitingRef.current) return;
      exportWaitingRef.current = true;
      setExportWaiting(true);
      let saved = true;
      try {
        saved = await flushPending();
        // A failed save re-queues its edits. Try once more: this waits for any
        // retry already in flight (such as the timer's), then resends what is left.
        if (!saved) saved = await flushPending();
      } finally {
        exportWaitingRef.current = false;
        setExportWaiting(false);
      }
      if (!saved) {
        // The save failed twice. Export anyway, but say what the file may lack.
        // Edits made after the click do not count here.
        toast.warning("Your last caption edit didn't save, so this download may not include it.");
      }
      onExport(clip.id, viewMode, captionStyle, skipCaptions);
    },
    [flushPending, onExport, clip.id, viewMode, captionStyle],
  );
  /**
   * Post now and Schedule send the video the editor holds, and the server burns the captions of the cut it
   * holds: they must be the same cut. A trim from MCP or another tab that no save ran into (no 409) never
   * reaches the editor, so read the clip and compare its cut with the one the editor holds. A trim
   * that landed here during the wait is read back first, so it is not taken for one from elsewhere, and
   * one that lands while the read is out sends the read again: its answer is older than the editor's copy.
   * When the cut moved, show the server's and stop: nothing is sent. A read lost on the network is tried
   * once more; a read that still fails posts as before. While this tab's own trim runs nothing is
   * compared: saveBeforePost stops on it.
   */
  const checkTrimBeforePost = useCallback(async () => {
    const readClip = async () => {
      try {
        return (await api.clips.getClip(uploadId, clipProp.id))?.data?.clip;
      } catch (err) {
        // No answer at all (network error, timeout): once more. An HTTP error is not tried again.
        if (saveErrorInfo(err).status !== undefined) throw err;
        return (await api.clips.getClip(uploadId, clipProp.id))?.data?.clip;
      }
    };
    for (let reads = 1; ; reads += 1) {
      while (readBackRef.current) await readBackRef.current;
      if (trimRunsHere()) return;
      const sentAt = trimCountRef.current;
      let fresh: VideoClip | undefined;
      try {
        fresh = await readClip();
      } catch {
        return;
      }
      if (trimRunsHere()) return;
      if (trimCountRef.current !== sentAt) {
        // The editor took in a newer cut while the read was out: read again, never roll it back.
        if (reads < POST_CHECK_MAX_READS) continue;
        return;
      }
      if (!fresh || !trimStateDiffers(liveRef.current, fresh)) return;
      // A trim that landed here and whose read-back failed: the new cut is this tab's own.
      const own = pendingMediaRef.current !== null;
      // Fixes still waiting were typed on the old lines: they cannot go with the new rev.
      const waitingList = pendingRef.current.overrides;
      const waiting = waitingList ? changedFixCount(waitingList, liveRef.current.captionConfig?.segmentOverrides ?? []) : 0;
      pendingRef.current = { ...pendingRef.current, overrides: undefined };
      applyFresh(fresh);
      seedFixes(fresh);
      // Like a 409 that shows a trim: the lists and the cut panel read again for the new cut.
      const count = trimCountRef.current + 1;
      trimCountRef.current = count;
      setTrimCount(count);
      setReadBackCount(count);
      setReadBackFailed(false);
      setPendingMedia(null);
      syncBusy();
      const dropped = waiting > 0 ? ' A typo fix you just made was dropped because it was on the old lines.' : '';
      throw new Error(
        own
          ? `Your re-cut just finished.${dropped} Check it, then post again.`
          : `This clip was just re-cut, so nothing was posted.${dropped} Check it, then post again.`,
      );
    }
  }, [uploadId, clipProp.id, applyFresh, seedFixes, setPendingMedia, syncBusy, trimRunsHere]);
  /** Post now and Schedule read caption_config on the server: save what is waiting, retry once, else stop. */
  const saveBeforePost = useCallback(async () => {
    const trimStop = () => new Error(trimCheckAgainRef.current ? TRIM_CHECK_AGAIN_STOP : TRIM_RUNNING_STOP);
    // This tab's own trim or Reset is running: the cut is about to change, so nothing goes out yet.
    if (trimRunsHere()) throw trimStop();
    saveReportedRef.current = false;
    saveDroppedFixesRef.current = false;
    postMessageRef.current = null;
    postWaitRef.current = true;
    try {
      // Something is still waiting: a pending save, one in flight, or a retry timer.
      const stillWaiting = () => hasPendingSave(pendingRef.current) || !!inflightRef.current || !!retryTimerRef.current;
      let saved = await flushPending();
      // Retry only while the edit can still go out. A save the server refused for good is gone: no point.
      if (!saved && stillWaiting()) saved = await flushPending();
      // A refused save, a trim that dropped the typo fixes, or a reseed stops the post, with the
      // save path's own text as the one message. The captions can then be looked at first.
      const stopOnSaveReport = () => {
        if (saveReportedRef.current || saveDroppedFixesRef.current) {
          const said = postMessageRef.current ?? 'Your caption edits were not saved.';
          throw new Error(`${said} Nothing was posted.`);
        }
      };
      stopOnSaveReport();
      if (!saved) {
        postToldUnsavedRef.current = true;
        throw new Error("Your last caption edit didn't save, so nothing was posted. Try again.");
      }
      // A refusal said earlier: the editor still shows fixes the server does not have.
      if (refusedRef.current) throw new Error(`${refusedRef.current} Nothing was posted.`);
      // The post goes out with the cut the server has (follow-up 1).
      await checkTrimBeforePost();
      // A save answered during that read can still have dropped a fix.
      stopOnSaveReport();
      // A trim started here during the wait is still running.
      if (trimRunsHere()) throw trimStop();
    } finally {
      postWaitRef.current = false;
      postMessageRef.current = null;
    }
  }, [flushPending, checkTrimBeforePost, trimRunsHere]);
  // Post now and Schedule read the video after their wait: a trim that landed during it changed it.
  const postMediaUrls = useCallback(() => {
    const url = pendingMediaRef.current?.url ?? selectClipVideoSrc(liveRef.current, viewMode, showOriginal);
    return url ? [url] : [];
  }, [viewMode, showOriginal]);
  const persistEdits = useCallback(
    (patch: PendingSave) => {
      pendingRef.current = { ...pendingRef.current, ...patch };
      postToldUnsavedRef.current = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushPending();
      }, 600);
      syncBusy();
    },
    [flushPending, syncBusy],
  );

  // Debounced post-caption save — separate timer from segmentEdits so a fast
  // typist editing the post caption doesn't queue up segment-edit saves and
  // vice versa. Same 600ms cadence for consistency.
  const captionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // pendingCaptionRef (declared above): text waiting for the debounce. Taken out
  // (set to null) the moment it is sent, so the timer, close and unmount can never
  // send the same text twice. captionInflightRef: the request on the wire. Saves go
  // one at a time, so the newest text always lands last. It never rejects.
  const flushPostCaption = useCallback(async () => {
    if (captionSaveTimerRef.current) {
      clearTimeout(captionSaveTimerRef.current);
      captionSaveTimerRef.current = null;
    }
    while (captionInflightRef.current) {
      const running = captionInflightRef.current;
      await running;
      if (captionInflightRef.current === running) captionInflightRef.current = null;
    }
    const next = pendingCaptionRef.current;
    if (next === null) {
      syncBusy();
      return;
    }
    pendingCaptionRef.current = null;
    setSavingCaption(true);
    const request = (async () => {
      try {
        const r = await api.clips.updateClip(uploadId, clip.id, { suggestedCaption: next });
        noteSavedNoCaptionKeys(r?.data?.clip);
        notifyOutputEdited({ sourceOutputId: `clip:${clip.id}` });
      } catch (err) {
        console.error('Failed to save post caption', err);
      } finally {
        setSavingCaption(false);
      }
    })();
    captionInflightRef.current = request;
    syncBusy();
    await request;
    if (captionInflightRef.current === request) captionInflightRef.current = null;
    syncBusy();
  }, [uploadId, clip.id, syncBusy, noteSavedNoCaptionKeys]);
  const handlePostCaptionChange = useCallback((next: string) => {
    setPostCaption(next);
    pendingCaptionRef.current = next;
    if (captionSaveTimerRef.current) clearTimeout(captionSaveTimerRef.current);
    captionSaveTimerRef.current = setTimeout(() => {
      void flushPostCaption();
    }, 600);
    syncBusy();
  }, [flushPostCaption, syncBusy]);

  const persistStyle = useCallback(async (style: CaptionStylePreset) => {
    setSaving(true);
    try {
      const r = await api.clips.updateClip(uploadId, clip.id, { captionStyle: style });
      noteSavedNoCaptionKeys(r?.data?.clip);
      notifyOutputEdited({ sourceOutputId: `clip:${clip.id}` });
      setSaveCount((n) => n + 1);
    } catch (err) {
      console.error('Failed to save caption style', err);
    } finally {
      setSaving(false);
    }
  }, [uploadId, clip.id, noteSavedNoCaptionKeys]);

  const handleStyleChange = (style: CaptionStylePreset) => {
    styleTouchedRef.current = true;
    setCaptionStyle(style);
    persistStyle(style);
  };

  const handlePositionDragChange = useCallback((pos: { x: number; y: number }) => {
    setCaptionPositionXY(pos);
    persistEdits({ posXY: pos });
  }, [persistEdits]);

  // Resize is independent from drag — never touches positionXY. Movement of
  // the corner handle in CaptionOverlay calls this with the new clamped
  // scale. Same debounced persist path; size becomes one more key in the
  // caption_config JSONB merge.
  const handleSizeChange = useCallback((scale: number) => {
    setCaptionSizeScale(scale);
    persistEdits({ scale });
  }, [persistEdits]);

  const handleSegmentTextChange = useCallback((index: number, text: string) => {
    if (typoListStale) return;
    setSegmentEdits(prev => {
      const next = new Map(prev);
      const original = baseSegments[index]?.text ?? '';
      // If the user reverts to the original text, drop the override entirely
      // so we don't bloat caption_config with no-op entries.
      if (text === original) next.delete(index);
      else next.set(index, text);
      const overrides = Array.from(next.entries()).map(([i, t]) => ({ index: i, text: t }));
      persistEdits({ overrides });
      return next;
    });
  }, [baseSegments, persistEdits, typoListStale]);

  const handleResetPosition = useCallback(() => {
    setCaptionPositionXY(undefined);
    // A reset persists like a drag does, with an explicit null, so the saved
    // settings and the preview agree.
    persistEdits({ posXY: null });
  }, [persistEdits]);

  const handleResetSize = useCallback(() => {
    setCaptionSizeScale(undefined);
    // Sending sizeScale=1 explicitly clears the override at burn time —
    // buildPositionPrefix omits \fscx when sizeScale is 1.
    persistEdits({ scale: 1 });
  }, [persistEdits]);

  // A trim changes the list saved typo fixes index into. The server remaps the
  // saved fixes, so read the clip again (GET clip) once it lands, and drop any fix
  // still waiting to be saved against the old list. The captions are fetched again
  // through trimCount.
  const handleTrimStart = useCallback(() => {
    setTrimRunningClip(clip.id);
  }, [clip.id, setTrimRunningClip]);
  // The job did not start or failed: nothing changed, so the old list is still right.
  const handleTrimFailed = useCallback(() => {
    setTrimRunningClip(null);
  }, [setTrimRunningClip]);
  const refreshAfterTrim = useCallback(
    (count: number) => {
      setReadBackFailed(false);
      const id = clip.id;
      const readBack: Promise<void> = Promise.resolve()
        .then(() => api.clips.getClip(uploadId, id))
        .then((r) => {
          if (count !== trimCountRef.current) return;
          // The editor shows another clip now: this answer is the last clip's, so it does not land here. The
          // shown clip's own read seeds its list, so this read-back no longer holds the list.
          if (shownIdRef.current !== id) {
            setReadBackCount(count);
            return;
          }
          const fresh = r?.data?.clip;
          if (!fresh) throw new Error('No clip in the response');
          applyFresh(fresh);
          seedFixes(fresh);
          setPendingMedia(null);
          setReadBackCount(count);
        })
        .catch(() => {
          if (count !== trimCountRef.current) return;
          // Lost after a clip change: the same, it is not the shown clip's to report.
          if (shownIdRef.current !== id) setReadBackCount(count);
          else setReadBackFailed(true);
        })
        .finally(() => {
          if (readBackRef.current === readBack) readBackRef.current = null;
        });
      readBackRef.current = readBack;
    },
    [uploadId, clip.id, applyFresh, seedFixes, setPendingMedia],
  );
  const handleTrimApplied = useCallback(
    (media: { url: string; thumbnailUrl: string | null }, bounds: { startTime: number; endTime: number }) => {
      // Show the new video and bounds now; the fresh clip replaces them when it lands.
      setPendingMedia({ url: media.url });
      // The trim (or a reset) has landed and the trim bounds are part of the post: tell the note.
      notifyOutputEdited({ sourceOutputId: `clip:${clip.id}` });
      const prev = liveRef.current;
      // A clip joined from several cuts keeps its stored length (the bounds span the gaps too).
      // Judged by the master: a clip with one cut left, or one coming back, is still one.
      const multiCut = masterCutCount(prev) > 1;
      const next: VideoClip = {
        ...prev,
        startTime: bounds.startTime,
        endTime: bounds.endTime,
        thumbnailUrl: media.thumbnailUrl ?? prev.thumbnailUrl,
        ...(multiCut ? {} : { duration: bounds.endTime - bounds.startTime }),
      };
      liveRef.current = next;
      setLive(next);
      // A typo fix still waiting (for the debounce or a retry) was written against the old
      // lines: drop it, and say so.
      // Keep the explicit `overrides: undefined`: if a save in flight fails on the network after this,
      // its re-queue merges as { ...old, ...pendingRef.current }. sendPending also drops that save's
      // fixes by the trim count; this key is the second guard (pinned by ClipEditorModal.fixwave3 R2).
      const droppedFix = pendingRef.current.overrides !== undefined;
      pendingRef.current = { ...pendingRef.current, overrides: undefined };
      if (droppedFix) {
        // Through reportSave, so a waiting Post now or Schedule stops with it as its one message.
        reportSave('warning', 'A caption fix you just made was dropped because the clip was trimmed. Make it again on the new lines.');
        saveReportedRef.current = true;
        saveDroppedFixesRef.current = true;
      }
      if (!hasPendingSave(pendingRef.current) && !inflightRef.current) {
        // Nothing is left to retry, so the chip and the held reload go too.
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        attemptsRef.current = 0;
        failedRef.current = false;
        setSaveState('ok');
        syncBusy();
      }
      const count = trimCountRef.current + 1;
      trimCountRef.current = count;
      setTrimCount(count);
      setTrimRunningClip(null);
      refreshAfterTrim(count);
    },
    [refreshAfterTrim, syncBusy, reportSave, setPendingMedia, setTrimRunningClip, clip.id],
  );
  // Retry whichever half of the reload failed; the typo list stays locked until both land.
  const retryTrimReload = useCallback(() => {
    if (readBackFailed) refreshAfterTrim(trimCountRef.current);
    if (capsFailed) {
      setCapsFor(null);
      setReloadNonce((n) => n + 1);
    }
  }, [readBackFailed, capsFailed, refreshAfterTrim]);

  // Closing sends what is still waiting, so a quick close does not lose edits.
  const handleClose = useCallback(() => {
    void flushPending();
    void flushPostCaption();
    onClose();
  }, [flushPending, flushPostCaption, onClose]);

  // Unmounting without a close (parent drops the modal) flushes too; after a
  // close the pending set is already empty, so nothing is sent twice.
  const flushCaptionRef = useRef(flushPostCaption);
  useEffect(() => {
    flushRef.current = flushPending;
    flushCaptionRef.current = flushPostCaption;
  }, [flushPending, flushPostCaption]);
  useEffect(() => {
    return () => {
      openRef.current = false;
      void flushRef.current();
      void flushCaptionRef.current();
    };
  }, []);

  // Escape key
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, handleClose]);

  // Backdrop click
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === backdropRef.current) handleClose();
  };

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onClick={handleBackdropClick}
    >
      <ClipEditorTour />
      <div className="relative flex w-full max-w-[800px] max-h-[90vh] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in slide-in-from-bottom-4 duration-300">
        <div className="flex flex-col lg:flex-row w-full overflow-y-auto">
          {/* Left: Video Player (45%) */}
          <div className="flex items-center justify-center p-4 lg:w-[45%] shrink-0 bg-background/50">
            <div ref={playerContainerRef} className="w-full max-w-[280px] space-y-3">
              {videoSrc ? (
                <VideoPlayer
                  ref={playerRef}
                  key={`${viewMode}-${videoSrc}`}
                  src={videoSrc}
                  poster={viewMode === 'split' ? undefined : effectiveThumbnailUrl}
                  aspectRatio={aspectRatio}
                  showControls
                  duration={effectiveDuration}
                  captionSegments={showCaptionOverlay ? overlaySegments : undefined}
                  captionPages={showCaptionOverlay ? captionPages : undefined}
                  captionStyle={captionStyle}
                  captionPosition={clip.captionPosition}
                  viewMode={viewMode}
                  captionsEnabled={showCaptionOverlay}
                  captionPositionXY={captionPositionXY}
                  captionSizeScale={captionSizeScale}
                  captionDraggable={showCaptionOverlay}
                  onCaptionPositionChange={handlePositionDragChange}
                  onCaptionSizeChange={handleSizeChange}
                />
              ) : (
                <div className={`flex items-center justify-center bg-black/40 rounded-lg ${
                  aspectRatio === '9:16' ? 'aspect-[9/16]' : aspectRatio === '1:1' ? 'aspect-square' : 'aspect-video'
                }`}>
                  <div className="text-center text-muted-foreground">
                    <Film className="h-8 w-8 mx-auto mb-2 opacity-40" />
                    <p className="text-xs">No video available</p>
                  </div>
                </div>
              )}
              {masterCutCount(clip) > 1 ? (
                <ClipCutTrimControls
                  uploadId={uploadId}
                  clipId={clip.id}
                  refreshKey={trimCount}
                  isTrimmed={pendingMedia ? true : !!clip.isTrimmed}
                  trimStatus={clip.trimStatus ?? 'idle'}
                  videoRef={trimVideoElRef}
                  onOpenChange={setCutsOpen}
                  onTrimStart={handleTrimStart}
                  onTrimFailed={handleTrimFailed}
                  onTrimApplied={handleTrimApplied}
                />
              ) : (
              <ClipTrimControls
                uploadId={uploadId}
                clipId={clip.id}
                startTime={effectiveStartTime}
                endTime={effectiveEndTime}
                originalStartTime={clip.originalStartTime ?? clip.startTime}
                originalEndTime={clip.originalEndTime ?? clip.endTime}
                isTrimmed={pendingMedia ? true : !!clip.isTrimmed}
                markReady={liveStatus === 'ready'}
                onTimedOutChange={noteTrimTimedOut}
                playheadDisabled={cleanedAvailable && !showOriginal && !pendingMedia}
                trimStatus={clip.trimStatus ?? 'idle'}
                videoRef={trimVideoElRef}
                onTrimStart={handleTrimStart}
                onTrimFailed={handleTrimFailed}
                onTrimApplied={handleTrimApplied}
              />
              )}
            </div>
          </div>

          {/* Right: Controls (55%) */}
          <div className="flex flex-col gap-5 p-6 lg:w-[55%] overflow-y-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-foreground truncate">
                  {clip.title || `Clip ${clip.sortOrder + 1}`}
                </h2>
                <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                  <span>{formatDuration(effectiveDuration)}</span>
                  <span className="text-border">|</span>
                  <span>{FORMAT_LABELS[clip.format] || clip.format}</span>
                  {clip.engagementPotential != null && clip.engagementPotential > 0 && (
                    <>
                      <span className="text-border">|</span>
                      <span className="text-accent">{clip.engagementPotential}% strength</span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground transition-colors shrink-0"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {saveState === 'retrying' && (
              <p role="status" className="text-[11px] text-muted-foreground animate-pulse">
                Not saved, retrying...
              </p>
            )}
            {saveState === 'failed' && (
              <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
                <span>Not saved</span>
                <button type="button" onClick={retrySave} className="shrink-0 font-medium underline">
                  Retry
                </button>
              </div>
            )}
            {liveStatus === 'failed' && (
              <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/50 px-3 py-2 text-xs text-foreground">
                <span>We couldn&apos;t load the latest version of this clip, so this may be out of date.</span>
                <button type="button" onClick={() => setLiveNonce((n) => n + 1)} className="shrink-0 font-medium underline">
                  Retry
                </button>
              </div>
            )}

            {/* View Mode Toggle — single vs split screen */}
            {hasSplitScreen && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">View</h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setViewMode('single')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      viewMode === 'single'
                        ? 'bg-primary-interactive text-white'
                        : 'border border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Single Speaker
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('split')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      viewMode === 'split'
                        ? 'bg-primary-interactive text-white'
                        : 'border border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Split Screen
                  </button>
                </div>
              </div>
            )}

            {cleanedAvailable && clip.cleanReport && (
              <ClipCleanBanner
                report={clip.cleanReport}
                showingOriginal={showOriginal}
                onToggleOriginal={setShowOriginal}
              />
            )}

            {/* Caption Controls — only show when captions are not burned in.
                Style picker stays as a discrete pick. The 3-position enum is
                gone — drag the caption block on the video to position it
                anywhere. The "Reset" button restores the smart-default
                placement (face-aware bottom for portrait, etc). */}
            {!clip.captionsBurnedIn && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-foreground">Caption Style</h3>
                  {saving && (
                    <span className="text-[11px] text-muted-foreground animate-pulse">Saving…</span>
                  )}
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <CaptionStylePopover
                    value={captionStyle}
                    onChange={handleStyleChange}
                    disabled={saving}
                  />
                  {captionPositionXY && (
                    <button
                      type="button"
                      onClick={handleResetPosition}
                      className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                      title="Reset caption to default position"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset position
                    </button>
                  )}
                  {captionSizeScale !== undefined && captionSizeScale !== 1 && (
                    <button
                      type="button"
                      onClick={handleResetSize}
                      className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                      title="Reset caption to default size"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset size
                    </button>
                  )}
                </div>
                {canBurnCaptions && (
                  <label className="flex items-start gap-2 text-xs text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addCaptions}
                      onChange={(e) => setAddCaptions(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Add EchoMe captions
                      <span className="block text-[11px] text-muted-foreground">
                        Turn off if your video already has captions on screen.
                      </span>
                    </span>
                  </label>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Drag the caption to move it. Drag the corner handle to resize.
                  Edit text below to fix typos. Clicking a line jumps the preview to that moment.
                </p>
              </div>
            )}

            {clip.captionsBurnedIn && (
              <div className="rounded-lg bg-background/50 border border-border px-3 py-2">
                <p className="text-xs text-muted-foreground">
                  Captions are burned into this clip. Style and position were set during processing.
                </p>
              </div>
            )}

            {/* Transcript — editable when captions aren't burned in. Each
                segment is an inline input; typing updates the on-video caption
                preview live (segmentOverrides → captionSegments → CaptionOverlay
                re-renders). Persists to caption_config on debounce. */}
            {clip.transcriptText && captionSegments.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">
                  Transcript
                  {!clip.captionsBurnedIn && (
                    <span className="ml-2 text-[10px] text-muted-foreground font-normal">
                      (click to edit)
                    </span>
                  )}
                </h3>
                {typoReloadError && (
                  <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
                    <span>Could not reload the captions after the trim. Text fixes stay off until they load.</span>
                    <button type="button" onClick={retryTrimReload} className="shrink-0 font-medium underline">
                      Retry
                    </button>
                  </div>
                )}
                <div data-tour="clip-editor-transcript" className="max-h-[200px] overflow-y-auto rounded-lg bg-background/50 border border-border p-3 space-y-1.5">
                  {captionSegments.map((seg, i) => {
                    const isEdited = segmentEdits.has(i);
                    const original = baseSegments[i]?.text ?? '';
                    return (
                      <div key={i} className="flex gap-2 text-xs items-center">
                        <button
                          type="button"
                          onClick={() => seekToLine(seekTimeFor(i, seg.start), { play: true })}
                          className="text-muted-foreground hover:text-foreground font-mono shrink-0 w-12 text-right tabular-nums cursor-pointer transition-colors"
                          title="Jump to this moment in the preview"
                        >
                          {formatDuration(seekTimeFor(i, seg.start))}
                        </button>
                        {clip.captionsBurnedIn ? (
                          <span className="text-foreground/80 flex-1">{seg.text}</span>
                        ) : (
                          <input
                            type="text"
                            value={seg.text}
                            onChange={(e) => handleSegmentTextChange(i, e.target.value)}
                            disabled={typoListStale}
                            onFocus={() => seekToLine(seekTimeFor(i, seg.start))}
                            onClick={() => seekToLine(seekTimeFor(i, seg.start))}
                            className={`flex-1 bg-transparent border-b border-transparent hover:border-border focus:border-primary-interactive focus:outline-none text-foreground/90 transition-colors px-1 py-0.5 ${
                              isEdited ? 'text-accent' : ''
                            }`}
                            title={isEdited ? `Edited from: "${original}"` : 'Click to edit'}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {clip.transcriptText && captionSegments.length === 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">Transcript</h3>
                <div className="rounded-lg bg-background/50 border border-border p-3">
                  <p className="text-xs text-foreground/70">{clip.transcriptText}</p>
                </div>
              </div>
            )}

            {/* Post caption — the text to paste into Instagram/LinkedIn/etc
                when uploading this clip. Editable: typing persists to
                video_clips.suggested_caption (debounced 600ms). Falls back
                to the kit-level IG caption when the per-clip value is empty,
                so unedited clips still inherit the kit default. */}
            <PostCaptionBlock
              caption={postCaption}
              fallback={instagramCaption}
              onChange={handlePostCaptionChange}
              saving={savingCaption}
            />

            {/* Export + Post Section */}
            <div className="pt-2 mt-auto space-y-3">
              <button
                type="button"
                onClick={() => void exportAfterSave(canBurnCaptions && !addCaptions)}
                disabled={exportWaiting}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-primary-interactive px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Download className="h-4 w-4" />
                {exportWaiting ? 'Saving…' : 'Download 1080p'}
              </button>
              <button
                type="button"
                onClick={() => void exportAfterSave(true)}
                disabled={exportWaiting}
                className="w-full text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                title="Download the clip without captions burned in — useful if you'll caption it elsewhere"
              >
                {exportWaiting ? 'Saving…' : 'Download without captions'}
              </button>

              {/* Multi-platform post actions — after the user has reviewed the clip
                  and its caption, they pick platforms and post or schedule. We pass
                  a finalization recipe so the backend worker burns captions with the
                  user's current style/position *before* posting to Outstand. Without
                  this, LinkedIn/IG/FB receive the raw uncaptioned clip. */}
              <VisualPostActions
                contentKitId={undefined}
                sourceOutputId={`clip:${clip.id}`}
                caption={postCaption.trim() || instagramCaption || ''}
                mediaUrls={clipVideoSrc ? [clipVideoSrc] : []}
                getMediaUrls={postMediaUrls}
                outputKind="clip"
                disabledReasons={youtubeDisabledReasons}
                // The post burns captions from the saved caption_config: send a pending typo fix first.
                // A save that fails twice rejects, which stops the post and shows this message once.
                beforeSubmit={saveBeforePost}
                finalizationRecipe={{
                  kind: 'clip',
                  upload_id: uploadId,
                  clip_id: clip.id,
                  caption_style: captionStyle,
                  // caption_position kept for backwards-compat; positionXY +
                  // segmentOverrides are read from caption_config server-side.
                  caption_position: clip.captionPosition || 'bottom',
                  view_mode: viewMode,
                  skip_captions: clip.captionsBurnedIn ? false : captionSegments.length === 0 || !addCaptions,
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
