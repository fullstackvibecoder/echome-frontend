'use client';

import { useCallback, useState } from 'react';
import { OutputCard } from '@/components/content-kit/OutputCard';
import ClipEditorModal from '@/components/content-kit/ClipEditorModal';
import { ExportProgressModal } from '@/components/ExportProgressModal';
import type { VideoClip } from '@/lib/api-client';
import type { CaptionStylePreset } from '@/lib/caption-parser';
import { ClipCaptionLayer } from '../thread/ClipCaptionLayer';
import { DEFAULT_CAPTIONS_ENABLED, downloadClip } from '@/lib/clips/download-clip';

/** The classic clip cards plus the classic clip editor, scoped to one upload. */
export function ClipList({
  clips,
  uploadId,
  kitId,
  instagramCaption,
  readOnly,
}: {
  clips: VideoClip[];
  uploadId?: string;
  kitId?: string;
  instagramCaption?: string;
  /** Clips that are still being made: cards show, but the editor stays closed. */
  readOnly?: boolean;
}) {
  const [active, setActive] = useState<VideoClip | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  // The editor's latest copy of a clip it changed. The `clips` prop is the parent's
  // pre-edit list, so cards and the next open read the newer of the two.
  const [updated, setUpdated] = useState<Record<string, VideoClip>>({});
  const onClipUpdated = useCallback((c: VideoClip) => setUpdated((prev) => ({ ...prev, [c.id]: c })), []);
  const newest = (c: VideoClip): VideoClip => {
    const u = updated[c.id];
    return u && (u.updatedAt ?? '') >= (c.updatedAt ?? '') ? u : c;
  };

  return (
    <>
      {/* Inert while the editor is open: no key or screen reader reaches a card behind it, so nothing here can
          change which clip it edits. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3" inert={!!active}>
        {clips.map(newest).map((clip, index) => (
          <OutputCard
            key={clip.id}
            title={clip.title || `Clip ${index + 1}`}
            subtitle={`${Math.floor(clip.duration / 60)}:${String(Math.floor(clip.duration % 60)).padStart(2, '0')}`}
            thumbnailUrl={clip.thumbnailUrl}
            aspectRatio="4/5"
            platform="clip"
            variant="visual"
            onClick={() => {
              if (!readOnly) setActive(newest(clip));
            }}
            overlay={
              <ClipCaptionLayer
                currentTime={null}
                clip={{
                  captionUrl: clip.captionUrl,
                  captionStyle: clip.captionStyle,
                  captionPosition: clip.captionPosition,
                  captionConfig: clip.captionConfig,
                  uploadId: clip.videoUploadId || uploadId,
                  clipId: clip.id,
                  captionRev: clip.captionRev,
                  updatedAt: clip.updatedAt,
                  captionsBurnedIn: clip.captionsBurnedIn,
                  hasCaptions: clip.hasCaptions,
                }}
              />
            }
          />
        ))}
      </div>
      {active && (
        <ClipEditorModal
          open
          onClose={() => setActive(null)}
          clip={newest(active)}
          onClipUpdated={onClipUpdated}
          uploadId={active.videoUploadId || uploadId || ''}
          onExport={(clipId, viewMode, style: CaptionStylePreset, skipCaptions) => {
            const clip = active.id === clipId ? active : null;
            setActive(null);
            if (clip) {
              void downloadClip({
                clip,
                fallbackUploadId: uploadId ?? '',
                viewMode,
                captionStyle: style,
                addCaptions: skipCaptions ? false : DEFAULT_CAPTIONS_ENABLED,
                onStart: setExportingId,
                onFinish: () => setTimeout(() => setExportingId(null), 1500),
              });
            }
          }}
          contentKitId={kitId}
          instagramCaption={instagramCaption}
        />
      )}
      <ExportProgressModal clipId={exportingId} onClose={() => setExportingId(null)} />
    </>
  );
}
