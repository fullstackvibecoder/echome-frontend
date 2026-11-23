'use client';

import { useSyncExternalStore } from 'react';
import { Calendar, ExternalLink } from 'lucide-react';
import { spaceGrotesk } from '@/lib/fonts';
import { isOfficeHoursRegistrationEnabled } from '@/lib/flags';
import {
  OFFICE_HOURS_JOIN_URL,
  buildOfficeHoursIcs,
  formatOfficeHoursDate,
  getNextOfficeHours,
} from '@/lib/office-hours';
import { OfficeHoursForm } from './OfficeHoursForm';

const subscribeNever = () => () => {};

function downloadIcs(start: Date) {
  const blob = new Blob([buildOfficeHoursIcs(start)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'echome-office-hours.ics';
  a.click();
  URL.revokeObjectURL(url);
}

export function OfficeHoursContent() {
  const enabled = isOfficeHoursRegistrationEnabled();
  // Empty on the server and first paint, the real date once hydrated.
  const startIso = useSyncExternalStore(subscribeNever, () => getNextOfficeHours().start.toISOString(), () => '');
  const start = startIso ? new Date(startIso) : null;

  return (
    <section className={`${spaceGrotesk.variable} bg-home-paper pt-20 text-home-ink`}>
      <div className="mx-auto flex max-w-[1320px] flex-col gap-16 px-4 py-20 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-6">
            <h1 className="m-0 font-grotesk text-[clamp(40px,5vw,72px)] font-bold leading-[0.95] tracking-[-0.04em]">
              Live help with EchoMe every Tuesday at 11:30 AM Eastern.
            </h1>
            <p className="m-0 max-w-[36em] text-[17px] leading-normal text-home-muted">
              Office hours are a live call with the EchoMe team. Bring a question. We will show you how to do it, live, in
              your own account. It is free and open to everyone, paid or on the free kits.
            </p>
            <ul className="m-0 flex max-w-[36em] list-none flex-col gap-2 p-0 text-[17px] leading-normal">
              <li>Ask anything about voice, clips, carousels or posting.</li>
              <li>Watch us do it step by step.</li>
              <li>Pick up tips from what other members ask.</li>
            </ul>
            <p className="m-0 font-grotesk text-xl font-semibold">
              Next session: {start ? formatOfficeHoursDate(start) : 'Tuesday at 11:30 AM ET'}
            </p>
            <p className="m-0 text-home-muted">The first session is Tuesday, December 1, 2026.</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <a
                href={OFFICE_HOURS_JOIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-home-ink px-6 py-3.5 text-[15px] font-semibold text-home-paper transition-opacity hover:opacity-85"
              >
                Join the call
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
              {start && (
                <button
                  type="button"
                  onClick={() => downloadIcs(start)}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border border-home-ink/25 px-6 py-3.5 text-[15px] font-semibold transition-colors hover:bg-home-ink/5"
                >
                  <Calendar className="h-4 w-4" aria-hidden="true" />
                  Add to Calendar
                </button>
              )}
            </div>
          </div>

          <div className="rounded-[32px] bg-home-stage p-6 text-home-paper sm:p-10">
            {enabled ? (
              <OfficeHoursForm fallbackStart={start} />
            ) : (
              <div className="flex flex-col gap-3">
                <h2 className="m-0 font-grotesk text-3xl font-bold tracking-[-0.02em]">Sign-up opens soon.</h2>
                <p className="m-0 text-home-stage-muted">
                  You do not need to sign up to come. Use the join link at the time of the call. Soon you will be able to
                  save a seat and get a calendar invite by email.
                </p>
                <a
                  href={OFFICE_HOURS_JOIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex w-fit items-center gap-2 rounded-full bg-home-signal px-6 py-3.5 text-[15px] font-semibold text-home-ink transition-opacity hover:opacity-85"
                >
                  Join link
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
