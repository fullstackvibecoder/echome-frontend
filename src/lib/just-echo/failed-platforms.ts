/**
 * Words for a partial kit: a platform that did not finish, named the way a
 * person would. The server sends slugs (content-kits GET failedPlatforms).
 */
const LABELS: Record<string, string> = {
  linkedin: 'LinkedIn post',
  twitter: 'X post',
  instagram: 'Instagram post',
  blog: 'blog',
  email: 'email',
  tiktok: 'TikTok script',
  youtube: 'YouTube description',
  'video-script': 'video script',
};

/** "The blog didn't finish. Ask Echo to try it again." Null when nothing failed. */
export function partialKitNote(platforms: string[] | undefined | null): string | null {
  if (!platforms || platforms.length === 0) return null;
  const names = platforms.map((p) => `the ${LABELS[p] ?? p}`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} didn't finish. Ask Echo to try ${names.length === 1 ? 'it' : 'them'} again.`;
}
