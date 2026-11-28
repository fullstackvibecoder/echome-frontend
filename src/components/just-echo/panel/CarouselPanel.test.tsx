import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { contentKits: { get: (...a: unknown[]) => get(...a) } } }));
vi.mock('@/components/content-kit/CarouselEditorModal', () => ({ default: () => null }));

import { CarouselPanel } from './CarouselPanel';

function response(slides: Array<{ slideNumber: number; publicUrl: string }>) {
  return {
    success: true,
    data: {
      kit: { id: 'k1', title: 'T', requestedOutputs: ['carousel'], carouselStatus: 'completed', contentInstagram: 'hidden caption' },
      clips: [],
      carousel: { slides, designPreset: 'auto', suggestedCaption: null },
    },
  };
}

beforeEach(() => get.mockReset());

describe('CarouselPanel', () => {
  it('carousel_panel_renders_slides_in_order', async () => {
    get.mockResolvedValue(
      response([
        { slideNumber: 3, publicUrl: 'https://x/3.png' },
        { slideNumber: 1, publicUrl: 'https://x/1.png' },
        { slideNumber: 2, publicUrl: 'https://x/2.png' },
      ]),
    );
    render(<CarouselPanel kitId="k1" refreshKey={0} />);
    const imgs = await screen.findAllByRole('img');
    expect(imgs.map((i) => i.getAttribute('alt'))).toEqual(['Slide 1', 'Slide 2', 'Slide 3']);
    // Carousel-only request: the hidden Instagram post text is not shown.
    expect(screen.queryByText('hidden caption')).toBeNull();
  });

  it('carousel_panel_refetches_on_refresh_key_change', async () => {
    get.mockResolvedValue(response([{ slideNumber: 1, publicUrl: 'https://x/1.png' }]));
    const { rerender } = render(<CarouselPanel kitId="k1" refreshKey={0} />);
    await screen.findByAltText('Slide 1');
    rerender(<CarouselPanel kitId="k1" refreshKey={1} />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.getByAltText('Slide 1')).toBeInTheDocument();
  });
});
