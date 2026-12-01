/**
 * url-platform.ts
 * Single source of truth for classifying a pasted URL by platform.
 *
 * Detection was previously duplicated across generation-form.tsx,
 * useEcho.ts, and KBUnifiedInput.tsx and had drifted: the ingest paths only
 * knew youtube/instagram/blog, so personal-recording links (Zoom/Loom/Vimeo)
 * silently fell through to the blog scraper, which can't read them.
 *
 * Two kinds matter to the KB ingest path:
 *   - importable: has a real Your-Voice importer (youtube/instagram) or is a
 *     generic page the blog importer can crawl (blog).
 *   - recording: a personal video recording (Zoom/Loom/Vimeo/Google Drive). There is NO KB
 *     importer for these — they're clip-into-a-kit sources, handled by the
 *     Create video pipeline, not Your Voice. Ingesting one is a user mistake.
 */

/** Platforms the KB social-import endpoint actually accepts. */
export type IngestImportPlatform = 'youtube' | 'instagram' | 'blog';

export type IngestUrlKind = IngestImportPlatform | 'recording';

const YOUTUBE_RE = /youtube\.com|youtu\.be/i;
const INSTAGRAM_RE = /instagram\.com/i;
/** Personal recording hosts that the Create video pipeline downloads/clips. */
const RECORDING_RE = /zoom\.us|loom\.com|vimeo\.com|drive\.google\.com|drive\.usercontent\.google\.com/i;

/** A Google Drive folder link: only a single shared video file works. */
export function isDriveFolderUrl(url: string): boolean {
  return /^https?:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?)?folders\//i.test(url.trim());
}

export const DRIVE_FOLDER_MESSAGE =
  "That's a Drive folder. Share the video file itself (right-click, Share, Copy link).";

/**
 * Pull the first http(s) URL out of free text, trimming trailing punctuation
 * (e.g. a period ending the sentence). Returns null when none is present.
 */
export function extractFirstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  return match[0].replace(/[.,;:!?)\]}]+$/, '');
}

/**
 * Classify a URL for the KB ingest path. 'recording' means "no importer —
 * this belongs in Create, not Your Voice".
 */
export function detectIngestUrlKind(url: string): IngestUrlKind {
  if (RECORDING_RE.test(url)) return 'recording';
  if (YOUTUBE_RE.test(url)) return 'youtube';
  if (INSTAGRAM_RE.test(url)) return 'instagram';
  return 'blog';
}

export interface VideoUrlTarget {
  platform: 'youtube' | 'instagram';
  kind: 'single' | 'channel';
}

// Mirrors backend parseYouTubeUrl: single = watch/shorts/live/youtu.be;
// channel = @handle, /channel/, /c/, /user/, playlist, or bare root.
const YT_SINGLE_RE = /[?&]v=|youtu\.be\/|\/shorts\/|\/live\//i;
const IG_SINGLE_RE = /\/(p|reel|reels|tv)\//i;

/**
 * Classify a video URL for the Echo destination fork. Returns null for URLs
 * that should NOT show the fork (recordings, blogs, anything non-video).
 * Uncertain YouTube/Instagram URLs resolve to 'channel' — asking is safe, and
 * the channel fork offers both "Add to Voice/KB" and "Save to clip later".
 */
export function detectVideoUrlTarget(url: string): VideoUrlTarget | null {
  if (RECORDING_RE.test(url)) return null; // loom/zoom/vimeo: not forkable here
  if (YOUTUBE_RE.test(url)) {
    return { platform: 'youtube', kind: YT_SINGLE_RE.test(url) ? 'single' : 'channel' };
  }
  if (INSTAGRAM_RE.test(url)) {
    return { platform: 'instagram', kind: IG_SINGLE_RE.test(url) ? 'single' : 'channel' };
  }
  return null;
}
