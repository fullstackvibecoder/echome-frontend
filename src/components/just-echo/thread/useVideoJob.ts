'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type ClipJob, type VideoClip, type VideoUpload } from '@/lib/api-client';
import { CLIP_POLL_GIVE_UP_MS, CLIP_POLL_HIDDEN_MS, CLIP_POLL_MS } from '@/components/echo/EchoClipProgress';

/** Consecutive failed status fetches before polling stops and the UI points to the Library. */
export const MAX_POLL_FAILURES = 5;

export type VideoJobSnapshot = {
  upload: VideoUpload | null;
  clips: VideoClip[];
  kitId: string | null;
  /** Highest progress seen, so a lagging read never moves the bar back. */
  percent: number;
  stalled: boolean;
  /** Classic job row (real stage and percent). Null until the backend sends a jobId. */
  job: Pick<ClipJob, 'status' | 'currentStep' | 'progressPercent'> | null;
  /** Whether this run writes posts, carousel or blog. Null when the backend does not say. */
  writesContent: boolean | null;
};

const EMPTY: VideoJobSnapshot = { upload: null, clips: [], kitId: null, percent: 0, stalled: false, job: null, writesContent: null };

type Entry = {
  snap: VideoJobSnapshot;
  listeners: Set<() => void>;
  stop: () => void;
};

/** One poll loop per upload, shared by the thread card and the panel. Stops when nobody is listening. */
const entries = new Map<string, Entry>();

function startLoop(uploadId: string, entry: Entry) {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const begun = Date.now();
  let failures = 0;

  const publish = (next: VideoJobSnapshot) => {
    entry.snap = next;
    entry.listeners.forEach((l) => l());
  };

  const tick = async () => {
    let done = false;
    try {
      const r = await api.clips.get(uploadId);
      if (cancelled) return;
      failures = 0;
      if (r.success) {
        const { upload, clips, contentKit, jobId, writesContent } = r.data;
        // The classic job row gives the real stage and percent. Without a jobId, or if this
        // read fails, the upload row alone still drives the view.
        let job = entry.snap.job;
        if (jobId) {
          try {
            const jr = await api.clips.getJob(uploadId, jobId);
            if (cancelled) return;
            job = jr?.data?.job ?? job;
          } catch {
            // keep the last job state
          }
        } else {
          job = null;
        }
        publish({
          upload,
          clips: clips ?? [],
          kitId: contentKit?.id ?? null,
          percent: Math.max(
            entry.snap.percent,
            Math.round(upload.progressPercent ?? 0),
            Math.round(job?.progressPercent ?? 0),
          ),
          stalled: false,
          job,
          writesContent: writesContent ?? null,
        });
        done = upload.status === 'completed' || upload.status === 'failed';
      }
    } catch {
      // Keep the last state and try again on the next tick, until it keeps failing.
      failures += 1;
    }
    if (cancelled || done) return;
    if (failures >= MAX_POLL_FAILURES || Date.now() - begun > CLIP_POLL_GIVE_UP_MS) {
      publish({ ...entry.snap, stalled: true });
      return;
    }
    const hidden = typeof document !== 'undefined' && document.hidden;
    timer = setTimeout(tick, hidden ? CLIP_POLL_HIDDEN_MS : CLIP_POLL_MS);
  };

  publish({ ...entry.snap, stalled: false });
  void tick();
  entry.stop = () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}

function subscribe(uploadId: string, listener: () => void): () => void {
  let entry = entries.get(uploadId);
  if (!entry) {
    entry = { snap: EMPTY, listeners: new Set(), stop: () => {} };
    entries.set(uploadId, entry);
    entry.listeners.add(listener);
    startLoop(uploadId, entry);
  } else {
    entry.listeners.add(listener);
  }
  return () => {
    const e = entries.get(uploadId);
    if (!e) return;
    e.listeners.delete(listener);
    if (e.listeners.size === 0) {
      e.stop();
      entries.delete(uploadId);
    }
  };
}

function restart(uploadId: string) {
  const entry = entries.get(uploadId);
  if (!entry) return;
  entry.stop();
  entry.snap = { ...entry.snap, stalled: false };
  startLoop(uploadId, entry);
}

/** Live status of one video upload: the classic clip progress data, polled every ~3s until it ends. */
export function useVideoJob(uploadId: string): VideoJobSnapshot & { restart: () => void } {
  const [snap, setSnap] = useState<VideoJobSnapshot>(() => entries.get(uploadId)?.snap ?? EMPTY);
  useEffect(() => {
    const off = subscribe(uploadId, () => {
      const e = entries.get(uploadId);
      if (e) setSnap(e.snap);
    });
    return off;
  }, [uploadId]);
  const again = useCallback(() => restart(uploadId), [uploadId]);
  return { ...snap, restart: again };
}
