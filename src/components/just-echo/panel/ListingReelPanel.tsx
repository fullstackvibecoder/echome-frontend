'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { IconButton } from '@/components/ds/IconButton';
import { copyAsPlainText } from '@/lib/clipboard';
import {
  approveListingReel,
  confirmReelProfile,
  getListingReelDownload,
  getReelProfile,
  JustEchoHttpError,
  reviseListingReel,
  updateReelProfile,
  type ListingReelApproval,
  type ListingReelChange,
  type ListingReelClaim,
  type ListingReelView,
  type ReelFlag,
  type ReelProfile,
  type ReelProfileField,
} from '@/lib/just-echo-client';
import { activeStepIndex, REEL_STEPS } from '../thread/reel-stages';
import { useListingReel } from '../thread/useListingReel';
import { PanelNote, PanelSection } from './PanelSection';

const GENERIC_ERROR = 'That did not work. Try again.';

const ADDRESS_ORIGIN: Record<string, string> = {
  text: 'from your note',
  link: 'from your link',
  voice: 'from your voice memo',
  photo: 'from the photo',
  you: 'from you',
};

const SOURCE_LABEL: Record<string, string> = {
  settings: 'from your settings',
  kb: 'from your knowledge base',
  web: 'from the web',
  you: 'from you',
};

const END_CARD_FIELDS: { field: ReelProfileField; label: string }[] = [
  { field: 'agentNames', label: 'Agent names' },
  { field: 'teamName', label: 'Team' },
  { field: 'phone', label: 'Phone' },
  { field: 'brokerage', label: 'Brokerage' },
];

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function errorLine(err: unknown): string {
  return err instanceof JustEchoHttpError && err.message ? err.message : GENERIC_ERROR;
}

function Err({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-[13px] text-je-ink-2">
      {children}
    </p>
  );
}

const inputClass =
  'h-9 min-w-0 flex-1 rounded-[8px] border border-je-hair bg-je-item px-3 text-[14px] text-je-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]';

function ClaimLine({ claim }: { claim: ListingReelClaim }) {
  let source: ReactNode;
  if (claim.origin === 'from_you') source = 'from you';
  else if (claim.origin === 'kb') source = 'from your knowledge base';
  else if (claim.sourceUrl) {
    source = (
      <a href={claim.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-je-accent underline">
        {claim.sourceTitle || claim.sourceUrl}
      </a>
    );
  } else source = claim.sourceTitle || 'from the web';
  return (
    <li className="text-[13px] text-je-muted">
      {claim.text} (<span>{source}</span>)
    </li>
  );
}

function PendingView({ view }: { view: ListingReelView }) {
  const active = activeStepIndex(view.stage);
  return (
    <PanelSection title="Making your reel">
      {view.stage === 'queued' ? (
        <p className="text-[14px] font-bold">In line, starting soon</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {REEL_STEPS.map((s, i) => (
            <li key={s.label} aria-current={i === active ? 'step' : undefined} className={i === active ? 'text-[14px] font-bold' : 'text-[14px] text-je-muted'}>
              {s.label}
            </li>
          ))}
        </ol>
      )}
      <PanelNote>It is safe to leave this page. We will email you when it is ready.</PanelNote>
    </PanelSection>
  );
}

export function ListingReelPanel({ reelId, refreshKey = 0 }: { reelId: string; refreshKey?: number }) {
  const { view, loadFailed, refresh, apply, watch } = useListingReel(reelId);
  const [profile, setProfile] = useState<ReelProfile | null>(null);
  const [profileFailed, setProfileFailed] = useState(false);
  const [approval, setApproval] = useState<ListingReelApproval | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [addressDraft, setAddressDraft] = useState<string | null>(null);
  const [refundConfirm, setRefundConfirm] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeText, setChangeText] = useState('');
  const [fieldDrafts, setFieldDrafts] = useState<Partial<Record<ReelProfileField, string>>>({});
  const [copied, setCopied] = useState(false);

  const setError = useCallback((key: string, message?: string) => {
    setErrors((cur) => {
      const next = { ...cur };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      setProfile(await getReelProfile());
      setProfileFailed(false);
    } catch {
      setProfileFailed(true);
    }
  }, []);

  useEffect(() => {
    // The state is set after the fetch resolves, not synchronously in the effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadProfile();
  }, [loadProfile]);

  // Echo finished a tool: look again.
  const firstKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey !== firstKey.current) void refresh();
  }, [refreshKey, refresh]);

  // A reel approved earlier: fetch fresh download links.
  const approved = view?.stage === 'approved';
  useEffect(() => {
    if (!approved || approval) return;
    let live = true;
    getListingReelDownload(reelId)
      .then((a) => live && setApproval(a))
      .catch((err) => live && setError('download', errorLine(err)));
    return () => {
      live = false;
    };
  }, [approved, approval, reelId, setError]);

  async function revise(key: string, change: ListingReelChange, after?: () => void) {
    setBusy(key);
    setError(key);
    try {
      apply(await reviseListingReel(reelId, change));
      after?.();
    } catch (err) {
      if (change.kind === 'refund') setRefundConfirm(false);
      setError(key, errorLine(err));
    } finally {
      setBusy(null);
    }
  }

  async function saveProfile(field: ReelProfileField) {
    const value = (fieldDrafts[field] ?? '').trim();
    if (!value) return;
    const key = `profile-${field}`;
    setBusy(key);
    setError(key);
    try {
      await updateReelProfile({ [field]: value });
      setFieldDrafts((d) => ({ ...d, [field]: '' }));
      await Promise.all([loadProfile(), refresh()]);
    } catch (err) {
      setError(key, errorLine(err));
    } finally {
      setBusy(null);
    }
  }

  async function confirmField(field: ReelProfileField) {
    const key = `profile-${field}`;
    setBusy(key);
    setError(key);
    try {
      await confirmReelProfile([field]);
      await Promise.all([loadProfile(), refresh()]);
    } catch (err) {
      setError(key, errorLine(err));
    } finally {
      setBusy(null);
    }
  }

  async function approve() {
    setBusy('approve');
    setError('approve');
    try {
      setApproval(await approveListingReel(reelId));
      await refresh();
    } catch (err) {
      setError('approve', errorLine(err));
      // The end card refresh runs in the background: look again until it settles.
      watch();
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function copyCaption() {
    if (!approval) return;
    if (await copyAsPlainText(approval.caption)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  if (!view) return <PanelNote>{loadFailed ? 'Could not load this reel.' : 'Loading...'}</PanelNote>;

  if (view.stage === 'failed') {
    return (
      <PanelSection title="Listing reel">
        <p role="alert" className="text-[14px] text-je-ink">
          {view.progressLabel}
        </p>
      </PanelSection>
    );
  }
  if (view.stage !== 'draft' && view.stage !== 'approved') return <PendingView view={view} />;

  const isDraft = view.stage === 'draft';
  const addressSlot = view.slots.find((s) => s.kind === 'address');
  const address = view.address ?? addressSlot?.text ?? '';
  const addressOrigin = view.addressOrigin ?? addressSlot?.addressOrigin;
  const storySlots = view.slots.filter((s) => s.kind !== 'address');
  const otherFormat = view.format === 'prestige' ? 'gameday' : 'prestige';
  const otherFormatName = otherFormat === 'gameday' ? 'Game Day' : 'Prestige';
  const missing = new Set(view.profileMissing);
  const unconfirmed = new Set(view.profileUnconfirmed);
  const sources: Partial<Record<ReelProfileField, string>> = { ...(profile?.sources ?? {}), ...view.profileSources };
  const disabledAll = busy !== null;

  const flagActions = (f: ReelFlag, key: string): ReactNode => {
    if (f.kind === 'frame' && f.shotIndex !== undefined) {
      const shotIndex = f.shotIndex;
      const noReshoots = view.reshootsLeft === 0;
      return (
        <>
          {noReshoots && <p className="text-[13px] text-je-muted">We couldn&apos;t make a clean clip from these photos.</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={disabledAll || noReshoots} onClick={() => revise(key, { kind: 'reshoot', shotIndex })}>
              Re-shoot this shot
            </Button>
            <Button size="sm" disabled={disabledAll} onClick={() => revise(key, { kind: 'remove_shot', shotIndex })}>
              Remove this shot
            </Button>
            {noReshoots && !refundConfirm && (
              <Button size="sm" disabled={disabledAll} onClick={() => setRefundConfirm(true)}>
                Refund this reel
              </Button>
            )}
          </div>
          {noReshoots && refundConfirm && (
            <div className="flex flex-col gap-2">
              <p className="text-[14px]">Refund this reel? The video will be deleted.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={disabledAll} onClick={() => revise(key, { kind: 'refund' }, () => setRefundConfirm(false))}>
                  Yes, refund
                </Button>
                <Button size="sm" disabled={disabledAll} onClick={() => setRefundConfirm(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </>
      );
    }
    if (f.kind === 'staging_unchecked') {
      return (
        <>
          <p className="text-[13px] text-je-muted">Some photos were virtually staged. Check that the furniture and decor match what a buyer will see.</p>
          <div>
            <Button size="sm" disabled={disabledAll} onClick={() => revise(key, { kind: 'acknowledge', flagKind: 'staging_unchecked' })}>
              I checked the staging
            </Button>
          </div>
        </>
      );
    }
    if (f.kind === 'frame_check_unavailable') {
      return (
        <>
          <p className="text-[13px] text-je-muted">We could not check every frame automatically. Watch the video and make sure nothing looks wrong.</p>
          <div>
            <Button size="sm" disabled={disabledAll} onClick={() => revise(key, { kind: 'acknowledge', flagKind: 'frame_check_unavailable' })}>
              I checked these frames
            </Button>
          </div>
        </>
      );
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-[20px]">
      {view.videoUrl ? (
        <video aria-label="Reel video" controls playsInline src={view.videoUrl} className="w-full rounded-[12px] bg-black" />
      ) : (
        <PanelNote>The video is not available right now.</PanelNote>
      )}

      {view.revisionError && <p className="text-[14px] text-je-ink-2">{view.revisionError}</p>}

      {approval && (
        <PanelSection title="Your reel is approved">
          <div className="flex flex-wrap gap-2">
            <a href={approval.downloadUrl} download className="je-grad inline-flex h-10 items-center rounded-[12px] px-4 text-[14px] font-bold text-je-on-grad">
              Download reel
            </a>
            <a href={approval.claimsSheetUrl} download className="inline-flex h-10 items-center rounded-[12px] border border-je-hair bg-je-item px-4 text-[14px] font-bold text-je-ink">
              Download claims
            </a>
          </div>
          <div className="flex items-start gap-2 rounded-[12px] border border-je-hair bg-je-item p-3">
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[14px]">{approval.caption}</p>
            <IconButton label="Copy caption" icon={Copy} size={30} onClick={copyCaption} />
          </div>
          {copied && <p role="status" className="text-[13px] text-je-muted">Copied.</p>}
        </PanelSection>
      )}
      {approved && !approval && <Err>{errors.download}</Err>}

      <PanelSection title="Researched as">
        {isDraft ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const next = (addressDraft ?? address).trim();
              if (next) void revise('address', { kind: 'address', address: next }, () => setAddressDraft(null));
            }}
          >
            <p className="text-[14px]">
              {address} {addressOrigin && <span className="text-je-muted">({ADDRESS_ORIGIN[addressOrigin] ?? addressOrigin})</span>}
            </p>
            <div className="flex gap-2">
              <input aria-label="Address" className={inputClass} value={addressDraft ?? address} onChange={(e) => setAddressDraft(e.target.value)} />
              <Button size="sm" type="submit" disabled={disabledAll}>
                Save address
              </Button>
            </div>
            <Err>{errors.address}</Err>
          </form>
        ) : (
          <p className="text-[14px]">{address}</p>
        )}
      </PanelSection>

      {storySlots.length > 0 && (
        <PanelSection title="The story">
          <ul className="flex flex-col gap-3">
            {storySlots.map((s) => (
              <li key={s.key} className="flex flex-col gap-1">
                <p className="text-[14px] font-medium">{s.text}</p>
                {s.claims.length > 0 && (
                  <ul className="flex flex-col gap-1 pl-3">
                    {s.claims.map((c, i) => (
                      <ClaimLine key={`${s.key}-${i}`} claim={c} />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </PanelSection>
      )}
      {view.floor && <PanelNote>We found little to say about this area, so the story is short. Use Change something to add what you know.</PanelNote>}

      {isDraft && view.flags.length > 0 && (
        <PanelSection title="To check before you approve">
          <ul className="flex flex-col gap-3">
            {view.flags.map((f, i) => {
              const key = `flag-${i}`;
              return (
                <li key={key} className="flex flex-col gap-2 rounded-[12px] border border-je-hair bg-je-item p-3">
                  <p className="text-[14px]">
                    {f.atSec !== undefined && <span className="je-mono mr-2 text-[12px] text-je-muted">{clock(f.atSec)}</span>}
                    {f.reason}
                  </p>
                  {flagActions(f, key)}
                  <Err>{errors[key]}</Err>
                </li>
              );
            })}
          </ul>
        </PanelSection>
      )}

      {isDraft && (
        <PanelSection title="Re-shoots">
          <p className="text-[14px]">Re-shoots left: {view.reshootsLeft}</p>
          {view.format && (
            <div className="flex flex-col gap-1">
              <div>
                <Button size="sm" disabled={disabledAll || view.reshootsLeft === 0} onClick={() => revise('format', { kind: 'format', format: otherFormat })}>
                  Switch to {otherFormatName}
                </Button>
              </div>
              <p className="text-[13px] text-je-muted">Switching format uses 1 re-shoot.</p>
              <Err>{errors.format}</Err>
            </div>
          )}
        </PanelSection>
      )}

      <PanelSection title="End card">
        {profileFailed && !profile && <PanelNote>Could not load your end card details.</PanelNote>}
        <ul className="flex flex-col gap-3">
          {END_CARD_FIELDS.map(({ field, label }) => {
            const key = `profile-${field}`;
            const value = profile?.[field as 'agentNames'] as string | undefined;
            const isMissing = missing.has(field);
            const needsConfirm = unconfirmed.has(field);
            if (!isMissing && !value && !needsConfirm) return null;
            return (
              <li key={field} className="flex flex-col gap-1">
                {isMissing ? (
                  isDraft ? (
                    <form
                      className="flex flex-col gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveProfile(field);
                      }}
                    >
                      <label htmlFor={`reel-${field}`} className="text-[13px] font-bold text-je-muted">
                        {label}
                      </label>
                      <div className="flex gap-2">
                        <input
                          id={`reel-${field}`}
                          className={inputClass}
                          value={fieldDrafts[field] ?? ''}
                          onChange={(e) => setFieldDrafts((d) => ({ ...d, [field]: e.target.value }))}
                        />
                        <Button size="sm" type="submit" disabled={disabledAll || !(fieldDrafts[field] ?? '').trim()} aria-label={`Save ${label.toLowerCase()}`}>
                          Save
                        </Button>
                      </div>
                    </form>
                  ) : null
                ) : (
                  <>
                    <p className="text-[13px] font-bold text-je-muted">{label}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px]">{value}</span>
                      {sources[field] && <span className="text-[13px] text-je-muted">{SOURCE_LABEL[sources[field] as string]}</span>}
                      {needsConfirm && isDraft && (
                        <Button size="sm" disabled={disabledAll} aria-label={`Confirm ${label.toLowerCase()}`} onClick={() => confirmField(field)}>
                          Confirm
                        </Button>
                      )}
                    </div>
                  </>
                )}
                <Err>{errors[key]}</Err>
              </li>
            );
          })}
        </ul>
      </PanelSection>

      {isDraft && (
        <PanelSection title="Next">
          {changeOpen ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const text = changeText.trim();
                if (text) void revise('change', { kind: 'edit_text', instruction: text }, () => { setChangeText(''); setChangeOpen(false); });
              }}
            >
              <label htmlFor="reel-change" className="text-[13px] font-bold text-je-muted">
                What should change?
              </label>
              <textarea
                id="reel-change"
                rows={3}
                maxLength={500}
                className="rounded-[8px] border border-je-hair bg-je-item p-3 text-[14px] text-je-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)]"
                value={changeText}
                onChange={(e) => setChangeText(e.target.value)}
              />
              <div className="flex gap-2">
                <Button size="sm" type="submit" disabled={disabledAll || !changeText.trim()}>
                  Send change
                </Button>
                <Button size="sm" onClick={() => setChangeOpen(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div>
              <Button size="sm" onClick={() => setChangeOpen(true)}>
                Change something
              </Button>
            </div>
          )}
          <Err>{errors.change}</Err>
          <div>
            <Button variant="primary" disabled={!view.canApprove || disabledAll} loading={busy === 'approve'} onClick={approve}>
              Approve
            </Button>
          </div>
          <Err>{errors.approve}</Err>
        </PanelSection>
      )}
    </div>
  );
}
