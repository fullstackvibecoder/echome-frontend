import { describe, it, expect } from 'vitest';
import {
  buildOfficeHoursIcs,
  formatOfficeHoursDate,
  getNextOfficeHours,
  parseSessionDate,
  torontoWallTimeToDate,
  validateOfficeHoursForm,
} from './office-hours';

const next = (iso: string) => getNextOfficeHours(new Date(iso));

describe('getNextOfficeHours', () => {
  it('starts on Dec 1, 2026 (EST, 16:30Z) for any earlier date', () => {
    for (const iso of ['2026-11-23T15:00:00Z', '2026-11-25T12:00:00Z', '2026-10-06T12:00:00Z', '2026-12-01T12:00:00Z']) {
      const r = next(iso);
      expect(r.dateKey).toBe('2026-12-01');
      expect(r.start.toISOString()).toBe('2026-12-01T16:30:00.000Z');
    }
  });

  it('counts the session in progress, then moves a week on', () => {
    expect(next('2026-12-01T17:00:00Z').dateKey).toBe('2026-12-01'); // 12:00 ET, in progress
    expect(next('2026-12-01T17:30:00Z').dateKey).toBe('2026-12-08'); // 12:30 ET, ended
  });

  it('on Wednesday gives the following Tuesday', () => {
    expect(next('2026-12-02T15:00:00Z').dateKey).toBe('2026-12-08');
  });

  it('uses Toronto date, not UTC date, near midnight', () => {
    // 2026-12-09 03:00Z is still Tuesday Dec 8 22:00 ET (session over) -> Dec 15
    expect(next('2026-12-09T03:00:00Z').dateKey).toBe('2026-12-15');
    // 2026-12-08 03:00Z is Monday Dec 7 22:00 ET -> Dec 8
    expect(next('2026-12-08T03:00:00Z').dateKey).toBe('2026-12-08');
  });

  it('keeps 11:30 Eastern across DST (EST 16:30Z, EDT 15:30Z)', () => {
    expect(next('2027-03-02T20:00:00Z').start.toISOString()).toBe('2027-03-09T16:30:00.000Z'); // still EST
    expect(next('2027-03-10T12:00:00Z').start.toISOString()).toBe('2027-03-16T15:30:00.000Z'); // EDT from Mar 14
    expect(next('2027-11-01T12:00:00Z').start.toISOString()).toBe('2027-11-02T15:30:00.000Z'); // EDT until Nov 7
    expect(next('2027-11-03T12:00:00Z').start.toISOString()).toBe('2027-11-09T16:30:00.000Z'); // EST
  });
});

describe('torontoWallTimeToDate', () => {
  it('handles the spring-forward and fall-back days', () => {
    expect(torontoWallTimeToDate({ year: 2027, month: 3, day: 14 }, 11, 30).toISOString()).toBe('2027-03-14T15:30:00.000Z');
    expect(torontoWallTimeToDate({ year: 2027, month: 11, day: 7 }, 11, 30).toISOString()).toBe('2027-11-07T16:30:00.000Z');
  });
});

describe('formatting and parsing', () => {
  it('formats the first session', () => {
    expect(formatOfficeHoursDate(next('2026-11-23T15:00:00Z').start)).toBe('Tuesday, December 1, 2026 at 11:30 AM ET');
  });
  it('parses date-only and ISO values, rejects junk', () => {
    expect(parseSessionDate('2026-12-01')?.toISOString()).toBe('2026-12-01T16:30:00.000Z');
    expect(parseSessionDate('2026-12-08T16:30:00.000Z')?.toISOString()).toBe('2026-12-08T16:30:00.000Z');
    expect(parseSessionDate('nope')).toBeNull();
    expect(parseSessionDate(undefined)).toBeNull();
  });
  it('builds a weekly Tuesday ics in Toronto time', () => {
    const ics = buildOfficeHoursIcs(next('2026-11-23T15:00:00Z').start);
    expect(ics).toContain('DTSTART;TZID=America/Toronto:20261201T113000');
    expect(ics).toContain('DTEND;TZID=America/Toronto:20261201T123000');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU');
  });
});

describe('validateOfficeHoursForm', () => {
  const ok = { email: 'a@b.co', firstName: '', question: '', company: '' };
  it('accepts a bare email', () => expect(validateOfficeHoursForm(ok)).toEqual({}));
  it('requires an email', () => expect(validateOfficeHoursForm({ ...ok, email: ' ' }).email).toBeTruthy());
  it('rejects a bad email', () => expect(validateOfficeHoursForm({ ...ok, email: 'a@b' }).email).toBeTruthy());
  it('caps the question length', () =>
    expect(validateOfficeHoursForm({ ...ok, question: 'x'.repeat(1001) }).question).toBeTruthy());
});
