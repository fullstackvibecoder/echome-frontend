// Fix wave 8 at the cut panel.
//   Follow-up 2: after a job lands, a read that was sent while it ran and answers "processing" late must
//   not open the job again (a second start and outcome for one job).
//   Follow-up 3: a clip change stops the old clip's poll, so its landing never reaches the new clip.
//   Follow-up 4 (M8): after a refused start, a re-read that sees a new job running follows it.
import { render, act, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn() } }));

import { ClipCutTrimControls, resetCutsSessionForTests } from './ClipCutTrimControls';
import { CUTS_TRIM_POLL_MAX_MS } from './useTrimJob';
import { cut, status, trimmed, baseProps, advance } from './__fixtures__/cutPanel';

const serve = (r: ReturnType<typeof status>) => getTrimStatus.mockImplementation(async () => r);
const refused = { response: { status: 400, data: { success: false, error: { code: 'TOO_SHORT', message: 'x' } } } };
/** clip-1 runs a job that removes its cut 2 and drops two typo fixes; clip-2 is idle. */
function twoClips() {
  const clip1 = { state: 'processing' as 'processing' | 'done' };
  const reads: string[] = [];
  getTrimStatus.mockImplementation(async (_u: string, clipId: string) => {
    reads.push(clipId);
    if (clipId !== 'clip-1') return status();
    return clip1.state === 'processing' ? status({ trimStatus: 'processing' }) : trimmed({ trimNotes: ['typo_fixes_dropped:2'] });
  });
  return { clip1, reads };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetCutsSessionForTests();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset();
  serve(status());
  toastWarning.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('follow-up 3: a clip change stops the old clip poll', () => {
  it('P1: switched during the slow check, the old clip is not read again, and its landing reaches nothing', async () => {
    const p = baseProps();
    const { clip1, reads } = twoClips();
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    await advance(CUTS_TRIM_POLL_MAX_MS + 5000);
    view.rerender(<ClipCutTrimControls {...p} clipId="clip-2" />);
    await advance(10);
    expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
    reads.length = 0;
    await advance(60000);
    clip1.state = 'done';
    await advance(20000);
    expect(reads.filter((c) => c === 'clip-1')).toEqual([]);
    expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
    expect(p.onTrimApplied).not.toHaveBeenCalled();
    expect(p.onTrimFailed).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it('P1b: switched 10 s into the job, the old job landing 5 s later shows nothing on the new clip', async () => {
    const p = baseProps();
    const { clip1, reads } = twoClips();
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10000);
    view.rerender(<ClipCutTrimControls {...p} clipId="clip-2" />);
    await advance(10);
    reads.length = 0;
    clip1.state = 'done';
    await advance(5000);
    expect(reads.filter((c) => c === 'clip-1')).toEqual([]);
    expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
    expect(screen.queryByText('Re-cutting your clip')).not.toBeInTheDocument();
    expect(p.onTrimApplied).not.toHaveBeenCalled();
    expect(p.onTrimFailed).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
  });
});

describe('follow-up 2: a stale "processing" after the job landed', () => {
  for (const end of ['failed', 'applied'] as const) {
    it(`a re-read sent while the job ran, answered after it landed ${end}, does not open it again`, async () => {
      const p = baseProps();
      serve(status({ trimStatus: 'processing' }));
      const view = render(<ClipCutTrimControls {...p} />);
      await advance(10);
      expect(p.onTrimStart).toHaveBeenCalledTimes(1);
      // A re-read goes out while the job runs; its answer ("processing") is held on the wire.
      let answer: (() => void) | null = null;
      getTrimStatus.mockImplementationOnce(
        () => new Promise((res) => { answer = () => res(status({ trimStatus: 'processing' })); }),
      );
      view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
      await advance(10);
      expect(answer).not.toBeNull();
      serve(end === 'failed' ? status({ trimStatus: 'failed', trimError: 'The render failed.' }) : trimmed());
      await advance(2000);
      expect(p.onTrimFailed).toHaveBeenCalledTimes(end === 'failed' ? 1 : 0);
      expect(p.onTrimApplied).toHaveBeenCalledTimes(end === 'applied' ? 1 : 0);
      await act(async () => { answer!(); });
      await advance(10000);
      expect(p.onTrimStart).toHaveBeenCalledTimes(1);
      expect(p.onTrimFailed.mock.calls.length + p.onTrimApplied.mock.calls.length).toBe(1);
      expect(screen.queryByText('Re-cutting your clip')).not.toBeInTheDocument();
    });
  }

  it('a re-read sent after the job landed still follows a new job it sees running', async () => {
    const p = baseProps();
    serve(status({ trimStatus: 'processing' }));
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    serve(status({ trimStatus: 'failed', trimError: 'The render failed.' }));
    await advance(2000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    serve(status({ trimStatus: 'processing' }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
    serve(trimmed());
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
  });
});

describe('follow-up 4 (M8): after a refused start, a re-read that sees a new job running follows it', () => {
  it('told the refusal once, then the new job: start, then one outcome when it lands', async () => {
    const p = baseProps();
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(10);
    fireEvent.click(screen.getByLabelText('Remove cut 2'));
    trim.mockRejectedValue(refused);
    fireEvent.click(screen.getByText('Apply cuts'));
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    // Another tab starts a trim, and a 409 in the editor makes the panel read again.
    serve(status({ trimStatus: 'processing' }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Re-cutting your clip')).toBeInTheDocument();
    serve(trimmed());
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cuts applied.')).toBeInTheDocument();
  });

  it('the same after a Reset the server answered with an error', async () => {
    const p = { ...baseProps(), isTrimmed: true };
    serve(trimmed());
    const view = render(<ClipCutTrimControls {...p} />);
    await advance(10);
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(10);
    resetTrim.mockRejectedValue({ response: { status: 500, data: { success: false, error: { code: 'INTERNAL', message: 'x' } } } });
    fireEvent.click(screen.getByText('Reset all'));
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(1);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    serve(trimmed({ trimStatus: 'processing' }));
    view.rerender(<ClipCutTrimControls {...p} refreshKey={1} />);
    await advance(10);
    expect(p.onTrimStart).toHaveBeenCalledTimes(2);
    serve(status({ cuts: [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)] }));
    await advance(2000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
  });
});
