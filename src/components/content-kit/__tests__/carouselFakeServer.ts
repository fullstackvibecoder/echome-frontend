// A stateful stand-in for the carousel routes the editor calls, shared by the
// slide identity tests. It keeps one stored slide list and one size, and acts
// like the backend: the slide-list PATCH replaces the list (and can refuse),
// the per-slide PATCH is keyed by slide number (404 when missing), the size
// PATCH re-renders every stored image, the kit GET returns the stored list,
// compose pairs override i with stored slide i and stores the composed image
// (its answer carries no `structured`, like the backend's,
// carousel-edit-service.ts:340-347), and a restyle rebuilds from what is stored.
//
// Every stored image url names the slide it belongs to and its size:
// `https://x/<key>-<size>.png`, so a test can tell which slide's image sits
// next to which copy. Copy is `H<key>`, or `typed <key>` once the user typed.

export type FakeSlide = {
  slideNumber: number;
  text: string;
  publicUrl: string;
  template: string;
  structured?: { headline?: string; body?: string };
};

type Override = { text?: string; structured?: { headline?: string; body?: string } };

export const tpl = (i: number, n: number) =>
  i === 0 ? 'branded-overlay-cover' : i === n - 1 ? 'branded-overlay-last' : 'branded-overlay-body';
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const httpError = (status: number, error?: string) =>
  Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: error ? { success: false, error } : undefined },
  });
export const conflict = () => httpError(409, 'Another save was in progress. Try again.');
export const networkError = () =>
  Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' });

/** The slide an image url belongs to (`''` for a slide added in the editor). */
export const keyOfUrl = (url: string) => url.match(/^https:\/\/x\/([A-Za-z0-9]+)-/)?.[1] ?? '';
export const sizeOfUrl = (url: string) => url.match(/-(small|medium|large)\.png/)?.[1] ?? '';
/** The copy a composed image shows. */
export const copyOfUrl = (url: string) => {
  const m = url.match(/[?&]copy=([^&]*)/);
  return m ? decodeURIComponent(m[1]) : null;
};
/** The slide a piece of copy belongs to: `HB` and `typed B` are B's. */
export const keyOfCopy = (copy: string | undefined) => {
  if (!copy) return '';
  const typed = copy.match(/^typed\d* (\S+)$/);
  if (typed) return typed[1] === 'new' ? '' : typed[1];
  return copy.match(/^H([A-Za-z0-9]+)$/)?.[1] ?? `?${copy}`;
};

export const fake = {
  slides: [] as FakeSlide[],
  size: 'small' as 'small' | 'medium' | 'large',
  preset: 'branded-overlay',
  /** Errors thrown by the next slide-list saves; nothing is saved. */
  failStructural: [] as unknown[],
  /** The next slide-list save is saved, then its answer is lost. */
  loseStructuralAnswer: false,
  /** The next size save: its answer is lost after the server saved, or before. */
  loseSizeAnswer: null as null | 'after-save' | 'before-save',
  /** The next N kit reads fail. */
  failReads: 0,
  reads: 0,
};

export function seedFake(keys = ['A', 'B', 'C', 'D']) {
  fake.slides = keys.map((k, i) => ({
    slideNumber: i + 1,
    text: `text ${k}`,
    publicUrl: `https://x/${k}-small.png`,
    template: tpl(i, keys.length),
    structured: { headline: `H${k}`, body: `b${k}` },
  }));
  fake.size = 'small';
  fake.preset = 'branded-overlay';
  fake.failStructural = [];
  fake.loseStructuralAnswer = false;
  fake.loseSizeAnswer = null;
  fake.failReads = 0;
  fake.reads = 0;
}

function reRender(url: string, size: string) {
  return url ? url.replace(/-(small|medium|large)\.png/, `-${size}.png`) : url;
}

export const fakeRoutes = {
  async updateCarouselSlides(_kit: string, payload: FakeSlide[]) {
    if (fake.failStructural.length) throw fake.failStructural.shift();
    fake.slides = clone(payload).map((s, i, a) => ({
      slideNumber: i + 1,
      text: s.text ?? '',
      publicUrl: s.publicUrl ?? '',
      template: tpl(i, a.length),
      structured: s.structured,
    }));
    if (fake.loseStructuralAnswer) {
      fake.loseStructuralAnswer = false;
      throw networkError();
    }
    return { success: true, data: { slides: clone(fake.slides) } };
  },

  async updateSlide(_kit: string, n: number, patch: { text?: string; structured?: Record<string, string> }) {
    const i = fake.slides.findIndex((s) => s.slideNumber === n);
    if (i < 0) throw httpError(404, 'Slide not found');
    const cur = fake.slides[i];
    fake.slides[i] = {
      ...cur,
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...(patch.structured ? { structured: { ...(cur.structured || {}), ...patch.structured } } : {}),
    };
    return { success: true, data: { slide: clone(fake.slides[i]) } };
  },

  async setSecondLineSize(_kit: string, size: 'small' | 'medium' | 'large') {
    const lose = fake.loseSizeAnswer;
    fake.loseSizeAnswer = null;
    if (lose === 'before-save') throw networkError();
    fake.size = size;
    fake.slides = fake.slides.map((s) => ({ ...s, publicUrl: reRender(s.publicUrl, size) }));
    if (lose === 'after-save') throw networkError();
    return { success: true, data: { secondLineSize: size, changed: true, slides: clone(fake.slides) } };
  },

  async get() {
    fake.reads += 1;
    if (fake.failReads > 0) {
      fake.failReads -= 1;
      throw networkError();
    }
    return {
      success: true,
      data: {
        kit: {},
        carousel: { slides: clone(fake.slides), secondLineSize: fake.size, designPreset: fake.preset },
      },
    };
  },

  async regenerateCarousel(
    _kit: string,
    options: { designPreset?: string; composeOnly?: boolean; slideOverrides?: Override[] },
  ) {
    const overrides = options.slideOverrides;
    if (options.composeOnly) {
      // Override i goes onto stored slide i, and the composed image is stored.
      fake.slides = fake.slides.map((s, i) => {
        const copy = overrides?.[i]?.structured?.headline ?? s.structured?.headline ?? '';
        const base = s.publicUrl ? s.publicUrl.replace(/\?.*$/, '') : `https://x/-${fake.size}.png`;
        return { ...s, publicUrl: `${reRender(base, fake.size)}?copy=${encodeURIComponent(copy)}` };
      });
      // The backend answers compose with the composed slides, without `structured`.
      return {
        success: true,
        data: {
          carousel: {
            slides: clone(fake.slides).map((s) => {
              delete s.structured;
              return s;
            }),
            secondLineSize: fake.size,
            designPreset: fake.preset,
          },
        },
      };
    } else {
      // A rebuild: copy from the overrides when sent, else from what is stored.
      // Like the backend (resolveCarouselDesign), 'auto' is stored and answered
      // as branded-overlay.
      if (options.designPreset) fake.preset = options.designPreset === 'auto' ? 'branded-overlay' : options.designPreset;
      fake.slides = fake.slides.map((s, i) => {
        const structured = overrides?.[i]?.structured ?? s.structured;
        const base = s.publicUrl ? s.publicUrl.replace(/\?.*$/, '') : `https://x/-${fake.size}.png`;
        return { ...s, structured, publicUrl: reRender(base, fake.size) };
      });
    }
    return {
      success: true,
      data: { carousel: { slides: clone(fake.slides), secondLineSize: fake.size, designPreset: fake.preset } },
    };
  },
};
