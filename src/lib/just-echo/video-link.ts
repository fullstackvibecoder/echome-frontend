// Links the media pipeline treats as a video. A plain article or site link is not a new video.
const VIDEO_LINK =
  /https?:\/\/(?:[\w-]+\.)*(?:youtube\.com\/(?:watch|shorts|live|embed)|youtu\.be\/|instagram\.com\/(?:reels?|p|tv)\/|tiktok\.com\/|vimeo\.com\/\d|facebook\.com\/(?:watch|reel|[^\s/]+\/videos)|fb\.watch\/|loom\.com\/share\/|drive\.google\.com\/(?:file\/|open\?|uc\?)|drive\.usercontent\.google\.com\/download|x\.com\/[^\s/]+\/status\/|twitter\.com\/[^\s/]+\/status\/)[^\s]*/i;

/** The first video link in the text, or null. */
export function findVideoLink(text: string): string | null {
  return VIDEO_LINK.exec(text)?.[0] ?? null;
}

/** Loom and Drive links are the user's own recordings, so no "whose video" question is asked. */
export function isOwnByDefaultLink(url: string): boolean {
  return /loom\.com\/share\/|drive\.google\.com\/|drive\.usercontent\.google\.com\//i.test(url);
}
