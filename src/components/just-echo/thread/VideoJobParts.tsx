'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { cx } from '@/components/ds/cx';
import { Thumb } from '@/components/ds/Thumb';
import { formatElapsed } from '@/components/echo/clip-progress';
import type { VideoClip } from '@/lib/api-client';
import { KEEP_OPEN_COPY, LEAVE_OK_COPY, STALLED_COPY, type JobStep } from './video-job-model';

/** Seconds since `startMs`, ticking once a second while `running`. */
export function useElapsedSeconds(startMs: number, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  return Math.max(0, (now - startMs) / 1000);
}

export function JobBar({
  percent,
  indeterminate,
  label,
  stalled,
  thin,
}: {
  percent: number;
  indeterminate: boolean;
  label: string;
  stalled?: boolean;
  thin?: boolean;
}) {
  const sweeping = indeterminate && !stalled;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : percent}
      className={cx('relative w-full overflow-hidden rounded-full', thin ? 'h-1' : 'h-[6px]')}
      style={{ background: 'var(--je-faint)' }}
    >
      {indeterminate ? (
        <i
          data-testid="job-bar-indeterminate"
          className="je-grad absolute inset-y-0 left-0 block w-2/5 rounded-full"
          style={sweeping ? { animation: 'je-slide 1.4s ease-in-out infinite alternate' } : { opacity: 0.4 }}
        />
      ) : (
        <i
          data-testid="job-bar-fill"
          className="je-grad block h-full rounded-full"
          style={{ width: `${percent}%`, transition: 'width 800ms ease-out' }}
        />
      )}
    </div>
  );
}

export function JobSteps({ steps, stalled }: { steps: JobStep[]; stalled: boolean }) {
  return (
    <ol className="flex flex-col gap-2" aria-label="Steps">
      {steps.map((s) => (
        <li
          key={s.label}
          data-state={s.state}
          aria-current={s.state === 'active' ? 'step' : undefined}
          className={cx('flex items-center gap-2 text-[14px]', s.state === 'waiting' ? 'text-je-faint' : 'text-je-ink')}
        >
          {s.state === 'done' ? (
            <Check size={14} strokeWidth={2} aria-hidden="true" className="text-je-ok" />
          ) : (
            <span
              aria-hidden="true"
              className="block h-2 w-2 rounded-full bg-je-muted"
              style={s.state === 'active' && !stalled ? { animation: 'je-pulse 1.2s ease-in-out infinite' } : { opacity: 0.4 }}
            />
          )}
          <span className={s.state === 'active' ? 'font-bold' : undefined}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

export function JobMeta({ elapsed, duration, words, clipCount }: { elapsed: number; duration?: number; words: number | null; clipCount: number }) {
  return (
    <div className="je-mono flex flex-wrap gap-x-3 text-[12px] text-je-muted">
      <span>{formatElapsed(elapsed)} elapsed</span>
      {typeof duration === 'number' && duration > 0 && <span>{formatElapsed(duration)} video</span>}
      {words !== null && <span>{words.toLocaleString()} words</span>}
      {clipCount > 0 && (
        <span>
          {clipCount} {clipCount === 1 ? 'clip' : 'clips'} found
        </span>
      )}
    </div>
  );
}

/** The one place that says whether it is safe to close the tab. */
export function LeaveLine({ phase, stalled }: { phase: 'uploading' | 'accepted'; stalled?: boolean }) {
  if (phase === 'uploading') {
    return (
      <p data-testid="keep-open" className="text-[13px] font-bold text-je-ink">
        {KEEP_OPEN_COPY}
      </p>
    );
  }
  return (
    <p data-testid="leave-ok" className="text-[13px] text-je-muted">
      {stalled ? STALLED_COPY : LEAVE_OK_COPY}
    </p>
  );
}

/** Thumbnails as clips land, plus a placeholder while the next one is being cut. */
export function ClipThumbs({ clips, cutting, cols = 4 }: { clips: VideoClip[]; cutting: boolean; cols?: 3 | 4 }) {
  if (clips.length === 0 && !cutting) return null;
  return (
    <ul className={cx('grid list-none gap-2', cols === 3 ? 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]' : 'grid-cols-4')}>
      {clips.map((c, i) => (
        <li key={c.id}>
          <Thumb src={c.thumbnailUrl} alt={c.title || `Clip ${i + 1}`} aspect="reel" />
        </li>
      ))}
      {cutting && (
        <li aria-hidden="true">
          <Thumb alt="" aspect="reel" state="pending" />
        </li>
      )}
    </ul>
  );
}
