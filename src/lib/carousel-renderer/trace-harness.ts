/**
 * Test helper: replays carousel slides against a fake 2D context that records
 * every fillText as [text, font, x, y] and measures text deterministically
 * (length * px * widthPerCharPx), so traces do not depend on installed fonts.
 * The backend replays the same fixture with the same rules.
 */
import { renderBrandedOverlayCover, renderBrandedOverlayBody, renderBrandedOverlayLast } from './branded-overlay';
import { renderQuoteCardCover, renderQuoteCardBody, renderQuoteCardLast } from './quote-card';
import { renderStatsCardCover, renderStatsCardBody, renderStatsCardLast } from './stats-card';
import { getDimensions } from './types';
import type { SlideConfig } from './types';

export type TraceCall = [text: string, font: string, x: number, y: number];

export interface TraceFixture {
  inputs: {
    measureText: { widthPerCharPx: number };
    round: number;
    sizes: string[];
    aspects: Array<'4:5' | '1:1'>;
    designSystem: SlideConfig['designSystem'];
    slide: { slideNumber: number; totalSlides: number; slideType: string; text: string };
    structured: Record<string, unknown>;
    templates: string[];
    extraCases: Array<{ id: string; template: string; structured: Record<string, unknown> }>;
  };
  trace: Record<string, TraceCall[]>;
}

type Renderer = (ctx: CanvasRenderingContext2D, config: SlideConfig, image: HTMLImageElement | null) => void;

const RENDERERS: Record<string, Renderer> = {
  'branded-overlay-cover': renderBrandedOverlayCover,
  'branded-overlay-body': renderBrandedOverlayBody,
  'branded-overlay-last': renderBrandedOverlayLast,
  'quote-card-cover': renderQuoteCardCover,
  'quote-card-body': renderQuoteCardBody,
  'quote-card-last': renderQuoteCardLast,
  'stats-card-cover': renderStatsCardCover,
  'stats-card-body': renderStatsCardBody,
  'stats-card-last': renderStatsCardLast,
};

export function recordTrace(
  fixture: TraceFixture,
  template: string,
  aspect: '4:5' | '1:1',
  secondLineSize: string | undefined,
  structuredOverride: Record<string, unknown> = {},
): TraceCall[] {
  const { inputs } = fixture;
  const { width, height } = getDimensions(aspect);
  const calls: TraceCall[] = [];
  const round = (n: number) => Math.round(n * 10 ** inputs.round) / 10 ** inputs.round;
  const state: Record<string, unknown> = { font: '10px sans-serif', canvas: { width, height } };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'fillText') {
        return (text: string, x: number, y: number) => {
          calls.push([String(text), String(target.font), round(x), round(y)]);
        };
      }
      if (prop === 'measureText') {
        return (text: string) => {
          const m = /(\d+(?:\.\d+)?)px/.exec(String(target.font));
          const px = m ? parseFloat(m[1]) : 16;
          return { width: String(text).length * px * inputs.measureText.widthPerCharPx };
        };
      }
      if (prop in target) return target[prop];
      return () => undefined;
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  const config = {
    text: inputs.slide.text,
    slideNumber: inputs.slide.slideNumber,
    totalSlides: inputs.slide.totalSlides,
    templateType: template,
    designSystem: inputs.designSystem,
    aspectRatio: aspect,
    structured: { ...inputs.structured, ...structuredOverride },
    ...(secondLineSize === undefined ? {} : { secondLineSize }),
  } as unknown as SlideConfig;
  RENDERERS[template](ctx, config, null);
  return calls;
}

export function recordAll(fixture: TraceFixture, size: string | undefined): Record<string, TraceCall[]> {
  const out: Record<string, TraceCall[]> = {};
  for (const aspect of fixture.inputs.aspects) {
    for (const t of fixture.inputs.templates) out[`${t}|${aspect}`] = recordTrace(fixture, t, aspect, size);
    for (const c of fixture.inputs.extraCases) {
      out[`${c.template}#${c.id}|${aspect}`] = recordTrace(fixture, c.template, aspect, size, c.structured);
    }
  }
  return out;
}
