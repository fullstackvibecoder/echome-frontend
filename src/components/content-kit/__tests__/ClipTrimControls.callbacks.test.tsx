import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

  it('reports the start, and a failed start', async () => {
    trim.mockRejectedValue(new Error('nope'));
    const { onTrimStart, onTrimFailed } = setup();
    dragIn();
    fireEvent.click(screen.getByRole('button', { name: /apply/i }));
    expect(onTrimStart).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onTrimFailed).toHaveBeenCalledTimes(1));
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
