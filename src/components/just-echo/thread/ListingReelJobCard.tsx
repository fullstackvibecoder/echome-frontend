'use client';

import { Check, CircleAlert } from 'lucide-react';
import type { PanelTarget } from '@/lib/just-echo-client';
import { activeStepIndex, REEL_STEPS } from './reel-stages';
import { useListingReel } from './useListingReel';

/** The live row for a listing reel in the thread. Clicking it opens the reel panel. */
export function ListingReelJobCard({ reelId, onOpenPanel }: { reelId: string; onOpenPanel: (t: PanelTarget) => void }) {
  const { view } = useListingReel(reelId);
  const stage = view?.stage ?? 'queued';
  const active = activeStepIndex(stage);

  let body: React.ReactNode;
  if (stage === 'failed') {
    body = (
      <span className="flex items-start gap-2 text-[14px] text-je-ink-2">
        <CircleAlert size={16} strokeWidth={1.7} aria-hidden="true" className="mt-[2px] shrink-0" />
        <span>{view?.progressLabel}</span>
      </span>
    );
  } else if (stage === 'draft') {
    body = (
      <span className="flex items-center gap-2 text-[14px] font-bold">
        <Check size={16} strokeWidth={1.7} aria-hidden="true" className="text-je-ok" />
        Your reel is ready to review
      </span>
    );
  } else if (stage === 'approved') {
    body = (
      <span className="flex items-center gap-2 text-[14px] font-bold">
        <Check size={16} strokeWidth={1.7} aria-hidden="true" className="text-je-ok" />
        Your reel is approved
      </span>
    );
  } else if (stage === 'queued' || !view) {
    body = <span className="text-[14px] font-bold">In line, starting soon</span>;
  } else {
    body = (
      <ol className="flex flex-col gap-1">
        {REEL_STEPS.map((s, i) => (
          <li
            key={s.label}
            aria-current={i === active ? 'step' : undefined}
            className={i === active ? 'text-[14px] font-bold text-je-ink' : i < active ? 'text-[14px] text-je-muted line-through' : 'text-[14px] text-je-muted'}
          >
            {s.label}
          </li>
        ))}
      </ol>
    );
  }

  const working = stage !== 'draft' && stage !== 'approved' && stage !== 'failed';
  return (
    <button
      type="button"
      onClick={() => onOpenPanel({ kind: 'listing_reel', id: reelId })}
      aria-busy={working ? true : undefined}
      data-testid="listing-reel-card"
      className="flex w-full flex-col items-start gap-2 rounded-[14px] border border-je-hair bg-je-item p-3 text-left text-je-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]"
    >
      <span className="text-[12px] font-bold uppercase tracking-wide text-je-muted">Listing reel</span>
      {body}
    </button>
  );
}
