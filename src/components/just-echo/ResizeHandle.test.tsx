import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ResizeHandle } from './ResizeHandle';

// jsdom has no PointerEvent, so clientX would be dropped.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

function setup(value = 440) {
  const onChange = vi.fn();
  render(<ResizeHandle value={value} onChange={onChange} getLeft={() => 56} />);
  return { onChange, handle: screen.getByRole('separator', { name: 'Resize chat' }) };
}

describe('ResizeHandle', () => {
  it('exposes its value and range to assistive tech', () => {
    const { handle } = setup(500);
    expect(handle).toHaveAttribute('aria-valuenow', '500');
    expect(handle).toHaveAttribute('aria-valuemin', '360');
    expect(handle).toHaveAttribute('aria-valuemax', '640');
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('arrow keys nudge, shift nudges more, Home and End jump to the limits', () => {
    const { handle, onChange } = setup(440);
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(464);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(416);
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(536);
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(360);
    fireEvent.keyDown(handle, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(640);
  });

  it('dragging maps the pointer to a width from the chat column start', () => {
    const { handle, onChange } = setup();
    fireEvent.pointerMove(handle, { clientX: 700 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
    fireEvent.pointerMove(handle, { clientX: 656 });
    expect(onChange).toHaveBeenLastCalledWith(600);
    fireEvent.pointerUp(handle);
    fireEvent.pointerMove(handle, { clientX: 800 });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('double click resets to the default', () => {
    const { handle, onChange } = setup(600);
    fireEvent.doubleClick(handle);
    expect(onChange).toHaveBeenCalledWith(440);
  });
});
