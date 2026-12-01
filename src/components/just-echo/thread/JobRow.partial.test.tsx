import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('./KitResultCard', () => ({ KitResultCard: () => <div data-testid="kit-card" /> }));
vi.mock('@/lib/api-client', () => ({ api: {} }));

import { JobRow } from './rows';

const base = { kind: 'job' as const, key: 'j', label: 'Kit', state: 'ready' as const, panel: { kind: 'kit' as const, id: 'k1' } };

describe('JobRow partial kit', () => {
  it('shows the note under the kit card', () => {
    render(<JobRow item={{ ...base, note: "The blog didn't finish. Ask Echo to try it again." }} onOpenPanel={vi.fn()} />);
    expect(screen.getByTestId('kit-card')).toBeInTheDocument();
    expect(screen.getByTestId('partial-note')).toHaveTextContent("The blog didn't finish. Ask Echo to try it again.");
  });

  it('shows no note for a complete kit', () => {
    render(<JobRow item={base} onOpenPanel={vi.fn()} />);
    expect(screen.queryByTestId('partial-note')).toBeNull();
  });
});
