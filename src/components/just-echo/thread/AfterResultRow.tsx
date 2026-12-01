'use client';

import { Button } from '@/components/ds/Button';

/** Quiet row under a finished kit: start over somewhere new, or stay and steer this one. */
export function AfterResultRow({ onNew, onKeep }: { onNew: () => void; onKeep: () => void }) {
  return (
    <div data-testid="after-result" className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={onNew}>
        Make something else
      </Button>
      <Button size="sm" onClick={onKeep} className="border-transparent bg-transparent text-je-muted">
        Keep editing this one
      </Button>
    </div>
  );
}
