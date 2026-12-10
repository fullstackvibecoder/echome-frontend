'use client';

/**
 * useEchoVideoUpload
 *
 * Upload a video from the Echo screen: reuse the classic clip upload
 * (api.clips.upload does the R2 init, part PUTs and complete) and process
 * calls, then attach the upload to the conversation as a video job.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api-client';
import { getVideoDurationSeconds, MIN_VIDEO_SECONDS, tooShortMessage } from '@/lib/video-duration';
import { attachVideoJob, type RequestedOutput } from '@/lib/just-echo-client';
import { timeLeftLine } from '@/lib/upload-time-left';

const BEST_MIN_SECONDS = 5 * 60;
const BEST_MAX_SECONDS = 30 * 60;
export const STARTED_NOTICE = 'It started. We will email you when it is ready, and you can find it in your Library.';
export const DURATION_HINT = '5 to 30 minutes works best';

export type UploadStage = 'compressing' | 'uploading';

export type VideoUploadResult =
  | { uploadId: string; notice?: string }
  | { error: 'upgrade' | 'limit' | 'failed'; message: string; code?: string };

export type EchoVideoUploadOptions = {
  /** Resolves the conversation to attach to, creating one first when the Stage is in new mode. */
  getConversationId: () => Promise<string>;
  /** Fired once the file is accepted, before any network call, so the thread can show the user's row. */
  onAccepted?: (file: File, durationSeconds: number | null) => void;
};

export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function statusOf(err: unknown): number {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.response?.status ?? e?.status ?? 0;
}

function messageOf(err: unknown, fallback: string): string {
  const e = err as { message?: string; response?: { data?: { error?: { message?: string } } } } | null;
  return e?.response?.data?.error?.message ?? e?.message ?? fallback;
}

function codeOf(err: unknown): string | undefined {
  const e = err as { response?: { data?: { error?: { code?: string } } } } | null;
  return e?.response?.data?.error?.code;
}

function fail(err: unknown): VideoUploadResult {
  const status = statusOf(err);
  if (status === 402) return { error: 'upgrade', message: 'That needs a paid plan.' };
  // Out of free generations: the same upgrade card the thread shows.
  if (status === 403 && codeOf(err) === 'QUOTA_EXCEEDED') {
    return { error: 'upgrade', message: messageOf(err, 'You have used your free generations.'), code: 'QUOTA_EXCEEDED' };
  }
  if (status === 403) return { error: 'limit', message: messageOf(err, 'You have reached your limit.') };
  return { error: 'failed', message: messageOf(err, 'The upload did not go through. Try again.') };
}

export function useEchoVideoUpload(options: EchoVideoUploadOptions): {
  start: (file: File, outputs: RequestedOutput[]) => Promise<VideoUploadResult>;
  progress: number | null;
  stage: UploadStage;
  durationHint: string | null;
  /** "About 4 min left." for the current step, once it can be judged. */
  timeLeft: string | null;
} {
  const [progress, setProgress] = useState<number | null>(null);
  const [stage, setStage] = useState<UploadStage>('uploading');
  const [durationHint, setDurationHint] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<string | null>(null);
  const stepStartedRef = useRef(0);
  const optsRef = useRef(options);
  useEffect(() => {
    optsRef.current = options;
  });
  const busyRef = useRef(false);

  const start = useCallback(async (file: File, outputs: RequestedOutput[]): Promise<VideoUploadResult> => {
    if (!file.type.startsWith('video/')) {
      return { error: 'failed', message: 'Pick a video file.' };
    }
    if (busyRef.current) return { error: 'failed', message: 'An upload is already running.' };
    busyRef.current = true;
    try {
      const seconds = await getVideoDurationSeconds(file);
      setDurationHint(
        seconds !== null && (seconds < BEST_MIN_SECONDS || seconds > BEST_MAX_SECONDS) ? DURATION_HINT : null,
      );
      if (seconds !== null && seconds < MIN_VIDEO_SECONDS) {
        return { error: 'failed', message: tooShortMessage(seconds) };
      }
      optsRef.current.onAccepted?.(file, seconds);

      setStage('uploading');
      setProgress(0);
      setTimeLeft(null);
      stepStartedRef.current = Date.now();
      const conversationId = await optsRef.current.getConversationId();
      // Shrinking and uploading each run 0-100%, so each step has its own clock.
      const onStage = (next: UploadStage) => {
        stepStartedRef.current = Date.now();
        setTimeLeft(null);
        setStage(next);
      };
      const onProgress = (p: number) => {
        setProgress(p);
        setTimeLeft(timeLeftLine(p, Date.now() - stepStartedRef.current));
      };
      const uploaded = await api.clips.upload({ file, sourceType: 'upload' }, onProgress, onStage);
      const uploadId = uploaded.success ? uploaded.data?.upload?.id : undefined;
      if (!uploadId) throw new Error('Failed to upload video');

      // The backend plans the pipeline from the chosen outputs; none means its default.
      const processed = await api.clips.process(uploadId, outputs.length > 0 ? { outputs } : {});
      if (!processed.success) throw new Error('Failed to start processing');

      // Processing already started, so a failed attach must never look like a failed upload.
      // 409 means already attached, which is the state we wanted. Retry once, then say it started.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await attachVideoJob(conversationId, uploadId, outputs);
          return { uploadId };
        } catch (err) {
          if (statusOf(err) === 409) return { uploadId };
        }
      }
      return { uploadId, notice: STARTED_NOTICE };
    } catch (err) {
      return fail(err);
    } finally {
      busyRef.current = false;
      setProgress(null);
      setTimeLeft(null);
    }
  }, []);

  return { start, progress, stage, durationHint, timeLeft };
}
