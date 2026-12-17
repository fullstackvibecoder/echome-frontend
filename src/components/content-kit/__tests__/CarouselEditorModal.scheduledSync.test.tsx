import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const calls = vi.hoisted(() => ({ updateSlide: 0, compose: 0, calendar: 0, update: 0, kitRefresh: 0, follows: false }));
const slideOf = (n: number, s = 'a') => ({
  slideNumber: n, text: `text ${n}`, publicUrl: `https://x/${n}-${s}.png`, template: 'branded-overlay-body',
  structured: { headline: `Original ${n}`, body: `body ${n}` },
});
vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      updateCarouselSlides: () => Promise.resolve({ success: true }),
      updateSlide: () => { calls.updateSlide++; return Promise.resolve({ success: true }); },
      regenerateCarousel: () => { calls.compose++; return Promise.resolve({ success: true, data: { carousel: { slides: [1, 2, 3].map((n) => slideOf(n, 'c' + calls.compose)) } } }); },
      update: () => { calls.update++; return Promise.resolve({}); },
      get: () => Promise.reject(new Error('no read')),
    },
    socialPosting: {
      getCalendar: () => {
        calls.calendar++;
        const row = (id: string, platform: string) => ({ post_id: id, platform, status: 'scheduled', scheduled_at: new Date(Date.now() + 6 * 3600_000).toISOString(), sync: { follows_edits: calls.follows, state: null, note: null, kept_note: null, updated_at: null } });
        // One carousel post and one written post, so both mounted notes find a linked row.
        return Promise.resolve({ success: true, data: { sync_cutoff_minutes: 10, events: [
          { is_reminder: false, output_kind: 'carousel', platforms: [row('p1', 'instagram')] },
          { is_reminder: false, output_kind: 'written_post', platforms: [row('p2', 'linkedin')] },
        ] } });
      },
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({ renderSlide: () => Promise.resolve(), supportsClientRender: () => true, BRANDED_OVERLAY_PRESET: {} }));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => () => {} }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/download', () => ({ downloadImage: vi.fn() }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('../VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('../PhotoPicker', () => ({ PhotoPicker: () => null }));
vi.mock('../PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('../RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('../DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('../CarouselStyleEditor', () => ({ CarouselStyleEditor: () => null }));

import CarouselEditorModal from '../CarouselEditorModal';
import { ScheduledSyncNote } from '@/components/scheduling/ScheduledSyncNote';

function mount() {
  render(
    <>
      <CarouselEditorModal open onClose={() => {}} slides={[1, 2, 3].map((n) => slideOf(n)) as never} contentKitId="kit1" designPreset="branded-overlay" onCarouselUpdate={() => { calls.kitRefresh++; }} />
      {/* the editor's own note, as VisualPostActions mounts it */}
      <ScheduledSyncNote sourceOutputId="carousel:kit1" kitId="kit1" />
      {/* the kit page's written-post note under the modal */}
      <ScheduledSyncNote kitId="kit1" platform="linkedin" outputKind="written_post" enabled />
    </>,
  );
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('MF-1: saved edits and the calendar request budget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.updateSlide = 0; calls.compose = 0; calls.calendar = 0; calls.update = 0; calls.kitRefresh = 0; calls.follows = false;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('observe: 10 edit pauses cost no calendar reads after the mount reads', async () => {
    mount();
    await advance(100);
    const mountReads = calls.calendar;
    expect(mountReads).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    for (let i = 0; i < 10; i++) {
      fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: `Edited headline ${i}` } });
      await advance(1500);
    }
    await advance(10_000);
    expect(calls.updateSlide).toBe(10);
    expect(calls.calendar - mountReads).toBe(0);
  });

  it('users: one pause (the save, then its re-bake) makes at most one read per note', async () => {
    calls.follows = true;
    mount();
    await advance(100);
    const mountReads = calls.calendar;
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Edited headline' } });
    await advance(1500);
    await advance(10_000);
    expect(calls.updateSlide).toBe(1);
    expect(calls.compose).toBeGreaterThanOrEqual(1);
    const reads = calls.calendar - mountReads;
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(2);
  });
});
