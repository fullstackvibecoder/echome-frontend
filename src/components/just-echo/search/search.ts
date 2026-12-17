import type { ConversationSummary } from '@/lib/just-echo-client';

export type SearchGroup = 'Conversations' | 'Kits' | 'Videos';
export type SearchResult = { group: SearchGroup; id: string; title: string };

export type SearchSource = {
  conversations: ConversationSummary[];
  kits: { id: string; title: string | null }[];
  videos: { id: string; title: string }[];
};

const PER_GROUP = 6;
/** Before anything is typed: the latest of each, few enough to fit without scrolling. */
const RECENT_CONVERSATIONS = 5;
const RECENT_KITS = 6;

export function searchItems(query: string, src: SearchSource): SearchResult[] {
  const q = query.trim().toLowerCase();
  const conversations = src.conversations.map((c) => ({ id: c.id, title: c.title ?? 'New conversation' }));
  const kits = src.kits.map((k) => ({ id: k.id, title: k.title ?? 'Untitled kit' }));
  if (!q) {
    return [
      ...conversations.slice(0, RECENT_CONVERSATIONS).map((c) => ({ group: 'Conversations' as const, ...c })),
      ...kits.slice(0, RECENT_KITS).map((k) => ({ group: 'Kits' as const, ...k })),
    ];
  }
  const pick = (group: SearchGroup, rows: { id: string; title: string }[]): SearchResult[] =>
    rows
      .filter((r) => r.title.toLowerCase().includes(q))
      .slice(0, PER_GROUP)
      .map((r) => ({ group, id: r.id, title: r.title }));
  return [
    ...pick('Conversations', conversations),
    ...pick('Kits', kits),
    ...pick('Videos', src.videos),
  ];
}
