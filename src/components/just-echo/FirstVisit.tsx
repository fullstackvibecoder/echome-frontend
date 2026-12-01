'use client';

import { useRef, type MutableRefObject, type ReactNode } from 'react';
import { Car, Clapperboard, Coffee, Home } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { SAMPLES, sampleSegments } from '@/lib/just-echo/samples';
import { ClipCaptionLayer } from './thread/ClipCaptionLayer';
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

function SampleCard({ onOpenPanel }: { onOpenPanel: (t: PanelTarget) => void }) {
  return (
    <section aria-label="See a real one first" className="flex w-full max-w-[1040px] flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-[22px] font-black md:text-[24px]">Real agents, real days</h2>
        <p className="max-w-[600px] text-[14px] text-je-muted">
          Phone video in the car, on a boat, in a selfie. This is what Echo made from each one, captions and all.
        </p>
      </div>
      <ul className="grid grid-cols-3 gap-3 md:gap-6">
        {SAMPLES.map((s) => (
          <li key={s.slug} className="mx-auto flex w-full max-w-[220px] flex-col gap-2">
            <button
              type="button"
              aria-label={`Open the sample: ${s.kitTitle}`}
              onClick={() => onOpenPanel({ kind: 'sample', filter: { kit: s.slug } })}
              className={`group relative block aspect-[9/16] w-full cursor-pointer overflow-hidden rounded-[14px] border border-je-faint transition-colors hover:border-je-accent ${FOCUS}`}
              style={{ background: 'var(--je-thumb)' }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.clip.thumb} alt="" className="h-full w-full object-cover" />
              <ClipCaptionLayer clip={{ captions: sampleSegments(s), captionStyle: 'modern', captionsBurnedIn: false }} currentTime={null} />
              <span className="je-mono absolute left-2 top-2 z-[3] rounded-[6px] bg-[rgba(8,9,13,.8)] px-2 py-[3px] text-[11px] font-bold text-[#F2F3F7]">
                {s.sourceMinutes} min
              </span>
            </button>
            <span className="text-[12px] leading-[1.35] text-je-muted md:text-[13px]">{s.kitTitle}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-center">
        <Button onClick={() => onOpenPanel({ kind: 'sample' })}>Open the sample kit</Button>
      </div>
    </section>
  );
}
