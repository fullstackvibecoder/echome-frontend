import { renderHook, waitFor } from '@testing-library/react';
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
