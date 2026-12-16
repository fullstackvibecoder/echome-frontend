// Fix wave 5 nit: a re-read that finds the job still processing keeps following it, without telling
// the modal a second time that a trim started.
import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

import { ClipCutTrimControls, resetCutsSessionForTests } from './ClipCutTrimControls';

const cut = (n: number, start: number, end: number) => ({
  n, start, end, removed: false, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20,
});
const status = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1,
    cuts: [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)], ...extra,
  },
});
const baseProps = () => ({
  uploadId: 'upload-1', clipId: 'clip-1', refreshKey: 0, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed',
  videoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(), onOpenChange: vi.fn(), onTrimStart: vi.fn(), onTrimFailed: vi.fn(),
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  resetCutsSessionForTests();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset().mockImplementation(async () => status());
});
afterEach(() => vi.useRealTimers());

describe('a re-read that finds the job processing', () => {
  it('does not call onTrimStart a second time, and the job is still followed until it lands', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = baseProps();
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'idle', isTrimmed: true }));
    await advance(5000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
  });

  it('after that job landed, a later read that finds a new job running tells the modal again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = baseProps();
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'idle', isTrimmed: true }));
    await advance(5000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    // Another tab starts a trim; a landing seen elsewhere bumps refreshKey and the read says processing.
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing', isTrimmed: true }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
  });

  it('a job that failed lets a later read that finds a new job running tell the modal again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = baseProps();
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'failed', trimError: 'x' }));
    await advance(5000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
  });

  it('another clip whose job is running is told about on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = baseProps();
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    view.rerender(<ClipCutTrimControls {...p} clipId="clip-2" />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
  });
});
