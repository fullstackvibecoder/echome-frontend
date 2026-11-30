# Echo Screen Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Just Echo screen say "talk 5 to 30 minutes, get a week of content". It needs a first-visit screen with a real sample kit, video upload inside Echo, one live progress card, and a showcase result card with scored clips. The prod release waits on this.

**Architecture:** Build on the Just Echo shell on develop (`JustEchoApp`, `Stage`, `Thread`, `PanelHost`, `useHomeData`).

- **Backend (4 tasks):** clip reasons become plain sentences; home data gains kit thumbnails and a new-user flag; conversations record video jobs; Echo stops polling.
- **Frontend (8 tasks):** upload, the progress card, the result card, the first-visit screen, the static sample kit, the returning-home restyle, receipt dedupe, and an end-to-end smoke test.

**Tech Stack:**
- Backend: Express and TypeScript, Supabase, Jest (`npx jest tests/unit`).
- Frontend: Next.js and React, Tailwind v4, Vitest and Playwright as already set up in echome-frontend.

**Spec:** `docs/superpowers/specs/2026-11-29-echo-screen-redesign-design.md`. Mockups: https://claude.ai/artifact/Apcpst2gdn4kVzyrgUNkBu (v8).

**Repos and branches:**
- Backend: `/Users/aramammo/Side Quests/echome-platform-v2`, branch `feat/echo-screen-redesign` off `develop`.
- Frontend: `/Users/aramammo/Side Quests/echome-frontend`, branch `feat/echo-screen-redesign` off `develop`.
- Use worktrees under `.worktrees/`. Use `rtk proxy git`, never bare `git stash`.

## Global Constraints

- Copy rules:
  - No em dashes or hashtags anywhere in user-facing copy.
  - Plain words.
  - Light buttons get dark text.
- Fonts and tokens:
  - Type is Satoshi, with DM Mono for durations, counts and timestamps.
  - Use the tokens in `src/app/just-echo.css`. Do not add Plus Jakarta Sans.
- Data honesty:
  - No invented numbers. Scores, reasons, counts and durations come from API data, or the element is hidden.
  - No time-left estimate in v1. Show elapsed time instead.
- Backend rules:
  - LLM calls use `callClaude` and `MODELS.X`.
  - Do not touch `src/middleware/`, auth, stripe, email or webhooks.
  - No database migrations in this plan.
- First-visit copy is exact:
  - Headline: "Talk for 10 minutes." / "Get a week of content."
  - Drop target: "Drop a video of you talking" / "5 to 30 minutes works best. Phone video is perfect." / button "Choose a video"
  - Sample heading: "See a real one first". Button: "Open the sample kit".
- Returning-home headline is exact: "{Part of day}, {first name}." / "What did you talk about today?"
- Accepted upload: video files only (`video/*`).
  - Under 5 minutes or over 30 minutes: show the hint "5 to 30 minutes works best" but do not block.
  - The plan's own minute caps still apply, enforced by the backend as today.
- Sample kit source: prod kit `56c719dc-7888-4463-9c29-1ecd35472c8d` (week 186), copied as a static snapshot. It is never fetched live.

## Review Focus

1. **A 2-minute or 50-minute video.** The upload proceeds with the hint, and a quota or plan rejection shows the existing upgrade or limit row. It never shows a spinner forever. *Test in F1.*
2. **A free user (402) drops a video.** The upgrade row shows, no upload starts, and no orphan `video_uploads` row is left behind. *Test in F1.*
3. **The job fails mid-pipeline.** The progress card shows a plain failure line and a Retry button that uses the existing retry path. *Test in F2.*
4. **A kit with only some outputs** (blog-only, clips-only, carousel-only). The result card hides empty sections, with no blank tiles or "0 clips". *Test in F3.*
5. **The tab is reloaded mid-job.** The conversation reloads with the card in its current state, rebuilt from the `video_job` event and a fresh poll. *Tests in B3 and F2.*

---

## Backend

### Task B1: Clip reasons read as plain sentences

**Files:**
- Modify: `src/services/clip-finder/clip-editor.ts` (system prompt near lines 160-170, mapping near lines 409-411)
- Create: `src/services/clip-finder/clip-reason.ts`
- Test: `tests/unit/clip-finder/clip-reason.test.ts`

**Interfaces:**
- Produces: `plainReason(why: string | undefined, check: string | undefined): string`.
  - Returns `why` when it is non-empty.
  - Otherwise returns `check` with a leading "Yes," / "Yes." / "No," stripped and the first letter capitalised.
  - Otherwise returns `''`.
  - Trims the result to at most 160 characters at a word boundary, with no ellipsis.

- [ ] Write tests:
  - `plainReason(undefined, 'Yes, it gives a clear rule with a concrete example.')` returns `'It gives a clear rule with a concrete example.'`.
  - `plainReason('A clear rule with a real example.', 'Yes, x')` returns `'A clear rule with a real example.'`.
  - `plainReason(undefined, undefined)` returns `''`.
  - A 300-character input comes back at 160 characters or fewer and ends on a whole word.
- [ ] Run `npx jest tests/unit/clip-finder/clip-reason.test.ts`. Expect FAIL (module missing).
- [ ] Implement `plainReason`. In the editor prompt, add a field: `"why": one plain sentence a stranger would understand, saying why this clip works, no "Yes", max 25 words`. Map `reasonForSelection: plainReason(c.why, c.check)`.
- [ ] Run the test file and `npx tsc --noEmit`. Expect PASS and clean.
- [ ] Commit: `feat(clips): plain-sentence clip reasons`.

### Task B2: Home data gives kits a picture and flags new users

**Files:**
- Modify: `src/services/echo/home-data.ts` (kit mapping near line 292, `HomeData` near line 37)
- Test: `tests/unit/echo/home-data.test.ts` (extend the existing file if present, else create it)

**Interfaces:**
- Produces: `pickKitThumbnail(input: { clipThumbs: (string | null)[]; carouselSlides: { publicUrl?: string | null }[] | null }): string | null`.
  - Order of preference: first non-null clip thumb, then carousel slide 1 `publicUrl`, then `null`.
- Produces: `HomeData.isNewUser: boolean`. It is true when the user has zero non-deleted `content_kits` and zero non-deleted `video_uploads`.

- [ ] Write tests:
  - `pickKitThumbnail` returns the clip thumb when one exists.
  - It returns the slide URL when there are no clip thumbs.
  - It returns `null` when there are neither.
  - `getHomeData` for a user with no kits and no uploads returns `isNewUser: true`.
  - A user with one kit returns `false`. Use the existing supabase mock pattern in `tests/unit/echo/`.
- [ ] Run. Expect FAIL.
- [ ] Implement:
  - One batched query for the first clip thumbnail per kit, via `video_upload_id`.
  - One batched query for slide 1 of `generated_carousels` per kit, via `content_id` or `generation_request_id` as the existing kit-to-carousel link does. Find it in `src/routes/content-kits.ts`.
  - No per-kit N+1 queries.
- [ ] Run tests and `tsc`. Expect PASS.
- [ ] Commit: `feat(echo-home): kit thumbnails and isNewUser`.

### Task B3: Conversations record a video job

**Files:**
- Modify: `src/routes/just-echo.ts` (new route next to the existing conversation routes)
- Modify: `src/services/echo/conversations.ts` (`foldEvent`, event types, `toModelHistory`)
- Test: `tests/unit/echo/video-job-event.test.ts`

**Interfaces:**
- Produces the route `POST /api/just-echo/conversations/:id/video-jobs`.
  - Body: `{ uploadId: string, outputs?: RequestedOutput[] }`.
  - Returns `201 { event }`.
  - Returns 404 when the conversation or upload is not the caller's.
  - Returns 409 when the same `uploadId` is already attached.
- Produces the event `{ type: 'video_job', uploadId, outputs, createdAt }`. It is stored like other conversation events and returned by the existing GET conversation endpoint.
- `foldEvent` text for the model: `[video uploaded earlier: UPLOAD_ID, making OUTPUTS; the user sees a live progress card, do not poll for it]`.

- [ ] Write tests:
  - The route rejects another user's upload with 404.
  - A duplicate returns 409.
  - `foldEvent` output contains "do not poll" and never contains a signed URL.
  - The GET conversation response includes the event.
- [ ] Run. Expect FAIL.
- [ ] Implement. Owner checks go through the same helper the other conversation routes use. No middleware changes.
- [ ] Run tests and `tsc`. Expect PASS.
- [ ] Commit: `feat(just-echo): video_job conversation event`.

### Task B4: Echo stops polling and never says "smaller steps" after starting a job

**Files:**
- Modify: `src/services/echo/conversation-loop.ts` (system prompt `CONVERSATION_SYSTEM_PROMPT`; iteration cap near lines 259-260)
- Test: `tests/unit/echo/conversation-loop-cap.test.ts`

**Interfaces:**
- Produces: `capMessage(startedJob: boolean): string`.
  - When `startedJob` is false: `'This needs smaller steps. Try asking for one piece at a time.'` (unchanged).
  - When `startedJob` is true: `"It's started. Watch the card above; I'll tell you when it's ready."`.
- `startedJob` is true when any tool in this turn returned a requestId or uploadId (kit or clip start).

- [ ] Write tests:
  - `capMessage(false)` keeps today's text.
  - `capMessage(true)` returns the new line.
  - A loop run with a fake client that starts a kit, then calls `get_kit_status` repeatedly until the cap, ends with the new line and not "smaller steps". Use the existing fake Anthropic client pattern in `tests/unit/echo/`.
- [ ] Run. Expect FAIL.
- [ ] Implement:
  - Add a prompt rule: "After you start a kit or a video job, reply in one short line and stop. Do not call get_kit_status in the same turn; the user sees a live card."
  - Track `startedJob` across iterations.
  - MCP tools are unchanged. Outside clients still poll per the MCP instructions.
- [ ] Run tests and `tsc`. Expect PASS.
- [ ] Commit: `fix(echo): no in-chat polling, no smaller-steps after a job starts`.

---

## Frontend

### Task F1: Upload a video from the Echo screen

**Files:**
- Create: `src/hooks/just-echo/useEchoVideoUpload.ts`
- Modify:
  - `src/components/just-echo/EchoBox.tsx` (attach button plus hidden `input[type=file][accept="video/*"]`)
  - `src/components/just-echo/Stage.tsx` (drop target in both modes)
  - `src/components/just-echo/JustEchoApp.tsx` (wire up)
  - `src/lib/just-echo-client.ts` (`attachVideoJob(conversationId, uploadId, outputs)`)
- Test: `src/hooks/just-echo/__tests__/useEchoVideoUpload.test.ts`

**Interfaces:**
- Consumes:
  - The existing classic upload client in `src/lib/api-client.ts`: the R2 multipart init, part PUT and complete calls, plus `processVideoWithClipFinder`. Find them via `generation-form.tsx:1071`. Reuse them; do not copy them.
  - B3's route.
- Produces: `useEchoVideoUpload(): { start(file: File, outputs: RequestedOutput[]): Promise<{ uploadId: string } | { error: 'upgrade' | 'limit' | 'failed'; message: string }>; progress: number | null; durationHint: string | null }`.
  - `durationHint` is "5 to 30 minutes works best" when the duration read from the file's metadata is under 5 or over 30 minutes.

- [ ] Write tests:
  - `start()` on a 402 returns `{error:'upgrade'}` and calls no upload endpoint.
  - The happy path calls init, then complete, then process (with the given outputs), then `attachVideoJob`, in that order.
  - A 2-minute file sets `durationHint`.
  - A non-video file is rejected before any network call.
- [ ] Run. Expect FAIL.
- [ ] Implement:
  - When in `mode === 'new'`, create the conversation first through the existing create call, then attach.
  - Insert a user row showing the file name and duration, and a `video_job` thread item.
- [ ] Run tests and `npm run typecheck` (or the repo's equivalent). Expect PASS.
- [ ] Commit: `feat(just-echo): upload a video from Echo`.

### Task F2: Live progress card

**Files:**
- Create: `src/components/just-echo/thread/VideoJobCard.tsx`
- Modify:
  - `src/components/just-echo/thread/thread-model.ts` (add `{ kind: 'video_job'; key; uploadId; outputs }`, built from the B3 event)
  - `src/components/just-echo/thread/Thread.tsx` (render it)
- Test: `src/components/just-echo/thread/__tests__/VideoJobCard.test.tsx`

**Interfaces:**
- Consumes:
  - `GET /api/clips/:uploadId`, which returns `upload.status`, `upload.durationSeconds`, word count from the transcript, and `clips[]` with `thumbnailUrl`.
  - The polling constants from `src/components/echo/EchoClipProgress.tsx` (`CLIP_POLL_MS`, `CLIP_POLL_HIDDEN_MS`, `CLIP_POLL_GIVE_UP_MS`). Import them; do not redefine them.
- Produces: `stepsFor(status: string, hasClips: boolean, wantsWritten: boolean): Array<{ label: string; state: 'done' | 'active' | 'waiting' }>`. The four labels are exact:
  1. "Listened to your video"
  2. "Finding your best moments"
  3. "Cutting clips with captions"
  4. "Writing posts, the carousel and the blog"
  - Clip steps are dropped when clips were not requested. Writing is dropped when written outputs were not requested.
- When `status === 'completed'`, the card renders `KitResultCard` (F3) in its place.

- [ ] Write tests:
  - `stepsFor('transcribing', ...)` marks step 1 active.
  - `stepsFor('extracting', ...)` marks steps 1 and 2 done and step 3 active.
  - A clips-only job has no writing step.
  - A `failed` status renders the failure message from `upload.statusMessage` and a Retry button that calls `onRetry`.
  - Mounting with a completed upload renders the result card (Review Focus 5).
- [ ] Run. Expect FAIL.
- [ ] Implement:
  - Show elapsed time, not an estimate.
  - Show clip thumbnails as they appear in `clips[]`, with shimmer slots up to the requested count.
  - Show the line "You can leave. I'll email you when it's done."
- [ ] Run tests. Expect PASS.
- [ ] Commit: `feat(just-echo): live video job card`.

### Task F3: Kit result card

**Files:**
- Create: `src/components/just-echo/thread/KitResultCard.tsx`
- Modify: `src/components/just-echo/thread/rows.tsx` (`JobRow` ready state renders `KitResultCard` when the job has a kit id)
- Test: `src/components/just-echo/thread/__tests__/KitResultCard.test.tsx`

**Interfaces:**
- Consumes: the kit fetch already used by `panel/usePanelData.ts` (kit content, clips, carousel slides, blog SEO). Reuse the hook or its fetcher.
- Produces: `sortClips(clips: VideoClip[]): VideoClip[]`, ordered by `qualityScore` descending with nulls last and stable ties.
- The clip badge reads "Best one · {score}" on the first clip and "{score}" on the others. It is hidden when `qualityScore` is null. The reason line is `selectionReason`, hidden when empty.
- "Try saying" chips are fixed copy: "Make the first clip shorter", "Swap the photo on slide 1", "Rewrite the blog for move-up buyers". Clicking a chip fills the Echo box and does not send.

- [ ] Write tests:
  - `sortClips` orders [72, null, 88] as 88, 72, null.
  - A blog-only kit renders no clips or carousel section and no "0 clips" text (Review Focus 4).
  - The first clip shows "Best one · 88".
  - Clicking a chip calls `setDraft` and not `onSend`.
- [ ] Run. Expect FAIL.
- [ ] Implement, matching mockup screen 4. "Schedule it this week" opens the calendar panel. "Open full kit" opens the kit panel.
- [ ] Run tests. Expect PASS.
- [ ] Commit: `feat(just-echo): kit result card with scored clips`.

### Task F4: First-visit screen

**Files:**
- Create: `src/components/just-echo/FirstVisit.tsx`
- Modify: `src/components/just-echo/Stage.tsx` (render `FirstVisit` when `mode === 'new'` and `home.data?.isNewUser`)
- Test: `src/components/just-echo/__tests__/FirstVisit.test.tsx`

**Interfaces:**
- Consumes: `HomeData.isNewUser` (B2), `useEchoVideoUpload` (F1), and `PanelTarget { kind: 'sample' }` (F5).
- Uses the exact copy from Global Constraints. The three cards are exact:
  - "Parked between showings" / "Phone on the dash. Talk about the house you just saw."
  - "Getting ready in the morning" / "Answer the question a client asked you yesterday."
  - "Walking out of an appointment" / "What surprised you, what the seller should fix first."
- The link and idea box below uses the label: "No video handy? Paste a link to someone else's video and Echo writes your take, or type an idea."

- [ ] Write tests:
  - It renders the headline and "Choose a video".
  - "Open the sample kit" calls `onOpenPanel({kind:'sample'})`.
  - The component is not rendered when `isNewUser` is false.
  - No em dash character appears in the rendered text.
- [ ] Run. Expect FAIL.
- [ ] Implement, matching mockup screen 1. Below 768 px, stack the layout.
- [ ] Run tests. Expect PASS.
- [ ] Commit: `feat(just-echo): first-visit screen`.

### Task F5: Static sample kit

**Files:**
- Create:
  - `src/lib/just-echo/sample-kit.ts`
  - `public/sample-kit/` (5 clip thumbnails, 5 clip mp4s, 10 carousel slides as jpg)
  - `src/components/just-echo/panel/SamplePanel.tsx`
  - `scripts/snapshot-sample-kit.ts` (one-off; reads the kit via the API with an env token and writes the data file and assets)
- Modify:
  - `src/components/just-echo/panel/panel-targets.ts` (add `{ kind: 'sample' }`)
  - `src/components/just-echo/panel/PanelHost.tsx`
- Test: `src/lib/just-echo/__tests__/sample-kit.test.ts`

**Interfaces:**
- Produces: `SAMPLE_KIT: { title: string; sourceMinutes: number; clips: Array<{ title: string; seconds: number; score: number; reason: string; thumb: string; video: string }>; slides: string[]; posts: { linkedin: string; instagram: string; email: string }; blog: { lead: string; questions: string[] } }`. All paths are under `/sample-kit/`.
- The panel shows a "Sample" tag, reuses the F3 sections in read-only form (no Schedule button), and has one action, "Make your own", which closes the panel and focuses the drop target.

- [ ] Write tests:
  - `SAMPLE_KIT.clips` has length 5 and is sorted by score descending.
  - Every asset path exists under `public/` (use fs in the test).
  - No string in `SAMPLE_KIT` contains an em dash or a "#".
- [ ] Run. Expect FAIL.
- [ ] Run the snapshot script once against prod kit `56c719dc-7888-4463-9c29-1ecd35472c8d`. Reasons pass through `plainReason` rules; strip a leading "Yes, ". Commit the output.
- [ ] Implement `SamplePanel`.
- [ ] Run tests. Expect PASS.
- [ ] Commit: `feat(just-echo): static sample kit`.

### Task F6: Returning-home restyle

**Files:**
- Modify:
  - `src/components/just-echo/Stage.tsx` (new-mode layout for returning users)
  - `src/components/just-echo/home/HomeSide.tsx` (Ready tiles use `thumbnailUrl`, with a text tile for blog-only kits)
- Test: `src/components/just-echo/__tests__/Stage.home.test.tsx`

**Interfaces:**
- Consumes: B2 `thumbnailUrl` and F1.
- Layout: the headline from Global Constraints; a "Drop a video" button next to the Echo box (opens the F1 file input); output chips unchanged; the existing suggestion tiles stay under the box.

- [ ] Write tests:
  - The returning user sees "What did you talk about today?".
  - A Ready item with `thumbnailUrl` renders an `<img>` with that src.
  - An item without one renders the text tile, not an empty box.
- [ ] Run. Expect FAIL.
- [ ] Implement, matching mockup screen 2 minus the "left over" box, which is stage 2.
- [ ] Run tests. Expect PASS.
- [ ] Commit: `feat(just-echo): returning home with real pictures`.

### Task F7: Collapse repeated receipts

**Files:**
- Modify: `src/components/just-echo/thread/thread-model.ts`
- Test: `src/components/just-echo/thread/__tests__/thread-model.test.ts`

**Interfaces:**
- Produces: `collapseReceipts(items: ThreadItem[]): ThreadItem[]`.
  - Consecutive receipts with the same `verb` and `label` merge into one.
  - A merged receipt gets the label suffix ` (x3)`, for example, with the count in DM Mono in the row.

- [ ] Write tests:
  - Three identical consecutive receipts become one with count 3.
  - Non-consecutive duplicates stay separate.
- [ ] Run. Expect FAIL.
- [ ] Implement, applied inside `itemsFromMessages`.
- [ ] Run tests. Expect PASS.
- [ ] Commit: `fix(just-echo): collapse repeated receipts`.

### Task F8: End-to-end smoke on staging

**Files:**
- Create: `e2e/just-echo-redesign.spec.ts` (follow the repo's existing Playwright setup)

- [ ] Write the spec. It covers:
  - A new test user sees the first-visit screen.
  - The sample opens and closes.
  - A 6-minute test video uploads with the Clips and Posts chips. A fixture lives in `e2e/fixtures/`; record one, do not use customer footage.
  - The progress card advances.
  - The result card shows scored clips sorted best first.
  - A reload mid-job restores the card.
- [ ] Run against `https://staging.tryechome.com` after both PRs deploy. Expect PASS.
- [ ] Commit: `test(e2e): just echo redesign smoke`.

---

## Order and release

1. Backend B1 to B4 on one branch, then one PR to develop. Staging auto-deploys.
2. Frontend F7, F1, F2, F3, F5, F4, F6, then F8, as one PR to develop.
3. Founder click-through on staging.
4. Then the held release:
   - Apply the 3 additive migrations to prod (from the output-choice work).
   - Check `git log develop..main --no-merges` = 0.
   - Release PRs develop to main with `--admin` and merge commits.
   - Set `JUST_ECHO_USERS=*` on prod with `--skip-deploys`, then redeploy.

## Stage 2 (separate plan, after customers are on it)

- **Left-over moments:** persist the candidates that `diversity-select.ts` drops, and show two on the returning home with "Make a clip" / "Make a post".
- **Letter grades:** Hook, Point and Ending, from new model fields.
- **One-tap fixes:** only where the trim route accepts the clip (single-range clips).
- **Thumbs feedback** feeding clip selection.
