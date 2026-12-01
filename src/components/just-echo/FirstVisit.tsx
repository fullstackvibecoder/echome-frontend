'use client';

import { useRef, useSyncExternalStore, type MutableRefObject, type ReactNode } from 'react';
import { Car, Clapperboard, Coffee, Home } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { BreakdownAnimation } from './BreakdownAnimation';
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
  /** The sample panel is open on the right. On a wide screen the animation lives there, so this card shrinks to a link. */
  samplePanelOpen?: boolean;
  /** The Echo box (link or idea). */
  children: ReactNode;
};

export function FirstVisit({ onOpenPanel, onVideo, outputsRef, samplePanelOpen = false, children }: FirstVisitProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const sideBySide = useSideBySide();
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

      <SampleCard onOpenPanel={onOpenPanel} collapsed={samplePanelOpen && sideBySide} />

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

/** True when the side column sits next to the chat (the xl grid). Read on the client only, so there is no first-paint jump. */
const WIDE = '(min-width: 1280px)';
function useSideBySide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const mq = window.matchMedia(WIDE);
      mq.addEventListener?.('change', cb);
      return () => mq.removeEventListener?.('change', cb);
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches,
    () => false,
  );
}

/** Points at the open sample panel: focus it and flash a ring so the eye lands there. */
function highlightSamplePanel() {
  const el = document.querySelector<HTMLElement>('[data-sample-panel]');
  if (!el) return;
  el.focus();
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) {
    el.animate?.(
      [{ boxShadow: '0 0 0 3px var(--je-accent)' }, { boxShadow: '0 0 0 3px transparent' }],
      { duration: 1200, easing: 'ease-out' },
    );
  }
}

function SampleCard({ onOpenPanel, collapsed }: { onOpenPanel: (t: PanelTarget) => void; collapsed: boolean }) {
  if (collapsed) {
    return (
      <section aria-label="See a real one first" className="flex w-full max-w-[640px] justify-center">
        <button type="button" onClick={highlightSamplePanel} className={`text-[14px] font-bold text-je-accent ${FOCUS}`}>
          See how Echo works <span aria-hidden="true">&rarr;</span>
        </button>
      </section>
    );
  }
  return (
    <section aria-label="See a real one first" className="flex w-full max-w-[640px] flex-col gap-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <h2 className="text-[22px] font-black md:text-[24px]">One video in, a week of posts out</h2>
        <p className="max-w-[520px] text-[14px] text-je-muted">
          Echo finds the best moments, cuts them into captioned clips, and writes the rest of the kit.
        </p>
      </div>
      <button
        type="button"
        aria-label="Open the sample kit"
        onClick={() => onOpenPanel({ kind: 'sample' })}
        className={`block w-full cursor-pointer rounded-[22px] border border-je-hair bg-je-panel p-3 text-left transition-colors hover:border-je-accent ${FOCUS}`}
      >
        <BreakdownAnimation compact />
      </button>
    </section>
  );
}
