import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ThanksPage from './page';

describe('/reels/thanks', () => {
  it('tells the buyer to check email and links recovery and the app', () => {
    render(<ThanksPage />);
    expect(screen.getByText(/Check your email to sign in/)).toBeInTheDocument();
    expect(screen.getByText(/Your reels are on your account/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot password' })).toHaveAttribute('href', '/auth/forgot-password');
    expect(screen.getByRole('link', { name: 'Open Echo' })).toHaveAttribute('href', '/app');
  });
});
