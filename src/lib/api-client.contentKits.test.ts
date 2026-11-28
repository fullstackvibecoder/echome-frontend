import { describe, it, expect, vi, beforeEach } from 'vitest';

const getMock = vi.hoisted(() => vi.fn());

vi.mock('axios', () => ({
  default: { create: () => ({ get: getMock, post: vi.fn(), interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) },
}));

import { api } from './api-client';

describe('contentKits.get transform', () => {
  beforeEach(() => getMock.mockReset());

  it('maps all 8 platform fields and status to camelCase', async () => {
    getMock.mockResolvedValueOnce({ data: { success: true, data: {
      kit: {
        id: 'k1', user_id: 'u1', generation_request_id: 'r1', video_upload_id: null,
        title: 'T', content_linkedin: 'LI', content_twitter: 'TW', content_instagram: 'IG',
        content_blog: 'BLOG', content_email: 'EM', content_tiktok: 'TT', content_youtube: 'YT',
        content_video_script: 'SCRIPT', carousel_status: 'pending', clips_status: 'none',
        knowledge_base_id: 'kb1', input_type: 'text', created_at: 'c', updated_at: 'up',
      },
      upload: null, clips: [], carousel: null, reelContent: null,
    } } });

    const res = await api.contentKits.get('k1');
    const kit = res.data.kit as any;
    expect(kit.contentLinkedin).toBe('LI');
    expect(kit.contentTwitter).toBe('TW');
    expect(kit.contentInstagram).toBe('IG');
    expect(kit.contentEmail).toBe('EM');
    expect(kit.contentTiktok).toBe('TT');
    expect(kit.contentYoutube).toBe('YT');
    expect(kit.contentBlog).toBe('BLOG');
    expect(kit.contentVideoScript).toBe('SCRIPT');
    expect(kit.carouselStatus).toBe('pending');
    expect(kit.clipsStatus).toBe('none');
    expect(kit.generationRequestId).toBe('r1');
  });

  it('passes noClipsReason through, defaulting to null', async () => {
    const kit = { id: 'k1', user_id: 'u1', created_at: 'c' };
    getMock.mockResolvedValueOnce({ data: { success: true, data: {
      kit, upload: null, clips: [], carousel: null, reelContent: null,
      noClipsReason: 'No clips: not enough talking in this video.',
    } } });
    expect((await api.contentKits.get('k1')).data.noClipsReason).toBe('No clips: not enough talking in this video.');

    getMock.mockResolvedValueOnce({ data: { success: true, data: { kit, upload: null, clips: [] } } });
    expect((await api.contentKits.get('k1')).data.noClipsReason).toBeNull();
  });

describe('contentKits.downloadBlogPackage filename', () => {
  beforeEach(() => getMock.mockReset());
  const run = async (disposition: string) => {
    getMock.mockResolvedValueOnce({ data: new Blob(['x']), headers: { 'content-disposition': disposition } });
    return (await api.contentKits.downloadBlogPackage('k1', 'my-slug')).filename;
  };

  it('uses the fallback when the header is malformed', async () => {
    expect(await run('attachment; filename="100%.zip"')).toBe('my-slug-blog-package.zip');
  });
  it('prefers filename* over filename', async () => {
    expect(await run(`attachment; filename="plain.zip"; filename*=UTF-8''fancy%20name.zip`)).toBe('fancy name.zip');
  });
  it('reads a plain filename', async () => {
    expect(await run('attachment; filename="pkg.zip"')).toBe('pkg.zip');
  });
  it('falls back without a header', async () => {
    expect(await run('')).toBe('my-slug-blog-package.zip');
  });
});
});
