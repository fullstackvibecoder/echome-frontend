import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClipsSection } from '../KitSections';

describe('ClipsSection duration badge', () => {
  it('shows the duration when seconds is valid', () => {
    render(<ClipsSection clips={[{ title: 'A', seconds: 75, score: null }]} />);
    expect(screen.getByText('1:15')).toBeTruthy();
  });
  it('hides the badge when seconds is NaN or undefined', () => {
    const { container } = render(
      <ClipsSection
        clips={[
          { title: 'A', seconds: NaN, score: null },
          { title: 'B', seconds: undefined as unknown as number, score: null },
        ]}
      />,
    );
    expect(container.textContent).not.toMatch(/NaN/);
    expect(container.querySelectorAll('.je-mono').length).toBe(0);
  });
});
