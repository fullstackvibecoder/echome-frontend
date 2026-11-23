/**
 * EchoMe office hours: Tuesdays 11:30 AM Eastern, starting Dec 1, 2026.
 * All date math is done in America/Toronto so DST never moves the session.
 */

export const OFFICE_HOURS_TIME_ZONE = 'America/Toronto';
export const OFFICE_HOURS_JOIN_URL = 'https://meet.tryechome.com';
export const OFFICE_HOURS_START_DATE = '2026-12-01'; // first session (a Tuesday)
export const OFFICE_HOURS_HOUR = 11;
export const OFFICE_HOURS_MINUTE = 30;
export const OFFICE_HOURS_DURATION_MS = 60 * 60 * 1000;
export const OFFICE_HOURS_SCHEDULE_TEXT = 'Tuesdays at 11:30 AM Eastern';

const TUESDAY = 2;

interface YMD {
  year: number;
  month: number; // 1-12
  day: number;
}

function torontoParts(date: Date): YMD & { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: OFFICE_HOURS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

/** The UTC instant for a wall-clock time in America/Toronto. */
export function torontoWallTimeToDate({ year, month, day }: YMD, hour: number, minute: number): Date {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = new Date(asUtc);
  // Two passes settle the offset, including on DST change days.
  for (let i = 0; i < 2; i++) {
    const p = torontoParts(guess);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess = new Date(guess.getTime() + (asUtc - shown));
  }
  return guess;
}

function parseKey(key: string): YMD {
  const [year, month, day] = key.split('-').map(Number);
  return { year, month, day };
}

function toKey({ year, month, day }: YMD): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(ymd: YMD, days: number): YMD {
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function weekday(ymd: YMD): number {
  return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();
}

export interface OfficeHoursSession {
  /** Toronto calendar date, YYYY-MM-DD. */
  dateKey: string;
  /** Session start as a real instant. */
  start: Date;
}

/**
 * The next session that has not ended yet: the first Tuesday on or after
 * Dec 1, 2026, then every Tuesday at 11:30 AM Eastern. A session in progress
 * still counts until it ends (one hour).
 */
export function getNextOfficeHours(now: Date = new Date()): OfficeHoursSession {
  const today = torontoParts(now);
  let day: YMD = { year: today.year, month: today.month, day: today.day };
  if (toKey(day) < OFFICE_HOURS_START_DATE) day = parseKey(OFFICE_HOURS_START_DATE);
  day = addDays(day, (TUESDAY - weekday(day) + 7) % 7);
  let start = torontoWallTimeToDate(day, OFFICE_HOURS_HOUR, OFFICE_HOURS_MINUTE);
  if (start.getTime() + OFFICE_HOURS_DURATION_MS <= now.getTime()) {
    day = addDays(day, 7);
    start = torontoWallTimeToDate(day, OFFICE_HOURS_HOUR, OFFICE_HOURS_MINUTE);
  }
  return { dateKey: toKey(day), start };
}

/** "Tuesday, December 1, 2026 at 11:30 AM ET" */
export function formatOfficeHoursDate(start: Date): string {
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone: OFFICE_HOURS_TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(start);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: OFFICE_HOURS_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(start);
  return `${date} at ${time} ET`;
}

/**
 * Turns the API's nextSessionDate (a date like 2026-12-01 or a full ISO
 * timestamp) into a session start. Returns null if it cannot be read.
 */
export function parseSessionDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return torontoWallTimeToDate(parseKey(value), OFFICE_HOURS_HOUR, OFFICE_HOURS_MINUTE);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ── Form ─────────────────────────────────────────────────────────────

export interface OfficeHoursFormValues {
  email: string;
  firstName: string;
  question: string;
  company: string; // honeypot
}

export type OfficeHoursFormErrors = Partial<Record<'email' | 'firstName' | 'question', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const QUESTION_MAX = 1000;
export const NAME_MAX = 100;

export function validateOfficeHoursForm(values: OfficeHoursFormValues): OfficeHoursFormErrors {
  const errors: OfficeHoursFormErrors = {};
  const email = values.email.trim();
  if (!email) errors.email = 'Add your email so we can send the invite.';
  else if (!EMAIL_RE.test(email) || email.length > 254) errors.email = 'That email does not look right.';
  if (values.firstName.trim().length > NAME_MAX) errors.firstName = 'That name is too long.';
  if (values.question.trim().length > QUESTION_MAX) errors.question = `Keep it under ${QUESTION_MAX} characters.`;
  return errors;
}

export interface RegisterResult {
  ok: boolean;
  product?: string;
  nextSessionDate?: string;
  joinUrl?: string;
  addToCalendarUrl?: string;
}

const API_BASE = () => process.env.NEXT_PUBLIC_API_URL || 'https://api.tryechome.com/api';

export async function registerForOfficeHours(values: OfficeHoursFormValues): Promise<RegisterResult> {
  const body: Record<string, string> = { product: 'echome', email: values.email.trim(), company: values.company };
  if (values.firstName.trim()) body.firstName = values.firstName.trim();
  if (values.question.trim()) body.question = values.question.trim();
  const res = await fetch(`${API_BASE()}/office-hours/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Register failed: ${res.status}`);
  const data = (await res.json()) as RegisterResult;
  if (!data.ok) throw new Error('Register failed');
  return data;
}

export async function fetchNextOfficeHours(): Promise<{ nextSessionDate?: string; joinUrl?: string }> {
  const res = await fetch(`${API_BASE()}/office-hours/next?product=echome`);
  if (!res.ok) throw new Error(`Next failed: ${res.status}`);
  return res.json();
}

/** Calendar file for the whole series (weekly on Tuesday, Toronto time). */
export function buildOfficeHoursIcs(start: Date): string {
  const p = torontoParts(start);
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = (hour: number, minute: number) => `${p.year}${pad(p.month)}${pad(p.day)}T${pad(hour)}${pad(minute)}00`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EchoMe//Office Hours//EN',
    'BEGIN:VEVENT',
    `UID:echome-office-hours-tuesday@tryechome.com`,
    `DTSTART;TZID=${OFFICE_HOURS_TIME_ZONE}:${local(p.hour, p.minute)}`,
    `DTEND;TZID=${OFFICE_HOURS_TIME_ZONE}:${local(p.hour + 1, p.minute)}`,
    'RRULE:FREQ=WEEKLY;BYDAY=TU',
    'SUMMARY:EchoMe Office Hours',
    `DESCRIPTION:Live help with EchoMe. Join: ${OFFICE_HOURS_JOIN_URL}`,
    `URL:${OFFICE_HOURS_JOIN_URL}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
