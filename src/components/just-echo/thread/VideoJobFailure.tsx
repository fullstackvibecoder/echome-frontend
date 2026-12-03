'use client';

import { useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { FALLBACK_FAILURE } from '@/components/echo/clip-progress';

/** Failure copy and Retry, with the classic app's wording ("We could not clip this video"). */
export function VideoJobFailure({
  message,
  onRetry,
  onRestarted,
}: {
  /** The backend's plain-language statusMessage. The raw job error is never shown. */
  message?: string | null;
  onRetry: () => void | Promise<void>;
  onRestarted: () => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      await onRetry();
      onRestarted();
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'We could not restart this video. Please try again.');
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-je-hair bg-je-item p-3" data-testid="video-job-failed">
      <div className="flex items-start gap-2 text-[14px] text-je-ink-2">
        <CircleAlert size={16} strokeWidth={1.7} aria-hidden="true" className="mt-[2px] shrink-0" />
        <div className="flex flex-col gap-1">
          <span className="font-bold text-je-ink">We could not clip this video</span>
          <span>{retryError ?? (message || FALLBACK_FAILURE)}</span>
        </div>
      </div>
      <div>
        <Button size="sm" loading={retrying} onClick={retry}>
          Retry
        </Button>
      </div>
    </div>
  );
}
