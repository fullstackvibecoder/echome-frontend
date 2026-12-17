import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { contentKits: { get: (...a: unknown[]) => get(...a) } } }));

import { useContentKitDetail } from './useContentKit';

const kitResponse = (failedPlatforms?: string[]) => ({
  success: true,
  data: {
    kit: { id: 'kit-1', title: 'A kit', contentLinkedin: 'Post', createdAt: '2026-12-01T00:00:00Z' },
    upload: null,
    clips: [],
    carousel: null,
    ...(failedPlatforms ? { failedPlatforms } : {}),
  },
});

describe('useContentKitDetail failedPlatforms', () => {
  beforeEach(() => get.mockReset());

  it('passes the failed platforms of a partial kit through to the page', async () => {
    get.mockResolvedValue(kitResponse(['blog']));
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    expect(result.current.detail?.failedPlatforms).toEqual(['blog']);
  });

  it('defaults to no failed platforms', async () => {
    get.mockResolvedValue(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    expect(result.current.detail?.failedPlatforms).toEqual([]);
  });
});

describe('useContentKitDetail refresh ordering', () => {
  beforeEach(() => get.mockReset());

  it('an older refresh that lands late does not overwrite a newer one', async () => {
    get.mockResolvedValueOnce(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    let resolveOld!: (v: unknown) => void;
    let resolveNew!: (v: unknown) => void;
    get.mockReturnValueOnce(new Promise((r) => { resolveOld = r; }));
    get.mockReturnValueOnce(new Promise((r) => { resolveNew = r; }));
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => { p1 = result.current.refresh(); p2 = result.current.refresh(); });
    const withSize = (size: string) => {
      const r = kitResponse();
      (r.data.carousel as unknown) = { slides: [], secondLineSize: size };
      return r;
    };
    await act(async () => { resolveNew(withSize('medium')); await p2; });
    await act(async () => { resolveOld(withSize('large')); await p1; });
    expect((result.current.detail?.carousel as { secondLineSize?: string } | null)?.secondLineSize).toBe('medium');
  });

  it('an older refresh that fails late sets no error over a newer success', async () => {
    get.mockResolvedValueOnce(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    let rejectOld!: (e: unknown) => void;
    let resolveNew!: (v: unknown) => void;
    get.mockReturnValueOnce(new Promise((_r, rej) => { rejectOld = rej; }));
    get.mockReturnValueOnce(new Promise((r) => { resolveNew = r; }));
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => { p1 = result.current.refresh(); p2 = result.current.refresh(); });
    await act(async () => { resolveNew(kitResponse()); await p2; });
    await act(async () => { rejectOld(new Error('network down')); await p1; });
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('an older refresh that ends first does not end loading while the newer one runs', async () => {
    get.mockResolvedValueOnce(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    let resolveOld!: (v: unknown) => void;
    let resolveNew!: (v: unknown) => void;
    get.mockReturnValueOnce(new Promise((r) => { resolveOld = r; }));
    get.mockReturnValueOnce(new Promise((r) => { resolveNew = r; }));
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => { p1 = result.current.refresh(); p2 = result.current.refresh(); });
    await act(async () => { resolveOld(kitResponse()); await p1; });
    expect(result.current.loading).toBe(true);
    await act(async () => { resolveNew(kitResponse()); await p2; });
    expect(result.current.loading).toBe(false);
  });
});

describe('useContentKitDetail refreshQuietly', () => {
  beforeEach(() => get.mockReset());

  it('re-reads without the loading state, so the page behind the carousel editor does not flash', async () => {
    get.mockResolvedValueOnce(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    let resolve!: (v: unknown) => void;
    get.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    let p!: Promise<void>;
    act(() => { p = result.current.refreshQuietly(); });
    expect(result.current.loading).toBe(false);
    await act(async () => { resolve(kitResponse(['blog'])); await p; });
    expect(result.current.loading).toBe(false);
    expect(result.current.detail?.failedPlatforms).toEqual(['blog']);
  });

  it('a plain refresh still shows the loading state (a click handler\'s event is not taken as quiet)', async () => {
    get.mockResolvedValueOnce(kitResponse());
    const { result } = renderHook(() => useContentKitDetail({ id: 'kit-1' }));
    await waitFor(() => expect(result.current.detail).not.toBeNull());
    let resolve!: (v: unknown) => void;
    get.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    let p!: Promise<void>;
    act(() => { p = (result.current.refresh as unknown as (e: unknown) => Promise<void>)({ type: 'click' }); });
    expect(result.current.loading).toBe(true);
    await act(async () => { resolve(kitResponse()); await p; });
    expect(result.current.loading).toBe(false);
  });
});
