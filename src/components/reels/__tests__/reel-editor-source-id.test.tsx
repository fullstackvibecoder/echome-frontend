import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

const visualProps = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  api: {
    brollReels: {
      getBRollLibrary: vi.fn().mockResolvedValue({ clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }], categories: ['realestate'] }),
      getByKitId: vi.fn().mockResolvedValue({ id: 'p1', title: 't', outputUrl: 'https://x/reel.mp4', generatedContent: {} }),
      getUserClips: vi.fn().mockResolvedValue({ clips: [] }),
      compose: vi.fn(),
    },
    reels: { getProject: vi.fn(), getRenderStatus: vi.fn() },
  },
}));
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({
  VisualPostActions: (p: Record<string, unknown>) => { visualProps(p); return null; },
}));

import ReelEditorModal from '../ReelEditorModal';

describe('ReelEditorModal passes the reel source id', () => {
  it('hands VisualPostActions reel:<kit> so scheduled reels can follow their edits', async () => {
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await waitFor(() => expect(visualProps).toHaveBeenCalled());
    expect(visualProps.mock.calls[0][0]).toMatchObject({ contentKitId: 'k1', sourceOutputId: 'reel:k1', outputKind: 'reel' });
  });
});
