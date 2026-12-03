import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RequestedOutput, SendExtras } from '@/lib/just-echo-client';
import type { EchoFileKind, FileChoice } from '@/lib/just-echo/echo-files';

const transcribeVoice = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: { kbContent: { transcribeVoice: (...a: unknown[]) => transcribeVoice(...a) } },
}));

import { EchoBox } from './EchoBox';

type SendFn = (t: string, o?: RequestedOutput[], e?: SendExtras) => void | Promise<boolean | void>;
type FileFn = (f: File, k: EchoFileKind, c: FileChoice, o: RequestedOutput[]) => Promise<string | void>;

function Harness({
  onSend = vi.fn() as unknown as SendFn,
  onFile,
  onAttachVideo,
  initial = '',
}: {
  onSend?: SendFn;
  onFile?: FileFn;
  onAttachVideo?: (f: File, o: RequestedOutput[]) => void;
  initial?: string;
}) {
  const [v, setV] = useState(initial);
  return <EchoBox onSend={onSend} disabled={false} placeholder="Ask Echo" value={v} onChange={setV} onFile={onFile} onAttachVideo={onAttachVideo} />;
}

const input = () => screen.getByTestId('echo-video-input') as HTMLInputElement;
const pick = (file: File) => fireEvent.change(input(), { target: { files: [file] } });
const bigFile = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('EchoBox mic', () => {
  class FakeRecorder {
    static instances: FakeRecorder[] = [];
    static isTypeSupported = () => true;
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor(public stream: unknown) {
      FakeRecorder.instances.push(this);
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['a'], { type: 'audio/webm' }) });
      this.onstop?.();
    }
  }
  const stopTrack = vi.fn();

  beforeEach(() => {
    FakeRecorder.instances = [];
    transcribeVoice.mockReset();
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }) },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('records, shows the timer and stop, then puts the transcript in the draft without sending', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    transcribeVoice.mockResolvedValue({ success: true, text: 'my spoken idea' });
    render(<Harness onSend={onSend} initial="Start:" />);
    await user.click(screen.getByRole('button', { name: 'Record a voice note' }));
    expect(await screen.findByText(/Recording/)).toBeInTheDocument();
    expect(screen.getByText('0:00')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Stop/ }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    await waitFor(() => expect((screen.getByPlaceholderText('Ask Echo') as HTMLTextAreaElement).value).toBe('Start: my spoken idea'));
    expect(transcribeVoice).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('Start: my spoken idea');
  });

  it('shows an error when transcription fails and leaves the draft alone', async () => {
    const user = userEvent.setup();
    transcribeVoice.mockRejectedValue(new Error('nope'));
    render(<Harness initial="keep" />);
    await user.click(screen.getByRole('button', { name: 'Record a voice note' }));
    await user.click(await screen.findByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Transcription failed');
    expect((screen.getByPlaceholderText('Ask Echo') as HTMLTextAreaElement).value).toBe('keep');
  });

  it('shows the blocked-microphone message', async () => {
    const user = userEvent.setup();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValue(new DOMException('x', 'NotAllowedError'));
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Record a voice note' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Microphone access is blocked');
  });

  it('hides the mic when the browser cannot record', () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Record a voice note' })).toBeNull();
  });
});

describe('EchoBox files', () => {
  it('a PDF offers only Add to my Voice and routes it as a document', async () => {
    const onFile = vi.fn().mockResolvedValue(undefined);
    render(<Harness onFile={onFile} onAttachVideo={vi.fn()} />);
    const pdf = new File(['x'], 'plan.pdf', { type: 'application/pdf' });
    pick(pdf);
    expect(screen.getByRole('group', { name: 'What to do with plan.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make content from it' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(onFile).toHaveBeenCalledWith(pdf, 'document', 'voice', []);
    await waitFor(() => expect(screen.queryByRole('group', { name: 'What to do with plan.pdf' })).toBeNull());
  });

  it('a txt file offers both choices and passes the picked outputs', async () => {
    const onFile = vi.fn().mockResolvedValue(undefined);
    render(<Harness onFile={onFile} onAttachVideo={vi.fn()} />);
    const txt = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    pick(txt);
    await userEvent.click(screen.getByRole('button', { name: 'Blog' }));
    await userEvent.click(screen.getByRole('button', { name: 'Make content from it' }));
    expect(onFile).toHaveBeenCalledWith(txt, 'text', 'content', ['blog']);
  });

  it('audio and mbox route by kind', async () => {
    const onFile = vi.fn().mockResolvedValue(undefined);
    render(<Harness onFile={onFile} onAttachVideo={vi.fn()} />);
    const audio = new File(['a'], 'memo.m4a', { type: '' });
    pick(audio);
    expect(screen.getByRole('button', { name: 'Make content from it' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(onFile).toHaveBeenLastCalledWith(audio, 'audio', 'voice', []);
    const mbox = new File(['From x'], 'Sent.mbox', { type: '' });
    await waitFor(() => expect(screen.queryByRole('group', { name: /memo.m4a/ })).toBeNull());
    pick(mbox);
    expect(screen.queryByRole('button', { name: 'Make content from it' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(onFile).toHaveBeenLastCalledWith(mbox, 'mbox', 'voice', []);
  });

  it('refuses legacy .doc and unknown types with a plain line', () => {
    render(<Harness onFile={vi.fn()} onAttachVideo={vi.fn()} />);
    pick(new File(['x'], 'old.doc', { type: 'application/msword' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Save it as .docx or PDF');
    pick(new File(['x'], 'a.zip', { type: 'application/zip' }));
    expect(screen.getByRole('alert')).toHaveTextContent('video, audio, PDF, DOCX, TXT, MD and MBOX');
  });

  it('keeps the file and shows the error when the work fails', async () => {
    const onFile = vi.fn().mockResolvedValue('That did not go through. Try again.');
    render(<Harness onFile={onFile} onAttachVideo={vi.fn()} />);
    pick(new File(['x'], 'plan.pdf', { type: 'application/pdf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That did not go through');
    expect(screen.getByRole('group', { name: 'What to do with plan.pdf' })).toBeInTheDocument();
  });

  it('a video still goes to the video path, and a 5 GB+ video is refused with a compress hint', () => {
    const onAttachVideo = vi.fn();
    render(<Harness onFile={vi.fn()} onAttachVideo={onAttachVideo} />);
    const video = new File(['v'], 'a.mp4', { type: 'video/mp4' });
    pick(video);
    expect(onAttachVideo).toHaveBeenCalledWith(video, []);
    onAttachVideo.mockClear();
    pick(bigFile('huge.mp4', 'video/mp4', 6 * 1024 ** 3));
    expect(onAttachVideo).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('compress-video');
  });

  it('a 2 GB+ video goes ahead with a compress note', () => {
    const onAttachVideo = vi.fn();
    render(<Harness onFile={vi.fn()} onAttachVideo={onAttachVideo} />);
    pick(bigFile('big.mp4', 'video/mp4', 3 * 1024 ** 3));
    expect(onAttachVideo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Compressing first is faster');
  });
});

describe('EchoBox video link ownership', () => {
  const YT = 'https://www.youtube.com/watch?v=abc123';

  it('asks whose video it is and blocks the send until answered', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial={YT} />);
    expect(screen.getByRole('button', { name: 'This is me' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('whose video');
  });

  it('This is me sends videoOwner own', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial={YT} />);
    await user.click(screen.getByRole('button', { name: 'This is me' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend.mock.calls[0][0]).toBe(YT);
    expect(onSend.mock.calls[0][2]).toEqual({ videoOwner: 'own' });
  });

  it("Someone else's reveals a take field and sends it", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial={YT} />);
    expect(screen.queryByLabelText('Your take (optional)')).toBeNull();
    await user.click(screen.getByRole('button', { name: "Someone else's" }));
    await user.type(screen.getByLabelText('Your take (optional)'), 'I disagree');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0][2]).toEqual({ videoOwner: 'other', take: 'I disagree' });
  });

  it("Someone else's with no take sends no take", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial={YT} />);
    await user.click(screen.getByRole('button', { name: "Someone else's" }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend.mock.calls[0][2]).toEqual({ videoOwner: 'other' });
  });

  it('Loom and Drive links count as own with no chips', async () => {
    const user = userEvent.setup();
    for (const url of ['https://www.loom.com/share/abc123', 'https://drive.google.com/file/d/xyz/view']) {
      const onSend = vi.fn();
      const { unmount } = render(<Harness onSend={onSend} initial={url} />);
      expect(screen.queryByRole('button', { name: 'This is me' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(onSend.mock.calls[0][2]).toEqual({ videoOwner: 'own' });
      unmount();
    }
  });

  it('plain text with no video link shows no chips', () => {
    render(<Harness initial="just an idea" />);
    expect(screen.queryByRole('button', { name: 'This is me' })).toBeNull();
  });
});

describe('EchoBox make content or add to my Voice', () => {
  it('shows no toggle on an empty box', () => {
    render(<Harness />);
    expect(screen.queryByRole('group', { name: 'What to do with this' })).toBeNull();
  });

  it('Add to my Voice sends addToVoice, hides the output chips, and resets after', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="my opinion on pricing" />);
    await user.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(screen.queryByRole('group', { name: 'Outputs' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('my opinion on pricing', undefined, { addToVoice: true });
    expect(screen.getByRole('button', { name: 'Make content' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a pasted video link in Voice mode asks no ownership question', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(<Harness onSend={onSend} initial="https://www.youtube.com/watch?v=abc123" />);
    await user.click(screen.getByRole('button', { name: 'Add to my Voice' }));
    expect(screen.queryByRole('button', { name: 'This is me' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend.mock.calls[0][2]).toEqual({ addToVoice: true });
  });

  it('refuses a paste over 15000 characters', async () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    fireEvent.change(screen.getByPlaceholderText('Ask Echo'), { target: { value: 'a'.repeat(15001) } });
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('too long');
  });

  it('sends a paste of exactly 15000 characters', async () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    fireEvent.change(screen.getByPlaceholderText('Ask Echo'), { target: { value: 'a'.repeat(15000) } });
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    });
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
