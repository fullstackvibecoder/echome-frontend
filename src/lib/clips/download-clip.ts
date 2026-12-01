import { api } from '@/lib/api-client';
import { showErrorToast } from '@/lib/toast';
import type { CaptionStylePreset } from '@/lib/caption-parser';

export interface DownloadableClip {
  id: string;
  videoUploadId?: string;
  captionsBurnedIn?: boolean;
  splitScreenUrl?: string;
  exports?: Array<{ url?: string }>;
}

/** The classic page's default for the captions toggle; panels without a toggle use it too. */
export const DEFAULT_CAPTIONS_ENABLED = true;

/**
 * Download a clip as a 1080p MP4 with captions burned in at export quality.
 * Legacy clips with captions already burned in are served from their existing URL.
 * `onStart` fires when an export begins (open the progress modal), `onFinish`
 * when it ends, success or not. Errors are toasted here.
 */
export async function downloadClip(opts: {
  clip: DownloadableClip;
  fallbackUploadId: string;
  viewMode: 'single' | 'split';
  captionStyle: CaptionStylePreset;
  addCaptions: boolean;
  onStart: (clipId: string) => void;
  onFinish: () => void;
}): Promise<void> {
  const { clip, fallbackUploadId, viewMode, captionStyle, addCaptions, onStart, onFinish } = opts;
  const uploadId = clip.videoUploadId || fallbackUploadId;

  // Legacy clips have captions already burned in — serve the existing URL directly
  if (clip.captionsBurnedIn !== false) {
    const legacyUrl = viewMode === 'split' ? clip.splitScreenUrl : clip.exports?.[0]?.url;
    if (legacyUrl) {
      window.open(legacyUrl, '_blank');
      return;
    }
  }

  onStart(clip.id);
  try {
    const r = await api.clips.exportClip(uploadId, clip.id, { captionStyle, viewMode, addCaptions });
    if (r.data?.export?.url) {
      window.open(r.data.export.url, '_blank');
    } else {
      showErrorToast('Export failed.');
    }
  } catch (err) {
    showErrorToast(err, 'exporting clip');
  } finally {
    onFinish();
  }
}
