'use client';

import { useCallback, useEffect, useState } from 'react';

export const CHAT_WIDTH_KEY = 'je-chat-width';
export const CHAT_WIDTH_DEFAULT = 440;
export const CHAT_WIDTH_MIN = 360;
export const CHAT_WIDTH_MAX = 640;

export function clampChatWidth(n: number): number {
  if (!Number.isFinite(n)) return CHAT_WIDTH_DEFAULT;
  return Math.min(CHAT_WIDTH_MAX, Math.max(CHAT_WIDTH_MIN, Math.round(n)));
}

/** A stored value that is missing, junk or out of range falls back to a clamped width. */
export function readChatWidth(): number {
  try {
    const raw = window.localStorage.getItem(CHAT_WIDTH_KEY);
    if (raw === null) return CHAT_WIDTH_DEFAULT;
    return clampChatWidth(Number(raw));
  } catch {
    return CHAT_WIDTH_DEFAULT;
  }
}

/** The chat column width beside an open panel. Read after mount so SSR and hydration agree. */
export function useChatWidth(): [number, (n: number) => void] {
  const [width, setWidthState] = useState(CHAT_WIDTH_DEFAULT);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWidthState(readChatWidth());
  }, []);
  const setWidth = useCallback((n: number) => {
    const next = clampChatWidth(n);
    setWidthState(next);
    try {
      window.localStorage.setItem(CHAT_WIDTH_KEY, String(next));
    } catch {
      // Private mode: the width still holds for this page.
    }
  }, []);
  return [width, setWidth];
}
