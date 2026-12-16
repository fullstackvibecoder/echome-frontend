import { describe, it, expect } from 'vitest';
import {
  CANNOT_RECOMPOSE,
  canShowPhotoPicker,
  shouldOfferApplyToAll,
  isPhotoRestyleTemplate,
  canRebake,
  chooseDownloadStrategy,
  mergeEditsIntoSlides,
  foldRenderedSlides,
  toEditorSlide,
  type FoldableSlide, showsSecondLineControl, sizeSaveErrorMessage, slideListConflictMessage,
  sizeSaveMayHaveLanded, slideListFailureMessage, slideListChangedMessage, sendBlockedMessage,
  saveMayHaveLanded, sizeAdoptedMessage, SendBlockedError, LIST_DOUBT_WATCH_MS, SIZE_DOUBT_WATCH_MS,
} from './carousel-editor-rules';

describe('CANNOT_RECOMPOSE', () => {
  it('contains tweet-style (single-pass, no compose-only path without a photo restyle)', () => {
    expect(CANNOT_RECOMPOSE.has('tweet-style')).toBe(true);
  });

  it('does not contain composable templates', () => {
    expect(CANNOT_RECOMPOSE.has('branded-overlay-cover')).toBe(false);
    expect(CANNOT_RECOMPOSE.has('quote-card-body')).toBe(false);
  });
});

describe('canShowPhotoPicker', () => {
  it('shows on every branded-overlay slide, body included (FUL-48)', () => {
    expect(canShowPhotoPicker('branded-overlay-cover')).toBe(true);
    expect(canShowPhotoPicker('branded-overlay-body')).toBe(true);
    expect(canShowPhotoPicker('branded-overlay-last')).toBe(true);
  });

  it('shows on every slide of a legacy restylable carousel', () => {
    expect(canShowPhotoPicker('tweet-style')).toBe(true);
    expect(canShowPhotoPicker('text-box')).toBe(true);
    expect(canShowPhotoPicker('photo-overlay')).toBe(true);
  });

  it('stays hidden for quote-card and stats-card slides (explicit family wins server-side; photo would not render)', () => {
    expect(canShowPhotoPicker('quote-card-cover')).toBe(false);
    expect(canShowPhotoPicker('quote-card-body')).toBe(false);
    expect(canShowPhotoPicker('stats-card-last')).toBe(false);
  });

  it('stays hidden when template is undefined', () => {
    expect(canShowPhotoPicker(undefined)).toBe(false);
  });
});

describe('shouldOfferApplyToAll', () => {
  it('offers on the first photo picked in the carousel (FUL-29)', () => {
    expect(shouldOfferApplyToAll(0, ['a.jpg', undefined, undefined])).toBe(true);
  });

  it('does not offer once another slide has its own photo (FUL-48 per-slide photos)', () => {
    expect(shouldOfferApplyToAll(1, ['a.jpg', 'b.jpg', undefined, 'a.jpg'])).toBe(false);
  });

  it('does not offer on a single-slide carousel', () => {
    expect(shouldOfferApplyToAll(0, ['a.jpg'])).toBe(false);
  });

  it('treats null and empty backgrounds as no photo', () => {
    expect(shouldOfferApplyToAll(2, [null, '', 'c.jpg'])).toBe(true);
  });
});

describe('isPhotoRestyleTemplate', () => {
  it('is true for legacy families that auto-restyle to branded-overlay on photo', () => {
    expect(isPhotoRestyleTemplate('tweet-style')).toBe(true);
    expect(isPhotoRestyleTemplate('text-box')).toBe(true);
    expect(isPhotoRestyleTemplate('photo-overlay')).toBe(true);
  });

  it('is false for branded-overlay slides (photo renders in place, no restyle)', () => {
    expect(isPhotoRestyleTemplate('branded-overlay-cover')).toBe(false);
    expect(isPhotoRestyleTemplate(undefined)).toBe(false);
  });
});

describe('canRebake', () => {
  const slide = (template: string) => ({ template });

  it('true when any slide is composable (existing behavior)', () => {
    expect(canRebake([slide('branded-overlay-cover'), slide('tweet-style')], [{}, {}])).toBe(true);
  });

  it('false for an all-tweet-style carousel with no photo override', () => {
    expect(canRebake([slide('tweet-style'), slide('tweet-style')], [{}, {}])).toBe(false);
  });

  it('true for an all-tweet-style carousel once a photo override lands (backend promotes to branded-overlay)', () => {
    expect(
      canRebake([slide('tweet-style'), slide('tweet-style')], [
        { backgroundImageUrl: 'https://cdn.example/p.jpg' },
        {},
      ]),
    ).toBe(true);
  });

  it('ignores empty-string photo overrides', () => {
    expect(canRebake([slide('tweet-style')], [{ backgroundImageUrl: '' }])).toBe(false);
  });

  it('handles overrides array shorter than slides', () => {
    expect(canRebake([slide('tweet-style'), slide('tweet-style')], [])).toBe(false);
  });
});

describe('chooseDownloadStrategy', () => {
  const branded = [{ template: 'branded-overlay-cover' }, { template: 'branded-overlay-body' }];
  const tweet = [{ template: 'tweet-style' }, { template: 'tweet-style' }];

  it('downloads stored images when nothing changed', () => {
    expect(chooseDownloadStrategy(branded, [{}, {}], false)).toBe('stored');
    expect(chooseDownloadStrategy(tweet, [{}, {}], false)).toBe('stored');
  });

  it('composes (keeps photos/keyword/position) for branded-overlay edits without backgroundUrl', () => {
    expect(chooseDownloadStrategy(branded, [{ backgroundImageUrl: 'p.jpg' }, {}], true)).toBe('compose-only');
  });

  it('composes for quote-card and stats-card edits', () => {
    expect(chooseDownloadStrategy([{ template: 'quote-card-body' }], [{}], true)).toBe('compose-only');
    expect(chooseDownloadStrategy([{ template: 'stats-card-body' }], [{}], true)).toBe('compose-only');
  });

  it('always composes legacy two-phase carousels with cached backgrounds', () => {
    expect(chooseDownloadStrategy([{ template: 'text-box', backgroundUrl: 'bg.png' }], [{}], false)).toBe('compose-only');
  });

  it('full-regenerates only single-pass tweet-style text edits', () => {
    expect(chooseDownloadStrategy(tweet, [{}, {}], true)).toBe('full-regenerate');
  });

  it('composes tweet-style once a photo override promotes it server-side', () => {
    expect(chooseDownloadStrategy(tweet, [{ backgroundImageUrl: 'p.jpg' }, {}], true)).toBe('compose-only');
  });
});

describe('mergeEditsIntoSlides', () => {
  const slides = [
    { slideNumber: 1, text: 'a', publicUrl: 'u1', structured: { headline: 'A' }, backgroundImageUrl: 'p1' },
    { slideNumber: 2, text: 'b', publicUrl: 'u2', structured: { headline: 'B' } },
    { slideNumber: 3, text: 'c', publicUrl: 'u3' },
  ];

  it('prefers edits for structured, text and backgroundImageUrl', () => {
    const out = mergeEditsIntoSlides(slides, [
      undefined,
      { text: 'b2', structured: { headline: 'B2' }, backgroundImageUrl: 'p2' },
      { text: 'c' },
    ]);
    expect(out[1]).toMatchObject({
      slideNumber: 2,
      publicUrl: 'u2',
      text: 'b2',
      structured: { headline: 'B2' },
      backgroundImageUrl: 'p2',
    });
  });

  it('falls back to the slide when the edit is missing or has no value', () => {
    const out = mergeEditsIntoSlides(slides, [undefined, { text: 'b' }]);
    expect(out[0]).toEqual(slides[0]);
    expect(out[1].structured).toEqual({ headline: 'B' });
    expect(out[2]).toEqual(slides[2]);
  });

  it('does not mutate its inputs and keeps every other slide field', () => {
    const copy = JSON.parse(JSON.stringify(slides));
    const out = mergeEditsIntoSlides(slides, [{ text: 'x' }]);
    expect(slides).toEqual(copy);
    expect(out[0].publicUrl).toBe('u1');
    expect(out[0].slideNumber).toBe(1);
  });
});

describe('mergeEditsIntoSlides keptPhotoUrl', () => {
  it('round-trips a parked photo into the structural payload', () => {
    const slides: Array<{ text: string; backgroundImageUrl?: string; keptPhotoUrl?: string }> = [
      { text: 'a', keptPhotoUrl: 'k1' },
      { text: 'b', keptPhotoUrl: 'k2' },
    ];
    const out = mergeEditsIntoSlides(slides, [{ text: 'a2' }, undefined]);
    expect(out[0]).toMatchObject({ text: 'a2', keptPhotoUrl: 'k1' });
    expect(out[1].keptPhotoUrl).toBe('k2');
    expect(out[0].backgroundImageUrl).toBeUndefined();
  });

  it('a freshly picked photo replaces the parked one', () => {
    const out = mergeEditsIntoSlides<{ text: string; backgroundImageUrl?: string; keptPhotoUrl?: string }>([{ text: 'a', keptPhotoUrl: 'k1' }], [{ backgroundImageUrl: 'new' }]);
    expect(out[0].backgroundImageUrl).toBe('new');
    expect('keptPhotoUrl' in out[0]).toBe(false);
  });
});

describe('foldRenderedSlides', () => {
  const prev: FoldableSlide[] = [
    { slideNumber: 1, publicUrl: 'old1', text: 'a', template: 'quote-card', structured: { headline: 'A' }, keptPhotoUrl: 'k1' },
    { slideNumber: 2, publicUrl: 'old2', text: 'b', template: 'quote-card', structured: { headline: 'B' }, keptPhotoUrl: 'k2' },
  ];

  it('parked photos survive a refresh response that echoes them', () => {
    const out = foldRenderedSlides(prev, [
      { slideNumber: 1, publicUrl: 'n1', text: 'a', slideType: 'quote-card', keptPhotoUrl: 'k1' },
      { slideNumber: 2, publicUrl: 'n2', text: 'b', slideType: 'quote-card', keptPhotoUrl: 'k2' },
    ]);
    expect(out.map((s) => s.keptPhotoUrl)).toEqual(['k1', 'k2']);
    expect(out.map((s) => s.publicUrl)).toEqual(['n1', 'n2']);
    expect(out[0].template).toBe('quote-card');
    expect(out[0].backgroundImageUrl).toBeUndefined();
  });

  it('a response that parks a drawn photo clears backgroundImageUrl', () => {
    const drawn: FoldableSlide[] = [{ slideNumber: 1, publicUrl: 'o', text: 'a', backgroundImageUrl: 'p1' }];
    const out = foldRenderedSlides(drawn, [
      { slideNumber: 1, publicUrl: 'n', text: 'a', keptPhotoUrl: 'p1' },
    ]);
    expect('backgroundImageUrl' in out[0]).toBe(false);
    expect(out[0].keptPhotoUrl).toBe('p1');
  });

  it('a response that draws a parked photo clears keptPhotoUrl', () => {
    const out = foldRenderedSlides(prev.slice(0, 1), [
      { slideNumber: 1, publicUrl: 'n', text: 'a', backgroundImageUrl: 'k1' },
    ]);
    expect(out[0].backgroundImageUrl).toBe('k1');
    expect('keptPhotoUrl' in out[0]).toBe(false);
  });

  it('keeps previous photos when the response has no photo keys (older server)', () => {
    const out = foldRenderedSlides(prev, [
      { slideNumber: 1, publicUrl: 'n1', text: 'a' },
      { slideNumber: 2, publicUrl: 'n2', text: 'b' },
    ]);
    expect(out[0].keptPhotoUrl).toBe('k1');
    expect(out[1].keptPhotoUrl).toBe('k2');
  });

  it('falls back to the previous structured and reads background_url', () => {
    const out = foldRenderedSlides(prev, [
      { slideNumber: 1, publicUrl: 'n1', text: 'a', background_url: 'bg1' },
      { slideNumber: 2, publicUrl: 'n2', text: 'b', backgroundUrl: 'bg2', structured: { headline: 'B2' } },
    ]);
    expect(out[0].structured).toEqual({ headline: 'A' });
    expect(out[0].backgroundUrl).toBe('bg1');
    expect(out[1].structured).toEqual({ headline: 'B2' });
    expect(out[1].backgroundUrl).toBe('bg2');
  });

  it('handles a response longer than prev without throwing', () => {
    const out = foldRenderedSlides(prev.slice(0, 1), [
      { slideNumber: 1, publicUrl: 'n1', text: 'a' },
      { slideNumber: 2, publicUrl: 'n2', text: 'b', keptPhotoUrl: 'x' },
    ]);
    expect(out[1].keptPhotoUrl).toBe('x');
    expect(out[1].structured).toBeUndefined();
  });

  it('does not mutate prev', () => {
    const copy = JSON.parse(JSON.stringify(prev));
    foldRenderedSlides(prev, [{ slideNumber: 1, publicUrl: 'n', text: 'a', backgroundImageUrl: 'z' }]);
    expect(prev).toEqual(copy);
  });

  it('photo-awareness is decided once per response: a slide without the keys has no photo when a sibling carries one', () => {
    const out = foldRenderedSlides(prev, [
      { slideNumber: 1, publicUrl: 'n1', text: 'a', keptPhotoUrl: 'k1' },
      { slideNumber: 2, publicUrl: 'n2', text: 'b' },
    ]);
    expect(out[0].keptPhotoUrl).toBe('k1');
    expect('keptPhotoUrl' in out[1]).toBe(false);
    expect('backgroundImageUrl' in out[1]).toBe(false);
  });
});

describe('toEditorSlide', () => {
  it('maps an API slide including the parked photo and the two-name fields', () => {
    const out = toEditorSlide({
      slideNumber: 2, publicUrl: 'u', background_url: 'bg', keptPhotoUrl: 'k', text: undefined,
      slideType: 'quote', structured: { headline: 'H' },
    });
    expect(out).toEqual({
      slideNumber: 2, publicUrl: 'u', backgroundUrl: 'bg', backgroundImageUrl: undefined,
      keptPhotoUrl: 'k', text: '', template: 'quote', structured: { headline: 'H' },
    });
  });

  it('prefers template and backgroundUrl, and keeps a drawn photo', () => {
    const out = toEditorSlide({ slideNumber: 1, publicUrl: 'u', backgroundUrl: 'b1', background_url: 'b2', backgroundImageUrl: 'p', text: 't', template: 'x', slideType: 'y' });
    expect(out.backgroundUrl).toBe('b1');
    expect(out.template).toBe('x');
    expect(out.backgroundImageUrl).toBe('p');
    expect(out.keptPhotoUrl).toBeUndefined();
  });
});

describe('second line size rules', () => {
  it('showsSecondLineControl needs a server size and a role-family slide', () => {
    expect(showsSecondLineControl('large', [{ template: 'branded-overlay-body' }])).toBe(true);
    expect(showsSecondLineControl('small', [{ template: 'tweet-style' }, { template: 'quote-card-cover' }])).toBe(true);
    expect(showsSecondLineControl(undefined, [{ template: 'branded-overlay-body' }])).toBe(false);
    expect(showsSecondLineControl('small', [{ template: 'tweet-style' }, { template: 'text-box' }])).toBe(false);
  });

  it('sizeSaveErrorMessage speaks plainly for 502, 503 and 409', () => {
    const e = (status: number) => ({ isAxiosError: true, response: { status } });
    expect(sizeSaveErrorMessage(e(502))).toMatch(/Nothing was changed/);
    expect(sizeSaveErrorMessage(e(503))).toMatch(/paused/);
    expect(sizeSaveErrorMessage(e(409))).toMatch(/busy with another change/);
    expect(sizeSaveErrorMessage(new Error('x'))).toBeNull();
  });

  it('slideListConflictMessage only answers a 409 and keys on the backend message', () => {
    const e = (status: number, error?: string) => ({ response: { status, data: error ? { error } : undefined } });
    expect(slideListConflictMessage(e(409, 'The text size is still updating. Try again in a moment.'))).toMatch(/text size/i);
    expect(slideListConflictMessage(e(409, 'Another save was in progress. Try again.'))).not.toMatch(/text size/i);
    expect(slideListConflictMessage(e(409))).not.toMatch(/text size/i);
    expect(slideListConflictMessage(e(409))).not.toBeNull();
    expect(slideListConflictMessage(e(500))).toBeNull();
  });

  it('sizeSaveMayHaveLanded: only a missing answer or an unexplained 5xx may have saved', () => {
    const e = (status: number) => ({ isAxiosError: true, response: { status } });
    expect(sizeSaveMayHaveLanded(new Error('Network Error'))).toBe(true);
    expect(sizeSaveMayHaveLanded({ code: 'ECONNABORTED' })).toBe(true);
    expect(sizeSaveMayHaveLanded(e(500))).toBe(true);
    expect(sizeSaveMayHaveLanded(e(504))).toBe(true);
    expect(sizeSaveMayHaveLanded(e(502))).toBe(false); // the route saved nothing
    expect(sizeSaveMayHaveLanded(e(503))).toBe(false); // paused
    expect(sizeSaveMayHaveLanded(e(409))).toBe(false);
    expect(sizeSaveMayHaveLanded(e(400))).toBe(false);
  });

  it('saveMayHaveLanded is the same rule for the slide-list save', () => {
    const e = (status: number) => ({ isAxiosError: true, response: { status } });
    expect(saveMayHaveLanded({ code: 'ECONNABORTED' })).toBe(true); // the 15 s client timeout
    expect(saveMayHaveLanded(e(500))).toBe(true); // "Failed to save slides" may follow the write
    expect(saveMayHaveLanded(e(409))).toBe(false); // refused: still updating, or lost the race
    expect(saveMayHaveLanded(e(404))).toBe(false);
  });

  it('sizeAdoptedMessage says whether the pick finished after all or someone else changed it', () => {
    expect(sizeAdoptedMessage('large', true)).toBe('The text size change to Large finished after all, so the slides now show it.');
    expect(sizeAdoptedMessage('medium', false)).toBe('The text size was changed somewhere else, so the slides now show Medium.');
  });

  it('slideListFailureMessage says the slides went back when the list changed, once', () => {
    const e = (status: number, error?: string) => ({ response: { status, data: error ? { error } : undefined } });
    const size409 = e(409, 'The text size is still updating. Try again in a moment.');
    expect(slideListFailureMessage(e(500), 'changed')).toBe(
      'Your slide change was not saved, so the slides are back to the last saved version. Try again.',
    );
    expect(slideListFailureMessage(size409, 'changed')).toMatch(/^The text size is still updating, .*back to the last saved version/);
    expect(slideListFailureMessage(e(409), 'changed')).toMatch(/^The carousel changed at the same time, .*back to the last saved version/);
    expect(slideListFailureMessage(e(500), 'reloaded')).toMatch(/changed somewhere else.*not saved/);
    // Nothing changed, or the server could not be read: the plain wording (null = generic).
    expect(slideListFailureMessage(e(500), 'same')).toBeNull();
    expect(slideListFailureMessage(e(500), 'failed')).toBeNull();
    expect(slideListFailureMessage(size409, 'failed')).toBe(slideListConflictMessage(size409));
    // An earlier lost save turned out to have landed, and this change was dropped.
    expect(slideListFailureMessage(null, 'landed')).toMatch(/saved after all.*last slide change was not saved/);
  });

  it('slideListChangedMessage only speaks when the list changed', () => {
    expect(slideListChangedMessage('same')).toBeNull();
    expect(slideListChangedMessage('failed')).toBeNull();
    expect(slideListChangedMessage('changed')).toMatch(/back to the last saved version/);
    expect(slideListChangedMessage('reloaded')).toMatch(/changed somewhere else/);
    expect(slideListChangedMessage('landed')).toBe('Your slide change was saved after all, so the editor now shows it.');
  });

  it('sendBlockedMessage names what did not happen', () => {
    expect(sendBlockedMessage('failed', 'nothing was sent')).toBe(
      'Could not check your slides with the server, so nothing was sent. Try again in a moment.',
    );
    expect(sendBlockedMessage('changed', 'nothing was downloaded')).toBe(
      'Your slides changed while this waited, so nothing was downloaded. Check them, then try again.',
    );
    expect(sendBlockedMessage('reloaded', 'nothing was sent')).toBe(
      'This carousel was changed somewhere else, so the editor now shows the saved slides and nothing was sent. Check them, then try again.',
    );
    expect(sendBlockedMessage('size', 'nothing was sent', 'medium')).toBe(
      'The text size was changed somewhere else, so the slides now show Medium and nothing was sent. Check them, then try again.',
    );
    expect(new SendBlockedError('x')).toBeInstanceOf(Error);
  });

  it('a lost save is watched for 2 minutes once seen, a size pick in doubt for 10', () => {
    // The slide-list PATCH renders nothing and the client gives up at 15 s; the
    // size render has no server timeout and the client waits 180 s.
    expect(LIST_DOUBT_WATCH_MS).toBe(120_000);
    expect(SIZE_DOUBT_WATCH_MS).toBe(600_000);
  });
});
