import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SamplePanel } from './SamplePanel';
import { SAMPLES } from '@/lib/just-echo/samples';

describe('SamplePanel', () => {
  it('shows Made by Echo, the Sample label and three kits', () => {
    render(<SamplePanel onMakeYourOwn={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Made by Echo' })).toBeInTheDocument();
    expect(screen.getByText('Sample')).toBeInTheDocument();
    expect(SAMPLES).toHaveLength(3);
    for (const s of SAMPLES) {
      const card = screen.getByRole('article', { name: s.kitTitle });
      expect(within(card).getByText(`${s.clipsInKit} clips, posts, a carousel and a blog`)).toBeInTheDocument();
      expect(card.textContent).toContain(`${s.sourceMinutes}`);
      expect(card.textContent).toContain('minute video');
      expect(card.textContent).toContain(s.post);
      expect(within(card).getByText(String(s.clip.score))).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Schedule/ })).toBeNull();
    expect(screen.queryByText('Try saying')).toBeNull();
  });

  it('Make your own calls back', async () => {
    const onMake = vi.fn();
    render(<SamplePanel onMakeYourOwn={onMake} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make your own' }));
    expect(onMake).toHaveBeenCalledTimes(1);
  });

  it('scrolls to the requested kit', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<SamplePanel onMakeYourOwn={() => {}} kit="boat" />);
    expect((scroll.mock.contexts[0] as HTMLElement).getAttribute('data-sample-kit')).toBe('boat');
  });

  it('puts car first, then boat, then selfie', () => {
    expect(SAMPLES.map((s) => s.slug)).toEqual(['car', 'boat', 'selfie']);
  });

  describe('clips play inline, one at a time', () => {
    const play = vi.fn(() => Promise.resolve());
    const pause = vi.fn();
    beforeEach(() => {
      play.mockClear();
      pause.mockClear();
      HTMLMediaElement.prototype.play = play;
      HTMLMediaElement.prototype.pause = pause;
    });
    const videos = () => Array.from(document.querySelectorAll('video'));

    it('renders lazy, inline, labelled videos with the thumbnail as poster', () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      expect(videos()).toHaveLength(3);
      SAMPLES.forEach((s, i) => {
        const v = videos()[i];
        expect(v.getAttribute('preload')).toBe('none');
        expect(v.hasAttribute('playsinline') || v.playsInline).toBe(true);
        expect(v.getAttribute('poster')).toBe(s.clip.thumb);
        expect(v.getAttribute('src')).toBe(s.clip.video);
        expect(v).toHaveAccessibleName(`Clip: ${s.clip.title}`);
      });
    });

    it('shows a still caption on every poster before play', () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      expect(document.querySelectorAll('[data-clip-captions]')).toHaveLength(3);
      SAMPLES.forEach((s, i) => {
        const text = document.querySelectorAll('[data-clip-captions]')[i].textContent!;
        expect(text.length).toBeGreaterThan(0);
        expect(s.clip.captions[0].text.startsWith(text.split(' ')[0])).toBe(true);
      });
    });

    it('starting a clip pauses the others', async () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: `Play clip: ${SAMPLES[0].clip.title}` }));
      expect(play).toHaveBeenCalledTimes(1);
      fireEvent.play(videos()[0]);
      expect(screen.queryByRole('button', { name: `Play clip: ${SAMPLES[0].clip.title}` })).toBeNull();
      pause.mockClear();
      await user.click(screen.getByRole('button', { name: `Play clip: ${SAMPLES[2].clip.title}` }));
      fireEvent.play(videos()[2]);
      expect(pause.mock.contexts).toContain(videos()[0]);
      expect(pause.mock.contexts).not.toContain(videos()[2]);
    });

    it('the caption follows playback time', () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      const seg = SAMPLES[0].clip.captions[3];
      const v = videos()[0];
      fireEvent.play(v);
      Object.defineProperty(v, 'currentTime', { value: seg.end - 0.05, configurable: true });
      fireEvent.timeUpdate(v);
      const layer = document.querySelectorAll('[data-clip-captions]')[0];
      const words = seg.text.split(' ');
      expect(layer.textContent).toContain(words[words.length - 1]);
    });
  });
});
