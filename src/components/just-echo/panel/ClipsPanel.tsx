'use client';

import { api } from '@/lib/api-client';
import { ClipList } from './ClipList';
import { PanelNote } from './PanelSection';
import { usePanelData } from './usePanelData';

type UploadData = Awaited<ReturnType<typeof api.clips.get>>['data'];

/** The panel id for clips is the upload id (from make_clips_from_video). */
export function ClipsPanel({ uploadId, refreshKey }: { uploadId: string; refreshKey: number }) {
  const { data, loading, error } = usePanelData<UploadData>(
    async () => {
      const r = await api.clips.get(uploadId);
      if (!r.success) throw new Error('clips');
      return r.data;
    },
    uploadId,
    refreshKey,
    (d) => !!d.upload && d.upload.status !== 'completed' && d.upload.status !== 'failed',
  );

  if (loading && !data) return <PanelNote>Loading...</PanelNote>;
  if (error && !data) return <PanelNote>Could not load these clips.</PanelNote>;
  if (!data) return null;

  const { upload, clips, contentKit } = data;
  if (clips.length === 0) {
    const working = upload && upload.status !== 'completed' && upload.status !== 'failed';
    return (
      <PanelNote>
        {working
          ? upload.statusMessage || 'Echo is finding your clips. They show up here when they are ready.'
          : upload?.statusMessage || 'No clips yet.'}
      </PanelNote>
    );
  }
  return <ClipList clips={clips} uploadId={uploadId} kitId={contentKit?.id} />;
}
