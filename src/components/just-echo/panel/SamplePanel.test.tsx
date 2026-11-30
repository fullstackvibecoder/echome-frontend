import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SamplePanel } from './SamplePanel';
import { SAMPLE_KIT } from '@/lib/just-echo/sample-kit';

describe('SamplePanel', () => {
  it('shows the Sample tag and the kit read-only', () => {
    render(<SamplePanel onMakeYourOwn={() => {}} />);
    expect(screen.getByText('Sample')).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_KIT.title)).toBeInTheDocument();
    expect(screen.getByText(SAMPLE_KIT.clips[0].title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Schedule/ })).toBeNull();
    expect(screen.queryByText('Try saying')).toBeNull();
  });

  it('Make your own calls back', async () => {
    const onMake = vi.fn();
    render(<SamplePanel onMakeYourOwn={onMake} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make your own' }));
    expect(onMake).toHaveBeenCalledTimes(1);
  });
});
