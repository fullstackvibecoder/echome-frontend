// Shared by the cut panel's tests (ClipCutTrimControls*.test.tsx): a three-cut clip as GET .../trim reads
// it, and the panel's props. The api and toast mocks stay in each file, since vi.mock is per file.
import type { RefObject } from 'react';
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { cutsSession } from '../cutsSession';

/** Cut n of the untrimmed clip spans 10 + (n - 1) * 20 to 20 + (n - 1) * 20. */
export const cut = (n: number, start: number, end: number, removed = false) => ({
  n, start, end, removed, originalStart: 10 + (n - 1) * 20, originalEnd: 20 + (n - 1) * 20,
});

/** The clip's trim status: idle, untrimmed, all three cuts kept. `extra` goes over the top (`cuts` too). */
export const status = (extra: Record<string, unknown> = {}) => ({
  data: {
    trimStatus: 'idle', trimError: null, trimNotes: null, isTrimmed: false,
    startTime: 10, endTime: 60, originalStartTime: 10, originalEndTime: 60, duration: 30,
    media: { url: 'u', thumbnailUrl: null }, rangeTrim: true, captionRev: 1,
    cuts: [cut(1, 10, 20), cut(2, 30, 40), cut(3, 50, 60)], ...extra,
  },
});

/** The clip after a trim that removed cut 2. */
export const trimmed = (extra: Record<string, unknown> = {}) =>
  status({ isTrimmed: true, media: { url: 'trim', thumbnailUrl: null }, cuts: [cut(1, 10, 20), cut(2, 30, 40, true), cut(3, 50, 60)], ...extra });

export const baseProps = () => ({
  uploadId: 'upload-1', clipId: 'clip-1', refreshKey: 0, isTrimmed: false,
  trimStatus: 'idle' as 'idle' | 'processing' | 'failed',
  videoRef: { current: null } as RefObject<HTMLVideoElement | null>,
  onTrimApplied: vi.fn(), onOpenChange: vi.fn(), onTrimStart: vi.fn(), onTrimFailed: vi.fn(),
});

/** Forgets what earlier reads said about the per-cut editor (module state shared across a file's tests). */
export const resetCutsSession = () => {
  cutsSession.sawRangeTrim = false;
};

/** Moves fake time on by `ms` in one step. */
export const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
