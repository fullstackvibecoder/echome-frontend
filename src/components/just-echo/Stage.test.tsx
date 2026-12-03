import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Stage } from './Stage';
import type { HomeSuggestion, WhatsNextCard } from '@/lib/just-echo-client';

vi.mock('@/lib/api-client', () => ({ api: { creators: { follow: vi.fn() }, social: { requestGmailAccess: vi.fn() } } }));

type Props = Parameters<typeof Stage>[0];

function Harness(over: Partial<Props> & { initialDraft?: string }) {
  const [draft, setDraft] = useState(over.initialDraft ?? '');
  const props: Props = {
    mode: 'new',
    firstName: 'Ara',
    suggestions: [],
    items: [],
    sending: false,
    notFound: false,
    draft,
    setDraft,
    onSend: vi.fn(),
    onOpenPanel: vi.fn(),
    onConfirm: vi.fn(),
    confirmingId: null,
    onNew: vi.fn(),
    ...over,
  };
  return <Stage {...props} />;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 27, 9, 0));
});
afterEach(() => vi.useRealTimers());

describe('Stage', () => {
  it('greets by part of day and first name', () => {
    const { unmount } = render(<Harness />);
    expect(screen.getByText('Morning, Ara.')).toBeInTheDocument();
    expect(screen.getByText('What did you talk about today?')).toBeInTheDocument();
    unmount();
    vi.setSystemTime(new Date(2026, 10, 27, 14, 0));
    const r2 = render(<Harness firstName={null} />);
    expect(screen.queryByText(/^Afternoon/)).toBeNull();
    r2.unmount();
    vi.setSystemTime(new Date(2026, 10, 27, 20, 0));
    render(<Harness />);
    expect(screen.getByText('Evening, Ara.')).toBeInTheDocument();
  });

  it('renders only real suggestions', () => {
    render(<Harness suggestions={[]} />);
    expect(screen.queryByRole('button', { name: /Fill today|Clip this video|Write my take/ })).toBeNull();
    expect(screen.queryByTestId('suggestion-tiles')).toBeNull();
  });

  it('radar tile fills the box without sending', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onSend = vi.fn();
    const suggestions: HomeSuggestion[] = [{ kind: 'radar_pick', label: 'Rates are falling' }];
    render(<Harness suggestions={suggestions} onSend={onSend} />);
    await user.click(screen.getByRole('button', { name: /Write my take/ }));
    const box = screen.getByPlaceholderText('Paste a link or tell Echo what to make...') as HTMLTextAreaElement;
    expect(box.value).toBe('Write my take on "Rates are falling". My angle: ');
    expect(document.activeElement).toBe(box);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('open_day and unclipped tiles open their panels', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onOpenPanel = vi.fn();
    const suggestions: HomeSuggestion[] = [
      { kind: 'open_day', label: 'Thursday is open' },
      { kind: 'unclipped_video', label: 'Open house tour', id: 'v1' },
    ];
    render(<Harness suggestions={suggestions} onOpenPanel={onOpenPanel} />);
    await user.click(screen.getByRole('button', { name: /Fill today/ }));
    expect(onOpenPanel).toHaveBeenLastCalledWith({ kind: 'calendar' });
    await user.click(screen.getByRole('button', { name: /Clip this video/ }));
    expect(onOpenPanel).toHaveBeenLastCalledWith({ kind: 'clips', id: 'v1' });
  });

  it('thread mode shows the not-available state with a New button', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onNew = vi.fn();
    render(<Harness mode="thread" notFound onNew={onNew} />);
    expect(screen.getByText('This conversation is not available.')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Steer it...')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(onNew).toHaveBeenCalled();
  });

  it('thread mode docks the box', () => {
    render(<Harness mode="thread" />);
    expect(screen.getByPlaceholderText('Steer it...')).toBeInTheDocument();
  });

  it('a dropped file uses the chips picked in the Echo box', async () => {
    const user = userEvent.setup();
    const onVideo = vi.fn();
    const { container } = render(<Harness mode="new" onVideo={onVideo} />);
    await user.click(screen.getByRole('button', { name: 'Carousel' }));
    const file = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    fireEvent.drop(container.firstElementChild as Element, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(onVideo).toHaveBeenCalledWith(file, ['carousel']);
  });

  it('accepts a dropped file in new mode and thread mode', () => {
    for (const mode of ['new', 'thread'] as const) {
      const onVideo = vi.fn();
      const { container, unmount } = render(<Harness mode={mode} onVideo={onVideo} />);
      const file = new File(['x'], 'a.mp4', { type: 'video/mp4' });
      fireEvent.drop(container.firstElementChild as Element, { dataTransfer: { types: ['Files'], files: [file] } });
      expect(onVideo).toHaveBeenCalledWith(file, []);
      unmount();
    }
  });

  it('photos dropped on the stage become thumbnails in the Echo box and never reach onVideo', () => {
    const onVideo = vi.fn();
    const onPhotos = vi.fn();
    const { container } = render(<Harness mode="thread" onVideo={onVideo} onPhotos={onPhotos} />);
    const files = [1, 2, 3].map((n) => new File(['x'], `p${n}.jpg`, { type: 'image/jpeg' }));
    fireEvent.drop(container.firstElementChild as Element, { dataTransfer: { types: ['Files'], files } });
    expect(screen.getAllByRole('button', { name: /^Remove photo/ })).toHaveLength(3);
    expect(onVideo).not.toHaveBeenCalled();
    expect(onPhotos).not.toHaveBeenCalled();
  });
});

describe('Stage whats-next row', () => {
  const cards: WhatsNextCard[] = [
    { kind: 'post_kit', kitId: 'k1', title: 'Latest kit', readyCount: 1, thumbnailUrl: null },
    { kind: 'next_video', topic: 'Why buyers ghost', why: null },
    { kind: 'listing_reels_soon' },
  ];

  it('replaces the suggestion tiles when the server sends cards', () => {
    const suggestions: HomeSuggestion[] = [{ kind: 'open_day', label: 'Nothing scheduled today' }];
    render(<Harness suggestions={suggestions} whatsNext={cards} />);
    expect(screen.getByTestId('whats-next')).toBeInTheDocument();
    expect(screen.queryByTestId('suggestion-tiles')).toBeNull();
    expect(screen.queryByRole('button', { name: /Fill today/ })).toBeNull();
  });

  it('falls back to the suggestion tiles when there are no cards', () => {
    const suggestions: HomeSuggestion[] = [{ kind: 'open_day', label: 'Nothing scheduled today' }];
    render(<Harness suggestions={suggestions} whatsNext={[]} />);
    expect(screen.queryByTestId('whats-next')).toBeNull();
    expect(screen.getByTestId('suggestion-tiles')).toBeInTheDocument();
  });

  it('post it opens the kit panel', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onOpenPanel = vi.fn();
    render(<Harness whatsNext={cards} onOpenPanel={onOpenPanel} />);
    await user.click(screen.getByRole('button', { name: 'Post it' }));
    expect(onOpenPanel).toHaveBeenCalledWith({ kind: 'kit', id: 'k1' });
  });

  it('Upload the video opens the video picker', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<Harness whatsNext={cards} onVideo={vi.fn()} />);
    const input = screen.getByTestId('home-video-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    await user.click(screen.getByRole('button', { name: 'Upload the video' }));
    expect(click).toHaveBeenCalled();
  });

  it('radar take fills the Echo box like the old tile', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const pick: WhatsNextCard = { kind: 'radar_take', contentId: 'c1', title: 'Rates are falling', thumbnailUrl: null, creatorName: null, creatorId: null, platform: null, url: null };
    render(<Harness whatsNext={[pick]} />);
    await user.click(screen.getByRole('button', { name: 'Write my take' }));
    const box = screen.getByPlaceholderText('Paste a link or tell Echo what to make...') as HTMLTextAreaElement;
    expect(box.value).toBe('Write my take on "Rates are falling". My angle: ');
  });
});

