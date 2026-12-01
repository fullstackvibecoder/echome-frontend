/**
 * Pure model for a video job in Just Echo. Same data as the classic clip
 * progress (clip-progress.ts, EchoClipProgress.tsx): GET /clips/:id gives the
 * upload row (status, progressPercent, statusMessage, thumbnail) and the clips
 * made so far. No new backend fields are read.
 */
import type { VideoClip, VideoUpload } from '@/lib/api-client';
import type { RequestedOutput } from '@/lib/just-echo-client';
import { isIndeterminate, mergePercent, stageFromJob, type ClipStage } from '@/components/echo/clip-progress';

export type StepState = 'done' | 'active' | 'waiting';
export type JobStep = { label: string; state: StepState; stage: ClipStage };

type StepDef = { label: string; stage: ClipStage; kind: 'base' | 'clips' | 'written' };

function defs(isLink: boolean): StepDef[] {
  return [
    { label: isLink ? 'Downloading your video' : 'Getting your video ready', stage: 'download', kind: 'base' },
    { label: 'Transcribing', stage: 'transcribe', kind: 'base' },
    { label: 'Finding the best moments', stage: 'find', kind: 'base' },
    { label: 'Cutting clips with captions', stage: 'cut', kind: 'clips' },
    { label: 'Writing posts, the carousel and the blog', stage: 'write', kind: 'written' },
  ];
}

/**
 * How many of the five full steps are finished for an upload status.
 * The upload row is the reliable signal (clip-progress.ts stageFromJob): while it
 * is still pending or uploading, the video is still being fetched.
 */
export function stepRank(status: string): number {
  switch (status) {
    case 'transcribing':
      return 1;
    case 'analyzing':
      return 2;
    case 'extracting':
    case 'captioning':
      return 3;
    case 'generating':
      return 4;
    case 'completed':
      return 5;
    default:
      return 0; // pending, uploading
  }
}

const STAGE_RANK: Record<ClipStage, number> = { queued: 0, download: 0, transcribe: 1, find: 2, cut: 3, write: 4, done: 5, failed: 0 };

/** The classic stage when the job row is known (it separates download from transcribe); null otherwise. */
export function jobStage(job: JobRow | null | undefined, uploadStatus?: string | null): ClipStage | null {
  return job ? stageFromJob(job, uploadStatus) : null;
}

export type JobRow = { status?: string; currentStep?: string | null; progressPercent?: number | null };

/** Steps for the requested outputs. The first step not yet done is the active one. */
export function stepsFor(status: string, hasClips: boolean, wantsWritten: boolean, isLink = false, stage: ClipStage | null = null): JobStep[] {
  const rank = stage && stage !== 'failed' ? STAGE_RANK[stage] : stepRank(status);
  const kept = defs(isLink)
    .map((s, i) => ({ ...s, i }))
    .filter((s) => s.kind === 'base' || (s.kind === 'clips' ? hasClips : wantsWritten));
  let activeSet = false;
  return kept.map((s) => {
    if (s.i < rank) return { label: s.label, stage: s.stage, state: 'done' as const };
    if (!activeSet && status !== 'completed') {
      activeSet = true;
      return { label: s.label, stage: s.stage, state: 'active' as const };
    }
    return { label: s.label, stage: s.stage, state: 'waiting' as const };
  });
}

const WRITTEN: RequestedOutput[] = ['posts', 'carousel', 'blog'];

export function wantsFor(outputs: RequestedOutput[], writesContent: boolean | null = null): { clips: boolean; written: boolean } {
  // The backend's answer for this run wins when it sends one.
  const written = writesContent ?? (outputs.length === 0 || outputs.some((o) => WRITTEN.includes(o)));
  // No chosen outputs means the backend default, which makes everything.
  if (outputs.length === 0) return { clips: true, written };
  return { clips: outputs.includes('clips'), written };
}

export function isLinkSource(upload: Pick<VideoUpload, 'sourceType'> | null | undefined): boolean {
  return !!upload && upload.sourceType !== 'upload';
}

export function wordCount(text?: string): number | null {
  const t = text?.trim();
  return t ? t.split(/\s+/).length : null;
}

export function sourceTitle(upload: VideoUpload | null | undefined): string | null {
  if (!upload) return null;
  const named = upload.contentKitTitle || upload.originalFilename;
  if (named) return named;
  if (upload.sourceUrl) {
    try {
      return new URL(upload.sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return upload.sourceUrl;
    }
  }
  return null;
}

/** Bar state from the upload row: percent (never behind `floor`) and whether it is a sweep. */
export function barFor(
  status: string,
  uploadPercent: number | null | undefined,
  floor = 0,
  jobPercent?: number | null,
  stage: ClipStage | null = null,
) {
  const percent = Math.max(floor, mergePercent(jobPercent, uploadPercent));
  const shown: ClipStage = stage ?? (stepRank(status) === 0 ? 'download' : 'find');
  return { percent, indeterminate: isIndeterminate(shown, percent) };
}

export type LeavePhase = 'uploading' | 'accepted' | 'finished';

/**
 * When it is safe to close the tab.
 * - File: only once the upload to storage has finished (the job card only exists after that).
 * - Link: as soon as the job is accepted (the receipt/card exists).
 */
export function leavePhase(input: { uploadingFile: boolean; terminal: boolean }): LeavePhase {
  if (input.uploadingFile) return 'uploading';
  return input.terminal ? 'finished' : 'accepted';
}

export const KEEP_OPEN_COPY = 'Keep this tab open until the upload finishes.';
export const LEAVE_OK_COPY =
  'You can close this tab. Your clips will be here when you come back, and we will email you when they are ready.';
export const STALLED_COPY = 'Still working. Check your Library.';
export const FAILED_FALLBACK = 'This video did not finish.';

export function hasClipsSoFar(clips: VideoClip[]): boolean {
  return clips.length > 0;
}
