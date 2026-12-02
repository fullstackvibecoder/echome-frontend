import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const prepare = vi.hoisted(() => vi.fn());
const cleanup = vi.hoisted(() => vi.fn());

vi.mock('axios', () => ({
  default: {
    create: () => ({
      get,
      post,
      interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    }),
  },
}));
vi.mock('./video-compress', () => ({ prepareVideoForUpload: prepare, cleanupPreparedVideo: cleanup }));
vi.mock('./r2-multipart-upload', () => ({ uploadFileInParts: vi.fn() }));

import { api } from './api-client';

const MB = 1024 * 1024;
const fakeFile = (size: number, name = 'a.mov') => ({ name, size, type: 'video/mp4' }) as unknown as File;

beforeEach(() => {
  vi.clearAllMocks();
  post.mockImplementation(async (url: string) => {
    if (url === '/clips/upload/r2-init') {
      return { data: { success: true, data: { uploadId: 'u1', multipart: false, presignedUrl: null } } };
    }
    return { data: { success: true } };
  });
  get.mockResolvedValue({ data: { data: { upload: { id: 'u1' } } } });
});

describe('uploadViaR2 with client compression', () => {
  it('runs compressing then uploading, and sends the prepared size to r2-init', async () => {
    const original = fakeFile(1500 * MB);
    const prepared = fakeFile(400 * MB, 'a.mp4');
    prepare.mockImplementation(async (_f: File, o: { onStart?: () => void; onProgress?: (n: number) => void }) => {
      o.onStart?.();
      o.onProgress?.(50);
      return { file: prepared, compressed: true, reason: 'compressed', originalBytes: original.size, ms: 1000, original: { width: 2160, height: 3840, durationSec: 60 } };
    });
    const stages: string[] = [];
    await api.clips.uploadViaR2(original, { onStage: (s) => stages.push(s) }, () => {});
    expect(stages).toEqual(['compressing', 'uploading']);
    const init = post.mock.calls.find((c) => c[0] === '/clips/upload/r2-init')![1];
    expect(init.fileSize).toBe(400 * MB);
    expect(init.filename).toBe('a.mp4');
    expect(init.clientCompression).toMatchObject({ compressed: true, originalBytes: 1500 * MB, originalWidth: 2160, originalHeight: 3840 });
    expect(cleanup).toHaveBeenCalled();
  });

  it('applies the 5 GB limit to what would be uploaded, with the new message', async () => {
    const original = fakeFile(6 * 1024 * MB);
    prepare.mockResolvedValue({ file: original, compressed: false, reason: 'no_video_encoder', originalBytes: original.size, ms: 1 });
    await expect(api.clips.uploadViaR2(original)).rejects.toThrow(/over the 5 GB upload limit, and this browser couldn't shrink it first/);
    expect(post.mock.calls.find((c) => c[0] === '/clips/upload/r2-init')).toBeUndefined();
    expect(cleanup).toHaveBeenCalled();
  });

  it('never shows the shrinking stage for a file that is not compressed', async () => {
    const small = fakeFile(50 * MB);
    prepare.mockResolvedValue({ file: small, compressed: false, reason: 'small_file', originalBytes: small.size, ms: 1 });
    const stages: string[] = [];
    await api.clips.uploadViaR2(small, { onStage: (s) => stages.push(s) }, () => {});
    expect(stages).toEqual(['uploading']);
  });

  it('says so when the file is still over 5 GB after shrinking', async () => {
    const original = fakeFile(12 * 1024 * MB);
    const shrunk = fakeFile(6 * 1024 * MB, 'a.mp4');
    prepare.mockResolvedValue({ file: shrunk, compressed: true, reason: 'compressed', originalBytes: original.size, ms: 1 });
    await expect(api.clips.uploadViaR2(original)).rejects.toThrow(/still 6\.0 GB after shrinking it to 1080p/);
  });
});
