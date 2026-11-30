'use client';

import { useEffect, useState } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import { api, type VideoClip, type VideoUpload } from '@/lib/api-client';
import type { PanelTarget, RequestedOutput } from '@/lib/just-echo-client';
import { Button } from '@/components/ds/Button';
import { Thumb } from '@/components/ds/Thumb';
import { cx } from '@/components/ds/cx';
import { formatElapsed } from '@/components/echo/clip-progress';
import { CLIP_POLL_GIVE_UP_MS, CLIP_POLL_HIDDEN_MS, CLIP_POLL_MS } from '@/components/echo/EchoClipProgress';
import { KitResultCard } from './KitResultCard';

/** Consecutive failed status fetches before the card stops pulsing and points to the Library. */
export const MAX_POLL_FAILURES = 5;

export type StepState = 'done' | 'active' | 'waiting';
export type JobStep = { label: string; state: StepState };

const FULL_STEPS = [
  { label: 'Listened to your video', kind: 'base' },
  { label: 'Finding your best moments', kind: 'base' },
  { label: 'Cutting clips with captions', kind: 'clips' },
  { label: 'Writing posts, the carousel and the blog', kind: 'written' },
] as const;

/** How many of the four full steps are finished for an upload status. */
function stepRank(status: string): number {
  switch (status) {
    case 'analyzing':
      return 1;
    case 'extracting':
    case 'captioning':
      return 2;
    case 'generating':
      return 3;
    case 'completed':
      return 4;
    default:
      return 0; // pending, uploading, transcribing
  }
}

/** Steps for the requested outputs. The first step not yet done is the active one. */
export function stepsFor(status: string, hasClips: boolean, wantsWritten: boolean): JobStep[] {
  const rank = stepRank(status);
  const kept = FULL_STEPS.map((s, i) => ({ ...s, i })).filter(
    (s) => s.kind === 'base' || (s.kind === 'clips' ? hasClips : wantsWritten),
  );
  let activeSet = false;
  return kept.map((s) => {
    if (s.i < rank) return { label: s.label, state: 'done' as const };
    if (!activeSet && status !== 'completed') {
      activeSet = true;
      return { label: s.label, state: 'active' as const };
    }
    return { label: s.label, state: 'waiting' as const };
  });
}

const WRITTEN: RequestedOutput[] = ['posts', 'carousel', 'blog'];

export function wantsFor(outputs: RequestedOutput[]): { clips: boolean; written: boolean } {
  // No chosen outputs means the backend default, which makes everything.
  if (outputs.length === 0) return { clips: true, written: true };
  return { clips: outputs.includes('clips'), written: outputs.some((o) => WRITTEN.includes(o)) };
}

function wordCount(text?: string): number | null {
  const t = text?.trim();
  return t ? t.split(/\s+/).length : null;
}

type Snapshot = {
  upload: VideoUpload | null;
  clips: VideoClip[];
  kitId: string | null;
};

export type VideoJobCardProps = {
  uploadId: string;
  outputs: RequestedOutput[];
  /** ISO time the job was attached; elapsed time counts from here. */
  createdAt?: string;
  onOpenPanel: (t: PanelTarget) => void;
  setDraft?: (v: string) => void;
  /** Restarts a failed upload. The card resumes polling once it resolves. */
  onRetry: () => void | Promise<void>;
};

export function VideoJobCard({ uploadId, outputs, createdAt, onOpenPanel, setDraft, onRetry }: VideoJobCardProps) {
  const [snap, setSnap] = useState<Snapshot>({ upload: null, clips: [], kitId: null });
  const [attempt, setAttempt] = useState(0);
  const [stalled, setStalled] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [startedAt] = useState(() => {
    const t = createdAt ? Date.parse(createdAt) : NaN;
    return Number.isFinite(t) ? t : Date.now();
  });
  const [now, setNow] = useState(() => Date.now());

  const status = snap.upload?.status ?? 'pending';
  const terminal = status === 'completed' || status === 'failed';

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begun = Date.now();
    let failures = 0;
    setStalled(false);

    const tick = async () => {
      let done = false;
      try {
        const r = await api.clips.get(uploadId);
        if (cancelled) return;
        failures = 0;
        if (r.success) {
          const { upload, clips, contentKit } = r.data;
          setSnap({ upload, clips: clips ?? [], kitId: contentKit?.id ?? null });
          done = upload.status === 'completed' || upload.status === 'failed';
        }
      } catch {
        // Keep the last state and try again on the next tick, until it keeps failing.
        failures += 1;
      }
      if (cancelled || done) return;
      if (failures >= MAX_POLL_FAILURES || Date.now() - begun > CLIP_POLL_GIVE_UP_MS) {
        setStalled(true);
        return;
      }
      const hidden = typeof document !== 'undefined' && document.hidden;
      timer = setTimeout(tick, hidden ? CLIP_POLL_HIDDEN_MS : CLIP_POLL_MS);
    };
    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [uploadId, attempt]);

  useEffect(() => {
    if (terminal) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [terminal]);

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      await onRetry();
      setSnap((s) => ({ ...s, upload: s.upload ? { ...s.upload, status: 'pending', statusMessage: undefined } : s.upload }));
      setAttempt((n) => n + 1);
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'We could not restart this video. Please try again.');
    } finally {
      setRetrying(false);
    }
  }

  if (status === 'completed') {
    if (snap.kitId) return <KitResultCard kitId={snap.kitId} onOpenPanel={onOpenPanel} setDraft={setDraft} />;
    return (
      <div className="flex items-center gap-3 rounded-[14px] border border-je-hair bg-je-item p-[10px]">
        <Check size={16} strokeWidth={1.7} aria-hidden="true" className="text-je-ok" />
        <span className="flex-1 text-[13px] font-medium">Your video is ready</span>
        <Button size="sm" onClick={() => onOpenPanel({ kind: 'clips', id: uploadId })}>
          Open clips
        </Button>
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <div className="flex flex-col gap-3 rounded-[14px] border border-je-hair bg-je-item p-3">
        <div className="flex items-start gap-2 text-[13px] text-je-ink-2">
          <CircleAlert size={16} strokeWidth={1.7} aria-hidden="true" className="mt-[2px] shrink-0" />
          <span>{retryError ?? snap.upload?.statusMessage ?? 'This video did not finish.'}</span>
        </div>
        <div>
          <Button size="sm" loading={retrying} onClick={retry}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const want = wantsFor(outputs);
  const steps = stepsFor(status, want.clips, want.written);
  const words = wordCount(snap.upload?.transcriptText);
  const duration = snap.upload?.durationSeconds;
  const cutting = status === 'extracting' || status === 'captioning';
  const showClips = want.clips && (snap.clips.length > 0 || cutting);

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-je-hair bg-je-item p-3" aria-busy={stalled ? undefined : true}>
      <ol className="flex flex-col gap-2">
        {steps.map((s) => (
          <li
            key={s.label}
            aria-current={s.state === 'active' ? 'step' : undefined}
            className={cx('flex items-center gap-2 text-[13px]', s.state === 'waiting' ? 'text-je-faint' : 'text-je-ink')}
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

      {showClips && (
        <ul className="grid list-none grid-cols-4 gap-2">
          {snap.clips.map((c, i) => (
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
      )}

      <div className="je-mono flex flex-wrap gap-x-3 text-[11px] text-je-muted">
        <span>{formatElapsed((now - startedAt) / 1000)} elapsed</span>
        {typeof duration === 'number' && duration > 0 && <span>{formatElapsed(duration)} video</span>}
        {words !== null && <span>{words.toLocaleString()} words</span>}
      </div>
      <p className="text-[12px] text-je-muted">
        {stalled ? 'Still working. Check your Library.' : "You can leave. I'll email you when it's done."}
      </p>
    </div>
  );
}
