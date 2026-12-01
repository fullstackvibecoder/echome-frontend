import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { downloadBlogPackage, toastError, copyAsPlainText } = vi.hoisted(() => ({
  downloadBlogPackage: vi.fn(),
  toastError: vi.fn(),
  copyAsPlainText: vi.fn().mockResolvedValue(true),
}));

vi.mock('@/lib/api-client', () => ({
  default: {
    contentKits: { downloadBlogPackage, update: vi.fn(), regenerate: vi.fn() },
    images: { generateBlogHeader: vi.fn() },
  },
}));
vi.mock('@/lib/clipboard', () => ({ copyAsRichText: vi.fn().mockResolvedValue(true), copyAsPlainText }));
vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('react-markdown', () => ({ default: ({ children }: { children: string }) => <div>{children}</div> }));

import SubstackEditorModal from './SubstackEditorModal';

const seo = {
  seoTitle: 'How to Price a Home in a Slow Market',
  metaDescription: 'A plain guide to pricing when buyers are scarce.',
  slug: 'price-a-home-slow-market',
  primaryKeyword: 'price a home',
  relatedKeywords: ['slow market', 'listing price'],
  imageAlt: 'A house with a sold sign',
};

function setup(blogSeo: typeof seo | null) {
  return render(
    <SubstackEditorModal
      open
      onClose={vi.fn()}
      content={'## Intro\n\nHello'}
      title="My post"
      contentKitId="kit-1"
      onContentUpdate={vi.fn()}
      blogSeo={blogSeo}
    />,
  );
}

describe('SubstackEditorModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  it('modal_title_is_search_ready_blog', () => {
    setup(seo);
    expect(screen.getByRole('heading', { name: 'Search-ready blog' })).toBeInTheDocument();
    expect(
      screen.getByText('Written to get found on Google and in AI answers (SEO, AEO, GEO)'),
    ).toBeInTheDocument();
  });

  it('seo_fields_render_with_copy_buttons', async () => {
    setup(seo);
    expect(screen.getByText(seo.seoTitle)).toBeInTheDocument();
    expect(screen.getByText(seo.metaDescription)).toBeInTheDocument();
    expect(screen.getByText(seo.slug)).toBeInTheDocument();
    expect(screen.getByText(seo.imageAlt)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy SEO title' }));
    expect(copyAsPlainText).toHaveBeenCalledWith(seo.seoTitle);
    await userEvent.click(screen.getByRole('button', { name: 'Copy JSON-LD' }));
    const jsonLd = JSON.parse(copyAsPlainText.mock.calls.at(-1)![0]);
    expect(jsonLd['@type']).toBe('Article');
    expect(jsonLd.headline).toBe(seo.seoTitle);
  });

  it('old_kit_without_seo_shows_regenerate_hint', () => {
    setup(null);
    expect(
      screen.getByText('SEO details are added to new blogs. Regenerate this one to get them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy SEO title' })).toBeNull();
  });

  it('download_button_calls_package_route', async () => {
    downloadBlogPackage.mockResolvedValue({ blob: new Blob(['zip']), filename: 'x-blog-package.zip' });
    setup(seo);
    await userEvent.click(screen.getByRole('button', { name: /download blog package/i }));
    await waitFor(() => expect(downloadBlogPackage).toHaveBeenCalledWith('kit-1', seo.slug));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('download_failure_shows_error_toast', async () => {
    downloadBlogPackage.mockRejectedValue(new Error('boom'));
    setup(seo);
    await userEvent.click(screen.getByRole('button', { name: /download blog package/i }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
  });

  it('seo_row_skips_empty_values', () => {
    setup({ ...seo, imageAlt: undefined } as unknown as typeof seo);
    expect(screen.queryByText('undefined')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy Image alt text' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy SEO title' })).toBeInTheDocument();
  });
});
