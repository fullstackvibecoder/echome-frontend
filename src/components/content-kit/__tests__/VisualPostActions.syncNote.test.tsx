import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';

const noteProps = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }));
vi.mock('@/lib/api-client', () => ({
  api: { socialPosting: { listAccounts: () => Promise.resolve({ success: true, data: { accounts: [] } }) } },
}));
vi.mock('@/hooks/useSubscription', () => ({ useSubscription: () => ({ canAutoPost: true }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/components/scheduling/PlatformMultiPicker', () => ({ PlatformMultiPicker: () => null }));
vi.mock('@/components/scheduling/ScheduledSyncNote', () => ({
  ScheduledSyncNote: (props: Record<string, unknown>) => { noteProps.calls.push(props); return null; },
}));

import { VisualPostActions } from '../VisualPostActions';

describe('VisualPostActions mounts the sync note', () => {
  beforeEach(() => { noteProps.calls.length = 0; });

  it('queries by the source output id and adds no kind filter (N5)', async () => {
    render(<VisualPostActions contentKitId="k1" sourceOutputId="carousel:k1" caption="c" mediaUrls={['https://x/1.png']} outputKind="carousel" />);
    await act(async () => {});
    expect(noteProps.calls.at(-1)).toMatchObject({ sourceOutputId: 'carousel:k1', kitId: 'k1' });
    expect(noteProps.calls.at(-1)?.outputKind).toBeUndefined();
  });

  it('falls back to the kit and filters to its own kind when there is no source id (N5)', async () => {
    render(<VisualPostActions contentKitId="k1" caption="c" mediaUrls={['https://x/1.png']} outputKind="reel" />);
    await act(async () => {});
    expect(noteProps.calls.at(-1)).toMatchObject({ kitId: 'k1', outputKind: 'reel' });
  });

  it('mounts no note of its own when its parent keeps one mounted across renders (R4)', async () => {
    render(<VisualPostActions contentKitId="k1" sourceOutputId="reel:k1" caption="c" mediaUrls={['https://x/1.mp4']} outputKind="reel" showSyncNote={false} />);
    await act(async () => {});
    expect(noteProps.calls).toEqual([]);
  });
});
