import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';

const trim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, getTrimStatus, resetTrim: vi.fn() } } }));

import { ClipTrimControls } from '../ClipTrimControls';

function setup() {
  const onTrimStart = vi.fn();
  const onTrimFailed = vi.fn();
  const onTrimApplied = vi.fn();
  render(
    <ClipTrimControls
      uploadId="u1" clipId="c1" startTime={0} endTime={20} originalStartTime={0} originalEndTime={20}
      isTrimmed={false} trimStatus="idle" videoRef={React.createRef()}
      onTrimStart={onTrimStart} onTrimFailed={onTrimFailed} onTrimApplied={onTrimApplied}
    />,
  );
  return { onTrimStart, onTrimFailed, onTrimApplied };
}

// Move the in handle so Apply is enabled.
function dragIn() {
  const handle = screen.getAllByRole('slider')[0];
  fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
}

describe('ClipTrimControls start and failure callbacks', () => {
  beforeEach(() => {
    trim.mockReset();
    getTrimStatus.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('reports the start, and a start the server refused', async () => {
    trim.mockRejectedValue({ response: { status: 400, data: { error: { code: 'TOO_SHORT', message: 'nope' } } } });
    const { onTrimStart, onTrimFailed } = setup();
    dragIn();
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onTrimStart).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onTrimFailed).toHaveBeenCalledTimes(1));
    expect(getTrimStatus).not.toHaveBeenCalled();
  });

  // Fix wave 8, follow-up 1 (L1 for the single-window trim, live for every user): the start reached the
  // server and its job committed, but the answer was lost. The job is followed and lands applied, with
  // the new video, instead of a failed that leaves the editor on the old one.
  it('a start whose answer was lost, and whose job committed, lands applied with the new video', async () => {
    trim.mockRejectedValue(new Error('Network Error'));
    getTrimStatus.mockResolvedValue({
      data: {
        trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20,
        media: { url: 'https://x/trim1.mp4', thumbnailUrl: null },
      },
    });
    const { onTrimStart, onTrimFailed, onTrimApplied } = setup();
    dragIn();
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onTrimStart).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onTrimApplied).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(onTrimApplied.mock.calls[0][0]).toEqual({ url: 'https://x/trim1.mp4', thumbnailUrl: null });
    expect(onTrimFailed).not.toHaveBeenCalled();
  });

  // Fix wave 9: a read that shows nothing moved is followed by 3 more (1.5 s apart) before it says failed,
  // so this one runs on fake timers.
  it('a start whose answer was lost, and which never ran, lands failed once and says why', async () => {
    vi.useFakeTimers();
    trim.mockRejectedValue(new Error('Network Error'));
    getTrimStatus.mockResolvedValue({
      data: {
        trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false, startTime: 0, endTime: 20,
        media: { url: 'https://x/master.mp4', thumbnailUrl: null },
      },
    });
    const { onTrimFailed, onTrimApplied } = setup();
    dragIn();
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onTrimFailed).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(onTrimFailed).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(onTrimFailed).toHaveBeenCalledTimes(1);
    expect(onTrimApplied).not.toHaveBeenCalled();
    expect(screen.getByText('Network Error')).toBeInTheDocument();
  });

  it('reports a job that finishes as failed', async () => {
    trim.mockResolvedValue({});
    getTrimStatus.mockResolvedValue({ data: { trimStatus: 'failed', trimError: 'x', trimNotes: null, isTrimmed: false } });
    const { onTrimStart, onTrimFailed, onTrimApplied } = setup();
    dragIn();
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onTrimStart).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onTrimFailed).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(onTrimApplied).not.toHaveBeenCalled();
  });
});
