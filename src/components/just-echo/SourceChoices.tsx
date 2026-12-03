'use client';

/**
 * Small choices that sit around the Echo box: what to do with an attached file,
 * whose video a pasted link is, make content or add to Voice, and the recording bars.
 * Plain buttons in the OutputChips style; nothing here restyles a ds component.
 */
import { X } from 'lucide-react';
import { canMakeContent, type EchoFileKind, type FileChoice } from '@/lib/just-echo/echo-files';

const CHIP = 'rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors disabled:opacity-50';
const OFF = 'border-je-hair bg-je-item text-je-muted hover:text-je-ink';
const ON = 'border-je-accent bg-je-tint text-je-accent';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-[var(--je-accent)]';

export function FileChoiceRow({
  file,
  kind,
  disabled,
  onChoose,
  onRemove,
}: {
  file: File;
  kind: EchoFileKind;
  disabled?: boolean;
  onChoose: (c: FileChoice) => void;
  onRemove: () => void;
}) {
  return (
    <div role="group" aria-label={`What to do with ${file.name}`} className="flex flex-wrap items-center gap-2 px-1">
      <span className="max-w-[200px] truncate text-[12px] text-je-muted">{file.name}</span>
      <button type="button" disabled={disabled} onClick={() => onChoose('voice')} className={`${CHIP} ${OFF} ${FOCUS}`}>
        Add to my Voice
      </button>
      {canMakeContent(kind) && (
        <button type="button" disabled={disabled} onClick={() => onChoose('content')} className={`${CHIP} ${OFF} ${FOCUS}`}>
          Make content from it
        </button>
      )}
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        disabled={disabled}
        onClick={onRemove}
        className={`flex h-[22px] w-[22px] items-center justify-center rounded-full text-je-muted ${FOCUS}`}
      >
        <X size={12} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

export type Owner = 'own' | 'other';

export function OwnerChips({
  owner,
  take,
  onOwner,
  onTake,
}: {
  owner: Owner | null;
  take: string;
  onOwner: (o: Owner) => void;
  onTake: (t: string) => void;
}) {
  return (
    <div role="group" aria-label="Whose video is this?" className="flex flex-wrap items-center gap-2 px-1">
      <span className="text-[12px] text-je-muted">Whose video is this link?</span>
      <button type="button" aria-pressed={owner === 'own'} onClick={() => onOwner('own')} className={`${CHIP} ${owner === 'own' ? ON : OFF} ${FOCUS}`}>
        This is me
      </button>
      <button type="button" aria-pressed={owner === 'other'} onClick={() => onOwner('other')} className={`${CHIP} ${owner === 'other' ? ON : OFF} ${FOCUS}`}>
        Someone else&apos;s
      </button>
      {owner === 'other' && (
        <input
          type="text"
          value={take}
          maxLength={500}
          aria-label="Your take (optional)"
          placeholder="Your take in one line (optional)"
          onChange={(e) => onTake(e.target.value)}
          className="min-w-[200px] flex-1 rounded-full border border-je-hair bg-je-item px-3 py-1 text-[12px] text-je-ink placeholder:text-je-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--je-accent)]"
        />
      )}
    </div>
  );
}

export type SourceMode = 'content' | 'voice';

export function ModeToggle({ mode, onMode }: { mode: SourceMode; onMode: (m: SourceMode) => void }) {
  return (
    <div role="group" aria-label="What to do with this" className="flex flex-wrap items-center gap-2 px-1">
      <span className="text-[12px] text-je-muted">Then</span>
      <button type="button" aria-pressed={mode === 'content'} onClick={() => onMode('content')} className={`${CHIP} ${mode === 'content' ? ON : OFF} ${FOCUS}`}>
        Make content
      </button>
      <button type="button" aria-pressed={mode === 'voice'} onClick={() => onMode('voice')} className={`${CHIP} ${mode === 'voice' ? ON : OFF} ${FOCUS}`}>
        Add to my Voice
      </button>
    </div>
  );
}

const BAR_DELAYS = [0, 120, 240, 120, 0];

/** Five bars that pulse while the mic is recording. Still under reduced motion. */
export function RecordingBars() {
  return (
    <span aria-hidden="true" className="flex h-[16px] items-center gap-[3px]">
      {BAR_DELAYS.map((d, i) => (
        <i
          key={i}
          className="block h-full w-[3px] rounded-[2px] bg-je-accent motion-safe:animate-pulse"
          style={{ animationDelay: `${d}ms` }}
        />
      ))}
    </span>
  );
}

export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return `${m}:${String(seconds % 60).padStart(2, '0')}`;
}
