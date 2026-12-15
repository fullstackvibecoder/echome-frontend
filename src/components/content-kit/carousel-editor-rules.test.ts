import { describe, it, expect } from 'vitest';
import {
  CANNOT_RECOMPOSE,
  canShowPhotoPicker,
  shouldOfferApplyToAll,
  isPhotoRestyleTemplate,
  canRebake,
  chooseDownloadStrategy,
  mergeEditsIntoSlides,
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
