'use client';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useJustEchoAccess } from '@/hooks/just-echo/useJustEchoAccess';
import { ShellLoading } from './ShellLoading';

const JustEchoApp = dynamic(() => import('./JustEchoApp').then((m) => m.JustEchoApp), {
  ssr: false,
  loading: () => <div className="je je-canvas min-h-screen" aria-hidden="true" />,
});

// The new shell only understands these. Any other key (topic, transfer,
// echoFile, echoPrompt, classic, ...) is a classic deep link.
// `echoAsk` prefills the Echo box (read once, then stripped by the shell).
const SHELL_PARAMS = new Set(['c', 'open', 'echoAsk']);

// Marketing tracking keys that ride along on email links; they never mean classic.
function isTracking(key: string): boolean {
  return key.startsWith('utm_') || key === 'fbclid' || key === 'gclid' || key === 'ref';
}

export function ShellSwitch({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  // useAuth is per-instance state, not shared: this copy starts with no user and
  // runs its own /auth/me even after the AuthGuard above has finished. Until it
  // answers, a null user must not mean "classic", or the old app flashes.
  const { user, loading: authLoading } = useAuth();
  const access = useJustEchoAccess(user?.id ?? null);

  const shellRoute =
    pathname === '/app' && Array.from(params.keys()).every((k) => SHELL_PARAMS.has(k) || isTracking(k));

  if (shellRoute && authLoading) return <ShellLoading classic={children} />;
  if (shellRoute && access === 'on') return <JustEchoApp />;
  if (shellRoute && access === 'loading') {
    return <div className="je je-canvas min-h-screen" aria-hidden="true" />;
  }
  return <>{children}</>;
}
