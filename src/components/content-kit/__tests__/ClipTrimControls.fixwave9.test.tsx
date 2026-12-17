// Fix wave 9, follow-up 1, on the live single-window trim. The editor opened on a parent copy that was
// stale on the trim (a trim or Reset made through MCP or in another tab), and the editor's read then gave
// the panel the server's copy. A lost Apply or Reset that never reached the server must say "Network
// Error", as on main, never "Trim applied.": the mark the start takes follows the editor's read. Reset to
// original follows it too.
import { render, act, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn(), success: vi.fn() }) }));

import { ClipTrimControls } from '../ClipTrimControls';

/** GET .../trim for the clip: idle, untrimmed, 10 to 40. */
const read = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false, startTime: 10, endTime: 40,
    originalStartTime: 10, originalEndTime: 40, duration: 30, media: { url: 'https://x/master.mp4', thumbnailUrl: null }, ...extra,
  },
});
/** Trimmed elsewhere to 12 to 40. */
const TRIMMED = { isTrimmed: true, startTime: 12, endTime: 40, media: { url: 'https://x/trim1.mp4', thumbnailUrl: null } };
const props = (over: Record<string, unknown> = {}) => ({
  uploadId: 'u1', clipId: 'c1', startTime: 10, endTime: 40, originalStartTime: 10, originalEndTime: 40, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed', videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimStart: vi.fn(), onTrimFailed: vi.fn(), onTrimApplied: vi.fn(), ...over,
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const nudgeIn = (n: number) => {
  const handle = screen.getByLabelText('Trim in point');
  for (let i = 0; i < n; i += 1) fireEvent.keyDown(handle, { key: 'ArrowRight' });
};
/** The request is lost on the network before the server sees it. */
const neverReached = () => Promise.reject(new Error('Network Error'));

beforeEach(() => {
  vi.useFakeTimers();
  trim.mockReset();
  resetTrim.mockReset();
  getTrimStatus.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('follow-up 1: the editor opened on a stale copy of the trim', () => {
  it('T5: a lost Apply that never reached the server says "Network Error", as on main, not "Trim applied."', async () => {
    const p = props();
    trim.mockImplementation(neverReached);
    getTrimStatus.mockImplementation(async () => read(TRIMMED));
    // First render: the parent's copy (untrimmed). Then the editor's read: trimmed elsewhere to 12 to 40.
    const view = render(<ClipTrimControls {...p} />);
    view.rerender(<ClipTrimControls {...p} startTime={12} endTime={40} isTrimmed />);
    await advance(10);
    nudgeIn(40);
    fireEvent.click(screen.getByText('Apply trim'));
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    await advance(10000);
    expect(p.onTrimApplied).not.toHaveBeenCalled();
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Network Error')).toBeInTheDocument();
    expect(screen.queryByText('Trim applied.')).not.toBeInTheDocument();
  });

  it('the same for Reset: Reset to original is offered after the read, and a lost Reset that never reached the server says "Network Error"', async () => {
    const p = props();
    resetTrim.mockImplementation(neverReached);
    getTrimStatus.mockImplementation(async () => read(TRIMMED));
    const view = render(<ClipTrimControls {...p} />);
    view.rerender(<ClipTrimControls {...p} startTime={12} endTime={40} isTrimmed />);
    await advance(10);
    fireEvent.click(screen.getByText('Reset to original'));
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    await advance(10000);
    expect(p.onTrimApplied).not.toHaveBeenCalled();
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Network Error')).toBeInTheDocument();
    expect(screen.queryByText('Trim applied.')).not.toBeInTheDocument();
  });

  it('the other way: a copy that said trimmed, read as untrimmed (reset elsewhere), offers no Reset to original', async () => {
    const p = props({ startTime: 12, endTime: 40, isTrimmed: true });
    const view = render(<ClipTrimControls {...p} />);
    expect(screen.getByText('Reset to original')).toBeInTheDocument();
    view.rerender(<ClipTrimControls {...p} startTime={10} endTime={40} isTrimmed={false} />);
    await advance(10);
    expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
  });

  it("a Reset that lands here hides Reset to original while the editor's copy still says trimmed, until it reads again", async () => {
    const p = props({ startTime: 12, endTime: 40, isTrimmed: true });
    resetTrim.mockResolvedValue({ success: true });
    getTrimStatus.mockImplementation(async () => read());
    const view = render(<ClipTrimControls {...p} />);
    fireEvent.click(screen.getByText('Reset to original'));
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Trim applied.')).toBeInTheDocument();
    expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
    // The editor's copy moves the bounds now and the trim flag only when its read-back comes in.
    view.rerender(<ClipTrimControls {...p} startTime={10} endTime={40} isTrimmed />);
    expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
    view.rerender(<ClipTrimControls {...p} startTime={10} endTime={40} isTrimmed={false} />);
    expect(screen.queryByText('Reset to original')).not.toBeInTheDocument();
  });
});
