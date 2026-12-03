/**
 * Pure model for the Just Echo thread: folds stored messages and live SSE
 * events into display items. No React, no I/O, never mutates its input.
 */
import type { EchoTurnEvent, PanelTarget, PublicMessage, RequestedOutput } from '@/lib/just-echo-client';

export type ConfirmState = 'pending' | 'running' | 'confirmed' | 'cancelled' | 'expired' | 'failed';

export type ThreadItem =
  | { kind: 'user'; key: string; text: string; reel?: { reelId: string; photoCount: number; hasVoice: boolean } }
  | { kind: 'echo'; key: string; text: string }
  | { kind: 'working'; key: string; label: string }
  | { kind: 'receipt'; key: string; verb: string; label: string; link?: string; panel?: PanelTarget; count?: number }
  | { kind: 'confirm'; key: string; messageId: string; tool: string; preview: string; expiresAt: number; state: ConfirmState }
  | { kind: 'upgrade'; key: string; message: string; code?: string }
  | { kind: 'limit'; key: string }
  | { kind: 'video_job'; key: string; uploadId: string; outputs: RequestedOutput[]; createdAt: string }
  | { kind: 'listing_reel_job'; key: string; reelId: string; createdAt: string }
  | { kind: 'job'; key: string; label: string; state: 'ready' | 'failed'; panel?: PanelTarget; note?: string }
  | { kind: 'error'; key: string; message: string };

const CONFIRM_STATES: readonly ConfirmState[] = [
  'pending',
  'running',
  'confirmed',
  'cancelled',
  'expired',
  'failed',
];

function toConfirmState(value: string | null): ConfirmState {
  return CONFIRM_STATES.includes(value as ConfirmState) ? (value as ConfirmState) : 'pending';
}

/** Merges consecutive receipts with the same verb and label into one with a count. */
export function collapseReceipts(items: ThreadItem[]): ThreadItem[] {
  const out: ThreadItem[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (item.kind === 'receipt' && prev && prev.kind === 'receipt' && prev.verb === item.verb && prev.label.replace(/ \(x\d+\)$/, '') === item.label) {
      const count = (prev.count ?? 1) + 1;
      out[out.length - 1] = { ...prev, count, label: `${item.label} (x${count})` };
    } else {
      out.push(item);
    }
  }
  return out;
}

/** The receipt Echo shows for a started clip job: it becomes the live job row. */
export function isClipStartReceipt(verb: string, panel?: PanelTarget): panel is PanelTarget & { id: string } {
  return verb.toUpperCase() === 'STARTED' && panel?.kind === 'clips' && !!panel.id;
}

export function itemsFromMessages(messages: PublicMessage[], nowSec: number): ThreadItem[] {
  void nowSec; // expiry is derived at render time via effectiveConfirmState
  const items: ThreadItem[] = [];
  // The video_job card is the single card for an upload, so its job_done is not shown separately.
  const videoUploads = new Set<string>();
  for (const m of messages) {
    if (m.event?.type === 'video_job') videoUploads.add(m.event.uploadId);
    if (m.event?.type === 'receipt' && isClipStartReceipt(m.event.verb, m.event.panel)) videoUploads.add(m.event.panel.id);
  }
  for (const m of messages) {
    if (m.role === 'user') {
      const inputs = m.event?.type === 'reel_inputs' ? m.event : null;
      const reel = inputs ? { reelId: inputs.reelId, photoCount: inputs.photoCount, hasVoice: inputs.hasVoice } : undefined;
      if (m.content || reel) items.push({ kind: 'user', key: m.id, text: m.content, ...(reel ? { reel } : {}) });
    } else if (m.role === 'assistant') {
      if (m.content) items.push({ kind: 'echo', key: m.id, text: m.content });
    } else if (m.event) {
      const e = m.event;
      switch (e.type) {
        case 'receipt':
          if (isClipStartReceipt(e.verb, e.panel)) {
            // A clip job started from a link: the same live row as an uploaded video. Everything is made (outputs []).
            items.push({ kind: 'video_job', key: m.id, uploadId: e.panel.id, outputs: [], createdAt: m.createdAt });
            break;
          }
          items.push({ kind: 'receipt', key: m.id, verb: e.verb, label: e.label, link: e.link, panel: e.panel });
          break;
        case 'confirm':
          items.push({
            kind: 'confirm',
            key: m.id,
            messageId: m.id,
            tool: e.tool,
            preview: e.preview,
            expiresAt: e.expiresAt,
            state: toConfirmState(m.confirmState),
          });
          break;
        case 'upgrade':
          items.push({ kind: 'upgrade', key: m.id, message: e.message, ...(e.code ? { code: e.code } : {}) });
          break;
        case 'video_job':
          items.push({ kind: 'video_job', key: m.id, uploadId: e.uploadId, outputs: e.outputs, createdAt: e.createdAt });
          break;
        case 'listing_reel_job':
          items.push({ kind: 'listing_reel_job', key: m.id, reelId: e.reelId, createdAt: e.createdAt });
          break;
        case 'job_done':
          if (e.jobType === 'video' && videoUploads.has(e.jobId)) break;
          items.push({ kind: 'job', key: m.id, label: e.label, state: e.state, panel: e.panel, ...(e.partial?.note ? { note: e.partial.note } : {}) });
          break;
      }
    }
  }
  return collapseReceipts(items);
}

export function applyTurnEvent(items: ThreadItem[], event: EchoTurnEvent): ThreadItem[] {
  switch (event.type) {
    case 'text': {
      const last = items[items.length - 1];
      if (last && last.kind === 'echo' && last.key.startsWith('live-')) {
        return [...items.slice(0, -1), { ...last, text: last.text + event.content }];
      }
      return [
        ...items,
        { kind: 'echo', key: `live-text-${items.length}`, text: event.content.replace(/^\n+/, '') },
      ];
    }
    case 'tool_start':
      return [...items, { kind: 'working', key: `live-tool-${event.toolCallId}`, label: event.summary }];
    case 'tool_done': {
      const key = `live-tool-${event.toolCallId}`;
      if (event.receipt.verb === 'PREVIEW') return items.filter((i) => i.key !== key);
      const receipt: ThreadItem = {
        kind: 'receipt',
        key,
        verb: event.receipt.verb,
        label: event.receipt.label,
        link: event.receipt.link,
      };
      return items.some((i) => i.key === key)
        ? items.map((i) => (i.key === key ? receipt : i))
        : [...items, receipt];
    }
    case 'panel': {
      const key = `live-tool-${event.toolCallId}`;
      return items.map((i): ThreadItem => {
        if (i.kind !== 'receipt' || i.key !== key) return i;
        if (isClipStartReceipt(i.verb, event.target)) {
          return { kind: 'video_job', key, uploadId: event.target.id, outputs: [], createdAt: new Date().toISOString() };
        }
        return { ...i, panel: event.target };
      });
    }
    case 'confirm_pending':
      return [
        ...items.map((i): ThreadItem =>
          i.kind === 'confirm' && i.tool === event.tool && i.state === 'pending'
            ? { ...i, state: 'cancelled' }
            : i,
        ),
        {
          kind: 'confirm',
          key: event.messageId,
          messageId: event.messageId,
          tool: event.tool,
          preview: event.preview,
          expiresAt: event.expiresAt,
          state: 'pending',
        },
      ];
    case 'upgrade':
      return [
        ...items,
        { kind: 'upgrade', key: `live-upgrade-${items.length}`, message: event.message, ...(event.code ? { code: event.code } : {}) },
      ];
    case 'error':
      return [...items, { kind: 'error', key: `live-error-${items.length}`, message: event.message }];
    default:
      return items;
  }
}

export function effectiveConfirmState(
  item: Extract<ThreadItem, { kind: 'confirm' }>,
  nowSec: number,
): ConfirmState {
  if (item.state === 'pending' && item.expiresAt < nowSec) return 'expired';
  if (item.state === 'running' && item.expiresAt + 60 < nowSec) return 'failed';
  return item.state;
}

/** A finished kit or clips result: a ready job that points at a kit or clips, or a video job that completed. */
export function isFinishedResult(item: ThreadItem, doneVideoIds: ReadonlySet<string>): boolean {
  if (item.kind === 'job') return item.state === 'ready' && (item.panel?.kind === 'kit' || item.panel?.kind === 'clips');
  if (item.kind === 'video_job') return doneVideoIds.has(item.uploadId);
  return false;
}

/** True when the conversation already holds a finished kit or clips result. */
export function hasFinishedResult(items: ThreadItem[], doneVideoIds: ReadonlySet<string>): boolean {
  return items.some((i) => isFinishedResult(i, doneVideoIds));
}

/** True when the latest thing in the thread is a finished kit or clips result. */
export function endsWithFinishedResult(items: ThreadItem[], doneVideoIds: ReadonlySet<string>): boolean {
  const last = items[items.length - 1];
  return !!last && isFinishedResult(last, doneVideoIds);
}
