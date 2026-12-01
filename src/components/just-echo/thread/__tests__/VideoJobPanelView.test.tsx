import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const get = vi.fn();
const process = vi.fn();
const getJob = vi.fn();
vi.mock('@/lib/api-client', () => ({ api: { clips: { get: (...a: unknown[]) => get(...a), process: (...a: unknown[]) => process(...a), getJob: (...a: unknown[]) => getJob(...a) } } }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({ default: () => <div data-testid="editor" /> }));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));

import { ClipsPanel } from '../../panel/ClipsPanel';
import { LEAVE_OK_COPY, KEEP_OPEN_COPY, barFor, leavePhase } from '../video-job-model';

// Payload shapes captured from GET /clips/:id (VideoUpload + VideoClip in api-client.ts).
function reply(upload: Record<string, unknown>, clips: unknown[] = [], extra: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      ...extra,
      upload: {
        id: 'u1',
        sourceType: 'youtube',
        sourceUrl: 'https://www.youtube.com/watch?v=abc',
        createdAt: new Date().toISOString(),
        progressPercent: 0,
        ...upload,
      },
      clips,
      contentKit: null,
    },
  };
}
const clip = (id: string) => ({ id, title: `Clip ${id}`, duration: 30, videoUploadId: 'u1', thumbnailUrl: `/${id}.jpg`, hasCaptions: false });

async function mount() {
  render(<ClipsPanel uploadId="u1" refreshKey={0} />);
  await act(async () => {});
}

describe('ClipsPanel progress view', () => {
  beforeEach(() => {
    get.mockReset();
    process.mockReset();
    getJob.mockReset();
  });

  it('stage 1: fetching a link shows Downloading active, an indeterminate bar and the leave line', async () => {
    get.mockResolvedValue(reply({ status: 'pending', statusMessage: 'Getting your video ready...', thumbnailUrl: '/t.jpg', contentKitTitle: 'My talk' }));
    await mount();
    expect(screen.getByText('My talk')).toBeTruthy();
    expect(screen.getByText('Downloading your video').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByTestId('job-bar-indeterminate')).toBeTruthy();
    expect(screen.getByTestId('leave-ok').textContent).toBe(LEAVE_OK_COPY);
    expect(screen.queryByTestId('keep-open')).toBeNull();
  });

  it('stage 2: finding moments ticks the earlier steps, shows percent, duration and words', async () => {
    get.mockResolvedValue(reply({ status: 'analyzing', progressPercent: 40, durationSeconds: 600, transcriptText: 'one two three' }));
    await mount();
    expect(screen.getByText('Downloading your video').closest('li')?.getAttribute('data-state')).toBe('done');
    expect(screen.getByText('Transcribing').closest('li')?.getAttribute('data-state')).toBe('done');
    expect(screen.getByText('Finding the best moments').closest('li')?.getAttribute('data-state')).toBe('active');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    expect(screen.getByText('40%')).toBeTruthy();
    expect(screen.getByText('10:00 video')).toBeTruthy();
    expect(screen.getByText('3 words')).toBeTruthy();
  });

  it('stage 3: clips appear as they land and stay read-only', async () => {
    get.mockResolvedValue(reply({ status: 'extracting', progressPercent: 70 }, [clip('a'), clip('b')]));
    await mount();
    expect(screen.getByText('Cutting clips with captions').closest('li')?.getAttribute('data-state')).toBe('active');
    expect(screen.getByText('Clip a')).toBeTruthy();
    expect(screen.getByText('Clip b')).toBeTruthy();
    expect(screen.getByText('2 clips found')).toBeTruthy();
    fireEvent.click(screen.getByText('Clip a'));
    expect(screen.queryByTestId('editor')).toBeNull();
  });

  it('failure: classic wording, the backend sentence, and Retry restarts the job', async () => {
    get.mockResolvedValueOnce(reply({ status: 'failed', statusMessage: 'This video is private.' }));
    process.mockResolvedValue({ success: true });
    await mount();
    expect(screen.getByText('We could not clip this video')).toBeTruthy();
    expect(screen.getByText('This video is private.')).toBeTruthy();
    get.mockResolvedValue(reply({ status: 'pending' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(process).toHaveBeenCalledWith('u1', {});
    expect(await screen.findByText('Downloading your video')).toBeTruthy();
  });

  it('completed: the finished clip list, with the editor available', async () => {
    get.mockResolvedValue(reply({ status: 'completed' }, [clip('a')]));
    await mount();
    expect(screen.queryByTestId('video-job-panel')).toBeNull();
    fireEvent.click(screen.getByText('Clip a'));
    expect(screen.getByTestId('editor')).toBeTruthy();
  });
});

describe('ClipsPanel with jobId and writesContent', () => {
  beforeEach(() => {
    get.mockReset();
    getJob.mockReset();
  });

  it('writesContent false drops the writing step; true keeps it', async () => {
    get.mockResolvedValue(reply({ status: 'extracting', progressPercent: 60 }, [], { jobId: 'j1', writesContent: false }));
    getJob.mockResolvedValue({ data: { job: { status: 'extracting', progressPercent: 70, currentStep: 'Extracting video clips...' } } });
    const { unmount } = render(<ClipsPanel uploadId="u1" refreshKey={0} />);
    await act(async () => {});
    expect(screen.queryByText('Writing posts, the carousel and the blog')).toBeNull();
    expect(screen.getByText('Cutting clips with captions').closest('li')?.getAttribute('data-state')).toBe('active');
    unmount();
    get.mockResolvedValue(reply({ status: 'extracting', progressPercent: 60 }, [], { jobId: 'j1', writesContent: true }));
    render(<ClipsPanel uploadId="u1" refreshKey={0} />);
    await act(async () => {});
    expect(screen.getByText('Writing posts, the carousel and the blog')).toBeTruthy();
  });

  it('uses the job row for the real stage and percent', async () => {
    // Upload row still pending, job row already past download: classic shows transcribing.
    get.mockResolvedValue(reply({ status: 'transcribing', progressPercent: 0 }, [], { jobId: 'j1', writesContent: true }));
    getJob.mockResolvedValue({ data: { job: { status: 'transcribing', progressPercent: 22, currentStep: 'Transcribing audio...' } } });
    render(<ClipsPanel uploadId="u1" refreshKey={0} />);
    await act(async () => {});
    expect(getJob).toHaveBeenCalledWith('u1', 'j1');
    expect(screen.getByText('Transcribing').closest('li')?.getAttribute('data-state')).toBe('active');
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('22');
  });

  it('while the job says downloading, the download step stays active', async () => {
    get.mockResolvedValue(reply({ status: 'pending' }, [], { jobId: 'j1', writesContent: true }));
    getJob.mockResolvedValue({ data: { job: { status: 'transcribing', progressPercent: 5, currentStep: 'Downloading video...' } } });
    render(<ClipsPanel uploadId="u1" refreshKey={0} />);
    await act(async () => {});
    expect(screen.getByText('Downloading your video').closest('li')?.getAttribute('data-state')).toBe('active');
  });

  it('falls back to the upload row when jobId is missing or getJob fails', async () => {
    get.mockResolvedValue(reply({ status: 'analyzing', progressPercent: 40 }));
    render(<ClipsPanel uploadId="u1" refreshKey={0} />);
    await act(async () => {});
    expect(getJob).not.toHaveBeenCalled();
    expect(screen.getByText('Finding the best moments').closest('li')?.getAttribute('data-state')).toBe('active');
    expect(screen.getByText('Writing posts, the carousel and the blog')).toBeTruthy();
  });
});

describe('leave rule', () => {
  it('a file is not safe to leave until its upload finishes', () => {
    expect(leavePhase({ uploadingFile: true, terminal: false })).toBe('uploading');
    expect(leavePhase({ uploadingFile: false, terminal: false })).toBe('accepted');
    expect(leavePhase({ uploadingFile: false, terminal: true })).toBe('finished');
  });
  it('copy', () => {
    expect(KEEP_OPEN_COPY).toBe('Keep this tab open until the upload finishes.');
    expect(LEAVE_OK_COPY).not.toMatch(/—/);
  });
  it('bar: pending is a sweep, a real percent is determinate, and it never moves back', () => {
    expect(barFor('pending', 0).indeterminate).toBe(true);
    expect(barFor('extracting', 60).indeterminate).toBe(false);
    expect(barFor('extracting', 50, 70).percent).toBe(70);
  });
});
