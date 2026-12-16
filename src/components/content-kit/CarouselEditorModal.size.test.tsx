import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { showErrorToast } from '@/lib/toast';

const setSecondLineSize = vi.fn();
const updateCarouselSlides = vi.fn();
const updateSlide = vi.fn();
const regenerateCarousel = vi.fn();
const downloadImage = vi.fn();
const renderSlideSpy = vi.fn();
let postActionsProps: { beforeSubmit?: () => Promise<unknown>; getMediaUrls?: () => string[] } = {};

vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      setSecondLineSize: (...a: unknown[]) => setSecondLineSize(...a),
      updateCarouselSlides: (...a: unknown[]) => updateCarouselSlides(...a),
      updateSlide: (...a: unknown[]) => updateSlide(...a),
      regenerateCarousel: (...a: unknown[]) => regenerateCarousel(...a),
      update: () => Promise.resolve({}),
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({
  renderSlide: (...a: unknown[]) => {
    renderSlideSpy(...a);
    return Promise.resolve();
  },
  supportsClientRender: (t?: string) => /^(branded-overlay|quote-card|stats-card)-/.test(t || ''),
  BRANDED_OVERLAY_PRESET: {},
}));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => () => {} }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/download', () => ({ downloadImage: (...a: unknown[]) => downloadImage(...a) }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('./VisualPostActions', () => ({
  VisualPostActions: (p: { beforeSubmit?: () => Promise<unknown>; getMediaUrls?: () => string[] }) => {
    postActionsProps = p;
    return null;
  },
}));
vi.mock('./PhotoPicker', () => ({ PhotoPicker: () => null }));
vi.mock('./PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('./RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('./DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('./CarouselStyleEditor', () => ({ CarouselStyleEditor: () => null }));

import CarouselEditorModal from './CarouselEditorModal';

const mk = (template = 'branded-overlay-body') =>
  [1, 2, 3, 4].map((n) => ({
    slideNumber: n,
    text: `text ${n}`,
    publicUrl: `https://x/${n}-small.png`,
    template,
    structured: { headline: `H${n}`, body: `b${n}` },
  }));

function renderModal(props: { size?: 'small' | 'medium' | 'large'; template?: string } = {}) {
  return render(
    <CarouselEditorModal
      open
      onClose={() => {}}
      slides={mk(props.template) as never}
      contentKitId="kit1"
      designPreset="branded-overlay"
      onCarouselUpdate={() => {}}
      {...('size' in props ? { secondLineSize: props.size } : {})}
    />,
  );
}

const sizedSlides = (suffix: string) =>
  mk().map((s) => ({ ...s, publicUrl: `https://x/${s.slideNumber}-${suffix}.png` }));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const radio = (name: string) => screen.getByRole('radio', { name });
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
const httpError = (status: number, error?: string) =>
  Object.assign(new Error('x'), { response: { status, data: error ? { success: false, error } : undefined } });

beforeEach(() => {
  vi.useFakeTimers();
  postActionsProps = {};
  vi.mocked(showErrorToast).mockClear();
  renderSlideSpy.mockClear();
  downloadImage.mockReset();
  setSecondLineSize.mockReset().mockImplementation(async (_k: string, size: string) => ({
    success: true,
    data: { secondLineSize: size, changed: true, slides: sizedSlides(size) },
  }));
  updateCarouselSlides.mockReset().mockResolvedValue({ success: true });
  updateSlide.mockReset().mockResolvedValue({ success: true });
  regenerateCarousel.mockReset().mockResolvedValue({ success: false });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('second line size control', () => {
  it('shows the stored size', () => {
    renderModal({ size: 'medium' });
    expect(radio('Medium').getAttribute('aria-checked')).toBe('true');
    expect(radio('Small').getAttribute('aria-checked')).toBe('false');
  });

  it('is hidden when the server sends no size, and on tweet-style carousels', () => {
    const a = renderModal({});
    expect(screen.queryByRole('radiogroup', { name: 'Second line size' })).toBeNull();
    a.unmount();
    renderModal({ size: 'small', template: 'tweet-style' });
    expect(screen.queryByRole('radiogroup', { name: 'Second line size' })).toBeNull();
  });

  it('picking Large redraws the preview at Large before the save returns', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(radio('Large').getAttribute('aria-checked')).toBe('true');
    const configs = renderSlideSpy.mock.calls.map((c) => (c[1] as { secondLineSize?: string }).secondLineSize);
    expect(configs[configs.length - 1]).toBe('large');
    expect(setSecondLineSize).toHaveBeenCalledWith('kit1', 'large');
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
  });

  it('a pick sends the PATCH, takes the new slides, and locks slide edits while it runs', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    const thumb = () => screen.getByRole('button', { name: 'Slide 1' }).querySelector('img')!.getAttribute('src');
    expect(thumb()).toBe('https://x/1-small.png');
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect((screen.getByRole('button', { name: 'Add slide at end' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByRole('button', { name: 'Insert slide here' })[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(updateCarouselSlides).not.toHaveBeenCalled();
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
    expect(thumb()).toBe('https://x/1-large.png');
    expect((screen.getByRole('button', { name: 'Add slide at end' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('three quick clicks send at most two saves and end on the last one', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(radio('Medium'));
    fireEvent.click(radio('Small'));
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
    expect(setSecondLineSize.mock.calls.length).toBeLessThanOrEqual(2);
    expect(setSecondLineSize.mock.calls[setSecondLineSize.mock.calls.length - 1][1]).toBe('small');
    expect(radio('Small').getAttribute('aria-checked')).toBe('true');
  });

  it('a failed save (502) puts the control back and says nothing was changed', async () => {
    setSecondLineSize.mockRejectedValueOnce(httpError(502));
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await flush();
    expect(radio('Small').getAttribute('aria-checked')).toBe('true');
    expect(showErrorToast).toHaveBeenCalledWith(expect.stringMatching(/Nothing was changed/));
  });

  it('a paused server (503) says size changes are paused', async () => {
    setSecondLineSize.mockRejectedValueOnce(httpError(503));
    renderModal({ size: 'small' });
    fireEvent.click(radio('Medium'));
    await flush();
    expect(radio('Small').getAttribute('aria-checked')).toBe('true');
    expect(showErrorToast).toHaveBeenCalledWith(expect.stringMatching(/paused/));
  });

  it('a 409 while the size renders says the text size is still updating', async () => {
    updateCarouselSlides.mockRejectedValueOnce(httpError(409, 'The text size is still updating. Try again in a moment.'));
    renderModal({ size: 'small' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(showErrorToast).toHaveBeenCalledWith(expect.stringMatching(/text size is still updating/));
  });

  it('a 409 from a lost save race does not blame the text size', async () => {
    updateCarouselSlides.mockRejectedValueOnce(httpError(409, 'Another save was in progress. Try again.'));
    renderModal({ size: 'small' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(showErrorToast).toHaveBeenCalledTimes(1);
    expect(vi.mocked(showErrorToast).mock.calls[0][0]).not.toMatch(/text size/i);
  });

  it('a size click made during a delete is sent after the delete', async () => {
    const order: string[] = [];
    updateCarouselSlides.mockImplementation(async () => { order.push('structural'); return { success: true }; });
    setSecondLineSize.mockImplementation(async (_k: string, s: string) => {
      order.push('size');
      return { success: true, data: { secondLineSize: s, changed: true, slides: sizedSlides(s).slice(0, 3) } };
    });
    renderModal({ size: 'small' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    fireEvent.click(radio('Large'));
    await flush();
    expect(order).toEqual(['structural', 'size']);
  });

  it('closing the editor right after a click still saves it', async () => {
    const { unmount } = renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    unmount();
    await flush();
    expect(setSecondLineSize).toHaveBeenCalledWith('kit1', 'large');
  });

  it('Download waits for a pending size save', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(screen.getByTitle('Download this slide'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(downloadImage).not.toHaveBeenCalled();
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
    expect(downloadImage).toHaveBeenCalledWith('https://x/1-large.png', 'carousel-slide-1.png');
  });

  it('Post now and Schedule wait for a pending size save before sending', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    let done = false;
    void postActionsProps.beforeSubmit!().then(() => { done = true; });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(done).toBe(false);
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
    expect(done).toBe(true);
  });

  it('the media urls read after the wait are the re-rendered ones', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(postActionsProps.getMediaUrls!()[0]).toBe('https://x/1-small.png');
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await postActionsProps.beforeSubmit!();
    await flush();
    expect(postActionsProps.getMediaUrls!()).toEqual([1, 2, 3, 4].map((n) => `https://x/${n}-large.png`));
  });

  it('a failed save reverts only its own pick, not a later one', async () => {
    const first = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => first.promise);
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(radio('Medium'));
    first.reject(httpError(502));
    await flush();
    expect(setSecondLineSize.mock.calls.map((c) => c[1])).toEqual(['large', 'medium']);
    expect(radio('Medium').getAttribute('aria-checked')).toBe('true');
  });

  it('Download uses the text typed while it waited for a size save', async () => {
    const d = deferred<unknown>();
    setSecondLineSize.mockImplementationOnce(() => d.promise);
    // No edits at click time, so Download only composes if it re-reads after the wait.
    regenerateCarousel.mockResolvedValue({ success: true, data: { carousel: { slides: sizedSlides('composed') } } });
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(screen.getByTitle('Download this slide'));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Typed late' } });
    d.resolve({ success: true, data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large') } });
    await flush();
    expect(downloadImage).toHaveBeenCalledWith('https://x/1-composed.png', 'carousel-slide-1.png');
  });

  it('after a failed size save, reorder is unlocked again', async () => {
    setSecondLineSize.mockRejectedValueOnce(httpError(502));
    renderModal({ size: 'small' });
    fireEvent.click(radio('Large'));
    await flush();
    expect((screen.getByRole('button', { name: 'Add slide at end' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
  });

  it('clicking the size the carousel already has still sends the PATCH', async () => {
    renderModal({ size: 'medium' });
    fireEvent.click(radio('Medium'));
    await flush();
    expect(setSecondLineSize).toHaveBeenCalledTimes(1);
    expect(setSecondLineSize).toHaveBeenCalledWith('kit1', 'medium');
  });

  it('the size control is disabled while Download runs', async () => {
    const d = deferred<unknown>();
    regenerateCarousel.mockImplementationOnce(() => d.promise);
    renderModal({ size: 'small' });
    fireEvent.click(screen.getByTitle('Download this slide'));
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'x' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect((radio('Large') as HTMLButtonElement).disabled).toBe(true);
    d.resolve({ success: false });
    await flush();
    expect((radio('Large') as HTMLButtonElement).disabled).toBe(false);
  });

  it('when the size answer has a different slide count, the editor takes the server list as it is instead of folding by position', async () => {
    setSecondLineSize.mockResolvedValueOnce({
      success: true,
      data: { secondLineSize: 'large', changed: true, slides: sizedSlides('large').slice(0, 3) },
    });
    const onUpdate = vi.fn();
    render(
      <CarouselEditorModal
        open
        onClose={() => {}}
        slides={mk() as never}
        contentKitId="kit1"
        designPreset="branded-overlay"
        onCarouselUpdate={onUpdate}
        secondLineSize="small"
      />,
    );
    fireEvent.click(radio('Large'));
    await flush();
    const thumb = () => screen.getByRole('button', { name: 'Slide 1' }).querySelector('img')!.getAttribute('src');
    // The server's list becomes the local list, so no old-size url is kept.
    expect(thumb()).toBe('https://x/1-large.png');
    // A fold by position would also give 1-large on slide 1, but keep 4 slides.
    expect(screen.getByRole('button', { name: 'Slide 3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Slide 4' })).toBeNull();
    expect(onUpdate).toHaveBeenCalled();
  });

  describe('after a failed slide-list save', () => {
    // The kit page refetches: the server still has its 4 slides, now at Large.
    function Parent() {
      const [slides, setSlides] = React.useState(mk());
      const [size, setSize] = React.useState<'small' | 'large'>('small');
      return (
        <CarouselEditorModal
          open
          onClose={() => {}}
          slides={slides as never}
          contentKitId="kit1"
          designPreset="branded-overlay"
          secondLineSize={size}
          onCarouselUpdate={() => {
            void Promise.resolve().then(() => {
              setSlides(sizedSlides('large') as never);
              setSize('large');
            });
          }}
        />
      );
    }

    async function failedDeleteThenLarge() {
      updateCarouselSlides.mockRejectedValueOnce(httpError(409, 'Another save was in progress. Try again.'));
      render(<Parent />);
      fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
      await flush();
      expect(updateCarouselSlides).toHaveBeenCalledTimes(1);
      fireEvent.click(radio('Large'));
      await flush();
      await flush();
      expect(setSecondLineSize).toHaveBeenCalledTimes(1);
    }

    it('Post now and Schedule read the re-rendered urls', async () => {
      await failedDeleteThenLarge();
      expect(postActionsProps.getMediaUrls!()).toEqual(sizedSlides('large').map((s) => s.publicUrl));
    });

    it('the next slide-list write does not persist old-size urls', async () => {
      await failedDeleteThenLarge();
      fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
      await flush();
      expect(updateCarouselSlides).toHaveBeenCalledTimes(2);
      const payload = updateCarouselSlides.mock.calls[1][1] as Array<{ publicUrl: string }>;
      expect(payload.length).toBe(5);
      expect(payload.filter((s) => s.publicUrl.includes('-small'))).toEqual([]);
      expect(payload.filter((s) => s.publicUrl.includes('-large')).length).toBe(4);
    });

    it('text typed in a slide the server still has survives the reset', async () => {
      updateCarouselSlides.mockRejectedValueOnce(httpError(500));
      render(<Parent />);
      fireEvent.click(screen.getByRole('button', { name: 'Delete slide 4' }));
      await flush();
      fireEvent.click(screen.getByRole('button', { name: 'Slide 1' }));
      fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Typed headline' } });
      fireEvent.click(radio('Large'));
      await flush();
      await flush();
      fireEvent.click(screen.getByRole('button', { name: 'Slide 1' }));
      expect((screen.getByPlaceholderText('Main headline') as HTMLInputElement).value).toBe('Typed headline');
    });
  });

  it('a compose response dropped for another size still refreshes the carousel', async () => {
    regenerateCarousel.mockResolvedValue({
      success: true,
      data: { carousel: { secondLineSize: 'small', slides: sizedSlides('stale') } },
    });
    const onUpdate = vi.fn();
    render(
      <CarouselEditorModal
        open
        onClose={() => {}}
        slides={mk() as never}
        contentKitId="kit1"
        designPreset="branded-overlay"
        onCarouselUpdate={onUpdate}
        secondLineSize="large"
      />,
    );
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Typed' } });
    await flush();
    expect(regenerateCarousel).toHaveBeenCalled();
    const thumb = screen.getByRole('button', { name: 'Slide 1' }).querySelector('img')!.getAttribute('src');
    expect(thumb).not.toBe('https://x/1-stale.png');
    expect(onUpdate).toHaveBeenCalled();
  });

  it('a compose response rendered at a different size is dropped', async () => {
    regenerateCarousel.mockResolvedValue({
      success: true,
      data: { carousel: { secondLineSize: 'small', slides: sizedSlides('stale') } },
    });
    renderModal({ size: 'large' });
    fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value: 'Typed' } });
    await flush();
    expect(regenerateCarousel).toHaveBeenCalled();
    const thumb = screen.getByRole('button', { name: 'Slide 1' }).querySelector('img')!.getAttribute('src');
    expect(thumb).not.toBe('https://x/1-stale.png');
  });
});
