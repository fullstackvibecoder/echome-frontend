import { OFFICE_HOURS_ENABLED } from '@/lib/community-config';
import { SITE_URL, authors, getCategory, posts } from '../posts';

export const dynamic = 'force-static';

function escape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function GET() {
  const items = posts
    .map((p) => {
      const url = `${SITE_URL}/blog/${p.slug}`;
      return `    <item>
      <title>${escape(p.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <description>${escape(p.subtitle)}</description>
      <pubDate>${new Date(`${p.date}T12:00:00Z`).toUTCString()}</pubDate>
      <dc:creator>${escape(authors[p.author].name)}</dc:creator>
      <category>${escape(getCategory(p.category)?.name ?? p.category)}</category>
      <enclosure url="${SITE_URL}${p.cover.src}" type="image/webp" length="0" />
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>The EchoMe Blog</title>
    <link>${SITE_URL}/blog</link>
    <atom:link href="${SITE_URL}/blog/rss.xml" rel="self" type="application/rss+xml" />
    <description>${OFFICE_HOURS_ENABLED ? 'Case studies, office hours recaps and how-tos' : 'Case studies and how-tos'} from people turning real conversations into content.</description>
    <language>en-us</language>
${items}
  </channel>
</rss>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
