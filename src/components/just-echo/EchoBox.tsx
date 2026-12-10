'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { ArrowUp, Mic, Paperclip, Square } from 'lucide-react';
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

export function EchoBox({ onSend, disabled, placeholder, autoFocus, value, onChange, inputRef, resetKey, onAttachVideo, videoProgress, videoStage, videoTimeLeft, videoHint, outputsRef, addFilesRef, onFile }: EchoBoxProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  // null = the user has not tapped a chip, so the selection follows the typed text.
  const [manual, setManual] = useState<RequestedOutput[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
    // A different conversation: a pending file and its notice belong to the old one.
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
    if (onFile) {
      const filePlan = planFileDrop(files);
      if (filePlan?.kind === 'error') {
        setNotice(filePlan.line);
        return;
      }
      if (filePlan) {
        setPending({ file: filePlan.file, kind: filePlan.fileKind });
        setNotice(filePlan.note);
        return;
      }
    }
    const video = files.find((f) => f.type.startsWith('video/'));
    if (!video) return;
    const size = checkVideoSize(video);
    if (!size.ok) {
      setNotice(size.line);
      return;
    }
    setNotice(size.note);
    onAttachVideo?.(video, mode === 'voice' ? [] : selected);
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
      setNotice(problem);
    }
  }

  function chooseOwner(who: Owner) {
    if (!link) return;
    setNotice(null);
    setOwner((cur) => ({ link, who, take: cur?.link === link ? cur.take : '' }));
    if (who === 'other' && mode === 'voice') {
      setMode('content');
      setNotice(OWNER_OTHER_VOICE_LINE);
    }
  }

  function send() {
    const text = value.trim();
    if (disabled || !text || working || micBusy) return;
    if (text.length > MAX_MESSAGE_CHARS) {
      setNotice(PASTE_TOO_LONG_LINE);
      return;
    }
    if (askOwner && !ownerNow?.who) {
      setNotice(OWNER_FIRST_LINE);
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
      <div
        className="je-ring flex items-end gap-3 rounded-[22px] bg-je-field p-3"
        style={{ boxShadow: '0 0 32px var(--je-glow), 0 0 64px var(--je-glow-2)' }}
      >
        {(onAttachVideo || onFile) && (
          <>
            <IconButton
              label={onFile ? 'Attach a file' : 'Attach a video'}
              icon={Paperclip}
              size={38}
              disabled={disabled || working !== null || (videoProgress ?? null) !== null}
              onClick={() => fileRef.current?.click()}
            />
            <input
              ref={fileRef}
              type="file"
              accept={onFile ? 'video/*,audio/*,.pdf,.docx,.txt,.md,.mbox' : 'video/*'}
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
            disabled={disabled || working !== null || mic.micState === 'transcribing'}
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
        <IconButton variant="grad" size={38} label="Send" icon={ArrowUp} disabled={disabled} onClick={send} />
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
        <div role="status" className="flex items-center gap-2 px-1 text-[13px] text-je-muted">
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
        <p role="status" className="px-1 text-[13px] text-je-muted">
          Turning your voice into text…
        </p>
      )}
      {mic.micState === 'error' && mic.micError && (
        <p role="alert" className="px-1 text-[13px] text-je-muted">{mic.micError}</p>
      )}
      {working && (
        <p role="status" className="px-1 text-[13px] text-je-muted">
          {working}
        </p>
      )}
      {(videoProgress ?? null) !== null && (
        <p role="status" className="px-1 text-[13px] text-je-muted">
          {videoStage === 'compressing' ? 'Shrinking your video for a faster upload' : 'Uploading video'} <span className="je-mono">{Math.round(videoProgress as number)}%</span>. Keep this tab open{videoStage === 'compressing' ? '.' : ' until the upload finishes.'}{videoTimeLeft ? ` ${videoTimeLeft}` : ''}
        </p>
      )}
      {videoHint && <p className="px-1 text-[13px] text-je-muted">{videoHint}</p>}
      {notice && <p role="alert" className="px-1 text-[13px] text-je-muted">{notice}</p>}
    </div>
  );
}
