import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SamplePanel } from './SamplePanel';
import { BREAKDOWN } from '@/lib/just-echo/breakdown-sample';

describe('SamplePanel', () => {
  it('shows How Echo works, the Sample label and the breakdown', () => {
    const { container } = render(<SamplePanel onMakeYourOwn={() => {}} />);
    expect(screen.getByRole('heading', { name: 'How Echo works' })).toBeInTheDocument();
    expect(screen.getByText('Sample')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-moment-card]')).toHaveLength(BREAKDOWN.moments.length);
    expect(container.querySelectorAll('video')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Play/ })).toBeNull();
  });

  it('Make your own calls back', async () => {
    const onMake = vi.fn();
    render(<SamplePanel onMakeYourOwn={onMake} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make your own' }));
    expect(onMake).toHaveBeenCalledTimes(1);
  });
});
