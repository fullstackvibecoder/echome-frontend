import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Stage } from '../Stage';
import { HomeSide } from '../home/HomeSide';
import type { HomeData } from '@/lib/just-echo-client';

type Props = Parameters<typeof Stage>[0];

const base: Props = {
  mode: 'new',
  firstName: 'Ara',
  suggestions: [],
  items: [],
  sending: false,
  notFound: false,
  draft: '',
  setDraft: vi.fn(),
  onSend: vi.fn(),
  onOpenPanel: vi.fn(),
  onConfirm: vi.fn(),
  confirmingId: null,
  onNew: vi.fn(),
  isNewUser: false,
};

const home = (items: NonNullable<HomeData['ready']>['items']): HomeData => ({
  justEcho: true,
  week: null,
  nextUp: null,
  ready: { items },
  knowledge: null,
  suggestions: [],
});

describe('New mode while home data loads', () => {
  it('shows a neutral placeholder, not the returning headline or the first visit', () => {
    render(<Stage {...base} homeLoading />);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.getByTestId('home-loading')).toBeInTheDocument();
  });
  it('falls back to the returning screen once loading ends without a new user', () => {
    render(<Stage {...base} homeLoading={false} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('What did you talk about today?');
  });
});

describe('Returning home', () => {
  it('asks what you talked about today', () => {
    render(<Stage {...base} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('What did you talk about today?');
  });

  it('shows only the headline when there is no first name', () => {
    render(<Stage {...base} firstName={null} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('What did you talk about today?');
  });

  it('Drop a video sends the picked file with the current outputs', () => {
    const onVideo = vi.fn();
    render(<Stage {...base} onVideo={onVideo} />);
    const btn = screen.getByRole('button', { name: 'Drop a video' });
    expect(btn).not.toHaveAttribute('data-echo-drop');
    const input = screen.getByTestId('home-video-input') as HTMLInputElement;
    expect(input).toHaveAttribute('accept', 'video/*');
    const clickSpy = vi.spyOn(input, 'click');
    fireEvent.click(btn);
    expect(clickSpy).toHaveBeenCalled();
    const file = new File(['x'], 'talk.mp4', { type: 'video/mp4' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onVideo).toHaveBeenCalledWith(file, expect.any(Array));
  });

  it('hides Drop a video when uploads are off', () => {
    render(<Stage {...base} />);
    expect(screen.queryByRole('button', { name: 'Drop a video' })).toBeNull();
  });

  it('the first-visit screen is untouched', () => {
    render(<Stage {...base} isNewUser />);
    expect(screen.queryByText('What did you talk about today?')).toBeNull();
    expect(screen.getByText('Talk for 10 minutes.', { exact: false })).toBeInTheDocument();
  });

  it('Ready to post shows the real thumbnail', () => {
    render(
      <HomeSide
        onOpen={vi.fn()}
        data={home([{ kind: 'clip', id: 'c1', title: 'Clip one', thumbnailUrl: 'https://cdn.test/c1.jpg', createdAt: '2026-11-25T00:00:00Z' }])}
      />,
    );
    const section = screen.getByRole('region', { name: 'Ready to post' });
    expect(within(section).getByRole('img', { name: 'Clip one' })).toHaveAttribute('src', 'https://cdn.test/c1.jpg');
  });

  it('a kit without a picture gets a text tile with its own title', () => {
    render(
      <HomeSide
        onOpen={vi.fn()}
        data={home([
          { kind: 'kit', id: 'k1', title: 'Why listings pile up', thumbnailUrl: null, createdAt: '2026-11-25T00:00:00Z' },
          { kind: 'kit', id: 'k2', title: null, thumbnailUrl: null, createdAt: '2026-11-25T00:00:00Z' },
        ])}
      />,
    );
    const section = screen.getByRole('region', { name: 'Ready to post' });
    expect(within(section).queryByRole('img')).toBeNull();
    expect(within(section).getByTestId('ready-text-k1')).toHaveTextContent('Why listings pile up');
    expect(within(section).getByTestId('ready-text-k2')).toHaveTextContent('Kit');
  });
});
