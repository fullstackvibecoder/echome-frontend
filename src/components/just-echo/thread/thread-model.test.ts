import { describe, it, expect } from 'vitest';
import {
  applyTurnEvent,
  collapseReceipts,
  effectiveConfirmState,
  itemsFromMessages,
  type ThreadItem,
} from './thread-model';
import type { PublicMessage } from '@/lib/just-echo-client';

function msg(p: Partial<PublicMessage> & { id: string }): PublicMessage {
  return {
    conversationId: 'c1',
    role: 'user',
    content: '',
    event: null,
    confirmState: null,
    actionId: null,
    createdAt: '2026-11-27T00:00:00Z',
    ...p,
  };
}

type Confirm = Extract<ThreadItem, { kind: 'confirm' }>;

describe('thread-model', () => {
  it('itemsFromMessages maps roles and events in order', () => {
    const items = itemsFromMessages(
      [
        msg({ id: 'a', role: 'user', content: 'hi' }),
        msg({ id: 'b', role: 'assistant', content: 'hello' }),
        msg({ id: 'c', role: 'assistant', content: '' }),
        msg({ id: 'd', role: 'event', event: { type: 'receipt', verb: 'SAVED', label: 'Kit', link: '/k' } }),
        msg({ id: 'e', role: 'event', event: { type: 'confirm', tool: 'post_now', preview: 'p', expiresAt: 100 } }),
        msg({ id: 'f', role: 'event', event: { type: 'confirm', tool: 'post_now', preview: 'p', expiresAt: 100 }, confirmState: 'confirmed' }),
        msg({ id: 'g', role: 'event', event: { type: 'upgrade', message: 'Upgrade', status: 402 } }),
        msg({ id: 'h', role: 'event', event: { type: 'job_done', jobType: 'video', jobId: 'j', state: 'ready', label: 'Clips' } }),
        msg({ id: 'i', role: 'event', event: null }),
      ],
      50,
    );
    expect(items.map((i) => [i.kind, i.key])).toEqual([
      ['user', 'a'],
      ['echo', 'b'],
      ['receipt', 'd'],
      ['confirm', 'e'],
      ['confirm', 'f'],
      ['upgrade', 'g'],
      ['job', 'h'],
    ]);
    expect((items[3] as Confirm).state).toBe('pending');
    expect((items[4] as Confirm).state).toBe('confirmed');
    expect(items[2]).toMatchObject({ verb: 'SAVED', label: 'Kit', link: '/k' });
  });

  it('upgrade events keep their code, live and stored', () => {
    const live = applyTurnEvent([], { type: 'upgrade', message: 'Used up', status: 403, code: 'QUOTA_EXCEEDED' });
    expect(live).toEqual([{ kind: 'upgrade', key: 'live-upgrade-0', message: 'Used up', code: 'QUOTA_EXCEEDED' }]);
    const noCode = applyTurnEvent([], { type: 'upgrade', message: 'Needs a plan', status: 402 });
    expect(noCode[0]).not.toHaveProperty('code');
    const stored = itemsFromMessages(
      [msg({ id: 'u', role: 'event', event: { type: 'upgrade', message: 'Used up', status: 403, code: 'QUOTA_EXCEEDED' } })],
      50,
    );
    expect(stored[0]).toMatchObject({ kind: 'upgrade', code: 'QUOTA_EXCEEDED' });
  });

  it('appends streamed text to the live echo item', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'text', content: '\n\nHel' });
    items = applyTurnEvent(items, { type: 'text', content: 'lo' });
    expect(items).toEqual([{ kind: 'echo', key: 'live-text-0', text: 'Hello' }]);
  });

  it('starts a new echo item after a tool row', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'text', content: 'a' });
    items = applyTurnEvent(items, { type: 'tool_start', toolCallId: 't1', tool: 'x', summary: 'Working' });
    items = applyTurnEvent(items, { type: 'text', content: 'b' });
    expect(items.map((i) => i.kind)).toEqual(['echo', 'working', 'echo']);
    expect(items[2].key).toBe('live-text-2');
  });

  it('replaces the working row with its receipt', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'tool_start', toolCallId: 't1', tool: 'x', summary: 'Working' });
    items = applyTurnEvent(items, { type: 'tool_done', toolCallId: 't1', receipt: { verb: 'SAVED', label: 'Kit' } });
    expect(items).toEqual([{ kind: 'receipt', key: 'live-tool-t1', verb: 'SAVED', label: 'Kit', link: undefined }]);
    const pushed = applyTurnEvent([], { type: 'tool_done', toolCallId: 't2', receipt: { verb: 'A', label: 'B' } });
    expect(pushed).toHaveLength(1);
    expect(pushed[0].key).toBe('live-tool-t2');
  });

  it('drops the PREVIEW receipt so the confirm card stands alone', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'tool_start', toolCallId: 't1', tool: 'post_now', summary: 'Posting' });
    items = applyTurnEvent(items, { type: 'tool_done', toolCallId: 't1', receipt: { verb: 'PREVIEW', label: 'x' } });
    expect(items).toEqual([]);
    items = applyTurnEvent(items, { type: 'confirm_pending', messageId: 'm1', tool: 'post_now', preview: 'p', expiresAt: 10 });
    expect(items.map((i) => i.kind)).toEqual(['confirm']);
  });

  it('attaches a panel to its receipt', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'tool_start', toolCallId: 't1', tool: 'x', summary: 'W' });
    items = applyTurnEvent(items, { type: 'tool_done', toolCallId: 't1', receipt: { verb: 'SAVED', label: 'Kit' } });
    items = applyTurnEvent(items, { type: 'panel', toolCallId: 't1', target: { kind: 'kit', id: 'k1' } });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'receipt', panel: { kind: 'kit', id: 'k1' } });
  });

  it('a new confirm cancels older pending confirms of the same tool', () => {
    let items: ThreadItem[] = [];
    items = applyTurnEvent(items, { type: 'confirm_pending', messageId: 'm1', tool: 'post_now', preview: 'a', expiresAt: 10 });
    items = applyTurnEvent(items, { type: 'confirm_pending', messageId: 'm2', tool: 'schedule_post', preview: 'b', expiresAt: 10 });
    items = applyTurnEvent(items, { type: 'confirm_pending', messageId: 'm3', tool: 'post_now', preview: 'c', expiresAt: 10 });
    expect(items.map((i) => (i as Confirm).state)).toEqual(['cancelled', 'pending', 'pending']);
  });

  it('effectiveConfirmState expires a lapsed pending confirm', () => {
    const base: Confirm = { kind: 'confirm', key: 'k', messageId: 'k', tool: 't', preview: 'p', expiresAt: 100, state: 'pending' };
    expect(effectiveConfirmState(base, 99)).toBe('pending');
    expect(effectiveConfirmState(base, 101)).toBe('expired');
    const running = { ...base, state: 'running' as const };
    expect(effectiveConfirmState(running, 160)).toBe('running');
    expect(effectiveConfirmState(running, 161)).toBe('failed');
    expect(effectiveConfirmState({ ...base, state: 'confirmed' }, 999)).toBe('confirmed');
  });

  it('does not mutate the input array', () => {
    const items: ThreadItem[] = [
      { kind: 'echo', key: 'live-text-0', text: 'a' },
      { kind: 'confirm', key: 'm1', messageId: 'm1', tool: 'x', preview: 'p', expiresAt: 1, state: 'pending' },
    ];
    const snapshot = JSON.stringify(items);
    applyTurnEvent(items, { type: 'text', content: 'b' });
    applyTurnEvent(items, { type: 'confirm_pending', messageId: 'm2', tool: 'x', preview: 'p', expiresAt: 1 });
    applyTurnEvent(items, { type: 'error', code: 'e', message: 'm' });
    expect(JSON.stringify(items)).toBe(snapshot);
  });
});

describe('collapseReceipts', () => {
  const r = (key: string, verb: string, label: string): ThreadItem => ({ kind: 'receipt', key, verb, label });

  it('merges consecutive identical receipts into one with a count', () => {
    const out = collapseReceipts([r('a', 'CHECKED', 'Kit processing'), r('b', 'CHECKED', 'Kit processing'), r('c', 'CHECKED', 'Kit processing')]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'receipt', key: 'a', label: 'Kit processing (x3)', count: 3 });
  });

  it('keeps non-consecutive duplicates separate', () => {
    const out = collapseReceipts([r('a', 'CHECKED', 'Kit'), { kind: 'echo', key: 'e', text: 'hi' }, r('b', 'CHECKED', 'Kit')]);
    expect(out.map((i) => i.key)).toEqual(['a', 'e', 'b']);
    expect(out[0]).not.toHaveProperty('count');
  });

  it('is applied by itemsFromMessages', () => {
    const ev = { type: 'receipt' as const, verb: 'CHECKED', label: 'Kit processing' };
    const items = itemsFromMessages(
      [msg({ id: '1', role: 'event', event: ev }), msg({ id: '2', role: 'event', event: ev })],
      0,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ count: 2 });
  });
});

describe('thread-model video_job', () => {
  const vj = msg({
    id: 'v1',
    role: 'event',
    event: { type: 'video_job', uploadId: 'u1', outputs: ['clips'], createdAt: '2026-11-30T00:00:00Z' },
  });
  const done = (jobId: string) =>
    msg({ id: 'd' + jobId, role: 'event', event: { type: 'job_done', jobType: 'video', jobId, state: 'ready', label: 'Video' } });

  it('maps the event to a video_job item', () => {
    expect(itemsFromMessages([vj], 0)).toEqual([
      { kind: 'video_job', key: 'v1', uploadId: 'u1', outputs: ['clips'], createdAt: '2026-11-30T00:00:00Z' },
    ]);
  });

  it('drops the job_done for the same upload so one card shows, keeps others', () => {
    const items = itemsFromMessages([vj, done('u1'), done('u2')], 0);
    expect(items.map((i) => i.kind)).toEqual(['video_job', 'job']);
  });
});

describe('clip start receipt becomes the live job row', () => {
  const started = { type: 'receipt' as const, verb: 'STARTED', label: 'clips from video link', panel: { kind: 'clips' as const, id: 'u9' } };

  it('stored: the STARTED receipt is a video_job, and the later job_done for it is folded in', () => {
    const items = itemsFromMessages(
      [
        msg({ id: 'r', role: 'event', event: started }),
        msg({ id: 'd', role: 'event', event: { type: 'job_done', jobType: 'video', jobId: 'u9', state: 'ready', label: 'Clips' } }),
      ],
      0,
    );
    expect(items).toEqual([{ kind: 'video_job', key: 'r', uploadId: 'u9', outputs: [], createdAt: '2026-11-27T00:00:00Z' }]);
  });

  it('a receipt for something else stays a receipt', () => {
    const items = itemsFromMessages([msg({ id: 'r', role: 'event', event: { ...started, verb: 'FETCHED' } })], 0);
    expect(items[0].kind).toBe('receipt');
  });

  it('live: the panel event converts the receipt', () => {
    let items = applyTurnEvent([], { type: 'tool_start', toolCallId: 't1', summary: 'Starting clips' } as never);
    items = applyTurnEvent(items, { type: 'tool_done', toolCallId: 't1', receipt: { verb: 'STARTED', label: 'clips from video link' } } as never);
    expect(items[0].kind).toBe('receipt');
    items = applyTurnEvent(items, { type: 'panel', toolCallId: 't1', target: { kind: 'clips', id: 'u9' } });
    expect(items[0]).toMatchObject({ kind: 'video_job', uploadId: 'u9' });
  });
});

describe('partial kit job_done', () => {
  const partialEvent = {
    type: 'job_done' as const, jobType: 'generation' as const, jobId: 'g1', state: 'ready' as const, label: 'Kit',
    panel: { kind: 'kit' as const, id: 'k1' },
    partial: { platforms: ['blog'], note: "The blog didn't finish. Ask Echo to try it again." },
  };

  it('carries the note onto the job item', () => {
    const items = itemsFromMessages([msg({ id: 'p', role: 'event', event: partialEvent })], 0);
    expect(items[0]).toMatchObject({ kind: 'job', state: 'ready', note: "The blog didn't finish. Ask Echo to try it again." });
  });

  it('a complete kit has no note', () => {
    const whole = { ...partialEvent, partial: undefined };
    const items = itemsFromMessages([msg({ id: 'p', role: 'event', event: whole })], 0);
    expect(items[0]).not.toHaveProperty('note');
  });

  it('a reel turn keeps the note and the photo inputs on the user item, ahead of the card', () => {
    const items = itemsFromMessages(
      [
        msg({ id: 'u1', role: 'user', content: 'make a reel', event: { type: 'reel_inputs', reelId: 'r1', photoCount: 3, hasVoice: false } }),
        msg({ id: 'e1', role: 'event', event: { type: 'listing_reel_job', reelId: 'r1', createdAt: 'x' } }),
      ],
      0,
    );
    expect(items.map((i) => i.kind)).toEqual(['user', 'listing_reel_job']);
    expect(items[0]).toMatchObject({ kind: 'user', text: 'make a reel', reel: { reelId: 'r1', photoCount: 3 } });
  });

  it('a photos-only reel turn still shows a user item', () => {
    const items = itemsFromMessages(
      [msg({ id: 'u1', role: 'user', content: '', event: { type: 'reel_inputs', reelId: 'r1', photoCount: 2, hasVoice: true } })],
      0,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'user', text: '' });
  });
});
