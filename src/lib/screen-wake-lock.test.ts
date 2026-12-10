import { describe, it, expect, vi } from 'vitest';
import { keepScreenOn } from './screen-wake-lock';

function fakeDoc(state: 'visible' | 'hidden' = 'visible') {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: state as DocumentVisibilityState,
    addEventListener: vi.fn((_: string, f: () => void) => listeners.add(f)),
    removeEventListener: vi.fn((_: string, f: () => void) => listeners.delete(f)),
  };
  const setVisible = (v: 'visible' | 'hidden') => {
    doc.visibilityState = v;
    listeners.forEach(f => f());
  };
  return { doc: doc as unknown as Document, setVisible, listeners };
}

function fakeLock() {
  const sentinels: Array<{ release: ReturnType<typeof vi.fn>; fireRelease: () => void }> = [];
  const request = vi.fn(async () => {
    let onRelease: (() => void) | null = null;
    const s = {
      release: vi.fn(async () => {}),
      addEventListener: (_: string, f: () => void) => { onRelease = f; },
      fireRelease: () => onRelease?.(),
    };
    sentinels.push(s);
    return s;
  });
  return { api: { request }, request, sentinels };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('keepScreenOn', () => {
  it('asks for a screen lock and releases it at the end', async () => {
    const { api, request, sentinels } = fakeLock();
    const { doc, listeners } = fakeDoc();
    const release = keepScreenOn(api, doc);
    await flush();
    expect(request).toHaveBeenCalledWith('screen');
    release();
    expect(sentinels[0].release).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('asks again when the tab comes back after the browser dropped it', async () => {
    const { api, request, sentinels } = fakeLock();
    const { doc, setVisible } = fakeDoc();
    const release = keepScreenOn(api, doc);
    await flush();
    sentinels[0].fireRelease();
    setVisible('hidden');
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    release();
  });

  it('does nothing in a browser without the API, and never throws when refused', async () => {
    const { doc } = fakeDoc();
    expect(() => keepScreenOn(undefined, doc)()).not.toThrow();
    const refused = { request: vi.fn().mockRejectedValue(new Error('NotAllowedError')) };
    const release = keepScreenOn(refused, doc);
    await flush();
    expect(() => release()).not.toThrow();
  });

  it('releases a lock that arrives after the work already ended', async () => {
    const { api, sentinels } = fakeLock();
    const { doc } = fakeDoc();
    const release = keepScreenOn(api, doc);
    release();
    await flush();
    expect(sentinels[0].release).toHaveBeenCalled();
  });

  it('asks again when the lock was dropped without a release event', async () => {
    const { api, request, sentinels } = fakeLock();
    const { doc, setVisible } = fakeDoc();
    const release = keepScreenOn(api, doc);
    await flush();
    (sentinels[0] as unknown as { released: boolean }).released = true;
    setVisible('visible');
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    release();
  });
});
