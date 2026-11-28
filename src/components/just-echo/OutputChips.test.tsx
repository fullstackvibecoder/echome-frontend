import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OutputChips } from './OutputChips';

describe('OutputChips', () => {
  it('renders the five labels with aria-pressed and reports toggles', async () => {
    const onToggle = vi.fn();
    render(<OutputChips selected={['posts']} onToggle={onToggle} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Clips', 'Posts', 'Carousel', 'Blog', 'Reel']);
    expect(screen.getByRole('button', { name: 'Posts' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Clips' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Blog' }));
    expect(onToggle).toHaveBeenCalledWith('blog');
  });

  it('shows an optional hint', () => {
    render(<OutputChips selected={[]} onToggle={() => {}} />);
    expect(screen.getByText('Optional: pick what to make')).toBeInTheDocument();
  });
});
