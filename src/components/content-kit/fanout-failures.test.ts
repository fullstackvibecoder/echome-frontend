import { describe, it, expect } from 'vitest';
import { buildFanoutFailureMessage } from './fanout-failures';

const tiktok = {
  platform: 'tiktok',
  error: 'TikTok only takes video. Schedule a clip to TikTok instead.',
};

describe('buildFanoutFailureMessage', () => {
  it('shows the server message for a refused platform', () => {
    const msg = buildFanoutFailureMessage('Scheduled', 2, [tiktok]);
    expect(msg).toBe(
      'Scheduled 1 of 2 platforms. TikTok: TikTok only takes video. Schedule a clip to TikTok instead.',
    );
    expect(msg).not.toContain('calendar');
  });

  it('does not say "0 of 1" when everything was refused', () => {
    expect(buildFanoutFailureMessage('Posted to', 1, [tiktok])).toBe(
      'TikTok: TikTok only takes video. Schedule a clip to TikTok instead.',
    );
  });

  it('keeps the retry wording for other failures', () => {
    const msg = buildFanoutFailureMessage('Posted to', 3, [
      { platform: 'x', error: 'Failed to save the scheduled post. Please try again.' },
    ]);
    expect(msg).toBe('Posted to 2 of 3 platforms. Failed: x. See the calendar to retry.');
  });

  it('mixes both kinds', () => {
    const msg = buildFanoutFailureMessage('Scheduled', 3, [
      tiktok,
      { platform: 'x', error: 'Failed to schedule the x post: boom' },
    ]);
    expect(msg).toContain('Scheduled 1 of 3 platforms.');
    expect(msg).toContain('TikTok: TikTok only takes video.');
    expect(msg).toContain('Failed: x. See the calendar to retry.');
  });

  it('trusts the refused flag even when the text starts with "Failed to"', () => {
    const msg = buildFanoutFailureMessage('Scheduled', 2, [
      { platform: 'youtube', error: 'Failed to fit: YouTube Shorts must be 3 minutes or less', refused: true },
    ]);
    expect(msg).toBe('Scheduled 1 of 2 platforms. YouTube: Failed to fit: YouTube Shorts must be 3 minutes or less.');
    expect(msg).not.toContain('calendar');
  });
});
