import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/toast';
import {
  fake,
  fakeRoutes,
  seedFake,
  clone,
  conflict,
  keyOfUrl,
  sizeOfUrl,
  keyOfCopy,
  copyOfUrl,
  type FakeSlide,
} from './__tests__/carouselFakeServer';

// Review scenarios for fix/carousel-size-slide-reset, fix wave 1 (MF1, MF2, P1,
// F1, P3, N1, N2), against a stateful fake of the carousel routes. Most run
// twice: once where the editor reads the server back right after a failed
// slide-list save, and once where that read fails too, so the editor stays
// apart from the server until a later write (here, the size pick) answers.

const api = {
  updateCarouselSlides: vi.fn(),
  updateSlide: vi.fn(),
  setSecondLineSize: vi.fn(),
  get: vi.fn(),
  regenerateCarousel: vi.fn(),
};
const scheduleFanout = vi.fn();
const downloadImage = vi.fn();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let postProps: any = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let filmstripProps: any = {};

vi.mock('@/lib/api-client', () => ({
  api: {
    contentKits: {
      updateCarouselSlides: (...a: unknown[]) => api.updateCarouselSlides(...a),
      updateSlide: (...a: unknown[]) => api.updateSlide(...a),
      setSecondLineSize: (...a: unknown[]) => api.setSecondLineSize(...a),
      get: (...a: unknown[]) => api.get(...a),
      regenerateCarousel: (...a: unknown[]) => api.regenerateCarousel(...a),
      update: () => Promise.resolve({}),
    },
    socialPosting: {
      listAccounts: () => Promise.resolve({ success: true, data: { accounts: [{ platform: 'instagram' }] } }),
      scheduleFanout: (...a: unknown[]) => scheduleFanout(...a),
      createReminder: () => Promise.resolve({ success: true }),
    },
  },
}));
vi.mock('@/lib/carousel-renderer', () => ({
  renderSlide: () => Promise.resolve(),
  supportsClientRender: (t?: string) => /^(branded-overlay|quote-card|stats-card)-/.test(t || ''),
  BRANDED_OVERLAY_PRESET: {},
}));
vi.mock('@/lib/deploy-version', () => ({ markBusy: () => () => {} }));
vi.mock('@/lib/toast', () => ({ showErrorToast: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/download', () => ({ downloadImage: (...a: unknown[]) => downloadImage(...a) }));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({ PlatformMultiPicker: () => null }));
vi.mock('@/components/tour/tours/carousel-editor', () => ({ CarouselEditorTour: () => null }));
vi.mock('./PhotoPicker', () => ({ PhotoPicker: () => null }));
vi.mock('./PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('./RedWordPicker', () => ({ RedWordPicker: () => null }));
vi.mock('./DraggableTextOverlay', () => ({ DraggableTextOverlay: () => null }));
vi.mock('./VisualPostActions', async () => {
  const actual = await vi.importActual<typeof import('./VisualPostActions')>('./VisualPostActions');
  const R = await import('react');
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    VisualPostActions: (p: any) => {
      postProps = p;
      return R.createElement(actual.VisualPostActions, p);
    },
  };
});
vi.mock('./CarouselFilmstrip', async () => {
  const actual = await vi.importActual<typeof import('./CarouselFilmstrip')>('./CarouselFilmstrip');
  const R = await import('react');
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    default: (p: any) => {
      filmstripProps = p;
      return R.createElement(actual.default, p);
    },
  };
});

import CarouselEditorModal from './CarouselEditorModal';

// The test closes and reopens the editor through this.
const page: { setOpen: (open: boolean) => void } = { setOpen: () => {} };

/** The kit page: it re-reads the server whenever the editor reports a change. */
function Parent() {
  const [slides, setSlides] = React.useState<FakeSlide[]>(() => clone(fake.slides));
  const [size, setSize] = React.useState<string>(fake.size);
  // Mounted closed and then opened, as the kit page does.
  const [open, setOpenState] = React.useState(false);
  React.useEffect(() => {
    page.setOpen = setOpenState;
    void Promise.resolve().then(() => setOpenState(true));
  }, []);
  return (
    <CarouselEditorModal
      open={open}
      onClose={() => setOpenState(false)}
      slides={slides as never}
      contentKitId="kit1"
      designPreset="branded-overlay"
      secondLineSize={size as never}
      suggestedCaption="a caption"
      onCarouselUpdate={() => {
        void Promise.resolve().then(() => {
          setSlides(clone(fake.slides));
          setSize(fake.size);
        });
      }}
    />
  );
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const radio = (name: string) => screen.getByRole('radio', { name });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const flush = () => tick(5000);
const headline = () => screen.getByPlaceholderText('Main headline') as HTMLTextAreaElement;
const select = (i: number) => act(() => { filmstripProps.onSelect(i); });
const type = (value: string) => fireEvent.change(headline(), { target: { value } });
const recipeHeadlines = () =>
  (postProps.getFinalizationRecipe?.() ?? postProps.finalizationRecipe).slide_overrides.map(
    (o: { structured?: { headline?: string } }) => o.structured?.headline,
  );
const headlines = (slides: FakeSlide[]) => slides.map((s) => s.structured?.headline);

/** What the editor shows for each slide, in order (headline, or the legacy text box). */
function shown(): string[] {
  const out: string[] = [];
  for (let k = 0; k < filmstripProps.slides.length; k++) {
    select(k);
    const h = screen.queryByPlaceholderText('Main headline') as HTMLTextAreaElement | null;
    out.push(h ? h.value : `text:${(screen.getByPlaceholderText('Slide text...') as HTMLTextAreaElement).value}`);
  }
  return out;
}

/** Every stored image sits next to its own slide's copy, at the stored size. */
function expectStoredPairsMatch() {
  for (const s of fake.slides) {
    if (!s.publicUrl) continue;
    expect(`${s.structured?.headline} -> ${keyOfUrl(s.publicUrl)}`).toBe(
      `${s.structured?.headline} -> ${keyOfCopy(s.structured?.headline)}`,
    );
    expect(sizeOfUrl(s.publicUrl)).toBe(fake.size);
    // A composed image shows its own slide's copy.
    const copy = copyOfUrl(s.publicUrl);
    if (copy !== null) expect(`${copy} -> ${keyOfUrl(s.publicUrl)}`).toBe(`${copy} -> ${keyOfCopy(copy)}`);
  }
}

type Variant = 'read back' | 'unreadable';
const VARIANTS: Variant[] = ['read back', 'unreadable'];

/** Fail the next slide-list save. 'unreadable': the read-back fails too. */
function failNextSave(variant: Variant) {
  fake.failStructural = [conflict()];
  if (variant === 'unreadable') fake.failReads = 50;
}
/** The server can be read again (before the size pick in 'unreadable' runs). */
const serverBack = () => { fake.failReads = 0; };

beforeEach(() => {
  vi.useFakeTimers();
  postProps = {};
  filmstripProps = {};
  seedFake();
  api.updateCarouselSlides.mockReset().mockImplementation(fakeRoutes.updateCarouselSlides);
  api.updateSlide.mockReset().mockImplementation(fakeRoutes.updateSlide);
  api.setSecondLineSize.mockReset().mockImplementation(fakeRoutes.setSecondLineSize);
  api.get.mockReset().mockImplementation(fakeRoutes.get);
  api.regenerateCarousel.mockReset().mockImplementation(fakeRoutes.regenerateCarousel);
  scheduleFanout.mockReset().mockResolvedValue({ success: true, data: { failures: [] } });
  downloadImage.mockReset().mockResolvedValue(undefined);
  vi.mocked(showErrorToast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(VARIANTS)('after a failed slide-list save (%s)', (variant) => {
  it('CONTROL: text typed during the size render saves to its slide, and the slides are the new size', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 4' }));
    await flush();
    serverBack();
    select(0);
    const d = deferred();
    api.setSecondLineSize.mockImplementationOnce((k: string, size: 'large') =>
      d.promise.then(() => fakeRoutes.setSecondLineSize(k, size)),
    );
    fireEvent.click(radio('Large'));
    await tick(10);
    type('typed A');
    await tick(1000); // the field save fired and waits behind the size write
    d.resolve();
    await flush();
    await flush();
    expect(shown()).toEqual(['typed A', 'HB', 'HC', 'HD']);
    expect(fake.slides[0].structured!.headline).toBe('typed A');
    // Each slide's own image, at the new size (A's was composed with the typed text).
    expect(postProps.getMediaUrls().map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`)).toEqual(
      ['A', 'B', 'C', 'D'].map((k) => `${k}-large`),
    );
    expectStoredPairsMatch();
  });

  it('CONTROL: Download after the size pick downloads the new-size stored images', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    fireEvent.click(screen.getByTitle('Download all 4 slides'));
    await flush();
    expect(downloadImage.mock.calls.map((c) => c[0])).toEqual(
      ['A', 'B', 'C', 'D'].map((k) => `https://x/${k}-large.png`),
    );
  });

  it('MF1 (M1): with two blank-text slides, each slide keeps its own copy', async () => {
    // Slides added in the editor keep text '' for good; their copy lives in `structured`.
    fake.slides[1].text = '';
    fake.slides[2].text = '';
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    // The server refused the delete, so its four slides come back, each with its own copy.
    expect(recipeHeadlines()).toEqual(['HA', 'HB', 'HC', 'HD']);
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']);
  });

  it('MF1 (M1b): text typed on a blank-text slide is never saved onto another blank-text slide', async () => {
    fake.slides[1].text = '';
    fake.slides[2].text = '';
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    select(1); // local slide 2 is the server's slide 3 until the failure is known
    expect(headline().value).toBe('HC');
    type('typed C');
    await flush();
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']);
    expect(shown()).toEqual(['HA', 'HB', 'typed C', 'HD']);
  });

  it('MF2 (M2a): text typed on a slide the failed delete renumbered stays on that slide', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    select(1); // local slide 2 is the server's slide 3
    expect(headline().value).toBe('HC');
    type('typed C');
    await flush();
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(shown()).toEqual(['HA', 'HB', 'typed C', 'HD']);
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']);
  });

  it('MF2 (M2b): text typed during the size render on a renumbered slide is kept and saved to that slide', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    serverBack();
    // Read back, the deleted slide is already back, so C is the third slide.
    select(variant === 'read back' ? 2 : 1);
    expect(headline().value).toBe('HC');
    const d = deferred();
    api.setSecondLineSize.mockImplementationOnce((k: string, size: 'large') =>
      d.promise.then(() => fakeRoutes.setSecondLineSize(k, size)),
    );
    fireEvent.click(radio('Large'));
    await tick(10);
    type('typed C');
    await tick(1000); // the field save fired and waits behind the size write
    expect(api.updateSlide).not.toHaveBeenCalled();
    d.resolve();
    await flush();
    await flush();
    expect(shown()).toEqual(['HA', 'HB', 'typed C', 'HD']);
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']);
  });

  it('MF2 (L1): a legacy text box typed twice keeps the newer text through the reset', async () => {
    delete fake.slides[0].structured; // older slide shape: the editor shows the plain text box
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 4' })); // slides 1-3 keep their numbers
    await flush();
    select(0);
    const box = () => screen.getByPlaceholderText('Slide text...') as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: 'abc' } });
    await tick(1000);
    // While the server cannot be read, nothing keyed by slide number is sent.
    expect(fake.slides[0].text).toBe(variant === 'read back' ? 'abc' : 'text A');
    fireEvent.change(box(), { target: { value: 'abcd' } });
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    select(0);
    expect({ box: box().value, server: fake.slides[0].text }).toEqual({ box: 'abcd', server: 'abcd' });
  });

  it('F1: after a failed reorder, the next slide-list save stores each slide with its own image', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    act(() => { filmstripProps.onReorder(0, 1); });
    await flush();
    expect(api.updateCarouselSlides).toHaveBeenCalledTimes(1);
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(api.updateCarouselSlides).toHaveBeenCalledTimes(2);
    expect(fake.slides).toHaveLength(5);
    expectStoredPairsMatch();
  });

  it('N1: the open editor stays on the slide the user was editing', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    // Deleting B moved the editor to the next slide, C.
    expect(headline().value).toBe('HC');
    await flush();
    expect(headline().value).toBe('HC');
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(headline().value).toBe('HC');
  });

  it('MF1 (M1c): an added slide keeps its copy when an insert just before it fails', async () => {
    fake.slides[1].text = ''; // B was added in the editor
    render(<Parent />);
    await flush();
    failNextSave(variant);
    act(() => { filmstripProps.onInsert(1); }); // a blank slide before B; the save fails
    await flush();
    expect(api.updateCarouselSlides).toHaveBeenCalledTimes(1);
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(recipeHeadlines()).toEqual(['HA', 'HB', 'HC', 'HD']);
  });

  it('N2: one toast says the slide list changed, and the size pick adds none', async () => {
    render(<Parent />);
    await flush();
    failNextSave(variant);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    serverBack();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    const messages = vi.mocked(showErrorToast).mock.calls.map((c) => String(c[0]));
    expect(messages.filter((m) => /back to the last saved version/.test(m))).toHaveLength(1);
    // Read back: that one toast is the failure. Unreadable: the failure toast, then the list toast.
    expect(messages).toHaveLength(variant === 'read back' ? 1 : 2);
  });
});

describe('P1: Post now after a failed delete', () => {
  it('sends one override per stored slide, in the stored order (no slide twice)', async () => {
    render(<Parent />);
    await flush();
    failNextSave('read back');
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect(scheduleFanout).toHaveBeenCalledTimes(1);
    const sent = scheduleFanout.mock.calls[0][0];
    expect(sent.finalization_recipe.slide_overrides.map((o: { structured?: { headline?: string } }) => o.structured?.headline))
      .toEqual(['HA', 'HB', 'HC', 'HD']);
    expect(sent.media_urls).toEqual(['A', 'B', 'C', 'D'].map((k) => `https://x/${k}-small.png`));
  });

  it('when the server was unreadable, the first Post now checks it, sends nothing and says why; the next one sends', async () => {
    render(<Parent />);
    await flush();
    failNextSave('unreadable');
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    // Still unreadable: nothing is sent.
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      'Could not check your slides with the server, so nothing was sent. Try again in a moment.',
    );
    serverBack();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    // Read now: the refused delete came back, which the user has not seen yet.
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(
      'Your slides changed while this waited, so nothing was sent. Check them, then try again.',
    );
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']);
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect(scheduleFanout).toHaveBeenCalledTimes(1);
    expect(
      scheduleFanout.mock.calls[0][0].finalization_recipe.slide_overrides.map(
        (o: { structured?: { headline?: string } }) => o.structured?.headline,
      ),
    ).toEqual(['HA', 'HB', 'HC', 'HD']);
  });
});

describe('P3: the size answer is lost', () => {
  it('after the server saved: the editor reads the size back and keeps the new-size images', async () => {
    render(<Parent />);
    await flush();
    fake.loseSizeAnswer = 'after-save';
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(radio('Large')).toHaveAttribute('aria-checked', 'true');
    expect(showErrorToast).not.toHaveBeenCalled();
    expect(postProps.getMediaUrls()).toEqual(['A', 'B', 'C', 'D'].map((k) => `https://x/${k}-large.png`));
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expectStoredPairsMatch();
  });

  it('before the server saved: the pick goes back and says so', async () => {
    render(<Parent />);
    await flush();
    fake.loseSizeAnswer = 'before-save';
    fireEvent.click(radio('Large'));
    await flush();
    expect(radio('Small')).toHaveAttribute('aria-checked', 'true');
    expect(showErrorToast).toHaveBeenCalledTimes(1);
    expect(postProps.getMediaUrls()).toEqual(['A', 'B', 'C', 'D'].map((k) => `https://x/${k}-small.png`));
  });

  it('after the server saved, with the read-back failing too: Post now reads it first and sends the new size', async () => {
    render(<Parent />);
    await flush();
    fake.loseSizeAnswer = 'after-save';
    fake.failReads = 1;
    fireEvent.click(radio('Large'));
    await flush();
    expect(showErrorToast).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect(scheduleFanout).toHaveBeenCalledTimes(1);
    expect(scheduleFanout.mock.calls[0][0].media_urls).toEqual(
      ['A', 'B', 'C', 'D'].map((k) => `https://x/${k}-large.png`),
    );
    expect(radio('Large')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('slide identity beyond the size pick', () => {
  it('a reorder whose answer was lost after the server saved is kept, with no error', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    act(() => { filmstripProps.onReorder(0, 2); });
    type('typed A'); // A is the active slide, now third
    await flush();
    expect(showErrorToast).not.toHaveBeenCalled();
    expect(shown()).toEqual(['HB', 'HC', 'typed A', 'HD']);
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'typed A', 'HD']);
  });

  it('a restyle saves text still waiting on its debounce first, so the restyled slide keeps it', async () => {
    render(<Parent />);
    await flush();
    select(2);
    type('typed C');
    fireEvent.click(screen.getByText('Quote Card'));
    fireEvent.click(screen.getByText('Apply Style'));
    await flush();
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']);
    expect(shown()).toEqual(['HA', 'HB', 'typed C', 'HD']);
  });

  it('after a delete that saved, a size pick does not wipe text still waiting to save', async () => {
    render(<Parent />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush(); // saved: the server has A, C, D
    select(1);
    type('typed C');
    fireEvent.click(radio('Large'));
    await tick(10); // the page re-read three slides; the typed text still waits on its debounce
    expect(headline().value).toBe('typed C');
    await flush();
    await flush();
    expect(shown()).toEqual(['HA', 'typed C', 'HD']);
    expect(headlines(fake.slides)).toEqual(['HA', 'typed C', 'HD']);
    expect(recipeHeadlines()).toEqual(['HA', 'typed C', 'HD']);
  });

  it('reopening after a delete that saved starts from the server, so Post now sends its three slides', async () => {
    render(<Parent />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    act(() => page.setOpen(false));
    act(() => page.setOpen(true));
    await flush();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect(scheduleFanout).toHaveBeenCalledTimes(1);
    expect(
      scheduleFanout.mock.calls[0][0].finalization_recipe.slide_overrides.map(
        (o: { structured?: { headline?: string } }) => o.structured?.headline,
      ),
    ).toEqual(['HA', 'HC', 'HD']);
  });
});
