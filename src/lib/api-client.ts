/**
 * API Client
 * Axios-based client for backend communication
 */

import type { CaptionPageSettings, CaptionPagesByStyle } from '@/lib/caption-geometry';
import axios, { AxiosInstance } from 'axios';
import { supabase } from './supabase';
import { uploadFileInParts } from './r2-multipart-upload';
import type {
  ApiResponse,
  GenerationRequest,
  GenerationRequestDetail,
  GenerationRequestDetailWithBreakdown,
  KnowledgeBase,
  SocialIntegration,
  GmailActiveJob,
  GmailReturnTo,
  GeneratedImage,
  ImageGenerationOptions,
  BackgroundPreset,
  UnifiedContentResponse,
  UserProfile,
  UserProfileUpdate,
  // Reel maker types
  ReelTemplate,
  TemplateSegment,
  MusicTrack,
  MusicTrackSummary,
  ReelProject,
  ReelProjectClip,
  ReelProjectDetail,
  ReelRenderStatus,
  ReelStatus,
  CreateReelProjectInput,
  UpdateReelProjectInput,
  UpdateReelClipInput,
  // Drafted For You
  DraftProposal,
  DraftAction,
} from '../types';
import type { AdvisorResponse } from '@/types/advisor';
import type { Scorecard } from '@/types/insights';
import { markBusy } from './deploy-version';
import { keepScreenOn } from './screen-wake-lock';
import { prepareVideoForUpload, cleanupPreparedVideo } from './video-compress';

// Re-export reel types for convenience
export type { ReelTemplate, MusicTrackSummary, MusicTrack, TemplateSegment };
// Re-export insights types for convenience
export type { Scorecard };

/** What a scheduled row tells the user about following kit edits (from GET /social-posting/calendar). */
export type PlatformSyncState = 'updating' | 'updated' | 'too_late' | 'not_updated';
export interface PlatformSync {
  /** True only while the server is actually keeping this post in step with edits. */
  follows_edits: boolean;
  state: PlatformSyncState | null;
  /** A short code or one of our own sentences. Never upstream text. */
  note: string | null;
  updated_at: string | null;
  /** `MEDIA_KEPT_SCHEDULE_EDITS` when the post keeps the images or video it was scheduled with, in any state. Otherwise null or absent. */
  kept_note?: string | null;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Don't toast a 403 plan gate for this request; the caller handles refusal. */
    silentPlanGate?: boolean;
  }
}

// Create axios instance with default timeout
// Last subscription tier seen from /auth/me; used to avoid telling paid users to subscribe.
let knownTier: string | null = null;

export interface VoiceRules {
  usePhrases: string[];
  neverUse: string[];
  formatRules: string[];
}

/** Always-on profile fields Echo suggests from a Claude profile (all optional, empty when not covered). */
export interface ProfileFieldSuggestions {
  bio?: string;
  role?: string;
  topics?: string;
  cta?: string;
  guardrails?: string;
}

export type VoiceRuleSuggestions = VoiceRules & { profile?: ProfileFieldSuggestions };

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000, // 15 seconds default for simple operations
});

// Extended timeouts for long-running operations
const GENERATION_TIMEOUT = 180000; // 3 minutes for AI generation (includes potential transcript extraction)
const TRANSCRIPTION_TIMEOUT = 180000; // 3 minutes for transcript extraction (download + Whisper)
const LIST_TIMEOUT = 10000; // 10 seconds for list/query operations
const DELETE_TIMEOUT = 60000; // 60 seconds for cascade deletions (can be slow with storage cleanup)
const FOLLOW_TIMEOUT = 60000; // 60 seconds for follow (channel resolution + initial poll)
const EXPORT_TIMEOUT = 120000; // 2 minutes for clip export (FFmpeg burns captions on-demand)

// Check if a JWT is expired or expiring within the next 60 seconds
function isTokenExpiringSoon(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.exp * 1000 < Date.now() + 60_000;
  } catch {
    return true; // If we can't decode it, treat as expired
  }
}

// Request interceptor - add JWT token (with proactive refresh)
apiClient.interceptors.request.use(
  async (config) => {
    let token = localStorage.getItem('authToken');

    // If token is expired or about to expire, try to refresh from Supabase
    if (token && isTokenExpiringSoon(token)) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          // Verify the refreshed session belongs to the same user
          const currentPayload = JSON.parse(atob(token.split('.')[1]));
          const newPayload = JSON.parse(atob(session.access_token.split('.')[1]));
          if (currentPayload.sub === newPayload.sub) {
            localStorage.setItem('authToken', session.access_token);
            token = session.access_token;
          }
          // If different user, skip - proceed with existing token
        }
      } catch {
        // If refresh fails, proceed with existing token - 401 interceptor will handle it
      }
    }

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

/**
 * Just Echo endpoints (backend src/routes/just-echo.ts). The older Echo pill
 * (/echo/chat) is not included: it keeps the global toasts.
 */
export function isJustEchoUrl(url: string): boolean {
  return /\/echo\/(conversations|home|access)(\/|\?|$)/.test(url);
}

// Response interceptor - handle errors
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    // Handle 401 Unauthorized - show toast then redirect to login.
    // Login/signup 401s are bad credentials, not an expired session: let the
    // form show the error instead of toasting "Session expired" and reloading.
    const requestUrl: string = error.config?.url ?? '';
    const isCredentialRequest = requestUrl.endsWith('/auth/login') || requestUrl.endsWith('/auth/signup');
    if (error.response?.status === 401 && !isCredentialRequest) {
      localStorage.removeItem('authToken');
      if (typeof window !== 'undefined') {
        // Store current path so user can return after login
        const currentPath = window.location.pathname + window.location.search;
        if (currentPath !== '/auth/login' && currentPath !== '/auth/signup') {
          localStorage.setItem('redirectAfterLogin', currentPath);
        }

        // Lazy-import toast to avoid circular deps
        import('sonner').then(({ toast }) => {
          toast.error('Session expired', {
            description: 'Please log in again.',
            duration: 3000,
          });
        });

        // Small delay so the toast is visible before redirect. Re-check when it
        // fires: a stale token 401s on page load, and a user who signs in
        // within the delay must not be thrown back to the login page.
        setTimeout(() => {
          if (localStorage.getItem('authToken')) return;
          if (window.location.pathname === '/auth/login') return;
          window.location.href = '/auth/login';
        }, 1500);
      }
    }

    // The Just Echo screen shows plan limits (402, 403 quota, 429 daily cap) as
    // an in-thread card, so these requests must not also raise the global toast.
    const isJustEchoRequest = isJustEchoUrl(requestUrl);

    // Handle 402 Payment Required - subscription needed for this feature
    if (error.response?.status === 402 && !isJustEchoRequest && typeof window !== 'undefined') {
      import('sonner').then(({ toast }) => {
        toast.error('Subscription required', {
          description: 'This feature requires a paid plan.',
          action: {
            label: 'View Plans',
            onClick: () => { window.location.href = '/app/billing'; },
          },
          duration: 6000,
        });
      });
    }

    // Handle 403 Forbidden - quota/subscription limit reached
    if (error.response?.status === 403 && !isJustEchoRequest) {
      // The backend sends `error` either as a string (e.g. /generate) or as an
      // AppError object { message, code } (e.g. clips/reels/central gate).
      // Read the message from either shape so the quota toast fires for both.
      const raw = error.response?.data?.error;
      const message = (typeof raw === 'string' ? raw : raw?.message) || error.response?.data?.message || '';
      const code = (typeof raw === 'object' && raw?.code) || error.response?.data?.code || '';
      // Only the free-tier quota gate (QUOTA_EXCEEDED) means "free generations
      // used". Other 403s that mention upgrading (tier gates, voice limit,
      // video minutes) hit paying users too, so they must show the backend's
      // own message rather than claim the user is on the free plan.
      const isFreeQuota = code === 'QUOTA_EXCEEDED' || /free generation/i.test(message);
      const isPlanGate = /generation limit|subscribe|upgrade/i.test(message);
      // A paid account never has "free generations used". If the backend says
      // so anyway, it mis-resolved the tier; telling the customer to subscribe
      // is wrong and alarming, so stay quiet (the request still fails).
      const knownPaid = !!knownTier && knownTier !== 'free';
      if (isFreeQuota && knownPaid) {
        console.warn('[api] QUOTA_EXCEEDED for a paid tier; toast suppressed', { tier: knownTier });
      } else if (!isFreeQuota && error.config?.silentPlanGate) {
        // Background entitlement probe (e.g. team voices on every /app load):
        // a refusal is an expected answer, not something the user tried to do.
      } else if ((isFreeQuota || isPlanGate) && typeof window !== 'undefined') {
        import('sonner').then(({ toast }) => {
          toast.error(isFreeQuota ? 'Free generations used' : 'Not available on your plan', {
            // Fixed id: parallel requests failing together show ONE toast.
            id: isFreeQuota ? 'quota-exceeded' : 'plan-gate',
            description: isFreeQuota ? 'Subscribe to unlock unlimited content creation.' : message,
            action: {
              label: 'View Plans',
              onClick: () => { window.location.href = '/app/billing'; },
            },
            duration: 6000,
          });
        });
      }
    }

    // Handle network errors and server errors — report to Sentry
    if (!error.response) {
      console.error('Network error:', error.message);
    }

    // Report 5xx to Sentry. Skip 4xx (expected) and client-environment noise:
    //   ERR_NETWORK    — status 0 (user offline, DNS, CORS preflight fail)
    //   ECONNABORTED   — axios timeout (slow user network or backend lag)
    //   ERR_CANCELED   — request aborted, typically on route change
    const status = error.response?.status;
    const code = error.code;
    const isClientNoise =
      code === 'ERR_NETWORK' || code === 'ECONNABORTED' || code === 'ERR_CANCELED';
    if (!isClientNoise && (!status || status >= 500)) {
      import('@sentry/nextjs').then((Sentry) => {
        Sentry.captureException(error, {
          extra: {
            url: error.config?.url,
            method: error.config?.method,
            status,
            code,
            context: 'api_client',
          },
        });
      }).catch(() => {}); // Sentry import failure should never break the app
    }

    return Promise.reject(error);
  }
);

// ============================================
// AUTO-REFRESH: Keep localStorage token in sync with Supabase
// ============================================
if (typeof window !== 'undefined') {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      localStorage.removeItem('authToken');
      return;
    }

    if (session?.access_token) {
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        // Guard against silent session swaps: if the user is already logged in
        // with a valid (non-expired) token, don't let a different Supabase session
        // (e.g., Chrome's Google account) overwrite their token.
        const currentToken = localStorage.getItem('authToken');
        if (currentToken) {
          try {
            const currentPayload = JSON.parse(atob(currentToken.split('.')[1]));
            const newPayload = JSON.parse(atob(session.access_token.split('.')[1]));
            const nowSec = Math.floor(Date.now() / 1000);
            const currentExpired = currentPayload.exp && currentPayload.exp < nowSec;
            if (currentPayload.sub !== newPayload.sub) {
              if (currentExpired) {
                // Current token is expired - accept the new session
                console.info(`[auth] Accepting new session (previous token expired)`, {
                  expired: currentPayload.email,
                  incoming: newPayload.email,
                });
              } else if (event === 'SIGNED_IN') {
                // Explicit sign-in action - user intentionally switching accounts
                console.info(`[auth] Accepting explicit sign-in for different user`, {
                  previous: currentPayload.email,
                  incoming: newPayload.email,
                });
              } else {
                // TOKEN_REFRESHED for a different user while current is still valid - block it
                console.warn(`[auth] Blocked ${event} session swap to different user`, {
                  current: currentPayload.email,
                  incoming: newPayload.email,
                });
                return;
              }
            }
          } catch {
            // If JWT decode fails, accept the new token as fallback
          }
        }
        localStorage.setItem('authToken', session.access_token);
      } else if (event === 'INITIAL_SESSION') {
        // Initial page load - only set if no token exists yet
        if (!localStorage.getItem('authToken')) {
          localStorage.setItem('authToken', session.access_token);
        }
      }
    }
  });
}

// ============================================
// TRANSFORM HELPERS
// ============================================

/** Transform a raw snake_case team voice row from the API into camelCase TeamVoice */
function transformTeamVoice(raw: Record<string, unknown>): TeamVoice {
  return {
    id: raw.id as string,
    userId: (raw.user_id ?? raw.userId) as string,
    name: raw.name as string,
    description: (raw.description as string) || undefined,
    avatarUrl: ((raw.avatar_url ?? raw.avatarUrl) as string) || undefined,
    knowledgeBaseId: ((raw.knowledge_base_id ?? raw.knowledgeBaseId) as string) || undefined,
    profileRole: ((raw.profile_role ?? raw.profileRole) as string) || undefined,
    profileTopics: ((raw.profile_topics ?? raw.profileTopics) as string) || undefined,
    profileCta: ((raw.profile_cta ?? raw.profileCta) as string) || undefined,
    profileGuardrails: ((raw.profile_guardrails ?? raw.profileGuardrails) as string) || undefined,
    displayName: ((raw.display_name ?? raw.displayName) as string) || undefined,
    twitterHandle: ((raw.twitter_handle ?? raw.twitterHandle) as string) || undefined,
    instagramHandle: ((raw.instagram_handle ?? raw.instagramHandle) as string) || undefined,
    websiteUrl: ((raw.website_url ?? raw.websiteUrl) as string) || undefined,
    isDefault: (raw.is_default ?? raw.isDefault) as boolean,
    sortOrder: (raw.sort_order ?? raw.sortOrder) as number,
    createdAt: (raw.created_at ?? raw.createdAt) as string,
    updatedAt: (raw.updated_at ?? raw.updatedAt) as string,
  };
}

/**
 * `/social/status` envelope. `nudgeEligible` is only present when the Gmail feature flag is
 * on server-side. `betaAccess` is true when the current user may connect Gmail (admin or on
 * the beta allowlist); treat it as false when absent (older backend).
 */
export type SocialStatusResponse = ApiResponse<SocialIntegration[]> & { nudgeEligible?: boolean; betaAccess?: boolean };

// ============================================
// API FUNCTIONS
// ============================================

export const api = {
  // -------- AUTH --------
  auth: {
    signup: async (email: string, password: string, name: string, turnstileToken?: string) => {
      const response = await apiClient.post('/auth/signup', {
        email,
        password,
        name,
        turnstileToken,
      });
      return response.data;
    },

    login: async (email: string, password: string) => {
      const response = await apiClient.post('/auth/login', {
        email,
        password,
      });
      return response.data;
    },

    // Password login/signup go through the backend, so supabase-js never sees
    // the session and cannot refresh it. Hand it both tokens so its
    // auto-refresh (and the TOKEN_REFRESHED listener above) keeps authToken
    // alive past JWT expiry, the same as for Google sign-in.
    adoptSession: async (accessToken: string, refreshToken?: string) => {
      localStorage.setItem('authToken', accessToken);
      if (!refreshToken) return;
      try {
        await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
      } catch (err) {
        console.warn('[auth] Could not hand session to supabase-js; it will expire without refresh', err);
      }
    },

    logout: () => {
      localStorage.removeItem('authToken');
      // Clear Supabase's internal session so it doesn't resurrect on next load
      supabase.auth.signOut().catch(() => {});
    },

    getCurrentUser: async () => {
      const response = await apiClient.get('/auth/me');
      const tier = response.data?.data?.subscription_tier ?? response.data?.subscription_tier;
      if (typeof tier === 'string') knownTier = tier;
      return response.data;
    },

    // Extended profile methods (stored in users table)
    getProfile: async (): Promise<ApiResponse<UserProfile>> => {
      const response = await apiClient.get('/auth/profile/extended');
      return response.data;
    },

    updateProfile: async (data: UserProfileUpdate): Promise<ApiResponse<UserProfile>> => {
      const response = await apiClient.patch('/auth/profile/extended', data);
      return response.data;
    },

    uploadProfileImage: async (file: File): Promise<ApiResponse<{ profile_image_url: string }>> => {
      const formData = new FormData();
      formData.append('image', file);
      const response = await apiClient.post('/auth/profile/image', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      return response.data;
    },
  },

  // -------- ACCOUNT MANAGEMENT --------
  account: {
    getDataSummary: async (): Promise<ApiResponse<{
      knowledgeBaseItems: number;
      generatedContent: number;
      files: number;
      hasSubscription: boolean;
      subscriptionTier: string | null;
    }>> => {
      const response = await apiClient.get('/account/data-summary');
      return response.data;
    },

    submitFeedback: async (data: {
      reason: string;
      details?: string;
      userType: 'free' | 'paid';
      subscriptionTier?: string;
    }): Promise<ApiResponse<{
      feedbackId: string;
      offeredCoupon: string | null;
      couponDescription: string | null;
    }>> => {
      const response = await apiClient.post('/account/cancel-feedback', data);
      return response.data;
    },

    applyWinback: async (feedbackId: string): Promise<ApiResponse<{ applied: boolean }>> => {
      const response = await apiClient.post('/account/apply-winback', { feedbackId });
      return response.data;
    },

    cancelSubscription: async (feedbackId?: string): Promise<ApiResponse<{ cancelAtPeriodEnd: string | null }>> => {
      const response = await apiClient.post('/account/cancel-subscription', { feedbackId });
      return response.data;
    },

    deleteAccount: async (feedbackId?: string): Promise<ApiResponse<{
      stripeCancel: boolean;
      stripeCustomerDeleted: boolean;
      pineconeDeleted: boolean;
      storageDeleted: boolean;
      authDeleted: boolean;
    }>> => {
      const response = await apiClient.post('/account/delete', {
        confirmation: 'DELETE',
        feedbackId,
      }, { timeout: DELETE_TIMEOUT });
      return response.data;
    },
  },

  // -------- API KEYS --------
  apiKeys: {
    list: async (): Promise<ApiResponse<any[]>> => {
      const response = await apiClient.get('/account/api-keys');
      return response.data;
    },

    create: async (data: { name: string; scopes?: string[] }): Promise<ApiResponse<any>> => {
      const response = await apiClient.post('/account/api-keys', data);
      return response.data;
    },

    revoke: async (keyId: string): Promise<ApiResponse<{ message: string }>> => {
      const response = await apiClient.delete(`/account/api-keys/${keyId}`);
      return response.data;
    },

    getUsage: async (keyId: string, days?: number): Promise<ApiResponse<any>> => {
      const response = await apiClient.get(`/account/api-keys/${keyId}/usage`, { params: { days } });
      return response.data;
    },
  },

  // -------- API CREDITS --------
  apiCredits: {
    getBalance: async (): Promise<ApiResponse<{
      balance: number;
      lifetime_purchased: number;
      lifetime_used: number;
      auto_reload: {
        enabled: boolean;
        threshold: number | null;
        pack_id: string | null;
        has_payment_method: boolean;
      };
    }>> => {
      const response = await apiClient.get('/account/api-credits');
      return response.data;
    },

    getTransactions: async (params?: { limit?: number; offset?: number; type?: string }): Promise<ApiResponse<any[]>> => {
      const response = await apiClient.get('/account/api-credits/transactions', { params });
      return response.data;
    },

    getPacks: async (): Promise<ApiResponse<Array<{
      id: string;
      name: string;
      credits: number;
      price: number;
      priceInCents: number;
    }>>> => {
      const response = await apiClient.get('/account/api-credits/packs');
      return response.data;
    },

    checkout: async (data: { packId: string; successUrl: string; cancelUrl: string }): Promise<ApiResponse<{ sessionId: string; url: string }>> => {
      const response = await apiClient.post('/account/api-credits/checkout', data);
      return response.data;
    },

    updateAutoReload: async (config: {
      enabled: boolean;
      threshold?: number;
      packId?: string;
      stripePaymentMethodId?: string;
    }): Promise<ApiResponse<{ message: string }>> => {
      const response = await apiClient.post('/account/api-credits/auto-reload', config);
      return response.data;
    },

    getPaymentMethods: async (): Promise<ApiResponse<Array<{
      id: string;
      brand: string;
      last4: string;
      exp_month: number;
      exp_year: number;
    }>>> => {
      const response = await apiClient.get('/account/api-credits/payment-methods');
      return response.data;
    },

    setupPaymentMethod: async (data: { returnUrl: string }): Promise<ApiResponse<{ url: string }>> => {
      const response = await apiClient.post('/account/api-credits/setup-payment-method', data);
      return response.data;
    },
  },

  // -------- CONTENT GENERATION --------
  generation: {
    generate: async (data: Partial<GenerationRequest>) => {
      // Transform camelCase to snake_case for API
      const payload: Record<string, unknown> = {
        input_type: data.inputType,
        input_text: data.inputText,
        input_audio_path: data.inputAudioPath,
        input_video_path: data.inputVideoPath,
        knowledge_base_id: data.knowledgeBaseId,
        platforms: data.platforms,
        tone: data.tone,
        additional_instructions: data.additionalInstructions,
        voice_id: data.voiceId,
        // Carousel design options
        design_preset: data.designPreset,
        carousel_background: data.carouselBackground ? {
          type: data.carouselBackground.type,
          preset_id: data.carouselBackground.presetId,
          image_url: data.carouselBackground.imageUrl,
        } : undefined,
        generation_mode: data.generationMode,
        mode_source: data.modeSource,
      };

      const response = await apiClient.post<ApiResponse<GenerationRequest>>(
        '/generate',
        payload,
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data;
    },

    getRequest: async (id: string) => {
      const response = await apiClient.get<ApiResponse<any>>(
        `/generate/${id}`
      );

      // Transform snake_case to camelCase
      const rawData = response.data.data;
      const transformedData: GenerationRequestDetailWithBreakdown = {
        request: rawData.request ? {
          id: rawData.request.id,
          userId: rawData.request.user_id,
          inputType: rawData.request.input_type || 'text',
          inputText: rawData.request.input_text,
          inputVideoPath: rawData.request.input_video_path,
          inputAudioPath: rawData.request.input_audio_path,
          knowledgeBaseId: rawData.request.knowledge_base_id,
          platforms: rawData.request.platforms || [],
          tone: rawData.request.tone,
          additionalInstructions: rawData.request.additional_instructions,
          voiceId: rawData.request.voice_id,
          status: rawData.request.status,
          results: rawData.request.results,
          createdAt: rawData.request.created_at,
          completedAt: rawData.request.completed_at,
          errorMessage: rawData.request.error_message,
        } : rawData.request,
        content: rawData.content?.map((item: any) => ({
          id: item.id,
          platform: item.platform,
          content: item.content,
          voiceScore: item.voice_score,
          qualityScore: item.quality_score,
          metadata: item.metadata,
          // 9-Point + Hemingway pass-through. auditStatus defaults to 'pending'
          // so a partial backend response never produces an unrenderable shape.
          breakdown: (item.breakdown ?? item.nine_point_breakdown) ? {
            ...(item.breakdown ?? item.nine_point_breakdown),
            auditStatus:
              (item.breakdown ?? item.nine_point_breakdown).auditStatus ??
              (item.breakdown ?? item.nine_point_breakdown).audit_status ??
              'pending',
          } : undefined,
          hemingway: item.hemingway ?? item.hemingway_score,
          createdAt: item.created_at,
        })),
        contentKit: rawData.contentKit ? {
          id: rawData.contentKit.id,
          userId: rawData.contentKit.user_id,
          videoUploadId: rawData.contentKit.video_upload_id,
          title: rawData.contentKit.title,
          contentLinkedin: rawData.contentKit.content_linkedin,
          contentTwitter: rawData.contentKit.content_twitter,
          contentInstagram: rawData.contentKit.content_instagram,
          contentBlog: rawData.contentKit.content_blog,
          contentEmail: rawData.contentKit.content_email,
          contentTiktok: rawData.contentKit.content_tiktok,
          contentYoutube: rawData.contentKit.content_youtube,
          contentVideoScript: rawData.contentKit.content_video_script,
          generationRequestId: rawData.contentKit.generation_request_id,
          contentGenerated: rawData.contentKit.content_generated,
          clipsGenerated: rawData.contentKit.clips_generated,
          createdAt: rawData.contentKit.created_at,
        } : undefined,
        clips: rawData.clips?.map((clip: any) => ({
          id: clip.id,
          videoUploadId: clip.video_upload_id || clip.videoUploadId,
          startTime: clip.start_time ?? clip.startTime,
          endTime: clip.end_time ?? clip.endTime,
          duration: clip.duration,
          title: clip.title || clip.topic,
          transcriptText: clip.transcript_text || clip.transcriptText,
          viralityScore: clip.virality_score ?? clip.viralityScore ?? clip.quality_score,
          qualityScore: clip.quality_score ?? clip.qualityScore,
          engagementPotential: clip.engagement_potential ?? clip.engagementPotential,
          selectionReason: clip.selection_reason || clip.selectionReason || clip.metadata?.reason,
          suggestedCaption: clip.suggested_caption || clip.suggestedCaption,
          format: clip.format,
          width: clip.width,
          height: clip.height,
          faceCropApplied: clip.face_crop_applied ?? clip.faceCropApplied,
          faceCropCenter: clip.face_crop_center || clip.faceCropCenter,
          hasCaptions: clip.has_captions ?? clip.hasCaptions,
          captionsBurnedIn: clip.captions_burned_in ?? clip.captionsBurnedIn ?? true,
          captionUrl: clip.caption_url || clip.captionUrl,
          captionStyle: clip.caption_style || clip.captionStyle || 'modern',
          captionPosition: clip.caption_position || clip.captionPosition || 'bottom',
          srtPath: clip.srt_path || clip.srtPath,
          thumbnailUrl: clip.thumbnail_url || clip.thumbnailUrl,
          exports: clip.exports?.map((exp: any) => ({
            format: exp.format,
            quality: exp.quality,
            url: exp.url || exp.storage_path,
            storagePath: exp.storage_path || exp.storagePath,
          })) || [],
          status: clip.status,
          sortOrder: clip.sort_order ?? clip.sortOrder ?? 0,
          isSelected: clip.is_selected ?? clip.isSelected ?? true,
          createdAt: clip.created_at || clip.createdAt,
          // Split-screen variant
          splitScreenUrl: clip.split_screen_url || clip.splitScreenUrl,
          splitScreenLayout: clip.split_screen_layout || clip.splitScreenLayout,
          // Template-aware segment metadata (from top-level columns or nested metadata)
          segmentMetadata: (clip.suggested_segment_id || clip.metadata?.suggested_segment_id) ? {
            suggestedSegmentId: clip.suggested_segment_id || clip.metadata?.suggested_segment_id,
            segmentConfidence: clip.segment_confidence ?? clip.metadata?.segment_confidence,
            segmentReasoning: clip.segment_reasoning || clip.metadata?.segment_reasoning,
            alternativeSegments: clip.alternative_segments || clip.metadata?.alternative_segments,
          } : undefined,
        })),
        carousel: rawData.carousel ? {
          id: rawData.carousel.id,
          userId: rawData.carousel.user_id,
          generationRequestId: rawData.carousel.generation_request_id,
          contentId: rawData.carousel.content_id,
          slideCount: rawData.carousel.slide_count,
          // New API uses designPreset, fallback to background_type for backwards compat
          designPreset: rawData.carousel.design_preset || rawData.carousel.background_type || 'default',
          backgroundType: rawData.carousel.background_type, // Keep for backwards compat
          slides: (rawData.carousel.slides || []).map((s: any) => ({
            ...s,
            template: s.template || s.slideType, // Map old slideType to new template
            backgroundUrl: s.backgroundUrl || s.background_url, // snake_case from DB
          })),
          qualityScore: rawData.carousel.quality_score,
          createdAt: rawData.carousel.created_at,
        } : undefined,
        // Kit-level psychological aggregation. Null/undefined when audit
        // hasn't run; Partial when in-progress; full PsychologicalScorecard
        // when complete. UI renders content kit regardless of state.
        kitScorecard: rawData.kit_scorecard ?? rawData.kitScorecard ?? null,
        signatureMethod: rawData.signature_method ?? rawData.signatureMethod,
        leadMagnet: rawData.lead_magnet ?? rawData.leadMagnet,
      };

      return {
        ...response.data,
        data: transformedData,
      } as ApiResponse<GenerationRequestDetailWithBreakdown>;
    },

    listRequests: async (params?: { limit?: number; offset?: number; voice_id?: string }) => {
      const response = await apiClient.get<ApiResponse<any[]>>('/generate', { params });

      // Transform snake_case to camelCase for frontend consumption
      const transformedData = response.data.data?.map((item: any) => ({
        id: item.id,
        userId: item.user_id,
        inputType: item.input_type || 'text',
        inputText: item.input_text,
        inputVideoPath: item.input_video_path,
        inputAudioPath: item.input_audio_path,
        knowledgeBaseId: item.knowledge_base_id,
        voiceId: item.voice_id,
        platforms: item.platforms || [],
        tone: item.tone,
        additionalInstructions: item.additional_instructions,
        status: item.status,
        results: item.results,
        generatedTitle: item.generated_title,
        createdAt: item.created_at,
        completedAt: item.completed_at,
        errorMessage: item.error_message,
      })) || [];

      return {
        ...response.data,
        data: transformedData,
      } as ApiResponse<GenerationRequest[]>;
    },

    /** Delete a generation request and all associated content */
    deleteRequest: async (id: string) => {
      const response = await apiClient.delete<ApiResponse<{ message: string }>>(
        `/generate/${id}`,
        { timeout: DELETE_TIMEOUT }
      );
      return response.data;
    },

    provideFeedback: async (
      contentId: string,
      feedback: 'good' | 'bad' | 'neutral'
    ) => {
      const response = await apiClient.post(
        `/generate/feedback/${contentId}`,
        { feedback }
      );
      return response.data;
    },

    /** Generate content from a video URL (YouTube/Instagram) */
    generateFromUrl: async (
      url: string,
      platforms: string[],
      carouselBackground?: { type: string; preset?: string }
    ) => {
      const response = await apiClient.post<ApiResponse<GenerationRequest>>(
        '/generate/from-url',
        {
          url,
          platforms,
          carousel_background: carouselBackground,
        },
        { timeout: 180000 } // 3 min timeout for transcript extraction + generation
      );
      return response.data;
    },
  },

  // -------- KNOWLEDGE BASE --------
  kb: {
    list: async () => {
      const response =
        await apiClient.get<ApiResponse<KnowledgeBase[]>>('/kb');
      return response.data;
    },

    get: async (id: string) => {
      const response = await apiClient.get<ApiResponse<KnowledgeBase>>(
        `/kb/${id}`
      );
      return response.data;
    },

    advisor: async () => {
      const response = await apiClient.get<ApiResponse<AdvisorResponse>>('/kb/advisor');
      return response.data;
    },

    create: async (name: string, isDefault?: boolean) => {
      const response = await apiClient.post<ApiResponse<KnowledgeBase>>(
        '/kb',
        { name, is_default: isDefault }
      );
      return response.data;
    },

    delete: async (id: string) => {
      const response = await apiClient.delete<ApiResponse>(`/kb/${id}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data;
    },

    /**
     * Get unified content for a knowledge base
     * Returns all content items (files, paste, voice, social) with stats
     */
    getContent: async (kbId: string) => {
      const response = await apiClient.get<ApiResponse<UnifiedContentResponse>>(
        `/kb/${kbId}/content`
      );
      return response.data;
    },

    /** Chat with your KB content (returns SSE stream) */
    chat: async (kbId: string, query: string, conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = []) => {
      const response = await apiClient.post(`/kb/${kbId}/chat`, { query, conversationHistory }, {
        responseType: 'text',
        timeout: 60000,
        headers: { Accept: 'text/event-stream' },
        transformResponse: [(data: string) => data],
      });
      return response.data as string;
    },
  },

  // -------- FILE UPLOADS --------
  files: {
    upload: async (kbId: string, file: File, onProgress?: (progress: number) => void) => {
      const formData = new FormData();
      formData.append('file', file);

      console.log('[api-client] Starting file upload to KB:', kbId);
      try {
        const response = await apiClient.post(
          `/files/upload?kbId=${kbId}`,
          formData,
          {
            headers: {
              'Content-Type': 'multipart/form-data',
            },
            timeout: 300000, // 5 minutes for large file uploads
            onUploadProgress: (progressEvent) => {
              if (onProgress && progressEvent.total) {
                const percentCompleted = Math.round(
                  (progressEvent.loaded * 100) / progressEvent.total
                );
                console.log('[api-client] Upload progress:', percentCompleted);
                onProgress(percentCompleted);
              }
            },
          }
        );
        console.log('[api-client] Upload response received:', response.status, response.data);
        return response.data;
      } catch (error) {
        console.error('[api-client] Upload error:', error);
        throw error;
      }
    },

    list: async (kbId: string) => {
      const response = await apiClient.get(`/files?kbId=${kbId}`);
      return response.data;
    },

    delete: async (fileId: string) => {
      const response = await apiClient.delete(`/files/${fileId}`);
      return response.data;
    },
  },

  // -------- SOCIAL INTEGRATIONS --------
  social: {
    getStatus: async (): Promise<SocialStatusResponse> => {
      const response = await apiClient.get<SocialStatusResponse>('/social/status');
      return response.data;
    },

    connect: async (platform: string) => {
      const response = await apiClient.get(`/social/connect/${platform}`);
      return response.data;
    },

    disconnect: async (platform: string) => {
      const response = await apiClient.post(
        `/social/disconnect/${platform}`
      );
      return response.data;
    },

    callback: async (
      platform: string,
      code: string,
      state: string
    ) => {
      const response = await apiClient.get(
        `/social/callback/${platform}`,
        {
          params: { code, state },
        }
      );
      return response.data;
    },

    /** Start a Google sync job (syncs YouTube, Calendar, Contacts, Drive, Photos) */
    syncGoogle: async (options?: {
      knowledgeBaseId?: string;
      syncOptions?: {
        youtube?: boolean;
        calendar?: boolean;
        contacts?: boolean;
        drive?: boolean;
        photos?: boolean;
      };
    }) => {
      const response = await apiClient.post('/social/google/sync', options || {});
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          platform: 'google';
          message?: string;
        };
      };
    },

    /** Check Google sync job status */
    getGoogleSyncStatus: async (jobId: string) => {
      const response = await apiClient.get(`/social/google/sync/${jobId}`);
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          platform: 'google';
          contentCount?: number;
          chunksCreated?: number;
          message?: string;
        };
      };
    },

    /**
     * Start the Gmail OAuth round-trip. `returnTo` tells the backend which
     * page to land on after Google redirects back; the backend appends
     * `?gmail=connected` or `?gmail=error` to that page.
     */
    connectGmail: async (returnTo: GmailReturnTo) => {
      const response = await apiClient.get<{ success: boolean; data: { authUrl: string; platform: 'gmail' } }>(
        '/social/connect/gmail',
        { params: { return_to: returnTo } },
      );
      return response.data;
    },

    /** Paid users only (backend returns 402 otherwise, 429 within an hour). */
    syncGmail: async () => {
      const response = await apiClient.post<{ success: boolean; data: { jobId: string } }>('/social/gmail/sync');
      return response.data;
    },

    getGmailSyncStatus: async (jobId: string) => {
      const response = await apiClient.get<{ success: boolean; data: GmailActiveJob }>(`/social/gmail/sync/${jobId}`);
      return response.data;
    },

    /**
     * Ask to be let into the Gmail beta. The backend emails the admin; the
     * user hears back by email once the allowlist and GCP test user are set.
     */
    requestGmailAccess: async () => {
      const response = await apiClient.post<{ success: boolean; data: { requested: true; alreadyAllowed: boolean } }>(
        '/social/gmail/request-access',
      );
      return response.data;
    },

    /** Hide the Connect Gmail nudge on the Create page permanently. */
    dismissGmailNudge: async () => {
      const response = await apiClient.post<{ success: boolean; data: { dismissed: true } }>('/social/gmail/nudge-dismiss');
      return response.data;
    },

    /** Start an Instagram sync job (imports latest posts) */
    syncInstagram: async (options?: { max_posts?: number; knowledgeBaseId?: string }) => {
      const response = await apiClient.post('/social/instagram/sync', options || { max_posts: 50 });
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          platform: 'instagram';
          message?: string;
        };
      };
    },

    /** Check Instagram sync job status */
    getInstagramSyncStatus: async (jobId: string) => {
      const response = await apiClient.get(`/social/instagram/sync/${jobId}`);
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          platform: 'instagram';
          postsImported?: number;
          totalPosts?: number;
          message?: string;
        };
      };
    },

    /** Get voice integration assignments */
    getVoiceAssignments: async () => {
      const response = await apiClient.get('/social/voice-assignments');
      return response.data as {
        success: boolean;
        data: Array<{ integrationId: string; voiceId: string | null }>;
      };
    },

    /** Assign an integration to a voice (null voiceId = shared) */
    assignToVoice: async (integrationId: string, voiceId: string | null) => {
      const response = await apiClient.post('/social/voice-assignments', {
        integration_id: integrationId,
        voice_id: voiceId,
      });
      return response.data as { success: boolean };
    },

    /** Remove a voice integration assignment */
    removeFromVoice: async (integrationId: string, voiceId: string | null) => {
      const response = await apiClient.delete('/social/voice-assignments', {
        data: {
          integration_id: integrationId,
          voice_id: voiceId,
        },
      });
      return response.data as { success: boolean };
    },

    /** Get integrations available for a specific voice */
    getVoiceIntegrations: async (voiceId: string) => {
      const response = await apiClient.get(`/social/voice/${voiceId}/integrations`);
      return response.data as {
        success: boolean;
        data: Array<{
          id: string;
          platform: string;
          platformUsername?: string;
          status: string;
          lastSyncAt?: string;
          createdAt: string;
        }>;
      };
    },
  },

  // -------- USER PROFILE --------
  profile: {
    get: async () => {
      const response = await apiClient.get('/profile');
      return response.data;
    },

    update: async (data: {
      name?: string;
      avatar?: string;
      bio?: string;
    }) => {
      const response = await apiClient.patch('/profile', data);
      return response.data;
    },

    updatePreferences: async (partial: Partial<import('@/types').UserPreferences>) => {
      const response = await apiClient.patch('/me/preferences', partial);
      return response.data as {
        success: boolean;
        data?: { preferences: import('@/types').UserPreferences };
      };
    },
  },

  me: {
    getSetupProgress: async () => {
      const response = await apiClient.get('/me/setup-progress');
      return response.data as {
        success: boolean;
        data?: {
          generatedFirstKit: boolean;
          connectedSocial: boolean;
          scheduledFirstPost: boolean;
          recordedTeleprompter: boolean;
        };
      };
    },
  },

  // -------- VOICE STATUS --------
  voice: {
    /** Phrases, never-use words and format rules the user approved. */
    getRules: async () => {
      const response = await apiClient.get('/voice/rules');
      return response.data as { success: boolean; data?: VoiceRules };
    },

    saveRules: async (rules: VoiceRules) => {
      const response = await apiClient.put('/voice/rules', rules);
      return response.data as { success: boolean; data?: VoiceRules };
    },

    /** Suggested rules from Claude profile text, or the latest Fill from Claude entry when omitted. */
    suggestRules: async (text?: string) => {
      const response = await apiClient.post('/voice/rules/suggest', text ? { text } : {});
      return response.data as { success: boolean; data?: VoiceRuleSuggestions };
    },

    getStatus: async () => {
      const response = await apiClient.get('/voice/status');
      return response.data as {
        success: boolean;
        data?: {
          hasVoiceProfile: boolean;
          contentCount: number;
          lastUpdated?: string;
        };
      };
    },

    refreshProfile: async () => {
      const response = await apiClient.post('/voice/profile/refresh');
      return response.data as {
        success: boolean;
        message?: string;
      };
    },

    getStrength: async () => {
      const response = await apiClient.get('/voice/strength');
      return response.data as {
        success: boolean;
        data?: {
          overallStrength: number;
          waveformData: number[];
          profileCompleteness: {
            samplesAnalyzed: number;
            signaturePhrasesFound: number;
            toneMarkersFound: number;
            sourceDiversity: number;
          };
          recentPerformance: {
            avgVoiceScore: number;
            avgEmbeddingSimilarity: number;
            generationCount: number;
          };
          dimensionBreakdown: {
            signaturePresence: number;
            avoidAbsence: number;
            styleAlignment: number;
            aiBlacklistAbsence: number;
            embeddingSimilarity: number | null;
          };
        };
      };
    },
  },

  // -------- KB CONTENT (PASTE, VOICE, MBOX, SOCIAL) --------
  kbContent: {
    paste: async (data: {
      text: string;
      title?: string;
      sourceType: 'writing_sample' | 'social_post' | 'email' | 'text' | 'claude_profile';
      knowledgeBaseId?: string;
      metadata?: Record<string, unknown>;
    }) => {
      const response = await apiClient.post('/kb/content/paste', data);
      return response.data;
    },

    /** Bulk link paste (FUL-34): video links queue background transcript
     *  ingest, everything else is scraped as an article. Responds 202 with an
     *  accepted/rejected report; ingest itself runs server-side in the
     *  background. Route is /content/links/batch inside the /kb/content
     *  mount, hence the doubled segment. */
    ingestLinkBatch: async (data: { urls: string[]; knowledgeBaseId?: string }) => {
      const response = await apiClient.post('/kb/content/content/links/batch', data);
      return response.data as {
        success: boolean;
        accepted: {
          videos: Array<{ url: string; uploadId: string; alreadyExisted: boolean }>;
          articles: string[];
        };
        rejected: Array<{ url: string; reason: string }>;
      };
    },

    pasteBulk: async (data: {
      items: Array<{
        text: string;
        title?: string;
        sourceType: 'writing_sample' | 'social_post' | 'email' | 'text';
        metadata?: Record<string, unknown>;
      }>;
      knowledgeBaseId?: string;
    }) => {
      const response = await apiClient.post('/kb/content/paste/bulk', data);
      return response.data;
    },

    deleteContent: async (contentId: string) => {
      const response = await apiClient.delete(`/kb/content/${contentId}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data;
    },

    getTypes: async () => {
      const response = await apiClient.get('/kb/content/types');
      return response.data;
    },

    // -------- VOICE RECORDING --------
    /** Transcribe audio only (returns text, no ingestion) */
    transcribeVoice: async (audioBlob: Blob) => {
      const formData = new FormData();
      // Match the filename extension to the blob's container. Safari records
      // audio/mp4, others audio/webm; a fixed .webm name would mislead the
      // backend's extension fallback (FUL-26) for Safari clips.
      const ext = audioBlob.type.includes('mp4') ? 'mp4' : 'webm';
      formData.append('audio', audioBlob, `recording.${ext}`);

      const response = await apiClient.post('/kb/content/voice/transcribe', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60000, // 60 seconds for transcription
      });
      return response.data as { success: boolean; text: string; duration?: number };
    },

    /** Transcribe and ingest voice content into KB */
    ingestVoice: async (data: {
      audioBlob: Blob;
      title?: string;
      knowledgeBaseId?: string;
      /** Preserve the real filename for uploaded audio files — the backend
       *  falls back to extension matching when the MIME type is odd (FUL-26). */
      fileName?: string;
    }) => {
      const formData = new FormData();
      formData.append('audio', data.audioBlob, data.fileName || 'recording.webm');
      if (data.title) formData.append('title', data.title);
      if (data.knowledgeBaseId) formData.append('knowledgeBaseId', data.knowledgeBaseId);

      const response = await apiClient.post('/kb/content/voice', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        // 10 min: covers uploading a 100MB file on slow connections + Whisper
        // transcription of long recordings (was 2 min, sized for short mic clips).
        timeout: 600000,
      });
      return response.data as {
        success: boolean;
        contentId: string;
        transcription: string;
        chunksCreated: number;
        embeddingsCreated: number;
      };
    },

    // -------- MBOX EMAIL IMPORT --------
    /** Upload and ingest MBOX email archive (legacy - uploads raw file) */
    uploadMbox: async (
      mboxFile: File,
      options?: {
        userEmail?: string;
        knowledgeBaseId?: string;
      },
      onProgress?: (progress: number) => void
    ) => {
      const formData = new FormData();
      formData.append('mbox', mboxFile);
      if (options?.userEmail) formData.append('userEmail', options.userEmail);
      if (options?.knowledgeBaseId) formData.append('knowledgeBaseId', options.knowledgeBaseId);

      const response = await apiClient.post('/kb/content/mbox', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 600000, // 10 minutes for large mbox files
        onUploadProgress: (progressEvent) => {
          if (onProgress && progressEvent.total) {
            const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
            onProgress(percentCompleted);
          }
        },
      });
      return response.data as {
        success: boolean;
        contentId: string;
        emailsParsed: number;
        emailsIngested: number;
        chunksCreated: number;
        embeddingsCreated: number;
        skippedEmails: number;
        parseErrors: number;
      };
    },

    /** Ingest pre-parsed emails (client-side parsing for large files) */
    ingestParsedEmails: async (data: {
      emails: Array<{
        messageId: string;
        from: string;
        to: string;
        subject: string;
        date: string;
        textContent: string;
        contentHash: string;
      }>;
      knowledgeBaseId?: string;
      fileName?: string;
      parseStats?: {
        totalEmailsFound: number;
        emailsParsed: number;
        emailsFiltered: number;
        parseErrors: number;
      };
      onBatchProgress?: (batchNum: number, totalBatches: number) => void;
    }) => {
      const { emails, knowledgeBaseId, fileName, parseStats, onBatchProgress } = data;

      // Split into batches of 10 emails to stay under server chunk limits
      // Large emails with long threads can produce 100+ chunks each
      // Server caps at 2000 chunks per request to prevent timeouts
      const BATCH_SIZE = 10;
      const batches: typeof emails[] = [];
      for (let i = 0; i < emails.length; i += BATCH_SIZE) {
        batches.push(emails.slice(i, i + BATCH_SIZE));
      }

      console.log(`[Email Upload] Splitting ${emails.length} emails into ${batches.length} batches of ${BATCH_SIZE}`);

      // Upload each batch and accumulate results
      let totalIngested = 0;
      let totalDuplicate = 0;
      let totalChunks = 0;
      let totalEmbeddings = 0;
      let contentId = '';
      let batchesCompleted = 0;
      let lastError: Error | null = null;

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`[Email Upload] Uploading batch ${i + 1}/${batches.length} (${batch.length} emails)`);

        if (onBatchProgress) {
          onBatchProgress(i + 1, batches.length);
        }

        try {
          const response = await apiClient.post('/kb/content/emails/batch', {
            emails: batch,
            knowledgeBaseId,
            fileName: i === 0 ? fileName : `${fileName} (batch ${i + 1})`,
            parseStats: i === 0 ? parseStats : undefined, // Only include stats on first batch
          }, {
            timeout: 30000, // Processing is async now - this just queues the batch
          });

          const result = response.data;
          totalIngested += result.emailsIngested || 0;
          totalDuplicate += result.emailsDuplicate || 0;
          totalChunks += result.chunksCreated || 0;
          totalEmbeddings += result.embeddingsCreated || 0;
          if (!contentId && result.contentId) {
            contentId = result.contentId;
          }
          batchesCompleted++;

          console.log(`[Email Upload] Batch ${i + 1} complete: ${result.emailsIngested} ingested, ${result.chunksCreated} chunks`);
        } catch (err) {
          console.error(`[Email Upload] Batch ${i + 1} failed:`, err);
          lastError = err instanceof Error ? err : new Error(String(err));

          // If we've completed at least half the batches, continue and return partial success
          // Otherwise, if this is an early failure, throw the error
          if (batchesCompleted < batches.length / 2) {
            throw lastError;
          }
          // Break out of loop but don't throw - we'll return partial success
          console.log(`[Email Upload] Partial success: ${batchesCompleted}/${batches.length} batches completed`);
          break;
        }
      }

      // Return results (even if partial)
      const isPartial = batchesCompleted < batches.length;
      return {
        success: true,
        partial: isPartial,
        contentId,
        emailsIngested: totalIngested,
        emailsDuplicate: totalDuplicate,
        chunksCreated: totalChunks,
        embeddingsCreated: totalEmbeddings,
        batchesCompleted,
        totalBatches: batches.length,
      };
    },

    // -------- SOCIAL MEDIA IMPORT --------
    /** Get available social platforms for import */
    getSocialPlatforms: async () => {
      const response = await apiClient.get('/kb/content/social/platforms');
      return response.data as {
        success: boolean;
        platforms: Array<{
          id: string;
          name: string;
          description: string;
          requiresUrl: boolean;
        }>;
      };
    },

    /** Start a social media import job */
    startSocialImport: async (data: {
      platform: 'youtube' | 'instagram' | 'blog';
      url: string;
      knowledgeBaseId?: string;
      useForVoiceMatching?: boolean; // Include in voice matching (default true for user's own content)
    }) => {
      const response = await apiClient.post('/kb/content/social/import', data, {
        timeout: 30000, // Just starts the job, doesn't wait
      });
      return response.data as {
        success: boolean;
        jobId: string;
        status: 'pending' | 'processing' | 'completed' | 'failed';
        platform: string;
        message?: string;
      };
    },

    /** Check social import job status */
    getSocialImportStatus: async (jobId: string) => {
      const response = await apiClient.get(`/kb/content/social/import/${jobId}`);
      return response.data as {
        success: boolean;
        job: {
          jobId: string;
          status: 'pending' | 'processing' | 'completed' | 'failed';
          platform: string;
          contentCount?: number;
          message?: string;
        } | null;
      };
    },

    /** Stockpile a YouTube channel's videos as saved rows to clip later */
    startChannelStockpile: async (data: { url: string; knowledgeBaseId?: string; ownership?: 'self' | 'third_party' }) => {
      const response = await apiClient.post('/kb/content/channel/stockpile', data, {
        timeout: 30000, // enumerates the channel, no media download
      });
      return response.data as {
        success: boolean;
        savedCount: number;
        skippedCount: number;
        videos: Array<{ uploadId: string; sourceUrl: string; title: string }>;
      };
    },

    /** List the caller's stockpiled (saved) videos */
    listSavedVideos: async () => {
      const response = await apiClient.get('/kb/content/videos/saved');
      return response.data as {
        success: boolean;
        videos: Array<{ uploadId: string; sourceUrl: string; title: string; createdAt: string }>;
      };
    },

    /**
     * Remove a video from both the voice and content KB namespaces.
     * Calls DELETE /kb/content/video/:uploadId (auth-scoped to the owner).
     */
    removeVideoSource: async (uploadId: string): Promise<{ success: boolean }> => {
      const response = await apiClient.delete(`/kb/content/video/${uploadId}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data as { success: boolean };
    },
  },

  // -------- IMAGE GENERATION --------
  images: {
    generateBlogHeader: async (
      sourceContent: string,
      options?: ImageGenerationOptions,
      blogContent?: string
    ) => {
      const response = await apiClient.post<ApiResponse<{ image: GeneratedImage }>>(
        '/images/blog-header',
        { sourceContent, options, blogContent },
        { timeout: 60000 } // 60 seconds for image generation
      );
      return response.data;
    },

    uploadBackground: async (image: File, contentId?: string) => {
      const formData = new FormData();
      formData.append('image', image);
      if (contentId) {
        formData.append('contentId', contentId);
      }

      const response = await apiClient.post<
        ApiResponse<{ background: { publicUrl: string; processed: boolean } }>
      >('/images/background/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 30000,
      });
      return response.data;
    },

    getBackgroundPresets: async () => {
      const response = await apiClient.get<
        ApiResponse<{ presets: BackgroundPreset[] }>
      >('/images/backgrounds/presets');
      return response.data;
    },

    deleteCarousel: async (contentId: string) => {
      const response = await apiClient.delete<ApiResponse>(
        `/images/carousel/${contentId}`,
        { timeout: DELETE_TIMEOUT }
      );
      return response.data;
    },

    getHealth: async () => {
      const response = await apiClient.get<
        ApiResponse<{
          status: string;
          services: {
            blogHeader: string;
            carousel: string;
            aiBackground: string;
            presets: string;
            upload: string;
          };
        }>
      >('/images/health');
      return response.data;
    },

    // Saved carousel photos (persisted, per-user, surfaced in every kit's PhotoPicker).
    saveCarouselPhoto: async (image: File) => {
      const formData = new FormData();
      formData.append('image', image);
      const response = await apiClient.post<ApiResponse<{ photo: { id: string; url: string } }>>(
        '/images/carousel-photos',
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 30000 },
      );
      return response.data;
    },

    listCarouselPhotos: async () => {
      const response = await apiClient.get<ApiResponse<{ photos: CarouselPhoto[] }>>(
        '/images/carousel-photos',
      );
      return response.data;
    },

    hideCarouselPhoto: async (id: string) => {
      await apiClient.delete(`/images/carousel-photos/${id}`);
    },
  },

  // -------- CREATOR MONITORING & REPURPOSING --------
  creators: {
    /** Follow a new creator */
    follow: async (data: {
      platform: 'youtube' | 'instagram';
      creatorUrl: string;
      pollingIntervalSeconds?: number;
      automationEnabled?: boolean;
    }) => {
      const response = await apiClient.post('/creators/follow', data, { timeout: FOLLOW_TIMEOUT });
      return response.data as {
        success: boolean;
        creator: MonitoredCreator;
        initialContentCount: number;
        error?: string;
      };
    },

    /**
     * Put one video someone else made on the user's Radar (Create box "Not me -
     * write my take"). Returns as soon as the video info is read; reuses the
     * existing Radar row when the user already has this video.
     */
    contentFromUrl: async (url: string) => {
      const response = await apiClient.post('/creators/content/from-url', { url });
      return response.data as {
        success: boolean;
        data: {
          contentId: string;
          title: string | null;
          thumbnailUrl: string | null;
          durationSeconds: number | null;
          platform: 'youtube' | 'instagram';
          reused: boolean;
        };
      };
    },

    /** Unfollow a creator */
    unfollow: async (creatorId: string) => {
      const response = await apiClient.delete(`/creators/${creatorId}`);
      return response.data as { success: boolean };
    },

    /** Get all followed creators */
    list: async () => {
      const response = await apiClient.get('/creators');
      return response.data as {
        success: boolean;
        creators: MonitoredCreator[];
        count: number;
      };
    },

    /** Get a single creator */
    get: async (creatorId: string) => {
      const response = await apiClient.get(`/creators/${creatorId}`);
      return response.data as {
        success: boolean;
        creator: MonitoredCreator;
      };
    },

    /** Update creator settings */
    update: async (creatorId: string, data: {
      automationEnabled?: boolean;
      pollingIntervalSeconds?: number;
    }) => {
      const response = await apiClient.patch(`/creators/${creatorId}`, data);
      return response.data as {
        success: boolean;
        creator: MonitoredCreator;
      };
    },

    /** Get content history for a creator */
    getContent: async (creatorId: string, limit?: number) => {
      const response = await apiClient.get(`/creators/${creatorId}/content`, {
        params: { limit },
      });
      return response.data as {
        success: boolean;
        content: ContentHistoryEntry[];
        count: number;
      };
    },

    /** Manually trigger poll for a creator */
    poll: async (creatorId: string) => {
      const response = await apiClient.post(`/creators/${creatorId}/poll`, undefined, { timeout: 60000 });
      return response.data as {
        success: boolean;
        newContentCount: number;
        entries: ContentHistoryEntry[];
      };
    },


    /**
     * Recent content across ALL followed creators in one request.
     * Replaces the per-creator getContent() fan-out the radar feed used to
     * do — Sentry flagged that as N+1 (ECHO-ME-FRONTEND-3C).
     */
    getFeed: async (limit?: number) => {
      const response = await apiClient.get('/creators/content/feed', {
        params: { limit },
      });
      return response.data as {
        success: boolean;
        content: ContentHistoryEntry[];
        count: number;
      };
    },

    /** Get new content across all followed creators */
    getNewContent: async (limit?: number) => {
      const response = await apiClient.get('/creators/content/new', {
        params: { limit },
      });
      return response.data as {
        success: boolean;
        content: ContentHistoryEntry[];
        count: number;
      };
    },

    /** Mark content as reviewed */
    markReviewed: async (contentId: string) => {
      const response = await apiClient.post(`/creators/content/${contentId}/reviewed`);
      return response.data as { success: boolean };
    },

    /** Get pending content for repurposing */
    getPendingRepurpose: async (limit?: number) => {
      const response = await apiClient.get('/creators/repurpose/pending', {
        params: { limit },
      });
      return response.data as {
        success: boolean;
        content: ContentHistoryEntry[];
        count: number;
      };
    },

    /** Repurpose content */
    repurpose: async (contentId: string, data: {
      platforms: string[];
      knowledgeBaseId?: string;
      /** Teams: write the take as this voice (its KB and profile). */
      voiceId?: string;
      tone?: string;
      additionalInstructions?: string;
      focusOnIdeas?: string[];
      differentiationAngle?: string;
      /** Carousel template preset (legacy — backend defaults to 'branded-overlay' when omitted) */
      designPreset?: 'auto' | 'branded-overlay' | 'tweet-style' | 'text-box';
      /** For custom background image uploads */
      carouselBackground?: {
        type: 'preset' | 'ai' | 'image';
        presetId?: string;
        imageUrl?: string;
      };
    }) => {
      const response = await apiClient.post(`/creators/repurpose/${contentId}`, data, {
        timeout: GENERATION_TIMEOUT,
      });
      return response.data as {
        success: boolean;
        result: RepurposeResult;
      };
    },

    /** Generate AI suggestions for repurposing */
    getSuggestions: async (contentId: string) => {
      const response = await apiClient.post(`/creators/repurpose/${contentId}/suggestions`);
      return response.data as {
        success: boolean;
        suggestions: RepurposeSuggestion[];
        count: number;
      };
    },

    /** Get user's repurpose suggestions */
    getUserSuggestions: async (status?: 'suggested' | 'accepted' | 'rejected' | 'completed') => {
      const response = await apiClient.get('/creators/suggestions', {
        params: { status },
      });
      return response.data as {
        success: boolean;
        suggestions: RepurposeSuggestion[];
        count: number;
      };
    },

    /** Accept suggestion and generate */
    acceptSuggestion: async (suggestionId: string, knowledgeBaseId?: string) => {
      const response = await apiClient.post(`/creators/suggestions/${suggestionId}/accept`, {
        knowledgeBaseId,
      }, { timeout: GENERATION_TIMEOUT });
      return response.data as {
        success: boolean;
        result: RepurposeResult;
      };
    },

    /** Extract transcript for content */
    extractTranscript: async (contentId: string) => {
      const response = await apiClient.post(`/creators/content/${contentId}/extract`, {}, {
        timeout: TRANSCRIPTION_TIMEOUT, // Transcription can take 1-3 minutes
      });
      return response.data as {
        success: boolean;
        content: ContentHistoryEntry;
      };
    },

    /** Generate AI summary for content */
    generateSummary: async (contentId: string) => {
      const response = await apiClient.post(`/creators/content/${contentId}/summarize`);
      return response.data as {
        success: boolean;
        summary: {
          summary: string;
          keyIdea: string;
          potentialAngles: string[];
        };
        content: ContentHistoryEntry;
      };
    },

    /** Get notification preferences */
    getNotificationPreferences: async () => {
      const response = await apiClient.get('/creators/notifications/preferences');
      return response.data as {
        success: boolean;
        preferences: NotificationPreferences;
      };
    },

    /** Update notification preferences */
    updateNotificationPreferences: async (updates: Partial<NotificationPreferences>) => {
      const response = await apiClient.put('/creators/notifications/preferences', updates);
      return response.data as {
        success: boolean;
        preferences: NotificationPreferences;
      };
    },
  },

  // -------- CLIP FINDER --------
  clips: {
    /**
     * Upload a video file or URL for clip extraction
     * Uses direct-to-storage upload for files > 50MB for better reliability
     */
    upload: async (
      data: {
        file?: File;
        sourceType?: 'upload' | 'youtube' | 'instagram' | 'url' | 'loom' | 'zoom';
        sourceUrl?: string;
        zoomPassword?: string;
        knowledgeBaseId?: string;
        title?: string;
        ownership?: 'self' | 'third_party';
      },
      onProgress?: (progress: number) => void,
      onStage?: (stage: 'compressing' | 'uploading') => void
    ) => {
      // For URL imports or no file, use regular endpoint
      if (!data.file || data.sourceType !== 'upload') {
        const formData = new FormData();
        if (data.file) {
          formData.append('video', data.file);
        }
        if (data.sourceType) formData.append('sourceType', data.sourceType);
        if (data.sourceUrl) formData.append('sourceUrl', data.sourceUrl);
        if (data.zoomPassword) formData.append('zoomPassword', data.zoomPassword);
        if (data.knowledgeBaseId) formData.append('knowledgeBaseId', data.knowledgeBaseId);
        if (data.title) formData.append('title', data.title);
        if (data.ownership) formData.append('ownership', data.ownership);

        const response = await apiClient.post('/clips/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 300000,
          onUploadProgress: (progressEvent) => {
            if (onProgress && progressEvent.total) {
              const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
              onProgress(percentCompleted);
            }
          },
        });
        return response.data as {
          success: boolean;
          data: {
            upload: VideoUpload;
            message: string;
          };
        };
      }

      // Try R2 direct upload (fast, no encoding wait, resumable multipart)
      // Falls back to legacy Supabase upload if R2 is not configured
      try {
        return await api.clips.uploadViaR2(data.file, {
          knowledgeBaseId: data.knowledgeBaseId,
          title: data.title,
          onStage,
        }, onProgress);
      } catch (r2Err: any) {
        // 503 = R2 not configured, fall through to legacy upload
        if (r2Err?.response?.status !== 503) {
          throw r2Err; // Real error, don't swallow
        }
        console.log('[api-client] R2 not configured, falling back to direct upload');
      }

      // Fallback: for large files (>50MB), use direct upload to Supabase storage
      const LARGE_FILE_THRESHOLD = 50 * 1024 * 1024; // 50MB
      if (data.file.size > LARGE_FILE_THRESHOLD) {
        return api.clips.uploadDirect(data.file, {
          knowledgeBaseId: data.knowledgeBaseId,
          title: data.title,
        }, onProgress);
      }

      // For smaller files, use the regular multer-based upload
      const formData = new FormData();
      formData.append('video', data.file);
      if (data.knowledgeBaseId) formData.append('knowledgeBaseId', data.knowledgeBaseId);
      if (data.title) formData.append('title', data.title);

      const response = await apiClient.post('/clips/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300000, // 5 minutes for video uploads
        onUploadProgress: (progressEvent) => {
          if (onProgress && progressEvent.total) {
            const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total);
            onProgress(percentCompleted);
          }
        },
      });
      return response.data as {
        success: boolean;
        data: {
          upload: VideoUpload;
          message: string;
        };
      };
    },

    /**
     * Direct upload to Supabase storage for large files
     * Uses signed URL to bypass server memory limits
     */
    uploadDirect: async (
      file: File,
      options?: {
        knowledgeBaseId?: string;
        title?: string;
      },
      onProgress?: (progress: number) => void
    ) => {
      // Dynamically import Supabase client to avoid circular deps
      const { supabase } = await import('./supabase');

      // Step 1: Initialize the upload and get signed URL
      console.log('[api-client] Initializing direct upload for large file:', {
        filename: file.name,
        size: file.size,
        type: file.type,
      });

      const initResponse = await apiClient.post('/clips/upload/init', {
        filename: file.name,
        mimeType: file.type || 'video/mp4',
        fileSizeBytes: file.size,
        knowledgeBaseId: options?.knowledgeBaseId,
        title: options?.title,
      });

      if (!initResponse.data.success || !initResponse.data.data) {
        throw new Error('Failed to initialize upload');
      }

      const { uploadId, storagePath, token } = initResponse.data.data;
      console.log('[api-client] Got signed URL for upload:', uploadId);

      // Step 2: Upload via TUS resumable protocol (handles chunking, retry, resume)
      console.log('[api-client] Uploading to Supabase storage via TUS...');
      if (onProgress) onProgress(5); // Starting upload

      const { Upload } = await import('tus-js-client');
      const { supabaseUrl, supabaseAnonKey } = await import('./supabase');

      await new Promise<void>((resolve, reject) => {
        const upload = new Upload(file, {
          // Signed-upload endpoint: the backend's upload token authorizes this
          // one object path, so no user session (or anon fallback) is needed
          // and storage RLS can stay locked down.
          endpoint: `${supabaseUrl}/storage/v1/upload/resumable/sign`,
          retryDelays: [0, 1000, 3000, 5000],
          headers: {
            'x-signature': token,
            apikey: supabaseAnonKey,
            'x-upsert': 'true',
          },
          // Each init issues a new path + token, so only resume an upload to
          // this exact path.
          fingerprint: async (f: File) => ['tus-sb-signed', storagePath, f.size, f.lastModified].join('-'),
          uploadDataDuringCreation: true,
          removeFingerprintOnSuccess: true,
          metadata: {
            bucketName: 'video-uploads',
            objectName: storagePath,
            contentType: file.type || 'video/mp4',
            cacheControl: '3600',
          },
          chunkSize: 6 * 1024 * 1024, // 6MB chunks (Supabase minimum)
          onError: (error) => {
            console.error('[api-client] TUS upload error:', error);
            reject(new Error(`Upload failed: ${error.message}`));
          },
          onProgress: (bytesUploaded, bytesTotal) => {
            const pct = Math.round((bytesUploaded / bytesTotal) * 100);
            console.log('[api-client] Upload progress:', pct + '%');
            if (onProgress) onProgress(Math.max(5, Math.min(pct, 90)));
          },
          onSuccess: () => {
            console.log('[api-client] TUS upload complete');
            resolve();
          },
        });

        upload.findPreviousUploads().then((previousUploads) => {
          if (previousUploads.length) {
            console.log('[api-client] Resuming previous upload');
            upload.resumeFromPreviousUpload(previousUploads[0]);
          } else {
            upload.start();
          }
        });
      });

      if (onProgress) onProgress(90); // Upload complete

      // Step 3: Complete the upload on our backend
      console.log('[api-client] Completing upload:', uploadId);
      const completeResponse = await apiClient.post(`/clips/upload/${uploadId}/complete`, {
        storagePath,
        fileSizeBytes: file.size,
        mimeType: file.type || 'video/mp4',
        originalFilename: file.name,
      });

      if (!completeResponse.data.success) {
        throw new Error('Failed to complete upload');
      }

      if (onProgress) onProgress(100);

      return completeResponse.data as {
        success: boolean;
        data: {
          upload: VideoUpload;
          message: string;
        };
      };
    },

    /**
     * Upload via R2 direct upload (presigned URL, no encoding wait).
     * Files >100MB use multipart upload with parallel chunks.
     * Processing starts immediately on completion — no transcoding wait.
     */
    uploadViaR2: async (
      originalFile: File,
      options?: {
        knowledgeBaseId?: string;
        title?: string;
        /** When set, the resulting "whole-recording" clip is attached to this
         *  content kit so it appears in that kit's clips list. Used by the
         *  teleprompter so a recording reads against an existing kit's script. */
        parentContentKitId?: string;
        /** Recording duration in seconds. Backend uses this to decide whether
         *  to skip clip-finder (<180s → just one clip, no derived kit). */
        recordingDurationSeconds?: number;
        /** When true, the upload is stored for later clipping rather than
         *  immediately starting the generation pipeline. The backend reads
         *  req.body.saveForLater in r2-init (stored on the row) and r2-complete. */
        saveForLater?: boolean;
        /** Who owns this content. Defaults to 'self'. */
        ownership?: 'self' | 'third_party';
        /** Called when the work moves between shrinking the file in the browser
         *  and sending it. onProgress runs 0..100 for each stage in turn. */
        onStage?: (stage: 'compressing' | 'uploading') => void;
      },
      onProgress?: (progress: number) => void
    ) => {
      const MAX_FILE_SIZE = 5 * 1024 * 1024 * 1024; // 5GB
      let file = originalFile;
      let uploadId = '';

      // Aborted only when the user actually leaves the page (pagehide). The
      // multipart helper, the single-PUT XHR and the compressor all listen to it.
      const abortController = new AbortController();
      let abortNotified = false;
      const notifyAbort = () => {
        if (abortNotified || !uploadId) return;
        abortNotified = true;
        apiClient.post(`/clips/upload/${uploadId}/r2-abort`).catch(() => {});
      };

      const beforeUnloadHandler = (e: BeforeUnloadEvent) => {
        e.preventDefault();
        e.returnValue = 'Video upload in progress. Are you sure you want to leave?';
        return e.returnValue;
      };
      // beforeunload only warns. pagehide fires when the user really leaves,
      // so this is where the backend learns to abort the R2 multipart upload
      // (orphaned parts otherwise accrue storage) and mark the row failed.
      // keepalive lets the request outlive the page. sendBeacon cannot carry
      // the Authorization header, which is why this is a fetch.
      const pageHideHandler = () => {
        abortNotified = true;
        abortController.abort();
        if (!uploadId) return;
        try {
          const token = localStorage.getItem('authToken') || '';
          fetch(`${API_BASE_URL}/clips/upload/${uploadId}/r2-abort`, {
            method: 'POST',
            keepalive: true,
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        } catch {
          // Leaving the page. Nothing else to do.
        }
      };
      // Registered before compression: shrinking is local work that dies with the tab.
      window.addEventListener('beforeunload', beforeUnloadHandler);
      window.addEventListener('pagehide', pageHideHandler);
      const releaseBusy = markBusy();
      // A phone that locks suspends the tab and kills the shrink or upload.
      const releaseScreen = keepScreenOn();

      try {
        // Shrink big phone videos in the browser first. Never throws; falls back to the original.
        const prepared = await prepareVideoForUpload(originalFile, {
          onStart: () => options?.onStage?.('compressing'),
          onProgress,
          signal: abortController.signal,
        });
        file = prepared.file;
        options?.onStage?.('uploading');
        if (onProgress) onProgress(0);

        if (file.size > MAX_FILE_SIZE) {
          const sizeGB = (file.size / (1024 * 1024 * 1024)).toFixed(1);
          throw new Error(prepared.compressed
            ? `This video is still ${sizeGB} GB after shrinking it to 1080p, over the 5 GB upload limit. ` +
              `Trim it into shorter parts, or paste a YouTube link instead.`
            : `This video is ${sizeGB} GB, over the 5 GB upload limit, and this browser couldn't shrink it first. ` +
              `Try again in Chrome or Edge on a computer, or export it at 1080p and upload that.`);
        }

        console.log('[api-client] Initializing R2 upload:', { filename: file.name, size: file.size });

        const initResponse = await apiClient.post('/clips/upload/r2-init', {
          filename: file.name,
          contentType: file.type || 'video/mp4',
          fileSize: file.size,
          knowledgeBaseId: options?.knowledgeBaseId,
          title: options?.title,
          parentContentKitId: options?.parentContentKitId,
          recordingDurationSeconds: options?.recordingDurationSeconds,
          ownership: options?.ownership,
          ...(options?.saveForLater ? { saveForLater: true } : {}),
          clientCompression: {
            compressed: prepared.compressed,
            reason: prepared.reason,
            originalBytes: prepared.originalBytes,
            ms: prepared.ms,
            originalWidth: prepared.original?.width ?? null,
            originalHeight: prepared.original?.height ?? null,
          },
        });

        if (!initResponse.data.success || !initResponse.data.data) {
          throw new Error('Failed to initialize upload');
        }

        const { multipart, presignedUrl, parts, partSize } = initResponse.data.data;
        uploadId = initResponse.data.data.uploadId;
        console.log('[api-client] R2 upload initialized:', { uploadId, multipart });
        if (onProgress) onProgress(5);

        if (multipart && parts) {
          // The helper computes slice offsets from array index, so the parts
          // must be in partNumber order.
          const sortedParts = [...(parts as Array<{ partNumber: number; url: string }>)]
            .sort((a, b) => a.partNumber - b.partNumber);

          // Byte-level progress fires many times per second. The UI gets every
          // tick; the server-side progress row gets one POST per 5% step.
          let lastProgressBucket = 1;
          const completedParts = await uploadFileInParts(file, sortedParts, partSize, {
            concurrency: 4,
            signal: abortController.signal,
            onProgress: (uploadedBytes) => {
              const pct = Math.min(85, Math.round((uploadedBytes / file.size) * 80) + 5);
              if (onProgress) onProgress(pct);
              const bucket = Math.floor(pct / 5);
              if (bucket !== lastProgressBucket) {
                lastProgressBucket = bucket;
                apiClient.post(`/clips/upload/${uploadId}/upload-progress`, {
                  bytesUploaded: uploadedBytes,
                  totalBytes: file.size,
                }).catch(() => {});
              }
            },
          });

          const completeResponse = await apiClient.post(`/clips/upload/${uploadId}/r2-complete`, {
            parts: completedParts,
            ...(options?.saveForLater ? { saveForLater: true } : {}),
          });

          if (!completeResponse.data.success) {
            throw new Error('Failed to complete multipart upload');
          }
        } else if (presignedUrl) {
          // Files under the multipart threshold go up in one PUT. Network
          // errors and timeouts get retried; HTTP status failures (expired
          // presign, bad request) are deterministic and are not.
          const SINGLE_PUT_ATTEMPTS = 3;
          const SINGLE_PUT_TIMEOUT_MS = 15 * 60 * 1000;
          type PutError = Error & { retryable?: boolean };

          const putOnce = () => new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            let settled = false;
            const onAbort = () => { if (!settled) xhr.abort(); };
            abortController.signal.addEventListener('abort', onAbort, { once: true });
            const finish = (fn: () => void) => {
              settled = true;
              abortController.signal.removeEventListener('abort', onAbort);
              fn();
            };
            const fail = (message: string, retryable: boolean) =>
              finish(() => reject(Object.assign(new Error(message), { retryable }) as PutError));

            xhr.open('PUT', presignedUrl);
            xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
            xhr.timeout = SINGLE_PUT_TIMEOUT_MS;

            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable && onProgress) {
                const pct = Math.round((e.loaded / e.total) * 80) + 5;
                onProgress(Math.min(pct, 85));
              }
            };

            xhr.onload = () => {
              if (xhr.status >= 200 && xhr.status < 300) finish(resolve);
              else fail(`Upload failed: ${xhr.status}`, false);
            };
            xhr.onerror = () => fail('Upload failed: network error', true);
            xhr.ontimeout = () => fail('Upload failed: timed out', true);
            xhr.onabort = () => fail('Upload cancelled', false);
            xhr.send(file);
          });

          for (let attempt = 1; ; attempt++) {
            try {
              await putOnce();
              break;
            } catch (err) {
              const retryable = (err as PutError).retryable === true;
              if (!retryable || abortController.signal.aborted || attempt >= SINGLE_PUT_ATTEMPTS) {
                throw err;
              }
              if (onProgress) onProgress(5);
              await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** (attempt - 1), 8000)));
            }
          }

          await apiClient.post(`/clips/upload/${uploadId}/r2-complete`, {
            ...(options?.saveForLater ? { saveForLater: true } : {}),
          });
        }

        if (onProgress) onProgress(100);

        // Return immediately — r2-complete triggers processing server-side.
        // The generation form's Step 2 (api.clips.process) handles the
        // processing progress via SSE. No need to poll here.
        console.log('[api-client] R2 upload complete, processing triggered server-side');

        // Fetch the upload record so the form has the upload ID for Step 2
        const statusResponse = await apiClient.get(`/clips/${uploadId}`);
        const upload = statusResponse.data?.data?.upload;

        return { success: true, data: { upload, message: 'Video uploaded via R2' } };
      } catch (err) {
        notifyAbort();
        throw err;
      } finally {
        window.removeEventListener('beforeunload', beforeUnloadHandler);
        window.removeEventListener('pagehide', pageHideHandler);
        releaseBusy();
        releaseScreen();
        void cleanupPreparedVideo();
      }
    },

    /** Start processing pipeline for a video */
    process: async (uploadId: string, config?: {
      maxClips?: number;
      minClipDuration?: number;
      maxClipDuration?: number;
      targetFormat?: 'portrait' | 'landscape' | 'square';
      captionStyle?: 'modern' | 'classic' | 'bold' | 'minimal' | 'highlight' | 'karaoke' | 'underline' | 'word_by_word';
      generateContent?: boolean;
      /** Which outputs to make. Takes precedence over generateContent. 'written' is the legacy posts + blog pair. */
      outputs?: Array<'clips' | 'posts' | 'carousel' | 'blog' | 'reel' | 'written'>;
      knowledgeBaseId?: string;
      /**
       * Normalize video before processing (audio loudness + codec standardization)
       * Improves transcription accuracy with consistent audio levels.
       * Default: true (enabled)
       */
      normalizeVideo?: boolean | {
        /** Target loudness in LUFS (-23 broadcast, -16 streaming, -14 loud). Default: -16 */
        targetLoudness?: number;
        /** Skip video re-encoding, only normalize audio */
        audioOnly?: boolean;
      };
      /** Carousel template preset (legacy — backend defaults to 'branded-overlay' when omitted) */
      designPreset?: 'auto' | 'branded-overlay' | 'tweet-style' | 'text-box';
      /** For custom background image uploads */
      carouselBackground?: {
        type: 'preset' | 'ai' | 'image';
        presetId?: string;
        imageUrl?: string;
      };
      /** Generate reel content (hook, segments, CTA) from transcript */
      generateReel?: boolean;
      /** Reel template ID (undefined for auto-select) */
      reelTemplate?: string;
      /** Music track ID for reel (undefined for auto, null for no music) */
      reelMusicTrackId?: string | null;
    }) => {
      const response = await apiClient.post(`/clips/${uploadId}/process`, config || {}, {
        timeout: 300000, // 5 minutes for video processing
      });
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: string;
          message: string;
        };
      };
    },

    /** Get upload with clips and content kit */
    get: async (uploadId: string) => {
      const response = await apiClient.get(`/clips/${uploadId}`);
      return response.data as {
        success: boolean;
        data: {
          upload: VideoUpload;
          clips: VideoClip[];
          contentKit: ContentKit | null;
          /** Latest processing job for the upload. Absent on a backend without the field. */
          jobId?: string | null;
          /** Whether this run writes posts, carousel or blog. Absent or null when unknown. */
          writesContent?: boolean | null;
        };
      };
    },

    /**
     * Recover a Zoom upload that failed with errorCode 'zoom_password_required'
     * or 'zoom_password_incorrect' by supplying the meeting passcode. Re-runs
     * the processing pipeline; poll GET /clips/:id for status updates as usual.
     */
    retryWithPassword: async (uploadId: string, password: string) => {
      const response = await apiClient.post(
        `/clips/${uploadId}/retry-with-password`,
        { password },
        { timeout: 300000 },
      );
      return response.data as {
        success: boolean;
        data: {
          jobId: string;
          status: string;
          message: string;
        };
      };
    },

    /** Get job status */
    getJob: async (uploadId: string, jobId: string) => {
      const response = await apiClient.get(`/clips/${uploadId}/job/${jobId}`);
      return response.data as {
        success: boolean;
        data: {
          job: ClipJob;
        };
      };
    },

    /** List user's video uploads */
    list: async (limit?: number, offset?: number, options?: { includeFailed?: boolean }) => {
      // includeFailed is sent only when true so existing callers hit the same URL as before.
      const response = await apiClient.get('/clips', {
        params: { limit, offset, ...(options?.includeFailed ? { includeFailed: true } : {}) },
      });
      return response.data as {
        success: boolean;
        data: {
          uploads: VideoUpload[];
        };
      };
    },

    /**
     * One clip, fresh from the server (with captionRev). The editor reads it on
     * open instead of trusting a stale list copy, and after a trim or a 409.
     */
    getClip: async (uploadId: string, clipId: string) => {
      const response = await apiClient.get(`/clips/${uploadId}/clips/${clipId}`);
      return response.data as {
        success: boolean;
        data: { clip: VideoClip };
      };
    },

    /** Update a clip */
    updateClip: async (uploadId: string, clipId: string, data: {
      title?: string;
      isSelected?: boolean;
      captionStyle?: string;
      captionPosition?: 'bottom' | 'center' | 'top';
      /** Free-form drag-to-position (0-1 normalized; references caption block CENTER). null clears it. */
      captionPositionXY?: { x: number; y: number } | null;
      /** Caption box scale factor (1.0 = default, 0.4–2.0 sane range). Scales font size + box. */
      captionSizeScale?: number;
      /** Per-segment text overrides for typo fixes. Index is into the clip-scoped segment array. */
      segmentOverrides?: Array<{ index: number; text: string }>;
      /** Editable post caption — the text to paste alongside this clip when posting to socials. */
      suggestedCaption?: string;
      /**
       * The captionRev this editor last saw. A caption save whose rev no longer
       * matches comes back 409 CAPTION_CONFLICT with the fresh clip.
       */
      expectedCaptionRev?: number;
    }) => {
      const response = await apiClient.patch(`/clips/${uploadId}/clips/${clipId}`, data);
      return response.data as {
        success: boolean;
        data: {
          clip: VideoClip;
        };
      };
    },

    /**
     * Start a non-destructive shrink-only trim job for a clip. Bounds are
     * absolute source-time seconds (same units as the clip's startTime/endTime).
     * Returns 202 while the job runs in the background; poll getTrimStatus.
     */
    trim: async (uploadId: string, clipId: string, body: ClipTrimBody) => {
      const response = await apiClient.post(`/clips/${uploadId}/clips/${clipId}/trim`, body);
      return response.data as {
        success: boolean;
        data: { clipId: string; trimStatus: 'processing' };
      };
    },

    /** Discard the active trim and restore the clip's original bounds. */
    resetTrim: async (uploadId: string, clipId: string) => {
      const response = await apiClient.post(`/clips/${uploadId}/clips/${clipId}/trim/reset`);
      return response.data as {
        success: boolean;
        data: { clipId: string; trimStatus: 'processing' };
      };
    },

    /** Poll while a trim/reset job runs; also returns the current bounds and delivery media. */
    getTrimStatus: async (uploadId: string, clipId: string, options?: { includeTimeline?: boolean }) => {
      // `include=timeline` adds the words of each original cut (heavy: only the cut editor asks).
      const response = await apiClient.get(`/clips/${uploadId}/clips/${clipId}/trim`, {
        params: options?.includeTimeline ? { include: 'timeline' } : undefined,
      });
      return response.data as {
        success: boolean;
        data: ClipTrimStatus;
      };
    },

    /**
     * Caption text for a clip as the export burns it. `pages` (when the
     * server sends it) are the exact screens per caption style; older
     * servers omit it and the editor falls back to its own segments.
     */
    getCaptions: async (uploadId: string, clipId: string, options?: { style?: string }) => {
      // `style` asks the server to build the pages of that one style only (a clip card shows one).
      const response = await apiClient.get(`/clips/${uploadId}/clips/${clipId}/captions`, {
        params: options?.style ? { style: options.style } : undefined,
      });
      return response.data as {
        success: boolean;
        data: {
          segments: Array<{ text: string; start: number; end: number; words?: Array<{ word: string; start: number; end: number }> }>;
          captionStyle?: string;
          captionUrl?: string | null;
          captionsBurnedIn?: boolean;
          pages?: CaptionPagesByStyle;
          /** The settings `pages` were built for (size, drag position, placement). */
          pageSettings?: CaptionPageSettings;
          /** The exact list saved typo overrides index into (original text), in index order. */
          editSegments?: Array<{ start: number; end: number; text: string }>;
          /** The caption version these lists were built at. */
          captionRev?: number;
        };
      };
    },

    /** Export a clip */
    exportClip: async (uploadId: string, clipId: string, options?: {
      format?: 'portrait' | 'landscape' | 'square';
      quality?: '720p' | '1080p' | '4k';
      captionStyle?: string;
      viewMode?: 'single' | 'split';
      addCaptions?: boolean;
    }) => {
      const response = await apiClient.post(`/clips/${uploadId}/clips/${clipId}/export`, options || {}, { timeout: EXPORT_TIMEOUT });
      return response.data as {
        success: boolean;
        data: {
          export: {
            format: string;
            quality: string;
            url: string | null;
            message?: string;
          };
        };
      };
    },

    /** Delete an upload */
    delete: async (uploadId: string) => {
      const response = await apiClient.delete(`/clips/${uploadId}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data as {
        success: boolean;
        data: {
          message: string;
        };
      };
    },

    /** Extract B-roll from uploaded video */
    extractBRoll: async (uploadId: string, data: import('../types').ExtractBRollInput) => {
      const response = await apiClient.post(`/clips/${uploadId}/extract-broll`, {
        max_clips: data.maxClips,
        speed_up: data.speedUp,
        use_vision_scoring: data.useVisionScoring,
      }, { timeout: GENERATION_TIMEOUT });
      return response.data as ApiResponse<{ jobId: string; status: string }>;
    },
  },

  // -------- CONTENT KITS --------
  contentKits: {
    /** Download the search-ready blog package (ZIP). Sends the user's auth header via the shared client. */
    downloadBlogPackage: async (kitId: string, fallbackSlug?: string) => {
      const response = await apiClient.get(`/content-kits/${encodeURIComponent(kitId)}/blog-package`, {
        responseType: 'blob',
        timeout: 60000,
      });
      const disposition = String(response.headers?.['content-disposition'] ?? '');
      const fallback = `${fallbackSlug || 'blog'}-blog-package.zip`;
      // Prefer the RFC 5987 filename* form over the plain filename.
      const star = /filename\*\s*=\s*(?:[\w-]+'[^']*')?"?([^";]+)"?/i.exec(disposition);
      const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
      const raw = star?.[1] ?? plain?.[1];
      let filename = fallback;
      if (raw) {
        try {
          filename = decodeURIComponent(raw) || fallback;
        } catch {
          filename = fallback;
        }
      }
      return { blob: response.data as Blob, filename };
    },

    /** Get content kit with full data */
    get: async (kitId: string) => {
      const response = await apiClient.get(`/content-kits/${kitId}`);
      const raw = response.data?.data ?? {};
      const k = raw.kit ?? {};
      const kit: ContentKit = {
        id: k.id,
        userId: k.user_id,
        videoUploadId: k.video_upload_id,
        title: k.title,
        contentLinkedin: k.content_linkedin,
        contentTwitter: k.content_twitter,
        contentInstagram: k.content_instagram,
        contentBlog: k.content_blog,
        contentEmail: k.content_email,
        contentTiktok: k.content_tiktok,
        contentYoutube: k.content_youtube,
        contentVideoScript: k.content_video_script,
        generationRequestId: k.generation_request_id,
        knowledgeBaseId: k.knowledge_base_id,
        contentGenerated: k.content_generated,
        clipsGenerated: k.clips_generated,
        carouselStatus: k.carousel_status ?? 'none',
        clipsStatus: k.clips_status ?? 'none',
        inputType: k.input_type ?? 'text',
        requestedOutputs: Array.isArray(k.requested_outputs) ? k.requested_outputs : null,
        blogSeo: k.blog_seo && typeof k.blog_seo === 'object' ? k.blog_seo : null,
        thumbnailUrl: k.thumbnail_url ?? undefined,
        createdAt: k.created_at,
        updatedAt: k.updated_at ?? k.created_at,
      };
      return {
        success: response.data?.success ?? false,
        data: {
          kit,
          upload: raw.upload ?? null,
          clips: raw.clips ?? [],
          carousel: raw.carousel ?? null,
          reelContent: raw.reelContent ?? null,
          noClipsReason: raw.noClipsReason ?? null,
          failedPlatforms: Array.isArray(raw.failedPlatforms) ? (raw.failedPlatforms as string[]) : [],
        },
      } as {
        success: boolean;
        data: { kit: ContentKit; upload: VideoUpload | null; clips: VideoClip[]; carousel: any; reelContent: any; noClipsReason?: string | null; failedPlatforms: string[] };
      };
    },

    /** List user's content kits (slim response — boolean platform flags, no content text) */
    list: async (limit?: number, offset?: number) => {
      const response = await apiClient.get('/content-kits', {
        params: { limit, offset },
        timeout: LIST_TIMEOUT,
      });

      // Transform snake_case to camelCase for frontend consumption.
      // The list endpoint returns has_* boolean flags instead of full content text.
      const transformedKits = (response.data.data?.kits || []).map((kit: any) => ({
        id: kit.id,
        userId: kit.user_id,
        videoUploadId: kit.video_upload_id,
        title: kit.title,
        description: kit.description,
        hasLinkedin: kit.has_linkedin || false,
        hasTwitter: kit.has_twitter || false,
        hasInstagram: kit.has_instagram || false,
        hasBlog: kit.has_blog || false,
        hasEmail: kit.has_email || false,
        hasTiktok: kit.has_tiktok || false,
        hasYoutube: kit.has_youtube || false,
        hasVideoScript: kit.has_video_script || false,
        generationRequestId: kit.generation_request_id,
        voiceId: kit.voice_id,
        clipsGenerated: kit.clips_generated || 0,
        contentGenerated: kit.content_generated || false,
        createdAt: kit.created_at,
        updatedAt: kit.updated_at,
        thumbnailUrl: kit.thumbnail_url || undefined,
        // Include joined video_uploads data if present
        video_uploads: kit.video_uploads,
      }));

      return {
        success: response.data.success,
        data: {
          kits: transformedKits as ContentKitListItem[],
        },
      };
    },

    /** Update content kit */
    update: async (kitId: string, data: {
      title?: string;
      description?: string;
      contentLinkedin?: string;
      contentTwitter?: string;
      contentInstagram?: string;
      contentBlog?: string;
      contentEmail?: string;
      contentTiktok?: string;
      contentYoutube?: string;
      /** Per-carousel Instagram post caption (override). Empty string clears
       *  the override and falls back to contentInstagram at post time. */
      carouselSuggestedCaption?: string | null;
      /** Per-reel Instagram post caption (override). Empty string clears the
       *  override and falls back to contentInstagram at post time. */
      reelPostCaption?: string | null;
    }) => {
      const response = await apiClient.patch(`/content-kits/${kitId}`, data);
      return response.data as {
        success: boolean;
        data: {
          kit: ContentKit;
        };
      };
    },

    /** Regenerate written content */
    regenerate: async (kitId: string, options?: {
      platforms?: string[];
      knowledgeBaseId?: string;
      additionalInstructions?: string;
    }) => {
      const response = await apiClient.post(`/content-kits/${kitId}/regenerate`, options || {}, {
        timeout: GENERATION_TIMEOUT,
      });
      return response.data as {
        success: boolean;
        data: {
          kit: ContentKit;
          regenerated: string[];
          message: string;
        };
      };
    },

    /** Delete content kit */
    delete: async (kitId: string) => {
      const response = await apiClient.delete(`/content-kits/${kitId}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data as {
        success: boolean;
        data: {
          message: string;
        };
      };
    },

    /** Regenerate carousel with a different design preset or background */
    regenerateCarousel: async (kitId: string, options: {
      designPreset?: 'tweet-style' | 'text-box' | 'auto' | 'branded-overlay' | 'quote-card' | 'stats-card';
      background?: { type: 'preset' | 'image'; presetId?: string; imageUrl?: string };
      slideOverrides?: Array<{
        text?: string;
        textPosition?: { x: number; y: number };
        /** Per-slide source photo override (post-gen editor photo picker).
         *  Only applies to branded-overlay templates today; legacy templates
         *  ignore this field. */
        backgroundImageUrl?: string;
        /** Per-slide red-emphasis word override (post-gen editor word picker).
         *  Cover and last branded-overlay slides only. Backend strips any
         *  prior `**` markers and wraps this word with `**` before rendering. */
        redKeyword?: string;
        /** Per-slide structured grammar override (headline/body/subtitle/cta/
         *  details). Lets the editor flush in-flight edits to the render path
         *  before the debounced updateSlide PATCH lands — guarantees that
         *  Download / Post-now / Schedule use the same pixels as the live
         *  preview. Branded-overlay only. */
        structured?: {
          headline?: string;
          body?: string;
          subtitle?: string;
          details?: string;
          cta?: string;
          redKeywords?: string[];
        };
      }>;
      composeOnly?: boolean;
    }) => {
      const response = await apiClient.post(
        `/content-kits/${kitId}/regenerate-carousel`,
        options,
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data as {
        success: boolean;
        data: {
          carousel: {
            id: string;
            slideCount: number;
            designPreset: string;
            /** Absent while the server kill switch is on. */
            secondLineSize?: 'small' | 'medium' | 'large';
            slides: Array<{
              slideNumber: number;
              text: string;
              publicUrl: string;
              slideType?: string;
              template?: string;
              backgroundUrl?: string;
              background_url?: string;
              backgroundImageUrl?: string;
              /** LLM-parsed per-field copy. Callers that rebuild editor
               *  state from this response must keep it, or the editor
               *  falls back to the unsaved single-textarea path. */
              structured?: {
                headline?: string;
                body?: string;
                subtitle?: string;
                details?: string;
                cta?: string;
                redKeywords?: string[];
              };
            }>;
          };
        };
      };
    },

    /**
     * Patch one carousel slide's editable fields. The post-gen editor calls
     * this on save (or debounced while editing). Foundation of the universal
     * carousel edit pipeline — the slides jsonb stays the source of truth.
     *
     * The composed publicUrl is NOT re-rendered server-side on patch — the
     * frontend's shared canvas renderer handles live preview from these
     * fields. Use renderCarousel() (when added) to re-bake publicUrls for
     * download/share once edits stabilize.
     */
    updateSlide: async (
      kitId: string,
      slideNumber: number,
      patch: {
        text?: string;
        structured?: {
          headline?: string;
          body?: string;
          subtitle?: string;
          details?: string;
          cta?: string;
          redKeywords?: string[];
        };
        textPosition?: { x: number; y: number };
        redKeyword?: string | null;
        backgroundImageUrl?: string | null;
      },
    ) => {
      const response = await apiClient.patch(
        `/content-kits/${kitId}/carousel/slides/${slideNumber}`,
        patch,
      );
      return response.data as {
        success: boolean;
        error?: string;
        data?: {
          slide: {
            slideNumber: number;
            text: string;
            publicUrl: string;
            template?: string;
            backgroundImageUrl?: string;
            backgroundUrl?: string;
            structured?: {
              headline?: string;
              body?: string;
              subtitle?: string;
              details?: string;
              cta?: string;
              redKeywords?: string[];
            };
            textPosition?: { x: number; y: number };
            redKeyword?: string | null;
          };
        };
      };
    },

    /**
     * Replace the whole carousel slide array (reorder / add / delete).
     * Server renumbers slideNumber and re-derives role/template by position.
     */
    updateCarouselSlides: async (
      kitId: string,
      slides: Array<{
        slideNumber: number;
        text: string;
        imageUrl: string;
        publicUrl: string;
        template: string;
        backgroundUrl: string;
        backgroundImageUrl?: string;
        textPosition?: { x: number; y: number };
        structured?: {
          headline?: string;
          body?: string;
          subtitle?: string;
          details?: string;
          cta?: string;
          redKeywords?: string[];
        };
      }>,
    ) => {
      const response = await apiClient.patch(
        `/content-kits/${kitId}/carousel/slides`,
        { slides },
      );
      return response.data as {
        success: boolean;
        error?: string;
        data?: { slides: typeof slides };
      };
    },

    /**
     * Set the size of the smaller text under each headline for the whole
     * carousel. The server re-renders every slide before saving: 502 means
     * nothing was saved, 503 means size changes are paused, 409 means the
     * carousel is busy.
     */
    setSecondLineSize: async (kitId: string, size: 'small' | 'medium' | 'large') => {
      const response = await apiClient.patch(
        `/content-kits/${kitId}/carousel/second-line-size`,
        { size },
        { timeout: GENERATION_TIMEOUT },
      );
      return response.data as {
        success: boolean;
        data: {
          secondLineSize: 'small' | 'medium' | 'large';
          changed: boolean;
          slides: Array<{
            slideNumber: number;
            text: string;
            publicUrl: string;
            slideType?: string;
            template?: string;
            backgroundUrl?: string;
            background_url?: string;
            backgroundImageUrl?: string;
            structured?: Record<string, unknown>;
          }>;
        };
      };
    },

    /** Resize carousel to different aspect ratio */
    resizeCarousel: async (kitId: string, aspectRatio: '1:1' | '9:16') => {
      const response = await apiClient.post(
        `/content-kits/${kitId}/resize-carousel`,
        { aspectRatio },
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data as {
        success: boolean;
        data: {
          carousel: {
            id: string;
            slideCount: number;
            backgroundType: string;
            aspectRatio: '1:1' | '9:16';
            slides: Array<{
              slideNumber: number;
              text: string;
              publicUrl: string;
              slideType: string;
            }>;
          };
        };
      };
    },

    /** Generate AI reel content (hook, overlays, CTA) for a content kit */
    generateReelContent: async (
      kitId: string,
      templateId?: string,
      contentType?: 'tutorial' | 'transformation' | 'lifestyle' | 'promotional'
    ) => {
      const response = await apiClient.post(
        `/content-kits/${kitId}/generate-reel-content`,
        { templateId, contentType },
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data as {
        success: boolean;
        data: {
          reelContent: {
            hookText: string;
            segmentOverlays: Array<{
              segmentId: string;
              text: string;
              position: 'top' | 'center' | 'bottom';
            }>;
            ctaText: string;
            captionScript?: string;
            suggestedTemplate?: string;
            generatedAt: string;
          };
        };
      };
    },

    /** Get reel project linked to a content kit */
    getLinkedReel: async (kitId: string) => {
      const response = await apiClient.get(`/content-kits/${kitId}/reel`);
      return response.data as {
        success: boolean;
        data: {
          project: ReelProject;
          clips: ReelProjectClip[];
          template?: ReelTemplate;
          musicTrack?: MusicTrack | null;
        } | null;
      };
    },

    /** Create a reel project from a content kit */
    createReelFromKit: async (
      kitId: string,
      data: {
        templateId: string;
        clips: Array<{
          segmentId: string;
          sourceUrl: string;
          trimStartMs?: number;
          trimEndMs?: number;
        }>;
        musicTrackId?: string;
        addCaptions?: boolean;
        captionPreset?: 'modern' | 'classic' | 'bold' | 'minimal' | 'highlight' | 'karaoke' | 'underline' | 'word_by_word';
      }
    ) => {
      const response = await apiClient.post(
        `/content-kits/${kitId}/create-reel`,
        data,
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data as {
        success: boolean;
        data: {
          project: ReelProject;
        };
      };
    },

    /** Generate animated MP4 reel from carousel slides */
    generateCarouselReel: async (kitId: string, options?: {
      musicTrackId?: string;
      smartTiming?: boolean;
    }) => {
      const response = await apiClient.post(
        `/content-kits/${kitId}/generate-carousel-reel`,
        {
          music_track_id: options?.musicTrackId,
          smart_timing: options?.smartTiming,
        },
        { timeout: GENERATION_TIMEOUT }
      );
      return response.data as {
        success: boolean;
        data: {
          projectId: string;
          status: string;
          trendingAudioName?: string;
        };
      };
    },
  },

  // -------- DRAFTED FOR YOU --------
  // V1: manual "Draft for me" trigger. V2 (cron) and V3 (refinement loop)
  // will reuse the same surfaces. See docs/2026-05-07-drafted-for-you-roadmap.md.
  drafts: {
    /** Trigger Echo to surface 2-3 angles and generate platform-ready kits. */
    generate: async (count?: number): Promise<{ kit_ids: string[]; remaining_angles: string[]; echo_preamble: string }> => {
      const response = await apiClient.post<ApiResponse<{ kit_ids: string[]; remaining_angles: string[]; echo_preamble: string }>>(
        '/drafts/generate',
        count ? { count } : {},
        { timeout: GENERATION_TIMEOUT },
      );
      return response.data.data!;
    },
    /** Active drafts in the inbox, most recent first. */
    list: async (limit?: number): Promise<DraftProposal[]> => {
      const response = await apiClient.get<ApiResponse<{ drafts: DraftProposal[] }>>(
        '/drafts',
        { params: limit ? { limit } : undefined },
      );
      return response.data.data?.drafts ?? [];
    },
    /** Soft-dismiss: drops out of inbox, kit stays in /library, kill outcome logged. */
    dismiss: async (id: string): Promise<void> => {
      await apiClient.post(`/drafts/${id}/dismiss`);
    },
    /** Telemetry recorder for reviewed/scheduled/edited/posted (NOT killed — use dismiss). */
    recordAction: async (id: string, action: DraftAction, metadata?: Record<string, unknown>): Promise<void> => {
      await apiClient.post(`/drafts/${id}/action`, { action, metadata });
    },
  },

  // -------- STRIPE / BILLING --------
  stripe: {
    /** Get available pricing plans */
    getPlans: async (): Promise<StripePlansResponse> => {
      const response = await apiClient.get('/stripe/plans');
      return response.data;
    },

    /** Get current subscription status
     * @param justPaid - Set to true after checkout to force sync from Stripe (handles webhook race condition)
     */
    getSubscription: async (justPaid?: boolean): Promise<StripeSubscriptionResponse> => {
      const params = justPaid ? '?just_paid=true' : '';
      const response = await apiClient.get(`/stripe/subscription${params}`);
      return response.data;
    },

    /** Create checkout session and get redirect URL */
    createCheckoutSession: async (
      planId: PlanId,
      billingInterval: 'month' | 'year',
      quantity?: number // Echo Teams voice count (2..50); ignored for other plans
    ): Promise<StripeCheckoutResponse> => {
      // Get Affonso referral ID for affiliate attribution
      const referralId = typeof window !== 'undefined' ? (window as any).affonso_referral : undefined;

      const response = await apiClient.post('/stripe/checkout', {
        planId,
        billingInterval,
        successUrl: `${window.location.origin}/app/billing?success=true${localStorage.getItem('needsOnboarding') ? '&onboarding=true' : ''}`,
        cancelUrl: `${window.location.origin}/app/billing?canceled=true`,
        ...(referralId && { clientReferenceId: referralId }),
        ...(planId === 'echo-teams' && quantity ? { quantity } : {}),
      });
      return response.data;
    },

    /** Get customer portal URL for managing subscription */
    getPortalUrl: async (): Promise<StripePortalResponse> => {
      const response = await apiClient.post('/stripe/portal', {
        returnUrl: `${window.location.origin}/app/billing`,
      });
      return response.data;
    },

    /** Get usage limits for current tier */
    getUsageLimits: async (): Promise<StripeUsageLimitsResponse> => {
      const response = await apiClient.get('/stripe/usage');
      return response.data;
    },

    /** Sync subscription status from Stripe (for recovering from missed webhooks) */
    syncSubscription: async (): Promise<{
      success: boolean;
      data: {
        synced: boolean;
        message: string;
        tier: string;
        status?: string;
        isTrialing?: boolean;
        currentPeriodEnd?: string;
      };
    }> => {
      const response = await apiClient.post('/stripe/sync');
      return response.data;
    },

    /** Switch to a different plan (upgrade or downgrade) */
    switchPlan: async (
      planId: PlanId,
      billingInterval: 'month' | 'year',
      quantity?: number // Echo Teams voice count (2..50); ignored for other plans
    ): Promise<{
      success: boolean;
      data: {
        success: boolean;
        tier: string;
        status: string;
      };
    }> => {
      const response = await apiClient.post('/stripe/subscription/switch', {
        planId,
        billingInterval,
        ...(planId === 'echo-teams' && quantity ? { quantity } : {}),
      });
      return response.data;
    },
  },

  // -------- VIDEO SNAPSHOTS --------
  snapshots: {
    /** Get all snapshots for a video upload */
    getForUpload: async (uploadId: string) => {
      const response = await apiClient.get(`/snapshots/${uploadId}`);
      return response.data as {
        success: boolean;
        data: {
          snapshots: VideoSnapshot[];
        };
      };
    },

    /** Get snapshots for a content kit's associated video */
    getForContentKit: async (contentKitId: string) => {
      const response = await apiClient.get(`/snapshots/by-content-kit/${contentKitId}`);
      return response.data as {
        success: boolean;
        data: {
          snapshots: VideoSnapshot[];
          hasVideo: boolean;
          videoUploadId?: string;
        };
      };
    },

    /** Get a single snapshot by ID */
    get: async (snapshotId: string) => {
      const response = await apiClient.get(`/snapshots/single/${snapshotId}`);
      return response.data as {
        success: boolean;
        data: {
          snapshot: VideoSnapshot;
        };
      };
    },
  },

  // -------- CONTENT SCHEDULING --------
  scheduling: {
    /** List scheduled posts for a date range */
    list: async (filters?: {
      startDate?: string;
      endDate?: string;
      status?: 'scheduled' | 'posted' | 'skipped';
      contentCategory?: string;
    }) => {
      const response = await apiClient.get('/scheduling', { params: filters });
      // Transform snake_case to camelCase
      const posts = (response.data.data?.posts || []).map((post: any) => ({
        id: post.id,
        contentKitId: post.content_kit_id,
        generatedContentId: post.generated_content_id,
        title: post.title,
        scheduledFor: post.scheduled_for,
        platforms: post.platforms,
        contentCategory: post.content_category,
        contentType: post.content_type,
        contentSnapshot: post.content_snapshot,
        status: post.status,
        postedAt: post.posted_at,
        notes: post.notes,
        createdAt: post.created_at,
        updatedAt: post.updated_at,
        contentKit: post.content_kit ? {
          id: post.content_kit.id,
          title: post.content_kit.title,
          description: post.content_kit.description,
          thumbnailUrl: post.content_kit.thumbnail_url,
        } : undefined,
      }));
      return {
        success: response.data.success,
        data: { posts },
        timestamp: response.data.timestamp,
      };
    },

    /** Get AI-suggested schedule for a week */
    getSuggestions: async (weekStart?: string) => {
      const response = await apiClient.get('/scheduling/suggestions', {
        params: { weekStart },
      });
      return response.data;
    },

    /** Get content kits that haven't been scheduled */
    getUnscheduled: async () => {
      const response = await apiClient.get('/scheduling/unscheduled');
      // Transform snake_case to camelCase
      const content = (response.data.data?.content || []).map((item: any) => ({
        id: item.id,
        title: item.title,
        description: item.description,
        thumbnailUrl: item.thumbnailUrl || item.thumbnail_url,
        createdAt: item.createdAt || item.created_at,
      }));
      return {
        success: response.data.success,
        data: { content },
        timestamp: response.data.timestamp,
      };
    },

    /** Get available content categories */
    getCategories: async () => {
      const response = await apiClient.get('/scheduling/categories');
      return response.data;
    },

    /** Create a scheduled post */
    create: async (data: {
      contentKitId?: string;
      generatedContentId?: string;
      title?: string;
      scheduledFor: string;
      platforms: string[];
      contentCategory?: string;
      contentType?: 'written' | 'clips' | 'carousel';
      contentSnapshot?: {
        type: 'written' | 'clips' | 'carousel';
        text?: string;
        videoUrl?: string;
        thumbnailUrl?: string;
        suggestedCaption?: string;
        carouselSlides?: Array<{
          slideNumber: number;
          imageUrl: string;
          text?: string;
        }>;
      };
      notes?: string;
    }) => {
      const response = await apiClient.post('/scheduling', data);
      const post = response.data.data?.post;
      return {
        success: response.data.success,
        data: {
          post: post ? {
            id: post.id,
            contentKitId: post.content_kit_id,
            generatedContentId: post.generated_content_id,
            title: post.title,
            scheduledFor: post.scheduled_for,
            platforms: post.platforms,
            contentCategory: post.content_category,
            contentType: post.content_type,
            contentSnapshot: post.content_snapshot,
            status: post.status,
            postedAt: post.posted_at,
            notes: post.notes,
            createdAt: post.created_at,
            updatedAt: post.updated_at,
          } : undefined,
        },
        timestamp: response.data.timestamp,
      };
    },

    /** Update a scheduled post */
    update: async (
      id: string,
      data: {
        scheduledFor?: string;
        platforms?: string[];
        contentCategory?: string;
        status?: 'scheduled' | 'posted' | 'skipped';
        notes?: string;
      }
    ) => {
      const response = await apiClient.patch(`/scheduling/${id}`, data);
      const post = response.data.data?.post;
      return {
        success: response.data.success,
        data: {
          post: post ? {
            id: post.id,
            contentKitId: post.content_kit_id,
            generatedContentId: post.generated_content_id,
            title: post.title,
            scheduledFor: post.scheduled_for,
            platforms: post.platforms,
            contentCategory: post.content_category,
            status: post.status,
            postedAt: post.posted_at,
            notes: post.notes,
            createdAt: post.created_at,
            updatedAt: post.updated_at,
          } : undefined,
        },
        timestamp: response.data.timestamp,
      };
    },

    /** Delete a scheduled post */
    delete: async (id: string) => {
      const response = await apiClient.delete(`/scheduling/${id}`);
      return response.data;
    },

    /** Mark a scheduled post as posted */
    markPosted: async (id: string) => {
      const response = await apiClient.post(`/scheduling/${id}/mark-posted`);
      return response.data;
    },

    /** Mark a scheduled post as skipped */
    skip: async (id: string) => {
      const response = await apiClient.post(`/scheduling/${id}/skip`);
      return response.data;
    },
  },

  // -------- ADMIN USAGE --------
  adminUsage: {
    /** Get platform-wide usage overview for a month */
    getOverview: async (month?: string) => {
      const params = month ? { month } : {};
      const response = await apiClient.get('/admin/usage/overview', { params });
      return response.data as { success: boolean; data: AdminUsageOverview };
    },

    /** Get cost breakdown by service */
    getByService: async (startDate?: string, endDate?: string) => {
      const params: Record<string, string> = {};
      if (startDate) params.start_date = startDate;
      if (endDate) params.end_date = endDate;
      const response = await apiClient.get('/admin/usage/by-service', { params });
      return response.data as { success: boolean; data: AdminServiceBreakdown[] };
    },

    /** Get top users by spend */
    getByUser: async (month?: string, limit?: number, offset?: number) => {
      const params: Record<string, string | number> = {};
      if (month) params.month = month;
      if (limit) params.limit = limit;
      if (offset) params.offset = offset;
      const response = await apiClient.get('/admin/usage/by-user', { params });
      return response.data as {
        success: boolean;
        data: AdminUserBreakdown[];
        pagination: { month: string; limit: number; offset: number };
      };
    },

    /** Get daily cost trends (chart data) */
    getTrends: async (startDate?: string, endDate?: string, service?: string) => {
      const params: Record<string, string> = {};
      if (startDate) params.start_date = startDate;
      if (endDate) params.end_date = endDate;
      if (service) params.service = service;
      const response = await apiClient.get('/admin/usage/trends', { params });
      return response.data as { success: boolean; data: AdminDailyTrend[] };
    },

    /** Get live provider usage data */
    getProviders: async (compare?: boolean, month?: string) => {
      const params: Record<string, string> = {};
      if (compare) params.compare = 'true';
      if (month) params.month = month;
      const response = await apiClient.get('/admin/usage/providers', { params });
      return response.data as { success: boolean; data: Record<string, unknown> };
    },
  },

  // -------- ADMIN BUSINESS METRICS --------
  adminMetrics: {
    /** Get business metrics (MRR, ARR, subscribers, users) */
    get: async () => {
      const response = await apiClient.get('/admin/metrics');
      return response.data as { success: boolean; data: AdminBusinessMetrics; fromCache?: boolean };
    },
    getSegments: async (): Promise<{ success: boolean; data: AdminSegmentationData }> => {
      const res = await apiClient.get('/admin/metrics/segments');
      return res.data;
    },
  },

  // -------- ADMIN DRAFTS ANALYTICS (D4 Shape C) --------
  adminDraftsAnalytics: {
    get: async (days: number = 30) => {
      const res = await apiClient.get('/admin/drafts/analytics', { params: { days } });
      return res.data as {
        success: boolean;
        window: { days: number; since: string };
        totals: { outcomes: number; distinct_users: number; distinct_kits: number };
        byAction: Record<string, number>;
        byOrigin: Record<string, Record<string, number>>;
        daily: Array<{ date: string; total: number; [action: string]: number | string }>;
        topUsers: Array<{
          user_id: string;
          email: string;
          full_name: string | null;
          total: number;
          reviewed: number;
          scheduled: number;
          edited: number;
          posted: number;
          killed: number;
        }>;
        funnel: { drafts_created: number; reviewed: number; scheduled: number; edited: number; posted: number; killed: number };
      };
    },
  },

  // -------- ADMIN VOICE LAB --------
  adminVoiceLab: {
    /** Get aggregated voice similarity report (distribution + correlation) */
    getReport: async (days: number = 7) => {
      const res = await apiClient.get('/admin/voice-similarity-report', { params: { days } });
      return res.data as {
        success: boolean;
        data: {
          period: string;
          totalGenerations: number;
          generationsWithCentroid: number;
          similarityDistribution: {
            min: number;
            max: number;
            avg: number;
            median: number;
            p25: number;
            p75: number;
          } | null;
          byPlatform: Record<string, { avg: number; count: number }>;
          correlationWithVoiceScore: number | null;
          recommendation: string;
        };
      };
    },
    /** Get raw per-generation data points for scatter visualization */
    getRaw: async (days: number = 7, limit: number = 2000) => {
      const res = await apiClient.get('/admin/voice-similarity-report/raw', { params: { days, limit } });
      return res.data as {
        success: boolean;
        data: {
          period: string;
          count: number;
          points: Array<{
            id: string;
            platform: string;
            similarity: number;
            voiceScore: number;
            signaturePresence?: number;
            avoidAbsence?: number;
            styleAlignment?: number;
            aiBlacklistAbsence?: number;
            qualityScore?: number;
            createdAt: string;
          }>;
        };
      };
    },
  },

  // -------- ADMIN EMAILS (editor v2) --------
  adminEmails: {
    listPresets: async (): Promise<Array<{ key: string; label: string; recommendedSegment: string }>> => {
      const res = await apiClient.get('/admin/emails/presets');
      return res.data;
    },
    getPreset: async (key: string): Promise<{ label: string; subject: string; bodyHtml: string; recommendedSegment: string }> => {
      const res = await apiClient.get(`/admin/emails/presets/${key}`);
      return res.data;
    },
    preview: async (segmentName: string, subject: string, bodyHtml: string) => {
      const res = await apiClient.post('/admin/emails/preview', { segmentName, subject, bodyHtml });
      return res.data as {
        subject: string;
        html: string;
        text: string;
        recipientCount: number;
        sample: { email: string; firstName: string; fullName: string | null };
        tokenWarnings: string[];
      };
    },
    send: async (segmentName: string, subject: string, bodyHtml: string, confirmCount: number) => {
      const res = await apiClient.post('/admin/emails/send', { segmentName, subject, bodyHtml, confirmCount }, { timeout: 120000 });
      return res.data as { sent: number; failed: number; failures: Array<{ email: string; reason: string }> };
    },
    sendTest: async (subject: string, bodyHtml: string) => {
      const res = await apiClient.post('/admin/emails/test', { subject, bodyHtml });
      return res.data as { sent: number; failed: number };
    },
    uploadImage: async (file: File): Promise<{ url: string; key: string }> => {
      const form = new FormData();
      form.append('file', file);
      const res = await apiClient.post('/admin/emails/upload-image', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data;
    },
  },

  // -------- ADMIN ERROR HEALTH --------
  adminErrors: {
    /** Get error health status (green/yellow/red) with counts and recent errors */
    getHealth: async () => {
      const response = await apiClient.get('/admin/errors/health');
      return response.data as { success: boolean; data: AdminErrorHealth };
    },
  },

  // -------- HELP CHAT --------
  help: {
    /** Send a chat message (returns SSE stream) */
    chat: async (query: string, conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = []) => {
      const response = await apiClient.post('/help/chat', { query, conversationHistory }, {
        responseType: 'text',
        timeout: 60000,
        headers: { Accept: 'text/event-stream' },
        // Axios doesn't natively stream SSE - we return raw text for manual parsing
        transformResponse: [(data: string) => data],
      });
      return response.data as string;
    },

    /** Get help articles */
    getArticles: async (category?: string) => {
      const params = category ? { category } : {};
      const response = await apiClient.get('/help/articles', { params });
      return response.data as { success: boolean; data: { articles: HelpArticle[] } };
    },

    /** Submit feedback */
    submitFeedback: async (data: {
      category: 'bug' | 'feature_request' | 'general' | 'help_chat';
      text: string;
      rating?: number;
      pageContext?: string;
      metadata?: Record<string, unknown>;
    }) => {
      const response = await apiClient.post('/help/feedback', data);
      return response.data as { success: boolean; data: { id: string } };
    },

    /** Admin: count of feedback rows in 'new' status (for sidebar badge) */
    adminUnreadCount: async () => {
      const response = await apiClient.get('/help/admin/feedback/unread-count');
      return response.data as { success: boolean; count: number };
    },

    /** Admin: list feedback with filters */
    adminListFeedback: async (params?: {
      category?: FeedbackCategory;
      status?: FeedbackStatus;
      userId?: string;
      limit?: number;
      offset?: number;
    }) => {
      const queryParams = new URLSearchParams();
      if (params?.category) queryParams.set('category', params.category);
      if (params?.status) queryParams.set('status', params.status);
      if (params?.userId) queryParams.set('userId', params.userId);
      if (params?.limit) queryParams.set('limit', String(params.limit));
      if (params?.offset) queryParams.set('offset', String(params.offset));
      const response = await apiClient.get(`/help/admin/feedback?${queryParams.toString()}`);
      return response.data as { success: boolean; data: FeedbackRecord[]; count: number };
    },

    /** Admin: update feedback status / notes */
    adminUpdateFeedback: async (
      id: string,
      data: { status?: FeedbackStatus; admin_notes?: string },
    ) => {
      const response = await apiClient.patch(`/help/admin/feedback/${id}`, data);
      return response.data as { success: boolean; data: FeedbackRecord };
    },
  },

  // -------- REELS --------
  reels: {
    // Transform functions for snake_case to camelCase
    _transformProject: (p: any): ReelProject => ({
      id: p.id,
      userId: p.user_id,
      contentKitId: p.content_kit_id,
      templateId: p.template_id,
      title: p.title,
      status: p.status,
      errorMessage: p.error_message,
      progress: p.progress,
      musicTrackId: p.music_track_id,
      musicVolume: p.music_volume,
      beatSyncEnabled: p.beat_sync_enabled,
      addCaptions: p.add_captions,
      captionPreset: p.caption_preset,
      // Transform generated_content (snake_case) to generatedContent (camelCase)
      generatedContent: p.generated_content ? {
        hookText: p.generated_content.hook_text,
        segmentOverlays: (p.generated_content.segment_overlays || []).map((o: any) => ({
          segmentId: o.segment_id,
          text: o.text,
          position: o.position,
          duration: typeof o.duration === 'number' ? o.duration : undefined,
        })),
        textScale: typeof p.generated_content.text_scale === 'number' ? p.generated_content.text_scale : undefined,
        durationS: typeof p.generated_content.duration_s === 'number' ? p.generated_content.duration_s : undefined,
        brollClipIds: Array.isArray(p.generated_content.broll_clip_ids)
          ? p.generated_content.broll_clip_ids.filter((id: unknown): id is string => typeof id === 'string')
          : undefined,
        ctaText: p.generated_content.cta_text,
        captionScript: p.generated_content.caption_script,
        suggestedTemplate: p.generated_content.suggested_template,
        generatedAt: p.generated_content.generated_at,
      } : undefined,
      outputUrl: p.output_url,
      outputDurationMs: p.output_duration_ms,
      thumbnailUrl: p.thumbnail_url,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    }),

    _transformClip: (c: any): ReelProjectClip => ({
      id: c.id,
      reelProjectId: c.reel_project_id,
      segmentId: c.segment_id,
      orderIndex: c.order_index,
      sourceUrl: c.source_url,
      sourceDurationMs: c.source_duration_ms,
      originalFilename: c.original_filename,
      thumbnailUrl: c.thumbnail_url,
      mediaType: c.media_type || 'video',
      motionEffect: c.motion_effect,
      displayDurationMs: c.display_duration_ms,
      trimStartMs: c.trim_start_ms,
      trimEndMs: c.trim_end_ms,
      transitionType: c.transition_type,
      effects: c.effects || [],
      status: c.status,
      localPath: c.local_path,
      errorMessage: c.error_message,
      createdAt: c.created_at,
    }),

    _transformMusicTrack: (t: any): MusicTrack => ({
      id: t.id,
      name: t.name,
      artist: t.artist,
      durationMs: t.duration_ms,
      fileUrl: t.file_url,
      tempo: t.tempo,
      beats: t.beats,
      downbeats: t.downbeats,
      genre: t.genre,
      mood: t.mood,
      isTrending: t.is_trending,
      licenseType: t.license_type,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    }),

    _transformMusicTrackSummary: (t: any): MusicTrackSummary => ({
      id: t.id,
      name: t.name,
      artist: t.artist,
      durationMs: t.duration_ms,
      fileUrl: t.file_url,
      tempo: t.tempo,
      genre: t.genre,
      mood: t.mood,
      isTrending: t.is_trending,
      licenseType: t.license_type,
      createdAt: t.created_at,
    }),

    _transformRenderStatus: (s: any): ReelRenderStatus => ({
      status: s.status,
      progress: s.progress,
      errorMessage: s.error_message ?? s.errorMessage,
      outputUrl: s.output_url ?? s.outputUrl,
      thumbnailUrl: s.thumbnail_url ?? s.thumbnailUrl,
      outputDurationMs: s.output_duration_ms ?? s.outputDurationMs,
    }),

    _transformSegment: (s: any): TemplateSegment => ({
      id: s.id,
      label: s.label,
      order: s.order,
      defaultDurationMs: s.default_duration_ms,
      minDurationMs: s.min_duration_ms,
      maxDurationMs: s.max_duration_ms,
      transitionIn: s.transition_in,
      transitionOut: s.transition_out,
      effects: s.effects,
      textOverlay: s.text_overlay,
      description: s.description,
    }),

    _transformTemplate: (t: any): ReelTemplate => ({
      id: t.id,
      name: t.name,
      description: t.description,
      thumbnailUrl: t.thumbnail_url,
      category: t.category,
      segments: (t.segments || []).map(api.reels._transformSegment),
      defaultDurationMs: t.default_duration_ms,
      musicRequired: t.music_required,
      suggestedEffects: t.suggested_effects || [],
      bestFor: t.best_for || [],
      aspectRatio: t.aspect_ratio,
    }),

    // Templates
    /** List all reel templates */
    listTemplates: async () => {
      const response = await apiClient.get('/reels/templates', {
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any[]>;
      return {
        ...rawData,
        data: rawData.data?.map(api.reels._transformTemplate) || [],
      } as ApiResponse<ReelTemplate[]>;
    },

    /** Get template by ID */
    getTemplate: async (templateId: string) => {
      const response = await apiClient.get(`/reels/templates/${templateId}`, {
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformTemplate(rawData.data) : null,
      } as ApiResponse<ReelTemplate>;
    },

    // Music
    /** List music tracks */
    listMusic: async (params?: {
      genre?: string;
      mood?: string;
      trending?: boolean;
      limit?: number;
      offset?: number;
    }) => {
      const response = await apiClient.get('/reels/music', {
        params,
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any[]>;
      return {
        ...rawData,
        data: rawData.data?.map(api.reels._transformMusicTrackSummary) || [],
      } as ApiResponse<MusicTrackSummary[]>;
    },

    /** Get music track with beat data */
    getMusicTrack: async (trackId: string) => {
      const response = await apiClient.get(`/reels/music/${trackId}`, {
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformMusicTrack(rawData.data) : null,
      } as ApiResponse<MusicTrack>;
    },

    // Media Upload
    /** Upload a media file to Supabase storage for reels */
    uploadMedia: async (file: File, userId: string): Promise<{ url: string; path: string }> => {
      // Dynamic import to avoid SSR issues
      const { supabase } = await import('./supabase');

      const timestamp = Date.now();
      const ext = file.name.split('.').pop() || 'mp4';
      const fileName = `${timestamp}-${Math.random().toString(36).substring(7)}.${ext}`;
      const filePath = `${userId}/reels/${fileName}`;

      const { data, error } = await supabase.storage
        .from('reels')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (error) {
        throw new Error(`Failed to upload file: ${error.message}`);
      }

      // Get public URL
      const { data: urlData } = supabase.storage
        .from('reels')
        .getPublicUrl(filePath);

      return {
        url: urlData.publicUrl,
        path: data.path,
      };
    },

    // Projects
    /** Create a new reel project */
    createProject: async (data: CreateReelProjectInput) => {
      const response = await apiClient.post('/reels/projects', data, {
        timeout: GENERATION_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformProject(rawData.data) : null,
      } as ApiResponse<ReelProject>;
    },

    /** List user's reel projects */
    listProjects: async (params?: {
      status?: ReelStatus;
      limit?: number;
      offset?: number;
    }) => {
      const response = await apiClient.get('/reels/projects', {
        params,
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any[]>;
      return {
        ...rawData,
        data: rawData.data?.map(api.reels._transformProject) || [],
      } as ApiResponse<ReelProject[]>;
    },

    /** Get project details with clips */
    getProject: async (projectId: string) => {
      const response = await apiClient.get(`/reels/projects/${projectId}`, {
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any>;
      if (!rawData.data) {
        return rawData as ApiResponse<ReelProjectDetail>;
      }
      return {
        ...rawData,
        data: {
          project: api.reels._transformProject(rawData.data.project),
          clips: (rawData.data.clips || []).map(api.reels._transformClip),
          template: rawData.data.template, // Already camelCase from templates.ts
          musicTrack: rawData.data.musicTrack ? api.reels._transformMusicTrack(rawData.data.musicTrack) : null,
        },
      } as ApiResponse<ReelProjectDetail>;
    },

    /** Update project settings */
    updateProject: async (projectId: string, data: UpdateReelProjectInput) => {
      const response = await apiClient.patch(`/reels/projects/${projectId}`, data);
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformProject(rawData.data) : null,
      } as ApiResponse<ReelProject>;
    },

    /** Update a clip within a project */
    updateClip: async (projectId: string, clipId: string, data: UpdateReelClipInput) => {
      const response = await apiClient.patch(
        `/reels/projects/${projectId}/clips/${clipId}`,
        data
      );
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformClip(rawData.data) : null,
      } as ApiResponse<ReelProjectClip>;
    },

    /** Delete a project */
    deleteProject: async (projectId: string) => {
      const response = await apiClient.delete(`/reels/projects/${projectId}`, {
        timeout: DELETE_TIMEOUT,
      });
      return response.data as ApiResponse<{ deleted: true }>;
    },

    /** Start rendering a project */
    renderProject: async (projectId: string) => {
      const response = await apiClient.post(`/reels/projects/${projectId}/render`, {}, {
        timeout: GENERATION_TIMEOUT,
      });
      return response.data as ApiResponse<{ status: 'processing'; projectId: string }>;
    },

    /** Get render status */
    getRenderStatus: async (projectId: string) => {
      const response = await apiClient.get(`/reels/projects/${projectId}/status`, {
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any>;
      return {
        ...rawData,
        data: rawData.data ? api.reels._transformRenderStatus(rawData.data) : null,
      } as ApiResponse<ReelRenderStatus>;
    },

    /** Poll render status until complete */
    pollRenderStatus: async (
      projectId: string,
      onProgress?: (status: ReelRenderStatus) => void,
      intervalMs: number = 2000,
      maxAttempts: number = 300 // 10 minutes max
    ): Promise<ReelRenderStatus> => {
      return new Promise((resolve, reject) => {
        let attempts = 0;

        const poll = async () => {
          try {
            const response = await api.reels.getRenderStatus(projectId);
            const status = response.data;

            if (!status) {
              reject(new Error('No status data received'));
              return;
            }

            if (onProgress) {
              onProgress(status);
            }

            if (status.status === 'completed' || status.status === 'failed') {
              resolve(status);
              return;
            }

            attempts++;
            if (attempts >= maxAttempts) {
              reject(new Error('Render polling timed out'));
              return;
            }

            setTimeout(poll, intervalMs);
          } catch (error) {
            reject(error);
          }
        };

        poll();
      });
    },
  },

  // -------- TEAM VOICES --------
  teamVoices: {
    list: async (): Promise<ApiResponse<TeamVoice[]>> => {
      // VoiceProvider probes this on every /app load; single-voice non-teams
      // users get a 403 that must not toast "Not available on your plan".
      const response = await apiClient.get('/team-voices', { silentPlanGate: true });
      const raw = response.data as ApiResponse<Record<string, unknown>[]>;
      return {
        ...raw,
        data: raw.data ? raw.data.map(transformTeamVoice) : undefined,
      } as ApiResponse<TeamVoice[]>;
    },

    get: async (voiceId: string): Promise<ApiResponse<TeamVoice>> => {
      const response = await apiClient.get(`/team-voices/${voiceId}`);
      const raw = response.data as ApiResponse<Record<string, unknown>>;
      return {
        ...raw,
        data: raw.data ? transformTeamVoice(raw.data) : undefined,
      } as ApiResponse<TeamVoice>;
    },

    create: async (data: TeamVoiceInput): Promise<ApiResponse<TeamVoice>> => {
      const response = await apiClient.post('/team-voices', {
        name: data.name,
        description: data.description,
        avatar_url: data.avatarUrl,
        knowledge_base_id: data.knowledgeBaseId,
        profile_role: data.profileRole,
        profile_topics: data.profileTopics,
        profile_cta: data.profileCta,
        profile_guardrails: data.profileGuardrails,
        display_name: data.displayName,
        twitter_handle: data.twitterHandle,
        instagram_handle: data.instagramHandle,
        website_url: data.websiteUrl,
      });
      const raw = response.data as ApiResponse<Record<string, unknown>>;
      return {
        ...raw,
        data: raw.data ? transformTeamVoice(raw.data) : undefined,
      } as ApiResponse<TeamVoice>;
    },

    update: async (voiceId: string, data: Partial<TeamVoiceInput>): Promise<ApiResponse<TeamVoice>> => {
      const payload: Record<string, unknown> = {};
      if (data.name !== undefined) payload.name = data.name;
      if (data.description !== undefined) payload.description = data.description;
      if (data.avatarUrl !== undefined) payload.avatar_url = data.avatarUrl;
      if (data.knowledgeBaseId !== undefined) payload.knowledge_base_id = data.knowledgeBaseId;
      if (data.profileRole !== undefined) payload.profile_role = data.profileRole;
      if (data.profileTopics !== undefined) payload.profile_topics = data.profileTopics;
      if (data.profileCta !== undefined) payload.profile_cta = data.profileCta;
      if (data.profileGuardrails !== undefined) payload.profile_guardrails = data.profileGuardrails;
      if (data.displayName !== undefined) payload.display_name = data.displayName;
      if (data.twitterHandle !== undefined) payload.twitter_handle = data.twitterHandle;
      if (data.instagramHandle !== undefined) payload.instagram_handle = data.instagramHandle;
      if (data.websiteUrl !== undefined) payload.website_url = data.websiteUrl;

      const response = await apiClient.put(`/team-voices/${voiceId}`, payload);
      const raw = response.data as ApiResponse<Record<string, unknown>>;
      return {
        ...raw,
        data: raw.data ? transformTeamVoice(raw.data) : undefined,
      } as ApiResponse<TeamVoice>;
    },

    delete: async (voiceId: string): Promise<ApiResponse<{ message: string }>> => {
      const response = await apiClient.delete(`/team-voices/${voiceId}`);
      return response.data;
    },

    setDefault: async (voiceId: string): Promise<ApiResponse<TeamVoice>> => {
      const response = await apiClient.post(`/team-voices/${voiceId}/set-default`);
      const raw = response.data as ApiResponse<Record<string, unknown>>;
      return {
        ...raw,
        data: raw.data ? transformTeamVoice(raw.data) : undefined,
      } as ApiResponse<TeamVoice>;
    },

    getLimits: async (): Promise<ApiResponse<{ voiceCount: number; voiceLimit: number; tier: string }>> => {
      const response = await apiClient.get('/team-voices/limits', { silentPlanGate: true });
      return response.data;
    },

    createDefault: async (): Promise<ApiResponse<TeamVoice>> => {
      const response = await apiClient.post('/team-voices/create-default');
      const raw = response.data as ApiResponse<Record<string, unknown>>;
      return {
        ...raw,
        data: raw.data ? transformTeamVoice(raw.data) : undefined,
      } as ApiResponse<TeamVoice>;
    },
  },

  // -------- B-ROLL --------
  broll: {
    _transform: (b: any): import('../types').AIGeneratedBRoll => ({
      id: b.id,
      userId: b.user_id,
      contentKitId: b.content_kit_id,
      klingTaskId: b.kling_task_id,
      prompt: b.prompt,
      sourceType: b.source_type,
      status: b.status,
      videoUrl: b.video_url,
      thumbnailUrl: b.thumbnail_url,
      durationSeconds: b.duration_seconds,
      aspectRatio: b.aspect_ratio || '9:16',
      costCents: b.cost_cents,
      errorMessage: b.error_message,
      createdAt: b.created_at,
      completedAt: b.completed_at,
    }),

    /** Generate AI B-roll via Kling */
    generate: async (data: import('../types').BRollGenerateInput) => {
      const response = await apiClient.post('/broll/generate', {
        content_kit_id: data.contentKitId,
        prompt: data.prompt,
        source_image_url: data.sourceImageUrl,
        duration: data.duration,
        aspect_ratio: data.aspectRatio || '9:16',
      }, { timeout: GENERATION_TIMEOUT });
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? api.broll._transform(raw.data) : null,
      } as ApiResponse<import('../types').AIGeneratedBRoll>;
    },

    /** Get B-roll generation status */
    getStatus: async (id: string) => {
      const response = await apiClient.get(`/broll/${id}/status`, { timeout: LIST_TIMEOUT });
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? api.broll._transform(raw.data) : null,
      } as ApiResponse<import('../types').AIGeneratedBRoll>;
    },

    /** List user's B-roll clips */
    list: async (params?: { limit?: number; offset?: number }) => {
      const response = await apiClient.get('/broll', { params, timeout: LIST_TIMEOUT });
      const raw = response.data as ApiResponse<any[]>;
      return {
        ...raw,
        data: raw.data?.map(api.broll._transform) || [],
      } as ApiResponse<import('../types').AIGeneratedBRoll[]>;
    },

    /** Delete a B-roll clip */
    delete: async (id: string) => {
      const response = await apiClient.delete(`/broll/${id}`, { timeout: DELETE_TIMEOUT });
      return response.data as ApiResponse<{ deleted: true }>;
    },

    /** Poll B-roll generation until complete */
    pollStatus: async (
      id: string,
      onProgress?: (broll: import('../types').AIGeneratedBRoll) => void,
      intervalMs: number = 5000,
      maxAttempts: number = 200 // ~16 minutes max
    ): Promise<import('../types').AIGeneratedBRoll> => {
      return new Promise((resolve, reject) => {
        let attempts = 0;
        const poll = async () => {
          try {
            const response = await api.broll.getStatus(id);
            const data = response.data;
            if (!data) { reject(new Error('No status data')); return; }
            if (onProgress) onProgress(data);
            if (data.status === 'completed' || data.status === 'failed') {
              resolve(data);
              return;
            }
            attempts++;
            if (attempts >= maxAttempts) { reject(new Error('B-roll generation timed out')); return; }
            setTimeout(poll, intervalMs);
          } catch (error) { reject(error); }
        };
        poll();
      });
    },
  },

  // -------- B-ROLL REEL COMPOSITION --------
  brollReels: {
    /** Fetch B-roll clip library, optionally filtered by category */
    getBRollLibrary: async (category?: string) => {
      const response = await apiClient.get('/reels/broll-library', {
        params: category ? { category } : undefined,
        timeout: LIST_TIMEOUT,
      });
      // Backend returns { success, data: { categories, clips } } — unwrap the envelope
      const envelope = response.data as { success: boolean; data: { categories: string[]; clips: Array<{ id: string; url: string; thumbnailUrl: string; category: string; label?: string }> } };
      return envelope.data;
    },

    /** Get the first reel project for a given content kit */
    getByKitId: async (kitId: string) => {
      const response = await apiClient.get('/reels/projects', {
        params: { content_kit_id: kitId, limit: 1 },
        timeout: LIST_TIMEOUT,
      });
      const rawData = response.data as ApiResponse<any[]>;
      const projects = rawData.data?.map(api.reels._transformProject) || [];
      return projects[0] || null;
    },

    /** Compose a B-roll reel with text overlays — returns project ID for polling */
    compose: async (data: import('../types').ComposeBRollReelInput) => {
      const response = await apiClient.post('/reels/compose-broll', {
        broll_clip_ids: data.brollClipIds,
        template_style: data.templateStyle,
        content_kit_id: data.contentKitId,
        music_track_id: data.musicTrackId,
        generate_text: data.generateText,
        topic: data.topic,
        text_overlays: data.textOverlays,
        text_scale: data.textScale,
        duration_s: data.durationS,
      }, { timeout: GENERATION_TIMEOUT });
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? {
          projectId: raw.data.project_id || raw.data.projectId,
          status: raw.data.status,
        } : null,
      } as ApiResponse<import('../types').ComposeBRollReelResponse>;
    },

    /** Get text overlay style definitions */
    getStyles: async () => {
      const response = await apiClient.get('/reels/text-overlay-styles', { timeout: LIST_TIMEOUT });
      return response.data as ApiResponse<import('../types').TextOverlayStyle[]>;
    },

    /** Preview AI-generated text overlays without starting a render */
    previewTextOverlays: async (data: { topic: string; clipCount: number }) => {
      const response = await apiClient.post('/reels/preview-text-overlays', {
        topic: data.topic,
        clip_count: data.clipCount,
      }, { timeout: GENERATION_TIMEOUT });
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? {
          overlays: raw.data.overlays as Array<{ text: string; position: string }>,
        } : null,
      } as ApiResponse<{ overlays: Array<{ text: string; position: string }> }>;
    },

    /** Upload a user's own B-Roll video clip */
    uploadClip: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const response = await apiClient.post('/reels/broll-uploads', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120000, // 2 min for large uploads
      });
      return response.data as {
        success: boolean;
        data: {
          clip: { id: string; url: string; thumbnailUrl: string; category: string; label: string };
        };
      };
    },

    /** List the authenticated user's uploaded B-Roll clips */
    getUserClips: async () => {
      const response = await apiClient.get('/reels/broll-uploads', { timeout: 30000 });
      const envelope = response.data as { success: boolean; data: { clips: Array<{ id: string; url: string; thumbnailUrl: string; category: string; label: string }> } };
      return envelope.data;
    },

    /** Delete a user's uploaded B-Roll clip */
    deleteClip: async (clipId: string) => {
      const response = await apiClient.delete(`/reels/broll-uploads/${clipId}`);
      return response.data as { success: boolean };
    },
  },

  // -------- CURATED ASSETS --------
  curatedAssets: {
    _transform: (a: any): import('../types').CuratedAsset => ({
      id: a.id,
      type: a.type,
      title: a.title,
      description: a.description,
      category: a.category,
      niche: a.niche,
      month: a.month,
      year: a.year,
      mediaUrl: a.media_url,
      content: a.content,
      thumbnailUrl: a.thumbnail_url,
      minTier: a.min_tier || 'free',
      isActive: a.is_active,
      sortOrder: a.sort_order,
      createdAt: a.created_at,
    }),

    /** List curated assets (with filters) */
    list: async (params?: {
      type?: import('../types').CuratedAssetType;
      category?: string;
      month?: number;
      year?: number;
      limit?: number;
      offset?: number;
    }) => {
      const response = await apiClient.get('/curated-assets', { params, timeout: LIST_TIMEOUT });
      const raw = response.data as ApiResponse<any[]>;
      return {
        ...raw,
        data: raw.data?.map(api.curatedAssets._transform) || [],
      } as ApiResponse<import('../types').CuratedAsset[]>;
    },

    /** Create curated asset (admin) */
    create: async (data: import('../types').CuratedAssetInput) => {
      const response = await apiClient.post('/curated-assets', {
        type: data.type,
        title: data.title,
        description: data.description,
        category: data.category,
        niche: data.niche,
        month: data.month,
        year: data.year,
        media_url: data.mediaUrl,
        content: data.content,
        thumbnail_url: data.thumbnailUrl,
        min_tier: data.minTier || 'free',
        sort_order: data.sortOrder || 0,
      });
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? api.curatedAssets._transform(raw.data) : null,
      } as ApiResponse<import('../types').CuratedAsset>;
    },

    /** Update curated asset (admin) */
    update: async (id: string, data: Partial<import('../types').CuratedAssetInput>) => {
      const payload: Record<string, unknown> = {};
      if (data.type !== undefined) payload.type = data.type;
      if (data.title !== undefined) payload.title = data.title;
      if (data.description !== undefined) payload.description = data.description;
      if (data.category !== undefined) payload.category = data.category;
      if (data.niche !== undefined) payload.niche = data.niche;
      if (data.month !== undefined) payload.month = data.month;
      if (data.year !== undefined) payload.year = data.year;
      if (data.mediaUrl !== undefined) payload.media_url = data.mediaUrl;
      if (data.content !== undefined) payload.content = data.content;
      if (data.thumbnailUrl !== undefined) payload.thumbnail_url = data.thumbnailUrl;
      if (data.minTier !== undefined) payload.min_tier = data.minTier;
      if (data.sortOrder !== undefined) payload.sort_order = data.sortOrder;
      const response = await apiClient.patch(`/curated-assets/${id}`, payload);
      const raw = response.data as ApiResponse<any>;
      return {
        ...raw,
        data: raw.data ? api.curatedAssets._transform(raw.data) : null,
      } as ApiResponse<import('../types').CuratedAsset>;
    },

    /** Delete curated asset (admin) */
    delete: async (id: string) => {
      const response = await apiClient.delete(`/curated-assets/${id}`, { timeout: DELETE_TIMEOUT });
      return response.data as ApiResponse<{ deleted: true }>;
    },

    /** Bulk create curated assets (admin) */
    bulkCreate: async (assets: import('../types').CuratedAssetInput[]) => {
      const response = await apiClient.post('/curated-assets/bulk', {
        assets: assets.map(a => ({
          type: a.type,
          title: a.title,
          description: a.description,
          category: a.category,
          niche: a.niche,
          month: a.month,
          year: a.year,
          media_url: a.mediaUrl,
          content: a.content,
          thumbnail_url: a.thumbnailUrl,
          min_tier: a.minTier || 'free',
          sort_order: a.sortOrder || 0,
        })),
      });
      return response.data as ApiResponse<{ created: number }>;
    },
  },

  // -------- SOCIAL POSTING (Outstand) --------
  socialPosting: {
    /** Get OAuth URL for connecting a social platform */
    getAuthUrl: async (platform: string) => {
      const response = await apiClient.post('/social-posting/auth-url', { platform });
      return response.data as ApiResponse<{ url: string }>;
    },

    /** List user's connected social accounts */
    listAccounts: async () => {
      const response = await apiClient.get('/social-posting/accounts');
      return response.data as ApiResponse<{
        accounts: Array<{
          id: string;
          outstandAccountId: string;
          platform: string;
          platformUsername: string;
          platformAvatarUrl: string | null;
          connectedAt: string;
          provider?: 'outstand' | 'native';
        }>;
      }>;
    },

    /** Disconnect a social account */
    disconnectAccount: async (id: string) => {
      const response = await apiClient.delete(`/social-posting/accounts/${id}`);
      return response.data as ApiResponse;
    },

    /** Schedule a post to a social platform */
    schedule: async (data: {
      contentKitId?: string;
      platform: string;
      text: string;
      mediaUrls?: string[];
      scheduledAt: string;
    }) => {
      const response = await apiClient.post('/social-posting/schedule', data, {
        timeout: 120000, // 2 min — video uploads to Outstand take time
      });
      return response.data as ApiResponse<{
        id: string;
        outstandPostId: string;
        platform: string;
        scheduledAt: string;
        status: string;
      }>;
    },

    /** List scheduled/posted items */
    listPosts: async (filters?: { status?: string; limit?: number }) => {
      const response = await apiClient.get('/social-posting/posts', { params: filters });
      return response.data as ApiResponse<{
        posts: Array<{
          id: string;
          contentKitId: string | null;
          outstandPostId: string;
          platform: string;
          text: string;
          mediaUrls: string[] | null;
          scheduledAt: string;
          status: string;
          postedAt: string | null;
          errorMessage: string | null;
          analytics: Record<string, unknown> | null;
          createdAt: string;
        }>;
      }>;
    },

    /** Cancel a scheduled post */
    cancelPost: async (id: string) => {
      const response = await apiClient.delete(`/social-posting/posts/${id}`);
      return response.data as ApiResponse;
    },

    /** Request an AI-suggested rollout for a kit. Universal across tiers. */
    suggestSchedule: async (params: {
      kit_id: string;
      timezone?: string;
      platforms?: string[];
    }) => {
      const response = await apiClient.post('/social-posting/suggest-schedule', params);
      return response.data as ApiResponse<{
        kit_id: string;
        kit_title: string;
        timezone: string;
        rows: Array<{
          output_id: string;
          output_label: string;
          platform: string;
          suggested_at: string;
          output_kind: 'written_post' | 'carousel' | 'clip' | 'reel' | 'other';
          content_preview: string;
          reason_text: string;
        }>;
      }>;
    },

    /** Schedule one content piece to N platforms sharing one fanout_id. Paid plans only. */
    scheduleFanout: async (data: {
      content_kit_id?: string;
      source_output_id?: string;
      text?: string;
      media_urls?: string[];
      /** YouTube Short override for eager video posts (reels). title → the YT video title. */
      youtube_title?: string;
      youtube_duration_seconds?: number;
      /**
       * Optional recipe describing how to produce post-ready media. When set,
       * the backend defers post creation to a worker that burns captions on
       * clips / composes carousel slides before handing off to Outstand.
       * Rows start in pending_finalize and transition to scheduled once the
       * worker finishes. Pass this from ClipEditorModal / CarouselEditorModal.
       */
      finalization_recipe?:
        | {
            kind: 'clip';
            upload_id: string;
            clip_id: string;
            caption_style?: string;
            caption_position?: 'top' | 'center' | 'bottom';
            view_mode?: 'single' | 'split';
            skip_captions?: boolean;
          }
        | {
            kind: 'carousel';
            kit_id: string;
            design_preset?: 'auto' | 'tweet-style' | 'text-box' | 'branded-overlay' | 'quote-card' | 'stats-card';
            aspect_ratio?: '9:16' | '1:1' | '4:5';
            slide_overrides?: Array<{
              text?: string;
              text_position?: { x: number; y: number };
              structured?: {
                headline?: string;
                body?: string;
                subtitle?: string;
                details?: string;
                cta?: string;
                redKeywords?: string[];
              };
              backgroundImageUrl?: string;
              redKeyword?: string;
            }>;
            background?: { type: 'preset' | 'ai' | 'image'; presetId?: string; imageUrl?: string };
          };
      rows: Array<{
        platform: string;
        scheduled_at: string;
        text?: string;
        media_urls?: string[];
      }>;
      created_via: 'ai_suggest' | 'manual_inline' | 'manual_bulk' | 'downgrade_conversion';
      is_ai_suggested?: boolean;
    }) => {
      const response = await apiClient.post('/social-posting/schedule-fanout', data, {
        timeout: 180000,
      });
      return response.data as ApiResponse<{
        fanout_id: string;
        created_post_ids: string[];
        /** Per-platform rows that failed while others succeeded (backend runFanoutRows). */
        failures?: Array<{ platform: string; error: string }>;
      }>;
    },

    /** Create a manual-post reminder (lower-tier path, no Outstand). */
    createReminder: async (data: {
      content_kit_id?: string;
      source_output_id?: string;
      platform: string;
      text?: string;
      media_urls?: string[];
      scheduled_at: string;
      created_via: 'ai_suggest' | 'manual_inline' | 'manual_bulk' | 'downgrade_conversion';
    }) => {
      const response = await apiClient.post('/social-posting/reminders', data);
      return response.data as ApiResponse<{
        reminder_id: string;
        fanout_id: string;
      }>;
    },

    /** Fanout-grouped calendar view. */
    getCalendar: async (params?: { start?: string; end?: string; kit_id?: string; source_output_id?: string }) => {
      const response = await apiClient.get('/social-posting/calendar', { params });
      return response.data as ApiResponse<{
        events: Array<{
          fanout_id: string;
          content_kit_id?: string;
          kit_title?: string;
          source_output_id?: string;
          content_preview: string;
          content_full?: string;
          media_urls?: string[];
          output_kind: 'written_post' | 'carousel' | 'clip' | 'reel' | 'other';
          platforms: Array<{
            post_id: string;
            platform: string;
            status: string;
            scheduled_at: string;
            posted_at?: string;
            platform_post_url?: string;
            error_message?: string;
            /** Edit-following state. Present on every post row (an untracked row has follows_edits false and state null); absent only on reminders. */
            sync?: PlatformSync;
            /** ISO time. Present only on a held failed row: Retry is refused until then. */
            held_until?: string;
          }>;
          aggregate_status: string;
          ai_suggested: boolean;
          is_reminder: boolean;
        }>;
        this_week: { scheduled: number; posted: number; failed: number };
        next_up?: { title: string; scheduled_at: string; platforms: string[] };
        /** Drift first seen closer than this to post time is "already sending". */
        sync_cutoff_minutes?: number;
      }>;
    },

    /** Retry a failed post. Paid plans only. */
    retryPost: async (id: string) => {
      const response = await apiClient.post(`/social-posting/posts/${id}/retry`);
      return response.data as ApiResponse<{ post_id: string; status: string }>;
    },

    /** Reschedule a scheduled/failed post to a new time. Paid plans only. */
    reschedulePost: async (id: string, scheduled_at: string) => {
      const response = await apiClient.post(`/social-posting/posts/${id}/reschedule`, { scheduled_at });
      return response.data as ApiResponse<{ post_id: string; scheduled_at: string; status: string }>;
    },

    /**
     * Shift a whole fanout by N days (preserves per-platform stagger).
     * Used by the week-grid drag-to-reschedule UX. Paid plans only.
     */
    rescheduleFanout: async (fanoutId: string, day_delta: number) => {
      const response = await apiClient.post(`/social-posting/fanouts/${fanoutId}/reschedule`, { day_delta }, {
        timeout: 180000, // can take a while — cancels + recreates every post in the fanout
      });
      return response.data as ApiResponse<{
        fanout_id: string;
        day_delta: number;
        results: Array<{
          post_id: string;
          new_scheduled_at: string;
          succeeded: boolean;
          error?: string;
          /** `SYNC_IN_PROGRESS`: the post is being updated with the latest edits, so it was left as it is. */
          code?: string;
          message?: string;
        }>;
      }>;
    },
  },

  // -------- Insights --------
  insights: {
    /** Personal insights scorecard: reach headline, records, streak, follower deltas. */
    getScorecard: async () => {
      const response = await apiClient.get('/insights/scorecard');
      return response.data as ApiResponse<Scorecard>;
    },
  },

  // -------- WBTW (Work Before The Work) --------
  // Funnel telemetry write endpoint. Fire-and-forget from the UI;
  // backend stores asynchronously. Used to instrument the paywall
  // conversion funnel (banner shown / wall shown / plan clicked / etc).
  telemetry: {
    event: async (body: { event_name: string; event_data?: Record<string, unknown> }): Promise<void> => {
      await apiClient.post('/telemetry/event', body);
    },
  },

  // Public stats — vanity numbers for marketing-page social proof.
  // No auth required; safe to call from logged-out landing pages.
  stats: {
    /**
     * Total registered users (rounded down to nearest 10). Used by the
     * paywall's "Join N+ creators" line. Cached server-side for 10 min,
     * so calls are cheap.
     */
    userCount: async (): Promise<{ count: number }> => {
      const response = await apiClient.get('/stats/user-count');
      return response.data;
    },
  },

  // Public-data lookup: backend reads brand site / Instagram / RE/MAX / NAR
  // and returns a populated profile so the user doesn't fill a form.
  // Routes return 404 until WBTW_ENABLED_AT_SIGNUP=true on the backend.
  wbtw: {
    /**
     * Kick off a public-data lookup. Synchronous on the backend (5–15s).
     * Body fields are optional — backend defaults to the current user's email.
     */
    // NOTE: every wbtw endpoint reaches into response.data.data — the
    // backend wraps every response in `{ success, data, timestamp }`. An
    // earlier version of these wrappers returned `response.data` typed as
    // the inner shape, which silently broke the lookup → review flow
    // (consumers read `result.fields` and got undefined → "couldn't find
    // much yet" toast on every signup, even when WBTW found 11 fields).
    lookup: async (body?: {
      email?: string;
      domain?: string;
      instagram_handle?: string;
      /** Bypass the 30-day cache and re-run the lookup. Used by the "Refresh my profile" button. */
      force?: boolean;
    }) => {
      const response = await apiClient.post('/wbtw/lookup', body ?? {}, {
        timeout: 30000, // backend lookup is 5–15s, give some headroom
      });
      return response.data.data as {
        profile_id: string;
        fields: Record<string, unknown>;
        field_confidence: Record<string, number>;
        source_trace: Record<string, string>;
        ready: boolean;
        expires_at: string;
        voice_sources?: { youtube: string[]; blog: string[]; social?: string[] };
        coverage?: Record<string, { covered: boolean; confidence: number }>;
        needs_confirmation?: boolean;
        ambiguous_candidates?: Array<{ url: string; name: string }>;
      };
    },

    /** Record that the user declined the privacy disclosure. Idempotent. */
    decline: async () => {
      await apiClient.post('/wbtw/decline');
    },

    /**
     * Latest outcome for the current user. Drives the retry CTA in /app/voice
     * (capped/errored) and the slow-path quiet toast (pending → has_fields).
     */
    outcome: async () => {
      const response = await apiClient.get('/wbtw/outcome');
      return response.data.data as {
        outcome: 'pending' | 'confirmed' | 'empty' | 'declined' | 'capped' | 'errored' | null;
        fetched_at: string | null;
        has_fields: boolean;
        confirmed: boolean;
      };
    },

    /**
     * Read the latest cached profile for the current user. No work performed.
     * Use to render the review screen on subsequent visits / refresh.
     */
    getProfile: async () => {
      const response = await apiClient.get('/wbtw/profile');
      return response.data.data as {
        profile_id: string;
        fields: Record<string, unknown>;
        field_confidence: Record<string, number>;
        source_trace: Record<string, string>;
        ready: boolean;
        expires_at: string;
        voice_sources?: { youtube: string[]; blog: string[]; social?: string[] };
        coverage?: Record<string, { covered: boolean; confidence: number }>;
        needs_confirmation?: boolean;
        ambiguous_candidates?: Array<{ url: string; name: string }>;
      };
    },

    /**
     * User accepts/overrides the profile. Backend writes users.profile_*
     * columns and ingests bios/captions as KB voice samples.
     */
    confirm: async (body: {
      fields_to_accept: string[];
      fields_to_override: Record<string, string>;
      voice_sources_to_ingest?: { youtube?: string[]; blog?: string[]; social?: string[] };
      identity_confirmed?: boolean;
    }) => {
      const response = await apiClient.post('/wbtw/profile/confirm', body);
      return response.data.data as {
        confirmed_at: string;
        fields_written: string[];
        overrides_recorded: string[];
        kb_files_ingested: number;
      };
    },

    /**
     * Hard-delete the user's public_profiles row(s) and any KB chunks
     * with metadata.source === 'wbtw_lookup'. Reversible (re-lookup repopulates).
     */
    delete: async () => {
      const response = await apiClient.delete('/wbtw/profile');
      return response.data.data as { deleted: boolean };
    },
  },
};

// -------- CAROUSEL PHOTO TYPES --------

export interface CarouselPhoto {
  id: string;
  url: string;
  original_filename: string | null;
  created_at: string;
}

// -------- TEAM VOICE TYPES --------

export interface TeamVoice {
  id: string;
  userId: string;
  name: string;
  description?: string;
  avatarUrl?: string;
  knowledgeBaseId?: string;
  profileRole?: string;
  profileTopics?: string;
  profileCta?: string;
  profileGuardrails?: string;
  displayName?: string;
  twitterHandle?: string;
  instagramHandle?: string;
  websiteUrl?: string;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeamVoiceInput {
  name: string;
  description?: string;
  avatarUrl?: string;
  knowledgeBaseId?: string;
  profileRole?: string;
  profileTopics?: string;
  profileCta?: string;
  profileGuardrails?: string;
  displayName?: string;
  twitterHandle?: string;
  instagramHandle?: string;
  websiteUrl?: string;
}

// -------- ADMIN USAGE TYPES --------

export interface AdminUsageOverview {
  month: string;
  totalSpend: number;
  totalTokens: number;
  totalRequests: number;
  activeUsers: number;
  spendByService: AdminServiceBreakdown[];
}

export interface AdminServiceBreakdown {
  service: string;
  totalCost: number;
  totalTokens: number;
  requestCount: number;
}

export interface AdminUserBreakdown {
  userId: string;
  email: string | null;
  totalCost: number;
  totalTokens: number;
  requestCount: number;
}

export interface AdminDailyTrend {
  date: string;
  service: string;
  cost: number;
  tokens: number;
  requests: number;
}

export interface AdminBusinessMetrics {
  mrr: number;
  arr: number;
  activeSubscribers: number;
  tierBreakdown: { tier: string; count: number; mrr: number }[];
  totalUsers: number;
  freeUsers: number;
  trialSubscribers: { email: string; tier: string; trialEnd: string; daysRemaining: number; source: 'stripe' | 'admin' }[];
  conversionRate: number | null;
  convertedCount: number;
  canceledTrialCount: number;
}

export interface AdminUserSegment {
  name: string;
  description: string;
  count: number;
  users: { email: string; fullName: string | null; createdAt: string; lastActiveAt: string | null; generationCount: number }[];
}

export interface AdminSegmentationData {
  segments: AdminUserSegment[];
  totalUsers: number;
  lastUpdated: string;
}

export interface AdminErrorHealth {
  status: 'green' | 'yellow' | 'red';
  counts: { last1h: number; last24h: number; last7d: number };
  recentErrors: { id: string; error_message: string; error_type: string; endpoint: string; created_at: string }[];
}

export interface HelpArticle {
  id: string;
  title: string;
  slug: string;
  category: string;
  content: string;
  summary: string;
}

export type FeedbackCategory = 'bug' | 'feature_request' | 'general' | 'help_chat';
export type FeedbackStatus = 'new' | 'in_progress' | 'resolved' | 'dismissed';

export interface FeedbackRecord {
  id: string;
  user_id: string;
  category: FeedbackCategory;
  text: string;
  rating: number | null;
  page_context: string | null;
  screenshot_url: string | null;
  metadata: Record<string, unknown>;
  admin_notes: string | null;
  status: FeedbackStatus;
  created_at: string;
  updated_at: string;
  user_email?: string | null;
  user_name?: string | null;
}

// Types for creator monitoring
export interface MonitoredCreator {
  id: string;
  user_id: string;
  platform: 'youtube' | 'instagram';
  creator_url: string;
  creator_name?: string;
  creator_username?: string;
  creator_avatar_url?: string;
  channel_id?: string;
  automation_enabled: boolean;
  polling_interval_seconds: number;
  next_check_at: string;
  last_checked_at?: string;
  total_checks: number;
  successful_checks: number;
  new_content_count: number;
  created_at: string;
  updated_at: string;
}

export interface ContentHistoryEntry {
  id: string;
  creator_id: string;
  user_id: string;
  platform: string;
  content_url: string;
  content_id?: string;
  title?: string;
  description?: string;
  transcript?: string;
  summary?: string;
  summary_generated_at?: string;
  thumbnail_url?: string;
  duration_seconds?: number;
  view_count?: number;
  published_at?: string;
  extraction_status: 'pending' | 'processing' | 'completed' | 'failed';
  repurpose_status: 'pending' | 'generating' | 'completed' | 'skipped';
  is_new_content: boolean;
  auto_repurpose: boolean;
  user_reviewed: boolean;
  created_at: string;
}

export interface NotificationPreferences {
  id: string;
  user_id: string;
  email_enabled: boolean;
  email_frequency: 'immediate' | 'daily' | 'weekly' | 'off';
  email_new_content: boolean;
  email_repurpose_complete: boolean;
  sms_enabled: boolean;
  sms_phone?: string;
  sms_new_content: boolean;
  push_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  timezone: string;
}

export interface RepurposeSuggestion {
  id: string;
  contentHistoryId: string;
  suggestedAngle: string;
  suggestedPlatforms: string[];
  keyIdeas: string[];
  differentiationNotes: string;
  relevanceScore: number;
  originalityPotential: number;
}

export interface RepurposeResult {
  // Common fields
  requestId: string; // ID of the generation_request record (for Content Kit)
  contentHistoryId: string;
  error?: string;

  // Async response fields
  status?: 'processing' | 'completed' | 'failed';

  // Sync response fields (legacy - when content is returned immediately)
  success?: boolean;
  generatedContent?: {
    results: Array<{
      platform: string;
      content: string;
    }>;
  } | null;
  extractedIdeas?: string[];
  originalTitle?: string;
}

// Types for clip finder
export interface VideoUpload {
  id: string;
  userId: string;
  knowledgeBaseId?: string;
  sourceType: 'upload' | 'youtube' | 'instagram' | 'url' | 'loom' | 'zoom';
  sourceUrl?: string;
  originalFilename?: string;
  storagePath?: string;
  storageBucket?: string;
  fileSizeBytes?: number;
  mimeType?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  status: 'pending' | 'uploading' | 'transcribing' | 'analyzing' | 'extracting' | 'captioning' | 'generating' | 'completed' | 'failed';
  statusMessage?: string;
  errorCode?: string;
  progressPercent: number;
  transcriptText?: string;
  transcriptSegments?: TranscriptSegment[];
  transcriptLanguage?: string;
  minutesUsed: number;
  createdAt: string;
  updatedAt: string;
  processedAt?: string;
  deletedAt?: string;
  thumbnailUrl?: string;
  // Mux Video (when using Mux for ingest)
  muxUploadId?: string;
  muxAssetId?: string;
  muxPlaybackId?: string;
  muxMp4Url?: string;
  contentKitTitle?: string; // Smart title from linked content kit
  platforms?: string[]; // Platforms with content from linked content kit
}

/** Result summary of the auto-clean pass (filler + pause removal) applied at clip creation. */
export interface CleanReport {
  fillerRemoved: number;
  pausesTrimmed: number;
  secondsSaved: number;
  /** Stammered repeats cut ("to to"). Absent on older reports. */
  repeatsRemoved?: number;
}

/** A transcript segment on a clip's own timeline (seconds from clip start). */
export interface ClipTranscriptSegment {
  text: string;
  start: number;
  end: number;
  words?: Array<{ word: string; start: number; end: number }>;
}

export interface VideoClip {
  id: string;
  userId: string;
  videoUploadId: string;
  startTime: number;
  endTime: number;
  duration: number;
  /** Pre-trim bounds. Present once a clip has ever been trimmed; undefined otherwise. */
  originalStartTime?: number;
  originalEndTime?: number;
  /** 'processing' while a trim/reset job runs; 'failed' after an error (see trimError via getTrimStatus). */
  trimStatus?: 'idle' | 'processing' | 'failed';
  /** True once a shrink trim is active (trimmedUrl set server-side). */
  isTrimmed?: boolean;
  title?: string;
  transcriptText?: string;
  viralityScore?: number;
  qualityScore?: number;
  engagementPotential?: number;
  selectionReason?: string;
  suggestedCaption?: string; // AI-generated caption for social media posting
  format: 'portrait' | 'landscape' | 'square';
  width?: number;
  height?: number;
  faceCropApplied?: boolean; // Whether GPT-4 Vision face detection was used
  faceCropCenter?: { x: number; y: number }; // Face center coordinates (0-1)
  captionStyle: 'modern' | 'classic' | 'bold' | 'minimal' | 'highlight' | 'karaoke' | 'underline' | 'word_by_word';
  /**
   * Free-form caption editing config. JSONB; extends without DB migration.
   *   positionXY: { x, y }  — drag-to-position; takes precedence over captionPosition enum
   *   segmentOverrides     — per-segment typo fixes; applied at burn time, falls back to original
   */
  captionConfig?: {
    positionXY?: { x: number; y: number };
    /** Caption box scale (font + padding multiplier). 1.0 default. */
    sizeScale?: number;
    segmentOverrides?: Array<{ index: number; text: string }>;
    [key: string]: unknown;
  };
  hasCaptions: boolean;
  captionsBurnedIn: boolean;
  captionUrl?: string;
  captionPosition?: 'bottom' | 'center' | 'top';
  exports: ClipExport[];
  thumbnailPath?: string;
  thumbnailUrl?: string;
  srtPath?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  sortOrder: number;
  isSelected: boolean;
  createdAt: string;
  updatedAt: string;
  exportedAt?: string;
  // --- Auto-clean (Phase 1): backend removes filler + long pauses at creation ---
  /** URL of the cleaned render. Present only when autoCleanApplied is true. */
  cleanedUrl?: string;
  /** True when the backend applied an auto-clean pass to this clip. */
  autoCleanApplied?: boolean;
  /** What the auto-clean pass removed. Present only when autoCleanApplied is true. */
  cleanReport?: CleanReport;
  /** Cleaned transcript with real word timings. Present only when autoCleanApplied is true. */
  cleanedSegments?: ClipTranscriptSegment[] | null;
  /**
   * Clips built by the clip editor are joined from several source ranges.
   * Trim re-cuts one contiguous range, so it is not offered for them.
   */
  sourceRanges?: Array<{ start: number; end: number }> | null;
  /** The master's cuts, written by the first trim. Null or absent means `sourceRanges`. */
  originalSourceRanges?: Array<{ start: number; end: number }> | null;
  /** The clip's own render after a trim (exports[0] stays the untrimmed master). */
  trimmedUrl?: string | null;
  /** Caption version: bumped by every caption save and every trim. Sent back as expectedCaptionRev. */
  captionRev?: number;
}

export interface ClipExport {
  format: 'portrait' | 'landscape' | 'square';
  quality: '720p' | '1080p' | '4k';
  storagePath: string;
  url: string;
  fileSizeBytes?: number;
}

/**
 * Body of POST .../trim: a window for a one-cut clip, or `cuts` (one entry per
 * cut of the master, in order) for a clip joined from several cuts. A cut is
 * kept with its new source bounds, or removed.
 */
export type ClipTrimBody =
  | { startTime: number; endTime: number }
  | { cuts: Array<{ start: number; end: number } | { removed: true }> };

/** One cut of the clip's master, as GET .../trim lists it. `n` starts at 1. */
export interface ClipTrimCut {
  n: number;
  start: number;
  end: number;
  removed: boolean;
  originalStart: number;
  originalEnd: number;
}

/** Response shape for GET /clips/:uploadId/clips/:clipId/trim. */
export interface ClipTrimStatus {
  trimStatus: 'idle' | 'processing' | 'failed';
  trimError: string | null;
  startTime: number;
  endTime: number;
  originalStartTime: number;
  originalEndTime: number;
  duration: number;
  isTrimmed: boolean;
  trimNotes: string[] | null;
  media: { url: string; thumbnailUrl: string | null };
  /** One entry per master cut. Absent on servers without per-cut trim. */
  cuts?: ClipTrimCut[];
  captionRev?: number;
  /** Per-cut trim is on for this user. Absent or false: no cuts editor. */
  rangeTrim?: boolean;
  /** Only with `includeTimeline`: the upload's words inside each original cut. */
  timeline?: { cuts: Array<{ n: number; words: Array<{ word: string; start: number; end: number }> }> };
}

export interface BlogSeo {
  seoTitle: string;
  metaDescription: string;
  slug: string;
  primaryKeyword: string;
  relatedKeywords: string[];
  imageAlt: string;
}

export interface ContentKit {
  id: string;
  userId: string;
  videoUploadId: string;
  knowledgeBaseId?: string;
  title: string;
  description?: string;
  contentLinkedin?: string;
  contentTwitter?: string;
  contentInstagram?: string;
  contentBlog?: string;
  contentEmail?: string;
  contentTiktok?: string;
  contentYoutube?: string;
  contentVideoScript?: string;
  generationRequestId?: string;
  voiceSamplesUsed?: unknown;
  clipsGenerated: number;
  contentGenerated: boolean;
  carouselStatus?: string;
  clipsStatus?: string;
  inputType?: string;
  /** What the user asked for. null = old kit, show every output. */
  requestedOutputs?: Array<'clips' | 'posts' | 'carousel' | 'blog' | 'reel'> | null;
  /** Search-ready blog metadata. null = old kit generated before SEO details existed. */
  blogSeo?: BlogSeo | null;
  thumbnailUrl?: string;
  createdAt: string;
  updatedAt: string;
}

/** Slim content kit for list views — boolean platform flags instead of full content text */
export interface ContentKitListItem {
  id: string;
  userId: string;
  videoUploadId: string;
  title: string;
  description?: string;
  hasLinkedin: boolean;
  hasTwitter: boolean;
  hasInstagram: boolean;
  hasBlog: boolean;
  hasEmail: boolean;
  hasTiktok: boolean;
  hasYoutube: boolean;
  hasVideoScript: boolean;
  generationRequestId?: string;
  voiceId?: string;
  clipsGenerated: number;
  contentGenerated: boolean;
  createdAt: string;
  updatedAt: string;
  thumbnailUrl?: string;
  video_uploads?: {
    id: string;
    original_filename: string;
    duration_seconds: number;
    status: string;
  };
}

export interface ClipJob {
  id: string;
  userId: string;
  videoUploadId: string;
  jobType: 'full_process' | 'transcribe' | 'extract_clips' | 'add_captions' | 'export' | 'generate_content';
  config: Record<string, unknown>;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progressPercent: number;
  currentStep?: string;
  stepsCompleted: string[];
  result?: Record<string, unknown>;
  errorMessage?: string;
  errorDetails?: Record<string, unknown>;
  startedAt?: string;
  completedAt?: string;
  processingTimeMs?: number;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TranscriptSegment {
  text: string;
  start: number;
  end: number;
  words?: Array<{
    word: string;
    start: number;
    end: number;
    confidence?: number;
  }>;
}

export interface VideoSnapshot {
  id: string;
  userId: string;
  videoUploadId: string;
  timeOffsetSeconds: number;
  storagePath: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  createdAt: string;
}

// ============================================
// STRIPE / BILLING TYPES
// ============================================

export type SubscriptionTier = 'free' | 'pro' | 'studio' | 'enterprise' | 'teams_2' | 'teams_5' | 'teams_10' | 'echo_teams';
export type BillingInterval = 'month' | 'year';
export type PlanId = 'echo' | 'echo-studio' | 'echo-pro' | 'echo-teams' | 'echo-teams-2' | 'echo-teams-5' | 'echo-teams-10';

export interface StripePlan {
  id: PlanId;
  name: string;
  tier: SubscriptionTier;
  monthlyPriceId: string;
  annualPriceId: string;
  monthlyPrice: number;
  annualPrice: number;
  features: string[];
  limits: {
    videoMinutesPerMonth: number;
    clipsPerVideo: number;
    knowledgeBases: number;
    creatorRadar: number;
    exportQuality: string;
    emailImportMaxEmails: number;
    maxVoices?: number;
  };
  trialDays?: number;
}

export interface StripePlansResponse {
  success: boolean;
  data: {
    plans: StripePlan[];
  };
}

export interface StripeSubscriptionStatus {
  isSubscribed: boolean;
  tier: SubscriptionTier;
  status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete' | null;
  currentPeriodEnd?: string;
  cancelAtPeriodEnd?: boolean;
  /** Stripe's scheduled end date, set by a billing-portal cancellation.
   *  Read it via getScheduledCancellation, never on its own: a cancellation
   *  can be expressed by this field or by cancelAtPeriodEnd. */
  cancelAt?: string | null;
  trialEnd?: string;
  isAdminAssigned?: boolean;
  /** Set when the tier comes from an active reseller grant (e.g. The Listings
   *  Lab). Nothing to pay; the billing page must not offer plans the grant
   *  already covers. */
  partnerGrant?: {
    partner: string;
    tier: SubscriptionTier;
    expiresAt: string | null;
  };
  freeGenerationsUsed?: number;
  freeGenerationsLimit?: number;
  /** True when this user was grandfathered into Studio-equivalent feature
   *  access regardless of their subscription tier. Set for all users who
   *  existed before 2026-05-10. UI should treat as if user has Studio. */
  isLegacyGrandfathered?: boolean;
}

export interface StripeSubscriptionResponse {
  success: boolean;
  data: StripeSubscriptionStatus;
}

export interface StripeCheckoutResponse {
  success: boolean;
  data: {
    sessionId: string;
    url: string;
  };
}

export interface StripePortalResponse {
  success: boolean;
  data: {
    url: string;
  };
}

export interface StripeUsageLimits {
  generationsPerMonth: number;
  knowledgeBases: number;
  monitoredCreators: number;
  videoMinutesPerMonth: number;
  clipsPerVideo: number;
  exportQuality: string;
  emailImportMaxEmails: number;
}

export interface StripeUsageLimitsResponse {
  success: boolean;
  data: {
    userId: string;
    tier: SubscriptionTier;
    currentMonth: string;
    generationsUsed: number;
    generationsLimit: number;
    generationsRemaining: number;
    tokensUsed: number;
    costUsd: number;
    isUnlimited: boolean;
    videoMinutesUsed: number;
    videoMinutesLimit: number;
    videoMinutesRemaining: number;
    clipsGenerated: number;
    contentKitsCreated: number;
  };
}

export default api;
