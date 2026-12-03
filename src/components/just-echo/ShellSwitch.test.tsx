import type React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let pathname = '/app';
let params = new URLSearchParams();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => params,
  useRouter: () => ({ replace }),
}));
let user: { id: string } | null = { id: 'u1' };
let authLoading = false;
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: authLoading }) }));
let lastAccess: 'on' | 'off' | null = null;
vi.mock('./ShellLoading', () => ({
  ShellLoading: ({ classic }: { classic: React.ReactNode }) =>
    lastAccess === 'off' ? <>{classic}</> : <div data-testid="shell-loading" />,
}));
let access: 'loading' | 'on' | 'off' = 'on';
const accessSpy = vi.fn();
vi.mock('@/hooks/just-echo/useJustEchoAccess', () => ({
  useJustEchoAccess: (id: string | null) => { accessSpy(id); return id ? access : 'off'; },
}));
vi.mock('next/dynamic', () => ({
  default: () => function Stub() { return <div data-testid="je-app" />; },
}));

import { ShellSwitch } from './ShellSwitch';

const classic = <div data-testid="classic" />;

describe('ShellSwitch', () => {
  beforeEach(() => {
    pathname = '/app';
    params = new URLSearchParams();
    user = { id: 'u1' };
    authLoading = false;
    lastAccess = null;
    access = 'on';
    accessSpy.mockClear();
    replace.mockClear();
  });

  it('renders JustEchoApp on /app when on', () => {
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('je-app')).toBeInTheDocument();
    expect(screen.queryByTestId('classic')).toBeNull();
  });

  it('renders JustEchoApp with only c and open params', () => {
    params = new URLSearchParams('c=abc&open=kit');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('je-app')).toBeInTheDocument();
  });

  it('treats the purchase link /app?reels=1 as the Echo shell and strips the param', () => {
    params = new URLSearchParams('reels=1');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('je-app')).toBeInTheDocument();
    expect(screen.queryByTestId('classic')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/app', { scroll: false });
  });

  it('keeps other shell params when stripping reels', () => {
    params = new URLSearchParams('c=abc&reels=1');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(replace).toHaveBeenCalledWith('/app?c=abc', { scroll: false });
  });

  it('renders the classic children on /app/library even when on', () => {
    pathname = '/app/library';
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
    expect(screen.queryByTestId('je-app')).toBeNull();
  });

  it('echoAsk is an Echo shell param, not a classic deep link', () => {
    params = new URLSearchParams('echoAsk=hello');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('je-app')).toBeInTheDocument();
    expect(screen.queryByTestId('classic')).toBeNull();
  });

  it('echoAsk with another classic param is still classic', () => {
    params = new URLSearchParams('echoAsk=hello&echoPrompt=x');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('renders classic for /app?classic=1', () => {
    params = new URLSearchParams('classic=1');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('renders classic when /app carries a classic deep link param', () => {
    for (const q of ['transfer=claude', 'topic=x', 'echoFile=1', 'c=abc&echoPrompt=hi']) {
      params = new URLSearchParams(q);
      const { unmount } = render(<ShellSwitch>{classic}</ShellSwitch>);
      expect(screen.getByTestId('classic')).toBeInTheDocument();
      expect(screen.queryByTestId('je-app')).toBeNull();
      unmount();
    }
  });

  it('tracking params do not force classic', () => {
    for (const q of ['utm_source=email&utm_campaign=x', 'fbclid=1', 'gclid=2', 'ref=nl', 'c=abc&utm_medium=email']) {
      params = new URLSearchParams(q);
      const { unmount } = render(<ShellSwitch>{classic}</ShellSwitch>);
      expect(screen.getByTestId('je-app')).toBeInTheDocument();
      unmount();
    }
  });

  it('renders classic when access is off', () => {
    access = 'off';
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('shows a neutral canvas while loading on /app, never classic', () => {
    access = 'loading';
    const { container } = render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.queryByTestId('classic')).toBeNull();
    const el = container.querySelector('.je.je-canvas');
    expect(el).not.toBeNull();
    expect(el?.textContent).toBe('');
  });

  it('shows classic while loading on other paths or deep links', () => {
    access = 'loading';
    pathname = '/app/library';
    const a = render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
    a.unmount();
    pathname = '/app';
    params = new URLSearchParams('transfer=claude');
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('never calls the access endpoint without a user', () => {
    user = null;
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(accessSpy).toHaveBeenCalledWith(null);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('shows the loading screen, not classic, while its own auth check runs on /app', () => {
    user = null;
    authLoading = true;
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('shell-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('classic')).toBeNull();
  });

  it('a browser last on classic still gets classic while auth loads', () => {
    user = null;
    authLoading = true;
    lastAccess = 'off';
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });

  it('auth loading does not hold back classic routes', () => {
    user = null;
    authLoading = true;
    pathname = '/app/library';
    render(<ShellSwitch>{classic}</ShellSwitch>);
    expect(screen.getByTestId('classic')).toBeInTheDocument();
  });
});
