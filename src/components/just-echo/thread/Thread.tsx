'use client';

import { useLayoutEffect, useRef } from 'react';
import type { PanelTarget } from '@/lib/just-echo-client';
import { endsWithFinishedResult, type ThreadItem } from './thread-model';
import { AfterResultRow } from './AfterResultRow';
import { api } from '@/lib/api-client';
import { VideoJobCard } from './VideoJobCard';
import { ListingReelJobCard } from './ListingReelJobCard';
import { JobBar, LeaveLine } from './VideoJobParts';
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
  /** The panel open beside the thread. A clips panel for a job here takes over the full progress view (desktop). */
  openPanel?: PanelTarget | null;
  /** Percent of a video file being uploaded to storage, or null. Not safe to leave until it ends. */
  uploadProgress?: number | null;
  uploadStage?: 'compressing' | 'uploading';
  /** "About 4 min left." for the current step. */
  uploadTimeLeft?: string | null;
  /** Video jobs that finished, so the thread knows a result is done. Owned by the parent. */
  doneVideoIds?: ReadonlySet<string>;
  onVideoDone?: (uploadId: string) => void;
  /** Shows the "Make something else" row under a finished result. Omit to hide it. */
  afterResult?: { onNew: () => void; onKeep: () => void } | null;
};

const NO_IDS: ReadonlySet<string> = new Set();

export function Thread({ items, onOpenPanel, onConfirm, confirmingId, setDraft, openPanel, uploadProgress = null, uploadStage = 'uploading', uploadTimeLeft = null, doneVideoIds = NO_IDS, onVideoDone, afterResult = null }: ThreadProps) {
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
  const tail = (last ? `${last.key}:${'text' in last ? last.text.length : 0}` : '') + (uploadProgress !== null ? ':up' : '');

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
      className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-[max(1rem,calc((100%-760px)/2))] py-4"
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
                panelOpen={openPanel?.kind === 'clips' && openPanel.id === item.uploadId}
                onOpenPanel={onOpenPanel}
                setDraft={setDraft}
                onDone={onVideoDone}
                onRetry={async () => {
                  // Same restart the upload flow uses, with the outputs the user chose.
                  await api.clips.process(item.uploadId, item.outputs.length > 0 ? { outputs: item.outputs } : {});
                }}
              />
            );
          case 'listing_reel_job':
            return <ListingReelJobCard key={item.key} reelId={item.reelId} onOpenPanel={onOpenPanel} />;
          case 'job':
            return <JobRow key={item.key} item={item} onOpenPanel={onOpenPanel} setDraft={setDraft} />;
          case 'error':
            return <ErrorRow key={item.key} item={item} />;
        }
      })}
      {afterResult && uploadProgress === null && endsWithFinishedResult(items, doneVideoIds) && (
        <AfterResultRow onNew={afterResult.onNew} onKeep={afterResult.onKeep} />
      )}
      {uploadProgress !== null && (
        <div className="flex flex-col gap-2 rounded-[14px] border border-je-hair bg-je-item p-3" data-testid="upload-row">
          <div className="flex items-baseline justify-between text-[14px] font-bold">
            <span>{uploadStage === 'compressing' ? 'Shrinking your video for a faster upload' : 'Uploading your video'}</span>
            <span className="je-mono text-[12px] font-normal text-je-muted">{Math.round(uploadProgress)}%</span>
          </div>
          <JobBar percent={Math.round(uploadProgress)} indeterminate={false} label={uploadStage === 'compressing' ? 'Shrinking progress' : 'Upload progress'} thin />
          {uploadStage === 'compressing' ? (
            <p data-testid="keep-open" className="text-[13px] font-bold text-je-ink">Keeps full 1080p quality. Keep this tab open.</p>
          ) : (
            <LeaveLine phase="uploading" />
          )}
          {uploadTimeLeft && (
            <p data-testid="upload-time-left" className="text-[13px] text-je-muted">{uploadTimeLeft}</p>
          )}
        </div>
      )}
    </div>
  );
}
