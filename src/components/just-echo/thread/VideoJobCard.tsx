'use client';

import { Check, CircleAlert } from 'lucide-react';
import type { PanelTarget, RequestedOutput } from '@/lib/just-echo-client';
import { Button } from '@/components/ds/Button';
import { cx } from '@/components/ds/cx';
import { stageLabel, type ClipStage } from '@/components/echo/clip-progress';
import { KitResultCard } from './KitResultCard';
import { ClipThumbs, JobBar, JobMeta, JobSteps, LeaveLine, useElapsedSeconds } from './VideoJobParts';
import { VideoJobFailure } from './VideoJobFailure';
import { useEffect, useState } from 'react';
import { MAX_POLL_FAILURES, useVideoJob } from './useVideoJob';
import { barFor, isLinkSource, jobStage, stepsFor, wantsFor, wordCount } from './video-job-model';

export { MAX_POLL_FAILURES };
export { stepsFor, wantsFor } from './video-job-model';
export type { JobStep, StepState } from './video-job-model';

export type VideoJobCardProps = {
  uploadId: string;
  outputs: RequestedOutput[];
  /** ISO time the job was attached; elapsed time counts from here. */
  createdAt?: string;
  /** True when the clips panel for this upload is open beside the thread (desktop only shows it). */
  panelOpen?: boolean;
  onOpenPanel: (t: PanelTarget) => void;
  setDraft?: (v: string) => void;
  /** Called once the job has completed, so the thread can offer a next step. */
  onDone?: (uploadId: string) => void;
  /** Restarts a failed upload. The card resumes polling once it resolves. */
  onRetry: () => void | Promise<void>;
};

/**
 * The live row for a video job in the thread. Compact (stage, bar, Open) on its own;
 * on a phone, or when the panel is closed, the stages show too. With the panel open on
 * desktop the full view lives there, so the stages are hidden here (xl and up).
 * It turns into the result card when the job completes.
 */
export function VideoJobCard({ uploadId, outputs, createdAt, panelOpen = false, onOpenPanel, setDraft, onDone, onRetry }: VideoJobCardProps) {
  const job = useVideoJob(uploadId);
  const { upload, clips, kitId, stalled } = job;
  const [startedAt] = useState(() => {
    const t = createdAt ? Date.parse(createdAt) : NaN;
    return Number.isFinite(t) ? t : Date.now();
  });
  const status = upload?.status ?? 'pending';
  const terminal = status === 'completed' || status === 'failed';
  const elapsed = useElapsedSeconds(startedAt, !terminal && !stalled);

  useEffect(() => {
    if (status === 'completed') onDone?.(uploadId);
  }, [status, uploadId, onDone]);

  if (status === 'completed') {
    if (kitId) return <KitResultCard kitId={kitId} onOpenPanel={onOpenPanel} setDraft={setDraft} />;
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
    const full = <VideoJobFailure message={upload?.statusMessage} onRetry={onRetry} onRestarted={job.restart} />;
    if (!panelOpen) return full;
    // The panel shows the failure with Retry on desktop, so the thread keeps a one-liner there.
    return (
      <>
        <div className="xl:hidden">{full}</div>
        <div className="hidden items-center gap-2 text-[13px] text-je-ink-2 xl:flex" data-testid="video-job-failed-compact">
          <CircleAlert size={16} strokeWidth={1.7} aria-hidden="true" />
          <span>We could not clip this video. Details and Retry are in the panel.</span>
        </div>
      </>
    );
  }

  const want = wantsFor(outputs, job.writesContent);
  const stage = jobStage(job.job, upload?.status);
  const steps = stepsFor(status, want.clips, want.written, isLinkSource(upload), stage);
  const active = steps.find((s) => s.state === 'active');
  const bar = barFor(status, upload?.progressPercent, job.percent, job.job?.progressPercent, stage);
  const cutting = status === 'extracting' || status === 'captioning';
  const showClips = want.clips && (clips.length > 0 || cutting);
  // The full view is in the panel on desktop; keep this row to one line there.
  const detail = cx('flex flex-col gap-3', panelOpen && 'xl:hidden');

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-je-hair bg-je-item p-3" aria-busy={stalled ? undefined : true} data-testid="video-job-row">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="truncate text-[13px] font-bold">
            {stageLabel((active?.stage ?? 'queued') as ClipStage)}
            {!bar.indeterminate && <span className="je-mono ml-2 text-[11px] font-normal text-je-muted">{bar.percent}%</span>}
          </span>
          <JobBar percent={bar.percent} indeterminate={bar.indeterminate} stalled={stalled} label="Clipping progress" thin />
        </div>
        <Button size="sm" variant="secondary" onClick={() => onOpenPanel({ kind: 'clips', id: uploadId })}>
          Open
        </Button>
      </div>

      <div className={detail} data-testid="video-job-detail">
        <JobSteps steps={steps} stalled={stalled} />
        {showClips && <ClipThumbs clips={clips} cutting={cutting} />}
        <JobMeta
          elapsed={elapsed}
          duration={upload?.durationSeconds}
          words={wordCount(upload?.transcriptText)}
          clipCount={clips.length}
        />
        <LeaveLine phase="accepted" stalled={stalled} />
      </div>
    </div>
  );
}
