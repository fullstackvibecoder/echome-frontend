import type { ListingReelView } from '@/lib/just-echo-client';

/** A draft reel view with nothing to fix. Override per test. */
export function reelView(over: Partial<ListingReelView> = {}): ListingReelView {
  return {
    id: 'r1',
    stage: 'draft',
    format: 'prestige',
    progressLabel: 'Ready for your approval',
    videoUrl: 'https://cdn.example.com/reel.mp4',
    slots: [],
    flags: [],
    reshootsLeft: 2,
    profileMissing: [],
    profileUnconfirmed: [],
    profileSources: {},
    floor: false,
    canApprove: true,
    ...over,
  };
}
