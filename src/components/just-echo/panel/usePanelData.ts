'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Loads panel data and reloads when `refreshKey` (or the id) changes. A reload
 * keeps showing the last good data, so the panel does not flash empty when
 * Echo finishes a tool. A failed first load sets `error`. Callers key the component by id, so a new id starts fresh.
 */
export function usePanelData<T>(
  load: () => Promise<T>,
  id: string,
  refreshKey: number,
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

  return { data, loading, error, reload: () => setNonce((n) => n + 1) };
}
