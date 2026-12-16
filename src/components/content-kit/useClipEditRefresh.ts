import { useCallback, useEffect, useRef } from 'react';

/**
 * Keeps a parent's data in step with the clip editor. An edit made while the editor
 * is open refreshes once when it closes. A save that lands after it closed (a retry
 * or a conflict re-send that ran from refs) refreshes right away, because the close
 * already ran.
 */
export function useClipEditRefresh(refresh: () => void) {
  const editedRef = useRef(false);
  const openRef = useRef(false);
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  const setEditorOpen = useCallback((open: boolean) => {
    openRef.current = open;
  }, []);
  const onClipUpdated = useCallback(() => {
    if (openRef.current) editedRef.current = true;
    else refreshRef.current();
  }, []);
  const refreshIfEdited = useCallback(() => {
    if (editedRef.current) {
      editedRef.current = false;
      refreshRef.current();
    }
  }, []);
  return { setEditorOpen, onClipUpdated, refreshIfEdited };
}
