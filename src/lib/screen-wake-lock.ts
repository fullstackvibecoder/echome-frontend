/**
 * Keep the screen on while a video is shrinking or uploading. A phone that
 * locks mid-upload suspends the tab and the upload dies with it.
 *
 * Screen Wake Lock API (Safari 16.4+, Chrome 84+). The browser drops the lock
 * whenever the tab is hidden, so it is asked for again when the tab comes back.
 * Never throws: without a lock the upload still runs, the copy says keep the
 * tab open.
 */
type Sentinel = { release: () => Promise<void>; released?: boolean };
type WakeLockApi = { request: (type: 'screen') => Promise<Sentinel> };
type Doc = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/** Ask for the screen to stay on. Call the returned function when the work ends. */
export function keepScreenOn(
  wakeLock: WakeLockApi | undefined = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock
    : undefined,
  doc: Doc | undefined = typeof document !== 'undefined' ? document : undefined,
): () => void {
  if (!wakeLock || !doc) return () => {};
  let sentinel: Sentinel | null = null;
  let done = false;

  const acquire = async () => {
    // `released` covers a browser that drops the lock without a release event.
    if (done || (sentinel && !sentinel.released) || doc.visibilityState !== 'visible') return;
    try {
      const s = await wakeLock.request('screen');
      if (done) {
        s.release().catch(() => {});
        return;
      }
      sentinel = s;
      // The browser releases it when the tab hides; forget it so we ask again.
      (s as Sentinel & { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.('release', () => {
        if (sentinel === s) sentinel = null;
      });
    } catch {
      // Refused (battery saver, policy). The upload goes on regardless.
    }
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'visible') void acquire();
  };

  doc.addEventListener('visibilitychange', onVisibility);
  void acquire();

  return () => {
    if (done) return;
    done = true;
    doc.removeEventListener('visibilitychange', onVisibility);
    const s = sentinel;
    sentinel = null;
    s?.release().catch(() => {});
  };
}
