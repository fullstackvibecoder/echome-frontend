import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: string[] = [];
const upload = vi.fn();
const process = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: { clips: { upload: (...a: unknown[]) => upload(...a), process: (...a: unknown[]) => process(...a) } },
}));
const duration = vi.fn();
vi.mock('@/lib/video-duration', async (orig) => ({
  ...(await orig<typeof import('@/lib/video-duration')>()),
  getVideoDurationSeconds: (...a: unknown[]) => duration(...a),
}));
const attach = vi.fn();
vi.mock('@/lib/just-echo-client', () => ({
  attachVideoJob: (...a: unknown[]) => attach(...a),
}));

import { useEchoVideoUpload } from '../useEchoVideoUpload';

const video = () => new File(['x'], 'talk.mp4', { type: 'video/mp4' });

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  duration.mockResolvedValue(600);
  upload.mockImplementation(async () => {
    calls.push('upload');
    return { success: true, data: { upload: { id: 'up1' } } };
  });
  process.mockImplementation(async () => {
    calls.push('process');
    return { success: true, data: { jobId: 'j1' } };
  });
  attach.mockImplementation(async () => {
    calls.push('attach');
    return { event: {} };
  });
});

describe('useEchoVideoUpload', () => {
  it('uploads, processes with the outputs, then attaches, in that order', async () => {
    const getConversationId = vi.fn().mockResolvedValue('c1');
    const onAccepted = vi.fn();
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId, onAccepted }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(video(), ['clips']);
    });
    expect(res).toEqual({ uploadId: 'up1' });
    expect(calls).toEqual(['upload', 'process', 'attach']);
    expect(upload.mock.calls[0][0]).toMatchObject({ sourceType: 'upload' });
    expect(process).toHaveBeenCalledWith('up1', { outputs: ['clips'] });
    expect(attach).toHaveBeenCalledWith('c1', 'up1', ['clips']);
    expect(onAccepted).toHaveBeenCalledWith(expect.any(File), 600);
    expect(result.current.durationHint).toBeNull();
  });

  it('passes non-clips outputs to process', async () => {
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    await act(async () => {
      await result.current.start(video(), ['clips', 'carousel']);
    });
    expect(process).toHaveBeenCalledWith('up1', { outputs: ['clips', 'carousel'] });
    expect(attach).toHaveBeenCalledWith('c1', 'up1', ['clips', 'carousel']);
  });

  it('sends no outputs to process when none are chosen', async () => {
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    await act(async () => {
      await result.current.start(video(), []);
    });
    expect(process).toHaveBeenCalledWith('up1', {});
  });

  it('retries attach once and succeeds when the second try works', async () => {
    attach.mockReset();
    attach.mockRejectedValueOnce({ status: 500, message: 'boom' }).mockResolvedValueOnce({ event: {} });
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(video(), ['clips']);
    });
    expect(attach).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ uploadId: 'up1' });
  });

  it('returns a non-error started notice when attach fails twice, never the upload failure', async () => {
    attach.mockReset();
    attach.mockRejectedValue({ status: 500, message: 'boom' });
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    let res: any;
    await act(async () => {
      res = await result.current.start(video(), ['clips']);
    });
    expect(attach).toHaveBeenCalledTimes(2);
    expect(res.error).toBeUndefined();
    expect(res.uploadId).toBe('up1');
    expect(res.notice).toBe('It started. We will email you when it is ready, and you can find it in your Library.');
    expect(res.notice).not.toMatch(/did not go through/);
  });

  it('returns upgrade on a 402 and calls no upload endpoint', async () => {
    const getConversationId = vi.fn().mockRejectedValue({ status: 402, message: 'pay' });
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(video(), []);
    });
    expect(res).toMatchObject({ error: 'upgrade' });
    expect(upload).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
  });

  it('maps a 403 from the upload to limit', async () => {
    upload.mockRejectedValue({ response: { status: 403, data: { error: { message: 'Out of video minutes.' } } } });
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(video(), []);
    });
    expect(res).toEqual({ error: 'limit', message: 'Out of video minutes.' });
    expect(attach).not.toHaveBeenCalled();
  });

  it('sets the duration hint for a 2 minute file but does not block it', async () => {
    duration.mockResolvedValue(120);
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    await act(async () => {
      await result.current.start(video(), []);
    });
    expect(result.current.durationHint).toBe('5 to 30 minutes works best');
    expect(attach).toHaveBeenCalled();
  });

  it('sets the hint for a file over 30 minutes', async () => {
    duration.mockResolvedValue(31 * 60);
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    await act(async () => {
      await result.current.start(video(), []);
    });
    expect(result.current.durationHint).toBe('5 to 30 minutes works best');
  });

  it('rejects a non-video file before any network call', async () => {
    const getConversationId = vi.fn();
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(new File(['x'], 'notes.pdf', { type: 'application/pdf' }), []);
    });
    expect(res).toMatchObject({ error: 'failed' });
    expect(getConversationId).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(duration).not.toHaveBeenCalled();
  });

  it('treats a 409 on attach as already attached', async () => {
    attach.mockRejectedValue({ status: 409 });
    const { result } = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    let res: unknown;
    await act(async () => {
      res = await result.current.start(video(), []);
    });
    expect(res).toEqual({ uploadId: 'up1' });
  });
});

describe('time left', () => {
  it('times each step on its own clock and clears at the end', async () => {
    let now = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let onProgress: (p: number) => void = () => {};
    let onStage: (s: string) => void = () => {};
    let finish: () => void = () => {};
    upload.mockImplementation((_: unknown, p: (n: number) => void, st: (s: string) => void) => {
      onProgress = p;
      onStage = st;
      return new Promise(res => { finish = () => res({ success: true, data: { upload: { id: 'up1' } } }); });
    });
    const r = renderHook(() => useEchoVideoUpload({ getConversationId: async () => 'c1' }));
    let done: Promise<unknown> = Promise.resolve();
    await act(async () => { done = r.result.current.start(video(), []); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    act(() => { onStage('compressing'); });
    act(() => { now += 60_000; onProgress(50); });
    expect(r.result.current.timeLeft).toBe('About 1 min left.');

    // New step, new clock: 5 seconds into the upload is too soon to judge.
    act(() => { onStage('uploading'); });
    act(() => { now += 5_000; onProgress(50); });
    expect(r.result.current.timeLeft).toBeNull();

    await act(async () => { finish(); await done; });
    expect(r.result.current.timeLeft).toBeNull();
    spy.mockRestore();
  });
});
