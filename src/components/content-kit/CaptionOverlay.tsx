'use client';

/**
 * CaptionOverlay — Renders styled captions synced to video playback.
 *
 * Supports all 8 caption presets:
 * - Line-level: modern, classic, bold, minimal (show full segment text)
 * - Word-level: highlight, karaoke, underline, word_by_word (animate per word)
 *
 * Positioning: free-form via positionXY, falling back to position enum or
 * viewMode default. When `draggable` + `onPositionChange` are provided,
 * the caption block is drag-to-reposition (used by ClipEditorModal). The
 * burned-in export path uses ASS \an5\pos(x,y) — same anchor convention.
 */

import { useCallback, useRef, useState, useEffect } from 'react';
import {
  CaptionSegment,
  CaptionStylePreset,
  getActiveSegment,
  getActiveWordIndex,
  getKaraokeFill,
  isWordLevelStyle,
} from '@/lib/caption-parser';
import {
  CAPTION_CLASSIC_BOX,
  CAPTION_DEFAULT_FRAME_HEIGHT,
  CAPTION_SIDE_MARGIN,
  CAPTION_ACTIVE_WORD_SCALE,
  CAPTION_WORD_SPACING,
  captionEmPx,
  captionFontPx,
  captionOrientation,
  captionOutlinePx,
  captionPlacement,
  captionPx,
  getActivePage,
  getActivePageWordIndex,
  type CaptionPage,
} from '@/lib/caption-geometry';

export type CaptionPosition = 'bottom' | 'center' | 'top';

interface CaptionOverlayProps {
  segments: CaptionSegment[];
  currentTime: number;
  isVisible: boolean;
  style: CaptionStylePreset;
  viewMode: 'single' | 'split';
  position?: CaptionPosition;
  /**
   * Free-form drag-to-position. 0-1 normalized; references caption block CENTER.
   * When set, takes precedence over `position` (the 3-position enum) and
   * viewMode-default placement. Matches the FFmpeg ASS \pos(x,y) override
   * applied at burn time, so the preview matches the exported file.
   */
  positionXY?: { x: number; y: number };
  /**
   * Caption box size multiplier. 1.0 = preset default. Applied as a font-size
   * + padding multiplier in preview, and as ASS \fscx/\fscy in the burn path.
   * Drag and resize are independent gestures: dragging the body moves x/y;
   * dragging the bottom-right handle adjusts sizeScale and never mutates x/y.
   */
  sizeScale?: number;
  /**
   * Enable drag-to-reposition mode. When true + onPositionChange supplied,
   * the caption block accepts pointer drags and emits new positionXY values.
   * The container element used for coordinate normalization is `containerRef`
   * (typically the VideoPlayer's outer wrapper). When false, captions remain
   * pointer-events-none for normal playback views.
   */
  draggable?: boolean;
  onPositionChange?: (pos: { x: number; y: number }) => void;
  /**
   * Called when the user resizes the caption block via the corner handle.
   * Emits a size multiplier clamped to [0.4, 2.0]. Only wired when draggable
   * is true; resize without drag-mode would be confusing.
   */
  onSizeChange?: (scale: number) => void;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  /**
   * The screens the export burns, for the current style (GET captions
   * `pages`). When given they replace the segment-based text so the
   * preview shows what the export shows. Absent: the old segment path.
   */
  pages?: CaptionPage[];
  /** Rendered height of the video frame in px. Measured from the frame box when omitted. */
  frameHeight?: number;
  /** Rendered width of the video frame in px. Measured from the frame box when omitted. */
  frameWidth?: number;
  /**
   * Where the video content sits inside the parent (object-fit contain), in px.
   * Captions are placed against this rectangle, not the whole parent.
   * Omitted: the whole parent is the frame.
   */
  frameRect?: { left: number; top: number; width: number; height: number };
}

// CSS styles for each preset, matching backend CAPTION_PRESETS from captioning.ts.
// Sizes, outline and shadow live in caption-geometry.ts (per 1920 px of frame
// height) and are scaled to the rendered frame like the font size.

/**
 * Outline and drop shadow as the burn draws them: a stroke of `outline` px
 * outside the glyph and a shadow offset by `shadow` px (down and right).
 * Word-level styles burn a half-clear shadow, line-level styles a solid one.
 */
function outlineStyle(style: CaptionStylePreset, frameH: number, scale: number): React.CSSProperties {
  const { outline, shadow } = captionOutlinePx(style, frameH, scale);
  const out: React.CSSProperties = {};
  if (outline > 0) {
    // A centred CSS stroke is half outside, so use twice the burn outline.
    out.WebkitTextStroke = `${outline * 2}px #000`;
    out.paintOrder = 'stroke fill';
  }
  if (shadow > 0) {
    out.textShadow = `${shadow}px ${shadow}px 0 ${isWordLevelStyle(style) ? 'rgba(0,0,0,0.5)' : '#000'}`;
  }
  return out;
}

const STYLE_CONFIG: Record<
  CaptionStylePreset,
  {
    fontFamily: string;
    fontWeight: string;
    color: string;
    backgroundColor?: string;
  }
> = {
  modern: {
    fontFamily: "var(--font-montserrat), 'Montserrat', sans-serif",
    fontWeight: '700',
    color: '#FFFFFF',
  },
  classic: {
    fontFamily: "var(--font-inter), 'Inter', sans-serif",
    fontWeight: '400',
    color: '#FFFFFF',
    backgroundColor: `rgba(0,0,0,${CAPTION_CLASSIC_BOX.opacity})`,
  },
  bold: {
    fontFamily: "var(--font-bebas-neue), 'Bebas Neue', sans-serif",
    fontWeight: '400',
    color: '#FFFF00',
  },
  minimal: {
    fontFamily: "var(--font-inter), 'Inter', sans-serif",
    fontWeight: '400',
    color: '#FFFFFF',
  },
  highlight: {
    fontFamily: "var(--font-montserrat), 'Montserrat', sans-serif",
    fontWeight: '800',
    color: '#FFFFFF',
  },
  karaoke: {
    fontFamily: "var(--font-montserrat), 'Montserrat', sans-serif",
    fontWeight: '700',
    color: '#FFFFFF',
  },
  underline: {
    fontFamily: "var(--font-montserrat), 'Montserrat', sans-serif",
    fontWeight: '700',
    color: '#FFFFFF',
  },
  word_by_word: {
    fontFamily: "var(--font-montserrat), 'Montserrat', sans-serif",
    fontWeight: '800',
    color: '#FFFFFF',
  },
};

export function CaptionOverlay({
  segments,
  currentTime,
  isVisible,
  style,
  viewMode,
  position,
  positionXY,
  sizeScale,
  draggable,
  onPositionChange,
  onSizeChange,
  containerRef,
  pages,
  frameHeight,
  frameWidth,
  frameRect,
}: CaptionOverlayProps) {
  const activeSegment = getActiveSegment(segments, currentTime, 0);
  const activePage = pages ? getActivePage(pages, currentTime) : null;

  // Measure the frame the captions sit in (the video content rectangle), so
  // sizes and margins follow the video, not the box around it.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const read = () => setMeasured({ w: el.clientWidth, h: el.clientHeight });
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frameH = frameHeight ?? (measured.h > 0 ? measured.h : CAPTION_DEFAULT_FRAME_HEIGHT);
  // Without a measured width assume the 9:16 frame the preview used to be.
  const frameW = frameWidth ?? (measured.w > 0 ? measured.w : (frameH * 9) / 16);
  const orientation = captionOrientation(frameW, frameH);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startPos: { x: number; y: number };
  } | null>(null);
  const resizeStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startScale: number;
    /** Captured pixel size of the box at gesture start — used so a 1px drag
     *  delta corresponds to ~1px size change at any starting scale. */
    startBoxDim: number;
  } | null>(null);

  // Pixel-locked width during interaction. While dragging or resizing, we
  // pin the inner block to its measured width so the box doesn't visually
  // reflow as the active segment text changes (the bug user flagged from
  // the carousel implementation: "moving also resizes it"). Released on
  // gesture end so subsequent segments size to fit naturally.
  const innerBlockRef = useRef<HTMLDivElement | null>(null);
  const [lockedWidthPx, setLockedWidthPx] = useState<number | null>(null);

  // Drag handlers — only wired when draggable mode is on. Mirrors the
  // pattern from DraggableTextOverlay (carousel work) so coordinate math
  // and clamp behavior are identical across both editors.
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggable || !onPositionChange) return;
      // Resize handle has its own pointerdown that stops propagation; if we
      // reach this handler, the user is dragging the body (move-only).
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      // Capture current rendered width so the box doesn't reflow mid-drag.
      if (innerBlockRef.current) {
        setLockedWidthPx(innerBlockRef.current.offsetWidth);
      }
      setIsDragging(true);
      // Undragged: start from where the caption is drawn now (the measured
      // centre of the block), so it does not jump when the drag begins.
      const startXY = positionXY ?? measuredCentre(innerBlockRef.current, frameRef.current) ?? { x: 0.5, y: 0.85 };
      dragStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        startPos: { x: startXY.x, y: startXY.y },
      };
    },
    [draggable, onPositionChange, positionXY],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const box = frameRef.current ?? containerRef?.current;
      if (!dragStartRef.current || !box || !onPositionChange) return;
      // positionXY is a share of the video frame, the same as the burn uses.
      const rect = box.getBoundingClientRect();
      const deltaX = e.clientX - dragStartRef.current.pointerX;
      const deltaY = e.clientY - dragStartRef.current.pointerY;
      // Clamp at 0.15/0.85 (not 0.05/0.95). The burn-time auto-margin
      // logic guarantees text wraps inside the available space, but
      // positions in the outer 5-15% strip force wrap windows < ~250px
      // wide where text degenerates into 1-2 word lines. The tighter
      // range keeps rendered output legible at any user-chosen position.
      // The range always includes where the drag started: a caption drawn
      // outside it (top or split-bottom presets) must not jump on the first move.
      const { startPos } = dragStartRef.current;
      const newX = Math.min(Math.max(0.85, startPos.x), Math.max(Math.min(0.15, startPos.x), startPos.x + deltaX / rect.width));
      const newY = Math.min(Math.max(0.85, startPos.y), Math.max(Math.min(0.15, startPos.y), startPos.y + deltaY / rect.height));
      onPositionChange({ x: newX, y: newY });
    },
    [containerRef, onPositionChange],
  );

  const handlePointerUp = useCallback(() => {
    setIsDragging(false);
    dragStartRef.current = null;
    setLockedWidthPx(null);
  }, []);

  // Resize handlers — pointer-down on the corner handle. Independent from
  // drag: this never reads or writes positionXY. Movement is interpreted as
  // a size delta relative to the box's diagonal, so the user gets a uniform
  // "pull to grow / push to shrink" feel regardless of starting size.
  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggable || !onSizeChange) return;
      e.preventDefault();
      // Critical: stop propagation so the body's pointerdown handler doesn't
      // also fire and start a drag. Without this, the user resizing would
      // also pan the box.
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      if (innerBlockRef.current) {
        setLockedWidthPx(innerBlockRef.current.offsetWidth);
      }
      setIsResizing(true);
      const box = innerBlockRef.current;
      const dim = box ? Math.max(box.offsetWidth, box.offsetHeight) : 200;
      resizeStartRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        startScale: sizeScale ?? 1,
        startBoxDim: dim,
      };
    },
    [draggable, onSizeChange, sizeScale],
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!resizeStartRef.current || !onSizeChange) return;
      const start = resizeStartRef.current;
      // Use diagonal pointer travel as scale delta. Bottom-right corner
      // grows as the user drags down-right (matches the visual cue).
      const deltaX = e.clientX - start.pointerX;
      const deltaY = e.clientY - start.pointerY;
      const diag = (deltaX + deltaY) / 2; // average so vertical-only also works
      const ratio = (start.startBoxDim + diag) / start.startBoxDim;
      const next = Math.max(0.4, Math.min(2.0, start.startScale * ratio));
      onSizeChange(next);
    },
    [onSizeChange],
  );

  const handleResizePointerUp = useCallback(() => {
    setIsResizing(false);
    resizeStartRef.current = null;
    setLockedWidthPx(null);
  }, []);

  // Fail-safe: if the component unmounts mid-gesture, clear lock state.
  useEffect(() => () => {
    setLockedWidthPx(null);
    setIsDragging(false);
    setIsResizing(false);
  }, []);

  const frameBoxStyle: React.CSSProperties = frameRect
    ? { left: frameRect.left, top: frameRect.top, width: frameRect.width, height: frameRect.height }
    : { left: 0, top: 0, right: 0, bottom: 0 };
  const frameBox = (children?: React.ReactNode) => (
    <div ref={frameRef} data-caption-frame className="pointer-events-none absolute" style={frameBoxStyle}>
      {children}
    </div>
  );
  if (!isVisible || (pages ? !activePage : !activeSegment)) return frameBox();

  const config = STYLE_CONFIG[style];
  const isWordLevel = isWordLevelStyle(style);

  // Effective scale: 1.0 default; user resize multiplies. The em follows the
  // burn's line height times the font family ratio (libass sizes by ascent +
  // descent, CSS by em); line pitch, padding, outline and margins stay in
  // frame pixels.
  const effectiveScale = sizeScale ?? 1;
  const linePx = captionFontPx(style, frameH, effectiveScale);
  const wordSpacingPx = captionPx(CAPTION_WORD_SPACING, frameH, effectiveScale);
  const scaledFontSize = `${captionEmPx(style, frameH, effectiveScale)}px`;
  // Only the classic style has a box; its padding follows the fixture ratios.
  const boxPadY = style === 'classic' ? captionPx(CAPTION_CLASSIC_BOX.padY, frameH, effectiveScale) : 0;
  const scaledPadding =
    style === 'classic'
      ? `${boxPadY}px ${captionPx(CAPTION_CLASSIC_BOX.padX, frameH, effectiveScale)}px`
      : '0';

  // Position priority: positionXY (drag-to-position) > position enum > viewMode default.
  // Undragged captions (also in the editor) are placed by captionPlacement, the
  // mirror of the burn's resolvePlacement, so the editor shows where the export
  // burns them. A drag starts from the measured centre and then sets positionXY.
  let positionStyle: React.CSSProperties;
  let wrapperClasses: string;
  const effectiveXY = positionXY;
  if (effectiveXY) {
    positionStyle = {
      left: `${effectiveXY.x * 100}%`,
      top: `${effectiveXY.y * 100}%`,
      transform: 'translate(-50%, -50%)',
    };
    wrapperClasses = `absolute flex justify-center z-20 ${draggable ? 'pointer-events-auto' : 'pointer-events-none'}`;
  } else {
    // The burn defaults to bottom for every view mode; split only changes the margins.
    const effectivePosition = position || 'bottom';
    const placement = captionPlacement(style, effectivePosition, orientation, viewMode === 'split');
    // The margin is to the text; the classic box pads outside it.
    const marginPx = Math.max(0, captionPx(placement.margin, frameH) - boxPadY);
    const sidePx = (CAPTION_SIDE_MARGIN * frameH) / (orientation === 'portrait' ? 1920 : 1080);
    positionStyle = {
      left: 0,
      right: 0,
      paddingLeft: `${sidePx}px`,
      paddingRight: `${sidePx}px`,
      ...(placement.anchor === 'bottom'
        ? { bottom: `${marginPx}px` }
        : placement.anchor === 'top'
          ? { top: `${marginPx}px` }
          : { top: '50%', transform: 'translateY(-50%)' }),
    };
    // The wrapper spans the frame width; only the block takes pointer events.
    wrapperClasses = 'absolute flex justify-center pointer-events-none z-20';
  }

  // For line-level styles, show only a short window of text (~12 words max)
  const displayText = !pages && !isWordLevel && activeSegment
    ? getVisibleText(activeSegment.text, currentTime, activeSegment)
    : '';

  const isInteracting = isDragging || isResizing;

  return frameBox(
    <div
      data-tour="clip-editor-caption"
      className={wrapperClasses}
      style={positionStyle}
      onPointerDown={draggable ? handlePointerDown : undefined}
      onPointerMove={draggable ? handlePointerMove : undefined}
      onPointerUp={draggable ? handlePointerUp : undefined}
    >
      <div
        ref={innerBlockRef}
        className="text-center relative"
        style={{
          fontFamily: config.fontFamily,
          fontSize: scaledFontSize,
          lineHeight: `${linePx}px`,
          letterSpacing: isWordLevel ? `${wordSpacingPx}px` : undefined,
          fontWeight: config.fontWeight,
          color: config.color,
          ...outlineStyle(style, frameH, effectiveScale),
          whiteSpace: pages ? 'pre' : undefined,
          backgroundColor: config.backgroundColor,
          padding: scaledPadding,
          // Width handling:
          //  - During drag/resize: pin to measured pixel width so the box
          //    can't visually reflow on segment changes (fixes "moving also
          //    resizes" carousel bug).
          //  - Otherwise: 85% max so long segments don't run off-screen.
          ...(lockedWidthPx
            ? { width: `${lockedWidthPx}px`, maxWidth: 'none' as const }
            : pages
              ? {}
              : { maxWidth: '85%' as const }),
          // Draggable affordance: dashed outline + grab cursor when edit mode
          ...(draggable ? {
            pointerEvents: 'auto' as const,
            cursor: isResizing ? 'nwse-resize' : isDragging ? 'grabbing' : 'grab',
            outline: isInteracting ? '2px dashed rgba(0,212,255,0.7)' : '1px dashed rgba(255,255,255,0.4)',
            outlineOffset: '4px',
            userSelect: 'none' as const,
            touchAction: 'none' as const,
          } : {}),
        }}
      >
        {pages && activePage ? (
          isWordLevel ? (
            <PageWords
              lines={activePage.lines}
              activeIdx={activePageWordIndex(activePage, style, currentTime)}
              time={currentTime}
              style={style}
              config={config}
              linePx={linePx}
              wordSpacingPx={wordSpacingPx}
            />
          ) : (
            <div>
              {activePage.lines.map((line, i) => (
                <div key={i}>{line.map((w) => w.text).join(' ')}</div>
              ))}
            </div>
          )
        ) : isWordLevel && activeSegment && activeSegment.words.length > 0 ? (
          <WordLevelCaption
            segment={activeSegment}
            currentTime={currentTime}
            style={style}
            config={config}
            linePx={linePx}
            wordSpacingPx={wordSpacingPx}
          />
        ) : (
          <span>{displayText}</span>
        )}
        {draggable && onSizeChange && (
          // Bottom-right resize handle. Stops pointerdown propagation so it
          // never triggers the body's drag handler. Visible only in editor
          // mode; pointer-events isolated from the rest of the block.
          <div
            data-tour="clip-editor-resize"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            title="Drag to resize captions"
            style={{
              position: 'absolute',
              bottom: '-6px',
              right: '-6px',
              width: '14px',
              height: '14px',
              borderRadius: '3px',
              background: isResizing ? 'rgba(0,212,255,0.9)' : 'rgba(255,255,255,0.85)',
              border: '1.5px solid rgba(0,0,0,0.6)',
              cursor: 'nwse-resize',
              touchAction: 'none',
              zIndex: 1,
              boxShadow: '0 1px 3px rgba(0,0,0,0.4)',
            }}
            aria-label="Resize captions"
            role="slider"
          />
        )}
      </div>
    </div>,
  );
}

/**
 * The active word of a page. word_by_word builds one page per word, so the
 * word whose times equal the page's is active; every other style follows the clock.
 */
function activePageWordIndex(page: CaptionPage, style: CaptionStylePreset, t: number): number {
  if (style === 'word_by_word') {
    const words = page.lines.flat();
    if (typeof page.activeIndex === 'number' && page.activeIndex >= 0 && page.activeIndex < words.length) {
      return page.activeIndex;
    }
    const i = page.lines.flat().findIndex((w) => w.start === page.start && w.end === page.end);
    if (i >= 0) return i;
  }
  // highlight and underline light a word only while it is spoken; the burn lights nothing in the gaps.
  if (style === 'highlight' || style === 'underline') return getActivePageWordIndex(page, t, 'none');
  return getActivePageWordIndex(page, t);
}

/** Centre of the caption block as a share of the frame, or null when either box has no size (not laid out). */
function measuredCentre(
  block: HTMLElement | null,
  frame: HTMLElement | null,
): { x: number; y: number } | null {
  if (!block || !frame) return null;
  const b = block.getBoundingClientRect();
  const f = frame.getBoundingClientRect();
  if (!(f.width > 0 && f.height > 0 && b.width > 0 && b.height > 0)) return null;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x: clamp((b.left + b.width / 2 - f.left) / f.width),
    y: clamp((b.top + b.height / 2 - f.top) / f.height),
  };
}

/**
 * For line-level styles, show words progressively in lines of ~6.
 * Only shows words up to the estimated current word position,
 * grouped into complete lines as the speaker progresses.
 */
function getVisibleText(
  fullText: string,
  currentTime: number,
  segment: CaptionSegment
): string {
  const words = fullText.split(/\s+/);
  if (words.length <= 6) return fullText;

  // Estimate which word we're at based on time position
  const progress = Math.max(0, Math.min(1,
    (currentTime - segment.start) / (segment.end - segment.start)
  ));
  const estimatedWordIdx = Math.floor(progress * words.length);

  // Show the current line of ~6 words, reveal progressively within it
  const lineSize = 6;
  const lineIndex = Math.floor(estimatedWordIdx / lineSize);
  const lineStart = lineIndex * lineSize;
  const revealEnd = Math.min(words.length, estimatedWordIdx + 1);
  const lineEnd = Math.min(words.length, lineStart + lineSize);

  // Show revealed words in the current line
  return words.slice(lineStart, Math.min(revealEnd, lineEnd)).join(' ');
}

/** Word-level captions built from the segment's words, for when no server pages are available.
 * Shows a window of ~5 words (3 for word_by_word) around the active word, all visible,
 * like the burn shows its pages.
 */
function WordLevelCaption({
  segment,
  currentTime,
  style,
  config,
  linePx,
  wordSpacingPx,
}: {
  linePx: number;
  wordSpacingPx: number;
  segment: CaptionSegment;
  currentTime: number;
  style: CaptionStylePreset;
  config: (typeof STYLE_CONFIG)[CaptionStylePreset];
}) {
  const activeIdx = getActiveWordIndex(segment, currentTime);
  const lineSize = style === 'word_by_word' ? 3 : 5;
  const lineIndex = activeIdx >= 0 ? Math.floor(activeIdx / lineSize) : 0;
  const lineStart = lineIndex * lineSize;
  const lineEnd = Math.min(segment.words.length, lineStart + lineSize);
  const visibleWords = segment.words
    .slice(lineStart, lineEnd)
    .map((w) => ({ text: w.word, start: w.start, end: w.end }));

  return (
    <PageWords
      lines={[visibleWords]}
      activeIdx={activeIdx >= 0 ? activeIdx - lineStart : -1}
      time={currentTime}
      style={style}
      config={config}
      linePx={linePx}
      wordSpacingPx={wordSpacingPx}
    />
  );
}

const YELLOW = '#FFFF00';
/** The burn dims inactive word_by_word words with ASS alpha 0x50. */
const DIM_OPACITY = (255 - 0x50) / 255;

/**
 * Draws word-level lines the way the burn does (renderPagesToASS): the whole
 * page is visible from its first instant and only the active word changes.
 * `activeIdx` counts across all lines.
 * - highlight: active word yellow, nothing else.
 * - underline: active word underlined in the text colour.
 * - karaoke: words fill white to yellow left to right over their own time.
 * - word_by_word: inactive words dim; the active word is yellow at 120%.
 */
function PageWords({
  lines,
  activeIdx,
  time,
  style,
  config,
  linePx,
  wordSpacingPx,
}: {
  wordSpacingPx: number;
  lines: Array<Array<{ text: string; start: number; end: number }>>;
  linePx: number;
  activeIdx: number;
  time: number;
  style: CaptionStylePreset;
  config: (typeof STYLE_CONFIG)[CaptionStylePreset];
}) {
  let offset = 0;
  return (
    <div>
      {lines.map((line, li) => {
        const base = offset;
        offset += line.length;
        return (
          <div key={li}>
            {line.map((word, i) => {
              const isActive = base + i === activeIdx;
              const wordStyle: React.CSSProperties = {};
              let fill = 0;

              if (style === 'highlight') {
                if (isActive) wordStyle.color = YELLOW;
              } else if (style === 'underline') {
                if (isActive) wordStyle.textDecoration = 'underline';
              } else if (style === 'karaoke') {
                fill = getKaraokeFill({ word: word.text, start: word.start, end: word.end }, time);
                wordStyle.position = 'relative';
                wordStyle.display = 'inline-block';
              } else if (style === 'word_by_word') {
                if (isActive) {
                  wordStyle.color = YELLOW;
                  wordStyle.fontSize = `${CAPTION_ACTIVE_WORD_SCALE * 100}%`;
                  // libass grows the whole line to the scaled word; keep the line box in step.
                  wordStyle.lineHeight = `${linePx * CAPTION_ACTIVE_WORD_SCALE}px`;
                  // libass scales Spacing by \fscx; CSS px letter-spacing does not follow the 120% font.
                  wordStyle.letterSpacing = `${wordSpacingPx * CAPTION_ACTIVE_WORD_SCALE}px`;
                } else {
                  // The burn fades the fill only (\1a); outline and shadow stay solid.
                  wordStyle.color = `rgba(255, 255, 255, ${DIM_OPACITY})`;
                }
              }

              return (
                <span key={`${word.start}-${i}`}>
                  {i > 0 ? ' ' : null}
                  <span data-word={word.text} style={wordStyle}>
                    {word.text}
                    {fill > 0 && (
                      <span
                        data-fill
                        aria-hidden
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: `${fill}%`,
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                          color: YELLOW,
                        }}
                      >
                        {word.text}
                      </span>
                    )}
                  </span>
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
