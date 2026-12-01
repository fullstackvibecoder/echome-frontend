'use client';

import CarouselEditorModal from '@/components/content-kit/CarouselEditorModal';

export interface PanelCarousel {
  designPreset?: string;
  suggestedCaption?: string | null;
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
      slides={carousel.slides.map((s) => ({
        slideNumber: s.slideNumber,
        publicUrl: s.publicUrl,
        backgroundUrl: s.backgroundUrl || s.background_url,
        backgroundImageUrl: s.backgroundImageUrl,
        text: s.text || '',
        template: s.template || s.slideType,
        structured: s.structured,
      }))}
      contentKitId={kitId}
      designPreset={carousel.designPreset}
      uploadId={uploadId}
      suggestedCaption={carousel.suggestedCaption}
      fallbackCaption={fallbackCaption ?? undefined}
      onCarouselUpdate={onUpdate}
    />
  );
}
