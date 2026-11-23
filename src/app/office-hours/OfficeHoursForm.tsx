'use client';

import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import {
  NAME_MAX,
  OFFICE_HOURS_JOIN_URL,
  QUESTION_MAX,
  fetchNextOfficeHours,
  formatOfficeHoursDate,
  parseSessionDate,
  registerForOfficeHours,
  validateOfficeHoursForm,
  type OfficeHoursFormErrors,
  type OfficeHoursFormValues,
} from '@/lib/office-hours';

type Status = 'idle' | 'sending' | 'done' | 'error';

const input =
  'w-full rounded-2xl border border-white/25 bg-white/10 px-4 py-3 text-home-paper placeholder:text-home-stage-muted focus:border-home-signal focus:outline-none';

/** Only rendered when the registration flag is on, so no API call happens while it is off. */
export function OfficeHoursForm({ fallbackStart }: { fallbackStart: Date | null }) {
  const { user } = useAuth();
  // null = untouched, so a signed-in user's details show until they type.
  const [typed, setTyped] = useState<Partial<OfficeHoursFormValues>>({});
  const values: OfficeHoursFormValues = {
    email: typed.email ?? user?.email ?? '',
    firstName: typed.firstName ?? (user?.name || '').trim().split(/\s+/)[0] ?? '',
    question: typed.question ?? '',
    company: typed.company ?? '',
  };
  const [errors, setErrors] = useState<OfficeHoursFormErrors>({});
  const [status, setStatus] = useState<Status>('idle');
  const [sessionStart, setSessionStart] = useState<Date | null>(null);
  const [joinUrl, setJoinUrl] = useState(OFFICE_HOURS_JOIN_URL);

  // Ask the backend for the real next date; the computed one is the fallback.
  useEffect(() => {
    let cancelled = false;
    fetchNextOfficeHours()
      .then((next) => {
        if (cancelled) return;
        const d = parseSessionDate(next.nextSessionDate);
        if (d) setSessionStart(d);
        if (next.joinUrl) setJoinUrl(next.joinUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const set = (key: keyof OfficeHoursFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setTyped((t) => ({ ...t, [key]: e.target.value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'sending') return;
    const found = validateOfficeHoursForm(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setStatus('sending');
    try {
      const result = await registerForOfficeHours(values);
      const d = parseSessionDate(result.nextSessionDate);
      if (d) setSessionStart(d);
      if (result.joinUrl) setJoinUrl(result.joinUrl);
      setStatus('done');
    } catch {
      setStatus('error');
    }
  };

  const shownStart = sessionStart ?? fallbackStart;
  const link = (
    <a
      href={joinUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex w-fit items-center gap-2 rounded-full bg-home-signal px-6 py-3.5 text-[15px] font-semibold text-home-ink transition-opacity hover:opacity-85"
    >
      Join link
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
    </a>
  );

  if (status === 'done') {
    return (
      <div className="flex flex-col gap-3" role="status">
        <h2 className="m-0 font-grotesk text-3xl font-bold tracking-[-0.02em]">You&rsquo;re in.</h2>
        <p className="m-0 text-home-stage-muted">Check your email for the calendar invite.</p>
        {shownStart && <p className="m-0 font-semibold">{formatOfficeHoursDate(shownStart)}</p>}
        {link}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <h2 className="m-0 font-grotesk text-3xl font-bold tracking-[-0.02em]">Save my seat</h2>
      <label className="flex flex-col gap-1.5 text-sm font-semibold">
        Email
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          value={values.email}
          onChange={set('email')}
          aria-invalid={!!errors.email}
          aria-describedby={errors.email ? 'oh-email-error' : undefined}
          className={input}
        />
        {errors.email && (
          <span id="oh-email-error" role="alert" className="text-sm font-normal text-red-300">
            {errors.email}
          </span>
        )}
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-semibold">
        First name (optional)
        <input
          type="text"
          name="firstName"
          autoComplete="given-name"
          maxLength={NAME_MAX}
          value={values.firstName}
          onChange={set('firstName')}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-semibold">
        What do you want covered? (optional)
        <textarea
          name="question"
          rows={3}
          maxLength={QUESTION_MAX}
          value={values.question}
          onChange={set('question')}
          className={input}
        />
        {errors.question && (
          <span role="alert" className="text-sm font-normal text-red-300">
            {errors.question}
          </span>
        )}
      </label>
      {/* Honeypot: hidden from people, bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Company
          <input type="text" name="company" tabIndex={-1} autoComplete="off" value={values.company} onChange={set('company')} />
        </label>
      </div>
      <button
        type="submit"
        disabled={status === 'sending'}
        className="inline-flex cursor-pointer items-center justify-center rounded-full bg-home-signal px-6 py-3.5 text-[15px] font-semibold text-home-ink transition-opacity hover:opacity-85 disabled:cursor-wait disabled:opacity-60"
      >
        {status === 'sending' ? 'Saving...' : 'Save my seat'}
      </button>
      {status === 'error' && (
        <div role="alert" className="flex flex-col gap-3">
          <p className="m-0 text-red-300">We could not save your seat. Please try again. You can still join with the link.</p>
          {link}
        </div>
      )}
    </form>
  );
}
