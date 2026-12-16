'use client';

import CarouselEditorModal, { type CarouselSlide } from '@/components/content-kit/CarouselEditorModal';
import { toEditorSlide } from '@/components/content-kit/carousel-editor-rules';

export interface PanelCarousel {
  designPreset?: string;
  suggestedCaption?: string | null;
  /** Absent while the server kill switch is on. */
  secondLineSize?: 'small' | 'medium' | 'large';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slides: Array<Record<string, any>>;
}

/** Thin adapter: maps the kit's carousel payload onto the classic editor modal. */
export function CarouselEditorHost({
  open,
  onClose,
  carousel,
  kitId,
  uploadId,
  fallbackCaption,
  onUpdate,
}: {
  open: boolean;
  onClose: () => void;
  carousel: PanelCarousel;
  kitId: string;
  uploadId?: string;
  fallbackCaption?: string | null;
  onUpdate: () => void;
}) {
  return (
    <CarouselEditorModal
      open={open}
      onClose={onClose}
      slides={carousel.slides.map((s) => toEditorSlide(s as Parameters<typeof toEditorSlide>[0]) as CarouselSlide)}
      contentKitId={kitId}
      designPreset={carousel.designPreset}
      uploadId={uploadId}
      suggestedCaption={carousel.suggestedCaption}
      secondLineSize={carousel.secondLineSize}
      fallbackCaption={fallbackCaption ?? undefined}
      onCarouselUpdate={onUpdate}
    />
  );
}
