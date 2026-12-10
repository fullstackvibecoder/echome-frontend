'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { ArrowUp, Mic, Paperclip, Square, X } from 'lucide-react';
import { IconButton } from '@/components/ds/IconButton';
import { MAX_MESSAGE_CHARS, type RequestedOutput, type SendExtras } from '@/lib/just-echo-client';
import { useEchoMic } from '@/components/echo/useEchoMic';
import { findVideoLink, isOwnByDefaultLink } from '@/lib/just-echo/video-link';
import {
  PASTE_TOO_LONG_LINE,
  INGEST_FAILED_LINE,
  checkVideoSize,
  planFileDrop,
  type EchoFileKind,
  type FileChoice,
} from '@/lib/just-echo/echo-files';
import { inferOutputs, OUTPUT_ORDER } from '@/lib/just-echo/infer-outputs';
import {
  MIN_PHOTOS_LINE,
  WAIT_FOR_UPLOAD_LINE,
  MIN_REEL_PHOTOS,
  REEL_FAILED_LINE,
  UPLOAD_FAILED_LINE,
  planDrop,
  type PhotosHandler,
} from '@/lib/just-echo/reel-files';
import { OutputChips } from './OutputChips';
import { FileChoiceRow, ModeToggle, OwnerChips, RecordingBars, formatClock, type Owner, type SourceMode } from './SourceChoices';

const LINE_PX = 26;
const MAX_LINES = 6;

export type EchoBoxProps = {
  /** May return a promise that resolves false when the send failed (the chips are then restored). */
  onSend: (text: string, outputs?: RequestedOutput[], extras?: SendExtras) => void | Promise<boolean | void>;
  disabled: boolean;
  placeholder: string;
  autoFocus?: boolean;
  value: string;
  onChange: (v: string) => void;
  /** Lets a parent focus the box (for example after a suggestion tile fills it). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** When this changes (new conversation, or switching conversations) manual chip picks are dropped. */
  resetKey?: string;
  /** When set, the box shows an attach button for a video file. Receives the file and the chosen outputs. */
  onAttachVideo?: (file: File, outputs: RequestedOutput[]) => void;
  /** 0 to 100 while a video uploads, null otherwise. */
  videoProgress?: number | null;
  videoStage?: 'compressing' | 'uploading';
  videoTimeLeft?: string | null;
  videoHint?: string | null;
  /** Mirrors the chips currently selected, so a parent can read them (for example on a file drop). */
  outputsRef?: MutableRefObject<RequestedOutput[]>;
  /** When set, images dropped or picked become thumbnails and a send starts a listing reel. */
  onPhotos?: PhotosHandler;
  /** The box registers its file handler here so a parent drop zone can hand it dropped files. */
  addFilesRef?: MutableRefObject<((files: File[]) => void) | null>;
  /**
   * When set, audio, PDF, DOCX, TXT, MD and MBOX files are accepted. The box asks "Add to my Voice"
   * or "Make content from it", then calls this. Resolve with an error line when it failed.
   */
  onFile?: (file: File, kind: EchoFileKind, choice: FileChoice, outputs: RequestedOutput[]) => Promise<string | void>;
};

const OWNER_FIRST_LINE = 'Tell Echo whose video this is first.';
const OWNER_OTHER_VOICE_LINE = "Someone else's videos do not go into your Voice. Echo will write your take instead.";

// A stable id per staged file, so thumbnails keep their identity when others are removed.
const fileIds = new WeakMap<File, number>();
let nextFileId = 0;
function fileId(file: File): number {
  let id = fileIds.get(file);
  if (id === undefined) {
    id = nextFileId++;
    fileIds.set(file, id);
  }
  return id;
}

/** What the line under the box says, when it is not plain text. */
type Notice = { kind: 'text'; text: string } | { kind: 'no_reels' };

function Thumb({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSrc(url);
    return () => URL.revokeObjectURL?.(url);
  }, [file]);
  return (
    <li className="relative h-[56px] w-[56px] shrink-0 overflow-hidden rounded-[10px] bg-je-item">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt="" className="h-full w-full object-cover" />}
      <button
        type="button"
        aria-label={`Remove photo ${file.name}`}
        onClick={onRemove}
        className="absolute right-0.5 top-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-black/60 text-white focus-visible:outline-2 focus-visible:outline-[var(--je-accent)]"
      >
        <X size={12} strokeWidth={2} aria-hidden="true" />
      </button>
    </li>
  );
}

export function EchoBox({ onSend, disabled, placeholder, autoFocus, value, onChange, inputRef, resetKey, onAttachVideo, videoProgress, videoStage, videoTimeLeft, videoHint, outputsRef, onPhotos, addFilesRef, onFile }: EchoBoxProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  // null = the user has not tapped a chip, so the selection follows the typed text.
  const [manual, setManual] = useState<RequestedOutput[] | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [voice, setVoice] = useState<File | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [uploading, setUploading] = useState(false);
  // A file waiting for "Add to my Voice" or "Make content from it".
  const [pending, setPending] = useState<{ file: File; kind: EchoFileKind } | null>(null);
  // Words for a file being worked on, null when idle.
  const [working, setWorking] = useState<string | null>(null);
  const [mode, setMode] = useState<SourceMode>('content');
  const [owner, setOwner] = useState<{ link: string; who: Owner | null; take: string } | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
  });
  // A voice note becomes text in the box, for the user to read and send.
  const mic = useEchoMic((text) => {
    const cur = valueRef.current.replace(/\s+$/, '');
    onChangeRef.current(cur ? `${cur} ${text}` : text);
    ref.current?.focus();
  });
  const micBusy = mic.micState === 'recording' || mic.micState === 'transcribing';
  const micSupported =
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const link = findVideoLink(value);
  const ownByDefault = link !== null && isOwnByDefaultLink(link);
  const askOwner = link !== null && !ownByDefault && mode === 'content';
  const ownerNow = owner && owner.link === link ? owner : null;
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setManual(null);
    // A different conversation: staged files and their notice belong to the old one.
    setPhotos([]);
    setVoice(null);
    setNotice(null);
    setPending(null);
    setMode('content');
    setOwner(null);
  }
  const selected = manual ?? inferOutputs(value);
  useLayoutEffect(() => {
    if (outputsRef) outputsRef.current = mode === 'voice' ? [] : selected;
  });

  function handleFiles(files: File[]) {
    if (uploading) {
      setNotice({ kind: 'text', text: WAIT_FOR_UPLOAD_LINE });
      return;
    }
    if (onFile) {
      const filePlan = planFileDrop(files, photos.length);
      if (filePlan?.kind === 'error') {
        setNotice({ kind: 'text', text: filePlan.line });
        return;
      }
      if (filePlan) {
        setPending({ file: filePlan.file, kind: filePlan.fileKind });
        setNotice(filePlan.note ? { kind: 'text', text: filePlan.note } : null);
        return;
      }
    }
    const plan = planDrop(files, photos.length);
    if (plan.kind === 'error') {
      setNotice({ kind: 'text', text: plan.line });
      return;
    }
    if (plan.kind === 'video') {
      const size = checkVideoSize(plan.file);
      if (!size.ok) {
        setNotice({ kind: 'text', text: size.line });
        return;
      }
      setNotice(size.note ? { kind: 'text', text: size.note } : null);
      onAttachVideo?.(plan.file, mode === 'voice' ? [] : selected);
      return;
    }
    if (!onPhotos) return;
    setPhotos((cur) => [...cur, ...plan.photos]);
    if (plan.voice) setVoice(plan.voice);
    setNotice(plan.line ? { kind: 'text', text: plan.line } : null);
  }
  const handleFilesRef = useRef(handleFiles);
  useLayoutEffect(() => {
    handleFilesRef.current = handleFiles;
  });
  useEffect(() => {
    if (!addFilesRef) return;
    addFilesRef.current = (files) => handleFilesRef.current(files);
    return () => {
      addFilesRef.current = null;
    };
  }, [addFilesRef]);

  async function sendPhotos() {
    if (disabled || uploading || !onPhotos) return;
    if (photos.length < MIN_REEL_PHOTOS) {
      setNotice({ kind: 'text', text: MIN_PHOTOS_LINE });
      return;
    }
    setNotice(null);
    setUploading(true);
    const sentPhotos = photos;
    const sentVoice = voice;
    const sentText = value.trim();
    let result: Awaited<ReturnType<PhotosHandler>>;
    try {
      result = await onPhotos(sentPhotos, sentText, sentVoice ?? undefined);
    } catch {
      result = { ok: false, reason: 'failed' };
    }
    setUploading(false);
    if (result.ok) {
      // Only what was sent goes; anything added or typed during the upload stays.
      setPhotos((cur) => cur.filter((f) => !sentPhotos.includes(f)));
      setVoice((cur) => (cur === sentVoice ? null : cur));
      if (valueRef.current.trim() === sentText) onChange('');
    } else if (result.reason === 'no_reels') {
      setNotice({ kind: 'no_reels' });
    } else if (result.reason === 'upload') {
      setNotice({ kind: 'text', text: UPLOAD_FAILED_LINE });
    } else {
      setNotice({ kind: 'text', text: result.message || REEL_FAILED_LINE });
    }
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, LINE_PX * MAX_LINES)}px`;
  }, [value]);

  async function runChoice(choice: FileChoice) {
    if (!pending || !onFile || working) return;
    const { file, kind } = pending;
    setPending(null);
    setNotice(null);
    setWorking(choice === 'voice' ? 'Adding to your Voice…' : kind === 'audio' ? 'Turning your recording into text…' : 'Reading your file…');
    let problem: string | void;
    try {
      problem = await onFile(file, kind, choice, selected);
    } catch {
      problem = INGEST_FAILED_LINE;
    }
    setWorking(null);
    if (problem) {
      // Keep the file so the user can try the other choice or try again.
      setPending({ file, kind });
      setNotice({ kind: 'text', text: problem });
    }
  }

  function chooseOwner(who: Owner) {
    if (!link) return;
    setNotice(null);
    setOwner((cur) => ({ link, who, take: cur?.link === link ? cur.take : '' }));
    if (who === 'other' && mode === 'voice') {
      setMode('content');
      setNotice({ kind: 'text', text: OWNER_OTHER_VOICE_LINE });
    }
  }

  function send() {
    if (photos.length > 0 || voice) {
      void sendPhotos();
      return;
    }
    const text = value.trim();
    if (disabled || !text || working || micBusy) return;
    if (text.length > MAX_MESSAGE_CHARS) {
      setNotice({ kind: 'text', text: PASTE_TOO_LONG_LINE });
      return;
    }
    if (askOwner && !ownerNow?.who) {
      setNotice({ kind: 'text', text: OWNER_FIRST_LINE });
      return;
    }
    setNotice(null);
    const extras: SendExtras = {};
    if (mode === 'voice') extras.addToVoice = true;
    else if (link && ownByDefault) extras.videoOwner = 'own';
    else if (link && ownerNow?.who) {
      extras.videoOwner = ownerNow.who;
      if (ownerNow.who === 'other' && ownerNow.take.trim()) extras.take = ownerNow.take.trim();
    }
    const withExtras = Object.keys(extras).length > 0;
    const picked = manual;
    const pickedMode = mode;
    const pickedOwner = owner;
    const outs = mode === 'voice' ? [] : selected;
    const result = withExtras
      ? onSend(text, outs.length > 0 ? outs : undefined, extras)
      : outs.length > 0
      ? onSend(text, outs)
      : onSend(text);
    setManual(null);
    setMode('content');
    setOwner(null);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<boolean | void>).then((ok) => {
        if (ok === false) {
          if (picked) setManual((cur) => cur ?? picked);
          setMode(pickedMode);
          setOwner((cur) => cur ?? pickedOwner);
        }
      });
    }
  }

  function toggle(o: RequestedOutput) {
    const next = selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o];
    setManual(OUTPUT_ORDER.filter((x) => next.includes(x)));
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {pending && (
        <FileChoiceRow
          file={pending.file}
          kind={pending.kind}
          disabled={disabled || working !== null}
          onChoose={(c) => void runChoice(c)}
          onRemove={() => {
            setPending(null);
            setNotice(null);
          }}
        />
      )}
      {(photos.length > 0 || voice) && (
        <ul aria-label="Attached files" className="flex flex-wrap items-center gap-2 px-1">
          {photos.map((f) => (
            <Thumb key={fileId(f)} file={f} onRemove={() => setPhotos((cur) => cur.filter((x) => x !== f))} />
          ))}
          {voice && (
            <li className="flex items-center gap-1 rounded-full border border-je-hair bg-je-item py-1 pl-3 pr-1 text-[13px] text-je-muted">
              <span className="max-w-[160px] truncate">{voice.name}</span>
              <button
                type="button"
                aria-label="Remove voice memo"
                onClick={() => setVoice(null)}
                className="flex h-[20px] w-[20px] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--je-accent)]"
              >
                <X size={12} strokeWidth={2} aria-hidden="true" />
              </button>
            </li>
          )}
        </ul>
      )}
      <div
        className="je-ring flex items-end gap-3 rounded-[22px] bg-je-field p-3"
        style={{ boxShadow: '0 0 32px var(--je-glow), 0 0 64px var(--je-glow-2)' }}
      >
        {(onAttachVideo || onPhotos) && (
          <>
            <IconButton
              label={onFile ? 'Attach a file' : onPhotos ? 'Attach photos or a video' : 'Attach a video'}
              icon={Paperclip}
              size={38}
              disabled={disabled || uploading || working !== null || (videoProgress ?? null) !== null}
              onClick={() => fileRef.current?.click()}
            />
            <input
              ref={fileRef}
              type="file"
              accept={onFile ? 'video/*,image/*,audio/*,.pdf,.docx,.txt,.md,.mbox' : 'video/*,image/*,audio/*'}
              multiple
              className="hidden"
              data-testid="echo-video-input"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) handleFiles(files);
              }}
            />
          </>
        )}
        {micSupported && (
          <IconButton
            label={mic.micState === 'recording' ? 'Stop recording' : 'Record a voice note'}
            icon={mic.micState === 'recording' ? Square : Mic}
            size={38}
            disabled={disabled || uploading || working !== null || mic.micState === 'transcribing'}
            onClick={() => (mic.micState === 'recording' ? mic.stop() : void mic.start())}
          />
        )}
        <textarea
          ref={(el) => {
            ref.current = el;
            if (inputRef) inputRef.current = el;
          }}
          rows={1}
          data-echo-input
          autoFocus={autoFocus}
          value={value}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          className="block min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1 text-[16px] font-medium leading-[26px] text-je-ink placeholder:text-je-muted focus:outline-none"
          style={{ maxHeight: LINE_PX * MAX_LINES }}
        />
        <IconButton variant="grad" size={38} label="Send" icon={ArrowUp} disabled={disabled || uploading} onClick={send} />
      </div>
      {askOwner && (
        <OwnerChips
          owner={ownerNow?.who ?? null}
          take={ownerNow?.take ?? ''}
          onOwner={chooseOwner}
          onTake={(t) => setOwner((cur) => (cur && cur.link === link ? { ...cur, take: t } : cur))}
        />
      )}
      {mode === 'content' && <OutputChips selected={selected} onToggle={toggle} />}
      {value.trim() !== '' && <ModeToggle mode={mode} onMode={setMode} />}
      {mic.micState === 'recording' && (
        <div role="status" className="flex items-center gap-2 px-1 text-[12px] text-je-muted">
          <RecordingBars />
          <span>
            Recording <span className="je-mono">{formatClock(mic.elapsed)}</span> of 2:00
          </span>
          <button
            type="button"
            onClick={() => mic.stop()}
            className="font-semibold text-je-accent underline focus-visible:outline-2 focus-visible:outline-[var(--je-accent)]"
          >
            Stop
          </button>
        </div>
      )}
      {mic.micState === 'transcribing' && (
        <p role="status" className="px-1 text-[12px] text-je-muted">
          Turning your voice into text…
        </p>
      )}
      {mic.micState === 'error' && mic.micError && (
        <p role="alert" className="px-1 text-[12px] text-je-muted">{mic.micError}</p>
      )}
      {working && (
        <p role="status" className="px-1 text-[12px] text-je-muted">
          {working}
        </p>
      )}
      {(videoProgress ?? null) !== null && (
        <p role="status" className="px-1 text-[13px] text-je-muted">
          {videoStage === 'compressing' ? 'Shrinking your video for a faster upload' : 'Uploading video'} <span className="je-mono">{Math.round(videoProgress as number)}%</span>. Keep this tab open{videoStage === 'compressing' ? '.' : ' until the upload finishes.'}{videoTimeLeft ? ` ${videoTimeLeft}` : ''}
        </p>
      )}
      {videoHint && <p className="px-1 text-[13px] text-je-muted">{videoHint}</p>}
      {uploading && (
        <p role="status" className="px-1 text-[13px] text-je-muted">
          Uploading photos…
        </p>
      )}
      {notice?.kind === 'text' && <p role="alert" className="px-1 text-[13px] text-je-muted">{notice.text}</p>}
      {notice?.kind === 'no_reels' && (
        <p role="alert" className="px-1 text-[13px] text-je-muted">
          You are out of reels.{' '}
          <a href="/reels" className="font-semibold text-je-accent underline">
            Get more reels
          </a>
        </p>
      )}
    </div>
  );
}
