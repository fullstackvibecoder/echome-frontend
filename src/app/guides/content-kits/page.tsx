import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Working with Content Kits: Edit, Export, Share | EchoMe Guide',
  description: 'Learn how to edit posts, export captioned clips in 8 styles, and share content from your EchoMe Content Kits.',
  keywords: ['echome content kit', 'edit content', 'export clips', 'caption styles', 'carousel'],
  alternates: { canonical: 'https://tryechome.com/guides/content-kits' },
};

export default function ContentKitsGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'Working with Content Kits: Edit, Export, Share',
    description: 'Learn how to edit posts, export captioned clips in 8 styles, and share content from your EchoMe Content Kits.',
    url: 'https://tryechome.com/guides/content-kits',
    datePublished: '2026-04-15',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryechome.com' },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: 'https://tryechome.com/guides' },
        { '@type': 'ListItem', position: 3, name: 'Content Kits', item: 'https://tryechome.com/guides/content-kits' },
      ],
    },
  };

  return (
    <div className="min-h-screen bg-bg-primary">
      <JsonLd data={jsonLd} />
      <div className="max-w-3xl mx-auto px-4 py-12 sm:py-16">
        {/* Header */}
        <div className="mb-8">
          <a href="/guides" className="text-sm text-accent hover:underline">&larr; All Guides</a>
        </div>

        <h1 className="text-3xl sm:text-4xl font-bold text-text-primary mb-3">
          Working with Content Kits: Edit, Export, Share
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          Your Content Kit is a complete set of ready-to-publish content generated from a single input. Here&apos;s how to find it, edit it, export it, and share it, from the Echo chat or the full kit page.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          4 min read
        </p>

        {/* Hero image */}
        <img
          src="/guide-screenshots/content-kit-detail.png"
          alt="The full kit page, opened with Open full page from the side panel. It shows the Visual Content and Written Content sections."
          className="w-full rounded-xl border border-border mb-2"
        />
        <p className="text-xs text-text-secondary/70 mb-8">
          This is the full kit page. In the Echo chat, the same kit opens in the side panel, with the sections called Clips, Carousel, Search-ready blog, and Posts.
        </p>

        {/* Steps */}
        <section className="space-y-8 mb-10">
          <Step number={1} title="Find your kit">
            <p>When Echo finishes a kit, it shows a result card in the chat and opens the kit in the panel on the right. To find an older one, use the search icon above your conversation list (or press Cmd or Ctrl + K) and search conversations, kits, and videos. You can also ask Echo to &ldquo;show my kits&rdquo;.</p>
            <p className="mt-2"><strong>Your Library</strong> is the full list. Click <strong className="text-text-primary">Library</strong> in the sidebar to open it (on a phone or in a narrow window, open the menu first). Click <strong className="text-text-primary">Open full page</strong> at the top of any kit panel to land on that kit&apos;s page. In the Library, kits are organized by status: Ready to Publish, Processing, Failed, and Earlier. Use the search box to find a kit by name. The most recent kits appear at the top.</p>
          </Step>

          <Step number={2} title="Open a kit">
            <p>In the chat, click <strong className="text-text-primary">Open full kit</strong> on the result card, or click any kit in the Library. On its own page, your content is organized into two main sections: <strong className="text-text-primary">Visual Content</strong> and <strong className="text-text-primary">Written Content</strong>. In the side panel, the same kit shows as <strong className="text-text-primary">Clips</strong>, <strong className="text-text-primary">Carousel</strong>, <strong className="text-text-primary">Search-ready blog</strong>, and <strong className="text-text-primary">Posts</strong>.</p>
          </Step>

          <Step number={3} title="Browse Visual Content">
            <p>The Visual Content section contains your video clips with captions and carousel slides. Each piece is shown as a card with a preview. The carousel is called Instagram Carousel. Download captioned clips at up to 1080p (output matches your source resolution), ready for any platform. Each clip is optimized for vertical (9:16) short-form content. If the original video had multiple speakers, open the clip and switch between Single Speaker and Split Screen.</p>
          </Step>

          <Step number={4} title="Browse Written Content">
            <p>The Written Content section contains your Search-ready blog (written to get found on Google and in AI answers), plus tabs for LinkedIn, Twitter/X, Email, TikTok, YouTube, and Video Script. The Instagram caption is not a tab. It sits with the carousel and clips as their Post caption.</p>
            <img
              src="/guide-screenshots/substack-article.png"
              alt="Search-ready blog editor with copy and download options"
              className="w-full rounded-xl border border-border mt-4"
            />
            <Tip>Each piece of content is written in your voice, trained from your previous uploads and knowledge base.</Tip>
          </Step>

          <Step number={5} title="Edit any post">
            <p>Click on any piece of written content to edit it directly, or ask Echo: &ldquo;Rewrite the LinkedIn post to be shorter.&rdquo; Echo asks you to Confirm before it replaces the text. Pick a tab (LinkedIn, Twitter/X, Email, TikTok, YouTube, or Video Script), edit the text, then click Save. Regenerate rewrites the post, and Copy copies it. The blog opens in the Search-ready blog editor, where you can copy it for Substack or as Markdown, copy its SEO details, or download the blog package. Blogs made before SEO details existed show a note to regenerate them. To edit an Instagram caption, open the carousel or clip and change its Post caption.</p>
            <img
              src="/guide-screenshots/post-editor.png"
              alt="Platform tabs with Save, Regenerate, Copy, Post now, Schedule"
              className="w-full rounded-xl border border-border mt-4"
            />
            <Tip>Thumbs up the outputs that sound like you, thumbs down the ones that don&apos;t. The system trains on both. For 30 days, the patterns you flagged as off get excluded from future generations.</Tip>
          </Step>

          <Step number={6} title="Edit captions and clip text in the clip editor">
            <p>Open any clip and you&rsquo;ll get the full editor. Use the Trim bar to shorten the clip (you can only cut it shorter, and Reset to original undoes it). Pick from 8 caption styles, drag the caption block anywhere on the video, drag a corner handle to resize the text, and click any transcript line to fix a mis-transcription. The preview jumps to that moment so you can see your edit live. The post caption that goes alongside the clip is also editable inline.</p>
          </Step>

          <Step number={7} title="Share or copy">
            <p>Copy any text to clipboard with one click. Download video clips with Download 1080p, or choose Download without captions if you caption elsewhere. Post or schedule from the clip, carousel, or written tab, or leave it in Your Library for later. You can also ask Echo to schedule a written post. It shows a preview and waits for your Confirm.</p>
            <Tip>Use the carousel slides for LinkedIn carousels and Instagram posts. They&apos;re generated automatically from your content.</Tip>
            <Tip>Drafts Echo writes from your knowledge show up on the home screen in a <strong>Drafts ready</strong> card with Open, Keep, and Dismiss. Dismiss asks you to tap Delete draft to confirm, and it permanently deletes the kit. This cannot be undone.</Tip>
          </Step>
        </section>

        {/* CTA */}
        <section className="text-center py-8">
          <p className="text-text-secondary mb-4">Ready to explore your kits?</p>
          <a href="/app/library" className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-xl font-semibold hover:bg-accent/90 transition-colors">Open Your Library</a>
          <p className="text-xs text-text-secondary/70 mt-3">Log in to view your generated content.</p>
        </section>

        {/* Footer */}
        <footer className="border-t border-border pt-6 mt-8 text-center text-xs text-text-secondary">
          <p>Need help? Use the chat widget in the bottom-right corner of any EchoMe page.</p>
        </footer>
      </div>
    </div>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-accent/10 text-accent flex items-center justify-center text-sm font-bold">
        {number}
      </div>
      <div className="flex-1">
        <h3 className="font-semibold text-text-primary mb-1">{title}</h3>
        <div className="text-sm text-text-secondary">{children}</div>
      </div>
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-2 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg text-xs text-amber-800 dark:text-amber-200">
      <strong>Tip:</strong> {children}
    </div>
  );
}
