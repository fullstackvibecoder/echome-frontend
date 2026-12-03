'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { CHAT_WIDTH_DEFAULT, CHAT_WIDTH_MAX, CHAT_WIDTH_MIN } from '@/hooks/just-echo/useChatWidth';

const STEP = 24;
const BIG_STEP = 96;

/**
 * Vertical drag handle between the chat and the panel. Sits on the left edge of the panel
 * column. `getLeft` returns the x where the chat column starts, so a drag maps the pointer
 * to a chat width. The parent clamps and persists in `onChange`.
 */
export function ResizeHandle({ value, onChange, getLeft }: { value: number; onChange: (n: number) => void; getLeft: () => number }) {
  const [dragging, setDragging] = useState(false);
  const active = useRef(false);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    active.current = true;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (active.current) onChange(e.clientX - getLeft());
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!active.current) return;
    active.current = false;
    setDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? BIG_STEP : STEP;
    if (e.key === 'ArrowLeft') onChange(value - step);
    else if (e.key === 'ArrowRight') onChange(value + step);
    else if (e.key === 'Home') onChange(CHAT_WIDTH_MIN);
    else if (e.key === 'End') onChange(CHAT_WIDTH_MAX);
    else return;
    e.preventDefault();
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      aria-valuenow={value}
      aria-valuemin={CHAT_WIDTH_MIN}
      aria-valuemax={CHAT_WIDTH_MAX}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onChange(CHAT_WIDTH_DEFAULT)}
      className="group absolute inset-y-0 left-0 z-10 hidden w-[12px] -translate-x-1/2 cursor-col-resize touch-none items-stretch justify-center focus-visible:outline-none xl:flex"
    >
      <span
        aria-hidden="true"
        className={`w-[2px] rounded-full transition-colors motion-reduce:transition-none ${
          dragging ? 'bg-[var(--je-accent)]' : 'bg-transparent group-hover:bg-[var(--je-faint)] group-focus-visible:bg-[var(--je-accent)]'
        }`}
      />
    </div>
  );
}
