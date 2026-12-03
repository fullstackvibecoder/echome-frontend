import type { Metadata } from 'next';
import { JsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Creator Radar: Write Your Take on Other Creators\' Videos | EchoMe Guide',
  description: 'Follow creators in your niche from Creator Radar and write your take on their videos, as original content written in your voice. Their ideas, your context, your words.',
  keywords: ['echome creator radar', 'write your take', 'follow creators', 'content ideas', 'ai content'],
  alternates: { canonical: 'https://tryechome.com/guides/creator-radar' },
};

export default function CreatorRadarGuidePage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'Creator Radar: Write Your Take on Other Creators\' Videos',
    description: 'Follow creators in your niche from Creator Radar and write your take on their videos, as original content written in your voice. Their ideas, your context, your words.',
    url: 'https://tryechome.com/guides/creator-radar',
    datePublished: '2026-04-15',
    dateModified: '2026-12-03',
    author: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    publisher: { '@type': 'Organization', name: 'EchoMe', url: 'https://tryechome.com' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://tryechome.com' },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: 'https://tryechome.com/guides' },
        { '@type': 'ListItem', position: 3, name: 'Creator Radar', item: 'https://tryechome.com/guides/creator-radar' },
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
          Creator Radar: Write Your Take on Other Creators&apos; Videos
        </h1>
        <p className="text-lg text-text-secondary mb-2">
          Follow creators in your niche and turn their latest videos into original content, written in your voice, grounded in your context. Same ideas, your words.
        </p>
        <p className="text-sm text-text-secondary/70 mb-8">
          3 min read
        </p>

        {/* Hero image */}
        <img
          src="/guide-screenshots/following.png"
          alt="An older Creator Radar page: the field to paste a YouTube channel or Instagram profile URL, the creators you follow, and their latest videos. The buttons in this screenshot say Repurpose; today they say Write My Take."
          className="w-full rounded-xl border border-border mb-2"
        />
        <p className="text-xs text-text-secondary/70 mb-8">
          This screenshot is from an older version of the Radar page (/app/radar), with the old sidebar and Repurpose buttons. Today the buttons say Write My Take, and on the Echo home screen the same creators show up as cards.
        </p>

        {/* Callout box */}
        <div className="mb-10 p-5 bg-accent/5 border border-accent/20 rounded-xl">
          <p className="text-sm text-text-secondary"><strong>Important:</strong> This is NOT copying. The output is original because the perspective is yours. EchoMe uses their ideas as a starting point, then writes everything through your voice, your style, and your framing.</p>
        </div>

        {/* Steps */}
        <section className="space-y-8 mb-10">
          <Step number={1} title="Open Creator Radar">
            <p>On the Echo home screen, a <strong>Start your Radar</strong> card suggests creators to follow and lets you paste any channel or profile. Once you follow someone, a <strong>From your Radar</strong> card shows their latest video. For the full feed, open <strong>/app/radar</strong> (it also lives under Library, on the Radar tab). Your plan sets how many creators you can follow: Echo 3, Echo Studio 10, Echo Teams unlimited.</p>
          </Step>

          <Step number={2} title="Follow creators in your niche">
            <p>Paste a YouTube channel or Instagram profile URL and click Follow. For a real-estate agent, good picks are people near your work: a lender, a local lawyer, an inspector, a builder. Once you follow a creator, their new video content appears in your Radar feed automatically.</p>
          </Step>

          <Step number={3} title="New videos appear in your feed">
            <p>When a creator you follow posts new video content, it shows up in your Radar feed. You&apos;ll see the video title, thumbnail, and publish date. No need to check YouTube manually. You can also ask Echo what is new on your Radar.</p>
          </Step>

          <Step number={4} title="Write your take on any video">
            <p>On the Echo home screen, click <strong>Write my take</strong> on a Radar card. That fills the Echo box with &ldquo;Write my take on...&rdquo; and leaves a spot for your angle. Add your opinion in a sentence (agree, disagree, what you tell your own clients), then send. You can also paste any YouTube or Instagram video link into the box and Echo asks for your angle. On the Radar page, click <strong>Write My Take</strong> on a video, pick the platforms you want (Instagram, LinkedIn, Blog, Email, TikTok, Video Script), add your angle, and click Generate. If the video has no transcript yet, EchoMe pulls it when you generate. EchoMe builds the content from their video, grounded in YOUR voice and YOUR context.</p>
            <Tip>Free accounts can write a take while they still have free generations left. After the 5 free kits are used, writing a take needs a paid plan.</Tip>
          </Step>

          <Step number={5} title="Review and edit">
            <p>The kit opens in the side panel like any other. The posts, blog drafts, and emails are all written as if you made the content yourself, and an Instagram carousel gets built too if you picked Instagram. Edit anything, then publish on your schedule.</p>
            <Tip>This is NOT copying. The output is original because the perspective is yours. Their ideas, your context, your voice.</Tip>
          </Step>
        </section>

        {/* CTA */}
        <section className="text-center py-8">
          <p className="text-text-secondary mb-4">Ready to turn trending content into your own?</p>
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
