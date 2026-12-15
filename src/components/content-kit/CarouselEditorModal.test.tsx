import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const updateCarouselSlides = vi.fn();
const updateSlide = vi.fn();
const regenerateCarousel = vi.fn();
const order: string[] = [];

vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      updateCarouselSlides: (...a: unknown[]) => updateCarouselSlides(...a),
      updateSlide: (...a: unknown[]) => updateSlide(...a),
      regenerateCarousel: (...a: unknown[]) => regenerateCarousel(...a),
      update: () => Promise.resolve({}),
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({
  renderSlide: () => Promise.resolve(),
  supportsClientRender: () => true,
  BRANDED_OVERLAY_PRESET: {},
}));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadImage: vi.fn() }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('./VisualPostActions', () => ({ VisualPostActions: () => null }));
vi.mock('./PhotoPicker', () => ({ PhotoPicker: () => null }));
vi.mock('./PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('./RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('./DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('./CarouselStyleEditor', () => ({
  CarouselStyleEditor: ({ onRestyleComplete }: { onRestyleComplete: (c: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onRestyleComplete({
          designPreset: 'branded-overlay',
          slides: [1, 2, 3].map((n) => ({
            slideNumber: n,
            text: `server ${n}`,
            publicUrl: `https://x/${n}.png`,
            slideType: 'branded-overlay-body',
            background_url: `https://x/bg${n}.png`,
            structured: { headline: `Server headline ${n}`, body: 'b' },
          })),
        })
      }
    >
      mock restyle
    </button>
  ),
}));

import CarouselEditorModal from './CarouselEditorModal';

const slides = [1, 2, 3, 4].map((n) => ({
  slideNumber: n,
  text: `text ${n}`,
  publicUrl: `https://x/${n}.png`,
  template: 'branded-overlay-body',
  structured: { headline: `Original ${n}`, body: `body ${n}` },
}));

function renderModal(s: typeof slides | Array<Record<string, unknown>> = slides) {
  return render(
    <CarouselEditorModal
      open
      onClose={() => {}}
      slides={s as never}
      contentKitId="kit1"
      designPreset="branded-overlay"
      onCarouselUpdate={() => {}}
    />,
  );
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  order.length = 0;
  updateCarouselSlides.mockReset().mockImplementation(async () => {
    order.push('structural');
    return { success: true };
  });
  updateSlide.mockReset().mockImplementation(async (_k: string, n: number) => {
    order.push(`field:${n}`);
    return { success: true };
  });
  regenerateCarousel.mockReset().mockResolvedValue({ success: false });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('CarouselEditorModal', () => {
  it('deleting a slide keeps edits made to the others', async () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Edited headline' },
    });
    // The field save was already queued under the old numbering.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 3' }));
    await flush();

    expect(updateSlide).toHaveBeenCalledWith('kit1', 2, {
      structured: { headline: 'Edited headline', body: 'body 2' },
    });
    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
    const payload = updateCarouselSlides.mock.calls[0][1] as Array<{
      slideNumber: number;
      structured: { headline: string };
    }>;
    expect(payload.map((p) => p.slideNumber)).toEqual([1, 2, 3]);
    expect(payload.map((p) => p.structured.headline)).toEqual([
      'Original 1',
      'Edited headline',
      'Original 4',
    ]);
    // field save lands before the structural write
    expect(order).toEqual(['field:2', 'structural']);
  });

  it('a pending (unfired) edit rides in the structural payload and is not sent twice', async () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Typed just now' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 3' }));
    await flush();

    expect(updateSlide).not.toHaveBeenCalled();
    const payload = updateCarouselSlides.mock.calls[0][1] as Array<{
      structured: { headline: string };
    }>;
    expect(payload[1].structured.headline).toBe('Typed just now');
  });

  it('a restyle keeps structured fields editable', async () => {
    renderModal();
    fireEvent.click(screen.getByText('mock restyle'));
    expect(screen.getByPlaceholderText('Main headline')).toHaveValue('Server headline 1');
    expect(screen.queryByPlaceholderText('Slide text...')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'After restyle' },
    });
    await flush();
    expect(updateSlide).toHaveBeenCalledWith('kit1', 1, {
      structured: { headline: 'After restyle', body: 'b' },
    });
  });

  it('a legacy slide (no structured) saves its text', async () => {
    renderModal(
      [1, 2, 3].map((n) => ({
        slideNumber: n,
        text: `legacy ${n}`,
        publicUrl: `https://x/${n}.png`,
        template: 'tweet-style',
      })),
    );
    fireEvent.change(screen.getByPlaceholderText('Slide text...'), {
      target: { value: 'Legacy edit' },
    });
    await flush();
    expect(updateSlide).toHaveBeenCalledWith('kit1', 1, { text: 'Legacy edit' });
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });
});
