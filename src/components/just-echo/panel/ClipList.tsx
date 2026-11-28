'use client';

import { useState } from 'react';
import { OutputCard } from '@/components/content-kit/OutputCard';
import ClipEditorModal from '@/components/content-kit/ClipEditorModal';
import { ExportProgressModal } from '@/components/ExportProgressModal';
import { api, type VideoClip } from '@/lib/api-client';
import { showErrorToast } from '@/lib/toast';

/** The classic clip cards plus the classic clip editor, scoped to one upload. */
export function ClipList({
  clips,
  uploadId,
  kitId,
  instagramCaption,
}: {
  clips: VideoClip[];
  uploadId: string;
  kitId?: string;
  instagramCaption?: string;
}) {
  const [active, setActive] = useState<VideoClip | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  async function download(
    clip: VideoClip,
    viewMode: 'single' | 'split',
    captionStyle: import('@/lib/caption-parser').CaptionStylePreset,
    skipCaptions?: boolean,
  ) {
    // Legacy clips already have captions burned in: serve the existing file.
    const legacy = clip as VideoClip & { captionsBurnedIn?: boolean; splitScreenUrl?: string; exports?: Array<{ url?: string }> };
    if (legacy.captionsBurnedIn !== false) {
      const url = viewMode === 'split' ? legacy.splitScreenUrl : legacy.exports?.[0]?.url;
      if (url) {
        window.open(url, '_blank');
        return;
      }
    }
    setExportingId(clip.id);
    try {
      const r = await api.clips.exportClip(clip.videoUploadId || uploadId, clip.id, {
        captionStyle,
        viewMode,
        addCaptions: !skipCaptions,
      });
      if (r.data?.export?.url) window.open(r.data.export.url, '_blank');
      else showErrorToast('Export failed.');
    } catch (err) {
      showErrorToast(err, 'exporting clip');
    } finally {
      setTimeout(() => setExportingId(null), 1500);
    }
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {clips.map((clip, index) => (
          <OutputCard
            key={clip.id}
            title={clip.title || `Clip ${index + 1}`}
            subtitle={`${Math.floor(clip.duration / 60)}:${String(Math.floor(clip.duration % 60)).padStart(2, '0')}`}
            thumbnailUrl={clip.thumbnailUrl}
            aspectRatio="4/5"
            platform="clip"
            variant="visual"
            onClick={() => setActive(clip)}
          />
        ))}
      </div>
      {active && (
        <ClipEditorModal
          open
          onClose={() => setActive(null)}
          clip={active}
          uploadId={active.videoUploadId || uploadId}
          onExport={(clipId, viewMode, style, skipCaptions) => {
            const clip = active.id === clipId ? active : null;
            setActive(null);
            if (clip) void download(clip, viewMode, style, skipCaptions);
          }}
          contentKitId={kitId}
          instagramCaption={instagramCaption}
        />
      )}
      <ExportProgressModal clipId={exportingId} onClose={() => setExportingId(null)} />
    </>
  );
}
