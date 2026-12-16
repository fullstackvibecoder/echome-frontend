import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const scheduleFanout = vi.fn();
const createReminder = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: {
    socialPosting: {
      listAccounts: () => Promise.resolve({ success: true, data: { accounts: [{ platform: 'instagram' }] } }),
      scheduleFanout: (...a: unknown[]) => scheduleFanout(...a),
      createReminder: (...a: unknown[]) => createReminder(...a),
    },
  },
}));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: toastSuccess, error: toastError }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({
  // linkedin is selected but not connected, so Schedule turns it into a reminder row
  PlatformMultiPicker: ({ onChange }: { onChange: (v: string[]) => void }) => (
    <button type="button" onClick={() => onChange(['instagram', 'linkedin'])}>pick</button>
  ),
}));

import { VisualPostActions } from './VisualPostActions';
import { postStoppedError } from './postStopped';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('VisualPostActions waits before reading media', () => {
  beforeEach(() => {
    scheduleFanout.mockReset().mockResolvedValue({ success: true, data: { failures: [] } });
    createReminder.mockReset().mockResolvedValue({ success: true });
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it('Schedule sends nothing until beforeSubmit resolves, then fanout and reminder rows carry the urls read after the wait', async () => {
    const gate = deferred();
    let urls = ['https://x/1-small.png'];
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="carousel:kit1"
        caption="a caption"
        mediaUrls={['https://x/1-small.png']}
        getMediaUrls={() => urls}
        beforeSubmit={() => gate.promise}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('pick'));
    fireEvent.click(screen.getByText('Schedule'));
    const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
    fireEvent.click(screen.getByText('Confirm schedule'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(createReminder).not.toHaveBeenCalled();
    urls = ['https://x/1-large.png'];
    await act(async () => { gate.resolve(); });
    await act(async () => {});
    expect(scheduleFanout.mock.calls[0][0].media_urls).toEqual(['https://x/1-large.png']);
    expect(createReminder.mock.calls[0][0].platform).toBe('linkedin');
    expect(createReminder.mock.calls[0][0].media_urls).toEqual(['https://x/1-large.png']);
  });

  it('Post now sends nothing until beforeSubmit resolves, then uses the urls read after the wait', async () => {
    const gate = deferred();
    let urls = ['https://x/1-small.png'];
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="carousel:kit1"
        caption="a caption"
        mediaUrls={['https://x/1-small.png']}
        getMediaUrls={() => urls}
        beforeSubmit={() => gate.promise}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('Post now'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    urls = ['https://x/1-large.png'];
    await act(async () => { gate.resolve(); });
    await act(async () => {});
    expect(scheduleFanout.mock.calls[0][0].media_urls).toEqual(['https://x/1-large.png']);
  });

  it('Post now stops when beforeSubmit rejects: no request, one message, no success toast', async () => {
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="clip:c1"
        caption="a caption"
        mediaUrls={['https://x/clip.mp4']}
        beforeSubmit={() => Promise.reject(new Error("Your last caption edit didn't save."))}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('Post now'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(createReminder).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith("Your last caption edit didn't save.");
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('Schedule stops when beforeSubmit rejects: no fanout, no reminder row, one message', async () => {
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="clip:c1"
        caption="a caption"
        mediaUrls={['https://x/clip.mp4']}
        beforeSubmit={() => Promise.reject(new Error("Your last caption edit didn't save."))}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('pick'));
    fireEvent.click(screen.getByText('Schedule'));
    const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
    fireEvent.click(screen.getByText('Confirm schedule'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(createReminder).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('Post now stops without a second message when the rejection says the save path already told the user', async () => {
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="clip:c1"
        caption="a caption"
        mediaUrls={['https://x/clip.mp4']}
        beforeSubmit={() => Promise.reject(postStoppedError())}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('Post now'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('Schedule stops without a second message for the same rejection', async () => {
    render(
      <VisualPostActions
        contentKitId="kit1"
        sourceOutputId="clip:c1"
        caption="a caption"
        mediaUrls={['https://x/clip.mp4']}
        beforeSubmit={() => Promise.reject(postStoppedError())}
      />,
    );
    await act(async () => {});
    fireEvent.click(await screen.findByText('pick'));
    fireEvent.click(screen.getByText('Schedule'));
    const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2030-01-01T10:00' } });
    fireEvent.click(screen.getByText('Confirm schedule'));
    await act(async () => {});
    expect(scheduleFanout).not.toHaveBeenCalled();
    expect(createReminder).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});
