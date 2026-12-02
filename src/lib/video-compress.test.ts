import { describe, it, expect, vi, afterEach } from 'vitest';
import { compressionPlan, prepareVideoForUpload } from './video-compress';

const MB = 1024 * 1024;

describe('compressionPlan', () => {
  it('skips small files', () => {
    expect(compressionPlan({ sizeBytes: 100 * MB, durationSec: 60, width: 3840, height: 2160 })).toEqual({ compress: false, reason: 'small_file' });
  });
  it('4K portrait 1.5 GB goes to 1080x1920 at 8 Mbps', () => {
    expect(compressionPlan({ sizeBytes: 1500 * MB, durationSec: 300, width: 2160, height: 3840 })).toEqual({
      compress: true, targetWidth: 1080, targetHeight: 1920, videoBitrate: 8_000_000,
    });
  });
  it('1080p at 30 Mbps 1 GB stays 1080p at 8 Mbps', () => {
    const p = compressionPlan({ sizeBytes: 1000 * MB, durationSec: 270, width: 1920, height: 1080 });
    expect(p).toEqual({ compress: true, targetWidth: 1920, targetHeight: 1080, videoBitrate: 8_000_000 });
  });
  it('720p 300 MB at 10 Mbps is skipped', () => {
    const dur = (300 * MB * 8) / 10_000_000;
    expect(compressionPlan({ sizeBytes: 300 * MB, durationSec: dur, width: 1280, height: 720 }).compress).toBe(false);
  });
  it('720p at a high bitrate is re-encoded at 5 Mbps and never upscaled', () => {
    const p = compressionPlan({ sizeBytes: 600 * MB, durationSec: 100, width: 1280, height: 720 });
    expect(p).toEqual({ compress: true, targetWidth: 1280, targetHeight: 720, videoBitrate: 5_000_000 });
  });
  it('scales bitrate linearly between 720 and 1080 and rounds to even', () => {
    const p = compressionPlan({ sizeBytes: 900 * MB, durationSec: 100, width: 1000, height: 1001 });
    expect(p.compress && p.targetWidth % 2 === 0 && p.targetHeight % 2 === 0).toBe(true);
    const mid = compressionPlan({ sizeBytes: 900 * MB, durationSec: 100, width: 1620, height: 900 });
    expect(mid.compress && mid.videoBitrate).toBe(6_500_000);
  });
});

describe('prepareVideoForUpload', () => {
  afterEach(() => vi.unstubAllGlobals());
  const big = () => ({ name: 'a.mov', size: 500 * MB, type: 'video/quicktime' }) as unknown as File;

  it('returns the original when VideoEncoder is missing', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    const f = big();
    const r = await prepareVideoForUpload(f);
    expect(r.file).toBe(f);
    expect(r.compressed).toBe(false);
    expect(r.reason).toBe('no_video_encoder');
  });
  it('returns the original for small files without touching the encoder', async () => {
    const f = { name: 'a.mp4', size: 10 * MB, type: 'video/mp4' } as unknown as File;
    expect((await prepareVideoForUpload(f)).reason).toBe('small_file');
  });
});
