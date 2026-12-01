'use client';

import { useRef, type MutableRefObject, type ReactNode } from 'react';
import { Car, Clapperboard, Coffee, Home } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { SAMPLE_KIT } from '@/lib/just-echo/sample-kit';
import type { PanelTarget, RequestedOutput } from '@/lib/just-echo-client';

const IDEAS = [
  { icon: Car, title: 'Parked between showings', body: 'Phone on the dash. Talk about the house you just saw.' },
  { icon: Coffee, title: 'Getting ready in the morning', body: 'Answer the question a client asked you yesterday.' },
  { icon: Home, title: 'Walking out of an appointment', body: 'What surprised you, what the seller should fix first.' },
];

export type FirstVisitProps = {
  onOpenPanel: (t: PanelTarget) => void;
  /** Same path as the Echo box attach button. Omit to hide the drop button. */
  onVideo?: (file: File, outputs: RequestedOutput[]) => void;
  /** The outputs the Echo box would send for a video right now. */
  outputsRef: MutableRefObject<RequestedOutput[]>;
  /** The Echo box (link or idea). */
  children: ReactNode;
};

export function FirstVisit({ onOpenPanel, onVideo, outputsRef, children }: FirstVisitProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex h-full flex-col items-center gap-8 overflow-y-auto px-4 py-8 md:gap-10 md:px-10 md:py-12">
      <header className="flex max-w-[820px] flex-col items-center gap-3 text-center">
        <h1 className="text-[32px] font-black leading-[1.06] tracking-[-0.04em] md:text-[52px]">
          <span className="block">Talk for 10 minutes. </span>
          <span className="je-grad-text block">Get a week of content.</span>
        </h1>
      </header>

      <div className="w-full max-w-[860px]">
        <section aria-label="Drop a video" className="je-ring flex flex-col items-center gap-3 rounded-[22px] bg-je-field px-6 py-8 text-center md:py-10">
          <span className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-je-tint" aria-hidden="true">
            <Clapperboard size={28} strokeWidth={1.7} className="text-je-accent" />
          </span>
          <p className="text-[20px] font-black md:text-[22px]">Drop a video of you talking</p>
          <p className="text-[14px] text-je-muted">5 to 30 minutes works best. Phone video is perfect.</p>
          {onVideo && (
            <>
              <Button variant="primary" data-echo-drop onClick={() => fileRef.current?.click()}>
                Choose a video
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="video/*"
                className="hidden"
                data-testid="first-visit-video-input"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onVideo(file, outputsRef.current);
                }}
              />
            </>
          )}
        </section>
      </div>

      <ul aria-label="Where people record" className="grid w-full max-w-[1040px] grid-cols-1 gap-3 md:grid-cols-3">
        {IDEAS.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex flex-col gap-2 rounded-[14px] border border-je-hair bg-je-item p-4">
            <Icon size={20} strokeWidth={1.7} className="text-je-accent" aria-hidden="true" />
            <span className="text-[15px] font-bold">{title}</span>
            <span className="text-[13px] leading-[1.5] text-je-muted">{body}</span>
          </li>
        ))}
      </ul>

      <SampleCard onOpenPanel={onOpenPanel} />

      <div className="flex w-full max-w-[640px] flex-col gap-3">
        <p className="text-center text-[13px] text-je-muted">
          No video handy? Paste a link to someone else&apos;s video and Echo writes your take, or type an idea.
        </p>
        {children}
      </div>
    </div>
  );
}

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]';

type SampleSection = 'clips' | 'posts' | 'carousel' | 'blog';

function SampleCard({ onOpenPanel }: { onOpenPanel: (t: PanelTarget) => void }) {
  const { sourceMinutes, clips, slides, posts, blog } = SAMPLE_KIT;
  const thumb = clips[0]?.thumb;
  const postCount = Object.values(posts).filter((p) => p && p.trim()).length;
  const stats = [
    clips.length > 0 && { n: clips.length, label: 'clips', section: 'clips' },
    postCount > 0 && { n: postCount, label: 'posts', section: 'posts' },
    slides.length > 0 && { n: slides.length, label: 'slides', section: 'carousel' },
    blog?.lead && { n: 1, label: 'blog', section: 'blog' },
  ].filter(Boolean) as { n: number; label: string; section: SampleSection }[];
  const openSection = (section: SampleSection) => onOpenPanel({ kind: 'sample', filter: { section } });
  return (
    <section aria-label="See a real one first" className="flex w-full max-w-[1040px] flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-[22px] font-black md:text-[24px]">See a real one first</h2>
        {sourceMinutes > 0 && (
          <p className="max-w-[600px] text-[14px] text-je-muted">
            An agent talked for <span className="je-mono">{sourceMinutes}</span> minutes. This is everything Echo made from it.
          </p>
        )}
      </div>
      <div className="group relative flex flex-col items-center gap-5 rounded-[22px] border border-je-hair bg-je-item p-5 transition-colors hover:border-je-accent hover:bg-je-tint md:flex-row md:justify-center md:gap-8 md:p-6">
        {thumb && (
          <div className="flex flex-col items-center gap-2">
            {/* Stretched button: its ::after covers the whole card, so the card opens the sample. */}
            <button
              type="button"
              aria-label={`Your raw ${sourceMinutes} minute video. See everything Echo made from it`}
              onClick={() => onOpenPanel({ kind: 'sample' })}
              className="block cursor-pointer rounded-[14px] after:absolute after:inset-0 after:rounded-[22px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[var(--je-accent)]"
            >
              <span className="relative block h-[200px] w-[113px] overflow-hidden rounded-[14px] border border-je-faint">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb} alt="" className="h-full w-full object-cover" />
                {sourceMinutes > 0 && (
                  <span className="je-mono absolute bottom-2 left-2 rounded-[6px] bg-black/70 px-2 py-[2px] text-[12px] font-bold text-white">
                    {sourceMinutes} min
                  </span>
                )}
              </span>
            </button>
            <span className="text-[12px] text-je-muted">Your raw video</span>
          </div>
        )}
        {stats.length > 0 && (
          <ul className="relative z-10 grid grid-cols-2 gap-3 md:grid-cols-4">
            {stats.map((s) => (
              <li key={s.label}>
                <button
                  type="button"
                  aria-label={`See the ${s.n} ${s.label} in the sample`}
                  onClick={() => openSection(s.section)}
                  className={`flex h-full w-full cursor-pointer flex-col rounded-[12px] border border-je-hair bg-je-item px-4 py-3 text-left transition-colors hover:border-je-accent hover:bg-je-tint ${FOCUS}`}
                >
                  <span>
                    <span className="je-mono text-[20px] font-bold">{s.n}</span>{' '}
                    <span className="text-[13px] text-je-muted">{s.label}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-center">
        <Button onClick={() => onOpenPanel({ kind: 'sample' })}>Open the sample kit</Button>
      </div>
    </section>
  );
}
