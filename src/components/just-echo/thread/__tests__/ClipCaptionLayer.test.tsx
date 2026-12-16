import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { ClipCaptionLayer, posterTime } from '../ClipCaptionLayer';
import { resetClipCaptionCache } from '@/lib/just-echo/clip-captions';
import { api } from '@/lib/api-client';

const segs = [
  { text: 'one two', start: 0, end: 2, words: [] },
  { text: 'three four', start: 2, end: 4, words: [] },
];
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nfetched caption\n';

describe('ClipCaptionLayer', () => {
  it('shows the segment for the current time', () => {
    const { container, rerender } = render(<ClipCaptionLayer clip={{ captions: segs }} currentTime={1} />);
    expect(container.textContent).toBe('one two');
    rerender(<ClipCaptionLayer clip={{ captions: segs }} currentTime={3} />);
    expect(container.textContent).toBe('three four');
    rerender(<ClipCaptionLayer clip={{ captions: segs }} currentTime={9} />);
    expect(container.textContent).toBe('');
  });

  it('shows the first segment on the poster', () => {
    const { container } = render(<ClipCaptionLayer clip={{ captions: segs }} currentTime={null} />);
    expect(container.textContent).toBe('one two');
  });

  it('poster time reveals the whole first line of a long segment', () => {
    const long = { text: 'a b c d e f g h i j', start: 0, end: 10, words: [] };
    const { container } = render(<ClipCaptionLayer clip={{ captions: [long] }} currentTime={null} />);
    expect(container.textContent).toBe('a b c d e f');
    expect(posterTime(undefined)).toBe(0);
  });

  it('sizes the text from the frame height with no extra width scale', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1280);
    const { container } = render(<ClipCaptionLayer clip={{ captions: segs }} currentTime={1} />);
    const block = container.querySelector('[data-tour="clip-editor-caption"] > div') as HTMLElement;
    // modern is 72 per 1920: at 1280 tall the burn's line is exactly 48 px, whatever the
    // width, and the CSS em is that times the Montserrat ratio
    expect(parseFloat(block.style.lineHeight)).toBeCloseTo(48);
    expect(parseFloat(block.style.fontSize)).toBeCloseTo(48 * 0.6402);
    spy.mockRestore();
  });

  it('draws nothing when the captions are burned in', () => {
    const { container } = render(<ClipCaptionLayer clip={{ captions: segs, captionsBurnedIn: true }} currentTime={1} />);
    expect(container.innerHTML).toBe('');
  });

  it('draws nothing when the clip has no captions', () => {
    const a = render(<ClipCaptionLayer clip={{}} currentTime={null} />);
    expect(a.container.innerHTML).toBe('');
    const b = render(<ClipCaptionLayer clip={{ captionUrl: 'https://x/c.srt', hasCaptions: false }} currentTime={null} />);
    expect(b.container.innerHTML).toBe('');
  });

  describe('real clips fetch lazily', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let trigger: ((visible: boolean) => void) | null = null;
    beforeEach(() => {
      resetClipCaptionCache();
      fetchMock = vi.fn(async () => new Response(SRT));
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
            trigger = (v) => cb([{ isIntersecting: v }]);
          }
          observe() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    it('does not fetch until visible, then fetches and shows the caption', async () => {
      const clip = { captionUrl: 'https://x/lazy.srt', captionsBurnedIn: false };
      const { container } = render(<ClipCaptionLayer clip={clip} currentTime={null} />);
      expect(fetchMock).not.toHaveBeenCalled();
      act(() => trigger!(true));
      await waitFor(() => expect(container.textContent).toBe('fetched caption'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('caches per url across cards', async () => {
      const clip = { captionUrl: 'https://x/shared.srt', captionsBurnedIn: false };
      const a = render(<ClipCaptionLayer clip={clip} currentTime={null} />);
      act(() => trigger!(true));
      await waitFor(() => expect(a.container.textContent).toBe('fetched caption'));
      const b = render(<ClipCaptionLayer clip={clip} currentTime={null} />);
      act(() => trigger!(true));
      await waitFor(() => expect(b.container.textContent).toBe('fetched caption'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('never fetches when burned in', () => {
      render(<ClipCaptionLayer clip={{ captionUrl: 'https://x/burned.srt', captionsBurnedIn: true }} currentTime={null} />);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('burned screens (pages)', () => {
    const pages = {
      modern: [{ start: 0, end: 3, lines: [[{ text: 'page', start: 0, end: 1.5 }, { text: 'one', start: 1.5, end: 3 }], [{ text: 'second line', start: 1.5, end: 3 }]] }],
    };
    const settings = { sizeScale: 1, positionXY: null, captionPosition: 'bottom' as const };
    let show: (() => void) | null = null;
    beforeEach(() => {
      resetClipCaptionCache();
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
            show = () => cb([{ isIntersecting: true }]);
          }
          observe() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    it('draws captionPages given with the clip through the pages renderer (line per burn line)', () => {
      const { container } = render(<ClipCaptionLayer clip={{ captions: segs, captionPages: pages }} currentTime={1} />);
      const lines = Array.from(container.querySelectorAll('[data-tour="clip-editor-caption"] > div > div > div')).map((d) => d.textContent);
      expect(lines).toEqual(['page one', 'second line']);
    });

    it('fetches the pages of a real clip and draws them when the saved settings match', async () => {
      const spy = vi.spyOn(api.clips, 'getCaptions').mockResolvedValue({ success: true, data: { segments: [], pages, pageSettings: settings } });
      const { container } = render(<ClipCaptionLayer clip={{ captions: segs, uploadId: 'u', clipId: 'c' }} currentTime={1} />);
      act(() => show!());
      await waitFor(() => {
        const lines = Array.from(container.querySelectorAll('[data-tour="clip-editor-caption"] > div > div > div')).map((d) => d.textContent);
        expect(lines).toEqual(['page one', 'second line']);
      });
      expect(spy).toHaveBeenCalledWith('u', 'c', { style: 'modern' });
      spy.mockRestore();
    });

    it('ignores pages built for another size or drag position', async () => {
      const spy = vi.spyOn(api.clips, 'getCaptions').mockResolvedValue({ success: true, data: { segments: [], pages, pageSettings: { ...settings, sizeScale: 1.5 } } });
      const { container } = render(<ClipCaptionLayer clip={{ captions: segs, uploadId: 'u', clipId: 'c' }} currentTime={1} />);
      act(() => show!());
      await waitFor(() => expect(spy).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 20));
      expect(container.textContent).toBe('one two');
      spy.mockRestore();
    });

    it('cards ask for one style and reuse the cached response for the same rev', async () => {
      const spy = vi.spyOn(api.clips, 'getCaptions').mockResolvedValue({ success: true, data: { segments: [], pages, pageSettings: settings } });
      const clip = { captions: segs, uploadId: 'u', clipId: 'c', captionStyle: 'bold' as const, captionRev: 3 };
      const a = render(<ClipCaptionLayer clip={clip} currentTime={1} />);
      act(() => show!());
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(spy).toHaveBeenCalledWith('u', 'c', { style: 'bold' });
      a.unmount();
      const b = render(<ClipCaptionLayer clip={clip} currentTime={1} />);
      act(() => show!());
      await new Promise((r) => setTimeout(r, 20));
      expect(spy).toHaveBeenCalledTimes(1);
      b.unmount();
      // a new rev (a save or a trim happened) asks again
      render(<ClipCaptionLayer clip={{ ...clip, captionRev: 4 }} currentTime={1} />);
      act(() => show!());
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
      spy.mockRestore();
    });
  });
});
