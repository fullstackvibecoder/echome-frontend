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
  networkError,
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
//
// The re-review of fix wave 3 (15fbb3e4) found the last ones (fix wave 4, at the end):
// W4-MF-1: a rebuild refused at once (409) unlocked typing while another one ran.
// W4-MF-2: a record whose watch ended was dropped without one last read.
// W4-RS1: the reseed's half of W3-FU1 had no test.
// W4-FU3: typing during Prepare was taken, then dropped.
// W4-FU4: a reopened style editor offered Apply while a restyle still ran.
// W4-nit: a send refused for its list held back the note about the size it took.
//
// The re-check of fix wave 4 (d2872ca7) left follow-ups (fix wave 5, at the end):
// W5-FU1: a field save that could not read the server left "Saved" on the
//         label, and a close then dropped its typing.
// W5-FU2: a failed last read keeps its record (R2b, R6).
// W5-FU3: a restyle that fails gives the edit lock back (P7).
// W5-FU4: Prepare was offered while a restyle ran, and kept the old style.
//
// The re-check of fix wave 5 (b584b68e) found two must-fixes (fix wave 6, at the end):
// W6-MF-1: a read that let a slide-list change stand left typing that waited
//          for a read unsent, behind "Saved".
// W6-MF-2: "Not saved yet" stayed after the typing it was about was gone.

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

function Parent({ designPreset = 'branded-overlay' }: { designPreset?: string }) {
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
      designPreset={designPreset}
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
/**
 * Every toast shown since the test began (beforeEach clears them), grouped by
 * kind, not in the order shown. A test that needs an exact list calls
 * clearToasts() first.
 */
const toasts = () => [
  ...vi.mocked(toast).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(toast.success).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(toast.error).mock.calls.map((c) => String(c[0])),
  ...vi.mocked(showErrorToast).mock.calls.map((c) => String((c[0] as Error)?.message ?? c[0])),
];
function clearToasts() {
  vi.mocked(showErrorToast).mockClear();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
}
/** The send guard's one-time refusals: the editor now shows what changed, and the next click sends it. */
const REFUSED_ONCE = /nothing was sent\. Check them, then try again\.$/;
/**
 * Post now. The send guard may refuse the first click once, when the list or
 * the size changed while it waited: it must then have said so, and the second
 * click sends. Anything else fails here.
 */
async function postNow() {
  const before = scheduleFanout.mock.calls.length;
  const refusals = () => toasts().filter((m) => REFUSED_ONCE.test(m)).length;
  const refusedBefore = refusals();
  fireEvent.click(screen.getByText('Post now'));
  await flush();
  if (scheduleFanout.mock.calls.length === before) {
    expect(refusals(), 'a refused Post now says why').toBe(refusedBefore + 1);
    fireEvent.click(screen.getByText('Post now'));
    await flush();
  }
  expect(
    scheduleFanout.mock.calls.length,
    `Post now sends once: at the first click, or at the second after one refusal. Toasts: ${JSON.stringify(toasts())}`,
  ).toBe(before + 1);
  return scheduleFanout.mock.calls.length - 1;
}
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
  clearToasts();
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

// ---------------------------------------------------------------------------
// Fix wave 4: what the re-review of fix wave 3 (15fbb3e4) found.

const RESTYLE_NOTE = 'Changing the style. You can edit again when it finishes.';
const PREPARE_NOTE = 'Preparing drag positioning. You can edit again when it finishes.';
/** The open slide's text boxes refuse typing: a rebuild holds the edit lock. */
const locked = () => headline().readOnly;
const note = () => screen.queryByText(RESTYLE_NOTE) !== null;
function restyle(style = 'Quote Card') {
  fireEvent.click(screen.getByText(style));
  fireEvent.click(screen.getByText('Apply Style'));
}
/** While a rebuild of a kit runs, the backend refuses another one at once (carouselRegenLocks). */
const regenInProgress = () =>
  Object.assign(new Error('HTTP 409'), {
    response: { status: 409, data: { success: false, error: 'Carousel regeneration already in progress for this kit. Please wait.' } },
  });
/** The first rebuild waits for `answer`; any other while it runs is refused at once. Compose answers. */
function firstRebuildWaits(answer: Promise<void>) {
  const count = { rebuilds: 0 };
  api.regenerateCarousel.mockImplementation(async (k: string, o: { composeOnly?: boolean }) => {
    if (o.composeOnly) return fakeRoutes.regenerateCarousel(k, o as never);
    count.rebuilds += 1;
    if (count.rebuilds > 1) throw regenInProgress();
    await answer;
    return fakeRoutes.regenerateCarousel(k, o as never);
  });
  return count;
}
/** Slide 1 becomes a text box, so Prepare ("Enable drag positioning") shows on it. */
function withTextBoxFirstSlide() {
  fake.slides[0] = { ...fake.slides[0], template: 'text-box', structured: undefined };
}
const sizesStored = () => fake.slides.map((s) => sizeOfUrl(s.publicUrl) || '-');

describe('W4-MF-1: a rebuild refused at once never unlocks typing while another one runs', () => {
  // The review's test, as written. Since W4-FU4 the reopened editor's Apply is
  // disabled, so that second restyle is not even sent, and since W5-FU4 neither
  // is Prepare (the next test): no button sends a second rebuild while one
  // runs. The count stays, so a refusal that still reaches the lock cannot
  // unlock typing.
  it('L4c: closed mid-restyle, reopened, the same style applied again and refused (409): typing stays locked until the first restyle answers', async () => {
    render(<Parent />);
    await flush();
    const answer = deferred();
    let calls = 0;
    api.regenerateCarousel.mockImplementation(async (k: string, o: { composeOnly?: boolean }) => {
      if (o.composeOnly) return fakeRoutes.regenerateCarousel(k, o as never);
      calls += 1;
      if (calls === 1) {
        await answer.promise;
        return fakeRoutes.regenerateCarousel(k, o as never);
      }
      throw Object.assign(new Error('HTTP 409'), {
        response: { status: 409, data: { success: false, error: 'Carousel regeneration already in progress for this kit. Please wait.' } },
      });
    });
    restyle('Quote Card');
    await tick(500);
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    restyle('Quote Card'); // the old style still shows as current, so the same style can be applied again
    await tick(500);
    const afterRefusal = { locked: locked(), note: note() };
    select(1);
    type('typed B'); // still on its 600 ms debounce
    await tick(200);
    const typedShown = headline().value;
    answer.resolve(); // the first restyle answers
    await flush();
    select(1);
    const call = await postNow();
    expect({
      afterRefusal,
      typedShown,
      end: { shown: headline().value, server: headlines(fake.slides)[1], sent: sentHeadlines(call)[1] },
      lockedAtEnd: locked(),
    }).toEqual({
      afterRefusal: { locked: true, note: true },
      typedShown: 'HB',
      end: { shown: 'HB', server: 'HB', sent: 'HB' },
      lockedAtEnd: false,
    });
    // 15fbb3e4: afterRefusal { locked: false, note: false }, typedShown 'typed B', then 'HB' everywhere
  });

  it('Prepare pressed while a restyle runs: it is disabled (W5-FU4), nothing is sent, and typing stays locked until the restyle answers', async () => {
    withTextBoxFirstSlide();
    render(<Parent />);
    await flush();
    const answer = deferred();
    const count = firstRebuildWaits(answer.promise);
    select(0);
    restyle('Quote Card');
    await tick(500);
    fireEvent.click(screen.getByText('Enable drag positioning')); // disabled: no second rebuild
    await tick(500);
    select(1);
    const afterRefusal = { rebuilds: count.rebuilds, locked: locked(), note: note() };
    type('typed B');
    await tick(200);
    const typedShown = headline().value;
    answer.resolve(); // the restyle answers
    await flush();
    select(1);
    const call = await postNow();
    expect({
      afterRefusal,
      typedShown,
      end: { shown: headline().value, server: headlines(fake.slides)[1], sent: sentHeadlines(call)[1] },
      lockedAtEnd: locked(),
    }).toEqual({
      afterRefusal: { rebuilds: 1, locked: true, note: true },
      typedShown: 'HB',
      end: { shown: 'HB', server: 'HB', sent: 'HB' },
      lockedAtEnd: false,
    });
    // d2872ca7: 2 rebuilds (Prepare was sent, and the server refused it, 409)
  });
});

describe('W4-FU4: a reopened style editor waits for the restyle still running', () => {
  it('its Apply is disabled until the first restyle answers, so no second restyle is sent', async () => {
    render(<Parent />);
    await flush();
    const answer = deferred();
    const count = firstRebuildWaits(answer.promise);
    restyle('Quote Card');
    await tick(500);
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    const apply = () => screen.getByText('Apply Style').closest('button') as HTMLButtonElement;
    fireEvent.click(screen.getByText('Stats Card'));
    const during = apply().disabled;
    fireEvent.click(apply());
    await tick(500);
    const rebuildsDuring = count.rebuilds;
    answer.resolve();
    await flush();
    expect({ during, rebuildsDuring, after: apply().disabled }).toEqual({ during: true, rebuildsDuring: 1, after: false });
    // 15fbb3e4: during false, rebuildsDuring 2 (the second was refused with a 409)
  });
});

describe('W4-FU3: Prepare locks edits like a restyle', () => {
  it('typing while Prepare runs is refused with a note; once Prepare answers, typing saves', async () => {
    withTextBoxFirstSlide();
    render(<Parent />);
    await flush();
    const answer = deferred();
    firstRebuildWaits(answer.promise);
    select(0);
    fireEvent.click(screen.getByText('Enable drag positioning'));
    await tick(500); // its rebuild is in flight
    select(1);
    const during = { locked: locked(), note: screen.queryByText(PREPARE_NOTE) !== null };
    type('typed B');
    await tick(200);
    const typedShown = headline().value;
    answer.resolve(); // Prepare answers and reseeds every slide
    await flush();
    select(1);
    const afterAnswer = { locked: locked(), shown: headline().value, server: headlines(fake.slides)[1] };
    type('typed B again');
    await flush();
    expect({ during, typedShown, afterAnswer, saved: headlines(fake.slides)[1] }).toEqual({
      during: { locked: true, note: true },
      typedShown: 'HB',
      afterAnswer: { locked: false, shown: 'HB', server: 'HB' },
      saved: 'typed B again',
    });
    // 15fbb3e4: during { locked: false, note: false }, typedShown 'typed B', then 'HB' shown and stored: the typing was dropped
  });
});

describe('W4-MF-2: a record whose watch is over gets one last read before it is dropped', () => {
  it('W3: a lost reorder commits at 2.5 min, 30 s after its window, while the user is away; their edit at 5 min reads once and lands on A', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(150_000);
    act(() => { filmstripProps.onReorder(0, 2); });
    await tick(400);
    await tick(300_000); // the user is away; the save commits at 2.5 min
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    const reads = fake.reads;
    select(0);
    expect(headline().value).toBe('HA');
    type('typed A');
    await flush();
    expect({ reads: fake.reads - reads, server: byKey(), shown: shown() }).toEqual({
      reads: 1,
      server: { A: 'typed A', B: 'HB', C: 'HC', D: 'HD' },
      shown: ['HB', 'HC', 'typed A', 'HD'],
    });
    // 15fbb3e4: reads 0, server { A: 'HA', B: 'typed A', C: 'HC', D: 'HD' }, shown ['typed A', 'HB', 'HC', 'HD']
  });

  it('W1 (reorder, the user active): the commit lands 1 min after the window; the next edit reads once, so typing stays on its slides, before and after a reopen', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(180_000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the read-back shows the old order: the 2-minute watch starts
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']);
    select(2);
    type('typed C');
    await flush();
    expect(headlines(fake.slides)).toEqual(['HA', 'HB', 'typed C', 'HD']); // saved on C
    await tick(180_000); // the old save commits, 1 min after the watch ended
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']); // C's copy from before, new order
    select(0); // A, as the editor shows it
    expect(headline().value).toBe('HA');
    type('typed A');
    await flush();
    const call = await postNow();
    const result1 = { server: byKey(), sent: sentHeadlines(call), shown: shown() };
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.refresh());
    act(() => page.setOpen(true));
    await tick(10);
    const call2 = await postNow();
    const result2 = { shownAfterReopen: shown(), sentAfterReopen: sentHeadlines(call2) };
    expect({ ...result1, ...result2 }).toEqual({
      server: { A: 'typed A', B: 'HB', C: 'typed C', D: 'HD' },
      sent: ['HB', 'typed C', 'typed A', 'HD'],
      shown: ['HB', 'typed C', 'typed A', 'HD'],
      shownAfterReopen: ['HB', 'typed C', 'typed A', 'HD'],
      sentAfterReopen: ['HB', 'typed C', 'typed A', 'HD'],
    });
    // 15fbb3e4: A's typing stored on B; after the reopen, A's copy twice and C's typing reverted
  });

  it('W1d (delete): the commit lands after the window; the next edit reads once, so every stored slide keeps its own copy', async () => {
    render(<Parent />);
    await flush();
    select(0);
    saveCommitsLate(180_000);
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' })); // B
    await tick(400);
    expect(shown()).toEqual(['HA', 'HB', 'HC', 'HD']); // went back
    await tick(181_000);
    expect(headlines(fake.slides)).toEqual(['HA', 'HC', 'HD']);
    select(1); // B, as the editor shows it
    type('typed B');
    await flush();
    const call = await postNow();
    // The delete landed: B is gone (the typing on it is moot), and every stored slide keeps its own copy.
    expect({ server: byKey(), sent: sentHeadlines(call), shown: shown() }).toEqual({
      server: { A: 'HA', C: 'HC', D: 'HD' },
      sent: ['HA', 'HC', 'HD'],
      shown: ['HA', 'HC', 'HD'],
    });
    // 15fbb3e4: B's typing stored on C, and Post now sent 4 overrides over 3 stored slides
  });

  it('W2 (size): the render lands 1 min after its window; the next add reads once, so the images are stored and sent at the new size', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate(660_000);
    fireEvent.click(radio('Large'));
    await tick(10);
    expect(checkedSize()).toBe('Small');
    await tick(661_000);
    expect(fake.size).toBe('large');
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    const call = await postNow();
    expect({
      storedSize: fake.size,
      stored: sizesStored(),
      control: checkedSize(),
      media: scheduleFanout.mock.calls[call][0].media_urls.map((u: string) => sizeOfUrl(u)),
    }).toEqual({
      storedSize: 'large',
      stored: ['large', 'large', 'large', 'large', '-'],
      control: 'Large',
      media: ['large', 'large', 'large', 'large'],
    });
    // 15fbb3e4: Small images stored and sent under a stored size of Large, with the control on Small
  });
});

describe('W4-RS1: the reseed keeps copy a late commit wrote over, and saves it again', () => {
  it('RS1: typing saved after the read-back, the commit reverts it, the page re-reads, the editor closes: the copy is saved again', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(5000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400); // the read-back shows the old order; the editor goes back
    select(2);
    type('typed C');
    await tick(2500);
    expect(fake.slides[2].structured?.headline).toBe('typed C'); // saved
    await tick(3000); // the old save commits, with C's copy from before the typing
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    act(() => page.refresh()); // the page re-reads the kit (an SSE event, or another tab's save)
    act(() => page.setOpen(false)); // closed, nothing waiting on its debounce
    await flush();
    const serverAfterClose = byKey();
    act(() => page.refresh());
    act(() => page.setOpen(true));
    await tick(10);
    const call = await postNow();
    expect({ serverAfterClose, shown: shown(), sent: sentHeadlines(call), server: byKey() }).toEqual({
      serverAfterClose: { A: 'HA', B: 'HB', C: 'typed C', D: 'HD' },
      shown: ['HB', 'typed C', 'HA', 'HD'],
      sent: ['HB', 'typed C', 'HA', 'HD'],
      server: { A: 'HA', B: 'HB', C: 'typed C', D: 'HD' },
    });
  });
});

describe('W4-nit: a send refused for its list also says the size it took', () => {
  it('another tab renders Medium and adds a slide: Post now sends nothing, and says both', async () => {
    render(<Parent />);
    await flush();
    api.setSecondLineSize.mockImplementationOnce(async () => {
      throw timeoutError(); // never lands, so the editor reads before the send
    });
    fireEvent.click(radio('Large'));
    await flush();
    // Another tab renders Medium, then adds a slide.
    await act(async () => { await fakeRoutes.setSecondLineSize('kit1', 'medium'); });
    fake.slides = [
      ...fake.slides,
      { slideNumber: 5, text: 'text E', publicUrl: 'https://x/E-medium.png', template: 'branded-overlay-last', structured: { headline: 'HE', body: 'bE' } },
    ];
    clearToasts();
    fireEvent.click(screen.getByText('Post now'));
    await flush();
    expect({ sends: scheduleFanout.mock.calls.length, said: toasts().sort(), control: checkedSize(), shown: shown() }).toEqual({
      sends: 0,
      said: [
        'The text size was changed somewhere else, so the slides now show Medium.',
        'This carousel was changed somewhere else, so the editor now shows the saved slides and nothing was sent. Check them, then try again.',
      ],
      control: 'Medium',
      shown: ['HA', 'HB', 'HC', 'HD', 'HE'],
    });
    // 15fbb3e4: only the list refusal was said, and the control moved to Medium with no note
  });
});

// ---------------------------------------------------------------------------
// Fix wave 5: the follow-ups of the re-check of fix wave 4 (d2872ca7).

const WAITING = 'Not saved yet. The server did not answer. Keep the editor open and edit again to retry.';
/** The open slide's save label (not the size control's). */
const saveLabel = () =>
  screen.getByText(/^Slide \d+ content$/).parentElement!.querySelector('span.tabular-nums')!.textContent;
/** A slide-list save (A to third) that never reaches the server; the read-back shows the old order, and the watch starts. */
async function lostReorderNeverLands() {
  api.updateCarouselSlides.mockImplementationOnce(async () => {
    throw timeoutError(15000);
  });
  act(() => { filmstripProps.onReorder(0, 2); });
  await tick(400);
}
const http500 = () => Object.assign(new Error('HTTP 500'), { response: { status: 500, data: { success: false, error: 'boom' } } });
/** Each rebuild (not a compose) waits until the test answers or fails it, in the order they were sent. */
function rebuildsWait() {
  const gates: Array<{ answer: () => void; fail: (err: unknown) => void }> = [];
  api.regenerateCarousel.mockImplementation(async (k: string, o: { composeOnly?: boolean }) => {
    if (o.composeOnly) return fakeRoutes.regenerateCarousel(k, o as never);
    await new Promise<void>((resolve, reject) => gates.push({ answer: resolve, fail: reject }));
    return fakeRoutes.regenerateCarousel(k, o as never);
  });
  return gates;
}
const applyButton = () => screen.getByText(/Apply Style|Restyling|Current Style/).closest('button') as HTMLButtonElement;
/** The edit lock as the user sees it, on slide 2 (a headline slide). */
function lockState() {
  select(1);
  return { locked: locked(), note: note(), apply: applyButton().disabled };
}

describe('W5-FU1: a field save that cannot read the server says so, and a close keeps its typing', () => {
  it.each([
    ['inside its watch', 30_000],
    ['at the last read, after its watch', 620_000],
  ])('SR5-S2, a size pick in doubt, %s: the label says the typing is not saved yet, and the next edit saves it', async (_name, wait) => {
    render(<Parent />);
    await flush();
    sizeLandsLate(5_000_000); // never lands in this test
    fireEvent.click(radio('Large'));
    await tick(10);
    await tick(wait);
    fake.failReads = 1000; // the server cannot be read
    const patches = api.updateSlide.mock.calls.length;
    select(1);
    type('typed B');
    await flush();
    const waiting = { label: saveLabel(), patches: api.updateSlide.mock.calls.length - patches, server: headlines(fake.slides)[1] };
    fake.failReads = 0; // the server is back
    type('typed B again'); // edit again to retry
    await flush();
    expect({ waiting, label: saveLabel(), server: headlines(fake.slides)[1] }).toEqual({
      waiting: { label: WAITING, patches: 0, server: 'HB' },
      label: 'Saved',
      server: 'typed B again',
    });
    // d2872ca7: waiting.label 'Saved'
  });

  it.each([
    ['inside its watch', 30_000],
    ['at the last read, after its watch', 125_000],
  ])('SR5-S, a lost slide-list save, %s: the typing survives a close, and is saved once the server is back', async (_name, wait) => {
    render(<Parent />);
    await flush();
    await lostReorderNeverLands();
    await tick(wait);
    fake.failReads = 1000;
    clearToasts();
    select(1);
    type('typed B');
    await flush();
    const seen = { label: saveLabel(), said: toasts(), server: headlines(fake.slides)[1] };
    fake.failReads = 0; // the server is back
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.refresh());
    act(() => page.setOpen(true));
    await tick(10);
    await flush();
    select(1);
    expect({ seen, reopened: headline().value, label: saveLabel(), server: headlines(fake.slides)[1] }).toEqual({
      seen: { label: WAITING, said: [], server: 'HB' },
      reopened: 'typed B',
      label: 'Saved',
      server: 'typed B',
    });
    // d2872ca7: seen.label kept the lost save's error, and after the reopen 'HB' was shown and stored
  });

  it('SR5-S, and the page does not re-read on its own: the reopen shows the typing saved at the close, and a reorder keeps it', async () => {
    render(<Parent />);
    await flush();
    await lostReorderNeverLands();
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush();
    fake.failReads = 0; // the server is back
    act(() => page.setOpen(false)); // the save goes out, read first
    await flush();
    act(() => page.setOpen(true));
    await flush();
    const reopened = headline().value;
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third: the list goes out with every slide's copy
    await flush();
    expect({ reopened, shown: shown(), server: byKey() }).toEqual({
      reopened: 'typed B',
      shown: ['typed B', 'HC', 'HA', 'HD'],
      server: { A: 'HA', B: 'typed B', C: 'HC', D: 'HD' },
    });
    // Without the page's re-read: the reopen showed 'HB', and the reorder saved 'HB' over 'typed B'
  });

  it.each([
    ['while the editor is open', false],
    ['after a close whose try failed', true],
  ])('typing that waits for a read is tried once more when the page unmounts the editor (%s), and lands once the server is back', async (_name, closeFirst) => {
    const { unmount } = render(<Parent />);
    await flush();
    await lostReorderNeverLands();
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush();
    if (closeFirst) {
      act(() => page.setOpen(false)); // its try at the close fails: the server is still down
      await flush();
    }
    const before = headlines(fake.slides)[1];
    fake.failReads = 0; // the server is back
    unmount(); // the user leaves the kit page
    await flush();
    expect({ before, after: headlines(fake.slides)[1] }).toEqual({ before: 'HB', after: 'typed B' });
    // c2b8bdbd: after 'HB' (the unmount fired only saves on their debounce)
  });

  it.each([
    ['the server is back: the typing is saved first, and the restyle keeps it', 0, { server: 'typed B', shown: 'typed B', label: 'Saved', rebuilds: 1 }],
    ['the server is still down: the restyle is not sent, and the typing and the note stay', 1000, { server: 'HB', shown: 'typed B', label: WAITING, rebuilds: 0 }],
  ])('a style applied while typing waits for a read: %s', async (_name, failReads, expected) => {
    render(<Parent />);
    await flush();
    sizeLandsLate(5_000_000); // never lands in this test
    fireEvent.click(radio('Large'));
    await tick(10);
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush();
    expect(saveLabel()).toBe(WAITING);
    fake.failReads = failReads;
    const rebuilds = api.regenerateCarousel.mock.calls.filter((c: unknown[]) => !(c[1] as { composeOnly?: boolean })?.composeOnly).length;
    restyle('Quote Card');
    await flush();
    select(1);
    expect({
      server: headlines(fake.slides)[1],
      shown: headline().value,
      label: saveLabel(),
      rebuilds: api.regenerateCarousel.mock.calls.filter((c: unknown[]) => !(c[1] as { composeOnly?: boolean })?.composeOnly).length - rebuilds,
    }).toEqual(expected);
    // 837d2d31, server back: server and shown 'HB' (the restyle was built without the typing, and its answer dropped it), label still WAITING
  });

  it('the server is still down at the close and the reopen: the typing and the note stay; the next edit once it is back saves both slides', async () => {
    render(<Parent />);
    await flush();
    await lostReorderNeverLands();
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush();
    act(() => page.setOpen(false)); // the save is tried again: the read still fails
    await flush();
    act(() => page.refresh());
    act(() => page.setOpen(true)); // and again
    await flush();
    select(1);
    const reopened = { shown: headline().value, label: saveLabel(), server: headlines(fake.slides)[1] };
    fake.failReads = 0; // the server is back
    select(2);
    type('typed C');
    await flush();
    expect({ reopened, server: headlines(fake.slides), shown: shown() }).toEqual({
      reopened: { shown: 'typed B', label: WAITING, server: 'HB' },
      server: ['HA', 'typed B', 'typed C', 'HD'],
      shown: ['HA', 'typed B', 'typed C', 'HD'],
    });
    // d2872ca7: the label kept the lost save's error, and the close dropped the typing ('HB' shown, then stored)
  });

  it('typing that waits for a read on one kit is not carried into the next kit', async () => {
    const props = (kit: string) => ({
      open: true,
      onClose: () => {},
      slides: clone(fake.slides) as never,
      contentKitId: kit,
      designPreset: 'branded-overlay',
      secondLineSize: 'small' as never,
      suggestedCaption: 'a caption',
      onCarouselUpdate: () => {},
    });
    const { rerender } = render(<CarouselEditorModal {...props('kit1')} />);
    await flush();
    await lostReorderNeverLands();
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush(); // waits for a read, on kit1
    fake.failReads = 0;
    const patches = api.updateSlide.mock.calls.length;
    rerender(<CarouselEditorModal {...props('kit2')} />);
    await flush();
    select(1);
    expect({ shown: headline().value, patches: api.updateSlide.mock.calls.slice(patches) }).toEqual({ shown: 'HB', patches: [] });
  });

  it.each([
    [
      'its own save, once the next edit read the server',
      async () => {
        select(2);
        type('typed C'); // its read finds B's typing missing from the server, and saves it again
        await flush();
      },
    ],
    [
      'a slide-list save that landed',
      async () => {
        act(() => { filmstripProps.onReorder(0, 2); }); // A to third again: it reads, then the list goes out with B's typing
        await flush();
      },
    ],
  ])('typing that waited for a read, then went out in %s, is not saved again over a later change from another tab', async (_name, save) => {
    render(<Parent />);
    await flush();
    await lostReorderNeverLands();
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush(); // waits for a read
    fake.failReads = 0;
    await save();
    const saved = byKey().B;
    const label = saveLabel(); // nothing waits any more
    // Another tab changes B, the page re-reads the kit, and the editor closes.
    fake.slides = fake.slides.map((s) =>
      keyOfUrl(s.publicUrl) === 'B' ? { ...s, structured: { ...s.structured, headline: 'other B' } } : s,
    );
    act(() => page.refresh());
    act(() => page.setOpen(false));
    await flush();
    expect({ saved, label, afterClose: byKey().B }).toEqual({ saved: 'typed B', label: 'Saved', afterClose: 'other B' });
    // 77ae14bf, the slide-list save: label still WAITING after the save that carried the typing
  });
});

describe('W5-FU2: a failed last read keeps its record', () => {
  it('R2b: the commit landed after the window, and the last read failed: the next read still finds it, and the typing lands on its own slides', async () => {
    render(<Parent />);
    await flush();
    saveCommitsLate(150_000);
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third
    await tick(400);
    await tick(160_000); // commits at 2.5 min (after the 2 min watch)
    expect(headlines(fake.slides)).toEqual(['HB', 'HC', 'HA', 'HD']);
    fake.failReads = 1000;
    select(0); // A, as the editor shows it
    type('typed A');
    await flush();
    const afterFail = { server: byKey() };
    fake.failReads = 0;
    select(1); // B, as the editor still shows it
    type('typed B');
    await flush();
    expect({ afterFail, server: byKey(), shown: shown() }).toEqual({
      afterFail: { server: { A: 'HA', B: 'HB', C: 'HC', D: 'HD' } },
      server: { A: 'typed A', B: 'typed B', C: 'HC', D: 'HD' },
      shown: ['typed B', 'HC', 'typed A', 'HD'],
    });
  });

  it('R6: a size record whose last read fails stays; the next read shows the render landed: the control moves and the images are Large', async () => {
    render(<Parent />);
    await flush();
    sizeLandsLate(660_000); // lands 1 min after its 10 min watch
    fireEvent.click(radio('Large'));
    await tick(10);
    await tick(661_000);
    expect(fake.size).toBe('large');
    fake.failReads = 1000;
    select(1);
    type('typed B');
    await flush();
    const afterFail = { control: checkedSize() };
    fake.failReads = 0;
    clearToasts();
    select(2);
    type('typed C');
    await flush();
    const call = await postNow();
    expect({
      afterFail,
      control: checkedSize(),
      said: toasts().filter((m) => !/^Queued for/.test(m)),
      media: scheduleFanout.mock.calls[call][0].media_urls.map((u: string) => sizeOfUrl(u)),
      server: headlines(fake.slides),
    }).toEqual({
      afterFail: { control: 'Small' },
      control: 'Large',
      said: ['The text size change to Large finished after all, so the slides now show it.'],
      media: ['large', 'large', 'large', 'large'],
      server: ['HA', 'typed B', 'typed C', 'HD'],
    });
  });
});

describe('W5-FU3: a restyle that fails gives the edit lock back', () => {
  it('P7: a restyle runs, the editor closes and reopens, then the restyle fails (500): Apply and typing come back', async () => {
    render(<Parent />);
    await flush();
    const gates = rebuildsWait();
    restyle('Quote Card');
    await tick(500);
    act(() => page.setOpen(false));
    await tick(10);
    act(() => page.setOpen(true));
    await tick(10);
    fireEvent.click(screen.getByText('Stats Card'));
    const reopened = lockState();
    gates[0].fail(http500());
    await flush();
    const after = lockState();
    type('typed B');
    await flush();
    expect({ reopened, after, saved: headlines(fake.slides)[1] }).toEqual({
      reopened: { locked: true, note: true, apply: true },
      after: { locked: false, note: false, apply: false },
      saved: 'typed B',
    });
  });
});

describe('W5-FU4: Prepare waits for a restyle, and takes the style its answer carries', () => {
  it('SR5-O: Prepare is disabled while a restyle runs, so it cannot rebuild with the old style; Post now sends the style the server holds', async () => {
    withTextBoxFirstSlide();
    render(<Parent />);
    await flush();
    const gates = rebuildsWait();
    select(0);
    restyle('Quote Card');
    await tick(500);
    select(0);
    const prepare = screen.getByText('Enable drag positioning').closest('button') as HTMLButtonElement;
    const disabled = prepare.disabled;
    fireEvent.click(prepare);
    await tick(500);
    const rebuilds = gates.length;
    gates[0].answer(); // the restyle answers
    await flush();
    gates[1]?.answer(); // a Prepare sent meanwhile would answer now
    await flush();
    const call = await postNow();
    expect({
      disabled,
      rebuilds,
      sentPreset: scheduleFanout.mock.calls[call][0].finalization_recipe.design_preset,
      serverPreset: fake.preset,
    }).toEqual({ disabled: true, rebuilds: 1, sentPreset: 'quote-card', serverPreset: 'quote-card' });
    // d2872ca7: Prepare enabled and sent (2 rebuilds); Post now sent 'quote-card' over a carousel stored as 'branded-overlay'
  });

  it('Prepare on a kit stored as "auto": the editor takes the style the server resolved, so a reorder and Post now use it', async () => {
    withTextBoxFirstSlide();
    render(<Parent designPreset="auto" />);
    await flush();
    select(0);
    fireEvent.click(screen.getByText('Enable drag positioning'));
    await flush();
    act(() => { filmstripProps.onReorder(0, 2); }); // the editor derives each slide's template from its style
    await flush();
    const call = await postNow();
    expect({
      server: fake.preset,
      shownTemplates: filmstripProps.slides.map((s: { template?: string }) => s.template),
      sent: scheduleFanout.mock.calls[call][0].finalization_recipe.design_preset,
    }).toEqual({
      server: 'branded-overlay',
      shownTemplates: ['branded-overlay-cover', 'branded-overlay-body', 'branded-overlay-body', 'branded-overlay-last'],
      sent: 'branded-overlay',
    });
    // d2872ca7: the reordered slides showed as 'tweet-style', and Post now sent 'auto'
  });
});

// ---------------------------------------------------------------------------
// Fix wave 6: the two must-fixes of the re-check of fix wave 5 (b584b68e).

/** Another tab's fifth slide. */
const slideE = (): FakeSlide => ({
  slideNumber: 5,
  text: 'text E',
  publicUrl: 'https://x/E-small.png',
  template: 'branded-overlay-last',
  structured: { headline: 'HE', body: 'bE' },
});

describe('W6-MF-1: a read that lets a slide-list change stand also sends typing that waited for a read', () => {
  it('L1: a reorder landed with its answer lost, unread; B waits; the server is back; typing on C saves C, and B too', async () => {
    render(<Parent />);
    await flush();
    fake.loseStructuralAnswer = true; // the reorder lands, its answer is lost
    fake.failReads = 1000; // and nothing can be read
    act(() => { filmstripProps.onReorder(0, 2); }); // A to third: [B, C, A, D]
    await flush();
    select(0); // B
    type('typed B');
    await flush();
    const waiting = { label: saveLabel(), server: byKey().B };
    fake.failReads = 0; // the server is back
    select(1); // C
    type('typed C'); // its read finds the reorder landed, so the change stands
    await flush();
    await flush();
    select(0);
    expect({ waiting, label: saveLabel(), shownB: headline().value, server: byKey() }).toEqual({
      waiting: { label: WAITING, server: 'HB' },
      label: 'Saved',
      shownB: 'typed B',
      server: { A: 'HA', B: 'typed B', C: 'typed C', D: 'HD' },
    });
    // b584b68e: the label said 'Saved', and the server kept 'HB' (only the editor held B's typing)
  });

  it('L1o: the same through an outage that fails field saves too; a close and a reopen then show what the server holds', async () => {
    render(<Parent />);
    await flush();
    let outage = true;
    api.updateSlide.mockImplementation(async (k: string, n: number, p: never) => {
      if (outage) throw networkError();
      return fakeRoutes.updateSlide(k, n, p);
    });
    fake.loseStructuralAnswer = true;
    fake.failReads = 1000;
    act(() => { filmstripProps.onReorder(0, 2); });
    await flush();
    select(0);
    type('typed B');
    await flush();
    const waiting = { label: saveLabel(), server: byKey().B };
    outage = false; // the server is back
    fake.failReads = 0;
    select(1);
    type('typed C');
    await flush();
    await flush();
    select(0);
    const afterC = { label: saveLabel(), shownB: headline().value, serverB: byKey().B };
    act(() => page.setOpen(false));
    await flush();
    act(() => page.setOpen(true));
    await flush();
    expect({ waiting, afterC, server: byKey(), shown: shown() }).toEqual({
      waiting: { label: WAITING, server: 'HB' },
      afterC: { label: 'Saved', shownB: 'typed B', serverB: 'typed B' },
      server: { A: 'HA', B: 'typed B', C: 'typed C', D: 'HD' },
      shown: ['typed B', 'typed C', 'HA', 'HD'],
    });
    // b584b68e: afterC.serverB 'HB' behind 'Saved' (the close then saved B)
  });
});

describe('W6-MF-2: "Not saved yet" goes with the typing it is about', () => {
  it('L2: B waits; another tab adds a slide; the server is back; typing on C reloads the list: B\'s typing is gone, and so is its note', async () => {
    render(<Parent />);
    await flush();
    fake.failReads = 1000;
    await lostReorderNeverLands(); // unread: the editor shows [B, C, A, D]
    await flush();
    select(0); // B
    type('typed B');
    await flush();
    const waiting = saveLabel();
    fake.slides = [...fake.slides, slideE()]; // another tab adds a slide
    fake.failReads = 0; // the server is back
    clearToasts();
    select(1); // C
    type('typed C');
    await flush();
    await flush();
    expect({ waiting, label: saveLabel(), said: toasts(), shown: shown() }).toEqual({
      waiting: WAITING,
      label: 'Saved',
      said: ['This carousel was changed somewhere else, so the editor now shows the saved slides.'],
      shown: ['HA', 'HB', 'HC', 'HD', 'HE'],
    });
    // b584b68e: label WAITING under the reload toast
  });

  it('L3: B waits on one kit; the editor moves to the next kit: no note there', async () => {
    const props = (kit: string) => ({
      open: true,
      onClose: () => {},
      slides: clone(fake.slides) as never,
      contentKitId: kit,
      designPreset: 'branded-overlay',
      secondLineSize: 'small' as never,
      suggestedCaption: 'a caption',
      onCarouselUpdate: () => {},
    });
    const { rerender } = render(<CarouselEditorModal {...props('kit1')} />);
    await flush();
    fake.failReads = 1000;
    await lostReorderNeverLands();
    await flush();
    select(0);
    type('typed B');
    await flush(); // waits for a read, on kit1
    const waiting = saveLabel();
    fake.failReads = 0;
    rerender(<CarouselEditorModal {...props('kit2')} />);
    await flush();
    select(1);
    expect({ waiting, label: saveLabel() }).toEqual({ waiting: WAITING, label: 'Saved' });
    // b584b68e: label WAITING on kit2, where nothing waits
  });

  it('L4: a lost insert that never landed, unread; typing on the new slide waits; the server is back; a restyle reads and the slide goes: its note goes too', async () => {
    render(<Parent />);
    await flush();
    fake.failReads = 1000;
    api.updateCarouselSlides.mockImplementationOnce(async () => {
      throw timeoutError(15000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    select(4); // the new slide
    type('typed X');
    await flush();
    const waiting = saveLabel();
    fake.failReads = 0; // the server is back
    clearToasts();
    restyle('Quote Card'); // it sends the waiting typing first, and that save's read finds the insert never landed
    await flush();
    select(1);
    expect({ waiting, label: saveLabel(), said: toasts(), count: filmstripProps.slides.length }).toEqual({
      waiting: WAITING,
      label: 'Saved',
      said: [
        'Your slides changed while this waited, so the style was not changed. Check them, then try again.',
        'Your last slide change was not saved, so the slides are back to the last saved version.',
      ],
      count: 4,
    });
    // b584b68e: label WAITING under the toast that says the slides went back
  });

  it('a close takes the page\'s list, whose count another tab changed, while typing waits: that typing went with the old list, so its note goes', async () => {
    render(<Parent />);
    await flush();
    fake.failStructural = [conflict()]; // the reorder is refused
    fake.failReads = 1000; // and its read-back fails: the editor has not read the server
    act(() => { filmstripProps.onReorder(0, 2); });
    await flush();
    select(0); // B, as the editor shows it
    type('typed B');
    await flush(); // its save cannot read: it waits
    const waiting = saveLabel();
    fake.slides = [...fake.slides, slideE()]; // another tab adds a slide
    act(() => page.refresh()); // the page re-reads; the editor's own read of it fails
    await flush();
    fake.failReads = 0; // the server is back
    act(() => page.setOpen(false)); // the close takes the page's list, with new ids: B's try finds no slide
    await flush();
    act(() => page.setOpen(true));
    await flush();
    select(1);
    expect({ waiting, label: saveLabel(), shown: shown(), server: headlines(fake.slides) }).toEqual({
      waiting: WAITING,
      label: 'Saved',
      shown: ['HA', 'HB', 'HC', 'HD', 'HE'],
      server: ['HA', 'HB', 'HC', 'HD', 'HE'],
    });
    // b584b68e: label WAITING on the page's list, where B's typing is gone
  });
});
