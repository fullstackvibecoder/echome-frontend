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

// Sync matrix for the carousel editor. Rows put the editor in a state (in sync,
// or after a failed insert, delete, reorder, or a size answer lost after the
// server saved), with or without text typed but not yet saved. Columns are what
// the user does next. Every cell checks the invariant on what the editor ends
// up holding and on what it sends: the editor's slides are the server's slides
// at the server's size, typed text sits on the slide it was typed on (never by
// text or slide number), and Post now, Schedule, Download and the next slide-list
// save carry exactly that: one entry per stored slide, each slide's own image
// and copy, no slide twice, no empty slide the user did not make, no typed text
// dropped.
//
// Failed rows run twice: 'read back' (the editor reads the server right after
// the failure) and 'unreadable' (that read fails too; the server is readable
// again just before the column's action). A 'lands late' row's write reaches
// the server after the editor read it back. A send in an 'unreadable' or
// 'lands late' row may first refuse, with a toast, because the slide list
// changed under the user; the cell then checks the toast and does it again.
// 'read back' rows never refuse. No cell is impossible, so none is skipped.
//
// Rows whose write may have landed (no answer): 'lost answer, landed' (the
// save landed and its answer was lost), 'lost answer, lands late' (it commits
// 2 s after the read-back showed the old list), and 'size in doubt' (a size
// render that finishes 3 s after the client gave up at its 180 s timeout).
// Every cell checks each image's size against the stored size, and the size
// control against it too.
//
// After the row's step and after the column's, every cell checks the server
// against the row's expected list (each slide once, in order, the right
// count), and the editor's list for each slide once and the right count. The
// row 'lost answer, never lands (same plain text)' gives every slide the same
// plain text, so only the structured copy tells two lists apart. The column
// 'close with typing waiting' types and closes the editor within the 600 ms
// debounce, then reopens it.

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

/** The kit page. Tests can close and reopen the editor. */
const page: { setOpen: (open: boolean) => void } = { setOpen: () => {} };

/** The kit page: mounted closed, opened, and re-reads the server on every reported change. */
function Parent() {
  const [slides, setSlides] = React.useState<FakeSlide[]>(() => clone(fake.slides));
  const [size, setSize] = React.useState<string>(fake.size);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    page.setOpen = setOpen;
    void Promise.resolve().then(() => setOpen(true));
  }, []);
  return (
    <CarouselEditorModal
      open={open}
      onClose={() => setOpen(false)}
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

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const flush = () => tick(5000);
const select = (i: number) => act(() => { filmstripProps.onSelect(i); });
const type = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Main headline'), { target: { value } });

/** What the editor shows for each slide, in order. */
function shown(): string[] {
  const out: string[] = [];
  for (let k = 0; k < filmstripProps.slides.length; k++) {
    select(k);
    out.push((screen.getByPlaceholderText('Main headline') as HTMLTextAreaElement).value);
  }
  return out;
}
function selectByCopy(copy: string) {
  const at = shown().indexOf(copy);
  expect(at).toBeGreaterThanOrEqual(0);
  select(at);
}

type Variant = 'read back' | 'unreadable' | 'lands late';
/** `keys`: the slides the server must hold, in order (the column may change it). */
type Ctx = { variant: Variant; typed: Map<string, string>; keys: string[] };

// ---------- rows ----------

type Row = {
  name: string;
  variants: Variant[];
  /** The slides the server holds after the row, in order. */
  keys: string[];
  /** The slides the editor shows after the row, when not `keys` (it holds a change the server refused or lacks). */
  editorKeys?: Partial<Record<Variant, string[]>>;
  /** Changes the stored carousel before the editor opens. */
  before?: () => void;
  /** Puts the editor in the row's state. Typing happens right after the op, before its answer. */
  setup: (ctx: Ctx, typedOn: boolean) => void;
  /** Time for the server to finish what it was still doing, before the column runs. */
  settle?: number;
  /** The op's own save carries text typed right after it (it goes out 300 ms later). */
  typedRidesInSave?: boolean;
};

const timeoutError = (ms: number) =>
  Object.assign(new Error(`timeout of ${ms}ms exceeded`), { isAxiosError: true, code: 'ECONNABORTED' });

function failNext(ctx: Ctx) {
  fake.failStructural = [conflict()];
  if (ctx.variant === 'unreadable') fake.failReads = 50;
}
function typeOn(ctx: Ctx, localIndex: number, key: string) {
  select(localIndex);
  expect((screen.getByPlaceholderText('Main headline') as HTMLTextAreaElement).value).toBe(`H${key}`);
  type(`typed ${key}`);
  ctx.typed.set(key, `typed ${key}`);
}

const ROWS: Row[] = [
  {
    name: 'synced',
    variants: ['read back'],
    keys: ['A', 'B', 'C', 'D'],
    setup: (ctx, typedOn) => {
      if (typedOn) typeOn(ctx, 2, 'C');
    },
  },
  {
    name: 'failed insert',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    editorKeys: { unreadable: ['A', '', 'B', 'C', 'D'] },
    setup: (ctx, typedOn) => {
      failNext(ctx);
      act(() => { filmstripProps.onInsert(1); }); // a blank slide before B
      if (typedOn) typeOn(ctx, 2, 'B'); // B moved from 2nd to 3rd
    },
  },
  {
    name: 'failed delete',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    editorKeys: { unreadable: ['A', 'C', 'D'] },
    setup: (ctx, typedOn) => {
      failNext(ctx);
      fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
      if (typedOn) typeOn(ctx, 1, 'C'); // C moved from 3rd to 2nd
    },
  },
  {
    name: 'failed reorder',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    editorKeys: { unreadable: ['B', 'C', 'A', 'D'] },
    setup: (ctx, typedOn) => {
      failNext(ctx);
      act(() => { filmstripProps.onReorder(0, 2); }); // A moved to 3rd
      if (typedOn) typeOn(ctx, 2, 'A');
    },
  },
  {
    name: 'lost size response',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    setup: (ctx, typedOn) => {
      if (typedOn) typeOn(ctx, 2, 'C');
      fake.loseSizeAnswer = 'after-save';
      if (ctx.variant === 'unreadable') fake.failReads = 50;
      fireEvent.click(screen.getByRole('radio', { name: 'Large' }));
    },
  },
  {
    name: 'lost answer, landed',
    variants: ['read back', 'unreadable'],
    keys: ['B', 'C', 'A', 'D'],
    typedRidesInSave: true,
    setup: (ctx, typedOn) => {
      fake.loseStructuralAnswer = true; // saved, then the answer is lost
      if (ctx.variant === 'unreadable') fake.failReads = 50;
      act(() => { filmstripProps.onReorder(0, 2); }); // A moved to 3rd
      if (typedOn) typeOn(ctx, 2, 'A');
    },
  },
  {
    name: 'lost answer, lands late',
    variants: ['lands late'],
    keys: ['B', 'C', 'A', 'D'],
    // The editor went back to the list from before it, and has not read since the commit.
    editorKeys: { 'lands late': ['A', 'B', 'C', 'D'] },
    setup: (ctx, typedOn) => {
      // The client gives up at 15 s; the server commits 2 s after the read-back.
      api.updateCarouselSlides.mockImplementationOnce(async (k: string, payload: FakeSlide[]) => {
        setTimeout(() => {
          void fakeRoutes.updateCarouselSlides(k, payload);
        }, 2000);
        throw timeoutError(15000);
      });
      act(() => { filmstripProps.onReorder(0, 2); }); // A moved to 3rd
      if (typedOn) typeOn(ctx, 2, 'A');
    },
    settle: 2500,
  },
  {
    name: 'size in doubt',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    setup: (ctx, typedOn) => {
      if (typedOn) typeOn(ctx, 2, 'C');
      // The client gives up at 180 s; the server's render finishes 3 s later.
      api.setSecondLineSize.mockImplementationOnce(async (k: string, size: 'small' | 'medium' | 'large') => {
        setTimeout(() => {
          void fakeRoutes.setSecondLineSize(k, size);
        }, 3000);
        throw timeoutError(180000);
      });
      if (ctx.variant === 'unreadable') fake.failReads = 50;
      fireEvent.click(screen.getByRole('radio', { name: 'Large' }));
    },
    settle: 3500,
  },
  {
    // Every slide has the same plain text, so only the structured copy tells
    // the list sent from the list before it.
    name: 'lost answer, never lands (same plain text)',
    variants: ['read back', 'unreadable'],
    keys: ['A', 'B', 'C', 'D'],
    editorKeys: { unreadable: ['B', 'C', 'A', 'D'] },
    before: () => {
      for (const s of fake.slides) s.text = '';
    },
    setup: (ctx, typedOn) => {
      api.updateCarouselSlides.mockImplementationOnce(async () => {
        throw timeoutError(15000); // never reached the server
      });
      if (ctx.variant === 'unreadable') fake.failReads = 50;
      act(() => { filmstripProps.onReorder(0, 2); }); // A moved to 3rd
      if (typedOn) typeOn(ctx, 2, 'A');
    },
  },
];

// ---------- the invariant ----------

/** The copy slide `s` must carry: what the user typed on it, else its stored copy. */
function expectedCopy(ctx: Ctx, s: FakeSlide) {
  const key = keyOfUrl(s.publicUrl);
  return ctx.typed.get(key) ?? (key ? `H${key}` : '');
}

/** The slide each of the editor's slides is, in order (`''` for one added in the editor). */
const editorKeys = (): string[] => filmstripProps.slides.map((s: { publicUrl?: string }) => keyOfUrl(s.publicUrl ?? ''));
const SIZE_NAME: Record<string, string> = { small: 'Small', medium: 'Medium', large: 'Large' };

/** The server holds the expected list: each slide once, in order, the right count. */
function expectServerList(ctx: Ctx) {
  expect(fake.slides.map((s) => keyOfUrl(s.publicUrl))).toEqual(ctx.keys);
}

/** The editor shows `keys`: each slide once, the right count. */
function expectEditorKeys(keys: string[]) {
  const shownKeys = editorKeys();
  const named = shownKeys.filter(Boolean);
  expect(new Set(named).size).toBe(named.length);
  expect(shownKeys).toEqual(keys);
}

/** The editor holds the server's list, each slide with its own copy, and the server kept every typed text. */
function expectEditorIsServer(ctx: Ctx) {
  const server = fake.slides;
  expectServerList(ctx);
  expectEditorKeys(ctx.keys);
  expect(postProps.getMediaUrls().map((u: string) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`)).toEqual(
    server.filter((s) => s.publicUrl).map((s) => `${keyOfUrl(s.publicUrl)}-${fake.size}`),
  );
  // The size control shows the size the images are drawn at.
  const control = screen.queryByRole('radio', { name: SIZE_NAME[fake.size] });
  if (control) expect(`${SIZE_NAME[fake.size]}: ${control.getAttribute('aria-checked')}`).toBe(`${SIZE_NAME[fake.size]}: true`);
  expect(shown()).toEqual(server.map((s) => expectedCopy(ctx, s)));
  expectServerPairs(ctx);
}

/** Every stored slide: its image is its own, at the stored size, and its copy is its own (typed text saved). */
function expectServerPairs(ctx: Ctx) {
  for (const s of fake.slides) {
    const key = keyOfUrl(s.publicUrl);
    expect(`${key}: ${s.structured?.headline ?? ''}`).toBe(`${key}: ${expectedCopy(ctx, s)}`);
    if (s.publicUrl) expect(sizeOfUrl(s.publicUrl)).toBe(fake.size);
    const composed = copyOfUrl(s.publicUrl);
    if (composed !== null) expect(`${key}: ${keyOfCopy(composed)}`).toBe(`${key}: ${key}`);
  }
}

/** What a send carried: one entry per stored slide, in order, each slide's own image and copy. */
function expectSendIsServer(
  ctx: Ctx,
  sent: { media_urls: string[]; finalization_recipe: { slide_overrides: Array<{ structured?: { headline?: string } }> } },
) {
  const server = fake.slides;
  const overrides = sent.finalization_recipe.slide_overrides;
  expect(overrides.map((o) => o.structured?.headline ?? '')).toEqual(server.map((s) => expectedCopy(ctx, s)));
  expect(sent.media_urls.map((u) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`)).toEqual(
    server.filter((s) => s.publicUrl).map((s) => `${keyOfUrl(s.publicUrl)}-${fake.size}`),
  );
}

const REFUSED = [
  'Your slides changed while this waited, so nothing was sent. Check them, then try again.',
  'Your slides changed while this waited, so nothing was downloaded. Check them, then try again.',
  'Your slides changed while this waited, so the style was not changed. Check them, then try again.',
];
/** A refusal said why: the slide list changed under the user ('unreadable' and 'lands late' rows only). */
function expectRefusalToast(ctx: Ctx) {
  expect(['unreadable', 'lands late']).toContain(ctx.variant);
  const said = [
    ...vi.mocked(toast.error).mock.calls.map((c) => String(c[0])),
    ...vi.mocked(showErrorToast).mock.calls.map((c) => String((c[0] as Error)?.message ?? c[0])),
  ];
  expect(said.some((m) => REFUSED.includes(m))).toBe(true);
}

// ---------- columns ----------

type Column = { name: string; run: (ctx: Ctx) => Promise<void> };

/** Does `act`; if it was refused (no call to `spy`), checks the toast and does it once more. */
async function doOrRetry(ctx: Ctx, spy: { mock: { calls: unknown[] } }, act: () => void) {
  const before = spy.mock.calls.length;
  act();
  await flush();
  if (spy.mock.calls.length === before) {
    expectRefusalToast(ctx);
    act();
    await flush();
  }
  expect(spy.mock.calls.length).toBe(before + 1);
}

const COLUMNS: Column[] = [
  {
    name: 'size pick',
    run: async (ctx) => {
      fireEvent.click(screen.getByRole('radio', { name: 'Medium' }));
      await flush();
      await flush();
      expect(fake.size).toBe('medium');
      expect(screen.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true');
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'restyle',
    run: async (ctx) => {
      fireEvent.click(screen.getByText('Quote Card'));
      const rebuilds = { mock: { get calls() { return api.regenerateCarousel.mock.calls.filter((c) => !(c[1] as { composeOnly?: boolean }).composeOnly); } } };
      await doOrRetry(ctx, rebuilds, () => fireEvent.click(screen.getByText('Apply Style')));
      expect(fake.preset).toBe('quote-card');
      expectEditorIsServer(ctx);
    },
  },
  {
    // A photo restyle goes through compose-only, whose answer carries no `structured`.
    name: 'My Image',
    run: async (ctx) => {
      fireEvent.click(screen.getByText('My Image'));
      const pickers = screen.getAllByTestId('photo-picker');
      fireEvent.click(pickers[pickers.length - 1]); // the style editor's picker
      const photoRestyles = {
        mock: {
          get calls() {
            return api.regenerateCarousel.mock.calls.filter((c) => {
              const o = c[1] as { composeOnly?: boolean; slideOverrides?: Array<{ backgroundImageUrl?: string }> };
              return o.composeOnly && o.slideOverrides?.[0]?.backgroundImageUrl === 'https://x/photo.png';
            });
          },
        },
      };
      await doOrRetry(ctx, photoRestyles, () => fireEvent.click(screen.getByText('Apply Style')));
      // Its overrides paired with the server's slides: the photo goes on the first and last.
      const sent = photoRestyles.mock.calls.at(-1)![1] as { slideOverrides: Array<{ backgroundImageUrl?: string }> };
      expect(sent.slideOverrides).toHaveLength(fake.slides.length);
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'typed edit',
    run: async (ctx) => {
      selectByCopy(ctx.typed.get('D') ?? 'HD');
      type('typed2 D');
      ctx.typed.set('D', 'typed2 D');
      await flush();
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'Post now',
    run: async (ctx) => {
      await doOrRetry(ctx, scheduleFanout, () => fireEvent.click(screen.getByText('Post now')));
      expectSendIsServer(ctx, scheduleFanout.mock.calls.at(-1)![0]);
      await flush();
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'Schedule',
    run: async (ctx) => {
      fireEvent.click(screen.getByText('Schedule'));
      const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
      await doOrRetry(ctx, scheduleFanout, () => fireEvent.click(screen.getByText('Confirm schedule')));
      expectSendIsServer(ctx, scheduleFanout.mock.calls.at(-1)![0]);
      await flush();
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'Download',
    run: async (ctx) => {
      const before = downloadImage.mock.calls.length;
      const batches = { mock: { get calls() { return downloadImage.mock.calls.length > before ? [1] : []; } } };
      await doOrRetry(ctx, batches, () => fireEvent.click(screen.getByTitle(/^Download all \d+ slides$/)));
      const urls = downloadImage.mock.calls.slice(before).map((c) => String(c[0]));
      const server = fake.slides;
      expect(urls.map((u) => `${keyOfUrl(u)}-${sizeOfUrl(u)}`)).toEqual(
        server.map((s) => `${keyOfUrl(s.publicUrl)}-${fake.size}`),
      );
      // A composed file shows the copy its slide must carry.
      urls.forEach((u, i) => {
        const copy = copyOfUrl(u);
        if (copy !== null) expect(copy).toBe(expectedCopy(ctx, server[i]));
      });
      expectEditorIsServer(ctx);
    },
  },
  {
    name: 'next slide-list save',
    run: async (ctx) => {
      const count = fake.slides.length;
      const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
      add();
      await flush();
      if (fake.slides.length === count) {
        // Refused: the editor read the server first and showed its list instead.
        expect(['unreadable', 'lands late']).toContain(ctx.variant);
        const said = vi.mocked(showErrorToast).mock.calls.map((c) => String(c[0]));
        if (ctx.variant === 'lands late') {
          expect(said).toContain(
            'An earlier slide change was saved after all, so the editor now shows it. Your last slide change was not saved. Try it again.',
          );
        } else {
          // After a failed save ('... Try again.'), or a lost one that never landed.
          expect(said.filter((m) => /not saved, so the slides are back to the last saved version/.test(m))).not.toEqual([]);
        }
        add();
        await flush();
      }
      expect(fake.slides).toHaveLength(count + 1);
      ctx.keys = [...ctx.keys, ''];
      // The added slide: blank, with no other slide's image (a later bake may compose its own).
      expect(keyOfUrl(fake.slides.at(-1)!.publicUrl)).toBe('');
      expect(fake.slides.at(-1)!.structured?.headline ?? '').toBe('');
      const payload = api.updateCarouselSlides.mock.calls.at(-1)![1] as FakeSlide[];
      expect(payload.map((s) => `${keyOfUrl(s.publicUrl)}: ${s.structured?.headline ?? ''}`)).toEqual(
        fake.slides.map((s) => `${keyOfUrl(s.publicUrl)}: ${expectedCopy(ctx, s)}`),
      );
      expectEditorIsServer(ctx);
    },
  },
  {
    // Typing still waiting on its debounce when the editor closes goes out as
    // typed, onto its own slide; a reopen shows the server's slides.
    name: 'close with typing waiting',
    run: async (ctx) => {
      selectByCopy(ctx.typed.get('D') ?? 'HD');
      type('typed2 D');
      ctx.typed.set('D', 'typed2 D');
      act(() => page.setOpen(false)); // within the 600 ms debounce
      await flush();
      expectServerList(ctx);
      expectServerPairs(ctx);
      act(() => page.setOpen(true));
      await flush();
      expectEditorIsServer(ctx);
    },
  },
];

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

const CASES = ROWS.flatMap((row) =>
  row.variants.flatMap((variant) =>
    [false, true].map((typedOn) => ({
      label: `${row.name}${row.variants.length > 1 ? ` (${variant})` : ''}${typedOn ? ', typed but unsaved' : ''}`,
      row,
      variant,
      typedOn,
    })),
  ),
);

describe.each(CASES)('sync matrix: $label', ({ row, variant, typedOn }) => {
  it.each(COLUMNS)('then $name', async (column) => {
    const ctx: Ctx = { variant, typed: new Map(), keys: [...row.keys] };
    row.before?.();
    render(<Parent />);
    await flush();
    row.setup(ctx, typedOn);
    // The failure (or lost answer) is handled; typed text is not saved yet.
    await tick(400);
    if (typedOn && !row.typedRidesInSave) {
      const key = [...ctx.typed.keys()][0];
      const onServer = fake.slides.find((s) => keyOfUrl(s.publicUrl) === key);
      expect(onServer?.structured?.headline).toBe(`H${key}`);
    }
    fake.failReads = 0; // the server can be read again
    if (row.settle) await tick(row.settle); // a late commit or render lands
    expectServerList(ctx);
    expectEditorKeys(row.editorKeys?.[variant] ?? row.keys);
    await column.run(ctx);
  });
});

// While the server stays unreadable after a failed save, the editor cannot know
// which slide sits where on the server, so nothing keyed by position goes out.
// A size pick still works: its answer is the server's full list.
describe('sync matrix: failed delete, server still unreadable', () => {
  async function setup(ctx: Ctx) {
    render(<Parent />);
    await flush();
    fake.failStructural = [conflict()];
    fake.failReads = 1000;
    fireEvent.click(screen.getByRole('button', { name: 'Delete slide 2' }));
    typeOn(ctx, 1, 'C');
    await flush();
  }
  const failedCheck = (outcome: string) =>
    `Could not check your slides with the server, so ${outcome}. Try again in a moment.`;

  it('then size pick: the answer brings back the server list, typed text kept and saved', async () => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    fireEvent.click(screen.getByRole('radio', { name: 'Medium' }));
    await flush();
    await flush();
    expectEditorIsServer(ctx);
  });

  it('then typed edit: nothing is saved by position, the text stays in the editor', async () => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    type('typed again C');
    await flush();
    expect(api.updateSlide).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText('Main headline') as HTMLTextAreaElement).value).toBe('typed again C');
  });

  it.each([
    ['Post now', () => fireEvent.click(screen.getByText('Post now')), 'nothing was sent'],
    [
      'Schedule',
      () => {
        fireEvent.click(screen.getByText('Schedule'));
        const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
        fireEvent.click(screen.getByText('Confirm schedule'));
      },
      'nothing was sent',
    ],
  ])('then %s: nothing is sent, and the toast says why', async (_name, run, outcome) => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    run();
    await flush();
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(failedCheck(outcome));
  });

  it('then Download: nothing is downloaded, and the toast says why', async () => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    fireEvent.click(screen.getByTitle(/^Download all \d+ slides$/));
    await flush();
    expect(downloadImage).not.toHaveBeenCalled();
    // A plain sentence, like Post now's (no "Error downloading carousel" title).
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(failedCheck('nothing was downloaded'));
  });

  it('then restyle: no rebuild is sent, and the toast says why', async () => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    fireEvent.click(screen.getByText('Quote Card'));
    fireEvent.click(screen.getByText('Apply Style'));
    await flush();
    expect(api.regenerateCarousel.mock.calls.filter((c) => !(c[1] as { composeOnly?: boolean }).composeOnly)).toHaveLength(0);
    expect(vi.mocked(toast.error)).toHaveBeenLastCalledWith(failedCheck('the style was not changed'));
  });

  it('then next slide-list save: it is not sent, and the toast says so', async () => {
    const ctx: Ctx = { variant: 'unreadable', typed: new Map(), keys: ['A', 'B', 'C', 'D'] };
    await setup(ctx);
    fireEvent.click(screen.getByRole('button', { name: 'Add slide at end' }));
    await flush();
    expect(api.updateCarouselSlides).toHaveBeenCalledTimes(1); // only the failed delete
    expect(vi.mocked(showErrorToast)).toHaveBeenLastCalledWith('Could not save changes. Try again.');
    expect(fake.slides.map((s) => s.structured?.headline)).toEqual(['HA', 'HB', 'HC', 'HD']);
  });
});
