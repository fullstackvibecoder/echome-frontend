'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ReelCheckoutError, getReelPacks, startReelCheckout, type ReelPack } from '@/lib/reels-buy-client';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function money(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amountCents / 100);
  } catch {
    return `${(amountCents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

const priced = (p: ReelPack) => p.available && !!p.price;

function errorLine(err: unknown): string {
  const status = err instanceof ReelCheckoutError ? err.status : 0;
  if (status === 400 && err instanceof ReelCheckoutError && err.message) return err.message;
  if (status === 503) return "Checkout isn't set up yet.";
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  return 'Something went wrong. Try again.';
}

const reelsLabel = (n: number) => `${n} ${n === 1 ? 'reel' : 'reels'}`;

export default function ReelsBuyContent() {
  const searchParams = useSearchParams();
  const wantedPack = searchParams?.get('pack') ?? null;
  // Passive session read: only the stored token's presence, never useAuth or apiClient,
  // whose 401 interceptor would send a stale-token visitor to the login page.
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  useEffect(() => {
    let present = false;
    try {
      present = !!localStorage.getItem('authToken');
    } catch {
      // Treated as signed out.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasToken(present);
  }, []);
  const authLoading = hasToken === null;
  const isAuthenticated = hasToken === true;
  const demoUrl = process.env.NEXT_PUBLIC_REELS_DEMO_URL;

  const [packs, setPacks] = useState<ReelPack[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signInFor, setSignInFor] = useState<{ message: string; packId: string } | null>(null);
  const [staleSession, setStaleSession] = useState(false);
  const inFlight = useRef(false);

  // Back from Stripe can restore this page from the bfcache with busy still set.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        inFlight.current = false;
        setBusy(false);
      }
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  useEffect(() => {
    let live = true;
    getReelPacks()
      .then((list) => live && setPacks(list))
      .catch(() => live && setLoadFailed(true));
    return () => {
      live = false;
    };
  }, []);

  // ?pack= wins when it names a buyable pack; otherwise the first buyable one.
  const selectedId =
    picked ??
    (packs?.find((p) => p.id === wantedPack && priced(p))?.id ?? packs?.find(priced)?.id ?? null);
  const selected = packs?.find((p) => p.id === selectedId) ?? null;
  const needsEmail = !authLoading && (!isAuthenticated || staleSession);

  async function buy() {
    if (!selected || inFlight.current) return;
    setError(null);
    setSignInFor(null);
    const trimmed = email.trim();
    if (needsEmail && !EMAIL_RE.test(trimmed)) {
      setError('Enter a valid email so we can send your sign-in link.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const url = await startReelCheckout(selected.id, needsEmail ? trimmed : undefined);
      window.location.assign(url);
      // Stay disabled: the browser is leaving for Stripe.
    } catch (err) {
      inFlight.current = false;
      setBusy(false);
      if (
        !needsEmail &&
        err instanceof ReelCheckoutError &&
        (err.status === 401 || (err.status === 400 && /email/i.test(err.message)))
      ) {
        // We thought they were signed in but the backend saw no session.
        setPicked(selected.id);
        setStaleSession(true);
        setError('Enter your email to continue.');
      } else if (err instanceof ReelCheckoutError && err.status === 409 && err.code === 'SIGN_IN_TO_BUY') {
        setSignInFor({ message: err.message, packId: selected.id });
      } else {
        setError(errorLine(err));
      }
    }
  }

  function rememberReturn(packId: string) {
    try {
      localStorage.setItem('redirectAfterLogin', `/reels?pack=${packId}`);
    } catch {
      // The ?redirect= param still carries it.
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 md:py-16">
        <div className="grid gap-8 md:grid-cols-[1fr_320px] md:items-start md:gap-12">
          <div>
            <h1 className="font-headline text-3xl font-extrabold leading-tight sm:text-4xl">
              Listing photos in. A story reel out.
            </h1>
            <p className="mt-3 text-base text-muted-foreground sm:text-lg">
              Every fact sourced. Every frame checked against your photos. You approve before anything leaves.
            </p>

            <section aria-labelledby="packs-heading" className="mt-8">
              <h2 id="packs-heading" className="text-lg font-bold">
                Pick a pack
              </h2>

              {loadFailed && (
                <p role="alert" className="mt-3 text-sm text-red-600">
                  Could not load the packs. Refresh to try again.
                </p>
              )}
              {!packs && !loadFailed && <p className="mt-3 text-sm text-muted-foreground">Loading packs...</p>}

              {packs && (
                <div role="radiogroup" aria-labelledby="packs-heading" className="mt-3 grid gap-3 sm:grid-cols-2">
                  {packs.map((p) => {
                    const buyable = priced(p);
                    const checked = p.id === selectedId;
                    return (
                      <label
                        key={p.id}
                        className={`block rounded-xl border p-4 ${
                          checked ? 'border-primary ring-2 ring-primary/40' : 'border-border'
                        } ${buyable ? 'cursor-pointer' : 'opacity-60'}`}
                      >
                        <input
                          type="radio"
                          name="pack"
                          value={p.id}
                          checked={checked}
                          disabled={!buyable}
                          onChange={() => setPicked(p.id)}
                          className="sr-only"
                          aria-label={reelsLabel(p.reels)}
                        />
                        <span className="block text-lg font-bold">{reelsLabel(p.reels)}</span>
                        {buyable && p.price ? (
                          <>
                            <span className="mt-1 block text-2xl font-extrabold">{money(p.price.amount, p.price.currency)}</span>
                            <span className="block text-sm text-muted-foreground">
                              {money(Math.round(p.price.amount / p.reels), p.price.currency)} per reel
                            </span>
                          </>
                        ) : (
                          <span className="mt-1 block text-base font-semibold text-muted-foreground">Coming soon</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </section>

            {needsEmail && packs && (
              <div className="mt-6">
                <label htmlFor="reels-email" className="block text-sm font-semibold">
                  Email
                </label>
                <input
                  id="reels-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby="reels-email-hint"
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-3 text-base"
                />
                <p id="reels-email-hint" className="mt-1 text-sm text-muted-foreground">
                  We send your sign-in link here after you pay.
                </p>
              </div>
            )}

            {signInFor && (
              <p role="alert" className="mt-4 text-sm">
                {signInFor.message}{' '}
                <Link
                  href={`/auth/login?redirect=${encodeURIComponent(`/reels?pack=${signInFor.packId}`)}`}
                  onClick={() => rememberReturn(signInFor.packId)}
                  className="font-semibold underline"
                >
                  Sign in
                </Link>
              </p>
            )}
            {error && (
              <p role="alert" className="mt-4 text-sm text-red-600">
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={buy}
              disabled={busy || !selected || !priced(selected) || authLoading}
              className="mt-6 w-full rounded-full bg-gradient-to-r from-primary to-primary-dark px-6 py-3.5 text-base font-bold text-white shadow-lg shadow-primary/30 transition disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {busy ? 'Opening checkout...' : selected && priced(selected) ? `Buy ${reelsLabel(selected.reels)}` : 'Buy'}
            </button>
          </div>

          {demoUrl && (
            <div className="mx-auto w-full max-w-[280px] md:max-w-none">
              <div className="aspect-[9/16] overflow-hidden rounded-2xl border border-border bg-black">
                <video
                  src={demoUrl}
                  muted
                  loop
                  autoPlay
                  playsInline
                  aria-label="Example listing reel"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
