import { useEffect, useState } from 'react';
import { listListingReels } from '@/lib/just-echo-client';

/** Reels left on the account. Fetched once on mount; any failure leaves it at 0. */
export function useReelBalance(): number {
  const [balance, setBalance] = useState(0);
  useEffect(() => {
    let live = true;
    listListingReels()
      .then((r) => {
        if (live && typeof r?.balance === 'number') setBalance(r.balance);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return balance;
}
