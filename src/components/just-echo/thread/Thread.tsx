'use client';

import { useLayoutEffect, useRef } from 'react';
import type { PanelTarget } from '@/lib/just-echo-client';
import type { ThreadItem } from './thread-model';
import { api } from '@/lib/api-client';
import { VideoJobCard } from './VideoJobCard';
import { ConfirmRow, EchoRow, ErrorRow, JobRow, LimitRow, ReceiptRow, UpgradeRow, UserRow, WorkingRow } from './rows';

const STICK_PX = 80;

// Read at render so an expiry that passed while the tab sat idle shows as expired.
function currentSec(): number {
  return Math.floor(Date.now() / 1000);
}

export type ThreadProps = {
  items: ThreadItem[];
  onOpenPanel: (t: PanelTarget) => void;
  onConfirm: (messageId: string, approved: boolean) => void;
  confirmingId: string | null;
  /** Lets a result card fill the Echo box. */
  setDraft?: (v: string) => void;
};

export function Thread({ items, onOpenPanel, onConfirm, confirmingId, setDraft }: ThreadProps) {
  const ref = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const prevLen = useRef(0);
  const prevTail = useRef('');
  const nowSec = currentSec();

  function onScroll() {
    const el = ref.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_PX;
  }

  // Streamed text grows the last item in place, so the tail signature (not just
  // the length) tells us when there is new content to follow.
  const last = items[items.length - 1];
  const tail = last ? `${last.key}:${'text' in last ? last.text.length : 0}` : '';

  useLayoutEffect(() => {
    const el = ref.current;
    const grew = items.length > prevLen.current || tail !== prevTail.current;
    const first = prevLen.current === 0;
    prevLen.current = items.length;
    prevTail.current = tail;
    if (el && grew && (first || nearBottom.current)) el.scrollTop = el.scrollHeight;
  }, [items.length, tail]);

  return (
    <div
      ref={ref}
      role="log"
      aria-live="polite"
      aria-label="Conversation with Echo"
      onScroll={onScroll}
      className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-4"
    >
      {items.map((item) => {
        switch (item.kind) {
          case 'user':
            return <UserRow key={item.key} item={item} />;
          case 'echo':
            return <EchoRow key={item.key} item={item} />;
          case 'working':
            return <WorkingRow key={item.key} item={item} />;
          case 'receipt':
            return <ReceiptRow key={item.key} item={item} onOpenPanel={onOpenPanel} />;
          case 'confirm':
            return <ConfirmRow key={item.key} item={item} nowSec={nowSec} confirmingId={confirmingId} onConfirm={onConfirm} />;
          case 'upgrade':
            return <UpgradeRow key={item.key} item={item} />;
          case 'limit':
            return <LimitRow key={item.key} />;
          case 'video_job':
            return (
              <VideoJobCard
                key={item.key}
                uploadId={item.uploadId}
                outputs={item.outputs}
                createdAt={item.createdAt}
                onOpenPanel={onOpenPanel}
                setDraft={setDraft}
                onRetry={async () => {
                  // Same restart the upload flow uses, with the outputs the user chose.
                  await api.clips.process(item.uploadId, item.outputs.length > 0 ? { outputs: item.outputs } : {});
                }}
              />
            );
          case 'job':
            return <JobRow key={item.key} item={item} onOpenPanel={onOpenPanel} setDraft={setDraft} />;
          case 'error':
            return <ErrorRow key={item.key} item={item} />;
        }
      })}
    </div>
  );
}
