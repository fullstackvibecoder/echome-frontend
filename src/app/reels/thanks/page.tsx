import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Thanks | Listing Reels',
  description: 'Your payment went through. Check your email to sign in.',
  robots: { index: false, follow: false },
};

export default function ReelsThanksPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground">
      <div className="w-full max-w-md">
        <h1 className="font-headline text-3xl font-extrabold">Thank you</h1>
        <p className="mt-3 text-base">Check your email to sign in. Your reels are on your account.</p>
        <p className="mt-3 text-sm text-muted-foreground">
          Didn&apos;t get it? Sign in with{' '}
          <Link href="/auth/forgot-password" className="font-semibold underline">
            Forgot password
          </Link>{' '}
          using the email you paid with.
        </p>
        <Link
          href="/app"
          className="mt-6 inline-block rounded-full bg-gradient-to-r from-primary to-primary-dark px-6 py-3.5 text-base font-bold text-white shadow-lg shadow-primary/30"
        >
          Open Echo
        </Link>
      </div>
    </main>
  );
}
