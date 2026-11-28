"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { ArrowUp } from "lucide-react";
import { IconButton } from "@/components/ds/IconButton";
import type { RequestedOutput } from "@/lib/just-echo-client";
import { inferOutputs, OUTPUT_ORDER } from "@/lib/just-echo/infer-outputs";
import { OutputChips } from "./OutputChips";

const LINE_PX = 22;
const MAX_LINES = 6;

export type EchoBoxProps = {
  onSend: (text: string, outputs?: RequestedOutput[]) => void;
  disabled: boolean;
  placeholder: string;
  autoFocus?: boolean;
  value: string;
  onChange: (v: string) => void;
  /** Lets a parent focus the box (for example after a suggestion tile fills it). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
};

export function EchoBox({
  onSend,
  disabled,
  placeholder,
  autoFocus,
  value,
  onChange,
  inputRef,
}: EchoBoxProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // null = the user has not tapped a chip, so the selection follows the typed text.
  const [manual, setManual] = useState<RequestedOutput[] | null>(null);
  const selected = manual ?? inferOutputs(value);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, LINE_PX * MAX_LINES)}px`;
  }, [value]);

  function send() {
    const text = value.trim();
    if (disabled || !text) return;
    if (selected.length > 0) onSend(text, selected);
    else onSend(text);
    setManual(null);
  }

  function toggle(o: RequestedOutput) {
    const next = selected.includes(o)
      ? selected.filter((x) => x !== o)
      : [...selected, o];
    setManual(OUTPUT_ORDER.filter((x) => next.includes(x)));
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className="je-ring flex items-end gap-3 rounded-[22px] bg-je-field p-3"
        style={{
          boxShadow: "0 0 32px var(--je-glow), 0 0 64px var(--je-glow-2)",
        }}
      >
        <textarea
          ref={(el) => {
            ref.current = el;
            if (inputRef) inputRef.current = el;
          }}
          rows={1}
          autoFocus={autoFocus}
          value={value}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          className="block min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1 text-[14px] font-medium leading-[22px] text-je-ink placeholder:text-je-muted focus:outline-none"
          style={{ maxHeight: LINE_PX * MAX_LINES }}
        />
        <IconButton
          variant="grad"
          size={38}
          label="Send"
          icon={ArrowUp}
          disabled={disabled}
          onClick={send}
        />
      </div>
      <OutputChips selected={selected} onToggle={toggle} />
    </div>
  );
}
