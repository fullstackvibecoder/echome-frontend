import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState, type MutableRefObject } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RequestedOutput } from '@/lib/just-echo-client';
import type { PhotoSendResult } from '@/lib/just-echo/reel-files';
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
    expect(input.accept).toBe('video/*,image/*,audio/*');
    const file = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    await user.upload(input, file);
    expect(onAttach).toHaveBeenCalledWith(file, ['clips']);
  });
});

describe('EchoBox listing reel photo drop', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const img = (n: string, type = 'image/jpeg') => new File(['x'], n, { type });
  const photos = (n: number) => Array.from({ length: n }, (_, i) => img(`p${i}.jpg`));

  function Reel({
    onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: true })),
    onAttachVideo = vi.fn(),
    onSend = vi.fn(),
    addFilesRef,
    resetKey,
  }: {
    addFilesRef?: MutableRefObject<((files: File[]) => void) | null>;
    resetKey?: string;
    onPhotos?: (files: File[], text: string, voice?: File) => Promise<PhotoSendResult>;
    onAttachVideo?: (f: File, o: RequestedOutput[]) => void;
    onSend?: (t: string) => void;
  }) {
    const [v, setV] = useState('');
    return <EchoBox onSend={onSend} disabled={false} placeholder="Ask Echo" value={v} onChange={setV} onAttachVideo={onAttachVideo} onPhotos={onPhotos} addFilesRef={addFilesRef} resetKey={resetKey} />;
  }
  const input = () => screen.getByTestId('echo-video-input') as HTMLInputElement;
  const removeButtons = () => screen.queryAllByRole('button', { name: /^Remove photo/ });

  it('three images send a listing reel job with the note', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: true }));
    const onSend = vi.fn();
    render(<Reel onPhotos={onPhotos} onSend={onSend} />);
    const files = photos(3);
    await user.upload(input(), files);
    expect(removeButtons()).toHaveLength(3);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'Corner unit, new roof');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onPhotos).toHaveBeenCalledWith(files, 'Corner unit, new roof', undefined);
    expect(onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(removeButtons()).toHaveLength(0));
    expect((screen.getByPlaceholderText('Ask Echo') as HTMLTextAreaElement).value).toBe('');
  });

  it('two images show the minimum line and send nothing', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn();
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(2));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Add at least 3 photos for a reel.')).toBeInTheDocument();
    expect(onPhotos).not.toHaveBeenCalled();
    expect(removeButtons()).toHaveLength(2);
  });

  it('video drop still calls onVideo', async () => {
    const user = userEvent.setup();
    const onAttachVideo = vi.fn();
    const onPhotos = vi.fn();
    render(<Reel onAttachVideo={onAttachVideo} onPhotos={onPhotos} />);
    const video = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    await user.upload(input(), video);
    expect(onAttachVideo).toHaveBeenCalledWith(video, []);
    expect(onPhotos).not.toHaveBeenCalled();
    expect(removeButtons()).toHaveLength(0);
  });

  it('no reels left shows the buy link', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: false, reason: 'no_reels' }));
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(3));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const link = await screen.findByRole('link', { name: 'Get more reels' });
    expect(link).toHaveAttribute('href', '/reels');
    expect(removeButtons()).toHaveLength(3);
  });

  it('more than 12 photos shows the cap line', async () => {
    const user = userEvent.setup();
    render(<Reel />);
    await user.upload(input(), photos(13));
    expect(removeButtons()).toHaveLength(12);
    expect(screen.getByText('Up to 12 photos per reel.')).toBeInTheDocument();
    await user.upload(input(), photos(1));
    expect(removeButtons()).toHaveLength(12);
  });

  it('mixed video and photos sends nothing', async () => {
    const user = userEvent.setup();
    const onAttachVideo = vi.fn();
    const onPhotos = vi.fn();
    render(<Reel onAttachVideo={onAttachVideo} onPhotos={onPhotos} />);
    await user.upload(input(), [...photos(3), new File(['x'], 'a.mp4', { type: 'video/mp4' })]);
    expect(screen.getByText('Send the video and the photos separately.')).toBeInTheDocument();
    expect(onAttachVideo).not.toHaveBeenCalled();
    expect(onPhotos).not.toHaveBeenCalled();
    expect(removeButtons()).toHaveLength(0);
  });

  it('audio file attaches as voice memo and is sent as voiceKey', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: true }));
    render(<Reel onPhotos={onPhotos} />);
    const files = photos(3);
    const memo = new File(['a'], 'memo.m4a', { type: 'audio/mp4' });
    await user.upload(input(), [...files, memo]);
    expect(screen.getByText('memo.m4a')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onPhotos).toHaveBeenCalledWith(files, '', memo);
  });

  it('upload failure keeps thumbnails and shows retry line', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: false, reason: 'upload' }));
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(3));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText("Some photos didn't upload. Try again.")).toBeInTheDocument();
    expect(removeButtons()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('disables send and shows the uploading line while photos upload', async () => {
    const user = userEvent.setup();
    let finish: (r: PhotoSendResult) => void = () => {};
    const onPhotos = vi.fn(() => new Promise<PhotoSendResult>((r) => { finish = r; }));
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(3));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Uploading photos…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onPhotos).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    await waitFor(() => expect(screen.queryByText('Uploading photos…')).toBeNull());
  });

  it('shows the server message when the job could not start', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: false, reason: 'failed', message: 'Reels are paused.' }));
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(3));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Reels are paused.')).toBeInTheDocument();
  });

  it('rejects HEIC photos with the format line and removes a photo with its x button', async () => {
    const user = userEvent.setup();
    render(<Reel />);
    await user.upload(input(), [img('a.jpg'), img('b.heic', 'image/heic')]);
    expect(screen.getByText('Use JPG, PNG or WebP photos.')).toBeInTheDocument();
    expect(removeButtons()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Remove photo a.jpg' }));
    expect(removeButtons()).toHaveLength(0);
  });

  it('drop during upload is refused with the wait line', async () => {
    const user = userEvent.setup();
    let finish: (r: PhotoSendResult) => void = () => {};
    const onPhotos = vi.fn(() => new Promise<PhotoSendResult>((r) => { finish = r; }));
    const addFilesRef = { current: null } as MutableRefObject<((files: File[]) => void) | null>;
    render(<Reel onPhotos={onPhotos} addFilesRef={addFilesRef} />);
    await user.upload(input(), photos(3));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    act(() => addFilesRef.current?.(photos(2)));
    expect(screen.getByText('Wait for the photos to finish uploading.')).toBeInTheDocument();
    expect(removeButtons()).toHaveLength(3);
    finish({ ok: false, reason: 'upload' });
    await waitFor(() => expect(screen.queryByText('Uploading photos…')).toBeNull());
    expect(removeButtons()).toHaveLength(3);
  });

  it('text typed during upload survives a successful send', async () => {
    const user = userEvent.setup();
    let finish: (r: PhotoSendResult) => void = () => {};
    const onPhotos = vi.fn(() => new Promise<PhotoSendResult>((r) => { finish = r; }));
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), photos(3));
    const box = screen.getByPlaceholderText('Ask Echo') as HTMLTextAreaElement;
    await user.type(box, 'sent note');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.type(box, ' plus more');
    finish({ ok: true });
    await waitFor(() => expect(removeButtons()).toHaveLength(0));
    expect(box.value).toBe('sent note plus more');
  });

  it('text matching what was sent is cleared on success', async () => {
    const user = userEvent.setup();
    render(<Reel />);
    await user.upload(input(), photos(3));
    const box = screen.getByPlaceholderText('Ask Echo') as HTMLTextAreaElement;
    await user.type(box, 'note');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('switching conversations clears staged photos and the voice memo', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Reel resetKey="a" />);
    await user.upload(input(), [...photos(3), new File(['a'], 'memo.m4a', { type: 'audio/mp4' })]);
    expect(removeButtons()).toHaveLength(3);
    rerender(<Reel resetKey="b" />);
    expect(removeButtons()).toHaveLength(0);
    expect(screen.queryByText('memo.m4a')).toBeNull();
  });

  it('Enter sends staged photos', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn(async (): Promise<PhotoSendResult> => ({ ok: true }));
    const onSend = vi.fn();
    render(<Reel onPhotos={onPhotos} onSend={onSend} />);
    const files = photos(3);
    await user.upload(input(), files);
    await user.type(screen.getByPlaceholderText('Ask Echo'), 'hi{Enter}');
    expect(onPhotos).toHaveBeenCalledWith(files, 'hi', undefined);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('a voice memo alone shows the minimum photos line', async () => {
    const user = userEvent.setup();
    const onPhotos = vi.fn();
    render(<Reel onPhotos={onPhotos} />);
    await user.upload(input(), new File(['a'], 'memo.m4a', { type: 'audio/mp4' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Add at least 3 photos for a reel.')).toBeInTheDocument();
    expect(onPhotos).not.toHaveBeenCalled();
  });
});
