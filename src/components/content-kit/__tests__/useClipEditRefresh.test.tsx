import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useClipEditRefresh } from '../useClipEditRefresh';

describe('useClipEditRefresh', () => {
  it('an edit while the editor is open refreshes once, on close', () => {
    const refresh = vi.fn();
    const { result } = renderHook(() => useClipEditRefresh(refresh));
    result.current.setEditorOpen(true);
    result.current.onClipUpdated();
    expect(refresh).not.toHaveBeenCalled();
    result.current.setEditorOpen(false);
    result.current.refreshIfEdited();
    expect(refresh).toHaveBeenCalledTimes(1);
    result.current.refreshIfEdited();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a save that lands after the editor closed refreshes right away', () => {
    const refresh = vi.fn();
    const { result } = renderHook(() => useClipEditRefresh(refresh));
    result.current.setEditorOpen(true);
    result.current.setEditorOpen(false);
    result.current.refreshIfEdited(); // nothing edited yet
    expect(refresh).not.toHaveBeenCalled();
    result.current.onClipUpdated(); // the late save
    expect(refresh).toHaveBeenCalledTimes(1);
    result.current.refreshIfEdited(); // not refreshed twice
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('calls the latest refresh', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ fn }) => useClipEditRefresh(fn), { initialProps: { fn: first } });
    rerender({ fn: second });
    result.current.onClipUpdated();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
