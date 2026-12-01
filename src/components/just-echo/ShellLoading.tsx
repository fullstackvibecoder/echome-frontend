'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { readLastAccess } from '@/hooks/just-echo/useJustEchoAccess';

const subscribe = () => () => {};
// Server and first hydration pass answer "unknown", which shows the dark canvas.
const serverSnapshot = () => 'unknown';

/**
 * What to show while the page waits on auth. On /app, a browser whose last
 * decision was "classic" gets the classic skeleton; everyone else (Just Echo
 * users and first-ever visits) gets a neutral dark canvas, so a user who is
 * about to get Just Echo never sees the old light app.
 */
export function ShellLoading({ classic }: { classic: ReactNode }) {
  const pathname = usePathname();
  const last = useSyncExternalStore<string>(subscribe, readLastAccess as () => string, serverSnapshot);
  if (pathname === '/app' && last !== 'off') {
    return <div data-testid="shell-loading" data-je-theme="dark" className="je je-canvas min-h-screen" aria-hidden="true" />;
  }
  return <>{classic}</>;
}
