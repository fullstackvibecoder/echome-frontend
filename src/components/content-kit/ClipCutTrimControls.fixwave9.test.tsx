// Fix wave 9 at the cut panel.
//   Follow-up 3: a trim that does not go through while the panel is collapsed (after Done) says so in the
//   collapsed view. Before, the error showed only in the open panel, so these landed silently (Q2e, Q2f).
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const trim = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim, resetTrim, getTrimStatus } } }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

import { ClipCutTrimControls } from './ClipCutTrimControls';
import { status, trimmed, baseProps, advance, resetCutsSession } from './__fixtures__/cutPanel';

beforeEach(() => {
  vi.useFakeTimers();
  resetCutsSession();
  trim.mockReset().mockResolvedValue({ success: true });
  resetTrim.mockReset().mockResolvedValue({ success: true });
  getTrimStatus.mockReset().mockImplementation(async () => status());
});
afterEach(() => vi.useRealTimers());

/** Opens the panel, removes cut 2, presses Apply, then Done: the panel is collapsed while the job is out. */
async function applyThenCollapse() {
  fireEvent.click(screen.getByText('Adjust cuts'));
  await advance(10);
  fireEvent.click(screen.getByLabelText('Remove cut 2'));
  fireEvent.click(screen.getByText('Apply cuts'));
  await advance(10);
  fireEvent.click(screen.getByText('Done'));
  await advance(10);
  expect(screen.getByText('Adjust cuts')).toBeInTheDocument();
}

describe('follow-up 3: the collapsed panel says when a trim did not go through', () => {
  it('Q2e: a start lost before it reached the server: the collapsed panel shows the error', async () => {
    const p = baseProps();
    trim.mockRejectedValue(new Error('Network Error'));
    render(<ClipCutTrimControls {...p} />);
    await advance(10);
    await applyThenCollapse();
    await advance(10000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Adjust cuts')).toBeInTheDocument();
    expect(screen.getByText('The cuts did not change. Network Error')).toBeInTheDocument();
    expect(screen.getByText('3 of 3 cuts kept')).toBeInTheDocument();
  });

  it('Q2f: a job that fails: the collapsed panel shows the job error', async () => {
    const p = baseProps();
    render(<ClipCutTrimControls {...p} />);
    await advance(10);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'processing' }));
    await applyThenCollapse();
    await advance(3000);
    getTrimStatus.mockImplementation(async () => status({ trimStatus: 'failed', trimError: 'The render failed.' }));
    await advance(3000);
    expect(p.onTrimFailed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('The cuts did not change. The render failed.')).toBeInTheDocument();
  });

  it('a later Apply that lands clears it', async () => {
    const p = baseProps();
    trim.mockRejectedValueOnce(new Error('Network Error'));
    render(<ClipCutTrimControls {...p} />);
    await advance(10);
    await applyThenCollapse();
    await advance(10000);
    expect(screen.getByText('The cuts did not change. Network Error')).toBeInTheDocument();
    // The failed Apply left cut 2 marked for removal: Apply again, then Done.
    getTrimStatus.mockImplementation(async () => trimmed());
    fireEvent.click(screen.getByText('Adjust cuts'));
    await advance(10);
    fireEvent.click(screen.getByText('Apply cuts'));
    await advance(10);
    fireEvent.click(screen.getByText('Done'));
    await advance(3000);
    expect(p.onTrimApplied).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/The cuts did not change/)).not.toBeInTheDocument();
    expect(screen.getByText('2 of 3 cuts kept')).toBeInTheDocument();
  });
});
