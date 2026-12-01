import Link from 'next/link';
import { Panel } from '@/components/ds/Panel';
import type { PanelTarget } from '@/lib/just-echo-client';
import { CarouselPanel } from './CarouselPanel';
import { ClipsPanel } from './ClipsPanel';
import { KitPanel } from './KitPanel';
import { ListingReelPanel } from './ListingReelPanel';
import { SamplePanel } from './SamplePanel';
import { fullPageHref, panelTitle } from './panel-targets';

function PanelBody({ target, refreshKey, onMakeYourOwn }: { target: PanelTarget; refreshKey: number; onMakeYourOwn?: () => void }) {
  if (target.kind === 'sample') return <SamplePanel onMakeYourOwn={onMakeYourOwn ?? (() => {})} />;
  if (target.id) {
    if (target.kind === 'kit') return <KitPanel key={target.id} kitId={target.id} refreshKey={refreshKey} />;
    if (target.kind === 'carousel') return <CarouselPanel key={target.id} kitId={target.id} refreshKey={refreshKey} />;
    if (target.kind === 'listing_reel') return <ListingReelPanel key={target.id} reelId={target.id} refreshKey={refreshKey} />;
    if (target.kind === 'clips') return <ClipsPanel key={target.id} uploadId={target.id} refreshKey={refreshKey} />;
  }
  return <p className="text-[13px] text-je-muted">This view is moving into the panel. For now it opens as a full page.</p>;
}

export function PanelHost({
  target,
  onClose,
  refreshKey = 0,
  onMakeYourOwn,
}: {
  target: PanelTarget;
  onClose: () => void;
  /** Bumped when Echo finishes a tool, so open panels refetch. */
  refreshKey?: number;
  /** Sample panel action: close the panel and focus the Echo box. */
  onMakeYourOwn?: () => void;
}) {
  return (
    <Panel
      title={panelTitle(target)}
      onClose={onClose}
      actions={
        target.kind === 'sample' ? undefined : (
          <Link href={fullPageHref(target)} className="text-[12px] font-bold text-je-accent">
            Open full page
          </Link>
        )
      }
    >
      <PanelBody target={target} refreshKey={refreshKey} onMakeYourOwn={onMakeYourOwn} />
    </Panel>
  );
}
