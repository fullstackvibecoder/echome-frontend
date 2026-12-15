import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const composeMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  api: {
    brollReels: {
      getBRollLibrary: vi.fn().mockResolvedValue({
        clips: [{ id: 'c1', url: 'u', thumbnailUrl: 't', category: 'realestate' }],
        categories: ['realestate'],
      }),
      getByKitId: vi.fn().mockResolvedValue(null),
      getUserClips: vi.fn().mockResolvedValue({ clips: [] }),
      compose: composeMock,
    },
    reels: { getProject: vi.fn(), getRenderStatus: vi.fn() },
  },
}));
vi.mock('../BRollStrip', () => ({ BRollStrip: () => null }));
vi.mock('@/components/content-kit/PostCaptionBlock', () => ({ PostCaptionBlock: () => null }));
vi.mock('@/components/content-kit/VisualPostActions', () => ({ VisualPostActions: () => null }));

import ReelEditorModal from '../ReelEditorModal';

describe('ReelEditorModal total length', () => {
  beforeEach(() => composeMock.mockReset());

  it('disables Generate and shows the message when segments add up to over 90 s', async () => {
    render(<ReelEditorModal open onClose={() => {}} contentKitId="k1" />);
    const generate = await screen.findByRole('button', { name: 'Generate Reel' });
    await waitFor(() => expect(generate).not.toBeDisabled());

    for (let i = 1; i <= 3; i++) {
      const input = screen.getByLabelText(`Seconds for segment ${i}`);
      fireEvent.change(input, { target: { value: '30' } });
      fireEvent.blur(input);
    }
    for (const box of screen.getAllByPlaceholderText('A punchy phrase or sentence...')) {
      fireEvent.change(box, { target: { value: 'some words' } });
    }
    expect(generate).not.toBeDisabled(); // exactly 90 is allowed
    expect(screen.queryByTestId('total-too-long')).toBeNull();

    fireEvent.click(screen.getByText('Add Segment'));
    const fourth = screen.getByLabelText('Seconds for segment 4');
    fireEvent.change(fourth, { target: { value: '1' } });
    fireEvent.blur(fourth);
    fireEvent.change(screen.getAllByPlaceholderText('A punchy phrase or sentence...')[3], { target: { value: 'more words' } });

    expect(screen.getByTestId('total-too-long').textContent).toBe('Reels can be up to 90 seconds. Shorten a segment.');
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(composeMock).not.toHaveBeenCalled();
  });
});
