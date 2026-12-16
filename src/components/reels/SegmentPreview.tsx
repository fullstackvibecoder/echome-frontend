'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  BROLL_FRAME_HEIGHT,
  brollBaselineOffset,
  brollLayout,
  brollLook,
  defaultBRollPosition,
  previewDurations,
  type BRollPosition,
} from './broll-style-table';

export type OverlayPosition = BRollPosition;

interface ReelSegment {
  text: string;
  duration: number;
}

interface SegmentPreviewProps {
  thumbnailUrl?: string;
  /** MP4 URL for live video preview — plays looped and muted */
  videoUrl?: string;
  segments: ReelSegment[];
  style: string;
  textScale?: number;
  position?: OverlayPosition;
  singleBlockText?: string;
}

/** 1920 px frame units to cqh (the preview frame is the size container). */
const cqh = (units: number) => `${units / (BROLL_FRAME_HEIGHT / 100)}cqh`;

/**
 * Draws one overlay the way the export does: one box behind the whole block
 * (except outlined and neon), explicit lines from the wrap function, and
 * every length scaled with the frame height. No CSS wrapping, no flex.
 */
function renderBlock(text: string, style: string, scale: number, position: OverlayPosition) {
  const look = brollLook(style);
  const layout = brollLayout(text, style, scale, position);
  const neon = style === 'neon_glow';

  const textStyle: React.CSSProperties = {
    fontFamily: look.fontFamily,
    fontWeight: look.fontWeight,
    fontSize: cqh(layout.fontSize),
    color: look.fontColor,
    lineHeight: cqh(layout.textHeight),
    textAlign: 'center',
    whiteSpace: 'pre',
    // Put the CSS baseline on the export baseline (one constant per block).
    transform: `translateY(${cqh(brollBaselineOffset(style, layout))})`,
  };
  if (look.borderW > 0) {
    // The export draws borderW outside the glyph; a centred stroke needs twice that.
    textStyle.WebkitTextStroke = `${cqh(look.borderW * 2)} ${neon ? 'rgba(167,139,250,0.7)' : '#000'}`;
    textStyle.paintOrder = 'stroke fill';
  }
  if (neon) textStyle.textShadow = `${cqh(2)} ${cqh(2)} 0 rgba(167,139,250,0.9)`;

  const blockStyle: React.CSSProperties = {
    position: 'absolute',
    left: '50%',
    top: `${(layout.boxTop / BROLL_FRAME_HEIGHT) * 100}%`,
    transform: 'translateX(-50%)',
    width: 'max-content',
    maxWidth: cqh(1080),
    boxSizing: 'border-box',
  };
  if (layout.hasBox) {
    blockStyle.padding = cqh(layout.pad);
    blockStyle.height = cqh(layout.boxHeight);
    blockStyle.backgroundColor = look.boxColor;
  }

  return (
    <div
      data-testid="broll-block"
      data-font-size={layout.fontSize}
      data-box-top={layout.boxTop}
      data-first-top={layout.firstTop}
      data-box={layout.hasBox ? 'true' : 'false'}
      style={blockStyle}
    >
      {layout.lines.map((line, i) => (
        <div
          key={i}
          data-line=""
          style={{ ...textStyle, height: cqh(i === layout.lines.length - 1 ? layout.textHeight : layout.lineHeight) }}
        >
          {line}
        </div>
      ))}
    </div>
  );
}

export default function SegmentPreview({
  thumbnailUrl,
  videoUrl,
  segments,
  style,
  textScale = 0.5,
  position: positionProp,
  singleBlockText,
}: SegmentPreviewProps) {
  const position = positionProp ?? defaultBRollPosition(style);
  const [activeIndex, setActiveIndex] = useState(0);

  const jumpToSegment = useCallback((index: number) => {
    setActiveIndex(index);
  }, []);

  // Auto-cycle through segments
  useEffect(() => {
    if (singleBlockText || segments.length === 0) return;

    const safeIdx = activeIndex < segments.length ? activeIndex : 0;
    const durationMs = (previewDurations(segments)[safeIdx] ?? 3) * 1000;

    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % segments.length);
    }, durationMs);

    return () => clearInterval(timer);
  }, [activeIndex, segments, singleBlockText]);

  const safeIndex = segments.length > 0 ? activeIndex % segments.length : 0;

  return (
    <div>
      <div
        className="aspect-[9/16] bg-black rounded-2xl overflow-hidden relative border-2 border-border"
        style={{ containerType: 'size' }}
      >
        {/* Background — video if available, otherwise thumbnail, otherwise gradient */}
        {videoUrl ? (
          <video
            src={videoUrl}
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : thumbnailUrl ? (
          <img src={thumbnailUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-b from-gray-800 to-gray-950" />
        )}

        {/* Text overlay: absolutely placed in frame units, like the export */}
        <div data-testid="overlay-area" className="absolute inset-0">
          {singleBlockText ? (
            renderBlock(singleBlockText, style, textScale, position)
          ) : segments.length > 0 ? (
            <div
              key={`${safeIndex}-${segments[safeIndex]?.text}`}
              className="absolute inset-0"
              style={{ animation: 'segFadeIn 300ms ease-in' }}
            >
              {renderBlock(segments[safeIndex].text, style, textScale, position)}
            </div>
          ) : null}
        </div>

        <style>{`
          @keyframes segFadeIn {
            from { opacity: 0; }
            to { opacity: 1; }
          }
        `}</style>
      </div>

      {/* Navigation dots */}
      {!singleBlockText && segments.length > 1 && (
        <div className="flex gap-1.5 justify-center mt-2">
          {segments.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Segment ${i + 1}`}
              onClick={() => jumpToSegment(i)}
              className={`w-2 h-2 rounded-full cursor-pointer transition-colors ${
                i === safeIndex ? 'bg-primary-interactive' : 'bg-border'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
