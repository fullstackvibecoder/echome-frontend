'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getListingReel, type ListingReelView } from '@/lib/just-echo-client';
import { isTerminalStage } from './reel-stages';

export const REEL_POLL_MS = 5000;
/** After an action that may change the reel in the background (an end card update), keep looking this many times. */
const WATCH_TICKS = 12;

export type ListingReelState = {
  view: ListingReelView | null;
  /** True when the first load failed. */
  loadFailed: boolean;
  /** Loads the reel now. */
  refresh: () => Promise<void>;
  /** Uses a view the server just returned (a revise answers with the new view). Polling follows its stage. */
  apply: (view: ListingReelView) => void;
  /** Keeps polling for a minute even though the reel is at a draft. */
  watch: () => void;
};

/**
 * Live view of one listing reel. Polls every 5 seconds while it is being made, stops at
 * draft, approved or failed, pauses while the tab is hidden, and starts again when a
 * revise returns a stage that is still working.
 */
export function useListingReel(reelId: string): ListingReelState {
  const [view, setView] = useState<ListingReelView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [watching, setWatching] = useState(0);
  const alive = useRef(true);
  const watchLeft = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const v = await getListingReel(reelId);
      if (!alive.current) return;
      setView(v);
      setLoadFailed(false);
    } catch {
      // A failed read keeps what is on screen. Only the first load reports it.
      if (alive.current) setView((cur) => { if (!cur) setLoadFailed(true); return cur; });
    }
  }, [reelId]);

  useEffect(() => {
    alive.current = true;
    // The state is set after the fetch resolves, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const stage = view?.stage;
  const working = stage !== undefined && !isTerminalStage(stage);
  const polling = working || watching > 0;

  useEffect(() => {
    if (!polling) return;
    const tick = () => {
      if (document.hidden) return;
      if (watchLeft.current > 0) {
        watchLeft.current -= 1;
        if (watchLeft.current === 0) setWatching(0);
      }
      void refresh();
    };
    const id = setInterval(tick, REEL_POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [polling, refresh]);

  const apply = useCallback((v: ListingReelView) => {
    if (alive.current) setView(v);
  }, []);
  const watch = useCallback(() => {
    watchLeft.current = WATCH_TICKS;
    setWatching((n) => n + 1);
  }, []);

  return { view, loadFailed, refresh, apply, watch };
}
