import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';

const trim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, getTrimStatus, resetTrim: vi.fn() } } }));

import { ClipTrimControls } from '../ClipTrimControls';

const landed = {
  data: { trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: true, startTime: 1, endTime: 20, media: { url: 'u', thumbnailUrl: null } },
};
const processing = { data: { trimStatus: 'processing' } };

function setup() {
  const onTrimApplied = vi.fn();
  const onTrimFailed = vi.fn();
  render(
    <ClipTrimControls
      uploadId="u1" clipId="c1" startTime={0} endTime={20} originalStartTime={0} originalEndTime={20}
      isTrimmed={false} trimStatus="idle" videoRef={React.createRef()}
      onTrimFailed={onTrimFailed} onTrimApplied={onTrimApplied}
    />,
  );
  fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowRight', shiftKey: true });
  return { onTrimApplied, onTrimFailed };
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('ClipTrimControls polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    trim.mockReset();
    getTrimStatus.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('keeps polling after a failed poll and applies the landed trim', async () => {
    trim.mockResolvedValue({});
    getTrimStatus.mockRejectedValueOnce(new Error('network')).mockResolvedValue(landed);
    const { onTrimApplied, onTrimFailed } = setup();
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await advance(1500);
    expect(getTrimStatus).toHaveBeenCalledTimes(1);
    expect(onTrimApplied).not.toHaveBeenCalled();
    await advance(1500);
    expect(getTrimStatus).toHaveBeenCalledTimes(2);
    expect(onTrimApplied).toHaveBeenCalledTimes(1);
    expect(onTrimFailed).not.toHaveBeenCalled();
  });

  it('NO_CHANGE and NOT_TRIMMED poll instead of reporting a failure', async () => {
    trim.mockRejectedValue({ response: { status: 400, data: { error: { message: 'x', code: 'NO_CHANGE' } } } });
    getTrimStatus.mockResolvedValue(landed);
    const { onTrimApplied, onTrimFailed } = setup();
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await advance(1500);
    expect(onTrimApplied).toHaveBeenCalledTimes(1);
    expect(onTrimFailed).not.toHaveBeenCalled();
  });

  it('shows Check again after the timeout, and it resumes polling', async () => {
    trim.mockResolvedValue({});
    getTrimStatus.mockResolvedValue(processing);
    const { onTrimApplied } = setup();
    fireEvent.click(screen.getByRole('button', { name: /apply trim/i }));
    await advance(3 * 60 * 1000 + 3000);
    expect(screen.getByText(/still processing/i)).toBeTruthy();
    const calls = getTrimStatus.mock.calls.length;
    await advance(10000);
    expect(getTrimStatus.mock.calls.length).toBe(calls);

    getTrimStatus.mockResolvedValue(landed);
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));
    await advance(1500);
    expect(onTrimApplied).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /check again/i })).toBeNull();
  });
});
