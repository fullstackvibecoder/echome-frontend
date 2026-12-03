'use client';

import { Button } from '@/components/ds/Button';

const KEY = 'je-keep-here';
const kept = new Set<string>();

function read(): string[] {
  try {
    return JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/** True when the user chose "Keep here" for this conversation earlier in the session. */
export function isKeptHere(conversationKey: string): boolean {
  return kept.has(conversationKey) || read().includes(conversationKey);
}

export function markKeptHere(conversationKey: string): void {
  kept.add(conversationKey);
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify([...new Set([...read(), conversationKey])]));
  } catch {
    // Private mode: the in-memory set still holds for this page.
  }
}

/** Inline offer above the composer when a new video is dropped into a conversation that already has a kit. */
export function NewVideoSuggestion({ onNewChat, onKeepHere }: { onNewChat: () => void; onKeepHere: () => void }) {
  return (
    <div
      role="group"
      aria-label="New video suggestion"
      className="mb-2 flex flex-wrap items-center gap-2 rounded-[14px] border border-je-hair bg-je-item p-[10px]"
    >
      <p className="min-w-[180px] flex-1 text-[14px] font-medium text-je-ink">This looks like a new video. Start it in a new chat?</p>
      <Button size="sm" variant="primary" onClick={onNewChat}>
        New chat
      </Button>
      <Button size="sm" onClick={onKeepHere}>
        Keep here
      </Button>
    </div>
  );
}
