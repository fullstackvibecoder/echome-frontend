import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { contentKits: { get: (...a: unknown[]) => get(...a) } } }));
vi.mock('@/components/content-kit/CarouselEditorModal', () => ({ default: () => null }));

import { CarouselPanel } from './CarouselPanel';

function res(status: string, slides: Array<{ slideNumber: number; publicUrl: string }>) {
  return {
    success: true,
    data: {
      kit: { id: 'k1', title: 'T', requestedOutputs: ['carousel'], carouselStatus: status },
      clips: [],
      carousel: { slides, designPreset: 'auto', suggestedCaption: null },
    },
  };
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  get.mockReset();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('usePanelData polling', () => {
  it('panel_polls_while_carousel_pending_and_stops_when_ready', async () => {
    get
      .mockResolvedValueOnce(res('pending', []))
      .mockResolvedValueOnce(res('processing', []))
      .mockResolvedValue(res('completed', [{ slideNumber: 1, publicUrl: 'https://x/1.png' }]));
    render(<CarouselPanel kitId="k1" refreshKey={0} />);
    await tick(0);
    expect(screen.getByText('Rendering slides...')).toBeInTheDocument();
    await tick(8000);
    expect(get).toHaveBeenCalledTimes(2);
    await tick(8000);
    expect(get).toHaveBeenCalledTimes(3);
    expect(screen.getByAltText('Slide 1')).toBeInTheDocument();
    await tick(40000);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('panel_stops_polling_on_unmount', async () => {
    get.mockResolvedValue(res('pending', []));
    const { unmount } = render(<CarouselPanel kitId="k1" refreshKey={0} />);
    await tick(0);
    await tick(8000);
    expect(get).toHaveBeenCalledTimes(2);
    unmount();
    await tick(40000);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('panel_stops_polling_after_20_minutes', async () => {
    get.mockResolvedValue(res('pending', []));
    render(<CarouselPanel kitId="k1" refreshKey={0} />);
    await tick(0);
    await tick(21 * 60 * 1000);
    const n = get.mock.calls.length;
    await tick(60 * 1000);
    expect(get).toHaveBeenCalledTimes(n);
    expect(n).toBeLessThanOrEqual(151);
  });

  it('panel_keeps_last_good_data_when_a_poll_fails', async () => {
    get.mockResolvedValueOnce(res('pending', [])).mockRejectedValue(new Error('x'));
    render(<CarouselPanel kitId="k1" refreshKey={0} />);
    await tick(0);
    await tick(8000);
    expect(screen.getByText('Rendering slides...')).toBeInTheDocument();
  });
});
