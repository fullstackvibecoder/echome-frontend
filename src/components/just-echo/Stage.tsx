'use client';

import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { CalendarPlus, Clapperboard, Video } from 'lucide-react';
import { Button } from '@/components/ds/Button';
import { Tile } from '@/components/ds/Tile';
import type { HomeSuggestion, PanelTarget, RequestedOutput, SendExtras, WhatsNextCard } from '@/lib/just-echo-client';
import type { EchoFileKind, FileChoice } from '@/lib/just-echo/echo-files';
import { EchoBox } from './EchoBox';
import { FirstVisit } from './FirstVisit';
import { Thread } from './thread/Thread';
import { hasFinishedResult, type ThreadItem } from './thread/thread-model';
import { WhatsNext } from './WhatsNext';
import { NewVideoSuggestion, isKeptHere, markKeptHere } from './NewVideoSuggestion';
import { findVideoLink } from '@/lib/just-echo/video-link';
import type { PhotosHandler } from '@/lib/just-echo/reel-files';

export type StageProps = {
  mode: 'new' | 'thread';
  firstName: string | null;
  suggestions: HomeSuggestion[];
  /** The "What's next" row. When present it replaces the suggestion tiles. */
  whatsNext?: WhatsNextCard[];
  /** Reload the home data (after following a creator from a card). */
  onHomeChanged?: () => void;
  items: ThreadItem[];
  sending: boolean;
  notFound: boolean;
  draft: string;
  setDraft: (v: string) => void;
  onSend: (t: string, outputs?: RequestedOutput[], extras?: SendExtras) => void | Promise<boolean | void>;
  /** Changes when the conversation changes, so manual chip picks reset. */
  chipsResetKey?: string;
  onOpenPanel: (t: PanelTarget) => void;
  onConfirm: (id: string, ok: boolean) => void;
  confirmingId: string | null;
  onNew: () => void;
  /** Video upload from the Echo box or a file dropped on the Stage. Omit to hide both. */
  onVideo?: (file: File, outputs: RequestedOutput[]) => void;
  videoProgress?: number | null;
  videoStage?: 'compressing' | 'uploading';
  videoTimeLeft?: string | null;
  videoHint?: string | null;
  /** Photos (and an optional voice memo) for a listing reel. Omit to hide photo drops. */
  onPhotos?: PhotosHandler;
  /** Audio, documents, text and email archives from the Echo box. Resolves an error line, or nothing. */
  onFile?: (file: File, kind: EchoFileKind, choice: FileChoice, outputs: RequestedOutput[]) => Promise<string | void>;
  /** From the home data. True shows the first-visit screen in new mode. */
  isNewUser?: boolean;
  /** True while the home data has never loaded. New mode shows a neutral placeholder until it resolves. */
  homeLoading?: boolean;
  /** The sample panel is open beside the chat. */
  samplePanelOpen?: boolean;
  /** The panel open beside the thread, so a job row can stay compact. */
  openPanel?: PanelTarget | null;
  /** The open conversation, used to remember a "Keep here" choice. */
  conversationId?: string | null;
  /** Start a new chat and send this text (a video link) there. */
  onNewWithText?: (text: string) => void;
  /** Start a new chat and attach this video file there. */
  onNewWithVideo?: (file: File, outputs: RequestedOutput[]) => void;
};

export const STEER_PLACEHOLDER = 'Steer it...';
export const STEER_KIT_PLACEHOLDER = 'Steer this kit, or start a new chat for something else';
/** The full line clips in a phone-width box, so narrow screens get the first half. */
export const STEER_KIT_PLACEHOLDER_SHORT = 'Steer this kit, or start a new chat';

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.('(max-width: 639px)');
    if (!mq) return;
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  return narrow;
}

function DropZone({ onFiles, children }: { onFiles?: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  if (!onFiles) return <>{children}</>;
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return (
    <div
      className={`h-full ${over ? 'outline-2 -outline-offset-8 outline-dashed outline-[var(--je-accent)]' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length > 0) onFiles(files);
      }}
    >
      {children}
    </div>
  );
}

function partOfDay(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Morning';
  if (h < 18) return 'Afternoon';
  return 'Evening';
}

export function Stage(props: StageProps) {
  const { mode, firstName, suggestions, whatsNext, onHomeChanged, items, sending, notFound, draft, setDraft, onSend, onOpenPanel, onConfirm, confirmingId, onNew, chipsResetKey, onVideo, onPhotos, onFile, videoProgress, videoStage, videoTimeLeft, videoHint, isNewUser, homeLoading, samplePanelOpen, openPanel, conversationId, onNewWithText, onNewWithVideo } = props;
  const outputsRef = useRef<RequestedOutput[]>([]);
  const narrow = useNarrow();
  // Finished video jobs in this thread, so the composer and the new-video offer know a kit exists.
  const [doneVideoIds, setDoneVideoIds] = useState<ReadonlySet<string>>(() => new Set());
  const onVideoDone = useCallback((id: string) => {
    setDoneVideoIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  const hasKit = mode === 'thread' && hasFinishedResult(items, doneVideoIds);
  const keptKey = conversationId ?? 'none';
  const [, bumpKept] = useState(0);
  const [pendingVideo, setPendingVideo] = useState<{ file: File; outputs: RequestedOutput[] } | null>(null);
  const keptHere = isKeptHere(keptKey);
  const offerNew = hasKit && !keptHere && !sending;
  // A file chosen or dropped into a conversation that already has a kit waits for the user's answer.
  const guardedVideo = onVideo
    ? (file: File, outputs: RequestedOutput[]) => {
        if (offerNew && onNewWithVideo) setPendingVideo({ file, outputs });
        else onVideo(file, outputs);
      }
    : undefined;
  // Dropped files go to the Echo box, which decides: a video starts clips, photos become thumbnails.
  const addFilesRef = useRef<((files: File[]) => void) | null>(null);
  const dropped = guardedVideo || onPhotos || onFile ? (files: File[]) => addFilesRef.current?.(files) : undefined;
  const videoProps = { onAttachVideo: guardedVideo, onPhotos, onFile, addFilesRef, videoProgress, videoStage, videoTimeLeft, videoHint, outputsRef };
  const draftLink = offerNew && onNewWithText ? findVideoLink(draft) : null;
  const showOffer = pendingVideo !== null || draftLink !== null;
  function keepHere() {
    markKeptHere(keptKey);
    bumpKept((n) => n + 1);
    if (pendingVideo && onVideo) onVideo(pendingVideo.file, pendingVideo.outputs);
    setPendingVideo(null);
  }
  function newChat() {
    if (pendingVideo) {
      onNewWithVideo?.(pendingVideo.file, pendingVideo.outputs);
      setPendingVideo(null);
    } else {
      onNewWithText?.(draft);
    }
  }
  function focusComposer() {
    document.querySelector<HTMLElement>('[data-echo-input]')?.focus();
  }
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const dropRef = useRef<HTMLInputElement>(null);

  if (mode === 'thread') {
    if (notFound) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
          <p className="text-[15px] font-bold">This conversation is not available.</p>
          <Button variant="primary" onClick={onNew}>
            New conversation
          </Button>
        </div>
      );
    }
    return (
      <DropZone onFiles={dropped}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="min-h-0 flex-1">
            <Thread items={items} onOpenPanel={onOpenPanel} onConfirm={onConfirm} confirmingId={confirmingId} setDraft={setDraft} openPanel={openPanel} uploadProgress={videoProgress ?? null} uploadStage={videoStage} uploadTimeLeft={videoTimeLeft ?? null} doneVideoIds={doneVideoIds} onVideoDone={onVideoDone} afterResult={sending ? null : { onNew, onKeep: focusComposer }} />
          </div>
          <div className="px-[max(1rem,calc((100%-760px)/2))] py-4">
            {showOffer && <NewVideoSuggestion onNewChat={newChat} onKeepHere={keepHere} />}
            <EchoBox onSend={onSend} disabled={sending} placeholder={hasKit ? (narrow ? STEER_KIT_PLACEHOLDER_SHORT : STEER_KIT_PLACEHOLDER) : STEER_PLACEHOLDER} autoFocus value={draft} onChange={setDraft} resetKey={chipsResetKey} {...videoProps} />
          </div>
        </div>
      </DropZone>
    );
  }

  if (homeLoading) {
    return <div data-testid="home-loading" aria-busy="true" className="h-full" />;
  }

  if (isNewUser) {
    return (
      <DropZone onFiles={dropped}>
        <FirstVisit onOpenPanel={onOpenPanel} onVideo={onVideo} outputsRef={outputsRef} samplePanelOpen={samplePanelOpen}>
          <EchoBox
            onSend={onSend}
            disabled={sending}
            placeholder="Paste a link or type an idea..."
            value={draft}
            onChange={setDraft}
            inputRef={boxRef}
            resetKey={chipsResetKey}
            {...videoProps}
          />
        </FirstVisit>
      </DropZone>
    );
  }

  const tiles = suggestions.slice(0, 3);
  // Greet only when a first name is already known; otherwise the headline stands alone.
  const greeting = firstName ? `${partOfDay()}, ${firstName}.` : null;

  const videoBusy = (videoProgress ?? null) !== null;

  function fillTake(label: string) {
    setDraft(`Write my take on "${label}". My angle: `);
    boxRef.current?.focus();
  }

  return (
    <DropZone onFiles={dropped}>
    <div className="flex h-full flex-col items-center overflow-y-auto p-6">
    <div className="m-auto flex w-full flex-col items-center gap-6">
      <h1 className="text-center text-[44px] font-black leading-[1.1] tracking-[-0.04em]">
        {greeting && <span className="block">{greeting}</span>}
        <span className="je-grad-text block">What did you talk about today?</span>
      </h1>
      <div className="je-echo-lg flex w-full max-w-[860px] flex-wrap items-start gap-3">
        {onVideo && (
          <>
            <Button
              variant="primary"
              className="h-[52px] gap-2 px-5 text-[15px]"
              disabled={(videoProgress ?? null) !== null}
              onClick={() => dropRef.current?.click()}
            >
              <Video size={20} strokeWidth={1.7} aria-hidden="true" />
              Drop a video
            </Button>
            <input
              ref={dropRef}
              type="file"
              accept="video/*"
              className="hidden"
              data-testid="home-video-input"
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onVideo(file, outputsRef.current);
              }}
            />
          </>
        )}
        <div className="min-w-[260px] flex-1">
          <EchoBox
            onSend={onSend}
            disabled={sending}
            placeholder="Paste a link or tell Echo what to make..."
            autoFocus
            value={draft}
            onChange={setDraft}
            inputRef={boxRef}
            resetKey={chipsResetKey}
            {...videoProps}
          />
        </div>
      </div>
      {whatsNext && whatsNext.length > 0 ? (
        <WhatsNext
          cards={whatsNext}
          onOpenPanel={onOpenPanel}
          onFillTake={fillTake}
          onRecord={onVideo && !videoBusy ? () => dropRef.current?.click() : undefined}
          onChanged={() => onHomeChanged?.()}
        />
      ) : tiles.length > 0 && (
        <div data-testid="suggestion-tiles" className="grid w-full max-w-[760px] grid-cols-1 gap-3 sm:grid-cols-3">
          {tiles.map((s, i) => (
            <SuggestionTile key={`${s.kind}:${s.id ?? i}`} s={s} onOpenPanel={onOpenPanel} onFillTake={fillTake} />
          ))}
        </div>
      )}
    </div>
    </div>
    </DropZone>
  );
}

function SuggestionTile({
  s,
  onOpenPanel,
  onFillTake,
}: {
  s: HomeSuggestion;
  onOpenPanel: (t: PanelTarget) => void;
  onFillTake: (label: string) => void;
}) {
  if (s.kind === 'open_day') {
    return (
      <Tile
        picture={
          <span className="flex h-full w-full items-center justify-center bg-je-item">
            <CalendarPlus size={28} strokeWidth={1.7} className="text-je-accent" />
          </span>
        }
        action="Fill today"
        onClick={() => onOpenPanel({ kind: 'calendar' })}
      />
    );
  }
  if (s.kind === 'unclipped_video') {
    return (
      <Tile
        picture={
          <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-je-item px-3">
            <Clapperboard size={24} strokeWidth={1.7} className="text-je-accent" />
            <span className="line-clamp-1 max-w-full text-[13px] font-bold text-je-muted">{s.label}</span>
          </span>
        }
        action="Clip this video"
        onClick={() => onOpenPanel({ kind: 'clips', id: s.id })}
      />
    );
  }
  return (
    <Tile
      picture={
        <span className="flex h-full w-full flex-col justify-center gap-1 bg-je-item px-3">
          <span className="text-[13px] font-bold text-je-muted">Radar</span>
          <span className="line-clamp-2 text-[14px] font-bold">{s.label}</span>
        </span>
      }
      action="Write my take"
      onClick={() => onFillTake(s.label)}
    />
  );
}
