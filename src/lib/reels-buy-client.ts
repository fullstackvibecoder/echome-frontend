/**
 * Public Listing Reels buy calls (backend src/routes/listing-reels.ts).
 * Plain fetch, not apiClient: a stale token on a public page must not trigger
 * the 401 "session expired" redirect. A stored token rides along when present
 * so the backend can attach the purchase to the signed-in account.
 */
const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api';

export interface ReelPack {
  id: string;
  reels: number;
  available: boolean;
  price?: { amount: number; currency: string };
}

export class ReelCheckoutError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ReelCheckoutError';
  }
}

function storedToken(): string | null {
  try {
    return typeof window === 'undefined' ? null : localStorage.getItem('authToken');
  } catch {
    return null;
  }
}

/** Only follow https URLs on Stripe's Checkout host. */
function isStripeCheckoutUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === 'checkout.stripe.com';
  } catch {
    return false;
  }
}

export async function getReelPacks(): Promise<ReelPack[]> {
  const res = await fetch(`${API_BASE}/listing-reels/packs`);
  if (!res.ok) throw new ReelCheckoutError('Could not load packs', res.status);
  const body = await res.json();
  return Array.isArray(body?.data) ? (body.data as ReelPack[]) : [];
}

/** Returns the Stripe Checkout URL. `email` is for signed-out buyers only. */
export async function startReelCheckout(packId: string, email?: string): Promise<string> {
  const token = email ? null : storedToken();
  const res = await fetch(`${API_BASE}/listing-reels/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(email ? { packId, email } : { packId }),
  });
  // Errors arrive as { error: { message, code } } (errorHandler) or { error: 'text' }.
  let body: { data?: { url?: string }; error?: string | { message?: string; code?: string }; code?: string } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const url = body?.data?.url;
  if (res.ok && !isStripeCheckoutUrl(url)) throw new ReelCheckoutError('Checkout failed', 0);
  if (!res.ok || !url) {
    const err = body?.error;
    const message = typeof err === 'string' ? err : err?.message;
    const code = typeof err === 'object' && err ? err.code : body?.code;
    throw new ReelCheckoutError(message ?? 'Checkout failed', res.status, code);
  }
  return url;
}
