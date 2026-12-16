import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const trimApi = vi.hoisted(() => vi.fn());
const getTrimStatus = vi.hoisted(() => vi.fn());
const resetTrim = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', () => ({ api: { clips: { trim: trimApi, getTrimStatus, resetTrim } } }));
vi.mock('sonner', () => ({ toast: { warning: toastWarning, error: vi.fn(), success: vi.fn() } }));

import { ClipTrimControls } from '../ClipTrimControls';

const media = { url: 'https://x/t.mp4', thumbnailUrl: null };
function renderControls(extra: Record<string, unknown> = {}) {
  const videoRef = { current: document.createElement('video') };
  return render(
    <ClipTrimControls
      uploadId="u1" clipId="c1" startTime={0} endTime={20} originalStartTime={0} originalEndTime={20}
      isTrimmed={false} trimStatus="idle" videoRef={videoRef} onTrimApplied={() => {}} {...extra}
    />,
  );
}

beforeEach(() => {
  [trimApi, getTrimStatus, resetTrim, toastWarning].forEach((m) => m.mockReset());
});

describe('ClipTrimControls notes and playhead', () => {
  it('typo_fixes_dropped:<n> shows a toast when the trim lands', async () => {
    trimApi.mockResolvedValue({});
    getTrimStatus.mockResolvedValue({
      data: { trimStatus: 'idle', trimError: null, trimNotes: ['typo_fixes_dropped:1'], isTrimmed: true, startTime: 3, endTime: 20, media },
    });
    renderControls();
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(screen.getByRole('slider', { name: /trim in point/i }), { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(toastWarning.mock.calls[0][0]).toBe('A typo fix was on words you trimmed, so it was removed.');
  });

  it('Set at playhead is disabled with a hint while the cleaned render plays', () => {
    renderControls({ playheadDisabled: true });
    const buttons = screen.getAllByRole('button', { name: /set at playhead/i });
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText('Turn on Show original to set by playhead')).toBeTruthy();
  });

  it('Set at playhead works when the cleaned render is not playing', () => {
    renderControls();
    screen.getAllByRole('button', { name: /set at playhead/i }).forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText('Turn on Show original to set by playhead')).toBeNull();
  });
});
