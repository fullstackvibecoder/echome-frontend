import { describe, it, expect, vi, beforeEach } from 'vitest';

const toastError = vi.hoisted(() => vi.fn());
const rejected = vi.hoisted(() => ({ fn: null as null | ((e: unknown) => Promise<unknown>) }));

vi.mock('sonner', () => ({ toast: { error: toastError } }));
vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: vi.fn(),
      post: vi.fn(),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: (_ok: unknown, bad: (e: unknown) => Promise<unknown>) => { rejected.fn = bad; } },
      },
    }),
  },
}));

import { isJustEchoUrl } from './api-client';

const err = (url: string, status: number, code?: string) => ({
  config: { url },
  response: { status, data: { error: { message: 'x', code } } },
});

async function run(e: unknown) {
  await rejected.fn!(e).catch(() => undefined);
  // Toasts load sonner with a dynamic import; let those resolve.
  await new Promise((r) => setTimeout(r, 0));
}

describe('isJustEchoUrl', () => {
  it('matches the Just Echo endpoints only', () => {
    expect(isJustEchoUrl('/echo/conversations')).toBe(true);
    expect(isJustEchoUrl('/echo/conversations/abc/confirms/def')).toBe(true);
    expect(isJustEchoUrl('/echo/home?tz=UTC')).toBe(true);
    expect(isJustEchoUrl('/echo/access')).toBe(true);
    expect(isJustEchoUrl('/echo/chat')).toBe(false);
    expect(isJustEchoUrl('/clips/upload/r2-init')).toBe(false);
  });
});

describe('global plan toasts', () => {
  beforeEach(() => toastError.mockReset());

  it('stay quiet for Just Echo requests (402 and 403 quota)', async () => {
    await run(err('/echo/conversations/abc/confirms/def', 402));
    await run(err('/echo/conversations', 403, 'QUOTA_EXCEEDED'));
    expect(toastError).not.toHaveBeenCalled();
  });

  it('still fire for the rest of the app', async () => {
    await run(err('/echo/chat', 402));
    await run(err('/generate', 403, 'QUOTA_EXCEEDED'));
    expect(toastError).toHaveBeenCalledTimes(2);
  });
});
