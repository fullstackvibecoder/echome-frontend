'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Thumb } from '@/components/ds/Thumb';
import type { RequestedOutput } from '@/lib/just-echo-client';
import { ClipList } from '../panel/ClipList';
import { ClipThumbs, JobBar, JobMeta, JobSteps, LeaveLine, useElapsedSeconds } from './VideoJobParts';
import { VideoJobFailure } from './VideoJobFailure';
import {
  barFor,
  isLinkSource,
  jobStage,
  sourceTitle,
  stepsFor,
  wantsFor,
  wordCount,
} from './video-job-model';
import type { VideoJobSnapshot } from './useVideoJob';

/**
 * The full progress view for the clips panel while a job runs: source, stages, percent,
 * elapsed time, clips as they land, the leave message and the failure state.
 * Same data as the classic EchoClipProgress, from GET /clips/:id.
 */
export function VideoJobPanelView({
  job,
  outputs = [],
  startedAt,
  onRetry,
  onRestarted,
}: {
  job: VideoJobSnapshot;
  outputs?: RequestedOutput[];
  startedAt?: string;
  onRetry: () => void | Promise<void>;
  onRestarted: () => void;
}) {
  const { upload, clips, stalled } = job;
  const status = upload?.status ?? 'pending';
  const failed = status === 'failed';
  const start = Date.parse(startedAt ?? upload?.createdAt ?? '');
  const [mountedAt] = useState(() => Date.now());
  const elapsed = useElapsedSeconds(Number.isFinite(start) ? start : mountedAt, !failed && !stalled);

  if (failed) return <VideoJobFailure message={upload?.statusMessage} onRetry={onRetry} onRestarted={onRestarted} />;

  const want = wantsFor(outputs, job.writesContent);
  const stage = jobStage(job.job, upload?.status);
  const steps = stepsFor(status, want.clips, want.written, isLinkSource(upload), stage);
  const headline = upload?.statusMessage || 'Echo is making your clips.';
  const bar = barFor(status, upload?.progressPercent, job.percent, job.job?.progressPercent, stage);
  const title = sourceTitle(upload);
  const cutting = status === 'extracting' || status === 'captioning';

  return (
    <div className="flex flex-col gap-4" aria-busy={stalled ? undefined : true} data-testid="video-job-panel">
      <div className="flex items-center gap-3">
        <div className="w-[96px] shrink-0">
          <Thumb src={upload?.thumbnailUrl} alt={title ?? 'Your video'} aspect="wide" duration={upload?.durationSeconds} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          {title && <span className="truncate text-[14px] font-bold">{title}</span>}
          <span className="text-[13px] text-je-muted">{headline}</span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <JobBar percent={bar.percent} indeterminate={bar.indeterminate} stalled={stalled} label="Clipping progress" />
        {!bar.indeterminate && <span className="je-mono text-[12px] text-je-muted">{bar.percent}%</span>}
      </div>

      <JobSteps steps={steps} stalled={stalled} />
      <JobMeta
        elapsed={elapsed}
        duration={upload?.durationSeconds}
        words={wordCount(upload?.transcriptText)}
        clipCount={clips.length}
      />
      <LeaveLine phase="accepted" stalled={stalled} />
      {stalled && (
        <Link href="/app/library" className="w-fit text-[13px] font-bold text-je-accent">
          Open library
        </Link>
      )}

      {want.clips && clips.length > 0 ? (
        <ClipList clips={clips} uploadId={upload?.id} readOnly />
      ) : (
        <ClipThumbs clips={[]} cutting={cutting} cols={3} />
      )}
    </div>
  );
}
