import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params }));
// The public page must never mount useAuth: its /auth/me call can hit the 401 redirect.
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => {
    throw new Error('useAuth must not be used on /reels');
  },
}));

const getReelPacks = vi.fn();
const startReelCheckout = vi.fn();
vi.mock('@/lib/reels-buy-client', async () => {
  class ReelCheckoutError extends Error {
    constructor(message: string, readonly status: number, readonly code?: string) {
      super(message);
    }
  }
  return {
    ReelCheckoutError,
    getReelPacks: (...a: unknown[]) => getReelPacks(...a),
    startReelCheckout: (...a: unknown[]) => startReelCheckout(...a),
  };
});

import { ReelCheckoutError } from '@/lib/reels-buy-client';
import ReelsPage from './page';

const PACKS = [
  { id: 'reels_3', reels: 3, available: true, price: { amount: 7500, currency: 'usd' } },
  { id: 'reels_10', reels: 10, available: true, price: { amount: 20000, currency: 'usd' } },
];

const assign = vi.fn();
beforeEach(() => {
  params = new URLSearchParams();
  localStorage.clear();
  getReelPacks.mockReset().mockResolvedValue(PACKS);
  startReelCheckout.mockReset();
  assign.mockReset();
  Object.defineProperty(window, 'location', { value: { assign, pathname: '/reels', search: '' }, writable: true, configurable: true });
});
afterEach(() => vi.unstubAllEnvs());

async function renderPage() {
  render(<ReelsPage />);
  await screen.findByText('$75.00');
}

describe('/reels buy page', () => {
  it('says 1 reel, not 1 reels', async () => {
    getReelPacks.mockResolvedValue([{ id: 'pack_1', reels: 1, available: false }]);
    render(<ReelsPage />);
    expect(await screen.findByText('1 reel')).toBeInTheDocument();
    expect(screen.queryByText('1 reels')).not.toBeInTheDocument();
  });

  it('renders packs from api', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Listing photos in. A story reel out.' })).toBeInTheDocument();
    expect(screen.getByText('3 reels')).toBeInTheDocument();
    expect(screen.getByText('10 reels')).toBeInTheDocument();
    expect(screen.getByText('$25.00 per reel')).toBeInTheDocument();
    expect(screen.getByText('$20.00 per reel')).toBeInTheDocument();
  });

  it('buy posts checkout and redirects', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockResolvedValue('https://checkout.stripe.com/c/pay/abc');
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/abc'));
  });

  it('signed out requires email', async () => {
    startReelCheckout.mockResolvedValue('https://x.test/pay');
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(startReelCheckout).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
    await userEvent.type(screen.getByLabelText('Email'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(startReelCheckout).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText('Email'));
    await userEvent.type(screen.getByLabelText('Email'), 'agent@example.com');
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(startReelCheckout).toHaveBeenCalledWith('reels_3', 'agent@example.com');
  });

  it('signed in sends no email and bearer', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockResolvedValue('https://x.test/pay');
    await renderPage();
    expect(screen.queryByLabelText('Email')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(startReelCheckout).toHaveBeenCalledWith('reels_3', undefined);
  });

  it('sign in to buy shows login link with pack', async () => {
    startReelCheckout.mockRejectedValue(new ReelCheckoutError('You already have an EchoMe account. Sign in to buy reels.', 409, 'SIGN_IN_TO_BUY'));
    await renderPage();
    await userEvent.click(screen.getByLabelText(/10 reels/));
    await userEvent.type(screen.getByLabelText('Email'), 'agent@example.com');
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByText(/already have an EchoMe account/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/auth/login?redirect=${encodeURIComponent('/reels?pack=reels_10')}`,
    );
  });

  it('pack query preselects', async () => {
    params = new URLSearchParams('pack=reels_10');
    await renderPage();
    expect(screen.getByRole('radio', { name: /10 reels/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /3 reels/ })).not.toBeChecked();
  });

  it('503 shows not set up line', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockRejectedValue(new ReelCheckoutError("Checkout isn't set up yet.", 503));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Checkout isn't set up yet.");
  });

  it('429 and unknown errors use plain lines', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockRejectedValueOnce(new ReelCheckoutError('x', 429));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries. Wait a minute and try again.');
    startReelCheckout.mockRejectedValueOnce(new Error('boom'));
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong. Try again.'));
  });

  it('unpriced pack is coming soon', async () => {
    getReelPacks.mockResolvedValue([{ id: 'reels_3', reels: 3, available: false }]);
    render(<ReelsPage />);
    expect(await screen.findByText('Coming soon')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /buy/i })).toBeDisabled();
  });

  it('disables buy while the request is in flight', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockReturnValue(new Promise(() => {}));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(screen.getByRole('button', { name: /buy|opening/i })).toBeDisabled();
    expect(startReelCheckout).toHaveBeenCalledTimes(1);
  });

  it('shows the demo video only when the env url is set', async () => {
    const { container, unmount } = render(<ReelsPage />);
    await screen.findByText('$75.00');
    expect(container.querySelector('video')).toBeNull();
    unmount();
    vi.stubEnv('NEXT_PUBLIC_REELS_DEMO_URL', 'https://cdn.test/demo.mp4');
    const second = render(<ReelsPage />);
    await screen.findByText('$75.00');
    const video = second.container.querySelector('video')!;
    expect(video).toHaveAttribute('src', 'https://cdn.test/demo.mp4');
    expect(video.muted).toBe(true);
    expect(video).toHaveAttribute('loop');
  });

  it('a backend 400 shows the backend message', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockRejectedValue(new ReelCheckoutError('Unknown pack', 400));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown pack');
  });

  it('pageshow persisted resets busy so Back from Stripe is usable', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockResolvedValue('https://checkout.stripe.com/c/pay/abc');
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(screen.getByRole('button', { name: /opening/i })).toBeDisabled();
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });
    expect(screen.getByRole('button', { name: /buy 3 reels/i })).toBeEnabled();
  });

  it('stale session: 400 about email reveals the email field and keeps the pack', async () => {
    localStorage.setItem('authToken', 'tok');
    startReelCheckout.mockRejectedValueOnce(new ReelCheckoutError('Validation error: email is required', 400));
    await renderPage();
    await userEvent.click(screen.getByLabelText(/10 reels/));
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email to continue.');
    expect(screen.getByRole('radio', { name: /10 reels/ })).toBeChecked();
    startReelCheckout.mockResolvedValueOnce('https://checkout.stripe.com/c/pay/abc');
    await userEvent.type(screen.getByLabelText('Email'), 'agent@example.com');
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(startReelCheckout).toHaveBeenLastCalledWith('reels_10', 'agent@example.com');
  });

  it('stale token: a 401 from checkout reveals the email field and keeps the pack', async () => {
    localStorage.setItem('authToken', 'stale');
    startReelCheckout.mockRejectedValueOnce(new ReelCheckoutError('Unauthorized', 401));
    await renderPage();
    await userEvent.click(screen.getByRole('button', { name: /buy/i }));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email to continue.');
  });
});
