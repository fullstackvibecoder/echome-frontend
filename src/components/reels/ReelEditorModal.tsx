'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { X, Loader2, Download, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api-client';
import { BRollStrip } from './BRollStrip';
import SegmentPreview from './SegmentPreview';
import SegmentEditor from './SegmentEditor';
import { PostCaptionBlock } from '@/components/content-kit/PostCaptionBlock';
import { VisualPostActions } from '@/components/content-kit/VisualPostActions';
import { youtubeShortBlockReason } from '@/components/scheduling/youtube-short-eligibility';
import type { TextOverlayStyleId } from '@/types';
import { buildBRollComposeInput, clampSegmentDuration, defaultSingleBlockText, exceedsMaxTotal, textTooLong } from './broll-style-table';
import { notifyOutputEdited } from '@/components/scheduling/scheduled-sync-events';
import { ScheduledSyncNote } from '@/components/scheduling/ScheduledSyncNote';

interface BRollClip {
  id: string;
  url: string;
  thumbnailUrl: string;
  category: string;
  label?: string;
}

interface ReelEditorModalProps {
  open: boolean;
  onClose: () => void;
  contentKitId: string;
  reelProjectId?: string;
  /** Kit-level IG caption — also used as the default text overlay body */
  instagramCaption?: string;
  /** Per-reel post caption (preferred for the post-caption display) */
  postCaption?: string | null;
}

const STYLE_OPTIONS: Array<{
  id: TextOverlayStyleId;
  label: string;
}> = [
  { id: 'bold_impact', label: 'Bold Impact' },
  { id: 'minimal_clean', label: 'Minimal Clean' },
  { id: 'brand_gradient', label: 'Brand Gradient' },
  { id: 'story_cards', label: 'Story Cards' },
  { id: 'outlined_stroke', label: 'Outlined' },
  { id: 'subtitle_bar', label: 'Auto-Caption' },
  { id: 'neon_glow', label: 'Neon' },
];

export default function ReelEditorModal({
  open,
  onClose,
  contentKitId,
  reelProjectId,
  instagramCaption,
  postCaption,
}: ReelEditorModalProps) {
  // ---- State ----
  const [clips, setClips] = useState<BRollClip[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [segments, setSegments] = useState<Array<{ text: string; duration: number }>>([
    { text: '', duration: 3 },
    { text: '', duration: 3 },
    { text: '', duration: 3 },
  ]);
  const [singleBlockText, setSingleBlockText] = useState(() => defaultSingleBlockText(instagramCaption));
  const [mode, setMode] = useState<'segments' | 'single'>('segments');
  const [selectedStyle, setSelectedStyle] = useState<TextOverlayStyleId>('bold_impact');
  const [textScale, setTextScale] = useState(0.5);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | undefined>(reelProjectId);
  // Sourced from the reelProject fetch (see fetchData). The YouTube Short
  // title override and the >180s eligibility gate read from these — they
  // were previously dead props threaded from an unpopulated detail.reel.
  const [reelTitle, setReelTitle] = useState<string | null>(null);
  const [reelDurationMs, setReelDurationMs] = useState<number | null>(null);
  // Editable per-reel post caption. Mirrors the carousel editor pattern:
  // local mirror feeds the textarea instantly, debounced PATCH persists to
  // content_kits.content_reels.post_caption (JSONB nested).
  const [postCaptionDraft, setPostCaptionDraft] = useState<string>(postCaption ?? '');
  const [savingCaption, setSavingCaption] = useState(false);

  // Hash of the settings used in the most recent successful render. The
  // Download button is only safe to expose when the current state matches
  // this — otherwise it serves an mp4 that doesn't reflect the user's
  // pending edits. Reported by Giovanna 2026-05-28: "When I download the
  // changes aren't there." Only the post-caption field auto-saves; clip,
  // segments, style, and size all require Render to take effect.
  const [renderedSettingsKey, setRenderedSettingsKey] = useState<string | null>(null);

  const backdropRef = useRef<HTMLDivElement>(null);
  // The project whose saved size and style the editor has already started from.
  const appliedSavedRef = useRef<string | null>(null);
  const captionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handlePostCaptionChange = useCallback(
    (next: string) => {
      setPostCaptionDraft(next);
      if (captionSaveTimerRef.current) clearTimeout(captionSaveTimerRef.current);
      captionSaveTimerRef.current = setTimeout(async () => {
        setSavingCaption(true);
        try {
          await api.contentKits.update(contentKitId, { reelPostCaption: next });
          notifyOutputEdited({ sourceOutputId: `reel:${contentKitId}`, kitId: contentKitId });
        } catch (err) {
          console.error('Failed to save reel caption', err);
        } finally {
          setSavingCaption(false);
        }
      }, 600);
    },
    [contentKitId],
  );

  // ---- Data fetching ----
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [libraryRes, reelProject, userClipsRes] = await Promise.all([
        api.brollReels.getBRollLibrary(),
        projectId
          ? api.reels.getProject(projectId).then((r) => r.data?.project ?? null)
          : api.brollReels.getByKitId(contentKitId),
        api.brollReels.getUserClips().catch(() => ({ clips: [] })),
      ]);

      // Merge user clips with library clips
      const userClips = userClipsRes?.clips || [];
      const allClips = [...userClips, ...(libraryRes?.clips || [])];
      const allCategories = [
        ...(userClips.length > 0 ? ['My Clips'] : []),
        ...(libraryRes?.categories || []),
      ];

      setClips(allClips);
      setCategories(allCategories);

      // Resolve the clip we'll show on first paint. Computed before the
      // project block so we can both setSelectedClipId AND snapshot the
      // rendered-settings baseline below with the same value.
      // A saved reel reopens on the clip it was made with; an id that is no
      // longer in the library falls through to the default.
      const savedClipId = reelProject?.generatedContent?.brollClipIds?.find(
        (id: string) => allClips.some((c: BRollClip) => c.id === id),
      );
      const initialClipId = selectedClipId
        ?? savedClipId
        ?? allClips.find((c: BRollClip) => c.category === 'realestate')?.id
        ?? allClips[0]?.id
        ?? null;

      // Project defaults
      let loadedMode: 'segments' | 'single' = 'segments';
      let loadedSegmentTexts: string[] = ['', '', ''];
      let loadedSegmentDurations: number[] = [3, 3, 3];
      let loadedHookText = '';
      // What the saved project was rendered with. Text size and style come
      // back with the project so the editor starts from the real values.
      let loadedTextScale = 0.5;
      let loadedStyle: TextOverlayStyleId = 'bold_impact';
      if (reelProject) {
        setProjectId(reelProject.id);
        setReelTitle(reelProject.title ?? null);
        setReelDurationMs(reelProject.outputDurationMs ?? null);
        // Apply them once per project: a refetch (picking another clip) must
        // not undo a size or style the user has just changed.
        const firstLoadOfProject = appliedSavedRef.current !== reelProject.id;
        appliedSavedRef.current = reelProject.id;
        const savedScale = reelProject.generatedContent?.textScale;
        if (typeof savedScale === 'number' && savedScale >= 0.25 && savedScale <= 0.75) {
          loadedTextScale = savedScale;
          if (firstLoadOfProject) setTextScale(savedScale);
        }
        const savedStyle = String(reelProject.templateId ?? '').replace(/^broll-compose-/, '');
        if (STYLE_OPTIONS.some((o) => o.id === savedStyle)) {
          loadedStyle = savedStyle as TextOverlayStyleId;
          if (firstLoadOfProject) setSelectedStyle(loadedStyle);
        }
        const overlays = reelProject.generatedContent?.segmentOverlays;
        if (overlays && overlays.length >= 2) {
          loadedMode = 'segments';
          // No per-segment length saved (older project): the export split the total equally.
          // Projects saved before durationS existed only have the rendered length.
          const savedDuration = reelProject.generatedContent?.durationS;
          const savedTotal = typeof savedDuration === 'number' && savedDuration > 0
            ? savedDuration
            : typeof reelProject.outputDurationMs === 'number' ? reelProject.outputDurationMs / 1000 : undefined;
          const equalShare = clampSegmentDuration(
            typeof savedTotal === 'number' && savedTotal > 0 ? savedTotal / overlays.length : 3,
          );
          const next = overlays.map((o: any) => ({
            text: o.text || '',
            duration: clampSegmentDuration(typeof o.duration === 'number' ? o.duration : equalShare),
          }));
          setMode('segments');
          setSegments(next);
          loadedSegmentTexts = next.map(s => s.text);
          loadedSegmentDurations = next.map(s => s.duration);
        } else if (reelProject.generatedContent?.hookText) {
          loadedMode = 'single';
          loadedHookText = reelProject.generatedContent.hookText;
          setMode('single');
          setSingleBlockText(loadedHookText);
        }
        if (reelProject.outputUrl) {
          setOutputUrl(reelProject.outputUrl);
          // Capture the loaded state as the baseline so the Download button
          // is only safe to show until the user changes any tracked field.
          // Any user change from the saved values diverges from this key
          // and triggers the staleness guard.
          setRenderedSettingsKey(JSON.stringify({
            selectedClipId: initialClipId,
            segments: loadedMode === 'segments' ? loadedSegmentTexts : null,
            durations: loadedMode === 'segments' ? loadedSegmentDurations : null,
            singleBlockText: loadedMode === 'single' ? loadedHookText : null,
            mode: loadedMode,
            selectedStyle: loadedStyle,
            textScale: loadedTextScale,
          }));
        }
      }

      // Select first realestate clip if nothing selected, else first clip
      if (!selectedClipId && allClips.length > 0) {
        setSelectedClipId(initialClipId);
      }

      // Restore localStorage draft for this kit's current project, if any.
      // Drafts represent unsaved edits from a previous modal session — when
      // present, they overwrite the project defaults set above so the user's
      // work survives modal close + reopen. The render-staleness guard then
      // shows the "render new version" notice because drafts diverge from
      // the rendered baseline (captured in renderedSettingsKey above).
      // Reported by Giovanna 2026-05-28: "If I change the words. It's
      // supposed to auto save?"
      if (reelProject) {
        const draftKey = `reel-editor-draft:${contentKitId}`;
        try {
          const raw = localStorage.getItem(draftKey);
          if (raw) {
            const draft = JSON.parse(raw);
            if (draft.projectId === reelProject.id) {
              if (typeof draft.selectedClipId === 'string') setSelectedClipId(draft.selectedClipId);
              if (Array.isArray(draft.segments) && draft.segments.length >= 2) {
                setSegments(draft.segments.map((s: { text?: string; duration?: number }) => ({
                  text: s.text ?? '',
                  duration: clampSegmentDuration(Number(s.duration ?? 3)),
                })));
              }
              if (typeof draft.singleBlockText === 'string') setSingleBlockText(draft.singleBlockText);
              if (draft.mode === 'segments' || draft.mode === 'single') setMode(draft.mode);
              if (typeof draft.selectedStyle === 'string') setSelectedStyle(draft.selectedStyle as TextOverlayStyleId);
              if (typeof draft.textScale === 'number') setTextScale(draft.textScale);
            } else {
              // Project changed since draft was saved (e.g., a render created a
              // new project). Clear the stale draft.
              localStorage.removeItem(draftKey);
            }
          }
        } catch {
          // Corrupt JSON or storage unavailable — clear and move on.
          try { localStorage.removeItem(draftKey); } catch { /* noop */ }
        }
      }
    } catch (err) {
      console.error('Failed to load reel editor data', err);
      setError('Failed to load data. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [projectId, contentKitId, selectedClipId]);

  const handleBrollUpload = async (file: File) => {
    setUploading(true);
    try {
      const result = await api.brollReels.uploadClip(file);
      if (result.success && result.data?.clip) {
        const newClip = result.data.clip;
        setClips((prev) => [newClip, ...prev]);
        setCategories((prev) =>
          prev.includes('My Clips') ? prev : ['My Clips', ...prev]
        );
        setSelectedClipId(newClip.id);
      }
    } catch (err) {
      console.error('B-Roll upload failed', err);
      setError('Upload failed. Check file size (max 50MB) and format (MP4/MOV/WebM).');
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (open) {
      fetchData();
    }
  }, [open, fetchData]);

  // ---- Escape key ----
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  // ---- Backdrop click ----
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === backdropRef.current) onClose();
  };

  // ---- Generate / render ----
  const textOverCap = mode === 'segments'
    ? segments.some((s) => textTooLong(s.text))
    : textTooLong(singleBlockText);
  const tooLong = (mode === 'segments' && exceedsMaxTotal(segments)) || textOverCap;

  const handleGenerate = async () => {
    if (!selectedClipId || tooLong) return;
    setRendering(true);
    setError(null);
    setOutputUrl(null);

    try {
      // Compose a B-roll reel
      const composeRes = await api.brollReels.compose(buildBRollComposeInput({
        clipId: selectedClipId,
        style: selectedStyle,
        contentKitId,
        mode,
        segments,
        singleBlockText,
        textScale,
      }));

      const newProjectId = composeRes.data?.projectId;
      if (!newProjectId) throw new Error('No project ID returned');

      setProjectId(newProjectId);

      // Poll for render status
      const maxPolls = 60;
      let polls = 0;
      const pollInterval = 3000;

      const poll = async (): Promise<string> => {
        const statusRes = await api.reels.getRenderStatus(newProjectId);
        const status = statusRes.data;

        if (status?.status === 'completed' && status?.outputUrl) {
          return status.outputUrl;
        }
        if (status?.status === 'failed') {
          throw new Error(status?.errorMessage ?? 'Rendering failed');
        }

        polls++;
        if (polls >= maxPolls) throw new Error('Rendering timed out');

        return new Promise((resolve, reject) => {
          setTimeout(() => poll().then(resolve).catch(reject), pollInterval);
        });
      };

      const url = await poll();
      setOutputUrl(url);
      // The render finished: a scheduled reel follows the latest completed render, so tell the note.
      notifyOutputEdited({ sourceOutputId: `reel:${contentKitId}`, kitId: contentKitId });
      // Mark this exact configuration as "what the download represents."
      // Any subsequent edit diverges from this key and hides the Download
      // button, forcing a re-render before stale content can ship.
      setRenderedSettingsKey(JSON.stringify({
        selectedClipId,
        segments: mode === 'segments' ? segments.map(s => s.text) : null,
        durations: mode === 'segments' ? segments.map(s => s.duration) : null,
        singleBlockText: mode === 'single' ? singleBlockText : null,
        mode,
        selectedStyle,
        textScale,
      }));
    } catch (err: any) {
      console.error('Render failed', err);
      setError(err?.message ?? 'Render failed. Please try again.');
    } finally {
      setRendering(false);
    }
  };

  // ---- Derived ----
  const selectedClip = clips.find((c) => c.id === selectedClipId);

  // Has the user changed any tracked setting since the last successful
  // render? If yes, the Download button would serve an mp4 missing those
  // edits — hide it and force a re-render. The post caption auto-saves
  // independently and is excluded from this check.
  const currentSettingsKey = JSON.stringify({
    selectedClipId,
    segments: mode === 'segments' ? segments.map(s => s.text) : null,
    durations: mode === 'segments' ? segments.map(s => s.duration) : null,
    singleBlockText: mode === 'single' ? singleBlockText : null,
    mode,
    selectedStyle,
    textScale,
  });
  const renderIsStale =
    !!outputUrl &&
    renderedSettingsKey !== null &&
    renderedSettingsKey !== currentSettingsKey;

  // Persist current draft state to localStorage on every tracked change
  // so unsaved edits survive a modal close. Writes only when current
  // settings differ from the last rendered baseline; clears when they
  // match (clean state). Guarded against pre-loaded state to avoid
  // saving transient bogus drafts before fetchData stabilizes.
  // Closes the second half of Giovanna's 2026-05-28 complaint: "If I
  // change the words. It's supposed to auto save?"
  useEffect(() => {
    if (loading || !open || !projectId) return;
    const draftKey = `reel-editor-draft:${contentKitId}`;
    if (renderedSettingsKey === null || renderedSettingsKey === currentSettingsKey) {
      try { localStorage.removeItem(draftKey); } catch { /* noop */ }
      return;
    }
    try {
      localStorage.setItem(draftKey, JSON.stringify({
        projectId,
        selectedClipId,
        segments,
        singleBlockText,
        mode,
        selectedStyle,
        textScale,
        savedAt: Date.now(),
      }));
    } catch {
      // Quota exceeded / private browsing — fail silently. Worst case
      // matches pre-fix behavior (drafts don't survive close).
    }
  }, [
    loading, open, projectId, contentKitId,
    renderedSettingsKey, currentSettingsKey,
    selectedClipId, segments, singleBlockText, mode, selectedStyle, textScale,
  ]);

  if (!open) return null;

  const reelIsReady = !!outputUrl && !renderIsStale;
  const reelDurationSeconds = reelDurationMs ? reelDurationMs / 1000 : undefined;
  const youtubeBlockReason = youtubeShortBlockReason(reelDurationSeconds ?? 0, '9:16');
  const reelDisabledReasons = youtubeBlockReason ? { youtube: youtubeBlockReason } : undefined;

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onClick={handleBackdropClick}
    >
      <div className="relative flex w-full max-w-[800px] max-h-[90vh] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in slide-in-from-bottom-4 duration-300">
        {/* Mobile: vertical, Desktop: side-by-side */}
        <div className="flex flex-col lg:flex-row w-full overflow-y-auto">
          {/* Left: Phone Preview */}
          <div className="flex items-center justify-center p-6 lg:w-[40%] shrink-0 bg-background/50">
            <div className="w-full max-w-[200px]">
              <SegmentPreview
                thumbnailUrl={selectedClip?.thumbnailUrl}
                videoUrl={selectedClip?.url}
                segments={mode === 'segments' ? segments.filter(s => s.text.trim()) : []}
                style={selectedStyle}
                textScale={textScale}
                singleBlockText={mode === 'single' ? singleBlockText : undefined}
              />
            </div>
          </div>

          {/* Right: Controls */}
          <div className="flex flex-col gap-5 p-6 lg:w-[60%] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">Edit B-Roll Reel</h2>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground transition-colors"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loading ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" />
                <p className="text-sm">Loading editor...</p>
              </div>
            ) : (
              <>
                {/* B-Roll picker */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">B-Roll Clip</label>
                  <BRollStrip
                    clips={clips}
                    categories={categories}
                    selectedClipId={selectedClipId}
                    onSelect={setSelectedClipId}
                    onUpload={handleBrollUpload}
                    uploading={uploading}
                  />
                </div>

                {/* Segment / Single-block text editor */}
                <SegmentEditor
                  segments={segments}
                  onSegmentsChange={setSegments}
                  singleBlockText={singleBlockText}
                  onSingleBlockTextChange={setSingleBlockText}
                  mode={mode}
                  onModeChange={setMode}
                />

                {/* Style selector */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Text Style</label>
                  <div className="flex flex-wrap gap-2">
                    {STYLE_OPTIONS.map((style) => (
                      <button
                        key={style.id}
                        type="button"
                        onClick={() => {
                          setSelectedStyle(style.id);
                        }}
                        className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
                          selectedStyle === style.id
                            ? 'bg-primary-interactive text-white'
                            : 'border border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {style.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Text size slider */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-foreground">Text Size</label>
                    <span className="text-[11px] text-muted-foreground/50">{Math.round(textScale * 100)}%</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] text-muted-foreground">A</span>
                    <input
                      type="range"
                      min="0.25"
                      max="0.75"
                      step="0.025"
                      value={textScale}
                      onChange={(e) => setTextScale(parseFloat(e.target.value))}
                      className="flex-1 h-1.5 accent-primary-interactive cursor-pointer"
                    />
                    <span className="text-sm font-bold text-muted-foreground">A</span>
                  </div>
                </div>

                {/* Error */}
                {error && (
                  <p className="text-sm text-red-400 bg-red-400/10 rounded-lg px-3 py-2">
                    {error}
                  </p>
                )}

                {/* Post caption — the text to paste into Instagram when uploading.
                    Falls back to the kit-level IG caption if a per-reel caption
                    hasn't been generated yet. */}
                <PostCaptionBlock
                  caption={postCaptionDraft}
                  fallback={instagramCaption}
                  onChange={handlePostCaptionChange}
                  saving={savingCaption}
                />

                {/* Action button */}
                <div className="pt-2 space-y-2">
                  {outputUrl && renderIsStale && (
                    <p className="text-[12px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                      Your changes haven't been rendered yet — click <strong>Render new version</strong> below to update your download.
                    </p>
                  )}
                  {reelIsReady ? (
                    <div className="flex gap-3">
                      <a
                        href={outputUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-primary-interactive px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity"
                      >
                        <Download className="h-4 w-4" />
                        Download Reel
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setOutputUrl(null);
                          handleGenerate();
                        }}
                        disabled={tooLong}
                        className="flex items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground hover:bg-card transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RefreshCw className="h-4 w-4" />
                        Re-generate
                      </button>
                    </div>
                  ) : null}
                  {reelIsReady && (
                    <VisualPostActions
                      contentKitId={contentKitId}
                      sourceOutputId={`reel:${contentKitId}`}
                      caption={postCaptionDraft}
                      mediaUrls={outputUrl ? [outputUrl] : []}
                      outputKind="reel"
                      youtubeTitle={reelTitle ?? undefined}
                      youtubeDurationSeconds={reelDurationSeconds}
                      disabledReasons={reelDisabledReasons}
                      showSyncNote={false}
                    />
                  )}
                  {/* One note for the whole editor. It sits outside the ready gate so it stays mounted
                      while a re-compose renders, and hears the edit event that follows. */}
                  <ScheduledSyncNote sourceOutputId={`reel:${contentKitId}`} kitId={contentKitId} />
                  {!reelIsReady && (
                    <button
                      type="button"
                      onClick={() => {
                        setOutputUrl(null);
                        handleGenerate();
                      }}
                      disabled={rendering || !selectedClipId || tooLong}
                      className="w-full flex items-center justify-center gap-2 rounded-lg bg-primary-interactive px-4 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {rendering ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Rendering...
                        </>
                      ) : outputUrl && renderIsStale ? (
                        'Render new version'
                      ) : (
                        'Generate Reel'
                      )}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
