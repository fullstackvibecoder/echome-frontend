import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let pathname = '/app';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import { ShellLoading } from './ShellLoading';

const classic = <div data-testid="classic-skeleton" />;

describe('ShellLoading', () => {
  beforeEach(() => {
    pathname = '/app';
    localStorage.clear();
  });

  it('shows the dark canvas, never the old skeleton, on a first visit', () => {
    render(<ShellLoading classic={classic} />);
    expect(screen.getByTestId('shell-loading')).toHaveAttribute('data-je-theme', 'dark');
    expect(screen.queryByTestId('classic-skeleton')).toBeNull();
  });

  it('shows the dark canvas when the last decision was Just Echo', () => {
    localStorage.setItem('je-access-last', '1');
    render(<ShellLoading classic={classic} />);
    expect(screen.getByTestId('shell-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('classic-skeleton')).toBeNull();
  });

  it('shows the classic skeleton when the last decision was classic', () => {
    localStorage.setItem('je-access-last', '0');
    render(<ShellLoading classic={classic} />);
    expect(screen.getByTestId('classic-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('shell-loading')).toBeNull();
  });

  it('shows the classic skeleton on other app routes', () => {
    pathname = '/app/library';
    render(<ShellLoading classic={classic} />);
    expect(screen.getByTestId('classic-skeleton')).toBeInTheDocument();
  });
});
