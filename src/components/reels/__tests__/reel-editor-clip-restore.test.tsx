import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const getByKitId = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({
  default: { create: () => ({ get: vi.fn(), post: vi.fn(), interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) },
}));
vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client');
  return {
    ...actual,
    api: {
      ...actual.api,
      brollReels: {
        getBRollLibrary: () =>
          Promise.resolve({
            clips: [
              { id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' },
              { id: 'c2', url: 'u2', thumbnailUrl: 't2', category: 'travel' },
            ],
            categories: ['realestate', 'travel'],
          }),
        getByKitId,
        getUserClips: () => Promise.resolve({ clips: [] }),
        compose: vi.fn(),
      },
      reels: { ...actual.api.reels, getProject: vi.fn(), getRenderStatus: vi.fn() },
    },
  };
});
vi.mock('../BRollStrip', () => ({
  BRollStrip: ({ selectedClipId }: { selectedClipId: string | null }) => (
    <div data-testid="selected-clip">{selectedClipId}</div>
  ),
}));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({ VisualPostActions: () => null }));

import ReelEditorModal from '../ReelEditorModal';
import { api as realApi } from '@/lib/api-client';

function project(clipIds: unknown) {
  return realApi.reels._transformProject({
    id: 'p1',
    template_id: 'broll-compose-bold_impact',
    generated_content: { broll_clip_ids: clipIds },
  });
}

describe('reopening a reel keeps its clip', () => {
  beforeEach(() => {
    getByKitId.mockReset();
    localStorage.clear();
  });

  it('maps broll_clip_ids to brollClipIds', () => {
    expect(project(['c2']).generatedContent?.brollClipIds).toEqual(['c2']);
    expect(project(undefined).generatedContent?.brollClipIds).toBeUndefined();
    expect(project('nope').generatedContent?.brollClipIds).toBeUndefined();
  });

  it('selects the saved clip on reopen', async () => {
    getByKitId.mockResolvedValue(project(['c2']));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await waitFor(() => expect(screen.getByTestId('selected-clip').textContent).toBe('c2'));
  });

  it('falls back to the realestate clip for an unknown id', async () => {
    getByKitId.mockResolvedValue(project(['gone']));
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    await waitFor(() => expect(screen.getByTestId('selected-clip').textContent).toBe('c1'));
  });
});
