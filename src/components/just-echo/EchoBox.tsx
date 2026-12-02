'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type RefObject } from 'react';
import { ArrowUp, Paperclip } from 'lucide-react';
import { IconButton } from '@/components/ds/IconButton';
import type { RequestedOutput } from '@/lib/just-echo-client';
import { inferOutputs, OUTPUT_ORDER } from '@/lib/just-echo/infer-outputs';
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
};

export function EchoBox({ onSend, disabled, placeholder, autoFocus, value, onChange, inputRef, resetKey, onAttachVideo, videoProgress, videoStage, videoHint, outputsRef }: EchoBoxProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  // null = the user has not tapped a chip, so the selection follows the typed text.
  const [manual, setManual] = useState<RequestedOutput[] | null>(null);
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setManual(null);
  }
  const selected = manual ?? inferOutputs(value);
  useLayoutEffect(() => {
    if (outputsRef) outputsRef.current = selected;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, LINE_PX * MAX_LINES)}px`;
  }, [value]);

  function send() {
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
      <div
        className="je-ring flex items-end gap-3 rounded-[22px] bg-je-field p-3"
        style={{ boxShadow: '0 0 32px var(--je-glow), 0 0 64px var(--je-glow-2)' }}
      >
        {onAttachVideo && (
          <>
            <IconButton
              label="Attach a video"
              icon={Paperclip}
              size={38}
              disabled={disabled || (videoProgress ?? null) !== null}
              onClick={() => fileRef.current?.click()}
            />
            <input
              ref={fileRef}
              type="file"
              accept="video/*"
              className="hidden"
              data-testid="echo-video-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onAttachVideo(file, selected);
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
        <IconButton variant="grad" size={38} label="Send" icon={ArrowUp} disabled={disabled} onClick={send} />
      </div>
      <OutputChips selected={selected} onToggle={toggle} />
      {(videoProgress ?? null) !== null && (
        <p role="status" className="px-1 text-[12px] text-je-muted">
          {videoStage === 'compressing' ? 'Shrinking your video for a faster upload' : 'Uploading video'} <span className="je-mono">{Math.round(videoProgress as number)}%</span>. Keep this tab open{videoStage === 'compressing' ? '.' : ' until the upload finishes.'}
        </p>
      )}
      {videoHint && <p className="px-1 text-[12px] text-je-muted">{videoHint}</p>}
    </div>
  );
}
