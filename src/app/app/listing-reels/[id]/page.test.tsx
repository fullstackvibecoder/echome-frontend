import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'r1' }) }));
vi.mock('@/components/just-echo/panel/ListingReelPanel', () => ({
  ListingReelPanel: ({ reelId }: { reelId: string }) => <div data-testid="panel">{reelId}</div>,
}));

import ListingReelPage from './page';

describe('/app/listing-reels/[id]', () => {
  it('renders inside the Just Echo token scope', () => {
    const { container, getByTestId } = render(<ListingReelPage />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains('je')).toBe(true);
    expect(root.classList.contains('je-canvas')).toBe(true);
    expect(root.contains(getByTestId('panel'))).toBe(true);
  });
});
