import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { BROLL_TEXT_MAX_CHARS, textTooLong } from '../broll-style-table';

const getByKitId = vi.hoisted(() => vi.fn());
const composeMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  api: {
    brollReels: {
      getBRollLibrary: () =>
        Promise.resolve({
          clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }],
          categories: ['realestate'],
        }),
      getByKitId,
      getUserClips: () => Promise.resolve({ clips: [] }),
      compose: composeMock,
    },
    reels: { getProject: vi.fn(), getRenderStatus: vi.fn() },
  },
}));
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({ VisualPostActions: () => null }));

import ReelEditorModal from '../ReelEditorModal';

const PLACEHOLDER = 'A punchy phrase or sentence...';

describe('text block cap', () => {
  it('is 300 and counts characters', () => {
    expect(BROLL_TEXT_MAX_CHARS).toBe(300);
    expect(textTooLong('a'.repeat(300))).toBe(false);
    expect(textTooLong('a'.repeat(301))).toBe(true);
  });
});

describe('ReelEditorModal text cap', () => {
  beforeEach(() => {
    composeMock.mockReset();
    getByKitId.mockReset().mockResolvedValue({ id: 'p1', templateId: 'broll-compose-bold_impact' });
    localStorage.clear();
  });

  it('puts maxLength 300 on the segment inputs and the single block', async () => {
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const boxes = await screen.findAllByPlaceholderText(PLACEHOLDER);
    for (const b of boxes) expect(b.getAttribute('maxlength')).toBe('300');
    fireEvent.click(screen.getByText('Single Block'));
    const single = screen.getByPlaceholderText('One complete idea. 8-15 words.');
    expect(single.getAttribute('maxlength')).toBe('300');
  });

  it('shows a red counter and disables Render for a restored 301-character draft', async () => {
    localStorage.setItem(
      'reel-editor-draft:k1',
      JSON.stringify({
        projectId: 'p1',
        mode: 'segments',
        segments: [
          { text: 'a'.repeat(301), duration: 3 },
          { text: 'short', duration: 3 },
        ],
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const counter = await screen.findByText('301 / 300');
    expect(counter.className).toContain('text-red-400');
    expect(screen.getByRole('alert', { name: '' }).textContent).toContain('Each text block can be up to 300 characters.');
    const generate = screen.getByRole('button', { name: 'Generate Reel' });
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(composeMock).not.toHaveBeenCalled();
  });

  it('keeps Render enabled at exactly 300 characters', async () => {
    localStorage.setItem(
      'reel-editor-draft:k1',
      JSON.stringify({
        projectId: 'p1',
        mode: 'segments',
        segments: [
          { text: 'a'.repeat(300), duration: 3 },
          { text: 'short', duration: 3 },
        ],
      }),
    );
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const counter = await screen.findByText('300 / 300');
    expect(counter.className).not.toContain('text-red-400');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate Reel' })).not.toBeDisabled());
  });
});
