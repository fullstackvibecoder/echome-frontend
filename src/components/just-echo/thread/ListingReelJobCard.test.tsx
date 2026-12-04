import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { reelView } from './reel-test-fixtures';

const getListingReel = vi.fn();
vi.mock('@/lib/just-echo-client', async (orig) => ({
  ...(await orig<typeof import('@/lib/just-echo-client')>()),
  getListingReel: (...a: unknown[]) => getListingReel(...a),
}));

import { ListingReelJobCard } from './ListingReelJobCard';

beforeEach(() => getListingReel.mockReset());
afterEach(() => vi.useRealTimers());

describe('ListingReelJobCard', () => {
  it('shows in line while queued', async () => {
    getListingReel.mockResolvedValue(reelView({ stage: 'queued', progressLabel: 'Waiting for a free studio', videoUrl: undefined }));
    render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    expect(await screen.findByText('In line, starting soon')).toBeTruthy();
  });

  it('shows the stage steps and marks the current one', async () => {
    getListingReel.mockResolvedValue(reelView({ stage: 'check', videoUrl: undefined }));
    render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    const current = await screen.findByText('Checking every frame');
    expect(current.closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('Researching')).toBeTruthy();
    expect(screen.getByText('Assembling')).toBeTruthy();
  });

  it('shows shots, estimate and elapsed time from the view, and copes without them', async () => {
    getListingReel.mockResolvedValue(reelView({ stage: 'shots', videoUrl: undefined, startedAt: new Date(Date.now() - 65_000).toISOString(), shotsDone: 2, shotsTotal: 5 }));
    const { unmount } = render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    expect(await screen.findByText('Shot 3 of 5')).toBeTruthy();
    expect(screen.getByText(/1:0\d so far/)).toBeTruthy();
    unmount();
    getListingReel.mockResolvedValue(reelView({ stage: 'shots', videoUrl: undefined }));
    render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    expect(await screen.findByText('Usually 5 to 12 minutes')).toBeTruthy();
    expect(screen.queryByText(/so far/)).toBeNull();
  });

  it('clicking the card opens the panel', async () => {
    getListingReel.mockResolvedValue(reelView({ stage: 'draft' }));
    const onOpen = vi.fn();
    render(<ListingReelJobCard reelId="r1" onOpenPanel={onOpen} />);
    await screen.findByText('Your reel is ready to review');
    await userEvent.setup().click(screen.getByRole('button', { name: /listing reel/i }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'listing_reel', id: 'r1' });
  });

  it('failed reel shows the error', async () => {
    getListingReel.mockResolvedValue(reelView({ stage: 'failed', progressLabel: 'Something went wrong on our side. Your reel credit was returned.', videoUrl: undefined }));
    render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    expect(await screen.findByText('Something went wrong on our side. Your reel credit was returned.')).toBeTruthy();
    expect(screen.queryByText('Your reel was refunded.')).toBeNull();
  });

  it('polls every 5 seconds until the draft is ready, then stops', async () => {
    vi.useFakeTimers();
    getListingReel
      .mockResolvedValueOnce(reelView({ stage: 'shots', videoUrl: undefined }))
      .mockResolvedValueOnce(reelView({ stage: 'draft' }));
    render(<ListingReelJobCard reelId="r1" onOpenPanel={() => {}} />);
    await act(async () => {});
    expect(getListingReel).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(getListingReel).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(getListingReel).toHaveBeenCalledTimes(2);
  });
});
