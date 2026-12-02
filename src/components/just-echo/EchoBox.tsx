'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { ArrowUp, Paperclip, X } from 'lucide-react';
import { IconButton } from '@/components/ds/IconButton';
import type { RequestedOutput } from '@/lib/just-echo-client';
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

const LINE_PX = 22;
const MAX_LINES = 6;

export type EchoBoxProps = {
  /** May return a promise that resolves false when the send failed (the chips are then restored). */
  onSend: (text: string, outputs?: RequestedOutput[]) => void | Promise<boolean | void>;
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
  videoHint?: string | null;
  /** Mirrors the chips currently selected, so a parent can read them (for example on a file drop). */
  outputsRef?: MutableRefObject<RequestedOutput[]>;
  /** When set, images dropped or picked become thumbnails and a send starts a listing reel. */
  onPhotos?: PhotosHandler;
  /** The box registers its file handler here so a parent drop zone can hand it dropped files. */
  addFilesRef?: MutableRefObject<((files: File[]) => void) | null>;
};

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

export function EchoBox({ onSend, disabled, placeholder, autoFocus, value, onChange, inputRef, resetKey, onAttachVideo, videoProgress, videoStage, videoHint, outputsRef, onPhotos, addFilesRef }: EchoBoxProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  // null = the user has not tapped a chip, so the selection follows the typed text.
  const [manual, setManual] = useState<RequestedOutput[] | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [voice, setVoice] = useState<File | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [uploading, setUploading] = useState(false);
  const valueRef = useRef(value);
  useLayoutEffect(() => {
    valueRef.current = value;
  });
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setManual(null);
    // A different conversation: staged files and their notice belong to the old one.
    setPhotos([]);
    setVoice(null);
    setNotice(null);
  }
  const selected = manual ?? inferOutputs(value);
  useLayoutEffect(() => {
    if (outputsRef) outputsRef.current = selected;
  });

  function handleFiles(files: File[]) {
    if (uploading) {
      setNotice({ kind: 'text', text: WAIT_FOR_UPLOAD_LINE });
      return;
    }
    const plan = planDrop(files, photos.length);
    if (plan.kind === 'error') {
      setNotice({ kind: 'text', text: plan.line });
      return;
    }
    if (plan.kind === 'video') {
      setNotice(null);
      onAttachVideo?.(plan.file, selected);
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

  function send() {
    if (photos.length > 0 || voice) {
      void sendPhotos();
      return;
    }
    const text = value.trim();
    if (disabled || !text) return;
    const picked = manual;
    const result = selected.length > 0 ? onSend(text, selected) : onSend(text);
    setManual(null);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<boolean | void>).then((ok) => {
        if (ok === false && picked) setManual((cur) => cur ?? picked);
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
      {(photos.length > 0 || voice) && (
        <ul aria-label="Attached files" className="flex flex-wrap items-center gap-2 px-1">
          {photos.map((f) => (
            <Thumb key={fileId(f)} file={f} onRemove={() => setPhotos((cur) => cur.filter((x) => x !== f))} />
          ))}
          {voice && (
            <li className="flex items-center gap-1 rounded-full border border-je-hair bg-je-item py-1 pl-3 pr-1 text-[12px] text-je-muted">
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
              label={onPhotos ? 'Attach photos or a video' : 'Attach a video'}
              icon={Paperclip}
              size={38}
              disabled={disabled || uploading || (videoProgress ?? null) !== null}
              onClick={() => fileRef.current?.click()}
            />
            <input
              ref={fileRef}
              type="file"
              accept="video/*,image/*,audio/*"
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
          className="block min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1 text-[14px] font-medium leading-[22px] text-je-ink placeholder:text-je-muted focus:outline-none"
          style={{ maxHeight: LINE_PX * MAX_LINES }}
        />
        <IconButton variant="grad" size={38} label="Send" icon={ArrowUp} disabled={disabled || uploading} onClick={send} />
      </div>
      <OutputChips selected={selected} onToggle={toggle} />
      {(videoProgress ?? null) !== null && (
        <p role="status" className="px-1 text-[12px] text-je-muted">
          {videoStage === 'compressing' ? 'Shrinking your video for a faster upload' : 'Uploading video'} <span className="je-mono">{Math.round(videoProgress as number)}%</span>. Keep this tab open{videoStage === 'compressing' ? '.' : ' until the upload finishes.'}
        </p>
      )}
      {videoHint && <p className="px-1 text-[12px] text-je-muted">{videoHint}</p>}
      {uploading && (
        <p role="status" className="px-1 text-[12px] text-je-muted">
          Uploading photos…
        </p>
      )}
      {notice?.kind === 'text' && <p role="alert" className="px-1 text-[12px] text-je-muted">{notice.text}</p>}
      {notice?.kind === 'no_reels' && (
        <p role="alert" className="px-1 text-[12px] text-je-muted">
          You are out of reels.{' '}
          <a href="/reels" className="font-semibold text-je-accent underline">
            Get more reels
          </a>
        </p>
      )}
    </div>
  );
}
