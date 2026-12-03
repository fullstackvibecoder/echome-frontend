import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const getListingReelPhotos = vi.fn();
vi.mock('@/lib/just-echo-client', async (orig) => ({
  ...((await orig()) as object),
  getListingReelPhotos: (...a: unknown[]) => getListingReelPhotos(...a),
}));

import { UserRow } from './rows';

beforeEach(() => getListingReelPhotos.mockReset());

describe('UserRow for a reel turn', () => {
  it('shows the note and one thumbnail per photo', async () => {
    getListingReelPhotos.mockResolvedValue({ photos: [{ order: 0, url: 'https://s/a.jpg' }, { order: 1, url: 'https://s/b.jpg' }] });
    render(<UserRow item={{ kind: 'user', key: 'u', text: 'make a reel', reel: { reelId: 'r1', photoCount: 2, hasVoice: false } }} />);
    expect(screen.getByText('make a reel')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    expect(getListingReelPhotos).toHaveBeenCalledWith('r1');
  });

  it('shows just the note when the photos cannot be loaded', async () => {
    getListingReelPhotos.mockRejectedValue(new Error('gone'));
    render(<UserRow item={{ kind: 'user', key: 'u', text: 'make a reel', reel: { reelId: 'r1', photoCount: 2, hasVoice: false } }} />);
    await waitFor(() => expect(screen.queryByTestId('reel-photo-thumbs')).toBeNull());
    expect(screen.getByText('make a reel')).toBeTruthy();
  });

  it('a plain user turn does not fetch anything', () => {
    render(<UserRow item={{ kind: 'user', key: 'u', text: 'hi' }} />);
    expect(getListingReelPhotos).not.toHaveBeenCalled();
  });
});
