import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'How to Reduce Video File Sizes for EchoMe | Guide',
  description: 'Free tools and step-by-step instructions to compress your video files before uploading to EchoMe. Keep quality, shrink the file.',
  alternates: { canonical: 'https://tryechome.com/guides/compress-video' },
};

export default function CompressVideoGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'How to Reduce Video File Sizes for Uploading to EchoMe',
    description: 'Free tools and step-by-step instructions to compress your video files before uploading to EchoMe.',
    url: 'https://tryechome.com/guides/compress-video',
    datePublished: '2026-04-01',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryechome.com' },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: 'https://tryechome.com/guides' },
        { '@type': 'ListItem', position: 3, name: 'Compress Video', item: 'https://tryechome.com/guides/compress-video' },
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
          How to Reduce Video File Sizes for EchoMe
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          EchoMe accepts video files up to 5GB (MP4, MOV, WebM, AVI, or MKV). Over 2GB, uploads can time out on slower connections, and files under 500MB are noticeably faster and more reliable. Here&apos;s how to get there without losing quality, for free. EchoMe also shrinks files over 200MB in your browser before they upload (you&apos;ll see &ldquo;Shrinking your video for a faster upload&rdquo;), so most phone videos need no help. The tools below are for files that are still too big, or when your browser can&apos;t do it.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          3 min read
        </p>

        {/* Why this matters */}
        <section className="mb-10">
          <h2 className="text-xl font-semibold text-text-primary mb-3">Why file size matters</h2>
          <p className="text-text-secondary mb-3">
            A 50-minute Zoom recording can be anywhere from 200MB to 10GB depending on how it was recorded. EchoMe doesn&apos;t need that raw quality. It&apos;s analyzing your <strong className="text-text-primary">speech patterns and ideas</strong>, not pixel-perfect video.
          </p>
          <p className="text-text-secondary">
            Compressing a video from 2GB to 300MB takes a couple of minutes and makes your upload faster, more reliable, and produces the exact same results. <strong className="text-text-primary">Aim for under 500MB.</strong>
          </p>
          <p className="text-text-secondary mt-3">
            Length matters too. A video under 10 seconds is rejected, because there isn&apos;t enough speech to work with. For a full content kit, 2 to 60 minutes works best.
          </p>
        </section>

        {/* Pro tip: use a URL instead */}
        <section className="mb-10 p-5 bg-accent/5 border border-accent/20 rounded-xl">
          <h2 className="text-lg font-semibold text-text-primary mb-2">Even better: paste a URL instead</h2>
          <p className="text-sm text-text-secondary">
            If your video is already on YouTube, Instagram, Loom, Vimeo, or Google Drive (shared as Anyone with the link), just paste the link into the Echo box. No upload needed. EchoMe will pull the content directly. This is the fastest and most reliable option.
          </p>
        </section>

        {/* Recommended tools */}
        <section className="mb-10">
          <h2 className="text-xl font-semibold text-text-primary mb-4">Free compression tools</h2>

          <div className="space-y-4">
            <ToolCard
              name="HandBrake"
              type="Desktop app (Mac / Windows / Linux)"
              description="The gold standard for video compression. Open source, preset-based, and supports modern codecs like H.265. It looks old-school, but it works incredibly well."
              bestFor="Large files (500MB+), batch processing, maximum control over output quality."
              link="https://handbrake.fr"
            />

            <ToolCard
              name="VLC Media Player"
              type="Desktop app (Mac / Windows / Linux)"
              description="You probably already have VLC installed as a video player. It can also compress videos: go to Media > Convert/Save, pick your file, and choose a smaller output profile."
              bestFor="Quick one-off compressions when you already have VLC installed."
              link="https://www.videolan.org"
            />

            <ToolCard
              name="FreeConvert.com"
              type="Browser-based (no install)"
              description="Upload your video in the browser, adjust quality settings, and download the compressed version. No software to install. Free tier handles files up to 1GB."
              bestFor="Files under 1GB when you don't want to install anything."
              link="https://www.freeconvert.com/video-compressor"
            />

            <ToolCard
              name="VideoSmaller.com"
              type="Browser-based (no install)"
              description="Dead-simple interface. Upload, pick a compression level, download. Free tier handles files up to 500MB."
              bestFor="Quick compressions under 500MB with zero friction."
              link="https://www.videosmaller.com"
            />
          </div>
        </section>

        {/* Quick guide */}
        <section className="space-y-8 mb-10">
          <h2 className="text-xl font-semibold text-text-primary">Quick guide (using HandBrake)</h2>

          <Step number={1} title="Download and open HandBrake">
            <p>Install HandBrake from handbrake.fr. Open it and drag your video file onto the window, or click <strong>Open Source</strong> to browse for it.</p>
          </Step>

          <Step number={2} title="Pick a preset">
            <p>In the Presets panel, choose <strong>&quot;Fast 720p30&quot;</strong> or <strong>&quot;Fast 1080p30&quot;</strong>. For talking-head content (podcasts, Zoom calls, interviews), 720p is more than enough and will dramatically reduce file size.</p>
            <Tip>EchoMe analyzes your speech, not your video resolution. 720p is plenty.</Tip>
          </Step>

          <Step number={3} title="Start the encode">
            <p>Click <strong>Start</strong>. HandBrake will compress your video. A 2GB file typically shrinks to 200-400MB in a few minutes.</p>
          </Step>

          <Step number={4} title="Upload to EchoMe">
            <p>Take your compressed file and attach it in the Echo box (paperclip, Drop a video, or drag it onto the page). It&apos;ll upload faster, process faster, and produce the same quality results.</p>
          </Step>
        </section>

        {/* Online compressor CTA */}
        <section className="mb-10 p-5 bg-accent/5 border border-accent/20 rounded-xl text-center">
          <p className="text-sm text-text-secondary mb-2">Don&apos;t want to install anything?</p>
          <a href="/tools/compress-video" className="text-accent font-semibold hover:underline">
            Use our free online video compressor &rarr;
          </a>
          <p className="text-xs text-text-secondary/60 mt-1">No signup, no watermark, no email required.</p>
        </section>

        {/* Common mistakes */}
        <section className="mb-10 p-5 bg-bg-secondary rounded-xl border border-border">
          <h2 className="text-lg font-semibold text-text-primary mb-3">Common mistakes to avoid</h2>
          <ul className="space-y-2 text-sm text-text-secondary">
            <li><strong className="text-text-primary">Uploading raw recordings:</strong> Screen recorders and cameras often save in bloated formats. A 30-minute Zoom call shouldn&apos;t be 5GB. Compress it first.</li>
            <li><strong className="text-text-primary">Retrying failed uploads:</strong> If a large file fails to upload, don&apos;t try again with the same file. Compress it first, then retry.</li>
            <li><strong className="text-text-primary">Thinking bigger = better:</strong> EchoMe extracts your voice patterns from the audio. A 4K video gives the same results as 720p but takes 10x longer to upload.</li>
            <li><strong className="text-text-primary">Forgetting about URLs:</strong> If your video is already on YouTube or Vimeo, just paste the link. No upload needed at all.</li>
          </ul>
        </section>

        {/* Size reference */}
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-text-primary mb-3">File size reference</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm min-w-[400px]">
              <thead>
                <tr className="bg-bg-secondary">
                  <th className="text-left px-4 py-2 font-medium text-text-primary">Video length</th>
                  <th className="text-left px-4 py-2 font-medium text-text-primary">Raw size (typical)</th>
                  <th className="text-left px-4 py-2 font-medium text-text-primary">After compression</th>
                </tr>
              </thead>
              <tbody className="text-text-secondary">
                <tr className="border-t border-border">
                  <td className="px-4 py-2">10 minutes</td>
                  <td className="px-4 py-2">500MB &ndash; 2GB</td>
                  <td className="px-4 py-2 text-emerald-600 dark:text-emerald-400">50 &ndash; 150MB</td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-4 py-2">30 minutes</td>
                  <td className="px-4 py-2">1.5GB &ndash; 5GB</td>
                  <td className="px-4 py-2 text-emerald-600 dark:text-emerald-400">150 &ndash; 350MB</td>
                </tr>
                <tr className="border-t border-border">
                  <td className="px-4 py-2">60 minutes</td>
                  <td className="px-4 py-2">3GB &ndash; 10GB</td>
                  <td className="px-4 py-2 text-emerald-600 dark:text-emerald-400">300 &ndash; 500MB</td>
                </tr>
              </tbody>
            </table>
          </div>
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

function ToolCard({ name, type, description, bestFor, link }: {
  name: string;
  type: string;
  description: string;
  bestFor: string;
  link: string;
}) {
  return (
    <div className="p-4 bg-bg-secondary rounded-xl border border-border">
      <div className="flex items-start justify-between mb-1">
        <h3 className="font-semibold text-text-primary">{name}</h3>
        <span className="text-xs text-text-secondary bg-bg-primary px-2 py-0.5 rounded-full">{type}</span>
      </div>
      <p className="text-sm text-text-secondary mb-2">{description}</p>
      <p className="text-xs text-text-secondary"><strong className="text-text-primary">Best for:</strong> {bestFor}</p>
      <a href={link} target="_blank" rel="noopener noreferrer" className="inline-block mt-2 text-xs text-accent hover:underline">
        {link.replace('https://www.', '').replace('https://', '')} &rarr;
      </a>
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
