'use client';

import { useEffect, useRef } from 'react';
import { api } from '@/lib/api-client';
import { ClipList } from './ClipList';
import { PanelNote } from './PanelSection';
import { useVideoJob } from '../thread/useVideoJob';
import { VideoJobPanelView } from '../thread/VideoJobPanelView';

/** The panel id for clips is the upload id (from make_clips_from_video). */
export function ClipsPanel({ uploadId, refreshKey }: { uploadId: string; refreshKey: number }) {
  const job = useVideoJob(uploadId);
  const { restart } = job;

  // Echo finished a tool: look again.
  const firstKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey !== firstKey.current) restart();
  }, [refreshKey, restart]);

  const { upload, clips, kitId } = job;
  if (!upload) {
    return <PanelNote>{job.stalled ? 'Could not load these clips.' : 'Loading...'}</PanelNote>;
  }

  if (upload.status !== 'completed') {
    // Running or failed: the full progress view, with clips as they land.
    return (
      <VideoJobPanelView
        job={job}
        onRetry={async () => {
          await api.clips.process(uploadId, {});
        }}
        onRestarted={restart}
      />
    );
  }

  if (clips.length === 0) return <PanelNote>{upload.statusMessage || 'No clips yet.'}</PanelNote>;
  return <ClipList clips={clips} uploadId={uploadId} kitId={kitId ?? undefined} />;
}
