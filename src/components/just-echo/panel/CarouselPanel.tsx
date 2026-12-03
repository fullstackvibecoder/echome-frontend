'use client';

import { useState } from 'react';
import { api } from '@/lib/api-client';
import { hidesInstagramPost } from '@/lib/just-echo/visible-outputs';
import { Button } from '@/components/ds/Button';
import { CarouselEditorHost } from './CarouselEditorHost';
import { PanelNote } from './PanelSection';
import { usePanelData } from './usePanelData';

type KitData = Awaited<ReturnType<typeof api.contentKits.get>>['data'];

export function CarouselPanel({ kitId, refreshKey }: { kitId: string; refreshKey: number }) {
  const { data, loading, error, reload } = usePanelData<KitData>(
    async () => {
      const r = await api.contentKits.get(kitId);
      if (!r.success) throw new Error('kit');
      return r.data;
    },
    kitId,
    refreshKey,
    (d) => {
      const s = d.kit.carouselStatus;
      return s === 'pending' || s === 'processing';
    },
  );
  const [editing, setEditing] = useState(false);

  if (loading && !data) return <PanelNote>Loading...</PanelNote>;
  if (error && !data) return <PanelNote>Could not load this carousel.</PanelNote>;
  if (!data) return null;

  const { kit, clips, carousel } = data;
  const slides = [...(carousel?.slides ?? [])].sort((a, b) => a.slideNumber - b.slideNumber);
  const status = kit.carouselStatus ?? 'none';
  const showCaption = !hidesInstagramPost(kit.requestedOutputs ?? null);
  const caption = carousel?.suggestedCaption || (showCaption ? kit.contentInstagram : null);

  if (slides.length === 0) {
    return (
      <PanelNote>
        {status === 'failed' ? 'The carousel did not finish. Ask Echo to try again.' : 'Rendering slides...'}
      </PanelNote>
    );
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <ol className="grid list-none grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        {slides.map((s) => (
          <li key={s.slideNumber}>
            {s.publicUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.publicUrl} alt={`Slide ${s.slideNumber}`} className="w-full rounded-[12px] border border-je-hair" />
            ) : (
              <div className="rounded-[12px] bg-je-item p-4 text-[14px]">{s.text || `Slide ${s.slideNumber}`}</div>
            )}
          </li>
        ))}
      </ol>
      {caption && <p className="whitespace-pre-wrap text-[14px]">{caption}</p>}
      <Button variant="secondary" onClick={() => setEditing(true)}>
        Edit slides
      </Button>
      <CarouselEditorHost
        open={editing}
        onClose={() => setEditing(false)}
        carousel={{ ...carousel, slides }}
        kitId={kit.id}
        uploadId={clips[0]?.videoUploadId}
        fallbackCaption={showCaption ? kit.contentInstagram : null}
        onUpdate={reload}
      />
    </div>
  );
}
