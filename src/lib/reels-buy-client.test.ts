import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ReelCheckoutError, getReelPacks, startReelCheckout } from './reels-buy-client';

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('reels buy client', () => {
  it('loads packs without auth', async () => {
    fetchMock.mockResolvedValue(json(200, { success: true, data: [{ id: 'a', reels: 3, available: true }] }));
    expect(await getReelPacks()).toEqual([{ id: 'a', reels: 3, available: true }]);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/listing-reels\/packs$/);
  });

  it('signed in: bearer header and no email in the body', async () => {
    localStorage.setItem('authToken', 'tok123');
    fetchMock.mockResolvedValue(json(200, { data: { url: 'https://stripe.test/x' } }));
    expect(await startReelCheckout('reels_3')).toBe('https://stripe.test/x');
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Authorization).toBe('Bearer tok123');
    expect(JSON.parse(init.body)).toEqual({ packId: 'reels_3' });
  });

  it('signed out: email in the body, no bearer', async () => {
    localStorage.setItem('authToken', 'stale');
    fetchMock.mockResolvedValue(json(200, { data: { url: 'https://stripe.test/x' } }));
    await startReelCheckout('reels_3', 'a@b.co');
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ packId: 'reels_3', email: 'a@b.co' });
  });

  it('maps error body to status, message and code', async () => {
    fetchMock.mockResolvedValue(json(409, { error: { message: 'Sign in to buy reels.', code: 'SIGN_IN_TO_BUY' } }));
    const err = await startReelCheckout('p', 'a@b.co').catch((e) => e);
    expect(err).toBeInstanceOf(ReelCheckoutError);
    expect(err).toMatchObject({ status: 409, code: 'SIGN_IN_TO_BUY', message: 'Sign in to buy reels.' });
  });
});
