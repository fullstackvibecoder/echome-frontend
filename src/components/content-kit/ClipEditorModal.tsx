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
import { ClipCleanBanner } from './ClipCleanBanner';
import { ClipTrimControls } from './ClipTrimControls';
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
  clip,
  uploadId,
  onExport,
  contentKitId,
  instagramCaption,
}: ClipEditorModalProps) {
  const [captionStyle, setCaptionStyle] = useState<CaptionStylePreset>(clip.captionStyle || 'modern');
  // Free-form drag-to-position. undefined → fall back to viewMode/style default.
  const [captionPositionXY, setCaptionPositionXY] = useState<{ x: number; y: number } | undefined>(
    clip.captionConfig?.positionXY,
  );
  // User-resized caption box scale. undefined → preset default (1.0). Persists
  // independently from positionXY so a user can resize without first dragging.
  const [captionSizeScale, setCaptionSizeScale] = useState<number | undefined>(
    typeof clip.captionConfig?.sizeScale === 'number' ? clip.captionConfig.sizeScale : undefined,
  );
  // Per-segment text overrides (typo fixes). Map keyed by filtered-segment index.
  const [segmentEdits, setSegmentEdits] = useState<Map<number, string>>(() => {
    const initial = new Map<number, string>();
    for (const o of clip.captionConfig?.segmentOverrides ?? []) initial.set(o.index, o.text);
    return initial;
  });
  const [viewMode, setViewMode] = useState<'single' | 'split'>('single');
  const [saving, setSaving] = useState(false);
  // When auto-clean ran, the player shows the cleaned render by default;
  // this flips it to the original for comparison.
  const [showOriginal, setShowOriginal] = useState(false);

  // Reset the compare-to-original view when switching to a different clip.
  useEffect(() => {
    setShowOriginal(false);
  }, [clip.id]);

  // Editable post caption (text accompanying the clip on social platforms).
  // Local mirror of clip.suggestedCaption — empty string means "user cleared
  // the per-clip caption" so the kit-level fallback (instagramCaption prop)
  // shows through at post-time. Persisted via debounced PATCH.
  const [postCaption, setPostCaption] = useState<string>(clip.suggestedCaption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);

  // Local mirror of a completed trim/reset job. The modal has no parent
  // refetch wired up for this first sliver (unlike caption edits, which
  // persist silently without needing one either), so we track the latest
  // applied bounds + media here and derive everything downstream from it
  // instead of `clip.startTime`/`clip.endTime` directly.
  const [trimOverride, setTrimOverride] = useState<{
    media: { url: string; thumbnailUrl: string | null };
    startTime: number;
    endTime: number;
  } | null>(null);
  useEffect(() => {
    setTrimOverride(null);
  }, [clip.id]);
  const effectiveStartTime = trimOverride?.startTime ?? clip.startTime;
  const effectiveEndTime = trimOverride?.endTime ?? clip.endTime;
  const effectiveDuration = clipPlayDuration(clip, trimOverride);
  const effectiveThumbnailUrl = trimOverride?.media.thumbnailUrl ?? clip.thumbnailUrl;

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
  const useCleanedCaptions = !!clip.autoCleanApplied && !!clip.cleanedUrl && !showOriginal && !trimOverride && !playingSplit;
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
  const trimCountRef = useRef(0);
  // A trim or reset job is running (from the start click until it lands or fails).
  // Held as the clip id so switching clips drops it without an effect.
  const [trimRunningClip, setTrimRunningClip] = useState<string | null>(null);
  const trimRunning = trimRunningClip === clip.id;
  // The trim count whose saved fixes were read back from the server.
  const [readBackCount, setReadBackCount] = useState(0);
  const [readBackFailed, setReadBackFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const capsFresh = capsFor?.clipId === clip.id && capsFor.trimCount === trimCount;
  const serverEdit = capsFresh ? capsFor.editSegments : null;
  // The typo list is the one saved fixes index into. No fix is saved from the
  // moment a trim starts until both the saved fixes were read back and the new
  // list arrived. A failure keeps it locked (never the stale or fallback list).
  const capsFailed = capsFresh && !!capsFor?.failed;
  const typoListStale =
    trimRunning || (trimCount > 0 && (!capsFresh || capsFailed || readBackCount !== trimCount));
  const typoReloadError = !trimRunning && trimCount > 0 && (capsFailed || readBackFailed);
  const baseSegments = useMemo(
    () =>
      serverEdit && serverEdit.length > 0
        ? segmentsFromEdit(serverEdit)
        : buildCaptionSegments(trimOverride ? { ...clip, duration: effectiveDuration } : clip, useCleanedCaptions),
    [clip, trimOverride, effectiveDuration, useCleanedCaptions, serverEdit],
  );
  const captionSegments = useMemo(() => {
    if (segmentEdits.size === 0) return baseSegments;
    return baseSegments.map((seg, i) => {
      const edit = segmentEdits.get(i);
      return edit !== undefined ? { ...seg, text: edit } : seg;
    });
  }, [baseSegments, segmentEdits]);

  // "Show original" plays the uncleaned video: the overlay and the line seeks
  // use the original timeline (GET `segments`). The typo list keeps baseSegments.
  const originalView = !!clip.autoCleanApplied && !!clip.cleanedUrl && showOriginal && !trimOverride && !playingSplit;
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
  /** Where a typo line seeks the player: its own start, or on the original timeline in that view. */
  const seekTimeFor = (i: number, fallback: number) => {
    const j = originalIdx?.[i];
    return originalSegments && j !== undefined && j >= 0 ? originalSegments[j].start : fallback;
  };
  // Determine video source: split view, then cleaned-vs-original (see selectClipVideoSrc),
  // then an applied trim (which replaces whichever of those was showing).
  const hasSplitScreen = !!(clip as unknown as Record<string, unknown>).splitScreenUrl;
  const cleanedAvailable = !!clip.autoCleanApplied && !!clip.cleanedUrl;
  const videoSrc = trimOverride?.media.url ?? selectClipVideoSrc(clip, viewMode, showOriginal);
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
    clip.captionConfig?.segmentOverrides ?? [],
  );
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
    (!clip.autoCleanApplied || useCleanedCaptions || !!trimOverride) &&
    pageSettingsMatch(capsFor?.pageSettings, {
      sizeScale: captionSizeScale,
      positionXY: captionPositionXY,
      captionPosition: clip.captionPosition,
    });
  const captionPages = pagesMatchPreview ? capsFor?.pages?.[captionStyle] : undefined;
  const canBurnCaptions = !clip.captionsBurnedIn && captionSegments.length > 0;
  const showCaptionOverlay = canBurnCaptions && addCaptions;

  // Debounced save for transcript edits, drag positions, and box resize.
  // Style change still saves immediately (it's a discrete pick). Edits to
  // text/position/size fire many state updates; debounce so we PATCH once
  // after the user pauses.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Fields waiting for the debounce. Edits made inside the window merge here
  // instead of replacing each other, so a reset is never dropped by the next
  // edit. A reset position is an explicit null.
  const pendingRef = useRef<{
    overrides?: Array<{ index: number; text: string }>;
    posXY?: { x: number; y: number } | null;
    scale?: number;
  }>({});
  // The save request that is on the wire right now. It never rejects and resolves
  // to true when that request saved. Export and close wait for it, because it
  // already took its edits out of pendingRef.
  const inflightRef = useRef<Promise<boolean> | null>(null);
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
    let waitedResult = true;
    while (inflightRef.current) {
      const running = inflightRef.current;
      waitedResult = await running;
      if (inflightRef.current === running) inflightRef.current = null;
    }
    const pending = pendingRef.current;
    if (pending.overrides === undefined && pending.posXY === undefined && pending.scale === undefined) return waitedResult;
    pendingRef.current = {};
    setSaving(true);
    const request = (async () => {
      try {
        const payload: Parameters<typeof api.clips.updateClip>[2] = {};
        if (pending.overrides !== undefined) payload.segmentOverrides = pending.overrides;
        if (pending.posXY !== undefined) payload.captionPositionXY = pending.posXY;
        if (pending.scale !== undefined) payload.captionSizeScale = pending.scale;
        await api.clips.updateClip(uploadId, clip.id, payload);
        if (pending.overrides !== undefined) setSavedOverrides(pending.overrides);
        setSaveCount((n) => n + 1);
        return true;
      } catch (err) {
        // Keep what failed to save, unless a newer edit already replaced it.
        pendingRef.current = { ...pending, ...pendingRef.current };
        console.error('Failed to save caption edits', err);
        return false;
      } finally {
        setSaving(false);
      }
    })();
    inflightRef.current = request;
    const saved = await request;
    if (inflightRef.current === request) inflightRef.current = null;
    return saved;
  }, [uploadId, clip.id]);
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
  const persistEdits = useCallback(
    (patch: {
      overrides?: Array<{ index: number; text: string }>;
      posXY?: { x: number; y: number } | null;
      scale?: number;
    }) => {
      pendingRef.current = { ...pendingRef.current, ...patch };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushPending();
      }, 600);
    },
    [flushPending],
  );

  // Debounced post-caption save — separate timer from segmentEdits so a fast
  // typist editing the post caption doesn't queue up segment-edit saves and
  // vice versa. Same 600ms cadence for consistency.
  const captionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Text waiting for the debounce. Taken out (set to null) the moment it is sent,
  // so the timer, close and unmount can never send the same text twice.
  const pendingCaptionRef = useRef<string | null>(null);
  // The caption request on the wire. Saves go one at a time, so the newest text
  // always lands last. It never rejects.
  const captionInflightRef = useRef<Promise<void> | null>(null);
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
    if (next === null) return;
    pendingCaptionRef.current = null;
    setSavingCaption(true);
    const request = (async () => {
      try {
        await api.clips.updateClip(uploadId, clip.id, { suggestedCaption: next });
      } catch (err) {
        console.error('Failed to save post caption', err);
      } finally {
        setSavingCaption(false);
      }
    })();
    captionInflightRef.current = request;
    await request;
    if (captionInflightRef.current === request) captionInflightRef.current = null;
  }, [uploadId, clip.id]);
  const handlePostCaptionChange = useCallback((next: string) => {
    setPostCaption(next);
    pendingCaptionRef.current = next;
    if (captionSaveTimerRef.current) clearTimeout(captionSaveTimerRef.current);
    captionSaveTimerRef.current = setTimeout(() => {
      void flushPostCaption();
    }, 600);
  }, [flushPostCaption]);

  const persistStyle = useCallback(async (style: CaptionStylePreset) => {
    setSaving(true);
    try {
      await api.clips.updateClip(uploadId, clip.id, { captionStyle: style });
      setSaveCount((n) => n + 1);
    } catch (err) {
      console.error('Failed to save caption style', err);
    } finally {
      setSaving(false);
    }
  }, [uploadId, clip.id]);

  const handleStyleChange = (style: CaptionStylePreset) => {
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
  // saved fixes, so take them back from it (an empty PATCH returns the clip) and
  // drop any fix still waiting to be saved against the old list. The captions
  // are fetched again through trimCount.
  const handleTrimStart = useCallback(() => {
    setTrimRunningClip(clip.id);
  }, [clip.id]);
  // The job did not start or failed: nothing changed, so the old list is still right.
  const handleTrimFailed = useCallback(() => {
    setTrimRunningClip(null);
  }, []);
  const readBackSavedFixes = useCallback(
    (count: number) => {
      setReadBackFailed(false);
      api.clips
        .updateClip(uploadId, clip.id, {})
        .then((r) => {
          if (count !== trimCountRef.current) return;
          const saved = r?.data?.clip?.captionConfig?.segmentOverrides ?? [];
          setSavedOverrides(saved);
          setSegmentEdits(new Map(saved.map((o) => [o.index, o.text])));
          setReadBackCount(count);
        })
        .catch(() => {
          if (count === trimCountRef.current) setReadBackFailed(true);
        });
    },
    [uploadId, clip.id],
  );
  const handleTrimApplied = useCallback(
    (media: { url: string; thumbnailUrl: string | null }, bounds: { startTime: number; endTime: number }) => {
      setTrimOverride({ media, startTime: bounds.startTime, endTime: bounds.endTime });
      pendingRef.current = { ...pendingRef.current, overrides: undefined };
      const count = trimCountRef.current + 1;
      trimCountRef.current = count;
      setTrimCount(count);
      setTrimRunningClip(null);
      readBackSavedFixes(count);
    },
    [readBackSavedFixes],
  );
  // Retry whichever half of the reload failed; the typo list stays locked until both land.
  const retryTrimReload = useCallback(() => {
    if (readBackFailed) readBackSavedFixes(trimCountRef.current);
    if (capsFailed) {
      setCapsFor(null);
      setReloadNonce((n) => n + 1);
    }
  }, [readBackFailed, capsFailed, readBackSavedFixes]);

  // Closing sends what is still waiting, so a quick close does not lose edits.
  const handleClose = useCallback(() => {
    void flushPending();
    void flushPostCaption();
    onClose();
  }, [flushPending, flushPostCaption, onClose]);

  // Unmounting without a close (parent drops the modal) flushes too; after a
  // close the pending set is already empty, so nothing is sent twice.
  const flushRef = useRef(flushPending);
  const flushCaptionRef = useRef(flushPostCaption);
  useEffect(() => {
    flushRef.current = flushPending;
    flushCaptionRef.current = flushPostCaption;
  }, [flushPending, flushPostCaption]);
  useEffect(() => {
    return () => {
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
              {!(clip.sourceRanges && clip.sourceRanges.length > 1) && (
              <ClipTrimControls
                uploadId={uploadId}
                clipId={clip.id}
                startTime={effectiveStartTime}
                endTime={effectiveEndTime}
                originalStartTime={clip.originalStartTime ?? clip.startTime}
                originalEndTime={clip.originalEndTime ?? clip.endTime}
                isTrimmed={trimOverride ? true : !!clip.isTrimmed}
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
                          onClick={() => playerRef.current?.seekTo(seekTimeFor(i, seg.start), { play: true })}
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
                            onFocus={() => playerRef.current?.seekTo(seekTimeFor(i, seg.start))}
                            onClick={() => playerRef.current?.seekTo(seekTimeFor(i, seg.start))}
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
                mediaUrls={videoSrc ? [videoSrc] : []}
                outputKind="clip"
                disabledReasons={youtubeDisabledReasons}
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
