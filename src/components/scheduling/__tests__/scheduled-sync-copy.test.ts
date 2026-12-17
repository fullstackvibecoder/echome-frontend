import { describe, it, expect } from 'vitest';
import { noteToCopy, buildSyncLines, MEDIA_KEPT_COPY, FAILED_COPY, TOO_LATE_COPY, RESEND_REJECTED_COPY } from '../scheduled-sync-copy';
import type { PlatformSync } from '@/lib/api-client';

const sync = (over: Partial<PlatformSync>): PlatformSync => ({ follows_edits: true, state: null, note: null, updated_at: null, ...over });
const post = (id: string, s: PlatformSync | undefined, over: Record<string, unknown> = {}) => ({
  post_id: id, platform: 'instagram', status: 'scheduled', scheduled_at: '2030-01-01T15:00:00Z', sync: s, ...over,
});

describe('noteToCopy', () => {
  it('maps every code the backend writes to plain copy', () => {
    expect(noteToCopy('too_late')).toBe(TOO_LATE_COPY);
    expect(noteToCopy('update_failed')).toBe(FAILED_COPY);
    expect(noteToCopy('resend_rejected')).toBe(RESEND_REJECTED_COPY);
    expect(noteToCopy('MEDIA_KEPT_SCHEDULE_EDITS')).toBe(
      "This post keeps the images or video it was scheduled with, so kit changes to them won't reach it. Caption edits still do.",
    );
    expect(noteToCopy('media_kept_schedule_edits')).toBe(MEDIA_KEPT_COPY);
  });

  it('does not alias codes nobody writes (N1)', () => {
    expect(noteToCopy('already_sending')).toBeNull();
    expect(noteToCopy('failed')).toBeNull();
    expect(noteToCopy('updated')).toBeNull();
  });

  it('shows nothing for unknown codes, free text or empty values', () => {
    expect(noteToCopy('SOMETHING_NEW')).toBeNull();
    expect(noteToCopy('Outstand said: rate limit exceeded')).toBeNull();
    expect(noteToCopy('')).toBeNull();
    expect(noteToCopy(null)).toBeNull();
  });

  it('passes through the calendar route sentences exactly', () => {
    expect(noteToCopy(TOO_LATE_COPY)).toBe(TOO_LATE_COPY);
    expect(noteToCopy(MEDIA_KEPT_COPY)).toBe(MEDIA_KEPT_COPY);
  });
});

describe('buildSyncLines', () => {
  it('says nothing for untracked posts', () => {
    expect(buildSyncLines([post('a', undefined)])).toEqual([]);
  });

  it('says nothing that promises updates while the switch is off', () => {
    const lines = buildSyncLines([post('a', sync({ follows_edits: false, state: 'updating' }))]);
    expect(lines).toEqual([]);
  });

  it('shows the kept-edits note on a post that still follows captions', () => {
    const lines = buildSyncLines([post('a', sync({ note: 'MEDIA_KEPT_SCHEDULE_EDITS' }))]);
    expect(lines.map((l) => l.text)).toEqual([MEDIA_KEPT_COPY]);
  });

  it('does not promise caption updates while the switch is off (MF4)', () => {
    const lines = buildSyncLines([post('a', sync({ follows_edits: false, note: 'MEDIA_KEPT_SCHEDULE_EDITS' }))]);
    expect(lines.map((l) => l.text).join(' ')).not.toMatch(/Caption edits still do/);
    expect(lines).toEqual([]);
  });

  it('a post that already failed gets no Already sending or updated line (MF3)', () => {
    const lines = buildSyncLines([
      post('a', sync({ follows_edits: false, state: 'too_late', note: TOO_LATE_COPY }), { status: 'failed' }),
      post('b', sync({ follows_edits: false, state: 'updated', updated_at: '2030-01-01T10:00:00Z' }), { status: 'failed' }),
    ]);
    expect(lines).toEqual([]);
  });

  it('a failed post still gets its Not updated line (MF3)', () => {
    const lines = buildSyncLines([
      post('a', sync({ follows_edits: false, state: 'not_updated', note: 'resend_rejected' }), { status: 'failed' }),
    ]);
    expect(lines.map((l) => l.text)).toEqual([RESEND_REJECTED_COPY]);
  });

  it('puts the day on an update from an earlier day (N3)', () => {
    const now = Date.parse('2030-01-02T18:00:00Z');
    const lines = buildSyncLines(
      [post('a', sync({ state: 'updated', updated_at: '2030-01-01T10:00:00Z' }))],
      now,
    );
    expect(lines[0].text).toMatch(/^Scheduled post updated \w{3}, \w{3} \d{1,2} at \d{1,2}:\d{2}\s?(AM|PM)\.$/);
  });

  it('ignores posted and cancelled rows', () => {
    expect(buildSyncLines([post('a', sync({ state: 'updating' }), { status: 'posted' })])).toEqual([]);
  });

  it('uses the latest update time and a plain failure line', () => {
    const lines = buildSyncLines([
      post('a', sync({ state: 'updated', updated_at: '2030-01-01T10:00:00Z' })),
      post('b', sync({ state: 'updated', updated_at: '2030-01-01T11:30:00Z' })),
      post('c', sync({ state: 'not_updated', note: 'garbage code' })),
    ]);
    expect(lines.some((l) => /^Scheduled post updated .*at /.test(l.text))).toBe(true);
    expect(lines.map((l) => l.text)).toContain(FAILED_COPY);
  });
});
