'use client';

/**
 * EchoExchange.tsx
 * Expanded exchange panel that opens upward from the EchoPill.
 * Purely presentational: driven entirely by useEcho state + callbacks.
 */

import { useRef, useCallback } from 'react';
import { Check } from 'lucide-react';
import type { EchoIntent } from '@/lib/echo-client';
import { INTENT_META, ALL_INTENTS } from './intent-meta';
import { EchoClipProgress } from './EchoClipProgress';
import type { EchoState, UseEchoReturn } from './useEcho';

interface EchoExchangeProps {
  state: EchoState;
  handlers: Pick<UseEchoReturn, 'setInputText' | 'submit' | 'selectIntent' | 'confirm' | 'reset' | 'chooseOwnership' | 'setTakeAngle' | 'writeTake' | 'chooseDestination' | 'chooseFileDestination' | 'clipSavedVideo' | 'confirmAction'>;
  /** Called with the textarea element once it mounts, so EchoPill can manage focus */
  onTextareaMount?: (el: HTMLTextAreaElement | null) => void;
  /** Textarea placeholder override. Defaults to the standard EchoExchange copy. */
  placeholder?: string;
}

export function EchoExchange({ state, handlers, onTextareaMount, placeholder }: EchoExchangeProps) {
  const { phase, inputText, classification, selectedIntent, answer, receipts, error, confirmation, videoOwnership } = state;
  const { setInputText, submit, selectIntent, confirm, reset, chooseOwnership, setTakeAngle, writeTake, chooseDestination, chooseFileDestination, clipSavedVideo, confirmAction } = handlers;

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea (up to 4 rows)
  const autoResize = useCallback((el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    const lineHeight = 20;
    const maxHeight = lineHeight * 4 + 24; // 4 rows + padding
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, []);

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    autoResize(e.target);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (phase === 'open' && (inputText.trim() || state.attachment)) {
        submit();
      }
    }
  };

  const isInputPhase = phase === 'open' || phase === 'classifying';
  const isConfirming = phase === 'confirming' || phase === 'executing';
  const isAnswered = phase === 'answered';
  const isDone = phase === 'done';

  const resolvedIntent: EchoIntent | null = selectedIntent ?? classification?.intent ?? null;

  // What will actually be handed off when the user confirms — shown under the
  // chips so confirming feels like an action, not a dead end. Falls back to
  // the raw input when the classifier returned no extracted arg (or when the
  // user corrected the intent, since args belong to the detected one).
  const argKeyByIntent: Record<EchoIntent, string> = {
    create: 'prompt',
    ingest: 'note',
    question: 'query',
    command: 'detail',
  };
  const handoffPreview: string | null = resolvedIntent
    ? classification?.args?.[argKeyByIntent[resolvedIntent]] || inputText.trim() || null
    : null;

  return (
    <div
      className="flex flex-col gap-3"
      style={{ minWidth: 0 }}
    >
      {/* Receipts list (last 3, newest first) */}
      {receipts.length > 0 && (
        <div className="flex flex-col gap-1 px-1" aria-live="polite" aria-label="Recent actions">
          {receipts.map((r) => (
            <span key={r.id} className="text-machine">
              {r.text}
            </span>
          ))}
        </div>
      )}

      {/* Answer block (question intent) */}
      {isAnswered && answer && (
        <div className="rounded-lg bg-[var(--surface-container-high)] border border-[var(--border)] px-3 py-2">
          <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">{answer}</p>
        </div>
      )}

      {/* Agentic confirm-pause: Echo wants to run a confirm-tier action and
          the server loop is holding the stream open for this answer. */}
      {state.pendingAction && (
        <div className="rounded-lg border border-[rgba(0,212,255,0.4)] bg-[rgba(0,212,255,0.06)] px-3 py-2 flex flex-col gap-2">
          <span className="text-machine" style={{ color: 'var(--muted-foreground)', fontSize: '0.625rem', letterSpacing: '0.12em' }}>
            ECHO WANTS TO {state.pendingAction.summary.toUpperCase()}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => confirmAction(true)}
              className="text-machine rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)]"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => confirmAction(false)}
              className="text-xs text-[var(--muted-foreground)] hover:text-foreground underline underline-offset-2 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Upgrade card: free user asked a question; the agentic Echo (answers
          that can also act) gated them, the KB answered instead. */}
      {isAnswered && state.answerUpsell && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-container-high)] px-3 py-2 flex flex-col gap-1.5">
          <p className="text-xs text-foreground leading-relaxed">
            That answer came from your knowledge base. On a paid plan, Echo goes further. It acts: schedules your posts, builds kits, and manages your calendar, right from this box.
          </p>
          <a
            href="/app/billing"
            className="text-machine self-start rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)]"
            style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
          >
            Unlock Echo actions
          </a>
        </div>
      )}

      {/* Ownership chips: shown before the destination fork when a video URL is present */}
      {isConfirming && state.videoUrlTarget && videoOwnership === null && (
        <div className="flex flex-col gap-2">
          <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
            IS THIS YOUR CONTENT
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Who owns this video content?">
            <button
              type="button"
              onClick={() => chooseOwnership('self')}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              This is me
            </button>
            <button
              type="button"
              onClick={() => chooseOwnership('third_party')}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[var(--border)] bg-[var(--surface-container)] text-[var(--muted-foreground)] hover:bg-[var(--surface-container-high)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              Not me - write my take
            </button>
          </div>
        </div>
      )}

      {/* Someone else's single video: read it onto Radar, then write the take here */}
      {isConfirming && state.videoUrlTarget?.kind === 'single' && videoOwnership === 'third_party' && !state.takeTarget && phase === 'executing' && (
        <span className="text-machine" role="status" style={{ color: 'var(--muted-foreground)' }}>
          READING THE VIDEO...
        </span>
      )}

      {isConfirming && state.takeTarget && (
        <div className="flex flex-col gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-container-high)] p-3">
          <div className="flex items-center gap-3 min-w-0">
            {state.takeTarget.thumbnailUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={state.takeTarget.thumbnailUrl} alt="" className="h-12 w-20 flex-shrink-0 rounded object-cover" />
            )}
            <span className="text-sm text-foreground line-clamp-2 min-w-0">{state.takeTarget.title ?? 'Video'}</span>
          </div>
          <label htmlFor="echo-take" className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
            ADD YOUR TAKE (OPTIONAL)
          </label>
          <textarea
            id="echo-take"
            value={state.takeAngle}
            onChange={(e) => setTakeAngle(e.target.value)}
            disabled={phase === 'executing'}
            maxLength={500}
            rows={2}
            placeholder="One line on what you think. Echo builds the post around it."
            className="w-full resize-none rounded border border-[var(--border)] bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-[var(--muted-foreground)] focus:outline-none focus:border-[rgba(0,212,255,0.6)] disabled:opacity-50"
          />
          <div>
            <button
              type="button"
              onClick={() => writeTake()}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              {phase === 'executing' ? 'Writing...' : 'Write my take'}
            </button>
          </div>
        </div>
      )}

      {/* Destination fork: shown in confirming phase when input contains a video URL and ownership is set.
          Not for someone else's single video: that goes through the take card above. */}
      {isConfirming && state.videoUrlTarget && videoOwnership !== null
        && !(videoOwnership === 'third_party' && state.videoUrlTarget.kind === 'single') && (
        <div className="flex flex-col gap-2">
          <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
            WHERE SHOULD THIS GO
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Choose a destination for this video link.">
            <button
              type="button"
              onClick={() => chooseDestination(state.videoUrlTarget!.kind === 'single' ? 'create' : 'stockpile')}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              {state.videoUrlTarget.kind === 'single'
                ? 'Make content now'
                : videoOwnership === 'third_party' ? 'Follow on Radar' : 'Save videos to clip later'}
            </button>
          </div>
        </div>
      )}

      {/* Consent line: shown when a video URL could become the user's own voice
          material. Someone else's video never trains the voice. */}
      {isConfirming && state.videoUrlTarget && videoOwnership !== 'third_party' && (
        <p className="text-machine" style={{ color: 'var(--muted-foreground)', fontSize: '0.625rem' }}>
          Videos you add train your voice.{' '}
          <a href="#" className="underline hover:opacity-80">Learn more.</a>
        </p>
      )}

      {/* Destination fork: shown in confirming phase when a video file is attached */}
      {isConfirming && state.videoFileTarget && !state.videoUrlTarget && (
        <div className="flex flex-col gap-2">
          <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
            WHERE SHOULD THIS GO
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Choose a destination for this video file.">
            <button
              type="button"
              onClick={() => chooseFileDestination('create')}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              Make content now
            </button>
            <button
              type="button"
              onClick={() => chooseFileDestination('stockpile')}
              disabled={phase === 'executing'}
              className="text-machine rounded px-2.5 py-1 border border-[var(--border)] bg-[var(--surface-container)] text-[var(--muted-foreground)] hover:bg-[var(--surface-container-high)] disabled:opacity-50"
              style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
            >
              Save to clip later
            </button>
          </div>
        </div>
      )}

      {/* Store progress: while a "Save to clip later" upload is in flight */}
      {phase === 'executing' && state.fileUploadProgress !== null && (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <div className="flex items-center justify-between">
            <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
              {state.fileUploadStage === 'compressing' ? 'SHRINKING YOUR VIDEO FOR A FASTER UPLOAD' : 'SAVING TO YOUR LIBRARY'}
            </span>
            <span className="text-machine" style={{ color: 'rgba(0,212,255,0.9)' }}>
              {state.fileUploadProgress}%
            </span>
          </div>
          {state.fileUploadStage === 'compressing' && (
            <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
              Keeps full 1080p quality. Keep this tab open.
            </span>
          )}
          <div className="h-1.5 w-full rounded-full bg-[var(--surface-container)] overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{ width: `${state.fileUploadProgress}%`, background: 'rgba(0,212,255,0.8)' }}
            />
          </div>
        </div>
      )}

      {/* Intent chip row (confirming / executing / answered phase) */}
      {(isConfirming || isAnswered) && classification && !state.videoUrlTarget && !state.videoFileTarget && (
        <div className="flex flex-col gap-2">
          <span className="text-machine" style={{ color: 'var(--muted-foreground)' }}>
            DETECTED INTENT
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Detected intent. Select to correct.">
            {ALL_INTENTS.map((intent) => {
              const meta = INTENT_META[intent];
              const isActive = resolvedIntent === intent;
              return (
                <button
                  key={intent}
                  type="button"
                  onClick={() => {
                    selectIntent(intent);
                  }}
                  aria-pressed={isActive}
                  className={[
                    'text-machine rounded px-2.5 py-1 transition-colors',
                    'border',
                    isActive
                      ? 'border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)]'
                      : 'border-[var(--border)] bg-[var(--surface-container)] text-[var(--muted-foreground)] hover:border-[var(--border)] hover:bg-[var(--surface-container-high)]',
                  ].join(' ')}
                  style={{ fontSize: '0.625rem', letterSpacing: '0.12em' }}
                  title={meta.description}
                >
                  {meta.chipLabel}
                </button>
              );
            })}
          </div>

          {/* Handoff preview: what confirming will actually do */}
          {!isAnswered && handoffPreview && (
            <p
              className="text-xs text-[var(--muted-foreground)] border-l-2 border-[var(--border)] pl-2 leading-snug line-clamp-2"
              aria-label="What Echo will do"
            >
              {handoffPreview}
            </p>
          )}

          {/* Confirm / Cancel row (only in confirming/executing phases) */}
          {!isAnswered && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={confirm}
                disabled={phase === 'executing'}
                className={[
                  'self-start px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                  'bg-[var(--surface-container-high)] border border-[var(--border)]',
                  'text-foreground hover:bg-[var(--surface-container-highest,var(--surface-container-high))]',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                ].join(' ')}
              >
                {phase === 'executing' ? 'Working...' : resolvedIntent === 'create' ? 'Open Create' : resolvedIntent === 'ingest' ? 'Add to Voice' : resolvedIntent === 'command' ? 'Navigate' : 'Ask Voice'}
              </button>
              {phase === 'confirming' && (
                <button
                  type="button"
                  onClick={reset}
                  className="text-xs text-[var(--muted-foreground)] hover:text-foreground underline underline-offset-2 transition-colors"
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Done state: loud success card for ingests, bare row otherwise */}
      {isDone && confirmation && state.clipJob && (
        <div className="rounded-xl border border-[rgba(0,212,255,0.35)] bg-[rgba(0,212,255,0.06)] px-3 py-2.5">
          <EchoClipProgress
            key={state.clipJob.jobId}
            uploadId={state.clipJob.uploadId}
            jobId={state.clipJob.jobId}
            onRetry={reset}
          />
        </div>
      )}
      {isDone && confirmation && !state.clipJob && (
        <div className="rounded-xl border border-[rgba(0,212,255,0.35)] bg-[rgba(0,212,255,0.06)] px-3 py-2.5">
          <div className="flex items-start gap-2.5">
            <div
              className="shrink-0 flex items-center justify-center rounded-full"
              style={{ width: 22, height: 22, background: 'rgba(0,212,255,0.15)', color: 'rgba(0,212,255,0.95)' }}
            >
              <Check size={14} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{confirmation.title}</p>
              {confirmation.detail && (
                <p className="text-xs text-[var(--muted-foreground)] truncate">{confirmation.detail}</p>
              )}
              <p className="text-xs text-[var(--muted-foreground)] mt-0.5">Echo can use this now.</p>
            </div>
            <button
              type="button"
              onClick={reset}
              className="shrink-0 text-xs text-[var(--muted-foreground)] hover:text-foreground underline underline-offset-2 transition-colors"
            >
              Add another
            </button>
          </div>
        </div>
      )}
      {isDone && state.savedVideos && state.savedVideos.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-foreground">
            Saved {state.savedCount} videos to clip later
          </span>
          {/* Horizontal scroll strip. Bounded at 20 items because stockpileChannel
              caps getChannelVideos at maxVideos=20. If maxVideos ever rises, this
              strip must move to pagination or a dedicated surface. */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {state.savedVideos.map((v) => (
              <div
                key={v.uploadId}
                className="flex min-w-[10rem] max-w-[10rem] flex-col gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-container)] p-2"
              >
                <span className="line-clamp-2 text-xs text-foreground">{v.title || v.sourceUrl}</span>
                <button
                  type="button"
                  onClick={() => clipSavedVideo(v.uploadId)}
                  disabled={state.phase === 'executing'}
                  className="self-start rounded px-2 py-0.5 text-[0.625rem] tracking-[0.12em] text-machine border border-[rgba(0,212,255,0.6)] bg-[rgba(0,212,255,0.08)] text-[rgba(0,212,255,0.9)] hover:bg-[rgba(0,212,255,0.12)] disabled:opacity-50"
                >
                  Clip
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {isDone && state.ingestPhase === 'importing' && (
        <div aria-live="polite">
          <span className="text-machine animate-pulse">Importing to your voice...</span>
        </div>
      )}

      {isDone && state.ingestPhase === 'failed' && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-destructive">Could not add to your voice</p>
          <button
            type="button"
            onClick={() => chooseFileDestination('stockpile')}
            className="self-start text-xs text-[var(--muted-foreground)] hover:text-foreground underline underline-offset-2 transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {isDone && !confirmation && !state.ingestPhase && (
        <div className="flex items-center justify-between">
          <span className="text-machine">DONE</span>
          <button
            type="button"
            onClick={reset}
            className="text-xs text-[var(--muted-foreground)] hover:text-foreground underline underline-offset-2 transition-colors"
          >
            Ask another
          </button>
        </div>
      )}

      {/* Inline error */}
      {error && (
        <p className="text-xs text-destructive leading-snug" role="alert">
          {error}
        </p>
      )}

      {/* Textarea input — also shown during the video-file fork so the user can
          add an optional context note before choosing a destination. */}
      {(isInputPhase || (isConfirming && !!state.videoFileTarget)) && (
        <div className="relative">
          <textarea
            ref={(el) => {
              (textareaRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
              onTextareaMount?.(el);
            }}
            value={inputText}
            onChange={handleTextareaChange}
            onKeyDown={handleKeyDown}
            placeholder={placeholder ?? 'Type here. Paste a link, or use the buttons on the left to attach a video or record your voice.'}
            rows={1}
            disabled={phase === 'classifying'}
            aria-label="Echo input"
            className={[
              'w-full resize-none rounded-lg border border-[var(--border)]',
              'bg-[var(--surface-container-lowest,var(--card))]',
              'px-3 py-2 text-sm text-foreground',
              'placeholder:text-[var(--muted-foreground)]',
              'focus:outline-none focus:ring-2 focus:ring-[rgba(0,212,255,0.4)]',
              'disabled:opacity-60',
              'transition-colors',
            ].join(' ')}
            style={{
              minHeight: '2.5rem',
              maxHeight: `${20 * 4 + 24}px`,
              overflowY: 'auto',
              lineHeight: '20px',
            }}
          />
          {phase === 'classifying' && (
            <div className="absolute right-2.5 bottom-2.5">
              <span className="text-machine animate-pulse">THINKING</span>
            </div>
          )}
        </div>
      )}

      {/* Hint: Shift+Enter for newline, Enter to submit. Louder when a file is
          attached and no text is typed — that is the case the founder flagged
          as too quiet. */}
      {phase === 'open' && (inputText.trim() || state.attachment) && (
        state.attachment && !inputText.trim() ? (
          <p className="text-sm font-medium text-[rgba(0,212,255,0.95)]">
            Press Enter to send this to Echo.
          </p>
        ) : (
          <p className="text-machine" style={{ fontSize: '0.625rem' }}>
            ENTER TO SUBMIT, SHIFT+ENTER FOR NEWLINE
          </p>
        )
      )}
    </div>
  );
}
