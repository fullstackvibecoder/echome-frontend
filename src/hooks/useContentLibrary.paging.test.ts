import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const kitsList = vi.fn();
const clipsList = vi.fn();
vi.mock('@/lib/api-client', () => {
  const api = {
    contentKits: { list: (...a: unknown[]) => kitsList(...a) },
    clips: { list: (...a: unknown[]) => clipsList(...a) },
  };
  return { api, default: api };
});

import { useContentLibrary } from './useContentLibrary';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-12-17T00:00:00Z');
const kits = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `k${i}`,
    title: `Kit number ${i}`,
    createdAt: new Date(START - i * DAY).toISOString(),
    contentGenerated: true,
  }));
const serve = (all: ReturnType<typeof kits>) => (limit: number, offset: number) =>
  Promise.resolve({ success: true, data: { kits: all.slice(offset, offset + limit) } });

beforeEach(() => {
  window.localStorage.clear();
  kitsList.mockReset();
  clipsList.mockReset();
  clipsList.mockResolvedValue({ success: true, data: { uploads: [] } });
});

describe('useContentLibrary paging', () => {
  it('loads the whole library: a short first page, then the rest', async () => {
    kitsList.mockImplementation(serve(kits(209)));
    const { result } = renderHook(() => useContentLibrary());
    await waitFor(() => expect(result.current.items).toHaveLength(209));
    expect(result.current.stats.total).toBe(209);
    expect(kitsList.mock.calls).toEqual([[20, 0], [100, 20], [100, 120]]);
    act(() => result.current.setSearchQuery('number 208'));
    expect(result.current.items.map((i) => i.id)).toEqual(['k208']);
  });

  it('makes one call when everything fits on the first page', async () => {
    kitsList.mockImplementation(serve(kits(7)));
    const { result } = renderHook(() => useContentLibrary());
    await waitFor(() => expect(result.current.items).toHaveLength(7));
    await act(async () => {});
    expect(kitsList).toHaveBeenCalledTimes(1);
  });

  it('keeps what loaded and does not hammer the server when a later page fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const all = kits(60);
    kitsList.mockImplementation((limit: number, offset: number) =>
      offset > 0 ? Promise.reject(new Error('boom')) : serve(all)(limit, offset),
    );
    const { result } = renderHook(() => useContentLibrary());
    await waitFor(() => expect(result.current.error).toBe('boom'));
    await act(async () => {});
    expect(result.current.items).toHaveLength(20);
    expect(kitsList).toHaveBeenCalledTimes(2);
  });

  it('refresh loads the whole library again', async () => {
    kitsList.mockImplementation(serve(kits(45)));
    const { result } = renderHook(() => useContentLibrary());
    await waitFor(() => expect(result.current.items).toHaveLength(45));
    kitsList.mockImplementation(serve(kits(46)));
    await act(async () => {
      await result.current.refresh();
    });
    await waitFor(() => expect(result.current.items).toHaveLength(46));
  });
});
