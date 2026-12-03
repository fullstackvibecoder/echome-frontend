import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Getting Started: Your First Content Kit | EchoMe Guide',
  description: 'Sign up for free, paste a link or drop a video, and get your first Content Kit in minutes. Clips, captions, posts, blog drafts, and more, all in your voice.',
  keywords: ['echome getting started', 'first content kit', 'ai content creation', 'how to use echome'],
  alternates: { canonical: 'https://tryechome.com/guides/getting-started' },
};

export default function GettingStartedGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'Getting Started: Your First Content Kit',
    description: 'Sign up for free, paste a link or drop a video, and get your first Content Kit in minutes. Clips, captions, posts, blog drafts, and more, all in your voice.',
    url: 'https://tryechome.com/guides/getting-started',
    datePublished: '2026-04-15',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryechome.com' },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: 'https://tryechome.com/guides' },
        { '@type': 'ListItem', position: 3, name: 'Getting Started', item: 'https://tryechome.com/guides/getting-started' },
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
          Getting Started: Your First Content Kit
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          EchoMe turns one thing you say, paste, or record into a full kit: clips with captions, LinkedIn posts, Instagram captions, a blog draft, an email, and a carousel. Here&apos;s how to make your first one. It all happens in one chat with Echo.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          3 min read
        </p>

        {/* Hero image */}
        <img
          src="/guide-screenshots/create-page.png"
          alt="The older EchoMe Create page, now found in Classic view. The app today opens on Echo, a single chat with one box at the bottom."
          className="w-full rounded-xl border border-border mb-2"
        />
        <p className="text-xs text-text-secondary/70 mb-8">
          This screenshot shows the older Create page (Classic view). The app now opens on Echo, one chat with a single box. The steps below describe the current app.
        </p>

        {/* Steps */}
        <section className="space-y-8 mb-10">
          <Step number={1} title="Sign up for free">
            <p>Create your EchoMe account. It&apos;s free, no credit card required. You get 5 full content generations to try everything out before deciding on a plan. At signup, EchoMe automatically builds your starting knowledge base so your first kit reflects your context right away.</p>
          </Step>

          <Step number={2} title="Tell Echo what you have">
            <p>After you sign in, the app opens on Echo. The whole app is one conversation: you type or paste anything into the box at the bottom, Echo does the work, and your results open in a panel beside the chat. There is no Create page to find.</p>
            <p className="mt-2">In the box you can:</p>
            <ul className="list-disc list-inside mt-1 space-y-1">
              <li>Drop a video of you talking. On your first visit, click <strong className="text-text-primary">Choose a video</strong>. Later, click <strong className="text-text-primary">Drop a video</strong> on the home screen, use the paperclip (<strong className="text-text-primary">Attach a video</strong>), or drag the file anywhere onto the page. 5 to 30 minutes works best, and phone video is fine.</li>
              <li>Paste a link: YouTube, Instagram, Loom, Vimeo, or a Google Drive file shared as Anyone with the link.</li>
              <li>Type or paste an idea, a note, or text you already wrote.</li>
            </ul>
            <p className="mt-2">If the video is yours, Echo makes clips first and then asks if you also want posts, a carousel, or a blog. If it is someone else&apos;s YouTube or Instagram video, Echo asks for your angle and writes your take as posts. Echo asks if it is not sure whose video it is. A Loom or Drive link is treated as your own recording. An idea or pasted text becomes a full kit.</p>
            <p className="mt-2">Want something specific? Under the box, tap <strong className="text-text-primary">Clips</strong>, <strong className="text-text-primary">Posts</strong>, <strong className="text-text-primary">Carousel</strong>, <strong className="text-text-primary">Blog</strong>, or <strong className="text-text-primary">Reel</strong> to pick what to make. Typing words like &ldquo;clips&rdquo; or &ldquo;carousel&rdquo; picks them for you.</p>
            <Tip>Not sure what to record? Prop your phone on the dash between showings and talk for 10 minutes about the house you just saw, or answer the question a client asked you yesterday.</Tip>
            <Tip>Zoom recordings are not read from a link yet. Download the recording from Zoom and attach the file.</Tip>
          </Step>

          <Step number={3} title="Wait a few minutes while Echo works">
            <p>A live card in the chat shows progress. Here&apos;s what happens behind the scenes:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Audio is transcribed</li>
              <li>The best clips are found and scored out of 100</li>
              <li>Written content is generated across 8 formats: LinkedIn, Instagram, X, TikTok, email, YouTube description, blog, and video script (the ones you asked for)</li>
            </ul>
            <p className="mt-2">You can leave the page. EchoMe emails you when your kit is ready, and it is saved in your Library.</p>
          </Step>

          <Step number={4} title="Review your Content Kit">
            <p>When it is ready, Echo shows a result card in the chat and the kit opens in the panel on the right. It is organized into sections:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li><strong className="text-text-primary">Clips:</strong> short-form clips with captions, best one first</li>
              <li><strong className="text-text-primary">Carousel:</strong> an Instagram carousel, with its post caption</li>
              <li><strong className="text-text-primary">Search-ready blog:</strong> opens in the blog editor</li>
              <li><strong className="text-text-primary">Posts:</strong> LinkedIn, X, TikTok, email newsletter, YouTube description, and video script, plus the Instagram caption</li>
            </ul>
            <p className="mt-2">Each piece is written in your voice, grounded in your context. Click <strong className="text-text-primary">Open full page</strong> at the top of the panel (or <strong className="text-text-primary">Open full kit</strong> on the result card) to see the whole kit on its own page, where it is split into Visual Content and Written Content.</p>
            <p className="mt-2">Not quite right? Just tell Echo in the box: &ldquo;Make the first clip shorter&rdquo;, &ldquo;Swap the photo on slide 1&rdquo;, or &ldquo;Rewrite the blog for move-up buyers.&rdquo;</p>
          </Step>

          <Step number={5} title="Edit, export, and publish">
            <p>Click any clip, the carousel, or a post in the panel to edit it. Download clips in 1080p with your chosen caption style, or choose Download without captions. Copy text to clipboard. To publish, ask Echo (&ldquo;schedule the LinkedIn post for Thursday at 9&rdquo;) or click <strong className="text-text-primary">Schedule it this week</strong> on the result card to open your calendar. Everything is saved in your Library, and it works in your phone&apos;s browser too.</p>
            <img
              src="/guide-screenshots/clip-editor-mobile.png"
              alt="Clip editor on a phone, with captions on and Download 1080p or Download without captions"
              className="w-full max-w-xs mx-auto rounded-xl border border-border mt-4"
            />
          </Step>
        </section>

        {/* Tips */}
        <div className="mb-10 p-5 bg-accent/5 border border-accent/20 rounded-xl space-y-3">
          <p className="text-sm text-text-secondary"><strong>Tip:</strong> Your first generation trains EchoMe on your voice. The more content you feed it, the better it sounds like you.</p>
        </div>

        {/* CTA */}
        <section className="text-center py-8">
          <p className="text-text-secondary mb-4">Ready to create your first Content Kit?</p>
          <a href="/auth/signup" className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-xl font-semibold hover:bg-accent/90 transition-colors">Start Free: 5 Generations</a>
          <p className="text-xs text-text-secondary/70 mt-3">No credit card required.</p>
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
