import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';
import { OFFICE_HOURS_CONFIG, OFFICE_HOURS_ENABLED } from '@/lib/community-config';
import { WalkthroughVideo } from '@/components/guides/WalkthroughVideo';

export const metadata: Metadata = {
  title: 'EchoMe Platform Overview | Guide',
  description: 'A complete walkthrough of the EchoMe platform. Learn how the Echo chat works, video processing, clip editing, caption customization, content generation, and building your voice profile.',
  alternates: { canonical: 'https://tryechome.com/guides/platform-overview' },
};

export default function PlatformOverviewGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'EchoMe Platform Overview',
    description: 'A complete walkthrough of the EchoMe platform. Learn how the Echo chat works, video processing, clip editing, caption customization, content generation, and building your voice profile.',
    url: 'https://tryechome.com/guides/platform-overview',
    datePublished: '2026-04-01',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    video: {
      '@type': 'VideoObject',
      name: 'EchoMe walkthrough',
      description: 'A complete video walkthrough of the EchoMe platform covering input methods, video processing, captions, content generation, and voice profile building.',
      thumbnailUrl: 'https://cdn.loom.com/sessions/thumbnails/df3ea6a04b8e4173be0b85a0f0557829-9d24e6aab4d827d1.gif',
      embedUrl: 'https://www.loom.com/embed/df3ea6a04b8e4173be0b85a0f0557829',
      contentUrl: 'https://www.loom.com/share/df3ea6a04b8e4173be0b85a0f0557829',
      duration: 'PT30M37S',
      uploadDate: '2026-10-21',
    },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryechome.com' },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: 'https://tryechome.com/guides' },
        { '@type': 'ListItem', position: 3, name: 'Platform Overview', item: 'https://tryechome.com/guides/platform-overview' },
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
          EchoMe Platform Overview
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          A complete walkthrough of everything EchoMe can do, from dropping in your first video to getting platform-ready content in your voice. It all happens in one chat with Echo.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          10 min read &middot; Video walkthrough included
        </p>

        {/* Hero image */}
        <img
          src="/guide-screenshots/create-page.png"
          alt="The older EchoMe Create page, now found in Classic view. The app today opens on Echo, a single chat with one box at the bottom."
          className="w-full rounded-xl border border-border mb-2"
        />
        <p className="text-xs text-text-secondary/70 mb-8">
          This screenshot shows the older Create page (Classic view). The app now opens on Echo, one chat with a single box. The video below was also recorded before the change, so the screens differ, but the ideas are the same.
        </p>

        {/* Video embed */}
        <WalkthroughVideo variant="inline" />

        {/* Steps */}
        <section className="space-y-8 mb-10">
          <Step number={1} title="One chat, every format">
            <p className="mb-2">The app at /app is one conversation with Echo. You type or paste anything into the box at the bottom, Echo does it, and the results open in a panel beside the chat. A list of your past conversations sits on the left, with a <strong className="text-text-primary">New chat</strong> button (Cmd or Ctrl + Shift + O) and search (Cmd or Ctrl + K). On a phone, the top bar has buttons for your conversations, New chat, and This week. In the box you can:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong className="text-text-primary">Paste a link</strong>: YouTube, Instagram, Loom, Vimeo, or a Google Drive file shared as Anyone with the link. For your own video, Echo makes clips. For someone else&apos;s YouTube or Instagram video, Echo asks for your angle and writes your take.</li>
              <li><strong className="text-text-primary">Type an idea</strong>: Describe a topic, or paste notes or an article draft. You get a full kit.</li>
              <li><strong className="text-text-primary">Attach a video file</strong>: Click the paperclip (Attach a video), use Drop a video on the home screen, or drag the file anywhere onto the page.</li>
            </ul>
            <p className="mt-2">Under the box, the <strong className="text-text-primary">Clips</strong>, <strong className="text-text-primary">Posts</strong>, <strong className="text-text-primary">Carousel</strong>, <strong className="text-text-primary">Blog</strong>, and <strong className="text-text-primary">Reel</strong> chips let you pick exactly what to make. Skip them and Echo picks for you.</p>
            <Tip>Everything starts in the box. You never need to hunt for a page. If you ask Echo where something is or how it works, it answers from the help library.</Tip>
          </Step>

          <Step number={2} title="Video upload guidelines">
            <p className="mb-2">The hard cap on uploads is 5GB. Files over 200MB are shrunk in your browser to 1080p before they upload (you will see &ldquo;Shrinking your video for a faster upload&rdquo;), so keep the tab open until it finishes. If your browser can&apos;t shrink the file, the original uploads as is. A video under 10 seconds is rejected, and 5 to 30 minutes works best. Clips export at your source resolution, up to 1080p, so starting above 1080p buys you nothing.</p>
            <p>Still too big? Use <strong className="text-text-primary">HandBrake</strong> (free desktop app) or <strong className="text-text-primary">FreeConvert.com</strong> (browser-based) to compress it first.</p>
            <Tip>See the full compression guide at <a href="/guides/compress-video" className="text-accent hover:underline">How to Reduce Video File Sizes for EchoMe</a>.</Tip>
          </Step>

          <Step number={3} title="Paste a video link instead">
            <p className="mb-2">Instead of uploading a file, you can paste a link from any of these:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>YouTube</li>
              <li>Instagram</li>
              <li>Vimeo</li>
              <li>Loom</li>
              <li>Google Drive (set sharing to Anyone with the link)</li>
            </ul>
            <p className="mt-2">
              Paste the link into the box and send it. No separate upload step. If the video is yours, Echo makes clips, then asks if you want posts, a carousel, or a blog too. If it is someone else&apos;s YouTube or Instagram video, Echo asks for your angle and writes your take as posts (no clips). If Echo can&apos;t tell whose video it is, it asks. Loom and Drive links are treated as your own recordings. Your own videos also train Your Voice.
            </p>
            <Tip>YouTube links may be intermittent due to platform restrictions. If a YouTube link fails, download the video and attach the file. Zoom recordings are not read from a link, so download them from Zoom and attach the file.</Tip>
          </Step>

          <Step number={4} title="Your clips">
            <p className="mb-2">After processing, EchoMe automatically extracts the best clips from your video. EchoMe keeps up to 12 clips per video, and your plan sets how many (see the plans guide). Each clip is scored out of 100 and listed best first, so you can prioritize the strongest moments. Click <strong className="text-text-primary">Open clips</strong> on the result card, or open the kit in the side panel, then click a clip to open the clip editor. You can also trim a clip there. Trimming can only shorten it, and Reset to original undoes it.</p>
            <p>When multiple speakers are detected, EchoMe generates both Single Speaker and Split Screen views so you can choose the best format for each platform.</p>
          </Step>

          <Step number={5} title="8 caption styles">
            <p className="mb-2">Choose from eight caption styles to match your brand:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>Modern</li>
              <li>Big &amp; Bold</li>
              <li>Color Pop</li>
              <li>Karaoke</li>
              <li>Underline</li>
              <li>One at a Time</li>
              <li>Subtitle Bar</li>
              <li>Clean &amp; Simple</li>
            </ul>
            <p className="mt-2">Position captions at the top, center, or bottom of the frame. Preview everything in real-time before downloading. If your video already has captions, turn off Add EchoMe captions, or use Download without captions.</p>
          </Step>

          <Step number={6} title="Written content for every platform">
            <p className="mb-2">EchoMe generates ready-to-post written content for:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>LinkedIn</li>
              <li>TikTok</li>
              <li>Instagram</li>
              <li>X / Twitter</li>
              <li>Newsletter</li>
              <li>Blog</li>
              <li>YouTube description</li>
              <li>Video script</li>
            </ul>
            <p className="mt-2">Each post is written in your voice based on your voice profile. Copy and post directly, use Post now or Schedule on each platform, or just ask Echo: &ldquo;Schedule my LinkedIn post for Thursday at 9.&rdquo; Echo shows a preview first and only posts after you click Confirm. YouTube posting supports vertical clips only.</p>
          </Step>

          <Step number={7} title="Your Voice">
            <p className="mb-2">Add sources so Echo can match your style. The <strong className="text-text-primary">Your Voice</strong> page (/app/voice) shows your voice strength and everything Echo has read, but you feed it from the Echo box. You can:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li><strong className="text-text-primary">Paste text</strong>: a post, an email, or notes you wrote, and tell Echo to add it to your voice.</li>
              <li><strong className="text-text-primary">Paste links</strong>: articles, or videos from YouTube, Instagram, Loom, Vimeo, or Google Drive. Echo reads them in the background.</li>
              <li><strong className="text-text-primary">Drop your own videos</strong>: videos you make clips from also feed your voice.</li>
            </ul>
            <p className="mt-2">PDFs, Word docs, audio files, voice notes, and email exports (.mbox) are added in Classic view: open the account menu (your avatar at the bottom of the conversation list) and choose Classic view. See <a href="/guides/build-your-voice" className="text-accent hover:underline">How EchoMe Reads Your Voice</a>.</p>
            <p className="mt-2">The more content you add, the better the voice matching becomes. EchoMe learns your tone, vocabulary, sentence structure, and perspective over time.</p>
          </Step>

          <Step number={8} title="Content ideas from your voice profile">
            <p className="mb-2">Ask Echo in the box for content ideas based on your knowledge base. Use prompts like:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>&quot;How close is the match?&quot;</li>
              <li>&quot;Describe my style&quot;</li>
              <li>&quot;What am I missing?&quot;</li>
            </ul>
            <p className="mt-2">Echo uses everything in your voice profile to suggest topics, angles, and formats that align with how you naturally communicate. The home screen also has a <strong className="text-text-primary">What&apos;s next</strong> row of cards: drafts ready to review, a kit ready to post, a pick from your Radar, an idea for your next video, and ways to add more to your voice.</p>
          </Step>

          <Step number={9} title="Follow other creators">
            <p className="mb-2"><strong className="text-text-primary">Creator Radar</strong> lets you follow other creators. Start from the <strong className="text-text-primary">Start your Radar</strong> card on the home screen, or open /app/radar. When they post new videos, you can write your take on their content, in your voice and context. A <strong className="text-text-primary">From your Radar</strong> card on the home screen has a <strong className="text-text-primary">Write my take</strong> button.</p>
            <p>The output sounds like you, not them. EchoMe applies your voice profile to transform their ideas into your style and perspective.</p>
          </Step>

          {OFFICE_HOURS_ENABLED && (
            <Step number={10} title="Weekly office hours">
              <p>Join live every {OFFICE_HOURS_CONFIG.dayOfWeek} at {OFFICE_HOURS_CONFIG.time} for support, questions, and tips. Available on the Community page inside EchoMe.</p>
            </Step>
          )}
        </section>

        {/* Related guides */}
        <section className="mb-10 p-5 bg-bg-secondary rounded-xl border border-border">
          <h2 className="text-lg font-semibold text-text-primary mb-3">Related guides</h2>
          <ul className="space-y-2 text-sm">
            <li>
              <a href="/guides/compress-video" className="text-accent hover:underline">How to compress videos</a>
              <span className="text-text-secondary">: Reduce file sizes before uploading for faster processing.</span>
            </li>
            <li>
              <a href="/guides/email-upload" className="text-accent hover:underline">How to upload emails</a>
              <span className="text-text-secondary">: Import your emails so Echo learns how you communicate.</span>
            </li>
            <li>
              <a href="/guides/video-content" className="text-accent hover:underline">Creating video content</a>
              <span className="text-text-secondary">: Get the most out of your video uploads.</span>
            </li>
            <li>
              <a href="/guides/build-your-voice" className="text-accent hover:underline">Building your voice profile</a>
              <span className="text-text-secondary">: Train Echo to write in your voice.</span>
            </li>
          </ul>
        </section>

        {/* CTA */}
        <section className="text-center py-8">
          <a
            href="/app"
            className="inline-flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-xl font-semibold hover:bg-accent/90 transition-colors"
          >
            Go to EchoMe &rarr;
          </a>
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
