import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { contentKits: { get: (...a: unknown[]) => get(...a) }, clips: {} } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/content-kit/InlineWrittenContent', () => ({
  InlineWrittenContent: () => <div data-testid="posts-editor" />,
}));
vi.mock('@/components/content-kit/SubstackEditorModal', () => ({ default: () => null }));
vi.mock('@/components/content-kit/CarouselEditorModal', () => ({ default: () => null }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({ default: () => null }));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));

import { KitPanel } from './KitPanel';

function kitResponse(requestedOutputs: string[] | null) {
  return {
    success: true,
    data: {
      kit: {
        id: 'k1',
        title: 'My kit',
        videoUploadId: 'u1',
        contentLinkedin: 'linkedin text',
        contentInstagram: 'instagram caption text',
        contentBlog: 'blog body text',
        requestedOutputs,
        carouselStatus: 'completed',
      },
      clips: [{ id: 'c1', title: 'Clip one', duration: 30, videoUploadId: 'u1' }],
      carousel: { slides: [{ slideNumber: 1, publicUrl: 'https://x/1.png', text: 'a' }], designPreset: 'auto' },
    },
  };
}

beforeEach(() => get.mockReset());

function emptyKit(requestedOutputs: string[] | null) {
  return {
    success: true,
    data: {
      kit: { id: 'k1', title: 'Reel kit', requestedOutputs, carouselStatus: 'none' },
      clips: [],
      carousel: null,
    },
  };
}

describe('KitPanel partial kits', () => {
  it('says which output did not finish instead of a silent gap', async () => {
    const r = kitResponse(null);
    r.data.kit.contentBlog = '' as never;
    (r.data as Record<string, unknown>).failedPlatforms = ['blog'];
    get.mockResolvedValue(r);
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByTestId('kit-partial-note')).toHaveTextContent("The blog didn't finish. Ask Echo to try it again.");
    expect(screen.queryByText('Blog')).toBeNull();
  });

  it('shows no note for a complete kit', async () => {
    const r = kitResponse(null);
    (r.data as Record<string, unknown>).failedPlatforms = [];
    get.mockResolvedValue(r);
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText('Clip one')).toBeInTheDocument();
    expect(screen.queryByTestId('kit-partial-note')).toBeNull();
  });
});

describe('KitPanel', () => {
  it('kit_panel_null_requested_outputs_shows_all', async () => {
    get.mockResolvedValue(kitResponse(null));
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText('Clip one')).toBeInTheDocument();
    expect(screen.getByText('Instagram Carousel')).toBeInTheDocument();
    expect(screen.getByText('Blog')).toBeInTheDocument();
    expect(screen.getByTestId('posts-editor')).toBeInTheDocument();
    expect(screen.getByText('Instagram')).toBeInTheDocument();
  });

  it('kit_panel_blog_only_shows_blog_card_only', async () => {
    get.mockResolvedValue(kitResponse(['blog']));
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText('Blog')).toBeInTheDocument();
    expect(screen.queryByText('Clip one')).toBeNull();
    expect(screen.queryByText('Instagram Carousel')).toBeNull();
    expect(screen.queryByTestId('posts-editor')).toBeNull();
    expect(screen.queryByText('Instagram')).toBeNull();
  });

  it('kit_panel_carousel_only_hides_instagram_post', async () => {
    get.mockResolvedValue(kitResponse(['carousel']));
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText('Instagram Carousel')).toBeInTheDocument();
    expect(screen.queryByText('Instagram')).toBeNull();
    expect(screen.queryByText('instagram caption text')).toBeNull();
    expect(screen.queryByTestId('posts-editor')).toBeNull();
    expect(screen.queryByText('Blog')).toBeNull();
  });

  it('kit_panel_refetches_on_refresh_key_change', async () => {
    get.mockResolvedValue(kitResponse(null));
    const { rerender } = render(<KitPanel kitId="k1" refreshKey={0} />);
    await screen.findByText('My kit');
    rerender(<KitPanel kitId="k1" refreshKey={1} />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });

  it('reel_only_kit_links_to_full_page', async () => {
    get.mockResolvedValue(emptyKit(['reel']));
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText('Your reel is made on the full kit page.')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/app/library/k1');
    expect(screen.queryByText(/still working/)).toBeNull();
  });

  it('kit_panel_shows_still_working_while_requested_outputs_are_empty', async () => {
    get.mockResolvedValue(emptyKit(['blog']));
    render(<KitPanel kitId="k1" refreshKey={0} />);
    expect(await screen.findByText(/still working/)).toBeInTheDocument();
  });
});
