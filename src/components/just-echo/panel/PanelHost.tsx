import Link from 'next/link';
import { Panel } from '@/components/ds/Panel';
import type { PanelTarget } from '@/lib/just-echo-client';
import { CarouselPanel } from './CarouselPanel';
import { ClipsPanel } from './ClipsPanel';
import { KitPanel } from './KitPanel';
import { fullPageHref, panelTitle } from './panel-targets';

function PanelBody({ target, refreshKey }: { target: PanelTarget; refreshKey: number }) {
  if (target.id) {
    if (target.kind === 'kit') return <KitPanel key={target.id} kitId={target.id} refreshKey={refreshKey} />;
    if (target.kind === 'carousel') return <CarouselPanel key={target.id} kitId={target.id} refreshKey={refreshKey} />;
    if (target.kind === 'clips') return <ClipsPanel key={target.id} uploadId={target.id} refreshKey={refreshKey} />;
  }
  return <p className="text-[13px] text-je-muted">This view is moving into the panel. For now it opens as a full page.</p>;
}

export function PanelHost({
  target,
  onClose,
  refreshKey = 0,
}: {
  target: PanelTarget;
  onClose: () => void;
  /** Bumped when Echo finishes a tool, so open panels refetch. */
  refreshKey?: number;
}) {
  return (
    <Panel
      title={panelTitle(target)}
      onClose={onClose}
      actions={
        <Link href={fullPageHref(target)} className="text-[12px] font-bold text-je-accent">
          Open full page
        </Link>
      }
    >
      <PanelBody target={target} refreshKey={refreshKey} />
    </Panel>
  );
}
