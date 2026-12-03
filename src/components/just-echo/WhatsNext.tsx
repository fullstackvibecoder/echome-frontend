'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Clapperboard, FileText, Film, Lightbulb, Radar, Sparkles, Archive, Send } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { Thumb } from '@/components/ds/Thumb';
import { cx } from '@/components/ds/cx';
import { api } from '@/lib/api-client';
import { detectVideoUrlTarget } from '@/lib/url-platform';
import { showErrorToast, showSuccessToast } from '@/lib/toast';
import type { DraftReadyItem, PanelTarget, SuggestedCreator, WhatsNextCard } from '@/lib/just-echo-client';

/** Cards shown at once. The server orders them; the rest stay hidden. */
export const WHATS_NEXT_MAX = 4;

const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]';
const LINK_BTN = cx(
  'inline-flex h-8 items-center justify-center rounded-[8px] border border-je-hair bg-je-item px-3 text-[12px] font-bold text-je-ink',
  FOCUS,
);
const GRAD_BTN = cx(
  'je-grad inline-flex h-8 items-center justify-center rounded-[8px] px-3 text-[12px] font-bold text-je-on-grad',
  FOCUS,
);

export type WhatsNextProps = {
  cards: WhatsNextCard[];
  onOpenPanel: (t: PanelTarget) => void;
  /** Radar take: fills the Echo box with the take prompt (the same flow as the Radar tile). */
  onFillTake: (title: string) => void;
  /** Opens the video picker. Omit when video upload is off. */
  onRecord?: () => void;
  /** Called after a follow, so the home data reloads and the card turns into a Radar pick. */
  onChanged: () => void;
};

function Card({ label, icon, testId, children }: { label: string; icon: ReactNode; testId: string; children: ReactNode }) {
  return (
    <section
      data-testid={testId}
      aria-label={label}
      className="flex min-w-0 flex-col gap-3 rounded-[16px] border border-je-hair bg-je-item p-3 text-left"
    >
      <span className="flex items-center gap-2 text-[12px] font-bold text-je-muted">
        <span className="text-je-accent" aria-hidden="true">
          {icon}
        </span>
        {label}
      </span>
      {children}
    </section>
  );
}

function Title({ children }: { children: ReactNode }) {
  return <p className="line-clamp-3 text-[14px] font-bold leading-[1.3] text-je-ink">{children}</p>;
}
function Body({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-[1.4] text-je-muted">{children}</p>;
}

/**
 * Daily drafts Echo wrote from the user's knowledge. Opening one marks it
 * reviewed (JustEchoApp does that when the kit panel opens), Keep marks it
 * reviewed without opening, Dismiss deletes it after a second tap.
 */
function DraftsReady({
  card,
  onOpenPanel,
  onChanged,
}: {
  card: Extract<WhatsNextCard, { kind: 'drafts_ready' }>;
  onOpenPanel: (t: PanelTarget) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function keep(d: DraftReadyItem) {
    setBusy(d.kitId);
    try {
      await api.drafts.recordAction(d.kitId, 'reviewed');
      onChanged();
    } catch (err) {
      showErrorToast(err, 'keeping a draft');
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(d: DraftReadyItem) {
    setBusy(d.kitId);
    try {
      await api.drafts.dismiss(d.kitId);
      setConfirming(null);
      onChanged();
    } catch (err) {
      showErrorToast(err, 'dismissing a draft');
    } finally {
      setBusy(null);
    }
  }

  const more = card.count - card.drafts.length;
  return (
    <Card label="Drafts ready" icon={<FileText size={14} strokeWidth={1.7} />} testId="wn-drafts-ready">
      <Title>{card.count === 1 ? '1 draft ready from your knowledge' : `${card.count} drafts ready from your knowledge`}</Title>
      <ul className="flex flex-col gap-3" aria-label="Drafts">
        {card.drafts.map((d) => (
          <li key={d.kitId} className="flex flex-col gap-2">
            <span className="line-clamp-2 text-[13px] font-bold text-je-ink">{d.title?.trim() || 'Untitled draft'}</span>
            <div className="flex flex-wrap gap-2">
              {confirming === d.kitId ? (
                <>
                  <Button size="sm" loading={busy === d.kitId} disabled={busy !== null} onClick={() => void dismiss(d)} aria-label={`Delete draft ${d.title ?? ''}`.trim()}>
                    Delete draft
                  </Button>
                  <button type="button" className={LINK_BTN} onClick={() => setConfirming(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy !== null}
                    onClick={() => onOpenPanel({ kind: 'kit', id: d.kitId })}
                    aria-label={`Open draft ${d.title ?? ''}`.trim()}
                  >
                    Open
                  </Button>
                  <Button size="sm" loading={busy === d.kitId} disabled={busy !== null} onClick={() => void keep(d)} aria-label={`Keep draft ${d.title ?? ''}`.trim()}>
                    Keep
                  </Button>
                  <button
                    type="button"
                    className={LINK_BTN}
                    disabled={busy !== null}
                    onClick={() => setConfirming(d.kitId)}
                    aria-label={`Dismiss draft ${d.title ?? ''}`.trim()}
                  >
                    Dismiss
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <Link href="/app/library" className="text-[12px] font-bold text-je-muted underline">
          {more === 1 ? '1 more in your library' : `${more} more in your library`}
        </Link>
      )}
    </Card>
  );
}

function RadarStart({ card, onChanged }: { card: Extract<WhatsNextCard, { kind: 'radar_start' }>; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [hint, setHint] = useState<string | null>(null);

  async function follow(key: string, platform: 'youtube' | 'instagram', creatorUrl: string, name: string) {
    setBusy(key);
    setHint(null);
    try {
      const res = await api.creators.follow({ platform, creatorUrl });
      if (res && res.success === false) throw new Error(res.error || 'Could not follow');
      showSuccessToast(`Following ${name}`, 'Their newest videos show up here.');
      setUrl('');
      onChanged();
    } catch (err) {
      showErrorToast(err, 'following a creator');
    } finally {
      setBusy(null);
    }
  }

  function followPasted() {
    const value = url.trim();
    if (!value) return;
    const target = detectVideoUrlTarget(value);
    if (!target) {
      setHint('Paste a YouTube or Instagram channel or profile link.');
      return;
    }
    if (target.kind === 'single') {
      setHint('That is one video. Paste it in the box above to write your take.');
      return;
    }
    void follow('paste', target.platform, value, 'that creator');
  }

  return (
    <Card label="Start your Radar" icon={<Radar size={14} strokeWidth={1.7} />} testId="wn-radar-start">
      <Title>Follow someone and react to what they post.</Title>
      <Body>
        You can repurpose anyone you want. Pick people near your work, like lawyers, lenders or builders, and add your own take: agree or disagree.
      </Body>
      {card.creators.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Suggested creators">
          {card.creators.map((c: SuggestedCreator) => (
            <li key={c.url} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold text-je-ink">{c.name}</span>
                <span className="block truncate text-[12px] text-je-muted">{c.role}</span>
              </span>
              <Button size="sm" loading={busy === c.url} disabled={busy !== null} onClick={() => void follow(c.url, c.platform, c.url, c.name)} aria-label={`Follow ${c.name}`}>
                Follow
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          followPasted();
        }}
      >
        <label htmlFor="wn-paste" className="text-[12px] font-bold text-je-muted">
          Or paste any channel or profile
        </label>
        <div className="flex gap-2">
          <input
            id="wn-paste"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setHint(null);
            }}
            placeholder="youtube.com/@name or instagram.com/name"
            className={cx('h-8 min-w-0 flex-1 rounded-[8px] border border-je-hair bg-je-field px-2 text-[12px] text-je-ink placeholder:text-je-muted', FOCUS)}
          />
          <Button size="sm" type="submit" loading={busy === 'paste'} disabled={busy !== null || !url.trim()}>
            Follow
          </Button>
        </div>
        {hint && (
          <p role="status" className="text-[12px] text-je-muted">
            {hint}
          </p>
        )}
      </form>
    </Card>
  );
}

function BankContent({ card, onRecord }: { card: Extract<WhatsNextCard, { kind: 'bank_content' }>; onRecord?: () => void }) {
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const b = card.breakdown;
  const parts = b
    ? ([
        [b.videos, 'video', 'videos'],
        [b.files, 'file', 'files'],
        [b.emails, 'email export', 'email exports'],
        [b.imports, 'import', 'imports'],
      ] as const)
        .filter(([n]) => n > 0)
        .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    : [];
  const gmail = card.ways.gmail;

  async function requestGmail() {
    setBusy(true);
    try {
      await api.social.requestGmailAccess();
      setAsked(true);
      showSuccessToast('Request sent', 'You will get an email once your account is in.');
    } catch (err) {
      showErrorToast(err, 'requesting Gmail access');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card label="Bank your content" icon={<Archive size={14} strokeWidth={1.7} />} testId="wn-bank">
      <Title>{card.total === 1 ? '1 thing Echo knows about you' : `${card.total} things Echo knows about you`}</Title>
      {parts.length > 0 && <Body>{parts.join(', ')}</Body>}
      <Body>Echo uses what you bank when it writes in your voice. Add more any time.</Body>
      <div className="flex flex-wrap gap-2">
        {onRecord && (
          <Button size="sm" onClick={onRecord}>
            Drop a video
          </Button>
        )}
        <Link href="/app/voice" className={LINK_BTN}>
          Add sources
        </Link>
        <a href="/guides/email-upload" target="_blank" rel="noreferrer" className={LINK_BTN}>
          How to export email (.mbox)
        </a>
        {gmail === 'connected' && <span className="inline-flex h-8 items-center text-[12px] font-bold text-je-ok">Gmail connected</span>}
        {gmail === 'available' && (
          <Link href="/app/settings" className={LINK_BTN}>
            Connect Gmail (beta)
          </Link>
        )}
        {gmail === 'request' &&
          (asked ? (
            <span role="status" className="inline-flex h-8 items-center text-[12px] font-bold text-je-muted">
              Gmail access requested
            </span>
          ) : (
            <Button size="sm" loading={busy} onClick={() => void requestGmail()}>
              Request Gmail access (beta)
            </Button>
          ))}
      </div>
    </Card>
  );
}

function WhatsNextCardView({ card, ...p }: { card: WhatsNextCard } & Omit<WhatsNextProps, 'cards'>) {
  switch (card.kind) {
    case 'drafts_ready':
      return <DraftsReady card={card} onOpenPanel={p.onOpenPanel} onChanged={p.onChanged} />;
    case 'post_kit': {
      const n = card.readyCount;
      return (
        <Card label="Ready to post" icon={<Send size={14} strokeWidth={1.7} />} testId="wn-post-kit">
          <div className="flex gap-3">
            {card.thumbnailUrl && (
              <span className="w-[56px] shrink-0">
                <Thumb src={card.thumbnailUrl} alt="" aspect="reel" />
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-1">
              <Title>{card.title || 'Your latest kit'}</Title>
              <Body>{n === 1 ? '1 kit is waiting to be scheduled.' : `${n} kits are waiting to be scheduled.`}</Body>
            </span>
          </div>
          <div>
            <Button size="sm" variant="primary" onClick={() => p.onOpenPanel({ kind: 'kit', id: card.kitId })}>
              Post it
            </Button>
          </div>
        </Card>
      );
    }
    case 'radar_take':
      return (
        <Card label="From your Radar" icon={<Radar size={14} strokeWidth={1.7} />} testId="wn-radar-take">
          <div className="flex gap-3">
            {card.thumbnailUrl && (
              <span className="w-[72px] shrink-0">
                <Thumb src={card.thumbnailUrl} alt="" aspect="wide" platform={card.platform ?? undefined} />
              </span>
            )}
            <span className="flex min-w-0 flex-col gap-1">
              <Title>{card.title}</Title>
              {card.creatorName && <Body>{card.creatorName}</Body>}
            </span>
          </div>
          <div>
            <Button size="sm" variant="primary" onClick={() => p.onFillTake(card.title)}>
              Write my take
            </Button>
          </div>
        </Card>
      );
    case 'radar_start':
      return <RadarStart card={card} onChanged={p.onChanged} />;
    case 'next_video':
      return (
        <Card label="Your next video" icon={<Lightbulb size={14} strokeWidth={1.7} />} testId="wn-next-video">
          <Title>{card.topic}</Title>
          {card.why && <Body>{card.why}</Body>}
          {p.onRecord && (
            <div>
              <Button size="sm" variant="primary" onClick={p.onRecord}>
                Upload the video
              </Button>
            </div>
          )}
        </Card>
      );
    case 'bank_content':
      return <BankContent card={card} onRecord={p.onRecord} />;
    case 'upgrade':
      return (
        <Card label="Go further" icon={<Sparkles size={14} strokeWidth={1.7} />} testId="wn-upgrade">
          {card.quota && <Title>{`${card.quota.used} of ${card.quota.limit} free kits used`}</Title>}
          <ul className="flex list-disc flex-col gap-1 pl-4 text-[13px] leading-[1.4] text-je-muted">
            {card.points.map((pt) => (
              <li key={pt}>{pt}</li>
            ))}
          </ul>
          <div>
            <a href="/app/billing" className={GRAD_BTN}>
              See plans
            </a>
          </div>
        </Card>
      );
    case 'listing_reels_soon':
      return (
        <Card label="Coming soon" icon={<Film size={14} strokeWidth={1.7} />} testId="wn-listing-reels">
          <Title>Listing reels</Title>
          <Body>Turn a listing into a short reel. Not ready yet.</Body>
        </Card>
      );
  }
}

export function WhatsNext({ cards, ...rest }: WhatsNextProps) {
  const shown = cards.slice(0, WHATS_NEXT_MAX);
  if (shown.length === 0) return null;
  return (
    <div className="@container w-full max-w-[980px]" data-testid="whats-next">
      <h2 className="mb-2 flex items-center gap-2 text-[12px] font-bold text-je-muted">
        <Clapperboard size={14} strokeWidth={1.7} aria-hidden="true" />
        What&apos;s next
      </h2>
      <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:grid-cols-4">
        {shown.map((card) => (
          <WhatsNextCardView key={card.kind} card={card} {...rest} />
        ))}
      </div>
    </div>
  );
}
