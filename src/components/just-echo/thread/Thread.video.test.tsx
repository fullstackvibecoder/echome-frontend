import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const get = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { clips: { get: (...a: unknown[]) => get(...a), process: vi.fn() } } }));

import { Thread } from './Thread';
import type { ThreadItem } from './thread-model';

afterEach(() => vi.useRealTimers());

function renderThread(items: ThreadItem[], props: Partial<Parameters<typeof Thread>[0]> = {}) {
  return render(<Thread items={items} onOpenPanel={() => {}} onConfirm={() => {}} confirmingId={null} {...props} />);
}

describe('Thread video job rows', () => {
  const job: ThreadItem = { kind: 'video_job', key: 'v1', uploadId: 'u1', outputs: [], createdAt: new Date().toISOString() };
  const status = { success: true, data: { upload: { id: 'u1', status: 'analyzing', sourceType: 'youtube', progressPercent: 40, createdAt: new Date().toISOString() }, clips: [], contentKit: null } };

  it('shows the stages in the thread when the panel is closed, and only the compact row when it is open on desktop', async () => {
    get.mockResolvedValue(status);
    const closed = renderThread([job]);
    expect(await screen.findByText('Finding the best moments')).toBeTruthy();
    expect(screen.getByTestId('video-job-detail').className).not.toMatch(/xl:hidden/);
    closed.unmount();
    renderThread([job], { openPanel: { kind: 'clips', id: 'u1' } });
    await screen.findByTestId('video-job-row');
    expect(screen.getByTestId('video-job-detail').className).toMatch(/xl:hidden/);
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy();
  });

  it('while a file uploads: says keep the tab open and never says it is safe to leave', () => {
    renderThread([], { uploadProgress: 42 });
    expect(screen.getByTestId('keep-open').textContent).toBe('Keep this tab open until the upload finishes.');
    expect(screen.queryByTestId('leave-ok')).toBeNull();
    expect(screen.getByRole('progressbar', { name: 'Upload progress' }).getAttribute('aria-valuenow')).toBe('42');
  });

  it('while shrinking: shows the shrink label and keep-open line, not the upload copy', () => {
    renderThread([], { uploadProgress: 30, uploadStage: 'compressing' });
    expect(screen.getByText('Shrinking your video for a faster upload')).toBeTruthy();
    expect(screen.getByTestId('keep-open').textContent).toBe('Keeps full 1080p quality. Keep this tab open.');
    expect(screen.queryByText('Uploading your video')).toBeNull();
  });

  it('once the job is accepted: says it is safe to leave', async () => {
    get.mockResolvedValue(status);
    renderThread([job], { uploadProgress: null });
    expect(await screen.findByTestId('leave-ok')).toBeTruthy();
    expect(screen.queryByTestId('keep-open')).toBeNull();
  });

  it('a failed job keeps a one-liner in the thread when the panel is open (Retry lives in the panel)', async () => {
    get.mockResolvedValue({ success: true, data: { upload: { id: 'u1', status: 'failed', sourceType: 'youtube', statusMessage: 'Private video', progressPercent: 5, createdAt: new Date().toISOString() }, clips: [], contentKit: null } });
    renderThread([job], { openPanel: { kind: 'clips', id: 'u1' } });
    expect(await screen.findByTestId('video-job-failed-compact')).toBeTruthy();
    expect(screen.getByTestId('video-job-failed-compact').className).toMatch(/hidden/);
  });
});
