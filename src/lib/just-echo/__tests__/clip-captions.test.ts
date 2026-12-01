import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadClipCaptions, resetClipCaptionCache } from '../clip-captions';

const SRT = '1\n00:00:00,000 --> 00:00:02,000\nhello there\n\n2\n00:00:02,000 --> 00:00:04,000\nsecond line\n';

describe('loadClipCaptions', () => {
  beforeEach(() => resetClipCaptionCache());

  it('fetches once per url and parses the SRT', async () => {
    const f = vi.fn(async () => new Response(SRT));
    vi.stubGlobal('fetch', f);
    const a = await loadClipCaptions('https://x/a.srt');
    const b = await loadClipCaptions('https://x/a.srt');
    expect(f).toHaveBeenCalledTimes(1);
    expect(a).toHaveLength(2);
    expect(a[0].text).toBe('hello there');
    expect(b).toBe(a);
  });

  it('does not cache a failure', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('no', { status: 404 })).mockResolvedValueOnce(new Response(SRT));
    vi.stubGlobal('fetch', f);
    expect(await loadClipCaptions('https://x/b.srt')).toEqual([]);
    expect(await loadClipCaptions('https://x/b.srt')).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
