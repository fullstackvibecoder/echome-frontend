import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/api-client', () => ({ api: { clips: {} } }));
vi.mock('@/components/content-kit/ClipEditorModal', () => ({
  default: ({ clip }: { clip: { title: string } }) => <div data-testid="editor">{clip.title}</div>,
}));
vi.mock('@/components/ExportProgressModal', () => ({ ExportProgressModal: () => null }));

import { ClipList } from './ClipList';
import type { VideoClip } from '@/lib/api-client';

const clips = [
  { id: 'a', title: 'First', duration: 65, videoUploadId: 'u' },
  { id: 'b', title: 'Second', duration: 9, videoUploadId: 'u' },
] as unknown as VideoClip[];

describe('ClipList', () => {
  it('renders a card per clip with its duration and opens the editor on click', async () => {
    render(<ClipList clips={clips} uploadId="u" />);
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(screen.getByText('0:09')).toBeInTheDocument();
    expect(screen.queryByTestId('editor')).toBeNull();
    await userEvent.click(screen.getByText('Second'));
    expect(screen.getByTestId('editor')).toHaveTextContent('Second');
  });
});
