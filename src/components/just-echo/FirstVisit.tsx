'use client';

import { useRef, type MutableRefObject, type ReactNode } from 'react';
import { Car, Clapperboard, Coffee, Film, Home } from 'lucide-react';
import { Button } from '@/components/ds/Button';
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

      <div className="grid w-full max-w-[1040px] grid-cols-1 gap-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-label="Drop a video" className="je-ring flex flex-col items-center gap-3 rounded-[22px] bg-je-field px-6 py-8 text-center">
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

        <section aria-label="Sample kit" className="flex flex-col justify-center gap-3 rounded-[22px] border border-je-hair bg-je-item p-6">
          <Film size={22} strokeWidth={1.7} className="text-je-accent" aria-hidden="true" />
          <h2 className="text-[20px] font-black">See a real one first</h2>
          <div>
            <Button onClick={() => onOpenPanel({ kind: 'sample' })}>Open the sample kit</Button>
          </div>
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

      <div className="flex w-full max-w-[640px] flex-col gap-3">
        <p className="text-center text-[13px] text-je-muted">
          No video handy? Paste a link to someone else&apos;s video and Echo writes your take, or type an idea.
        </p>
        {children}
      </div>
    </div>
  );
}
