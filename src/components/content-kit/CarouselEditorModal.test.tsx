import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { showErrorToast } from '@/lib/toast';

const updateCarouselSlides = vi.fn();
const updateSlide = vi.fn();
const regenerateCarousel = vi.fn();
const getKit = vi.fn();
const order: string[] = [];
const releaseBusy = vi.fn();
let restyleCount = 3;
let restyleWithStructured = true;

vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      updateCarouselSlides: (...a: unknown[]) => updateCarouselSlides(...a),
      updateSlide: (...a: unknown[]) => updateSlide(...a),
      regenerateCarousel: (...a: unknown[]) => regenerateCarousel(...a),
      get: (...a: unknown[]) => getKit(...a),
      update: () => Promise.resolve({}),
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({
  renderSlide: () => Promise.resolve(),
  supportsClientRender: () => true,
  BRANDED_OVERLAY_PRESET: {},
}));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => releaseBusy }));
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
          slides: Array.from({ length: restyleCount }, (_, i) => i + 1).map((n) => ({
            slideNumber: n,
            text: `server ${n}`,
            publicUrl: `https://x/${n}.png`,
            slideType: 'branded-overlay-body',
            background_url: `https://x/bg${n}.png`,
            ...(restyleWithStructured
              ? { structured: { headline: `Server headline ${n}`, body: 'b' } }
              : {}),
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

const fiveSlides = [1, 2, 3, 4, 5].map((n) => ({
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
  releaseBusy.mockReset();
  restyleCount = 3;
  restyleWithStructured = true;
  vi.mocked(showErrorToast).mockClear();
  updateCarouselSlides.mockReset().mockImplementation(async () => {
    order.push('structural');
    return { success: true };
  });
  updateSlide.mockReset().mockImplementation(async (_k: string, n: number) => {
    order.push(`field:${n}`);
    return { success: true };
  });
  regenerateCarousel.mockReset().mockResolvedValue({ success: false });
  // The server cannot be read unless a test says otherwise.
  getKit.mockReset().mockRejectedValue(new Error('offline'));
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
  it('a delete during an in-flight rebake is not overwritten by the old-order response', async () => {
    renderModal(fiveSlides);
    let resolveBake!: (v: unknown) => void;
    regenerateCarousel.mockImplementationOnce(
      () => new Promise((resolve) => { resolveBake = resolve; }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Slide 3' }));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Edited three' },
    });
    // field save (600ms) lands, rebake (1000ms) is now in flight
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(regenerateCarousel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    // the bake comes back with the OLD four-slide order
    await act(async () => {
      resolveBake({
        success: true,
        data: {
          carousel: {
            slides: [1, 2, 3, 4, 5].map((n) => ({
              slideNumber: n,
              text: `old ${n}`,
              publicUrl: `https://x/old${n}.png`,
              template: 'branded-overlay-body',
            })),
          },
        },
      });
    });
    await flush();

    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
    const payload = updateCarouselSlides.mock.calls[0][1] as Array<{
      slideNumber: number;
      structured: { headline: string };
    }>;
    expect(payload.map((p) => p.slideNumber)).toEqual([1, 2, 3, 4]);
    expect(payload.map((p) => p.structured.headline)).toEqual([
      'Original 1',
      'Edited three',
      'Original 4',
      'Original 5',
    ]);
    // state kept the new order and was not replaced by the stale response
    expect(screen.queryByRole('button', { name: 'Delete slide 5' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete slide 4' })).toBeInTheDocument();
    // and another bake was scheduled for the current state
    expect(regenerateCarousel.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('a restyle response without structured keeps structured inputs', async () => {
    restyleCount = 4;
    restyleWithStructured = false;
    renderModal();
    fireEvent.click(screen.getByText('mock restyle'));
    expect(screen.getByPlaceholderText('Main headline')).toHaveValue('Original 1');
    expect(screen.queryByPlaceholderText('Slide text...')).toBeNull();
  });

  it('closing the editor within the debounce window still saves the last edit', async () => {
    const { unmount } = renderModal();
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Last words' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(updateSlide).not.toHaveBeenCalled();
    unmount();
    await flush();
    expect(updateSlide).toHaveBeenCalledWith('kit1', 1, {
      structured: { headline: 'Last words', body: 'body 1' },
    });
    // reload guard is released once the queue drains
    expect(releaseBusy).toHaveBeenCalledTimes(1);
  });

  it('a failed structural write shows an error, puts the saved slides back, and later writes still go out', async () => {
    updateCarouselSlides.mockReset().mockRejectedValueOnce(new Error('409')).mockResolvedValue({ success: true });
    getKit.mockReset().mockResolvedValue({ success: true, data: { carousel: { slides: fiveSlides } } });
    renderModal(fiveSlides);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 3' }));
    await flush();
    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
    const message = 'Your slide change was not saved, so the slides are back to the last saved version. Try again.';
    expect(showErrorToast).toHaveBeenCalledTimes(1);
    expect(showErrorToast).toHaveBeenCalledWith(message);
    expect(screen.getByText(message)).toBeInTheDocument();
    // The refused delete came back.
    expect(screen.getByRole('button', { name: 'Delete slide 5' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(updateCarouselSlides).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Still works' },
    });
    await flush();
    expect(updateSlide).toHaveBeenCalled();
  });

  it('while the server cannot be read after a failed structural write, no compose is sent and the bake does not loop', async () => {
    // Compose pairs overrides with the server's slides by position: with five
    // local slides and four on the server it would put copy on the wrong slide.
    updateCarouselSlides.mockReset().mockRejectedValue(new Error('500'));
    renderModal(); // four slides on the server
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    // local has five, the structural write failed and the server could not be read
    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
    // A 500 may have saved (only 502 and 503 say nothing was), so the toast says
    // the change could not be confirmed, not that it failed.
    expect(showErrorToast).toHaveBeenCalledWith(
      'Could not confirm your slide change was saved. The editor will check before it saves or sends anything else.',
    );
    expect(screen.getByRole('button', { name: 'Delete slide 5' })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Typed on the new slide' },
    });
    const readsBefore = getKit.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });

    const composeCalls = regenerateCarousel.mock.calls.filter(
      (c) => (c[1] as { composeOnly?: boolean }).composeOnly,
    );
    expect(composeCalls).toHaveLength(0);
    expect(updateSlide).not.toHaveBeenCalled();
    // one read for the bake and one for the field save, not one per second
    expect(getKit.mock.calls.length - readsBefore).toBeLessThanOrEqual(2);
    expect(screen.getByRole('button', { name: 'Delete slide 5' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Main headline')).toHaveValue('Typed on the new slide');
  });

  it('refresh preview waits its turn and does not overwrite a delete made while it was in flight', async () => {
    const tweets = [1, 2, 3, 4, 5].map((n) => ({
      slideNumber: n,
      text: `text ${n}`,
      publicUrl: `https://x/${n}.png`,
      template: 'tweet-style',
      structured: { headline: `Original ${n}`, body: `body ${n}` },
    }));
    renderModal(tweets);
    fireEvent.change(screen.getByPlaceholderText('Main headline'), {
      target: { value: 'Edited one' },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(updateSlide).toHaveBeenCalledTimes(1);

    let resolveRefresh!: (v: unknown) => void;
    regenerateCarousel.mockImplementationOnce(
      () => new Promise((resolve) => { resolveRefresh = resolve; }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh preview' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(regenerateCarousel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 5' }));
    await act(async () => {
      resolveRefresh({
        success: true,
        data: {
          carousel: {
            slides: [1, 2, 3, 4, 5].map((n) => ({
              slideNumber: n,
              text: `old ${n}`,
              publicUrl: `https://x/old${n}.png`,
              template: 'tweet-style',
              structured: { headline: `Old ${n}`, body: 'b' },
            })),
          },
        },
      });
    });
    await flush();

    // the stale five-slide response did not replace local state
    expect(screen.queryByRole('button', { name: 'Delete slide 5' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete slide 4' })).toBeInTheDocument();
    // structural write carries the four slides, after the refresh finished
    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
    const payload = updateCarouselSlides.mock.calls[0][1] as Array<{
      slideNumber: number;
      structured: { headline: string };
    }>;
    expect(payload.map((p) => p.slideNumber)).toEqual([1, 2, 3, 4]);
    expect(payload[0].structured.headline).toBe('Edited one');
  });
});
