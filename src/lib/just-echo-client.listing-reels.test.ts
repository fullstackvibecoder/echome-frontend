import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));

import {
  JustEchoHttpError,
  approveListingReel,
  createListingReelJob,
  getListingReel,
  getReelProfile,
  listListingReels,
  reviseListingReel,
  updateReelProfile,
  uploadListingPhotos,
} from './just-echo-client';

const wrap = (data: unknown) => ({ data: { data } });
const jpg = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

describe('listing reel client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.patch.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uploadListingPhotos presigns once, PUTs each file with its content type, returns keys in order', async () => {
    api.post.mockResolvedValue(wrap({ uploads: [{ r2Key: 'k1', url: 'https://r2/1' }, { r2Key: 'k2', url: 'https://r2/2' }] }));
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    const a = jpg('a.jpg');
    const b = new File(['y'], 'b.png', { type: 'image/png' });
    await expect(uploadListingPhotos([a, b])).resolves.toEqual(['k1', 'k2']);
    expect(api.post).toHaveBeenCalledWith('/listing-reels/photo-uploads', { count: 2, contentTypes: ['image/jpeg', 'image/png'] });
    expect(fetchMock).toHaveBeenCalledWith('https://r2/1', { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: a });
    expect(fetchMock).toHaveBeenCalledWith('https://r2/2', { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: b });
  });

  it('uploadListingPhotos throws when a PUT fails', async () => {
    api.post.mockResolvedValue(wrap({ uploads: [{ r2Key: 'k1', url: 'https://r2/1' }] }));
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await expect(uploadListingPhotos([jpg('a.jpg')])).rejects.toBeInstanceOf(JustEchoHttpError);
  });

  it('uploadListingPhotos throws when the presign returns the wrong number of urls', async () => {
    api.post.mockResolvedValue(wrap({ uploads: [] }));
    await expect(uploadListingPhotos([jpg('a.jpg')])).rejects.toBeInstanceOf(JustEchoHttpError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('createListingReelJob posts keys, note and voiceKey to the conversation', async () => {
    const event = { type: 'listing_reel_job', reelId: 'r1', createdAt: 't' };
    api.post.mockResolvedValue(wrap({ event }));
    await expect(createListingReelJob('c 1', { photoKeys: ['a', 'b', 'c'], note: 'n', voiceKey: 'v' })).resolves.toEqual({ event });
    expect(api.post).toHaveBeenCalledWith('/echo/conversations/c%201/listing-reels', { photoKeys: ['a', 'b', 'c'], note: 'n', voiceKey: 'v' });
  });

  it('createListingReelJob omits note and voiceKey when absent and surfaces NO_REELS_LEFT', async () => {
    api.post.mockResolvedValueOnce(wrap({ event: {} }));
    await createListingReelJob('c1', { photoKeys: ['a', 'b', 'c'] });
    expect(api.post).toHaveBeenCalledWith('/echo/conversations/c1/listing-reels', { photoKeys: ['a', 'b', 'c'] });

    api.post.mockRejectedValueOnce({ response: { status: 402, data: { error: { message: 'out', code: 'NO_REELS_LEFT' } } } });
    await expect(createListingReelJob('c1', { photoKeys: ['a', 'b', 'c'] })).rejects.toMatchObject({ status: 402, code: 'NO_REELS_LEFT' });
  });

  it('getListingReel gets the reel by id', async () => {
    api.get.mockResolvedValue(wrap({ id: 'r1', stage: 'draft' }));
    await expect(getListingReel('r1')).resolves.toEqual({ id: 'r1', stage: 'draft' });
    expect(api.get).toHaveBeenCalledWith('/listing-reels/r1');
  });

  it('reviseListingReel posts the change', async () => {
    api.post.mockResolvedValue(wrap({ id: 'r1' }));
    await reviseListingReel('r1', { kind: 'reshoot', shotIndex: 2 });
    expect(api.post).toHaveBeenCalledWith('/listing-reels/r1/revise', { kind: 'reshoot', shotIndex: 2 });
    await reviseListingReel('r1', { kind: 'acknowledge', flagKind: 'staging_unchecked' });
    expect(api.post).toHaveBeenLastCalledWith('/listing-reels/r1/revise', { kind: 'acknowledge', flagKind: 'staging_unchecked' });
  });

  it('approveListingReel posts and keeps the 409 fix-it fields on the error', async () => {
    api.post.mockResolvedValueOnce(wrap({ downloadUrl: 'u', caption: 'c', claimsSheetUrl: 's' }));
    await expect(approveListingReel('r1')).resolves.toEqual({ downloadUrl: 'u', caption: 'c', claimsSheetUrl: 's' });
    expect(api.post).toHaveBeenCalledWith('/listing-reels/r1/approve');

    const body = { error: 'Resolve the flagged items before you approve.', profileMissing: ['brokerage'], profileUnconfirmed: [], flags: [] };
    api.post.mockRejectedValueOnce({ response: { status: 409, data: body } });
    const err = await approveListingReel('r1').catch((e) => e);
    expect(err).toBeInstanceOf(JustEchoHttpError);
    expect(err.status).toBe(409);
    expect(err.message).toBe('Resolve the flagged items before you approve.');
    expect(err.body).toEqual(body);
  });

  it('getReelProfile and updateReelProfile hit /listing-reels/profile', async () => {
    api.get.mockResolvedValue(wrap({ agentNames: 'A' }));
    await expect(getReelProfile()).resolves.toEqual({ agentNames: 'A' });
    expect(api.get).toHaveBeenCalledWith('/listing-reels/profile');
    api.patch.mockResolvedValue(wrap({ agentNames: 'B' }));
    await expect(updateReelProfile({ agentNames: 'B' })).resolves.toEqual({ agentNames: 'B' });
    expect(api.patch).toHaveBeenCalledWith('/listing-reels/profile', { agentNames: 'B' });
  });

  it('listListingReels returns reels and balance', async () => {
    const payload = { reels: [{ id: 'r1', stage: 'draft', format: null, progressLabel: 'x', createdAt: 't' }], balance: 3 };
    api.get.mockResolvedValue(wrap(payload));
    await expect(listListingReels()).resolves.toEqual(payload);
    expect(api.get).toHaveBeenCalledWith('/listing-reels');
  });
});
