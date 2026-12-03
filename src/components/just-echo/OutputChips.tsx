'use client';

import type { RequestedOutput } from '@/lib/just-echo-client';
import { OUTPUT_ORDER } from '@/lib/just-echo/infer-outputs';

const LABELS: Record<RequestedOutput, string> = {
  clips: 'Clips',
  posts: 'Posts',
  carousel: 'Carousel',
  blog: 'Blog',
  reel: 'Reel',
};

export type OutputChipsProps = {
  selected: RequestedOutput[];
  onToggle: (o: RequestedOutput) => void;
};

export function OutputChips({ selected, onToggle }: OutputChipsProps) {
  return (
    <div role="group" aria-label="Outputs" className="flex flex-wrap items-center gap-2 px-1">
      <span className="text-[13px] text-je-muted">Optional: pick what to make</span>
      {OUTPUT_ORDER.map((o) => {
        const on = selected.includes(o);
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(o)}
            className={`rounded-full border px-3 py-1 text-[13px] font-semibold transition-colors ${
              on
                ? 'border-je-accent bg-je-tint text-je-accent'
                : 'border-je-hair bg-je-item text-je-muted hover:text-je-ink'
            }`}
          >
            {LABELS[o]}
          </button>
        );
      })}
    </div>
  );
}
