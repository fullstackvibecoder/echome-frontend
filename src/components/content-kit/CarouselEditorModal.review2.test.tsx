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
  type FakeSlide,
} from './__tests__/carouselFakeServer';

// The whole-branch review of fix wave 1 (00498384) found these. Each test is
// the review's scenario, run against the stateful fake server:
// R1: a size render that lands after the client's 180 s timeout (MF-B).
// R2: a slide-list save that landed, whose answer AND read-back were lost (MF-A).
// FU3: a slide-list save whose answer was lost, that commits after the read-back.
// R3: the "My Image" restyle after typed text was saved; the backend's compose
//     answer carries no `structured` (MF-C).
// R4: a keystroke between a reset's state update and React's render (follow-up 2).
// R5: another writer changes the slide count while typed text waits (follow-up 1).
// FU5: text typed while a restyle runs.
// Fold guard: a size answer is folded by position only when the editor's list
// is the server's and nothing moved while it rendered.
//
// The re-review of fix wave 2 (ddaed63c) found the rest (fix wave 3, at the end):
// MF-1: a close with typing still waiting, after the page caught up on a lost
//       save that landed.
// W3-FU1: typing saved between the read-back and a late commit, which reverts it.
// W3-FU2: a record that never settles makes every write read first.
// W3-FU3: a reopen judged the page against the list from before the lost save.
// W3-FU5: another writer's size went out in the same Post now.
// W3-FU6: while a size pick is in doubt, the page's size never reached the control.
// W3-FU7: a restyle or Prepare answer that carries the size left a size pick in doubt.
// W3-nit: the records outlived a change of kit.
// Found on the way: another writer's count change while a lost save is watched,
// then the save commits late.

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
vi.mock('./PhotoPicker', async () => {
  const R = await import('react');
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    PhotoPicker: (p: any) =>
      R.createElement('button', { 'data-testid': 'photo-picker', onClick: () => p.onSelect('https://x/photo.png') }, 'pick'),
  };
});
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

/** The kit page. Tests can re-read the server (refresh) and close or open the editor. */
const page: { setOpen: (open: boolean) => void; refresh: () => void } = { setOpen: () => {}, refresh: () => {} };

function Parent() {
  const [slides, setSlides] = React.useState<FakeSlide[]>(() => clone(fake.slides));
  const [size, setSize] = React.useState<string>(fake.size);
  const [open, setOpenState] = React.useState(false);
  React.useEffect(() => {
    page.setOpen = setOpenState;
    page.refresh = () => {
      setSlides(clone(fake.slides));
      setSize(fake.size);
    };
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

const radio = (name: string) => screen.getByRole('radio', { name });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const flush = () => tick(5000);
const headline = () => screen.getByPlaceholderText('Main headline') as HTMLTextAreaElement;
const select = (i: number) => act(() => { filmstripProps.onSelect(i); });
const type = (value: string) => fireEvent.change(headline(), { target: { value } });
const headlines = (slides: FakeSlide[]) => slides.map((s) => s.structured?.headline);
const sentHeadlines = (call: number) =>
  scheduleFanout.mock.calls[call][0].finalization_recipe.slide_overrides.map(
    (o: { structured?: { headline?: string } }) => o.structured?.headline,
  );
/** Each image the editor would send: the slide it belongs to and its size. */
const media = () => postProps.getMediaUrls().map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`);
const stored = () => fake.slides.map((s) => `${keyOfUrl(s.publicUrl)}-${sizeOfUrl(s.publicUrl)}`);
function shown(): string[] {
  const out: string[] = [];
  for (let k = 0; k < filmstripProps.slides.length; k++) {
    select(k);
    out.push(headline().value);
  }
  return out;
}
/** Post now; if the gate refused once (the list changed while it waited), click again. */
async function postNow() {
  const before = scheduleFanout.mock.calls.length;
  fireEvent.click(screen.getByText('Post now'));
  await flush();
  if (scheduleFanout.mock.calls.length === before) {
    fireEvent.click(screen.getByText('Post now'));
    await flush();
  }
  expect(scheduleFanout.mock.calls.length).toBe(before + 1);
  return scheduleFanout.mock.calls.length - 1;
}
const toasts = () => [
  ...vi.mocked(toast).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(toast.success).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(toast.error).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(showErrorToast).mock.calls.map((c) => String((c[0] as Error)?.message ?? c[0])),
];
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** The backend's compose-only answer has no `structured` (carousel-edit-service.ts:340-347). */
let beFaithfulCompose = true;

beforeEach(() => {
  vi.useFakeTimers();
  postProps = {};
  filmstripProps = {};
  beFaithfulCompose = true;
  seedFake();
  api.updateCarouselSlides.mockReset().mockImplementation(fakeRoutes.updateCarouselSlides);
  api.updateSlide.mockReset().mockImplementation(fakeRoutes.updateSlide);
  api.setSecondLineSize.mockReset().mockImplementation(fakeRoutes.setSecondLineSize);
  api.get.mockReset().mockImplementation(fakeRoutes.get);
  api.regenerateCarousel.mockReset().mockImplementation(async (k: string, o: { composeOnly?: boolean }) => {
    const res = await fakeRoutes.regenerateCarousel(k, o as never);
    if (!beFaithfulCompose && o.composeOnly) {
      // The old fake: the compose answer carried `structured` from the store.
      res.data.carousel.slides = res.data.carousel.slides.map((s, i) => ({ ...s, structured: clone(fake.slides[i].structured) }));
    }
    return res;
  });
  scheduleFanout.mockReset().mockResolvedValue({ success: true, data: { failures: [] } });
  downloadImage.mockReset().mockResolvedValue(undefined);
  vi.mocked(showErrorToast).mockClear();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const timeoutError = (ms = 180000) =>
  Object.assign(new Error(`timeout of ${ms}ms exceeded`), { isAxiosError: true, code: 'ECONNABORTED' });

/** The size PATCH times out on the client; the server keeps rendering and saves `landAfterMs` later. */
function sizeLandsLate(landAfterMs = 3000) {
  api.setSecondLineSize.mockImplementationOnce(async (_k: string, size: 'small' | 'medium' | 'large') => {
    setTimeout(() => {
      void fakeRoutes.setSecondLineSize('kit1', size);
    }, landAfterMs);
    throw timeoutError();
  });
}

describe('R1: a size render that lands after the 180 s client timeout', () => {
  it('R1a: the next slide-list save stores images at the stored size', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate();
    fireEvent.click(radio('Large'));
    await tick(10); // gave up, read the server back (still small): the pick goes back
    expect(radio('Small')).toHaveAttribute('aria-checked', 'true');
    await flush(); // the server's render lands
    expect(fake.size).toBe('large');
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(fake.slides).toHaveLength(5);
    // Every stored image must be at the stored size.
    expect(fake.slides.filter((s) => s.publicUrl).map((s) => `${keyOfUrl(s.publicUrl)}-${sizeOfUrl(s.publicUrl)}`)).toEqual(
      ['A', 'B', 'C', 'D'].map((k) => `${k}-${fake.size}`),
    );
    expect(radio('Large')).toHaveAttribute('aria-checked', 'true');
  });

  it('R1b: Post now sends what the server holds, and the control moves to it with a toast', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect(fake.size).toBe('large');
    const call = await postNow();
    const sent = scheduleFanout.mock.calls[call][0];
    expect({
      control: radio('Large').getAttribute('aria-checked'),
      media: sent.media_urls.map((u: string) => sizeOfUrl(u)),
    }).toEqual({ control: 'true', media: ['large', 'large', 'large', 'large'] });
    expect(toasts()).toContain('The text size change to Large finished after all, so the slides now show it.');
  });

  it('R1c: Download (no edits) downloads the stored images at the stored size', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    fireEvent.click(screen.getByTitle('Download all 4 slides'));
    await flush();
    expect(downloadImage.mock.calls.map((c) => sizeOfUrl(String(c[0])))).toEqual(['large', 'large', 'large', 'large']);
  });

  it('R1d: a render that never lands leaves the editor at the stored size, and a later slide-list save clears the doubt', async () => {
    render(<Parent />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError();
    });
    fireEvent.click(radio('Large'));
    await flush();
    expect(radio('Small')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(fake.slides).toHaveLength(5);
    expect(stored().slice(0, 4)).toEqual(['A-small', 'B-small', 'C-small', 'D-small']);
    // The doubt is gone: a send needs no read first.
    const reads = fake.reads;
    await postNow();
    expect(fake.reads).toBe(reads);
  });
});

describe('R2: a slide-list save that landed, whose answer and read-back were both lost', () => {
  it('R2a (reorder): each slide keeps its own copy, none twice, none lost', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true; // the server saves, the answer never arrives
    fake.failReads = 50; // and the read-back fails too (the network is down)
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    type('typed A'); // A is the open slide
    await flush();
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'typed A', 'HD']); // it landed
    fake.failReads = 0; // the network is back
    const call = await postNow();
    expect({
      sent: sentHeadlines(call),
      shown: shown(),
      server: headlines(fake.slides),
    }).toEqual({
      sent: ['HB', 'HC', 'typed A', 'HD'],
      shown: ['HB', 'HC', 'typed A', 'HD'],
      server: ['HB', 'HC', 'typed A', 'HD'],
    });
    expect(media()).toEqual(['B-small', 'C-small', 'A-small', 'D-small']);
  });

  it.each([
    ['the page already shows the landed list', true],
    ['the page still shows the old list', false],
  ])('R2f (the editor is closed and reopened before a read settles it; %s): typing stays on its slide', async (_label, pageCaughtUp) => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await flush();
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']); // it landed
    fake.failReads = 0;
    if (pageCaughtUp) act(() => page.refresh()); // the page re-read the kit meanwhile
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    const atC = shown().indexOf('HC');
    select(atC);
    type('typed C');
    await flush();
    const call = await postNow();
    expect({ shown: shown(), server: headlines(fake.slides), sent: sentHeadlines(call) }).toEqual({
      shown: ['HB', 'typed C', 'HA', 'HD'],
      server: ['HB', 'typed C', 'HA', 'HD'],
      sent: ['HB', 'typed C', 'HA', 'HD'],
    });
    expect(media()).toEqual(['B-small', 'C-small', 'A-small', 'D-small']);
  });

  it('R2b (delete): text typed after the failure stays on its slide', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    await flush();
    expect(headlines(fake.slides)).toEqual(['HA', 'HC', 'HD']); // it landed
    select(1);
    expect(headline().value).toBe('HC');
    type('typed C'); // cannot be saved while the server is unreadable
    await flush();
    fake.failReads = 0;
    const call = await postNow();
    expect({
      sent: sentHeadlines(call),
      shown: shown(),
      server: headlines(fake.slides),
    }).toEqual({
      sent: ['HA', 'typed C', 'HD'],
      shown: ['HA', 'typed C', 'HD'],
      server: ['HA', 'typed C', 'HD'],
    });
  });

  it('R2c (reorder, then a size pick reads the server): same', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    act(() => { filmstripProps.onReorder(0, 2); });
    type('typed A');
    await flush();
    fake.failReads = 0;
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect({ shown: shown(), server: headlines(fake.slides), media: media(), stored: stored() }).toEqual({
      shown: ['HB', 'HC', 'typed A', 'HD'],
      server: ['HB', 'HC', 'typed A', 'HD'],
      media: ['B-large', 'C-large', 'A-large', 'D-large'],
      stored: ['B-large', 'C-large', 'A-large', 'D-large'],
    });
  });

  it('R2d (it did not land): the editor goes back to the saved slides, typed text kept, and says so', async () => {
    render(<Parent />);
    await flush();
    api.updateCarouselSlides.mockImplementationOnce(async () => {
      throw timeoutError(15000); // never reached the server
    });
    fake.failReads = 50;
    act(() => { filmstripProps.onReorder(0, 2); });
    type('typed A');
    await flush();
    expect(toasts()).toContain('Could not confirm your slide change was saved. The editor will check before it saves or sends anything else.');
    fake.failReads = 0;
    const call = await postNow();
    expect({ sent: sentHeadlines(call), shown: shown(), server: headlines(fake.slides) }).toEqual({
      sent: ['typed A', 'HB', 'HC', 'HD'],
      shown: ['typed A', 'HB', 'HC', 'HD'],
      server: ['typed A', 'HB', 'HC', 'HD'],
    });
    expect(toasts()).toContain('Your slides changed while this waited, so nothing was sent. Check them, then try again.');
  });

  it('R2e (neither): another writer changed the list meanwhile, so the editor reloads the saved slides and says so', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    act(() => { filmstripProps.onReorder(0, 2); });
    type('typed A');
    await flush();
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'typed A', 'HD']); // it landed
    // Claude (MCP) or a second tab rewrites slide 1 while the network is down.
    fake.slides[0] = { ...fake.slides[0], structured: { headline: 'Hother', body: 'bother' }, text: 'other' };
    fake.failReads = 0;
    const call = await postNow();
    expect({ sent: sentHeadlines(call), shown: shown(), server: headlines(fake.slides) }).toEqual({
      sent: ['Hother', 'HC', 'typed A', 'HD'],
      shown: ['Hother', 'HC', 'typed A', 'HD'],
      server: ['Hother', 'HC', 'typed A', 'HD'],
    });
    expect(toasts()).toContain(
      'This carousel was changed somewhere else, so the editor now shows the saved slides and nothing was sent. Check them, then try again.',
    );
  });
});

/** The save reaches the server, the client gives up at 15 s, and the server commits `afterMs` later. */
function saveCommitsLate(afterMs = 2000) {
  api.updateCarouselSlides.mockImplementationOnce(async (k: string, payload: FakeSlide[]) => {
    setTimeout(() => {
      void fakeRoutes.updateCarouselSlides(k, payload);
    }, afterMs);
    throw timeoutError(15000);
  });
}

describe('FU3: a slide-list save whose answer is lost, that commits after the read-back', () => {
  it('the next field save finds the landed list and saves onto the right slide', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate();
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the answer is lost; the read-back still shows the old order
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'HC', 'HD']);
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']); // the editor went back
    await flush(); // the save commits after all
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    select(0); // A, as the editor shows it
    expect(headline().value).toBe('HA');
    type('typed A');
    await flush();
    expect({ shown: shown(), server: headlines(fake.slides), media: media() }).toEqual({
      shown: ['HB', 'HC', 'typed A', 'HD'],
      server: ['HB', 'HC', 'typed A', 'HD'],
      media: ['B-small', 'C-small', 'A-small', 'D-small'],
    });
    expect(toasts()).toContain('Your slide change was saved after all, so the editor now shows it.');
    const call = await postNow();
    expect(sentHeadlines(call)).toEqual(['HB', 'HC', 'typed A', 'HD']);
  });

  it('a size pick after the late commit folds nothing by position', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate();
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400);
    await flush();
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect({ shown: shown(), media: media(), stored: stored() }).toEqual({
      shown: ['HB', 'HC', 'HA', 'HD'],
      media: ['B-large', 'C-large', 'A-large', 'D-large'],
      stored: ['B-large', 'C-large', 'A-large', 'D-large'],
    });
  });

  it('a save that commits while a size renders is still found (the answer is judged too)', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(1000);
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400); // the read-back shows the old order
    // A size pick whose render takes 2 s: the late commit lands while it renders.
    api.setSecondLineSize.mockImplementationOnce(async (k: string, size: 'small' | 'medium' | 'large') => {
      await new Promise((r) => setTimeout(r, 2000));
      return fakeRoutes.setSecondLineSize(k, size);
    });
    fireEvent.click(radio('Large'));
    await flush();
    await flush();
    expect({ shown: shown(), media: media(), stored: stored() }).toEqual({
      shown: ['HB', 'HC', 'HA', 'HD'],
      media: ['B-large', 'C-large', 'A-large', 'D-large'],
      stored: ['B-large', 'C-large', 'A-large', 'D-large'],
    });
  });

  it('a lost save that commits after the editor reloaded another writer\'s list is loaded as it is, with the reload toast', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(3000);
    act(() => { filmstripProps.onReorder(0, 2); });
    // Another writer changes B before the read-back: it shows neither list.
    fake.slides[1] = { ...fake.slides[1], structured: { ...fake.slides[1].structured, headline: 'Hother' } };
    await tick(400);
    expect(shown()).toEqual(['HA', 'Hother', 'HC', 'HD']); // reloaded, with new ids
    await tick(3000); // the old save commits over it
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    select(0);
    type('typed A'); // on the list the editor shows, which the server no longer has
    await flush();
    expect({ shown: shown(), server: headlines(fake.slides) }).toEqual({
      shown: ['HB', 'HC', 'HA', 'HD'],
      server: ['HB', 'HC', 'HA', 'HD'],
    });
    // Not "saved after all": the editor reloaded since, so that typing could not be placed.
    expect(vi.mocked(toast.success).mock.calls.map((c) => String(c[0]))).not.toContain(
      'Your slide change was saved after all, so the editor now shows it.',
    );
    expect(toasts().filter((m) => /changed somewhere else, so the editor now shows the saved slides/.test(m))).toHaveLength(2);
  });

  it('a lost save that commits after a reopen showed another writer\'s order is loaded as it is, with the reload toast', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(5000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the read-back shows the old order: the editor went back
    // Another writer swaps C and D; the page re-reads, and the editor is reopened.
    fake.slides = [fake.slides[0], fake.slides[1], fake.slides[3], fake.slides[2]].map((s, i) => ({ ...s, slideNumber: i + 1 }));
    act(() => page.refresh());
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    expect(shown()).toEqual(['HA', 'HB', 'HD', 'HC']);
    await tick(5000); // the old save commits over it
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    select(2);
    type('typed D');
    await flush();
    // Its slide ids are not the ones the reopened editor uses: no typing lands on another slide.
    expect({ shown: shown(), server: headlines(fake.slides) }).toEqual({
      shown: ['HB', 'HC', 'HA', 'HD'],
      server: ['HB', 'HC', 'HA', 'HD'],
    });
    expect(toasts().some((m) => /changed somewhere else, so the editor now shows the saved slides/.test(m))).toBe(true);
  });

  it('a slide added after the late commit was made on the old order: the editor shows the landed list and says the add was not saved', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate();
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400); // the editor went back to A, B, C, D
    await flush(); // the save commits after all
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect({ shown: shown(), server: headlines(fake.slides), media: media() }).toEqual({
      shown: ['HB', 'HC', 'HA', 'HD'],
      server: ['HB', 'HC', 'HA', 'HD'],
      media: ['B-small', 'C-small', 'A-small', 'D-small'],
    });
    expect(toasts()).toContain(
      'An earlier slide change was saved after all, so the editor now shows it. Your last slide change was not saved. Try it again.',
    );
    // Done again, it saves on the landed list.
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD', '']);
    expect(shown()).toEqual(['HB', 'HC', 'HA', 'HD', '']);
  });
});

describe('R3: photo ("My Image") restyle after typed text was saved', () => {
  it.each([true, false])('the restyled editor and Post now keep the typed text (BE-faithful compose: %s)', async (faithful) => {
    beFaithfulCompose = faithful;
    render(<Parent />);
    await flush();
    select(2);
    type('typed C');
    await flush(); // saved, and the rebake composed
    expect(fake.slides[2].structured?.headline).toBe('typed C');
    fireEvent.click(screen.getByText('My Image'));
    const pickers = screen.getAllByTestId('photo-picker');
    fireEvent.click(pickers[pickers.length - 1]);
    fireEvent.click(screen.getByText('Apply Style'));
    await flush();
    expect(api.regenerateCarousel.mock.calls.some((c) => (c[1] as { slideOverrides?: unknown[] }).slideOverrides?.length === 4 && (c[1] as { composeOnly?: boolean }).composeOnly)).toBe(true);
    const call = await postNow();
    expect({ shown: shown(), sent: sentHeadlines(call) }).toEqual({
      shown: ['HA', 'HB', 'typed C', 'HD'],
      sent: ['HA', 'HB', 'typed C', 'HD'],
    });
  });
});

describe('R4: a keystroke between a reset and its render', () => {
  it('typing on the open slide right as a failed delete resets the list stays on that slide', async () => {
    render(<Parent />);
    await flush();
    fake.failStructural = [conflict()];
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' })); // local A, C, D; open slide C
    expect(headline().value).toBe('HC');
    const box = headline();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400); // the save fails; the server's list is read back and taken
      fireEvent.change(box, { target: { value: 'typed C' } }); // a keystroke before React re-rendered
    });
    await flush();
    expect({ shown: shown(), server: headlines(fake.slides) }).toEqual({
      shown: ['HA', 'HB', 'typed C', 'HD'],
      server: ['HA', 'HB', 'typed C', 'HD'],
    });
  });
});

describe('R5: another writer changes the count while typed text waits', () => {
  it('the typed text is saved or kept, or a toast says it was not', async () => {
    render(<Parent />);
    await flush();
    select(2);
    type('typed C'); // waiting on its 600 ms debounce
    // Claude (MCP) or a second tab deletes slide 4; the page re-reads the kit.
    fake.slides = fake.slides.slice(0, 3);
    act(() => page.refresh());
    await flush();
    const kept = shown()[2] === 'typed C' || fake.slides[2].structured?.headline === 'typed C';
    expect({ kept, toasts: toasts().length > 0 }).not.toEqual({ kept: false, toasts: false });
    // Whatever happened, the editor shows the server's slides and sends them.
    const call = await postNow();
    expect(sentHeadlines(call)).toEqual(headlines(fake.slides));
    expect(shown()).toEqual(headlines(fake.slides));
  });

  it('a page re-read that is older than the editor\'s own save changes nothing', async () => {
    render(<Parent />);
    await flush();
    const staleProps = clone(fake.slides);
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(fake.slides).toHaveLength(5);
    // A re-read that started before the save landed answers with 4 slides.
    act(() => {
      const keep = fake.slides;
      fake.slides = staleProps;
      page.refresh();
      fake.slides = keep;
    });
    await flush();
    expect(filmstripProps.slides).toHaveLength(5);
    expect(toasts()).not.toContain('This carousel was changed somewhere else, so the editor now shows the saved slides.');
  });
});

describe('another writer changes the size while the editor is open', () => {
  it('the page re-read shows the new size: the editor reads the server and takes its images too, and Post now sends them', async () => {
    render(<Parent />);
    await flush();
    select(2);
    type('typed C');
    await flush(); // saved
    // Another writer (another tab, or the MCP tool) renders Large.
    await act(async () => { await fakeRoutes.setSecondLineSize('kit1', 'large'); });
    act(() => page.refresh()); // the page re-reads the kit
    await flush();
    expect(radio('Large')).toHaveAttribute('aria-checked', 'true');
    expect(toasts()).toContain('The text size was changed somewhere else, so the slides now show Large.');
    expect({ shown: shown(), media: media() }).toEqual({
      shown: ['HA', 'HB', 'typed C', 'HD'],
      media: ['A-large', 'B-large', 'C-large', 'D-large'],
    });
    const call = await postNow();
    expect(sentHeadlines(call)).toEqual(['HA', 'HB', 'typed C', 'HD']);
    expect(
      scheduleFanout.mock.calls[call][0].media_urls.map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`),
    ).toEqual(['A-large', 'B-large', 'C-large', 'D-large']);
  });
});

describe('FU5: typing while a restyle runs', () => {
  it('is never taken and then dropped: either it is refused with a note, or it is kept and saved', async () => {
    render(<Parent />);
    await flush();
    const rebuild = deferred();
    api.regenerateCarousel.mockImplementationOnce(async (k: string, o: never) => {
      await rebuild.promise;
      return fakeRoutes.regenerateCarousel(k, o);
    });
    select(2);
    fireEvent.click(screen.getByText('Quote Card'));
    fireEvent.click(screen.getByText('Apply Style'));
    await tick(10); // the style editor checked the slides; the rebuild is in flight
    type('typed C');
    const accepted = headline().value === 'typed C';
    const noted = !!screen.queryByText('Changing the style. You can edit again when it finishes.');
    rebuild.resolve();
    await flush();
    select(2);
    const kept = headline().value === 'typed C' && fake.slides[2].structured?.headline === 'typed C';
    expect({ accepted, ok: accepted ? kept : noted }).toEqual({ accepted, ok: true });
    // After the restyle, typing works again and is saved.
    type('typed C again');
    await flush();
    expect(fake.slides[2].structured?.headline).toBe('typed C again');
  });
});

describe('fold guard: a size answer is folded by position only onto the server\'s own list', () => {
  it('failed reorder, server still unreadable, then a size pick: the answer is taken by identity', async () => {
    render(<Parent />);
    await flush();
    fake.failStructural = [conflict()];
    fake.failReads = 1000;
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third, refused
    type('typed A');
    await flush();
    fireEvent.click(radio('Medium'));
    await flush();
    await flush();
    expect({ shown: shown(), media: media(), server: headlines(fake.slides), stored: stored() }).toEqual({
      shown: ['typed A', 'HB', 'HC', 'HD'],
      media: ['A-medium', 'B-medium', 'C-medium', 'D-medium'],
      server: ['typed A', 'HB', 'HC', 'HD'],
      stored: ['A-medium', 'B-medium', 'C-medium', 'D-medium'],
    });
  });

  it('the list moved while the size rendered (a reopen took the page\'s newer list): the server is read instead', async () => {
    render(<Parent />);
    await flush();
    const answer = deferred<unknown>();
    api.setSecondLineSize.mockImplementationOnce(async (k: string, size: 'small' | 'medium' | 'large') => {
      const res = await fakeRoutes.setSecondLineSize(k, size); // rendered now, in today's order
      await answer.promise;
      return res;
    });
    fireEvent.click(radio('Large'));
    await tick(10);
    // Another writer swaps A and B; the user closes and reopens the editor on the page's re-read.
    fake.slides = [fake.slides[1], fake.slides[0], fake.slides[2], fake.slides[3]].map((s, i) => ({ ...s, slideNumber: i + 1 }));
    act(() => page.refresh());
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    answer.resolve(undefined);
    await flush();
    expect({ shown: shown(), media: media() }).toEqual({
      shown: ['HB', 'HA', 'HC', 'HD'],
      media: ['B-large', 'A-large', 'C-large', 'D-large'],
    });
  });
});

// ---------------------------------------------------------------------------
// Fix wave 3: what the re-review of fix wave 2 (ddaed63c) found.

/** Each stored slide's headline, keyed by the slide its image belongs to. */
const byKey = () => Object.fromEntries(fake.slides.map((s) => [keyOfUrl(s.publicUrl), s.structured?.headline]));
/** The size the control shows. */
const checkedSize = () => ['Small', 'Medium', 'Large'].find((n) => radio(n).getAttribute('aria-checked') === 'true');
function clearToasts() {
  vi.mocked(showErrorToast).mockClear();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
}

describe('MF-1: a close with typing still waiting, after the page caught up on a lost save that landed', () => {
  it('T1b (reorder): the typing stays on its slide', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third; A is the open slide
    await flush();
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']); // it landed
    fake.failReads = 0;
    act(() => page.refresh()); // the page re-read the kit meanwhile (an SSE event, say)
    type('typed A');
    act(() => page.setOpen(false)); // closed within the 600 ms debounce
    await flush();
    expect(byKey()).toEqual({ A: 'typed A', B: 'HB', C: 'HC', D: 'HD' });
  });

  it('T1d (delete): the typing is saved, not dropped', async () => {
    render(<Parent />);
    await flush();
    select(0);
    fake.loseStructuralAnswer = true;
    fake.failReads = 50;
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' })); // B
    await flush();
    expect(headlines(fake.slides)).toEqual(['HA', 'HC', 'HD']);
    fake.failReads = 0;
    act(() => page.refresh());
    select(0);
    type('typed A');
    act(() => page.setOpen(false));
    await flush();
    expect(byKey()).toEqual({ A: 'typed A', C: 'HC', D: 'HD' });
  });

  it('B1 (a late commit lands during a photo compose, and the page re-reads after it): the typing goes to its own slide', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(2000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the read-back shows the old order
    // A photo pick on D bakes through a compose that takes 2.5 s; the commit lands during it,
    // and the page's re-read after the compose sees it.
    api.regenerateCarousel.mockImplementationOnce(async (k: string, o: never) => {
      const res = await fakeRoutes.regenerateCarousel(k, o);
      await new Promise((r) => setTimeout(r, 2500));
      return res;
    });
    select(3);
    fireEvent.click(screen.getAllByTestId('photo-picker')[0]);
    await tick(4500);
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']); // committed
    select(0);
    expect(headline().value).toBe('HA');
    type('typed A');
    act(() => page.setOpen(false)); // closed within the 600 ms debounce
    await flush();
    expect(byKey()).toEqual({ A: 'typed A', B: 'HB', C: 'HC', D: 'HD' });
  });
});

describe('W3-FU1: typing saved between the read-back and a late commit', () => {
  it('A1: the commit does not revert it: Post now sends it, and the server keeps it', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(5000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the answer is lost; the read-back shows the old order; the editor goes back
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']);
    select(2);
    type('typed C'); // the user keeps editing after the "not saved" toast
    await tick(2500);
    expect(fake.slides[2].structured?.headline).toBe('typed C'); // saved
    await tick(3000); // the old save commits, carrying C's copy from before the typing
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    const call = await postNow();
    expect({ sent: sentHeadlines(call), shown: shown(), server: headlines(fake.slides) }).toEqual({
      sent: ['HB', 'typed C', 'HA', 'HD'],
      shown: ['HB', 'typed C', 'HA', 'HD'],
      server: ['HB', 'typed C', 'HA', 'HD'],
    });
  });

  it('A2: the same on a text-box carousel, with a second slide typed after (its save reads the server first)', async () => {
    fake.slides = ['A', 'B', 'C', 'D'].map((k, i) => ({
      slideNumber: i + 1,
      text: `T${k}`,
      publicUrl: `https://x/${k}-small.png`,
      template: 'text-box',
    }));
    render(<Parent />);
    await flush();
    saveCommitsLate(5000);
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400);
    const box = () => screen.getByPlaceholderText('Slide text...') as HTMLTextAreaElement;
    select(2);
    expect(box().value).toBe('TC');
    fireEvent.change(box(), { target: { value: 'typed C' } });
    await tick(2500);
    expect(fake.slides[2].text).toBe('typed C');
    // D's save reads the server first (the save is still in doubt), so the
    // editor's copy of C is now the saved one.
    select(3);
    fireEvent.change(box(), { target: { value: 'typed D' } });
    await tick(1000);
    expect(fake.slides[3].text).toBe('typed D');
    await tick(3000); // the old save commits, with C and D as they were before the typing
    expect(fake.slides.map((s) => s.text)).toEqual(['TB', 'TC', 'TA', 'TD']);
    const call = await postNow();
    const sent = scheduleFanout.mock.calls[call][0].finalization_recipe.slide_overrides.map((o: { text: string }) => o.text);
    expect({ sent, server: fake.slides.map((s) => s.text) }).toEqual({
      sent: ['TB', 'typed C', 'TA', 'typed D'],
      server: ['TB', 'typed C', 'TA', 'typed D'],
    });
  });
});

describe('W3-FU3: a reopen judges the page against what this editor saved', () => {
  it('after typing saved on the old list, a reopen says nothing was changed elsewhere, and the late commit does not revert the typing', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(6000);
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400); // the read-back shows the old order; the editor watches for a late commit
    select(2);
    type('typed C');
    await tick(3000); // saved onto C and composed; the page re-read
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']);
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    await tick(4000); // the old save commits, with C's old copy
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    const call = await postNow();
    expect({ server: byKey().C, sent: sentHeadlines(call), said: toasts().filter((m) => /somewhere else/.test(m)) }).toEqual({
      server: 'typed C',
      sent: ['HB', 'typed C', 'HA', 'HD'],
      said: [],
    });
  });
});

describe('W3-FU2: a record that never settles stops making every write read first', () => {
  /** Type on slide `i` and let the save go out: the kit reads and field-save PATCHes that cost. */
  async function edit(i: number, value: string) {
    const reads = fake.reads;
    const patches = api.updateSlide.mock.calls.length;
    select(i);
    type(value);
    await flush();
    return { reads: fake.reads - reads, patches: api.updateSlide.mock.calls.length - patches };
  }

  it('a lost slide-list save that never reached the server: edits read first until 2 minutes after the read-back, then once more, then not', async () => {
    render(<Parent />);
    await flush();
    api.updateCarouselSlides.mockImplementationOnce(async () => {
      throw timeoutError(15000); // never reached the server
    });
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400); // the read-back (at 0.3 s) shows the old order: the editor watches for a late commit
    // The field save and the bake each read once, and the save goes out once.
    expect(await edit(1, 'typed B')).toEqual({ reads: 2, patches: 1 });
    await tick(110_000 - 5_400); // 1 min 50 s after the reorder
    expect(await edit(2, 'typed C')).toEqual({ reads: 2, patches: 1 });
    await tick(6_000); // past 2 minutes
    // The watch is over: the field save reads one last time (a commit since would
    // still be found), and that read drops the record, so the bake reads nothing.
    expect(await edit(3, 'typed D')).toEqual({ reads: 1, patches: 1 });
    const reads = fake.reads;
    const call = await postNow();
    expect({ reads: fake.reads - reads, sent: sentHeadlines(call), server: headlines(fake.slides) }).toEqual({
      reads: 0,
      sent: ['HA', 'typed B', 'typed C', 'typed D'],
      server: ['HA', 'typed B', 'typed C', 'typed D'],
    });
  });

  it('a size pick whose render never lands: edits read first until 10 minutes after the editor gave up, then once more, then not', async () => {
    render(<Parent />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError(); // the client gives up; the read-back still shows Small
    });
    fireEvent.click(radio('Large'));
    await tick(10);
    expect(checkedSize()).toBe('Small');
    expect(await edit(1, 'typed B')).toEqual({ reads: 2, patches: 1 });
    await tick(590_000 - 5_010); // 9 min 50 s after the pick
    expect(await edit(2, 'typed C')).toEqual({ reads: 2, patches: 1 });
    await tick(6_000); // past 10 minutes
    // One last read, which still shows Small: the record goes.
    expect(await edit(3, 'typed D')).toEqual({ reads: 1, patches: 1 });
    const reads = fake.reads;
    const call = await postNow();
    expect({
      reads: fake.reads - reads,
      sent: sentHeadlines(call),
      media: scheduleFanout.mock.calls[call][0].media_urls.map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`),
    }).toEqual({
      reads: 0,
      sent: ['HA', 'typed B', 'typed C', 'typed D'],
      media: ['A-small', 'B-small', 'C-small', 'D-small'],
    });
  });
});

describe('W3-FU5: Post now refuses once when it takes another writer\'s size', () => {
  it('another tab\'s size found by the read before the send: nothing is sent, one plain message, then the send goes at that size', async () => {
    render(<Parent />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError(); // never lands, so the editor reads before each send
    });
    fireEvent.click(radio('Large'));
    await flush();
    await act(async () => { await fakeRoutes.setSecondLineSize('kit1', 'medium'); }); // another tab
    clearToasts();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect({ sends: scheduleFanout.mock.calls.length, said: toasts(), control: checkedSize() }).toEqual({
      sends: 0,
      said: ['The text size was changed somewhere else, so the slides now show Medium and nothing was sent. Check them, then try again.'],
      control: 'Medium',
    });
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect(scheduleFanout).toHaveBeenCalledTimes(1);
    expect(scheduleFanout.mock.calls[0][0].media_urls.map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`)).toEqual([
      'A-medium', 'B-medium', 'C-medium', 'D-medium',
    ]);
  });
});

describe('W3-FU6: while a size pick is in doubt, the page\'s size reaches the control', () => {
  it('the render finishes and the page re-reads: the control moves with the images, before any write', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate(3000);
    fireEvent.click(radio('Large'));
    await tick(10);
    expect(checkedSize()).toBe('Small');
    await flush(); // the render lands
    act(() => page.refresh()); // the page re-reads the kit
    await flush();
    expect({ control: checkedSize(), media: media() }).toEqual({
      control: 'Large',
      media: ['A-large', 'B-large', 'C-large', 'D-large'],
    });
    expect(toasts()).toContain('The text size change to Large finished after all, so the slides now show it.');
  });

  it('another tab\'s size while a pick is in doubt: the page re-read moves the control, with the images', async () => {
    render(<Parent />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError(); // never lands
    });
    fireEvent.click(radio('Large'));
    await flush();
    await act(async () => { await fakeRoutes.setSecondLineSize('kit1', 'medium'); }); // another tab
    act(() => page.refresh());
    await flush();
    expect({ control: checkedSize(), media: media() }).toEqual({
      control: 'Medium',
      media: ['A-medium', 'B-medium', 'C-medium', 'D-medium'],
    });
  });
});

describe('W3-FU7: a restyle or Prepare answer that carries the size settles a size pick in doubt', () => {
  // The kit page does not re-read the kit here (its re-read can be slow or
  // fail), so only the restyle or Prepare answer can settle the pick.
  const quietPage = () => ({
    open: true,
    onClose: () => {},
    slides: clone(fake.slides) as never,
    contentKitId: 'kit1',
    designPreset: 'branded-overlay',
    secondLineSize: 'small' as never,
    suggestedCaption: 'a caption',
    onCarouselUpdate: () => {},
  });

  it('the render finishes while the restyle runs: its answer moves the control, and the next edit reads nothing', async () => {
    render(<CarouselEditorModal {...quietPage()} />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError(); // the client gives up while the server still renders
    });
    fireEvent.click(radio('Large'));
    await flush();
    expect(checkedSize()).toBe('Small');
    // The restyle's slide check reads Small; the render lands before the rebuild answers.
    api.regenerateCarousel.mockImplementationOnce(async (k: string, o: never) => {
      await fakeRoutes.setSecondLineSize('kit1', 'large');
      return fakeRoutes.regenerateCarousel(k, o);
    });
    fireEvent.click(screen.getByText('Quote Card'));
    fireEvent.click(screen.getByText('Apply Style'));
    await flush();
    expect({ control: checkedSize(), media: media() }).toEqual({
      control: 'Large',
      media: ['A-large', 'B-large', 'C-large', 'D-large'],
    });
    const reads = fake.reads;
    select(1);
    type('typed B');
    await flush();
    expect({ reads: fake.reads - reads, server: headlines(fake.slides) }).toEqual({
      reads: 0,
      server: ['HA', 'typed B', 'HC', 'HD'],
    });
  });
  it('Prepare (drag positioning) answers at the size the pick asked for: the control moves, and the next edit reads nothing', async () => {
    // A mixed carousel: slide 1 is a text box (Prepare shows for it), the rest
    // are branded overlays (the size control shows for them).
    fake.slides[0] = { ...fake.slides[0], template: 'text-box', structured: undefined };
    render(<CarouselEditorModal {...quietPage()} />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError();
    });
    fireEvent.click(radio('Large'));
    await flush();
    expect(checkedSize()).toBe('Small');
    api.regenerateCarousel.mockImplementationOnce(async (k: string, o: never) => {
      await fakeRoutes.setSecondLineSize('kit1', 'large');
      return fakeRoutes.regenerateCarousel(k, o);
    });
    select(0);
    fireEvent.click(screen.getByText('Enable drag positioning'));
    await flush();
    expect({ control: checkedSize(), media: media() }).toEqual({
      control: 'Large',
      media: ['A-large', 'B-large', 'C-large', 'D-large'],
    });
    const reads = fake.reads;
    select(1);
    type('typed B');
    await flush();
    expect({ reads: fake.reads - reads, server: headlines(fake.slides) }).toEqual({
      reads: 0,
      server: [undefined, 'typed B', 'HC', 'HD'],
    });
  });
});

describe('W3-nit: a record belongs to its kit', () => {
  const props = (kit: string, size: string) => ({
    open: true,
    onClose: () => {},
    slides: clone(fake.slides) as never,
    contentKitId: kit,
    designPreset: 'branded-overlay',
    secondLineSize: size as never,
    suggestedCaption: 'a caption',
    onCarouselUpdate: () => {},
  });

  it('a size pick in doubt on one kit: the next kit\'s size reaches the control, and its edits read nothing', async () => {
    const { rerender } = render(<CarouselEditorModal {...props('kit1', 'small')} />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError();
    });
    fireEvent.click(radio('Large'));
    await flush(); // in doubt on kit1
    rerender(<CarouselEditorModal {...props('kit2', 'medium')} />);
    await flush();
    expect(checkedSize()).toBe('Medium');
    const reads = fake.reads;
    select(1);
    type('typed B');
    await flush();
    expect(fake.reads - reads).toBe(0);
  });

  it('a lost slide-list save in doubt on one kit: the next kit\'s edits read nothing', async () => {
    const { rerender } = render(<CarouselEditorModal {...props('kit1', 'small')} />);
    await flush();
    api.updateCarouselSlides.mockImplementationOnce(async () => {
      throw timeoutError(15000);
    });
    act(() => { filmstripProps.onReorder(0, 2); });
    await flush(); // in doubt on kit1
    rerender(<CarouselEditorModal {...props('kit2', 'small')} />);
    await flush();
    const reads = fake.reads;
    select(1);
    type('typed B');
    await flush();
    expect(fake.reads - reads).toBe(0);
  });
});

describe('W3, found on the way: a count change by another writer while a lost save is watched', () => {
  it('the late commit then loads as it is, with the reload toast, not "saved after all" over typing it drops', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(6000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the read-back shows the old order: the editor watches for a late commit
    // Another tab adds a slide; the editor's next read reloads the 5 slides with new ids.
    fake.slides = [
      ...fake.slides,
      { slideNumber: 5, text: 'text E', publicUrl: 'https://x/E-small.png', template: 'branded-overlay-last', structured: { headline: 'HE', body: 'bE' } },
    ];
    select(1);
    type('typed B');
    await tick(3000);
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD', 'HE']);
    await tick(3000); // the old save commits: 4 slides, B C A D
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    clearToasts();
    select(0);
    type('typed X');
    await flush();
    expect({
      savedAfterAll: toasts().filter((m) => /saved after all/.test(m)),
      reloaded: toasts().filter((m) => /changed somewhere else/.test(m)).length,
      shown: shown(),
      server: headlines(fake.slides),
    }).toEqual({ savedAfterAll: [], reloaded: 1, shown: ['HB', 'HC', 'HA', 'HD'], server: ['HB', 'HC', 'HA', 'HD'] });
  });
});
