'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { ListingReelView } from '@/lib/just-echo-client';
import { activeStepIndex, FILMING_SLOW_AFTER_MIN, FILMING_SLOW_NOTE, REEL_STEPS, RETAKE_NOTE, STEP_ESTIMATE } from './reel-stages';

type Timing = Pick<ListingReelView, 'stage' | 'startedAt' | 'stageStartedAt' | 'shotsDone' | 'shotsTotal' | 'retaking'>;

function parseTime(iso?: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** Whole seconds since `iso`, ticking each second. Null when there is no usable timestamp. Never negative. */
function useElapsedSec(iso?: string): number | null {
  const start = parseTime(iso);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    // Re-sync at once (the timestamp may have just arrived), then tick.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [start]);
  return start === null ? null : Math.max(0, Math.floor((now - start) / 1000));
}

function clock(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** A spinner, or a still dot for people who ask for less motion. */
function ActiveMark() {
  return (
    <span aria-hidden="true" className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
      <span
        data-testid="reel-step-spinner"
        className="hidden h-3.5 w-3.5 rounded-full border-2 border-je-hair border-t-[var(--je-accent)] motion-safe:inline-block motion-safe:animate-spin"
      />
      <span data-testid="reel-step-dot" className="inline-block h-2 w-2 rounded-full bg-[var(--je-accent)] motion-safe:hidden" />
    </span>
  );
}

/** The five reel steps with a live indicator, an expectation line, shot progress and elapsed time. Used by the thread card and the panel. */
export function ReelProgressSteps({ view }: { view: Timing }) {
  const active = activeStepIndex(view.stage);
  const total = view.shotsTotal;
  const done = view.shotsDone ?? 0;
  const showShots = view.stage === 'shots' && typeof total === 'number' && total > 1;
  const elapsed = useElapsedSec(view.startedAt);
  const stageElapsed = useElapsedSec(view.stageStartedAt);
  const slowFilming = view.stage === 'shots' && stageElapsed !== null && stageElapsed > FILMING_SLOW_AFTER_MIN * 60;

  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col gap-1">
        {REEL_STEPS.map((s, i) => {
          const isActive = i === active;
          const isDone = i < active;
          const note = isActive ? (slowFilming ? FILMING_SLOW_NOTE : STEP_ESTIMATE[s.label]) : undefined;
          return (
            <li
              key={s.label}
              aria-current={isActive ? 'step' : undefined}
              className={`flex items-start gap-2 text-[14px] ${isActive ? 'font-bold text-je-ink' : 'text-je-muted'}`}
            >
              <span className="mt-[2px] inline-flex h-4 w-4 shrink-0 items-center justify-center">
                {isActive ? (
                  <ActiveMark />
                ) : isDone ? (
                  <Check size={14} strokeWidth={2} aria-hidden="true" className="text-je-ok" data-testid="reel-step-check" />
                ) : null}
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span>{s.label}</span>
                {note && <span className="text-[13px] font-normal text-je-muted">{note}</span>}
                {isActive && view.stage === 'shots' && view.retaking && <span className="text-[13px] font-normal text-je-muted">{RETAKE_NOTE}</span>}
                {isActive && showShots && (
                  <span className="flex flex-col gap-1">
                    <span className="text-[13px] font-normal text-je-muted">{`Shot ${Math.min(total, done + 1)} of ${total}`}</span>
                    <span
                      role="progressbar"
                      aria-label="Shots finished"
                      aria-valuemin={0}
                      aria-valuemax={total}
                      aria-valuenow={Math.min(total, done)}
                      className="h-1 w-40 max-w-full overflow-hidden rounded-full bg-je-hair"
                    >
                      <span
                        className="block h-full rounded-full bg-[var(--je-accent)] transition-[width] duration-500 motion-reduce:transition-none"
                        style={{ width: `${Math.round((Math.min(total, done) / total) * 100)}%` }}
                      />
                    </span>
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {elapsed !== null && (
        <p className="text-[13px] text-je-muted" data-testid="reel-elapsed">
          {clock(elapsed)} so far
        </p>
      )}
    </div>
  );
}
