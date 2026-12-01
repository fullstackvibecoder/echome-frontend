import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { clips: { get: (...a: unknown[]) => get(...a) } } }));
vi.mock('../KitResultCard', () => ({
  KitResultCard: ({ kitId }: { kitId: string }) => <div>kit-result-{kitId}</div>,
}));

import { VideoJobCard, stepsFor, MAX_POLL_FAILURES } from '../VideoJobCard';
import { LEAVE_OK_COPY } from '../video-job-model';
import { CLIP_POLL_GIVE_UP_MS } from '@/components/echo/EchoClipProgress';

const L0 = 'Getting your video ready';
const L1 = 'Transcribing';
const L2 = 'Finding the best moments';
const L3 = 'Cutting clips with captions';
const L4 = 'Writing posts, the carousel and the blog';

function reply(upload: Record<string, unknown>, clips: unknown[] = [], contentKit: unknown = null) {
  return { success: true, data: { upload: { id: 'u1', ...upload }, clips, contentKit } };
}

describe('stepsFor', () => {
  it('marks the fetch step active while pending, then transcribing', () => {
    expect(stepsFor('pending', true, true).map((x) => x.label)).toEqual([L0, L1, L2, L3, L4]);
    expect(stepsFor('pending', true, true).map((x) => x.state)).toEqual(['active', 'waiting', 'waiting', 'waiting', 'waiting']);
    expect(stepsFor('transcribing', true, true).map((x) => x.state)).toEqual(['done', 'active', 'waiting', 'waiting', 'waiting']);
  });
  it('says Downloading for a link source', () => {
    expect(stepsFor('pending', true, true, true)[0].label).toBe('Downloading your video');
  });
  it('marks 1 to 3 done and cutting active while extracting', () => {
    expect(stepsFor('extracting', true, true).map((x) => x.state)).toEqual(['done', 'done', 'done', 'active', 'waiting']);
  });
  it('drops the writing step for a clips-only job', () => {
    const s = stepsFor('extracting', true, false);
    expect(s.map((x) => x.label)).toEqual([L0, L1, L2, L3]);
  });
  it('drops the clip step when clips were not requested', () => {
    const s = stepsFor('extracting', false, true);
    expect(s.map((x) => x.label)).toEqual([L0, L1, L2, L4]);
    expect(s.map((x) => x.state)).toEqual(['done', 'done', 'done', 'active']);
  });
});

describe('VideoJobCard', () => {
  beforeEach(() => {
    get.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  const base = { uploadId: 'u1', outputs: ['clips', 'posts'] as never, createdAt: new Date().toISOString(), onOpenPanel: vi.fn() };

  it('shows the failure message and Retry calls onRetry', async () => {
    get.mockResolvedValue(reply({ status: 'failed', statusMessage: 'Audio track missing' }));
    const onRetry = vi.fn().mockResolvedValue(undefined);
    render(<VideoJobCard {...base} onRetry={onRetry} />);
    expect(await screen.findByText('Audio track missing')).toBeTruthy();
    expect(screen.getByText('We could not clip this video')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders the result card for a completed upload', async () => {
    get.mockResolvedValue(reply({ status: 'completed' }, [], { id: 'kit9' }));
    render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    expect(await screen.findByText('kit-result-kit9')).toBeTruthy();
  });

  it('offers Open clips when completed without a kit', async () => {
    get.mockResolvedValue(reply({ status: 'completed' }, [{ id: 'c1' }], null));
    const onOpenPanel = vi.fn();
    render(<VideoJobCard {...base} onOpenPanel={onOpenPanel} onRetry={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open clips' }));
    expect(onOpenPanel).toHaveBeenCalledWith({ kind: 'clips', id: 'u1' });
  });

  it('shows progress, the leave line, thumbnails and polls until done', async () => {
    vi.useFakeTimers();
    get.mockResolvedValueOnce(reply({ status: 'extracting', durationSeconds: 125 }, [{ id: 'c1', thumbnailUrl: 'http://x/t.jpg' }]));
    get.mockResolvedValue(reply({ status: 'completed' }, [], { id: 'kit1' }));
    const { container } = render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    await act(async () => {});
    expect(screen.getByTestId('leave-ok').textContent).toBe(LEAVE_OK_COPY);
    expect(screen.getByText(L3)).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe('http://x/t.jpg');
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(screen.getByText('kit-result-kit1')).toBeTruthy();
    const calls = get.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(get.mock.calls.length).toBe(calls);
  });

  it('stops polling on unmount', async () => {
    vi.useFakeTimers();
    get.mockResolvedValue(reply({ status: 'transcribing' }));
    const { unmount } = render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    await act(async () => {});
    unmount();
    const calls = get.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(get.mock.calls.length).toBe(calls);
  });

  it('hides the word count when no transcript text is present', async () => {
    get.mockResolvedValue(reply({ status: 'analyzing' }));
    render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    await screen.findByText(L2);
    expect(screen.queryByText(/words/)).toBeNull();
  });

  it('shows all four steps when outputs is empty (everything)', async () => {
    get.mockResolvedValue(reply({ status: 'analyzing' }));
    render(<VideoJobCard {...base} outputs={[]} onRetry={vi.fn()} />);
    await screen.findByText(L2);
    expect(screen.getByText(L3)).toBeTruthy();
    expect(screen.getByText(L4)).toBeTruthy();
  });

  it('after repeated fetch errors stops pulsing and says it is still working', async () => {
    vi.useFakeTimers();
    get.mockRejectedValue(new Error('net'));
    const { container } = render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(3100 * (MAX_POLL_FAILURES + 1)); });
    expect(screen.getByText('Still working. Check your Library.')).toBeTruthy();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.innerHTML).not.toMatch(/je-pulse/);
    const calls = get.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(get.mock.calls.length).toBe(calls);
  });

  it('after the give up window stops pulsing and says it is still working', async () => {
    vi.useFakeTimers();
    get.mockResolvedValue(reply({ status: 'transcribing' }));
    const { container } = render(<VideoJobCard {...base} onRetry={vi.fn()} />);
    await act(async () => {});
    expect(screen.queryByText('Still working. Check your Library.')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(CLIP_POLL_GIVE_UP_MS + 20000); });
    expect(screen.getByText('Still working. Check your Library.')).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/je-pulse/);
  });
});
