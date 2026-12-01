import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SamplePanel } from './SamplePanel';
import { SAMPLE_KIT } from '@/lib/just-echo/sample-kit';

describe('SamplePanel', () => {
  it('shows the Sample tag and the kit read-only', () => {
    render(<SamplePanel onMakeYourOwn={() => {}} />);
    expect(screen.getByText('Sample')).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_KIT.title)).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_KIT.clips[0].title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Schedule/ })).toBeNull();
    expect(screen.queryByText('Try saying')).toBeNull();
  });

  it('Make your own calls back', async () => {
    const onMake = vi.fn();
    render(<SamplePanel onMakeYourOwn={onMake} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make your own' }));
    expect(onMake).toHaveBeenCalledTimes(1);
  });

  it('scrolls to the requested section', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<SamplePanel onMakeYourOwn={() => {}} section="blog" />);
    expect((scroll.mock.contexts[0] as HTMLElement).getAttribute('data-kit-section')).toBe('blog');
  });

  describe('clips play inline', () => {
    const play = vi.fn(() => Promise.resolve());
    const pause = vi.fn();
    beforeEach(() => {
      play.mockClear();
      pause.mockClear();
      HTMLMediaElement.prototype.play = play;
      HTMLMediaElement.prototype.pause = pause;
    });
    const videos = () => Array.from(document.querySelectorAll('video'));

    it('renders a lazy, inline, labelled video with the thumbnail as poster', () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      expect(videos()).toHaveLength(SAMPLE_KIT.clips.length);
      const v = videos()[0];
      expect(v.getAttribute('preload')).toBe('none');
      expect(v.hasAttribute('playsinline') || v.playsInline).toBe(true);
      expect(v.getAttribute('poster')).toBe(SAMPLE_KIT.clips[0].thumb);
      expect(v.getAttribute('src')).toBe(SAMPLE_KIT.clips[0].video);
      expect(v).toHaveAccessibleName(`Clip: ${SAMPLE_KIT.clips[0].title}`);
      expect(screen.getByText('Best one')).toBeInTheDocument();
      expect(screen.getByText(String(SAMPLE_KIT.clips[0].score))).toBeInTheDocument();
    });

    it('clicking a clip plays it and starting another pauses the first', async () => {
      render(<SamplePanel onMakeYourOwn={() => {}} />);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: `Play clip: ${SAMPLE_KIT.clips[0].title}` }));
      expect(play).toHaveBeenCalledTimes(1);
      fireEvent.play(videos()[0]);
      // First clip is playing: its play button is gone.
      expect(screen.queryByRole('button', { name: `Play clip: ${SAMPLE_KIT.clips[0].title}` })).toBeNull();
      pause.mockClear();
      await user.click(screen.getByRole('button', { name: `Play clip: ${SAMPLE_KIT.clips[1].title}` }));
      fireEvent.play(videos()[1]);
      expect(pause.mock.contexts).toContain(videos()[0]);
      expect(pause.mock.contexts).not.toContain(videos()[1]);
      expect(screen.queryByRole('button', { name: `Play clip: ${SAMPLE_KIT.clips[1].title}` })).toBeNull();
    });
  });
});
