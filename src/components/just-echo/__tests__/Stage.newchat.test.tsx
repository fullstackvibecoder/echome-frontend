import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../thread/KitResultCard', () => ({ KitResultCard: () => <div data-testid="kit-card" /> }));
vi.mock('../thread/VideoJobCard', () => ({
  VideoJobCard: ({ uploadId, onDone }: { uploadId: string; onDone?: (id: string) => void }) => (
    <button type="button" data-testid="video-card" onClick={() => onDone?.(uploadId)}>
      finish {uploadId}
    </button>
  ),
}));

import { Stage, STEER_KIT_PLACEHOLDER, STEER_PLACEHOLDER } from '../Stage';
import type { ThreadItem } from '../thread/thread-model';

type Props = Parameters<typeof Stage>[0];

const KIT: ThreadItem = { kind: 'job', key: 'j1', label: 'Kit', state: 'ready', panel: { kind: 'kit', id: 'k1' } };
const USER: ThreadItem = { kind: 'user', key: 'u1', text: 'make me a kit' };

function Harness(over: Partial<Props> & { initialDraft?: string }) {
  const [draft, setDraft] = useState(over.initialDraft ?? '');
  const props: Props = {
    mode: 'thread',
    firstName: 'Ara',
    suggestions: [],
    items: [USER, KIT],
    sending: false,
    notFound: false,
    draft,
    setDraft,
    onSend: vi.fn(),
    onOpenPanel: vi.fn(),
    onConfirm: vi.fn(),
    confirmingId: null,
    onNew: vi.fn(),
    conversationId: `conv-${testNo}`,
    onNewWithText: vi.fn(),
    onNewWithVideo: vi.fn(),
    ...over,
  };
  return <Stage {...props} />;
}

let testNo = 0;
beforeEach(() => {
  testNo += 1;
  window.sessionStorage.clear();
});

describe('post-result row', () => {
  it('shows under a finished kit and starts a new chat or focuses the composer', async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    render(<Harness onNew={onNew} />);
    const row = screen.getByTestId('after-result');
    await user.click(within(row).getByRole('button', { name: 'Make something else' }));
    expect(onNew).toHaveBeenCalledTimes(1);
    await user.click(within(row).getByRole('button', { name: 'Keep editing this one' }));
    expect(screen.getByRole('textbox')).toHaveFocus();
    expect(row.textContent).not.toMatch(/[—–#]/);
  });

  it('is hidden while Echo is working, while a job runs, and without a result', () => {
    const { rerender } = render(<Harness sending />);
    expect(screen.queryByTestId('after-result')).toBeNull();
    rerender(<Harness items={[USER, KIT, { kind: 'working', key: 'w', label: 'Writing' }]} />);
    expect(screen.queryByTestId('after-result')).toBeNull();
    rerender(<Harness items={[USER, { kind: 'video_job', key: 'v', uploadId: 'up1', outputs: [], createdAt: '2026-12-01T00:00:00Z' }]} />);
    expect(screen.queryByTestId('after-result')).toBeNull();
    rerender(<Harness items={[USER, { kind: 'echo', key: 'e', text: 'hi' }]} />);
    expect(screen.queryByTestId('after-result')).toBeNull();
  });

  it('shows once a video job completes', async () => {
    const user = userEvent.setup();
    render(<Harness items={[USER, { kind: 'video_job', key: 'v', uploadId: 'up1', outputs: [], createdAt: '2026-12-01T00:00:00Z' }]} />);
    expect(screen.queryByTestId('after-result')).toBeNull();
    await user.click(screen.getByTestId('video-card'));
    expect(screen.getByTestId('after-result')).toBeInTheDocument();
  });
});

describe('composer placeholder', () => {
  it('asks to steer the kit or start a new chat once a kit is finished', () => {
    render(<Harness />);
    expect(screen.getByPlaceholderText(STEER_KIT_PLACEHOLDER)).toBeInTheDocument();
    expect(STEER_KIT_PLACEHOLDER).toBe('Steer this kit, or start a new chat for something else');
  });
  it('keeps the plain placeholder with no finished kit', () => {
    render(<Harness items={[USER]} />);
    expect(screen.getByPlaceholderText(STEER_PLACEHOLDER)).toBeInTheDocument();
  });
});

describe('new video suggestion', () => {
  const link = 'https://www.youtube.com/watch?v=abc123';

  it('offers a new chat for a pasted video link and carries the link over', async () => {
    const user = userEvent.setup();
    const onNewWithText = vi.fn();
    render(<Harness onNewWithText={onNewWithText} />);
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: link } });
    const offer = screen.getByRole('group', { name: 'New video suggestion' });
    expect(offer).toHaveTextContent('This looks like a new video. Start it in a new chat?');
    await user.click(within(offer).getByRole('button', { name: 'New chat' }));
    expect(onNewWithText).toHaveBeenCalledWith(link);
  });

  it('Keep here dismisses it and is remembered for that conversation', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness conversationId="conv-a" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: link } });
    await user.click(screen.getByRole('button', { name: 'Keep here' }));
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: `${link} again` } });
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    unmount();
    // Remembered for the session, not for other conversations.
    render(<Harness conversationId="conv-a" initialDraft={link} />);
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    render(<Harness conversationId="conv-b" initialDraft={link} />);
    expect(screen.getAllByRole('group', { name: 'New video suggestion' })).toHaveLength(1);
  });

  it('does not show for ordinary text, other links, or a conversation with no kit', () => {
    const { rerender } = render(<Harness initialDraft="make it punchier" />);
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    rerender(<Harness initialDraft="see https://example.com/blog" />);
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
    rerender(<Harness items={[USER]} initialDraft={link} />);
    expect(screen.queryByRole('group', { name: 'New video suggestion' })).toBeNull();
  });

  it('holds an attached file until the user answers', async () => {
    const user = userEvent.setup();
    const onVideo = vi.fn();
    const onNewWithVideo = vi.fn();
    render(<Harness conversationId="conv-file" onVideo={onVideo} onNewWithVideo={onNewWithVideo} />);
    const file = new File(['x'], 'tour.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByTestId('echo-video-input'), { target: { files: [file] } });
    expect(onVideo).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(onNewWithVideo).toHaveBeenCalledWith(file, expect.any(Array));
    expect(onVideo).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('echo-video-input'), { target: { files: [file] } });
    await user.click(screen.getByRole('button', { name: 'Keep here' }));
    expect(onVideo).toHaveBeenCalledWith(file, expect.any(Array));
    // Remembered: the next file goes straight through.
    onVideo.mockClear();
    fireEvent.change(screen.getByTestId('echo-video-input'), { target: { files: [file] } });
    expect(onVideo).toHaveBeenCalledTimes(1);
  });
});
