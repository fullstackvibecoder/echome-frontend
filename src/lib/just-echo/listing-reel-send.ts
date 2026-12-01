import {
  JustEchoHttpError,
  createListingReelJob,
  uploadListingPhotos,
} from '@/lib/just-echo-client';
import type { PhotoSendResult } from './reel-files';

/**
 * Upload the photos (and voice memo), then start the reel in the conversation.
 * The conversation is only created once the files are safely uploaded.
 */
export async function sendListingReel(args: {
  files: File[];
  text: string;
  voice?: File;
  getConversationId: () => Promise<string>;
  /**
   * Keys of files already uploaded, so a retry after a later failure does not upload again.
   * Pruned to the files being sent, and emptied once the reel starts.
   */
  uploaded?: Map<File, string>;
}): Promise<PhotoSendResult> {
  const { files, text, voice, getConversationId } = args;
  const uploaded = args.uploaded ?? new Map<File, string>();
  const sending = new Set<File>(voice ? [...files, voice] : files);
  for (const f of [...uploaded.keys()]) if (!sending.has(f)) uploaded.delete(f);
  const missing = (list: File[]) => list.filter((f) => !uploaded.has(f));
  try {
    const [photoMissing, voiceMissing] = [missing(files), voice ? missing([voice]) : []];
    const [photoKeysNew, voiceKeysNew] = await Promise.all([
      photoMissing.length ? uploadListingPhotos(photoMissing) : Promise.resolve([] as string[]),
      voiceMissing.length ? uploadListingPhotos(voiceMissing) : Promise.resolve([] as string[]),
    ]);
    photoMissing.forEach((f, i) => uploaded.set(f, photoKeysNew[i]));
    voiceMissing.forEach((f, i) => uploaded.set(f, voiceKeysNew[i]));
  } catch {
    return { ok: false, reason: 'upload' };
  }
  const photoKeys = files.map((f) => uploaded.get(f) as string);
  const voiceKey = voice ? uploaded.get(voice) : undefined;
  try {
    const conversationId = await getConversationId();
    await createListingReelJob(conversationId, {
      photoKeys,
      ...(text ? { note: text } : {}),
      ...(voiceKey ? { voiceKey } : {}),
    });
    uploaded.clear();
    return { ok: true };
  } catch (err) {
    if (err instanceof JustEchoHttpError && err.status === 402 && err.code === 'NO_REELS_LEFT') {
      return { ok: false, reason: 'no_reels' };
    }
    return { ok: false, reason: 'failed', ...(err instanceof JustEchoHttpError && err.message ? { message: err.message } : {}) };
  }
}
