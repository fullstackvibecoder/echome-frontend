import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ upload: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/just-echo-client', async (orig) => ({
  ...(await orig<typeof import('@/lib/just-echo-client')>()),
  uploadListingPhotos: client.upload,
  createListingReelJob: client.create,
}));
vi.mock('@/lib/api-client', () => ({ apiClient: {} }));

import { JustEchoHttpError } from '@/lib/just-echo-client';
import { sendListingReel } from './listing-reel-send';

const photos = ['a', 'b', 'c'].map((n) => new File(['x'], `${n}.jpg`, { type: 'image/jpeg' }));
const getConversationId = vi.fn();

describe('sendListingReel', () => {
  beforeEach(() => {
    client.upload.mockReset();
    client.create.mockReset();
    getConversationId.mockReset().mockResolvedValue('c1');
  });

  it('uploads photos and the voice memo, then creates the job with the note', async () => {
    client.upload.mockImplementation(async (files: File[]) => files.map((f) => `key-${f.name}`));
    client.create.mockResolvedValue({ event: {} });
    const voice = new File(['v'], 'memo.m4a', { type: 'audio/mp4' });
    await expect(sendListingReel({ files: photos, text: 'note', voice, getConversationId })).resolves.toEqual({ ok: true });
    expect(client.create).toHaveBeenCalledWith('c1', { photoKeys: ['key-a.jpg', 'key-b.jpg', 'key-c.jpg'], note: 'note', voiceKey: 'key-memo.m4a' });
  });

  it('does not create a conversation or a job when an upload fails', async () => {
    client.upload.mockRejectedValue(new Error('boom'));
    await expect(sendListingReel({ files: photos, text: '', getConversationId })).resolves.toEqual({ ok: false, reason: 'upload' });
    expect(getConversationId).not.toHaveBeenCalled();
    expect(client.create).not.toHaveBeenCalled();
  });

  it('maps a 402 NO_REELS_LEFT to no_reels and other errors to failed with the server message', async () => {
    client.upload.mockResolvedValue(['a', 'b', 'c']);
    client.create.mockRejectedValueOnce(new JustEchoHttpError('out', 402, 'NO_REELS_LEFT'));
    await expect(sendListingReel({ files: photos, text: '', getConversationId })).resolves.toEqual({ ok: false, reason: 'no_reels' });
    client.create.mockRejectedValueOnce(new JustEchoHttpError('Reels are paused.', 503, 'LISTING_REELS_PAUSED'));
    await expect(sendListingReel({ files: photos, text: '', getConversationId })).resolves.toEqual({ ok: false, reason: 'failed', message: 'Reels are paused.' });
  });
});
