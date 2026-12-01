import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, screen, waitFor } from '@testing-library/react';

const listListingReels = vi.fn();
vi.mock('@/lib/just-echo-client', () => ({ listListingReels: (...a: unknown[]) => listListingReels(...a) }));

import { useReelBalance } from './useReelBalance';
import { ReelBalanceBadge } from '@/components/just-echo/ReelBalanceBadge';

beforeEach(() => listListingReels.mockReset());

describe('useReelBalance', () => {
  it('fetches once on mount', async () => {
    listListingReels.mockResolvedValue({ reels: [], balance: 4 });
    const { result, rerender } = renderHook(() => useReelBalance());
    await waitFor(() => expect(result.current).toBe(4));
    rerender();
    expect(listListingReels).toHaveBeenCalledTimes(1);
  });

  it('fails silent', async () => {
    listListingReels.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useReelBalance());
    await waitFor(() => expect(listListingReels).toHaveBeenCalled());
    expect(result.current).toBe(0);
  });
});

describe('ReelBalanceBadge', () => {
  it('balance badge singular/plural', () => {
    const { rerender, container } = render(<ReelBalanceBadge balance={1} />);
    expect(screen.getByText('1 reel left')).toBeInTheDocument();
    rerender(<ReelBalanceBadge balance={5} />);
    expect(screen.getByText('5 reels left')).toBeInTheDocument();
    rerender(<ReelBalanceBadge balance={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
