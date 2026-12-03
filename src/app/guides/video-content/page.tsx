import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Creating and Managing Video Content in EchoMe | Guide',
  description: 'Learn how to upload videos, use external video links, edit clips with captions, and generate a full content kit from a single video in EchoMe.',
  alternates: { canonical: 'https://tryechome.com/guides/video-content' },
};

export default function VideoContentGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'Creating and Managing Video Content in EchoMe',
    description: 'Learn how to upload videos, use external video links, edit clips with captions, and generate a full content kit from a single video in EchoMe.',
    url: 'https://tryechome.com/guides/video-content',
    datePublished: '2026-04-01',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    video: {
      '@type': 'VideoObject',
      name: 'Creating and Managing Video Content in EchoMe - Video Walkthrough',
      description: 'Video walkthrough of uploading videos, using video links, editing clips, and generating content in EchoMe.',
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
        { '@type': 'ListItem', position: 3, name: 'Video Content', item: 'https://tryechome.com/guides/video-content' },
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
          Creating and Managing Video Content in EchoMe
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          Drop a video or paste a link into Echo, and EchoMe will transcribe it, extract clips with captions, and generate a full content kit: posts, newsletters, and blog drafts tailored to each platform.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          5 min read &middot; Video walkthrough included
        </p>

        {/* Hero image */}
        <img
          src="/guide-screenshots/create-page.png"
          alt="The older EchoMe Create page, now found in Classic view. The app today opens on Echo, a single chat with one box at the bottom."
          className="w-full rounded-xl border border-border mb-2"
        />
        <p className="text-xs text-text-secondary/70 mb-8">
          This screenshot shows the older Create page (Classic view). The app now opens on Echo, one chat with a single box. The video below was also recorded before the change.
        </p>

        {/* Video embed */}
        <div className="mb-10 rounded-xl overflow-hidden border border-border">
          <div style={{ position: 'relative', paddingBottom: '50.29%', height: 0 }}>
            <iframe
              src="https://www.loom.com/embed/df3ea6a04b8e4173be0b85a0f0557829"
              frameBorder="0"
              allowFullScreen
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}
              title="Creating and Managing Video Content in EchoMe - Video Walkthrough"
            />
          </div>
        </div>

        {/* Steps */}
        <section className="space-y-8 mb-10">
          <Step number={1} title="Open Echo">
            <p>
              When you sign up, EchoMe runs an automatic Work Before The Work pass that builds your starting knowledge base. After that, you land in Echo at /app. It is one chat: the box at the bottom takes a video file, a link (YouTube, Instagram, Loom, Vimeo, or Google Drive), or an idea you type. Results open in a panel beside the chat.
            </p>
          </Step>

          <Step number={2} title="Uploading videos">
            <p>
              Click the paperclip (<strong className="text-text-primary">Attach a video</strong>) in the box, click <strong className="text-text-primary">Drop a video</strong> on the home screen, or drag the file anywhere onto the page. The hard cap is 5GB per upload. Files over 200MB are shrunk in your browser to 1080p first (you will see &ldquo;Shrinking your video for a faster upload&rdquo;), which makes big phone videos upload far more reliably. Keep the tab open until the upload reaches 100%. A video under 10 seconds is rejected, and 5 to 30 minutes works best.
            </p>
            <p className="mt-2">
              If your file is still too large, see our <a href="/guides/compress-video" className="text-accent hover:underline">compression guide</a> for free tools to shrink it.
            </p>
            <Tip>EchoMe analyzes your speech, not your video resolution. 720p is plenty and uploads much faster.</Tip>
            <Tip>Picking what to make? Tap <strong>Clips</strong>, <strong>Posts</strong>, <strong>Carousel</strong>, <strong>Blog</strong>, or <strong>Reel</strong> under the box before you send. If you pick nothing, Echo makes clips first, then asks if you want more.</Tip>
          </Step>

          <Step number={3} title="Using video links">
            <p>
              Instead of uploading a file, paste a <strong className="text-text-primary">YouTube, Instagram, Loom, or Vimeo</strong> link, or a <strong className="text-text-primary">Google Drive</strong> file shared as Anyone with the link, into the box. No file upload needed. EchoMe pulls the content directly. If the video is yours, Echo makes clips. If it is someone else&apos;s YouTube or Instagram video, Echo asks for your angle in a sentence and writes your take as posts, with no clips. If it can&apos;t tell, it asks one short question. Loom and Drive links are treated as your own recordings.
            </p>
            <p className="mt-2">
              <strong className="text-text-primary">Note:</strong> YouTube links may be intermittent due to platform restrictions. If a YouTube link fails, download the video first and attach the file. Zoom recordings are not read from a link, so download the recording from Zoom and attach the file. For Drive, make sure sharing is set to Anyone with the link, and share a single file, not a folder.
            </p>
          </Step>

          <Step number={4} title="Processing and Your Library">
            <p>
              After upload, EchoMe processes your video: transcribing, finding key moments, extracting clips, adding captions, and generating written content. A live card in the chat shows progress, and you can leave the page and come back. When it is done, the kit opens in the side panel, and it is saved in <strong className="text-text-primary">Your Library</strong> (click Open full page in the panel, or ask Echo to show your kits).
            </p>
          </Step>

          <Step number={5} title="Editing video clips">
            <p>
              View your extracted clips (up to 12 per video), scored out of 100 and listed best first. Click a clip in the panel to open the clip editor. In the clip editor, <strong className="text-text-primary">Single Speaker</strong> shows one frame. <strong className="text-text-primary">Split Screen</strong> is auto-generated when multiple speakers are detected, such as in interviews or podcasts. Use <strong className="text-text-primary">Apply trim</strong> to shorten a clip. Trimming can only shorten, and <strong className="text-text-primary">Reset to original</strong> undoes it. Download with <strong className="text-text-primary">Download 1080p</strong> or <strong className="text-text-primary">Download without captions</strong>.
            </p>
          </Step>

          <Step number={6} title="Customizing captions">
            <p>
              Choose from 8 caption styles: <strong className="text-text-primary">Modern, Big &amp; Bold, Color Pop, Karaoke, Underline, One at a Time, Subtitle Bar,</strong> and <strong className="text-text-primary">Clean &amp; Simple</strong>. Position captions at the top, center, or bottom of the frame. Turn <strong className="text-text-primary">Add EchoMe captions</strong> off if your video already has captions on screen, and preview changes in real-time.
            </p>
          </Step>

          <Step number={7} title="Written content and scheduling">
            <p>
              EchoMe generates posts for <strong className="text-text-primary">LinkedIn, Instagram, X/Twitter, TikTok, Newsletter, Blog, YouTube description,</strong> and <strong className="text-text-primary">Video script</strong>, plus an Instagram carousel. Each platform gets tailored content matching its format and audience expectations. Copy to clipboard, use <strong className="text-text-primary">Post now</strong> or <strong className="text-text-primary">Schedule</strong> on each platform, or ask Echo to schedule a written post for you. YouTube posting supports vertical clips only.
            </p>
          </Step>

          <Step number={8} title="Your videos shape your voice">
            <p>
              Every video you upload or mark as yours also feeds your voice profile. The more it reads, the better EchoMe matches your tone, vocabulary, and style. Check your voice strength on the <strong className="text-text-primary">Your Voice</strong> page (/app/voice), or ask Echo &ldquo;how close is the match?&rdquo;.
            </p>
          </Step>
        </section>

        {/* Common mistakes */}
        <section className="mb-10 p-5 bg-bg-secondary rounded-xl border border-border">
          <h2 className="text-lg font-semibold text-text-primary mb-3">Common mistakes to avoid</h2>
          <ul className="space-y-2 text-sm text-text-secondary">
            <li><strong className="text-text-primary">Uploading 4K raw footage:</strong> Compress your video first. EchoMe analyzes speech, not pixels. A 720p file gives the same results and uploads in a fraction of the time.</li>
            <li><strong className="text-text-primary">Retrying a failed upload without compressing:</strong> If a large file fails, don&apos;t upload the same file again. Compress it first using a <a href="/guides/compress-video" className="text-accent hover:underline">free tool</a>, then retry.</li>
            <li><strong className="text-text-primary">Forgetting you can paste a link instead of uploading:</strong> If your video is already on YouTube, Instagram, Loom, Vimeo, or Google Drive, just paste the link into Echo. No file upload needed at all.</li>
          </ul>
        </section>

        {/* Related guides */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-text-primary mb-3">Related guides</h2>
          <ul className="space-y-2 text-sm">
            <li>
              <a href="/guides/compress-video" className="text-accent hover:underline">How to Reduce Video File Sizes for EchoMe</a>
            </li>
            <li>
              <a href="/guides/email-upload" className="text-accent hover:underline">Uploading Content via Email</a>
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
