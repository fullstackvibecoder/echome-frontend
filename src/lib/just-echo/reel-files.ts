/**
 * Sorting what an agent drops into the Echo box: listing photos, a voice memo, or a video.
 * Photos are limited to what the backend presign signs (JPG, PNG, WebP), 3 to 12 per reel.
 */

export const MIN_REEL_PHOTOS = 3;
export const MAX_REEL_PHOTOS = 12;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const MIN_PHOTOS_LINE = 'Add at least 3 photos for a reel.';
export const MAX_PHOTOS_LINE = 'Up to 12 photos per reel.';
export const PHOTO_TYPE_LINE = 'Use JPG, PNG or WebP photos.';
export const MIXED_DROP_LINE = 'Send the video and the photos separately.';
export const UNSUPPORTED_DROP_LINE = 'Drop photos, a voice memo or a video.';
export const WAIT_FOR_UPLOAD_LINE = 'Wait for the photos to finish uploading.';
export const UPLOAD_FAILED_LINE = "Some photos didn't upload. Try again.";
export const REEL_FAILED_LINE = 'That did not go through. Try again.';

/** What the Echo box needs back after it hands photos over. */
export type PhotoSendResult =
  | { ok: true }
  | { ok: false; reason: 'upload' | 'no_reels' | 'failed'; /** Words for the user, for 'failed'. */ message?: string };

export type PhotosHandler = (files: File[], text: string, voice?: File) => Promise<PhotoSendResult>;

export type DropPlan =
  | { kind: 'error'; line: string }
  | { kind: 'video'; file: File }
  | { kind: 'media'; photos: File[]; voice: File | null; line: string | null };

/** Decide what a set of dropped or picked files means, given how many photos are already staged. */
export function planDrop(files: File[], stagedPhotos: number): DropPlan {
  const videos = files.filter((f) => f.type.startsWith('video/'));
  const images = files.filter((f) => f.type.startsWith('image/'));
  const audio = files.filter((f) => f.type.startsWith('audio/'));
  if (videos.length > 0 && (images.length > 0 || audio.length > 0)) return { kind: 'error', line: MIXED_DROP_LINE };
  if (videos.length > 0) return { kind: 'video', file: videos[0] };
  if (images.length === 0 && audio.length === 0) return { kind: 'error', line: UNSUPPORTED_DROP_LINE };

  const supported = images.filter((f) => PHOTO_TYPES.includes(f.type.toLowerCase()));
  const room = Math.max(0, MAX_REEL_PHOTOS - stagedPhotos);
  const added = supported.slice(0, room);
  const line =
    supported.length > room ? MAX_PHOTOS_LINE : supported.length < images.length ? PHOTO_TYPE_LINE : null;
  return { kind: 'media', photos: added, voice: audio[0] ?? null, line };
}
