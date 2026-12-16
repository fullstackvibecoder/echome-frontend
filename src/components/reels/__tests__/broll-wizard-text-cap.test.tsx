import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const composeMock = vi.hoisted(() => vi.fn());
const previewMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  default: { brollReels: { compose: composeMock, previewTextOverlays: previewMock } },
  api: { brollReels: { compose: composeMock, previewTextOverlays: previewMock } },
}));
vi.mock('@/components/broll/CuratedBRollPicker', () => ({
  CuratedBRollPicker: ({ onSelectionChange }: { onSelectionChange: (ids: string[]) => void }) => (
    <button onClick={() => onSelectionChange(['c1'])}>pick clip</button>
  ),
}));
vi.mock('@/components/broll/BRollLibrary', () => ({ BRollLibrary: () => null }));

import { BRollReelWizard } from '../BRollReelWizard';

async function toReview() {
  render(<BRollReelWizard />);
  fireEvent.click(screen.getByText('pick clip'));
  fireEvent.click(screen.getByText('Next'));
  fireEvent.change(await screen.findByPlaceholderText(/staging a home/), { target: { value: 'a topic' } });
  fireEvent.click(screen.getByText('Next'));
  return screen.findByPlaceholderText('Text for segment 1...');
}

describe('B-roll wizard text cap', () => {
  beforeEach(() => {
    composeMock.mockReset();
    previewMock.mockReset().mockResolvedValue({ success: true, data: { overlays: [{ text: 'ok text', position: 'center' }] } });
  });

  it('caps the overlay inputs at 300 and blocks Generate over the cap', async () => {
    const input = (await toReview()) as HTMLInputElement;
    expect(input.getAttribute('maxlength')).toBe('300');
    await waitFor(() => expect(input.value).toBe('ok text'));
    const generate = screen.getByRole('button', { name: 'Generate Reel' });
    expect(generate).not.toBeDisabled();

    fireEvent.change(input, { target: { value: 'a'.repeat(301) } });
    expect(screen.getByTestId('wizard-text-too-long').textContent).toBe('Each text block can be up to 300 characters.');
    expect(screen.getByText('301 / 300').className).toContain('text-red-400');
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(composeMock).not.toHaveBeenCalled();
  });
});
