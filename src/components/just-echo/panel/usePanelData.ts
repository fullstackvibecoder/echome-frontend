'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Loads panel data and reloads when `refreshKey` (or the id) changes. A reload
 * keeps showing the last good data, so the panel does not flash empty when
 * Echo finishes a tool. A failed first load sets `error`. Callers key the component by id, so a new id starts fresh.
 */
export const POLL_MS = 8_000;
export const POLL_MAX_MS = 20 * 60_000;

export function usePanelData<T>(
  load: () => Promise<T>,
  id: string,
  refreshKey: number,
  /** While this returns true for the loaded data, the panel reloads every 8s (up to 20 min). */
  isPending?: (data: T) => boolean,
): { data: T | null; loading: boolean; error: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    loadRef.current().then(
      (next) => {
        if (cancelled) return;
        setData(next);
        setError(false);
        setLoading(false);
      },
      () => {
        if (cancelled) return;
        setError(true);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, refreshKey, nonce]);

  const pending = data !== null && !!isPending && isPending(data);
  useEffect(() => {
    if (!pending) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt >= POLL_MAX_MS) {
        clearInterval(timer);
        return;
      }
      setNonce((n) => n + 1);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending, id]);

  return { data, loading, error, reload: () => setNonce((n) => n + 1) };
}
