import { describe, it, expect, vi, beforeEach } from 'vitest';

const exportClip = vi.fn();
const showErrorToast = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { clips: { exportClip: (...a: unknown[]) => exportClip(...a) } } }));
vi.mock('@/lib/toast', () => ({ showErrorToast: (...a: unknown[]) => showErrorToast(...a) }));

import { downloadClip } from './download-clip';

const open = vi.fn();
const onStart = vi.fn();
const onFinish = vi.fn();
const base = { fallbackUploadId: 'up', viewMode: 'single' as const, captionStyle: 'highlight' as const, addCaptions: true, onStart, onFinish };

beforeEach(() => {
  [exportClip, showErrorToast, open, onStart, onFinish].forEach((m) => m.mockReset());
  vi.stubGlobal('open', open);
});

describe('downloadClip', () => {
  it('serves a legacy burned-in clip without exporting', async () => {
    await downloadClip({ ...base, clip: { id: 'c', exports: [{ url: 'https://x/legacy.mp4' }] } });
    expect(open).toHaveBeenCalledWith('https://x/legacy.mp4', '_blank');
    expect(exportClip).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('exports, passes addCaptions, and opens the export url', async () => {
    exportClip.mockResolvedValue({ data: { export: { url: 'https://x/e.mp4' } } });
    await downloadClip({ ...base, addCaptions: false, clip: { id: 'c', captionsBurnedIn: false } });
    expect(exportClip).toHaveBeenCalledWith('up', 'c', { captionStyle: 'highlight', viewMode: 'single', addCaptions: false });
    expect(onStart).toHaveBeenCalledWith('c');
    expect(open).toHaveBeenCalledWith('https://x/e.mp4', '_blank');
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('uses the clip upload id over the fallback', async () => {
    exportClip.mockResolvedValue({ data: { export: { url: 'u' } } });
    await downloadClip({ ...base, clip: { id: 'c', videoUploadId: 'own', captionsBurnedIn: false } });
    expect(exportClip.mock.calls[0][0]).toBe('own');
  });

  it('toasts on failure and still finishes', async () => {
    const err = new Error('boom');
    exportClip.mockRejectedValue(err);
    await downloadClip({ ...base, clip: { id: 'c', captionsBurnedIn: false } });
    expect(showErrorToast).toHaveBeenCalledWith(err, 'exporting clip');
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('toasts when the export has no url', async () => {
    exportClip.mockResolvedValue({ data: {} });
    await downloadClip({ ...base, clip: { id: 'c', captionsBurnedIn: false } });
    expect(showErrorToast).toHaveBeenCalledWith('Export failed.');
  });
});
