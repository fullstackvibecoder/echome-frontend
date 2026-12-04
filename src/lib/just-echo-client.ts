/**
 * Typed client for the Just Echo endpoints (backend src/routes/just-echo.ts).
 * Types mirror src/services/echo/{panel-targets,conversations,
 * conversation-actions,conversation-jobs,home-data,sse}.ts on develop.
 * Consumes api-client's axios instance; never modifies api-client.ts.
 */
import { apiClient } from './api-client';
import { echoAuthHeader } from './echo-client';
import { readSSE } from './sse';

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api';

// ---- Panels ----

export const PANEL_KINDS = ['kit', 'clips', 'carousel', 'calendar', 'voice', 'list', 'sample', 'listing_reel'] as const;
export type PanelKind = (typeof PANEL_KINDS)[number];
export type PanelTarget = { kind: PanelKind; id?: string; filter?: Record<string, string> };

// ---- Conversations and messages ----

export interface ConversationSummary {
  id: string;
  title: string | null;
  updatedAt: string;
  thumbnailUrl: string | null;
  jobRunning: boolean;
}

export interface ConversationRow {
  id: string;
  title: string | null;
  thumbnailUrl: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Stored event with the confirm token stripped by the server. */
export type PublicEvent =
  | { type: 'receipt'; verb: string; label: string; link?: string; panel?: PanelTarget }
  | { type: 'confirm'; tool: string; preview: string; expiresAt: number }
  | { type: 'upgrade'; message: string; status: 402 | 403; code?: string }
  | { type: 'video_job'; uploadId: string; outputs: RequestedOutput[]; createdAt: string }
  | { type: 'listing_reel_job'; reelId: string; createdAt: string }
  /** On a user message: what was sent to start a reel. Thumbnails come from getListingReelPhotos. */
  | { type: 'reel_inputs'; reelId: string; photoCount: number; hasVoice: boolean }
  | {
      type: 'job_done';
      jobType: 'generation' | 'video';
      jobId: string;
      state: 'ready' | 'failed';
      label: string;
      panel?: PanelTarget;
      /** Why a job failed, in words for the user. */
      reason?: string;
      /** A ready kit saved without some platforms. note is words for the user. */
      partial?: { platforms: string[]; note: string };
    };

export interface PublicMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'event';
  content: string;
  event: PublicEvent | null;
  confirmState: string | null;
  actionId: string | null;
  createdAt: string;
}

export interface JobView {
  jobType: 'generation' | 'video';
  jobId: string;
  state: 'processing' | 'ready' | 'failed';
  progressPercent: number | null;
  panel: PanelTarget | null;
}

export interface ResolveResult {
  state: 'confirmed' | 'cancelled' | 'expired' | 'failed' | 'already_resolved';
  receipt?: PublicEvent;
  panel?: PanelTarget;
  message?: string;
  /** Set when the plan blocked the action: show the upgrade card, not a plain failure. */
  upgrade?: { status: 402 | 403; code: string };
}

// ---- Home ----

export interface HomePost {
  id: string;
  scheduledAt: string;
  platforms: string[];
  title: string | null;
  status: string;
}

export interface ReadyItem {
  kind: 'kit' | 'clip' | 'running';
  id: string;
  title: string | null;
  thumbnailUrl: string | null;
  createdAt: string;
  jobType?: 'generation' | 'video';
}

export interface HomeSuggestion {
  kind: 'open_day' | 'unclipped_video' | 'radar_pick';
  label: string;
  id?: string;
}

// ---- What's next row (server-ordered; the web shows the first four on desktop) ----

export interface KnowledgeBreakdown {
  videos: number;
  files: number;
  emails: number;
  imports: number;
}

export type GmailState = 'connected' | 'available' | 'request' | 'off';

export interface SuggestedCreator {
  name: string;
  role: string;
  platform: 'youtube' | 'instagram';
  url: string;
  blurb: string;
  region?: string;
}

export interface DraftReadyItem {
  kitId: string;
  title: string | null;
  createdAt: string;
}

export type WhatsNextCard =
  | { kind: 'drafts_ready'; count: number; drafts: DraftReadyItem[] }
  | { kind: 'post_kit'; kitId: string; title: string | null; readyCount: number; thumbnailUrl: string | null }
  | {
      kind: 'radar_take';
      contentId: string;
      title: string;
      thumbnailUrl: string | null;
      creatorName: string | null;
      creatorId: string | null;
      platform: string | null;
      url: string | null;
    }
  | { kind: 'radar_start'; creators: SuggestedCreator[]; canPasteAny: true }
  | { kind: 'next_video'; topic: string; why: string | null }
  | {
      kind: 'bank_content';
      total: number;
      breakdown: KnowledgeBreakdown | null;
      ways: { video: true; mbox: true; blog: true; gmail: GmailState };
    }
  | { kind: 'upgrade'; points: string[]; quota: { used: number; limit: number } | null }
  | { kind: 'listing_reels_soon' };

export interface HomeData {
  justEcho: boolean;
  week: { posts: HomePost[] } | null;
  nextUp: { id: string; scheduledAt: string; platforms: string[]; title: string | null } | null;
  ready: { items: ReadyItem[] } | null;
  knowledge: { count: number; today: number | null; sparkline: number[] | null; breakdown?: KnowledgeBreakdown | null } | null;
  /** Ordered next steps. Optional so an older backend still parses. */
  whatsNext?: WhatsNextCard[];
  suggestions: HomeSuggestion[];
  /** True until the user has made a kit. Optional so older responses still parse. */
  isNewUser?: boolean;
}

// ---- Turn stream ----

export type EchoTurnEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_start'; toolCallId: string; tool: string; summary: string }
  | {
      type: 'tool_done';
      toolCallId: string;
      receipt: { verb: string; label: string; link?: string };
    }
  | {
      type: 'confirm_request';
      toolCallId: string;
      tool: string;
      argsPreview: Record<string, unknown>;
    }
  | { type: 'conversation'; id: string }
  | { type: 'panel'; toolCallId: string; target: PanelTarget }
  | { type: 'confirm_pending'; messageId: string; tool: string; preview: string; expiresAt: number }
  | { type: 'upgrade'; message: string; status: 402 | 403; code?: string }
  | { type: 'title'; title: string }
  | { type: 'done' }
  | { type: 'error'; code: string; message: string };

/** Error code the backend sends when the daily chat cap is hit (HTTP 429). */
export const ECHO_DAILY_LIMIT = 'ECHO_DAILY_LIMIT';
/** Error code the backend sends when free generations are used up (HTTP 403). */
export const QUOTA_EXCEEDED = 'QUOTA_EXCEEDED';

export class JustEchoHttpError extends Error {
  status: number;
  code?: string;
  /** The raw response body, for routes that answer with more than a message (a blocked approval lists what to fix). */
  body?: unknown;
  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message);
    this.name = 'JustEchoHttpError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function toHttpError(err: unknown): JustEchoHttpError {
  if (err instanceof JustEchoHttpError) return err;
  const e = err as {
    message?: string;
    response?: { status?: number; data?: { error?: string | { message?: string; code?: string } } };
  };
  // Most routes answer { error: { message, code } }; a few listing reel routes answer { error: 'text', ...fields }.
  const error = e?.response?.data?.error;
  const plain = typeof error === 'string' ? error : undefined;
  const shaped = typeof error === 'object' && error !== null ? error : undefined;
  return new JustEchoHttpError(
    shaped?.message ?? plain ?? e?.message ?? 'Request failed',
    e?.response?.status ?? 0,
    shaped?.code,
    e?.response?.data,
  );
}

async function call<T>(request: () => Promise<{ data: { data: T } }>): Promise<T> {
  try {
    const response = await request();
    return response.data.data;
  } catch (err) {
    throw toHttpError(err);
  }
}

export async function getJustEchoAccess(): Promise<boolean> {
  const data = await call<{ justEcho: boolean }>(() => apiClient.get('/echo/access'));
  return data.justEcho === true;
}

export function getHome(tz: string): Promise<HomeData> {
  return call<HomeData>(() => apiClient.get(`/echo/home?tz=${encodeURIComponent(tz)}`));
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const data = await call<{ conversations: ConversationSummary[] }>(() =>
    apiClient.get('/echo/conversations?limit=50'),
  );
  return data.conversations;
}

export function createConversation(): Promise<{ id: string }> {
  return call<{ id: string }>(() => apiClient.post('/echo/conversations'));
}

export function getConversation(
  id: string,
): Promise<{ conversation: ConversationRow; messages: PublicMessage[]; jobs: JobView[] }> {
  return call(() => apiClient.get(`/echo/conversations/${encodeURIComponent(id)}?limit=200`));
}

export function resolveConfirm(
  conversationId: string,
  messageId: string,
  approved: boolean,
): Promise<ResolveResult> {
  return call<ResolveResult>(() =>
    apiClient.post(
      `/echo/conversations/${encodeURIComponent(conversationId)}/confirms/${encodeURIComponent(messageId)}`,
      { approved },
    ),
  );
}

export type RequestedOutput = 'clips' | 'posts' | 'carousel' | 'blog' | 'reel';

/**
 * POST /echo/conversations/:id/messages, an SSE stream. Throws
 * JustEchoHttpError (402/403/429/404...) before yielding anything.
 */
/** Per-message choices the box sends along with the text. The backend turns them into hints for Echo. */
export interface SendExtras {
  /** The voice active in the header (Teams). */
  voiceId?: string;
  /** For a pasted video link: whose it is. */
  videoOwner?: 'own' | 'other';
  /** One line, the user's own angle on someone else's video. */
  take?: string;
  /** Save the paste to the user's Voice instead of making content. */
  addToVoice?: boolean;
}

/** Longest message the backend takes (it matches the kit-from-text limit). */
export const MAX_MESSAGE_CHARS = 15000;

export async function* streamTurn(
  conversationId: string,
  message: string,
  panel: PanelTarget | null,
  signal?: AbortSignal,
  outputs?: RequestedOutput[],
  extras?: SendExtras,
): AsyncGenerator<EchoTurnEvent, void, unknown> {
  const auth = await echoAuthHeader();
  const response = await fetch(
    `${API_BASE}/echo/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...auth,
      },
      body: JSON.stringify({
        message,
        ...(panel ? { panel } : {}),
        ...(outputs && outputs.length > 0 ? { outputs } : {}),
        ...(extras?.voiceId ? { voiceId: extras.voiceId } : {}),
        ...(extras?.videoOwner ? { videoOwner: extras.videoOwner } : {}),
        ...(extras?.take?.trim() ? { take: extras.take.trim().slice(0, 500) } : {}),
        ...(extras?.addToVoice ? { addToVoice: true } : {}),
      }),
      signal,
    },
  );

  if (!response.ok) {
    let body: { error?: { message?: string; code?: string } } = {};
    try {
      body = await response.json();
    } catch {
      // non-JSON error body: fall back to the status message
    }
    throw new JustEchoHttpError(
      body?.error?.message || `Echo error ${response.status}`,
      response.status,
      body?.error?.code,
    );
  }

  if (!response.body) return;
  // The server emits the conversation title after 'done', so read to the end of the stream.
  yield* readSSE<EchoTurnEvent>(response.body, { untilClose: true });
}

/**
 * POST /echo/conversations/:id/receipts. Stores a receipt for work the UI did
 * directly (a file added to the Voice), so it survives a thread reload and
 * Echo sees it in history. Verb: 2-20 capital letters; label up to 120 chars.
 */
export function postReceipt(
  conversationId: string,
  receipt: { verb: string; label: string; link?: string },
): Promise<unknown> {
  return call<unknown>(() =>
    apiClient.post(`/echo/conversations/${encodeURIComponent(conversationId)}/receipts`, receipt),
  );
}

/**
 * POST /echo/conversations/:id/video-jobs. Attaches an uploaded video to the
 * conversation as a job. 404 when the conversation or upload is not the
 * caller's, 409 when that upload is already attached.
 */
export function attachVideoJob(
  conversationId: string,
  uploadId: string,
  outputs?: RequestedOutput[],
): Promise<{ event: unknown }> {
  return call<{ event: unknown }>(() =>
    apiClient.post(`/echo/conversations/${encodeURIComponent(conversationId)}/video-jobs`, {
      uploadId,
      ...(outputs && outputs.length > 0 ? { outputs } : {}),
    }),
  );
}

// ---- Listing reels ----

export type ReelFormat = 'prestige' | 'gameday';
export type ReelFlagKind = 'frame' | 'staging_unchecked' | 'frame_check_unavailable' | 'profile_missing' | 'profile_unconfirmed';

export interface ReelFlag {
  kind: ReelFlagKind;
  shotIndex?: number;
  atSec?: number;
  reason: string;
  fields?: string[];
}

export interface ListingReelClaim {
  text: string;
  origin: 'web' | 'kb' | 'from_you';
  sourceTitle?: string;
  sourceUrl?: string;
}

export interface ListingReelSlot {
  key: string;
  text: string;
  /** Set on the address line only. */
  kind?: 'address';
  addressOrigin?: 'text' | 'link' | 'voice' | 'photo' | 'you';
  claims: ListingReelClaim[];
}

export type ReelProfileField = 'agentNames' | 'teamName' | 'phone' | 'brokerage' | 'accentHex';

/** Mirrors backend src/services/listing-reels/view.ts (buildView). */
export interface ListingReelView {
  id: string;
  stage: string;
  format: ReelFormat | null;
  progressLabel: string;
  videoUrl?: string;
  slots: ListingReelSlot[];
  address?: string;
  addressOrigin?: 'text' | 'link' | 'voice' | 'photo' | 'you';
  flags: ReelFlag[];
  revisionError?: string;
  reshootsLeft: number;
  profileMissing: string[];
  profileUnconfirmed: string[];
  profileSources: Partial<Record<ReelProfileField, 'settings' | 'kb' | 'web' | 'you'>>;
  floor: boolean;
  canApprove: boolean;
  /** Timing for a reel in progress. Absent on an older backend, and once the reel is finished. */
  startedAt?: string;
  stageStartedAt?: string;
  shotsDone?: number;
  shotsTotal?: number;
  retaking?: boolean;
}

/** Mirrors backend ReelProfileView. */
export interface ReelProfile {
  agentNames: string;
  teamName: string;
  phone?: string;
  brokerage: string;
  accentHex: string;
  missing: string[];
  sources: Partial<Record<ReelProfileField, 'settings' | 'kb' | 'web' | 'you'>>;
  unconfirmed: string[];
}

/** Every field is optional; accentHex is a #RRGGBB string. */
export type ReelProfilePatch = Partial<Record<ReelProfileField, string>>;

/** Mirrors backend ReelChange (src/services/listing-reels/revise.ts). */
export type ListingReelChange =
  | { kind: 'edit_text'; instruction: string }
  | { kind: 'reshoot'; shotIndex: number }
  | { kind: 'format'; format: ReelFormat }
  | { kind: 'address'; address: string }
  | { kind: 'remove_shot'; shotIndex: number }
  | { kind: 'refund' }
  | { kind: 'acknowledge'; flagKind: 'staging_unchecked' | 'frame_check_unavailable' };

export interface ListingReelListItem {
  id: string;
  stage: string;
  format: ReelFormat | null;
  progressLabel: string;
  createdAt: string;
}

export interface ListingReelApproval {
  downloadUrl: string;
  caption: string;
  claimsSheetUrl: string;
}

/** Error code the backend sends (HTTP 402) when the reel balance is empty. */
export const NO_REELS_LEFT = 'NO_REELS_LEFT';

/**
 * Upload listing photos (or a voice memo) straight to presigned storage URLs.
 * Returns the storage keys in the order of `files`. Each file is sent with the
 * content type the backend signed. Throws JustEchoHttpError if any step fails.
 */
export async function uploadListingPhotos(files: File[]): Promise<string[]> {
  if (files.length === 0) return [];
  const { uploads } = await call<{ uploads: { r2Key: string; url: string }[] }>(() =>
    apiClient.post('/listing-reels/photo-uploads', {
      count: files.length,
      contentTypes: files.map((f) => f.type),
    }),
  );
  if (!Array.isArray(uploads) || uploads.length !== files.length) {
    throw new JustEchoHttpError('Upload could not start', 0, 'UPLOAD_FAILED');
  }
  await Promise.all(
    files.map(async (file, i) => {
      let response: Response;
      try {
        response = await fetch(uploads[i].url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      } catch {
        throw new JustEchoHttpError('Upload failed', 0, 'UPLOAD_FAILED');
      }
      if (!response.ok) throw new JustEchoHttpError('Upload failed', response.status, 'UPLOAD_FAILED');
    }),
  );
  return uploads.map((u) => u.r2Key);
}

/**
 * POST /echo/conversations/:id/listing-reels. Starts a reel and adds it to the
 * thread. 402 NO_REELS_LEFT when the balance is empty, 503 when reels are paused.
 */
export function createListingReelJob(
  conversationId: string,
  input: { photoKeys: string[]; note?: string; voiceKey?: string },
): Promise<{ event: Extract<PublicEvent, { type: 'listing_reel_job' }> }> {
  return call(() =>
    apiClient.post(`/echo/conversations/${encodeURIComponent(conversationId)}/listing-reels`, {
      photoKeys: input.photoKeys,
      ...(input.note ? { note: input.note } : {}),
      ...(input.voiceKey ? { voiceKey: input.voiceKey } : {}),
    }),
  );
}

/** Short-lived signed photo links for the thumbnails in the thread. Owner only. */
export function getListingReelPhotos(id: string): Promise<{ photos: { order: number; url: string }[] }> {
  return call(() => apiClient.get(`/listing-reels/${encodeURIComponent(id)}/photos`));
}

export function getListingReel(id: string): Promise<ListingReelView> {
  return call(() => apiClient.get(`/listing-reels/${encodeURIComponent(id)}`));
}

/** 409 when the reel is still being made, approved, or out of revisions. */
export function reviseListingReel(id: string, change: ListingReelChange): Promise<ListingReelView> {
  return call(() => apiClient.post(`/listing-reels/${encodeURIComponent(id)}/revise`, change));
}

/** 409 carries `body.profileMissing`, `body.profileUnconfirmed` and `body.flags` when approval is blocked. */
export function approveListingReel(id: string): Promise<ListingReelApproval> {
  return call(() => apiClient.post(`/listing-reels/${encodeURIComponent(id)}/approve`));
}

export function getReelProfile(): Promise<ReelProfile> {
  return call(() => apiClient.get('/listing-reels/profile'));
}

export function updateReelProfile(patch: ReelProfilePatch): Promise<ReelProfile> {
  return call(() => apiClient.patch('/listing-reels/profile', patch));
}

export function confirmReelProfile(fields: ReelProfileField[]): Promise<ReelProfile> {
  return call(() => apiClient.post('/listing-reels/profile/confirm', { fields }));
}

/** Fresh download links for an approved reel (409 "Approve this reel first." otherwise). */
export function getListingReelDownload(id: string): Promise<ListingReelApproval> {
  return call(() => apiClient.get(`/listing-reels/${encodeURIComponent(id)}/download`));
}

export function listListingReels(): Promise<{ reels: ListingReelListItem[]; balance: number }> {
  return call(() => apiClient.get('/listing-reels'));
}
