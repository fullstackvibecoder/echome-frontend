'use client';

import React, { useState } from 'react';
import { X, Plus } from 'lucide-react';
import {
  SEGMENT_DURATION_DEFAULT,
  SEGMENT_DURATION_MAX,
  SEGMENT_DURATION_MIN,
  BROLL_TEXT_MAX_CHARS,
  MAX_TOTAL_MESSAGE,
  TEXT_TOO_LONG_MESSAGE,
  TOTAL_DURATION_MIN,
  clampSegmentDuration,
  exceedsMaxTotal,
  textTooLong,
  totalDuration,
} from './broll-style-table';

interface ReelSegment {
  text: string;
  duration: number;
}

interface SegmentEditorProps {
  segments: ReelSegment[];
  onSegmentsChange: (segments: ReelSegment[]) => void;
  singleBlockText: string;
  onSingleBlockTextChange: (text: string) => void;
  mode: 'segments' | 'single';
  onModeChange: (mode: 'segments' | 'single') => void;
}

function formatSeconds(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function wordCount(text: string): number {
  return text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
}

function DurationInput({
  value,
  index,
  onCommit,
}: {
  value: number;
  index: number;
  onCommit: (seconds: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      inputMode="decimal"
      min={SEGMENT_DURATION_MIN}
      max={SEGMENT_DURATION_MAX}
      step={0.5}
      aria-label={`Seconds for segment ${index + 1}`}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n) && n >= SEGMENT_DURATION_MIN && n <= SEGMENT_DURATION_MAX) onCommit(n);
      }}
      onBlur={(e) => {
        const n = parseFloat(e.target.value);
        onCommit(Number.isFinite(n) ? clampSegmentDuration(n) : SEGMENT_DURATION_DEFAULT);
        setDraft(null);
      }}
      className="bg-background border border-border rounded-lg px-2 py-2 text-sm text-foreground w-16 shrink-0"
    />
  );
}

export default function SegmentEditor({
  segments,
  onSegmentsChange,
  singleBlockText,
  onSingleBlockTextChange,
  mode,
  onModeChange,
}: SegmentEditorProps) {
  const updateSegmentText = (index: number, text: string) => {
    const updated = segments.map((seg, i) =>
      i === index ? { ...seg, text } : seg
    );
    onSegmentsChange(updated);
  };

  const updateSegmentDuration = (index: number, duration: number) => {
    onSegmentsChange(segments.map((seg, i) => (i === index ? { ...seg, duration } : seg)));
  };

  const deleteSegment = (index: number) => {
    onSegmentsChange(segments.filter((_, i) => i !== index));
  };

  const addSegment = () => {
    onSegmentsChange([...segments, { text: '', duration: 3 }]);
  };

  const singleWc = wordCount(singleBlockText);

  return (
    <div className="space-y-3">
      {/* Mode toggle */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onModeChange('segments')}
          className={
            mode === 'segments'
              ? 'bg-primary-interactive text-white rounded-full px-3 py-1 text-xs font-medium'
              : 'border border-border text-muted-foreground rounded-full px-3 py-1 text-xs font-medium'
          }
        >
          Segments
        </button>
        <button
          type="button"
          onClick={() => onModeChange('single')}
          className={
            mode === 'single'
              ? 'bg-primary-interactive text-white rounded-full px-3 py-1 text-xs font-medium'
              : 'border border-border text-muted-foreground rounded-full px-3 py-1 text-xs font-medium'
          }
        >
          Single Block
        </button>
      </div>

      {mode === 'segments' ? (
        <div className="space-y-2">
          {segments.map((seg, i) => {
            const wc = wordCount(seg.text);
            return (
              <div key={i} className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground shrink-0 w-8">
                    Seg {i + 1}
                  </span>
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={seg.text}
                      maxLength={BROLL_TEXT_MAX_CHARS}
                      onChange={(e) => updateSegmentText(i, e.target.value)}
                      placeholder="A punchy phrase or sentence..."
                      className="bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground w-full pr-14"
                    />
                    <span
                      className={`absolute right-3 top-1/2 -translate-y-1/2 text-[11px] ${
                        wc > 15 ? 'text-red-400' : 'text-muted-foreground/50'
                      }`}
                    >
                      {wc} / 15
                    </span>
                  </div>
                  <DurationInput
                    value={seg.duration}
                    index={i}
                    onCommit={(n) => updateSegmentDuration(i, n)}
                  />
                  <span className="text-[11px] text-muted-foreground shrink-0">s</span>
                  {segments.length > 2 && (
                    <button
                      type="button"
                      onClick={() => deleteSegment(i)}
                      className="text-muted-foreground hover:text-foreground shrink-0"
                      aria-label={`Delete segment ${i + 1}`}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
                <p
                  className={`pl-10 text-[11px] ${
                    textTooLong(seg.text) ? 'text-red-400' : 'text-muted-foreground/50'
                  }`}
                >
                  {seg.text.length} / {BROLL_TEXT_MAX_CHARS}
                </p>
              </div>
            );
          })}

          <p className="text-[11px] text-muted-foreground" data-testid="total-length">
            Total length: {formatSeconds(Math.max(TOTAL_DURATION_MIN, totalDuration(segments)))}s
          </p>
          {segments.some((s) => textTooLong(s.text)) && (
            <p className="text-[12px] text-red-400" role="alert" data-testid="text-too-long">
              {TEXT_TOO_LONG_MESSAGE}
            </p>
          )}
          {exceedsMaxTotal(segments) && (
            <p className="text-[12px] text-red-400" role="alert" data-testid="total-too-long">
              {MAX_TOTAL_MESSAGE}
            </p>
          )}

          {segments.length < 4 && (
            <button
              type="button"
              onClick={addSegment}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <Plus size={14} />
              Add Segment
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-1">
          <div className="relative">
            <textarea
              rows={2}
              value={singleBlockText}
              maxLength={BROLL_TEXT_MAX_CHARS}
              onChange={(e) => onSingleBlockTextChange(e.target.value)}
              placeholder="One complete idea. 8-15 words."
              className="bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground w-full resize-none"
            />
            <span
              className={`absolute right-3 bottom-2 text-[11px] ${
                singleWc > 15 ? 'text-red-400' : 'text-emerald-500'
              }`}
            >
              {singleWc} / 15
            </span>
          </div>
          <p
            className={`text-[11px] ${
              textTooLong(singleBlockText) ? 'text-red-400' : 'text-muted-foreground/50'
            }`}
          >
            {singleBlockText.length} / {BROLL_TEXT_MAX_CHARS}
          </p>
          {textTooLong(singleBlockText) && (
            <p className="text-[12px] text-red-400" role="alert" data-testid="text-too-long">
              {TEXT_TOO_LONG_MESSAGE}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground/50">
            B-roll stays visible behind the text
          </p>
        </div>
      )}
    </div>
  );
}
