import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

// vitest.setup.ts runs vi.resetAllMocks() after each test: hoist the mocks and re-arm them in beforeEach.
const mocks = vi.hoisted(() => ({
  getBRollLibrary: vi.fn(),
  getByKitId: vi.fn(),
  getUserClips: vi.fn(),
  compose: vi.fn(),
  getRenderStatus: vi.fn(),
  getCalendar: vi.fn(),
  contentKitUpdate: vi.fn(),
  noteMounts: { count: 0, live: 0 },
  visual: { calls: [] as Array<Record<string, unknown>> },
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/api-client', () => ({
  api: {
    brollReels: { getBRollLibrary: mocks.getBRollLibrary, getByKitId: mocks.getByKitId, getUserClips: mocks.getUserClips, compose: mocks.compose },
    reels: { getProject: vi.fn(), getRenderStatus: mocks.getRenderStatus },
    socialPosting: { getCalendar: mocks.getCalendar },
    contentKits: { update: mocks.contentKitUpdate },
  },
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({
  PostCaptionBlock: ({ onChange }: { onChange: (v: string) => void }) => <button type="button" onClick={() => onChange('new reel caption')}>edit reel caption</button>,
}));
vi.mock('@/components/content-kit/VisualPostActions', async () => {
  const { ScheduledSyncNote } = await import('@/components/scheduling/ScheduledSyncNote');
  return {
    // Mirrors the real component: it mounts its own note unless told not to.
    VisualPostActions: (p: Record<string, unknown>) => {
      mocks.visual.calls.push(p);
      return p.showSyncNote === false ? null : <ScheduledSyncNote sourceOutputId={p.sourceOutputId as string} kitId={p.contentKitId as string} />;
    },
  };
});

import ReelEditorModal from '../ReelEditorModal';

const UPDATING_LINE = 'Updating your scheduled post to this version.';
const T0 = '2030-01-01T10:00:00.000Z';
const T1 = '2030-01-01T10:20:00.000Z';
const calendar = (state: string, updatedAt: string | null) => ({
  success: true,
  data: {
    events: [{
      fanout_id: 'f1', output_kind: 'reel', is_reminder: false,
      platforms: [{
        post_id: 'p1', platform: 'instagram', status: 'scheduled', scheduled_at: new Date(Date.now() + 3 * 3600_000).toISOString(),
        sync: { follows_edits: true, state, note: null, updated_at: updatedAt, kept_note: null },
      }],
    }],
    sync_cutoff_minutes: 10,
  },
});
const heard: Array<Record<string, unknown> | undefined> = [];
const listener = (e: Event) => { heard.push((e as CustomEvent).detail); };
async function tick(ms = 0) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }

describe('ReelEditorModal keeps the scheduled-post note across a re-compose (R4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    heard.length = 0;
    mocks.visual.calls.length = 0;
    mocks.getBRollLibrary.mockReset().mockResolvedValue({ clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }], categories: ['realestate'] });
    mocks.getByKitId.mockReset().mockResolvedValue({ id: 'p0', title: 't', outputUrl: 'https://x/old.mp4', generatedContent: {} });
    mocks.getUserClips.mockReset().mockResolvedValue({ clips: [] });
    mocks.compose.mockReset().mockResolvedValue({ data: { projectId: 'p2' } });
    mocks.getRenderStatus.mockReset().mockResolvedValue({ data: { status: 'completed', outputUrl: 'https://x/new.mp4' } });
    mocks.contentKitUpdate.mockReset().mockResolvedValue({});
    mocks.getCalendar.mockReset();
    toast.mockClear(); toast.success.mockClear(); toast.error.mockClear();
    window.addEventListener('echome:output-edited', listener);
  });
  afterEach(() => { window.removeEventListener('echome:output-edited', listener); vi.useRealTimers(); });

  it('one note stays mounted through the render, hears the edit, and goes from Updating to updated', async () => {
    mocks.getCalendar
      .mockResolvedValueOnce(calendar('updated', T0))
      .mockResolvedValueOnce(calendar('updated', T0))
      .mockResolvedValueOnce(calendar('updating', null))
      .mockResolvedValue(calendar('updated', T1));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await tick();
    await tick(10);
    // Opened on a ready reel: exactly one note (the editor's own), VisualPostActions adds none.
    expect(mocks.visual.calls.at(-1)).toMatchObject({ sourceOutputId: 'reel:k1', showSyncNote: false });
    expect(screen.getAllByTestId('scheduled-sync-note')).toHaveLength(1);
    const note = screen.getByTestId('scheduled-sync-note');

    fireEvent.click(screen.getByRole('button', { name: /Re-generate/ }));
    await tick();
    // Mid-render: the same note element is still mounted.
    expect(screen.getByTestId('scheduled-sync-note')).toBe(note);
    await tick(3500);
    expect(heard).toContainEqual(expect.objectContaining({ sourceOutputId: 'reel:k1' }));
    expect(screen.getByTestId('scheduled-sync-note')).toBe(note);

    await tick(30_000);
    expect(screen.getByText(UPDATING_LINE)).toBeTruthy();
    await tick(30_000);
    expect(screen.queryByText(UPDATING_LINE)).toBeNull();
    expect(screen.getByText(/^Scheduled post updated /)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith('Scheduled post updated');
    expect(screen.getByTestId('scheduled-sync-note')).toBe(note);
  });

  it('a render that fails sends no edit event', async () => {
    mocks.getCalendar.mockResolvedValue(calendar('updated', T0));
    mocks.getRenderStatus.mockResolvedValue({ data: { status: 'failed', errorMessage: 'no' } });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await tick(10);
    fireEvent.click(screen.getByRole('button', { name: /Re-generate/ }));
    await tick(3500);
    expect(heard).toEqual([]);
  });

  it('R7: the reel caption fires after its save lands, and not when it fails', async () => {
    mocks.getCalendar.mockResolvedValue(calendar('updated', T0));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await tick(10);
    fireEvent.click(screen.getByText('edit reel caption'));
    expect(heard).toEqual([]);
    await tick(1000);
    expect(mocks.contentKitUpdate).toHaveBeenCalledWith('k1', { reelPostCaption: 'new reel caption' });
    expect(heard).toEqual([{ sourceOutputId: 'reel:k1', kitId: 'k1' }]);
  });

  it('R7: a failed reel caption save fires nothing', async () => {
    mocks.getCalendar.mockResolvedValue(calendar('updated', T0));
    mocks.contentKitUpdate.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await tick(10);
    fireEvent.click(screen.getByText('edit reel caption'));
    await tick(1000);
    expect(mocks.contentKitUpdate).toHaveBeenCalled();
    expect(heard).toEqual([]);
  });
});
