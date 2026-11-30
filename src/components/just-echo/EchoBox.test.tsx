import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RequestedOutput } from '@/lib/just-echo-client';
import { EchoBox } from './EchoBox';

function Harness({ onSend, disabled = false, initial = '', resetKey }: { onSend: (t: string, o?: RequestedOutput[]) => void | Promise<boolean | void>; disabled?: boolean; initial?: string; resetKey?: string }) {
  const [v, setV] = useState(initial);
  return <EchoBox onSend={onSend} disabled={disabled} placeholder="Ask Echo" value={v} onChange={setV} resetKey={resetKey} />;
}

describe('EchoBox', () => {
  it('EchoBox sends on Enter, not on Shift+Enter, and not when disabled', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const { rerender } = render(<Harness onSend={onSend} />);
    const box = screen.getByPlaceholderText('Ask Echo');
    await user.type(box, 'hello{Shift>}{Enter}{/Shift}there');
    expect(onSend).not.toHaveBeenCalled();
    expect((box as HTMLTextAreaElement).value).toBe('hello\nthere');
    await user.type(box, '{Enter}');
    expect(onSend).toHaveBeenCalledWith('hello\nthere');

    const onSend2 = vi.fn();
    rerender(<Harness onSend={onSend2} disabled initial="x" />);
    const box2 = screen.getByPlaceholderText('Ask Echo');
    await user.type(box2, 'abc{Enter}');
    expect((box2 as HTMLTextAreaElement).value).toContain('abc');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend2).not.toHaveBeenCalled();
  });

  it('EchoBox trims and ignores empty input', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="   " />);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).not.toHaveBeenCalled();
    const box = screen.getByPlaceholderText('Ask Echo');
    await user.type(box, 'hi  {Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith('hi');
  });

  it('has the send button and the five output chips', () => {
    render(<Harness onSend={() => {}} />);
    expect(screen.getAllByRole('button')).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

  it('chips_follow_typing_until_tapped', async () => {
    const user = userEvent.setup();
    render(<Harness onSend={vi.fn()} />);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'make clips');
    expect(pressed('Clips')).toBe('true');
    expect(pressed('Blog')).toBe('false');
    await user.type(screen.getByPlaceholderText('Ask Echo'), ' and a blog');
    expect(pressed('Blog')).toBe('true');
  });

  it('tapped_chip_overrides_inference', async () => {
    const user = userEvent.setup();
    render(<Harness onSend={vi.fn()} />);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'make clips');
    await user.click(screen.getByRole('button', { name: 'Reel' }));
    expect(pressed('Clips')).toBe('true');
    expect(pressed('Reel')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Clips' }));
    expect(pressed('Clips')).toBe('false');
    await user.type(screen.getByPlaceholderText('Ask Echo'), ' and a blog');
    expect(pressed('Blog')).toBe('false');
    expect(pressed('Clips')).toBe('false');
  });

  it('send_passes_outputs_and_resets', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    const box = screen.getByPlaceholderText('Ask Echo');
    await user.type(box, 'hello');
    await user.click(screen.getByRole('button', { name: 'Carousel' }));
    await user.click(screen.getByRole('button', { name: 'Blog' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('hello', ['carousel', 'blog']);
    expect(pressed('Carousel')).toBe('false');
    await user.clear(box);
    await user.type(box, 'next one{Enter}');
    expect(onSend).toHaveBeenLastCalledWith('next one');
  });

  it('no_selection_sends_without_outputs', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'hi there{Enter}');
    expect(onSend).toHaveBeenCalledWith('hi there');
    expect(onSend.mock.calls[0]).toHaveLength(1);
  });

  it('chips_reset_on_new_conversation', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness onSend={vi.fn()} resetKey="a" />);
    await user.click(screen.getByRole('button', { name: 'Blog' }));
    expect(pressed('Blog')).toBe('true');
    rerender(<Harness onSend={vi.fn()} resetKey="b" />);
    expect(pressed('Blog')).toBe('false');
  });

  it('chips_restored_when_send_fails', async () => {
    const user = userEvent.setup();
    render(<Harness onSend={vi.fn().mockResolvedValue(false)} />);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'hello');
    await user.click(screen.getByRole('button', { name: 'Carousel' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await vi.waitFor(() => expect(pressed('Carousel')).toBe('true'));
  });

  it('chips_stay_cleared_when_send_succeeds', async () => {
    const user = userEvent.setup();
    render(<Harness onSend={vi.fn().mockResolvedValue(true)} />);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'hello');
    await user.click(screen.getByRole('button', { name: 'Carousel' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await Promise.resolve();
    expect(pressed('Carousel')).toBe('false');
  });

  it('attach button picks a video and passes the chosen outputs', async () => {
    const user = userEvent.setup();
    const onAttach = vi.fn();
    function H() {
      const [v, setV] = useState('');
      return <EchoBox onSend={() => {}} disabled={false} placeholder="Ask Echo" value={v} onChange={setV} onAttachVideo={onAttach} videoHint="5 to 30 minutes works best" videoProgress={40} />;
    }
    render(<H />);
    expect(screen.getByText('5 to 30 minutes works best')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('40%');
    expect(screen.getByRole('status')).toHaveTextContent('Keep this tab open until the upload finishes.');
    await user.click(screen.getByRole('button', { name: 'Clips' }));
    const input = screen.getByTestId('echo-video-input') as HTMLInputElement;
    expect(input.accept).toBe('video/*');
    const file = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    await user.upload(input, file);
    expect(onAttach).toHaveBeenCalledWith(file, ['clips']);
  });
});
