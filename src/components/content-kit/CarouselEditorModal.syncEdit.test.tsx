import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const updateSlide = vi.fn();
const updateKit = vi.fn();

vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      updateCarouselSlides: () => Promise.resolve({ success: true }),
      updateSlide: (...a: unknown[]) => updateSlide(...a),
      regenerateCarousel: () => Promise.resolve({ success: false }),
      update: (...a: unknown[]) => updateKit(...a),
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({ renderSlide: () => Promise.resolve(), supportsClientRender: () => true, BRANDED_OVERLAY_PRESET: {} }));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => vi.fn() }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadImage: vi.fn() }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('./VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('./PhotoPicker', () => ({ PhotoPicker: () => null }));
vi.mock('./PostCaptionBlock', () => ({
  PostCaptionBlock: ({ onChange }: { onChange: (v: string) => void }) => (
    <button type="button" onClick={() => onChange('new caption')}>edit caption</button>
  ),
}));
vi.mock('./RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('./DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('./CarouselStyleEditor', () => ({ CarouselStyleEditor: () => null }));

import CarouselEditorModal from './CarouselEditorModal';

const slides = [1, 2, 3].map((n) => ({
  slideNumber: n, text: `text ${n}`, publicUrl: `https://x/${n}.png`, template: 'branded-overlay-body',
  structured: { headline: `Original ${n}`, body: `body ${n}` },
}));

describe('CarouselEditorModal tells the scheduled-post note about saved edits', () => {
  const heard: Array<Record<string, unknown> | undefined> = [];
  const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };
  beforeEach(() => {
    vi.useFakeTimers();
    heard.length = 0;
    updateSlide.mockReset().mockResolvedValue({ success: true });
    updateKit.mockReset().mockResolvedValue({});
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.useRealTimers(); vi.restoreAllMocks(); });

  const open = () => render(
    <CarouselEditorModal open onClose={() => {}} slides={slides as never} contentKitId="kit1" designPreset="branded-overlay" onCarouselUpdate={() => {}} />,
  );

  it('fires after a slide edit is saved, and not before', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Edited headline' } });
    expect(heard).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(updateSlide).toHaveBeenCalled();
    expect(heard).toEqual([{ sourceOutputId: 'carousel:kit1', kitId: 'kit1' }]);
  });

  it('fires after the post caption is saved', async () => {
    open();
    fireEvent.click(screen.getByText('edit caption'));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(updateKit).toHaveBeenCalled();
    expect(heard).toEqual([{ sourceOutputId: 'carousel:kit1', kitId: 'kit1' }]);
  });

  it('does not fire when the save fails', async () => {
    updateSlide.mockRejectedValue(new Error('nope'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Edited headline' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(heard).toEqual([]);
  });
});
