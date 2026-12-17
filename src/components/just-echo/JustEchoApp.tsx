'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, Menu, MessageSquare, Plus, X } from 'lucide-react';
import { IconButton } from '@/components/ds/IconButton';
import { cx } from '@/components/ds/cx';
import { api } from '@/lib/api-client';
import { useAuth } from '@/hooks/useAuth';
import { useThemePref } from '@/hooks/useThemePref';
import { useConversation } from '@/hooks/just-echo/useConversation';
import { useConversationList } from '@/hooks/just-echo/useConversationList';
import { useHomeData } from '@/hooks/just-echo/useHomeData';
import { formatDuration, useEchoVideoUpload } from '@/hooks/just-echo/useEchoVideoUpload';
import type { PanelTarget, RequestedOutput, SendExtras } from '@/lib/just-echo-client';
import { postReceipt } from '@/lib/just-echo-client';
import { useActiveVoiceId } from '@/contexts/voice-context';
import { addFileToVoice, fileToContentText, INGEST_FAILED_LINE, type EchoFileKind, type FileChoice } from '@/lib/just-echo/echo-files';
import { sendListingReel } from '@/lib/just-echo/listing-reel-send';
import type { PhotosHandler } from '@/lib/just-echo/reel-files';
import { useReelBalance } from '@/hooks/just-echo/useReelBalance';
import { useChatWidth } from '@/hooks/just-echo/useChatWidth';
import { ConversationList } from './ConversationList';
import { ConversationRail } from './ConversationRail';
import { ResizeHandle } from './ResizeHandle';
import { ReelBalanceBadge } from './ReelBalanceBadge';
import { Stage } from './Stage';
import { HomeSide } from './home/HomeSide';
import { PanelHost } from './panel/PanelHost';
import { formatOpenParam, isUuid, parseOpenParam, samePanel } from './panel/panel-targets';
import { CommandK } from './search/CommandK';

const SAMPLE_DISMISSED_KEY = 'je-sample-dismissed';
const SAMPLE_PANEL: PanelTarget = { kind: 'sample' };

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(SAMPLE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

const SIDE_SKELETON = ['h-[96px]', 'h-[64px]', 'h-[64px]'];

/** How many Echo screens are on show. Work started on one can finish after it is gone. */
let echoScreens = 0;

export function JustEchoApp() {
  useThemePref();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const reelBalance = useReelBalance();
  // Teams: Echo writes as the voice picked in the header.
  const activeVoiceId = useActiveVoiceId();
  const firstName = user?.name?.trim().split(/\s+/)[0] || null;

  const cParam = searchParams?.get('c') ?? null;
  const openParam = searchParams?.get('open') ?? null;
  const validC = cParam !== null && isUuid(cParam);
  const conversationId = validC ? cParam : null;

  const [panel, setPanel] = useState<PanelTarget | null>(() => parseOpenParam(openParam));
  const [draft, setDraft] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [homeOpen, setHomeOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // Desktop output-first layout: the chat column width, and which panel (if any) has the chat folded away.
  const [chatWidth, setChatWidth] = useChatWidth();
  const [collapsedFor, setCollapsedFor] = useState<string | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  // The sample was closed once; keep it closed for the session. Read after mount so SSR and hydration agree.
  const [sampleDismissed, setSampleDismissed] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (readDismissed()) setSampleDismissed(true);
  }, []);
  // Bumped on every tool_done (the event has no kit id), so an open panel refetches.
  const [panelRefresh, setPanelRefresh] = useState(0);
  // Bumped by startNew so the Echo box drops manual chip picks.
  const [newNonce, setNewNonce] = useState(0);

  const list = useConversationList();
  const home = useHomeData();

  // Opening a daily draft (from the card or an email link) counts as reviewing it,
  // so it leaves the "drafts ready" card. Once per kit; a failed write retries on the next open.
  const reviewedDrafts = useRef(new Set<string>());
  const refreshHomeData = home.refresh;
  const draftsOnCard = home.data?.whatsNext?.find((c) => c.kind === 'drafts_ready');
  const panelKitId = panel?.kind === 'kit' ? (panel.id ?? null) : null;
  useEffect(() => {
    if (!panelKitId || !draftsOnCard || draftsOnCard.kind !== 'drafts_ready') return;
    if (reviewedDrafts.current.has(panelKitId) || !draftsOnCard.drafts.some((d) => d.kitId === panelKitId)) return;
    reviewedDrafts.current.add(panelKitId);
    api.drafts.recordAction(panelKitId, 'reviewed').then(
      () => void refreshHomeData(),
      () => reviewedDrafts.current.delete(panelKitId),
    );
  }, [panelKitId, draftsOnCard, refreshHomeData]);

  // The query as last written by us. setParams reads and updates it synchronously
  // so back-to-back updates compose instead of each starting from a stale render.
  const searchString = searchParams?.toString() ?? '';
  const queryRef = useRef(searchString);
  // Writes we made that searchParams has not reached yet, oldest first.
  const pendingRef = useRef<string[]>([]);
  const observedRef = useRef(searchString);
  useEffect(() => {
    observedRef.current = searchString;
    const idx = pendingRef.current.indexOf(searchString);
    if (idx >= 0) {
      // One of our writes landed; later ones may still be in flight, so keep the ref ahead.
      pendingRef.current.splice(0, idx + 1);
      if (pendingRef.current.length === 0) queryRef.current = searchString;
      return;
    }
    // Anything else (Back/Forward, external link) is the new truth.
    pendingRef.current = [];
    queryRef.current = searchString;
  }, [searchString]);

  // An upload can finish after the person has gone to another page. Writing the URL then would
  // pull them back here, so it only happens while an Echo screen is on show: this one, or a
  // new one if they came back.
  useEffect(() => {
    echoScreens += 1;
    return () => {
      echoScreens -= 1;
    };
  }, []);

  const setParams = useCallback(
    (updates: Record<string, string | null>) => {
      if (echoScreens === 0) return;
      const qs = new URLSearchParams(queryRef.current);
      for (const [k, v] of Object.entries(updates)) {
        if (v === null) qs.delete(k);
        else qs.set(k, v);
      }
      const q = qs.toString();
      queryRef.current = q;
      if (pendingRef.current.length > 0 || q !== observedRef.current) pendingRef.current.push(q);
      router.replace(q ? `/app?${q}` : '/app', { scroll: false });
    },
    [router],
  );

  // Back/forward or Cmd+K changed ?open= from outside. Keep our own state when it
  // already matches, so filters set by Echo survive the URL round trip.
  useEffect(() => {
    const parsed = parseOpenParam(openParam);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPanel((prev) => (prev && formatOpenParam(prev) === openParam) || samePanel(prev, parsed) ? prev : parsed);
  }, [openParam]);

  const openPanel = useCallback(
    (t: PanelTarget) => {
      setPanel(t);
      setHomeOpen(false);
      setParams({ open: formatOpenParam(t) });
    },
    [setParams],
  );
  const dismissSample = useCallback(() => {
    setSampleDismissed(true);
    try {
      window.sessionStorage.setItem(SAMPLE_DISMISSED_KEY, '1');
    } catch {
      // Private mode: in-memory state still holds for this page.
    }
  }, []);
  const closePanel = useCallback(() => {
    if (panel?.kind === 'sample') dismissSample();
    setPanel(null);
    setHomeOpen(false);
    setParams({ open: null });
  }, [setParams, panel, dismissSample]);

  // Sample panel action: close it, then move focus to the Echo box (next to the attach button).
  const makeYourOwn = useCallback(() => {
    dismissSample();
    closePanel();
    setTimeout(() => {
      const target = document.querySelector<HTMLElement>('[data-echo-drop]') ?? document.querySelector<HTMLElement>('[data-echo-input]');
      target?.focus();
    }, 0);
  }, [closePanel, dismissSample]);

  const conv = useConversation({
    conversationId,
    panel,
    onCreated: (id) => setParams({ c: id }),
    onPanel: openPanel,
    onTitle: list.setTitle,
    onToolDone: () => setPanelRefresh((n) => n + 1),
    onJobDone: () => {
      setPanelRefresh((n) => n + 1);
      void list.refresh();
      void home.refresh();
    },
    onTurnDone: () => {
      void list.refresh();
      void home.refresh();
    },
  });

  // A job running in any conversation finished (the list polls only while one runs):
  // refresh the "this week" panel and any open kit panel.
  const anyJobRunning = list.conversations.some((c) => c.jobRunning);
  const wasJobRunning = useRef(false);
  const refreshHome = home.refresh;
  useEffect(() => {
    if (wasJobRunning.current && !anyJobRunning) {
      setPanelRefresh((n) => n + 1);
      void refreshHome();
    }
    wasJobRunning.current = anyJobRunning;
  }, [anyJobRunning, refreshHome]);

  // Clear the box as soon as a message goes out. If it failed before Echo
  // streamed anything, put the text back, but only into a box still left empty.
  const sendDraft = useCallback(
    (text: string, outputs?: RequestedOutput[], extras?: SendExtras) => {
      setDraft('');
      const all = activeVoiceId ? { ...extras, voiceId: activeVoiceId } : extras;
      return (all ? conv.send(text, outputs, all) : conv.send(text, outputs)).then((ok) => {
        if (ok === false) setDraft((cur) => (cur === '' ? text : cur));
        return ok;
      });
    },
    [conv, activeVoiceId],
  );

  // Audio, documents, text and email archives from the Echo box. Resolves an error line, or nothing.
  const handleFile = useCallback(
    async (file: File, kind: EchoFileKind, choice: FileChoice, outputs: RequestedOutput[]): Promise<string | void> => {
      if (choice === 'voice') {
        const done = await addFileToVoice(file, kind);
        if (!done.ok) return done.message;
        // Stored on the conversation, so a reload (a running job polls one) keeps it and Echo sees it.
        try {
          const id = await conv.ensureConversation();
          await postReceipt(id, { verb: 'ADDED', label: done.receipt.slice(0, 120), link: '/app/voice' });
          await conv.refresh();
        } catch {
          conv.appendNotice('info', `Added ${done.receipt}.`);
        }
        void home.refresh();
        return;
      }
      const made = await fileToContentText(file, kind);
      if (!made.ok) return made.message;
      const extras = activeVoiceId ? { voiceId: activeVoiceId } : undefined;
      const ok = await (extras ? conv.send(made.text ?? '', outputs.length > 0 ? outputs : undefined, extras) : conv.send(made.text ?? '', outputs.length > 0 ? outputs : undefined));
      if (ok === false) return INGEST_FAILED_LINE;
    },
    [conv, home, activeVoiceId],
  );

  // ?echoAsk= (a prefill link) lands in the box for the user to read and send. Never auto-sent.
  const askParam = searchParams?.get('echoAsk') ?? null;
  useEffect(() => {
    if (!askParam) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft((cur) => (cur.trim() ? cur : askParam.slice(0, 15000)));
    setParams({ echoAsk: null });
    setTimeout(() => document.querySelector<HTMLElement>('[data-echo-input]')?.focus(), 60);
  }, [askParam, setParams]);

  const videoRowRef = useRef('');
  const upload = useEchoVideoUpload({
    getConversationId: conv.ensureConversation,
    onAccepted: (file, seconds) => {
      videoRowRef.current = seconds === null ? file.name : `${file.name} (${formatDuration(seconds)})`;
      conv.appendUser(videoRowRef.current);
    },
  });
  const attachVideo = useCallback(
    async (file: File, outputs: RequestedOutput[]) => {
      const result = await upload.start(file, outputs);
      if ('error' in result) {
        conv.appendNotice(result.error === 'upgrade' ? 'upgrade' : 'error', result.message, result.code);
        return;
      }
      await conv.refresh(videoRowRef.current);
      // On a wide screen the full progress view opens beside the thread. On a phone it would cover the chat.
      if (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 1280px)').matches) {
        openPanel({ kind: 'clips', id: result.uploadId });
      }
      if (result.notice) conv.appendNotice('info', result.notice);
      void list.refresh();
      void home.refresh();
    },
    [upload, conv, list, home, openPanel],
  );

  // Photos (and a voice memo) for a listing reel. Upload first, then attach the job to the thread.
  const uploadedReelFiles = useRef(new Map<File, string>());
  const sendPhotos = useCallback<PhotosHandler>(
    async (files, text, voice) => {
      const result = await sendListingReel({ files, text, voice, getConversationId: conv.ensureConversation, uploaded: uploadedReelFiles.current });
      if (result.ok) {
        await conv.refresh(text || `${files.length} photos`);
        void list.refresh();
        void home.refresh();
      }
      return result;
    },
    [conv, list, home],
  );

  const startNew = useCallback(() => {
    setDraft('');
    setNewNonce((n) => n + 1);
    setPanel(null);
    setListOpen(false);
    setHomeOpen(false);
    setSearchOpen(false);
    setParams({ c: null, open: null });
  }, [setParams]);

  // A link or file carried over from "New chat" on the new-video offer. Held in a ref, then
  // sent once the URL has dropped ?c= and the thread is empty.
  const carryRef = useRef<{ text?: string; file?: File; outputs?: RequestedOutput[] } | null>(null);
  const startNewWithText = useCallback(
    (text: string) => {
      carryRef.current = { text };
      startNew();
    },
    [startNew],
  );
  const startNewWithVideo = useCallback(
    (file: File, outputs: RequestedOutput[]) => {
      carryRef.current = { file, outputs };
      startNew();
    },
    [startNew],
  );
  useEffect(() => {
    const carry = carryRef.current;
    if (!carry || conversationId !== null) return;
    carryRef.current = null;
    if (carry.file) void attachVideo(carry.file, carry.outputs ?? []);
    else if (carry.text) void sendDraft(carry.text);
  }, [conversationId, attachVideo, sendDraft]);

  const pick = useCallback(
    (id: string) => {
      setListOpen(false);
      setSearchOpen(false);
      setParams({ c: id });
    },
    [setParams],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        startNew();
      } else if (e.key === 'Escape' && !e.defaultPrevented) {
        setListOpen(false);
        setHomeOpen(false);
        // The panel handles Escape itself when focus is inside it.
        const inSide = (e.target as Element | null)?.closest?.('[data-side]');
        if (!inSide) closePanel();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closePanel, startNew]);

  // A user with no kits sees the sample on the right instead of an empty "This week".
  // Decided from the home payload (isNewUser: no kit yet) and never while the payload
  // is loading, so HomeSide cannot flash first. A running job means a kit is on the way.
  const readyRunning = home.data?.ready?.items.some((it) => it.kind === 'running') ?? false;
  const showSampleSide =
    home.data?.isNewUser === true && !home.loading && !sampleDismissed && !anyJobRunning && !readyRunning && !homeOpen;
  const sidePanel = panel ?? (showSampleSide ? SAMPLE_PANEL : null);
  // The implicit sample lives on desktop only; on a phone the side sheet opens for a real panel or "This week".
  const sideSheet = panel !== null || homeOpen;
  const invalidC = cParam !== null && !validC;
  // With a real panel open on desktop the output gets the space: slim rail, readable chat, wide panel.
  // Collapse is remembered per panel, so a different panel (or none) brings the chat back.
  const outputFirst = panel !== null;
  const panelKey = panel ? formatOpenParam(panel) : null;
  const chatCollapsed = outputFirst && collapsedFor === panelKey;
  const toggleChat = () => setCollapsedFor(chatCollapsed ? null : panelKey);

  return (
    <div className="je je-canvas h-screen overflow-hidden">
      <div
        className={cx(
          'flex h-full flex-col xl:grid',
          outputFirst ? 'xl:grid-cols-[56px_var(--je-chat-w)_minmax(0,1fr)]' : 'xl:grid-cols-[208px_1fr_392px]',
        )}
        style={outputFirst ? ({ '--je-chat-w': chatCollapsed ? '48px' : `${chatWidth}px` } as React.CSSProperties) : undefined}
      >
        <header className="flex items-center justify-between gap-2 border-b border-je-hair p-3 xl:hidden">
          <IconButton label="Conversations" icon={Menu} onClick={() => setListOpen(true)} />
          <div className="flex items-center gap-2">
            <ReelBalanceBadge balance={reelBalance} />
            <IconButton label="New chat" icon={Plus} onClick={startNew} />
            <IconButton label="This week" icon={CalendarDays} onClick={() => setHomeOpen(true)} />
          </div>
        </header>

        {outputFirst && (
          <ConversationRail onNew={startNew} onSearch={() => setSearchOpen(true)} onExpand={() => setListOpen(true)} />
        )}
        {outputFirst && listOpen && (
          <button
            type="button"
            aria-label="Close conversations"
            tabIndex={-1}
            onClick={() => setListOpen(false)}
            className="fixed inset-0 z-30 hidden cursor-default xl:block"
          />
        )}

        <aside
          className={cx(
            'min-h-0 flex-col bg-je-canvas p-4',
            listOpen
              ? cx(
                  'fixed inset-y-0 left-0 z-40 flex w-[280px] border-r border-je-hair',
                  !outputFirst && 'xl:static xl:z-auto xl:w-auto xl:border-r-0',
                )
              : outputFirst
                ? 'hidden'
                : 'hidden xl:flex',
          )}
        >
          {listOpen && (
            <div className={cx('mb-2 flex justify-end', !outputFirst && 'xl:hidden')}>
              <IconButton label="Close conversations" icon={X} size={30} onClick={() => setListOpen(false)} />
            </div>
          )}
          {reelBalance > 0 && (
            <div className="mb-2 hidden xl:block">
              <ReelBalanceBadge balance={reelBalance} />
            </div>
          )}
          {/* Takes the height left under the close button, so the account row stays on screen. */}
          <div className="min-h-0 flex-1">
            <ConversationList
              conversations={list.conversations}
              loading={list.loading}
              activeId={conversationId}
              onNew={startNew}
              onSearch={() => setSearchOpen(true)}
              onPick={pick}
            />
          </div>
        </aside>

        <main ref={mainRef} className={cx('min-h-0 flex-1 xl:flex-none', outputFirst && 'xl:min-w-0 xl:overflow-hidden')}>
          {chatCollapsed && (
            <div className="hidden h-full flex-col items-center pt-4 xl:flex">
              <IconButton label="Show chat" icon={MessageSquare} onClick={toggleChat} />
            </div>
          )}
          <div className={cx('h-full', chatCollapsed && 'xl:hidden')}>
          <Stage
            mode={cParam !== null || conv.items.length > 0 ? 'thread' : 'new'}
            firstName={firstName}
            suggestions={home.data?.suggestions ?? []}
            whatsNext={home.data?.whatsNext}
            onHomeChanged={() => void home.refresh()}
            items={conv.items}
            sending={conv.sending}
            notFound={invalidC || conv.notFound}
            draft={draft}
            setDraft={setDraft}
            onSend={sendDraft}
            chipsResetKey={`${conversationId ?? 'new'}:${newNonce}`}
            onOpenPanel={openPanel}
            onConfirm={(id, ok) => void conv.confirm(id, ok)}
            confirmingId={conv.confirmingId}
            onNew={startNew}
            onVideo={(f, o) => void attachVideo(f, o)}
            onPhotos={sendPhotos}
            onFile={handleFile}
            videoProgress={upload.progress}
            videoStage={upload.stage}
            videoTimeLeft={upload.timeLeft}
            videoHint={upload.durationHint}
            isNewUser={home.data?.isNewUser === true}
            homeLoading={home.loading && !home.data}
            samplePanelOpen={sidePanel?.kind === 'sample'}
            openPanel={panel}
            conversationId={conversationId}
            onNewWithText={startNewWithText}
            onNewWithVideo={startNewWithVideo}
          />
          </div>
        </main>

        <aside
          data-side
          className={cx(
            'min-h-0 overflow-y-auto bg-je-canvas',
            sideSheet ? 'fixed inset-0 z-40 xl:relative xl:z-auto' : 'hidden xl:block',
            sidePanel ? '' : 'p-4',
          )}
        >
          {homeOpen && !panel && (
            <div className="mb-2 flex justify-end xl:hidden">
              <IconButton label="Close this week" icon={X} size={30} onClick={() => setHomeOpen(false)} />
            </div>
          )}
          {outputFirst && !chatCollapsed && (
            <ResizeHandle value={chatWidth} onChange={setChatWidth} getLeft={() => mainRef.current?.getBoundingClientRect().left ?? 56} />
          )}
          {sidePanel ? (
            <PanelHost
              target={sidePanel}
              onClose={panel ? closePanel : dismissSample}
              refreshKey={panelRefresh}
              onMakeYourOwn={makeYourOwn}
              chatCollapsed={chatCollapsed}
              onToggleChat={outputFirst ? toggleChat : undefined}
            />
          ) : home.loading ? (
            <div className="flex flex-col gap-3" aria-hidden="true">
              {SIDE_SKELETON.map((h, i) => (
                <div key={i} className={cx('rounded-[12px] bg-je-item', h)} />
              ))}
            </div>
          ) : (
            <HomeSide data={home.data} onOpen={openPanel} />
          )}
        </aside>
      </div>

      <CommandK
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        conversations={list.conversations}
        onPickConversation={pick}
        onOpenPanel={(t) => {
          setSearchOpen(false);
          openPanel(t);
        }}
      />
    </div>
  );
}
