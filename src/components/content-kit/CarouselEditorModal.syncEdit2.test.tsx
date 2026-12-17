import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

// vitest.setup.ts runs vi.resetAllMocks() after each test: hoist the mocks and re-arm them in beforeEach.
const kitApi = vi.hoisted(() => ({
  setSecondLineSize: vi.fn(),
  updateCarouselSlides: vi.fn(),
  updateSlide: vi.fn(),
  regenerateCarousel: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
}));
const restyled = vi.hoisted(() => ({ slides: [] as unknown[] }));

vi.mock('@/lib/api-client', () => ({ api: { contentKits: kitApi } }));
vi.mock('@/lib/carousel-renderer', () => ({
  renderSlide: () => Promise.resolve(),
  supportsClientRender: (t?: string) => /^(branded-overlay|quote-card|stats-card)-/.test(t || ''),
  BRANDED_OVERLAY_PRESET: {},
}));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => () => {} }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/download', () => ({ downloadImage: vi.fn() }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('./VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('./PhotoPicker', () => ({
  PhotoPicker: ({ onSelect }: { onSelect: (url: string) => void }) => (
    <button type="button" onClick={() => onSelect('https://photo/1.jpg')}>pick photo</button>
  ),
}));
vi.mock('./PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('./RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('./DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('./CarouselStyleEditor', () => ({
  CarouselStyleEditor: ({ onRestyleComplete }: { onRestyleComplete: (c: unknown) => void }) => (
    <button type="button" onClick={() => onRestyleComplete({ slides: restyled.slides, designPreset: 'quote-card', secondLineSize: 'small' })}>
      finish restyle
    </button>
  ),
}));

import CarouselEditorModal from './CarouselEditorModal';

const slideOf = (n: number, suffix = 'a') => ({
  slideNumber: n, text: `text ${n}`, publicUrl: `https://x/${n}-${suffix}.png`, template: 'branded-overlay-body',
  structured: { headline: `Original ${n}`, body: `body ${n}` },
});
const slides = [1, 2, 3].map((n) => slideOf(n));

describe('CarouselEditorModal tells the scheduled-post note about every save that changes the post', () => {
  const heard: Array<Record<string, unknown> | undefined> = [];
  const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };
  const EVENT = { sourceOutputId: 'carousel:kit1', kitId: 'kit1' };

  beforeEach(() => {
    vi.useFakeTimers();
    heard.length = 0;
    restyled.slides = [1, 2, 3].map((n) => slideOf(n, 'restyled'));
    kitApi.setSecondLineSize.mockReset().mockImplementation(async (_k: string, size: string) => ({
      success: true,
      data: { secondLineSize: size, changed: true, slides: [1, 2, 3].map((n) => slideOf(n, size)) },
    }));
    kitApi.updateCarouselSlides.mockReset().mockResolvedValue({ success: true });
    kitApi.updateSlide.mockReset().mockResolvedValue({ success: true });
    kitApi.update.mockReset().mockResolvedValue({});
    kitApi.get.mockReset().mockRejectedValue(new Error('no read'));
    kitApi.regenerateCarousel.mockReset().mockResolvedValue({
      success: true,
      data: { carousel: { slides: [1, 2, 3].map((n) => slideOf(n, 'composed')) } },
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.useRealTimers(); vi.restoreAllMocks(); });

  const open = () => render(
    <CarouselEditorModal open onClose={() => {}} slides={slides as never} contentKitId="kit1" designPreset="branded-overlay" secondLineSize="small" onCarouselUpdate={() => {}} />,
  );
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });

  it('R2: a second-line size pick fires after the save lands, and not when it is refused', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }));
    expect(heard).toEqual([]);
    await settle();
    expect(kitApi.setSecondLineSize).toHaveBeenCalledWith('kit1', 'large');
    expect(heard).toEqual([EVENT]);
  });

  it('R2: a refused size pick fires nothing', async () => {
    kitApi.setSecondLineSize.mockRejectedValue(Object.assign(new Error('no'), { response: { status: 400, data: { error: 'no' } } }));
    open();
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }));
    await settle();
    expect(kitApi.setSecondLineSize).toHaveBeenCalled();
    expect(heard).toEqual([]);
  });

  it('R2: a photo swap and Apply to all fire once each, after the compose lands', async () => {
    open();
    fireEvent.click(screen.getByText('pick photo'));
    expect(heard).toEqual([]);
    await settle();
    expect(kitApi.regenerateCarousel).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([EVENT]);
    fireEvent.click(screen.getByRole('button', { name: /Apply this photo to all 3 slides/ }));
    await settle();
    expect(kitApi.regenerateCarousel).toHaveBeenCalledTimes(2);
    expect(heard).toEqual([EVENT, EVENT]);
  });

  it('R2: a photo swap whose compose is refused fires nothing', async () => {
    kitApi.regenerateCarousel.mockRejectedValue(new Error('compose failed'));
    open();
    fireEvent.click(screen.getByText('pick photo'));
    await settle();
    expect(kitApi.regenerateCarousel).toHaveBeenCalled();
    expect(heard).toEqual([]);
  });

  it('R2: a finished restyle fires', async () => {
    open();
    fireEvent.click(screen.getByText('finish restyle'));
    await settle();
    expect(heard).toEqual([EVENT]);
  });

  it('R7: a structural write (add a slide) fires after the list is saved, and not when it is refused', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await settle();
    expect(kitApi.updateCarouselSlides).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([EVENT]);
  });

  it('R7: a refused structural write fires nothing', async () => {
    kitApi.updateCarouselSlides.mockRejectedValue(Object.assign(new Error('no'), { response: { status: 400, data: { error: 'no' } } }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await settle();
    expect(kitApi.updateCarouselSlides).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([]);
  });
});
