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
}): Promise<PhotoSendResult> {
  const { files, text, voice, getConversationId } = args;
  let photoKeys: string[];
  let voiceKey: string | undefined;
  try {
    const [photos, memo] = await Promise.all([
      uploadListingPhotos(files),
      voice ? uploadListingPhotos([voice]) : Promise.resolve([] as string[]),
    ]);
    photoKeys = photos;
    voiceKey = memo[0];
  } catch {
    return { ok: false, reason: 'upload' };
  }
  try {
    const conversationId = await getConversationId();
    await createListingReelJob(conversationId, {
      photoKeys,
      ...(text ? { note: text } : {}),
      ...(voiceKey ? { voiceKey } : {}),
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof JustEchoHttpError && err.status === 402 && err.code === 'NO_REELS_LEFT') {
      return { ok: false, reason: 'no_reels' };
    }
    return { ok: false, reason: 'failed', ...(err instanceof JustEchoHttpError && err.message ? { message: err.message } : {}) };
  }
}
