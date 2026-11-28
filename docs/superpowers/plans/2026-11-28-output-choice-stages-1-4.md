# Output choice, carousel chat editing, search-ready blog (stages 1-4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users pick what they get back, edit carousels by talking to Echo, and get a search-ready blog with a download package, all inside the Just Echo shell, which then rolls out to every user.

**Architecture:** One request-level `outputs` list flows from the Echo box (chips + inference) through the Echo turn into the existing kit and clip tools, and is stored on the kit as `requested_outputs` so panels show only what was asked for. Carousel edits are typed operations over the existing carousel service code, each logged with a before-snapshot in a new `carousel_edits` table (which also makes undo possible). The blog planner gains SEO fields; a new route builds a ZIP package. Real kit, carousel and clips panels replace the Phase 3 placeholder so the shell can go to everyone.

**Tech Stack:** BE Node 20 / TypeScript / Express / Supabase / Jest (ts-jest, `tests/`). FE Next.js / React / Vitest + Testing Library. New BE deps: `jszip`, `docx`.

**Spec:** `docs/superpowers/specs/2026-11-28-output-choice-editing-design.md` (facts: `...-research.md` beside it). Covers spec sections 5.1, 5.2, 5.5, 5.6 (package + fields, not connectors), 5.7 (logging), 5.8 (for these tools), 6 stages 1-4, and ruling 9.1 (shell to everyone). Later plans: clip recipe + editor + confirm moments (stages 5-7), WordPress/Wix publish (stage 8).

**Repos:** BE `/Users/aramammo/Side Quests/echome-platform-v2`, FE `/Users/aramammo/Side Quests/echome-frontend`. Branch each repo off `develop` (FE rule). One feature branch per repo: `feat/output-choice-s1-4`.

## Global Constraints

- Every new ffmpeg call goes through `withThreadLimits` (none expected in this plan).
- LLM calls via `callClaude()` / `generateText`, models via `MODELS.X` only. No hardcoded model ids (CI guard).
- No em dashes in any user-facing copy. No hashtags. Saved user text goes through `finalizeUserText`.
- Migrations are applied by hand to staging (hyabkdefcojbkohxuxjc) and prod (bbsrpkjwuujuszjqwnul) and the columns verified in both before merge (Railway runs no migrations). Direct pg uses `ssl: supabasePgSsl()`.
- Do not modify `src/routes/auth.ts`, `src/services/auth.service.ts`, `src/routes/stripe.ts`, `src/services/stripe/`, `src/middleware/`, `src/services/email/`, `src/routes/webhooks/`.
- Every new or changed Echo tool is also an MCP tool (add to `MCP_TOOLS` or the MCP write/clip tool files and to `src/services/mcp/tiers.ts`).
- HTTP handlers never await long external work; long work runs in background and settles via `conversation-jobs`.
- Plans (ruling 9.3): paid plans get everything; trials get everything; free plan keeps originals 30 days. Carousel-only and blog-only requests count as one generation (existing quota path, no change needed).
- Product label for the blog: "Search-ready blog", subline "Written to get found on Google and in AI answers (SEO, AEO, GEO)". Never promise rankings or FAQ rich results.
- Release: develop to staging to main, merge commits never squash, release merges with `--admin`. `git log develop..main --no-merges` must be empty before promoting.

## Review Focus

- A user who taps no chips and types "make clips from this" gets clips only, plus one question about extras; no posts are generated before they answer. (Task 5 test `outputs_absent_video_defaults_to_clips_and_asks`.)
- A carousel edit on a kit whose carousel is still `pending` or `failed` returns a plain message, not a crash or a half-written slides array. (Task 8 test `edit_carousel_rejects_when_carousel_not_ready`.)
- Two edits racing on the same carousel (chat + manual editor) do not lose one silently: the second sees the first's slides. (Task 8 test `edit_carousel_reads_latest_slides_under_lock`.)
- Retention sweep never deletes a source for an active paid user or a user still in trial, including users with `subscriptions` rows in `past_due`. (Task 2 test `sweep_keeps_past_due_and_trialing`.)
- Old kits with `requested_outputs` null render every output exactly as today. (Task 7 test `kit_panel_null_requested_outputs_shows_all`.)

---

## Stage 1: instrumentation and retention

### Task 1: carousel edit log, updated_at fix, before-snapshots

**Files:**
- Create: `supabase/migrations/20261129_carousel_edits.sql`
- Create: `src/services/image/carousel-edit-log.ts`
- Modify: `src/routes/content-kits.ts` (slide PATCH `:1362`, collection PATCH handler `:1444`, regenerate compose `:1040-1048` and full path `:1145`, resize `:1560`)
- Test: `tests/unit/services/carousel-edit-log.test.ts`, extend `tests/unit/routes/carousel-slides-collection.test.ts`

**Interfaces:**
- Produces: table `carousel_edits(id uuid pk default gen_random_uuid(), carousel_id uuid not null, kit_id uuid not null, user_id uuid not null, edit_type text not null check (edit_type in ('slide_text','slides_replace','slide_add','slide_remove','slide_move','photo_swap','restyle','resize','regenerate','reel')), slide_number int, field text, photo_source text, origin text not null default 'manual' check (origin in ('manual','echo','mcp')), before_slides jsonb not null, created_at timestamptz default now())`, index on `(carousel_id, created_at desc)`; RLS enabled with no public policies. Column `generated_carousels.original_slides jsonb` (set once, on first edit, never overwritten).
- Produces: `logCarouselEdit(input: { carouselId: string; kitId: string; userId: string; editType: CarouselEditType; beforeSlides: unknown[]; slideNumber?: number; field?: string; photoSource?: PhotoSource; origin?: 'manual'|'echo'|'mcp' }): Promise<void>` (never throws; logs on failure), `type PhotoSource = 'profile'|'video_frame'|'ai'|'library'|'upload'|'other'`, `photoSourceFromUrl(url: string | null | undefined): PhotoSource` (bucket rules: `profile-images` profile, `video-snapshots` video_frame, `generated-images` ai, `carousel-backgrounds/library` library, `carousel-backgrounds/uploads` upload, else other), `latestEdit(carouselId: string): Promise<{ id: string; before_slides: unknown[] } | null>`.

- [ ] **Step 1: Write failing tests** in `carousel-edit-log.test.ts`: `photoSourceFromUrl` maps each of the five bucket paths and returns `'other'` for null and an unknown host; `logCarouselEdit` inserts one row with the given fields and sets `original_slides` only when it is null (mock supabase: assert `.update({ original_slides })` called with `.is('original_slides', null)`); `logCarouselEdit` resolves (does not throw) when insert errors.
- [ ] **Step 2: Run** `npx jest tests/unit/services/carousel-edit-log.test.ts` and see it fail (module not found).
- [ ] **Step 3: Write the migration and `carousel-edit-log.ts`.** Apply the migration to staging and prod via direct pg with `supabasePgSsl()`; verify with `select column_name from information_schema.columns where table_name in ('carousel_edits','generated_carousels')`.
- [ ] **Step 4: Wire the routes.** Each write site reads the current `slides` before writing (already loaded in each handler), adds `updated_at: new Date().toISOString()` to slide PATCH updates, and calls `logCarouselEdit` after a successful write with: slide PATCH `slide_text` (or `photo_swap` with `photoSource: photoSourceFromUrl(newBackgroundUrl)` when `backgroundImageUrl` changed); collection PATCH `slides_replace`, or `slide_add`/`slide_remove` when length grew/shrank; compose-only regenerate `restyle`; full regenerate `regenerate` (before the delete, capture slides); resize `resize`.
- [ ] **Step 5: Extend `carousel-slides-collection.test.ts`** with `collection_patch_logs_slide_add_when_length_grows` and `slide_patch_sets_updated_at`. Run `npx jest tests/unit/routes/carousel-slides-collection.test.ts tests/unit/services/carousel-edit-log.test.ts`; expect PASS.
- [ ] **Step 6: Commit** `feat(carousel): log every carousel edit with a before-snapshot; bump updated_at on slide edits`.

### Task 2: keep original videos; retention sweep

**Files:**
- Modify: `src/services/clip-finder/clip-finder-service.ts:1338-1380` (finally block)
- Modify: `src/services/clip-finder/failed-source-sweep.ts` (add sweep), `src/cron/registry.ts:371` (call it in `failed-source-sweep`)
- Modify: `src/services/account/account-deletion-service.ts:261` (delete R2 sources)
- Create: `src/services/clip-finder/source-retention.ts`
- Test: `tests/unit/services/source-retention.test.ts`, extend `tests/unit/services/failed-source-sweep.test.ts`
- FE Modify: privacy policy page (find with `rtk proxy git grep -l -i "privacy policy" origin/develop -- src/app`), add the retention paragraph.

**Interfaces:**
- Produces: `type RetentionDecision = { keep: true } | { keep: false; reason: 'free_plan_30d' | 'cancelled_idle_90d' }`; `decideRetention(input: { now: Date; uploadCreatedAt: Date; plan: 'paid' | 'trial' | 'free'; canceledAt: Date | null; lastSignInAt: Date | null }): RetentionDecision` (pure). Rules: `paid` and `trial` keep. `canceledAt` set, at least 90 days ago, and `lastSignInAt` null or at least 90 days ago: delete (`cancelled_idle_90d`). Every other non-paid case (free, or cancelled but still signing in) follows the free rule: delete 30 days after `uploadCreatedAt` (`free_plan_30d`).
- Produces: `sweepRetainedSources(): Promise<FailedSourceSweepResult>`; scans `video_uploads` with `storage_path not null` and status in (`completed`, `saved`), batches users, resolves plan from `subscriptions` (`active`, `past_due` = paid; `trialing` = trial; else free) and `last_sign_in_at` via `supabase.auth.admin.getUserById`, deletes the R2 object with the same `deleteObject` import as the finally block, then sets `storage_path: null, retain_until: null`. Paginates with `.range()` (1000-row cap).
- Consumes: nothing from Task 1.

- [ ] **Step 1: Failing tests** in `source-retention.test.ts`: `paid_keeps_forever` (upload 400 days old), `trial_keeps`, `free_deletes_after_30_days` (29 days keep, 31 days delete), `cancelled_idle_90_days_deletes`, `cancelled_but_signed_in_recently_keeps_30d_rule` (canceled 120d ago, signed in 10d ago, upload 10d old: keep), and in `failed-source-sweep.test.ts` `sweep_keeps_past_due_and_trialing` (rows for `past_due` and `trialing` users are not deleted).
- [ ] **Step 2: Run** `npx jest tests/unit/services/source-retention.test.ts tests/unit/services/failed-source-sweep.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** `decideRetention` and `sweepRetainedSources`. In the clip-finder finally block, remove the success-path delete branch only (keep the shutdown/failed retain branch unchanged) and set nothing else. `sweepExpiredLibrarySources` stops reading `retain_until` for expiry; library `saved` rows go through `sweepRetainedSources` instead (spec 8: library follows the active-account rule).
- [ ] **Step 4: Account deletion** deletes every `video_uploads.storage_path` R2 object for the user before rows are removed (best effort, logged). Add test `delete_account_removes_r2_sources` to the existing account deletion test file (find with `ls tests/unit/services | grep -i account`).
- [ ] **Step 5: Run** the three test files; expect PASS. Run `npm run build`; expect exit 0.
- [ ] **Step 6: FE privacy text:** "We keep the original videos you upload so you can re-edit your clips. We delete an original when you delete that video or your account. On the free plan, originals are kept for 30 days. If you cancel and stop using EchoMe, we delete your originals after 90 days." Commit both repos: `feat(retention): keep originals while the account is active; sweep free and cancelled-idle sources`.

## Stage 2: output choice

### Task 3: requested outputs model

**Files:**
- Create: `src/services/content-generation/requested-outputs.ts`
- Create: `supabase/migrations/20261129_kit_requested_outputs.sql` (`alter table content_kits add column requested_outputs text[]`)
- Modify: `src/services/content-generation/generation-request-service.ts` (`CreateGenerationInput` gets `requestedOutputs?: RequestedOutput[]`; the `content_kits` insert writes it; the carousel trigger at `:421` also fires when `requestedOutputs` includes `'carousel'`)
- Modify: `src/routes/content-generation.ts:108` (schema gets optional `requested_outputs`)
- Test: `tests/unit/services/requested-outputs.test.ts`

**Interfaces:**
- Produces: `export const REQUESTED_OUTPUTS = ['clips','posts','carousel','blog','reel'] as const; export type RequestedOutput = typeof REQUESTED_OUTPUTS[number];`
- Produces: `planOutputs(input: { outputs?: RequestedOutput[]; platforms?: Platform[]; source: 'video' | 'text' | 'url' }): { platforms: Platform[]; wantsClips: boolean; generateWritten: boolean; requestedOutputs: RequestedOutput[] | null }`. Rules: `outputs` absent: video gives `{ wantsClips: true, generateWritten: false, platforms: [], requestedOutputs: ['clips'] }`; text/url gives today's `DEFAULT_KIT_PLATFORMS`, `requestedOutputs: null`. `posts` uses `platforms` if given else `DEFAULT_KIT_PLATFORMS` minus `blog`. `carousel` adds `instagram` to platforms (carousel is derived from it). `blog` adds `blog`. `reel` sets nothing here beyond being recorded (reel generation keeps its current trigger). `generateWritten` is true when platforms is non-empty. Platforms are de-duplicated.
- Produces: `visibleOutputs(requested: RequestedOutput[] | null): { posts: boolean; carousel: boolean; blog: boolean; clips: boolean; reel: boolean }` (null gives all true). Instagram post text is hidden when `carousel` is requested without `posts`.

- [ ] **Step 1: Failing tests:** `outputs_absent_video_defaults_to_clips` , `outputs_absent_text_uses_default_platforms`, `carousel_only_maps_to_instagram`, `blog_only_maps_to_blog`, `posts_and_blog_dedupes`, `visible_null_shows_all`, `carousel_only_hides_instagram_post`.
- [ ] **Step 2: Run** `npx jest tests/unit/services/requested-outputs.test.ts`; FAIL.
- [ ] **Step 3: Implement**, apply the migration to both envs and verify the column.
- [ ] **Step 4: Run** tests; PASS. `npm run build`; exit 0.
- [ ] **Step 5: Commit** `feat(outputs): requested outputs model and kit column`.

### Task 4: tools accept outputs (Echo + MCP)

**Files:**
- Modify: `src/services/mcp/write-tools.ts:199` (`create_kit_from_text`) and `create_kit_from_url` (same file, after `:250`)
- Modify: `src/services/mcp/clip-tools.ts:44-100` (`make_clips_from_video`: replace hardcoded `generateContent: true`)
- Modify: `src/routes/clips.ts:107` and `:1152-1160` (accept `REQUESTED_OUTPUTS` values; keep `'written'` as an alias for `['posts','blog']` style written output)
- Modify: `src/services/clip-finder/types.ts:328` (`ClipJobConfig.requestedOutputs?: RequestedOutput[]`), passed to kit creation in the clip pipeline (`createContentKit` `:3410`)
- Test: extend `tests/unit/mcp/write-tools.test.ts`, `tests/unit/mcp/clip-tools.test.ts`

**Interfaces:**
- Consumes: `planOutputs`, `RequestedOutput` (Task 3).
- Produces: each tool's `inputSchema` gains `outputs: z.array(z.enum(REQUESTED_OUTPUTS)).min(1).optional().describe('What the user asked for. Pass exactly what they chose; never add others.')`. Existing `platforms` arg still works and wins for the posts platform list.

- [ ] **Step 1: Failing tests:** `make_clips_outputs_clips_only_skips_written` (asserts `processVideo` called with `generateContent: false`, `requestedOutputs: ['clips']`), `make_clips_without_outputs_keeps_clips_only_default`, `make_clips_with_carousel_generates_instagram`, `create_kit_from_text_blog_only_platforms_blog`, `create_kit_from_text_no_outputs_unchanged`.
- [ ] **Step 2: Run** `npx jest tests/unit/mcp/write-tools.test.ts tests/unit/mcp/clip-tools.test.ts`; FAIL.
- [ ] **Step 3: Implement.** Note: `make_clips_from_video` today always writes posts; after this change a call with no `outputs` gives clips only (spec 5.1 default) and the tool's returned `next` text says "Ask the user whether they also want posts, a carousel or a blog; if yes, call add_outputs_to_kit." Add Echo/MCP tool `add_outputs_to_kit(kitId, outputs)` in `write-tools.ts` that runs `generateContent` for the missing outputs against the kit's source (transcript or input text) and appends `requested_outputs`. Register in `MCP_TOOLS` and `tiers.ts` alongside `create_kit_from_text`.
- [ ] **Step 4: Run** tests; PASS. Add `add_outputs_to_kit_appends_requested_outputs` test first if not yet written.
- [ ] **Step 5: Commit** `feat(outputs): kit and clip tools take outputs; add_outputs_to_kit`.

### Task 5: Echo turn carries the chip selection

**Files:**
- Modify: `src/routes/just-echo.ts:109-112` (`messageBodySchema` gets `outputs: z.array(z.enum(REQUESTED_OUTPUTS)).max(5).optional()`), `:186-191` (pass through)
- Modify: `src/services/echo/conversation-loop.ts:59` (`ConversationTurnParams.outputs?: RequestedOutput[]`), add `outputsLine(outputs)` beside `panelLine` (`:118`) producing `\n\n[outputs selected: clips, blog]`, appended to the user message the same way
- Modify: Echo system prompt (`src/services/echo/loop.ts`, where tool-use rules live): rules below
- Test: `tests/unit/echo/conversation-loop-outputs.test.ts` (or the existing conversation-loop test file)

Prompt rules (exact copy, appended to the tool rules):
```
When the message ends with [outputs selected: ...], pass exactly those values as outputs to the tool that makes the content, and never add others.
When there is no selection and the user gives their own video, make clips only, then ask once: "Want posts, a carousel or a blog from this too?" If they say yes, call add_outputs_to_kit.
When there is no selection and the user gives text, a link or an idea, make a full kit unless they named what they want.
```

- [ ] **Step 1: Failing tests:** `outputs_line_appended_when_present`, `no_outputs_line_when_absent`, `message_schema_rejects_unknown_output`, and `outputs_absent_video_defaults_to_clips_and_asks` (mock the model to call `make_clips_from_video` without outputs; assert the tool received no `outputs` and `planOutputs` returned `generateWritten: false`).
- [ ] **Step 2: Run** them; FAIL. **Step 3: Implement.** **Step 4: Run**; PASS.
- [ ] **Step 5: Commit** `feat(echo): chip selection reaches tools as outputs`.

### Task 6: FE output chips in the Echo box

**Files:**
- Create: `src/components/just-echo/OutputChips.tsx`, `src/lib/just-echo/infer-outputs.ts`
- Modify: `src/components/just-echo/EchoBox.tsx:11,31-34` (`onSend: (text: string, outputs?: RequestedOutput[]) => void`), `Stage.tsx:56`, `JustEchoApp.tsx:119`, `src/hooks/just-echo/useConversation.ts:166`, `src/lib/just-echo-client.ts:210-226` (`streamTurn(conversationId, message, panel, signal, outputs?)`, body includes `outputs` only when non-empty)
- Test: `src/lib/just-echo/infer-outputs.test.ts`, `src/components/just-echo/OutputChips.test.tsx`, extend `EchoBox.test.tsx`

**Interfaces:**
- Produces: `type RequestedOutput = 'clips'|'posts'|'carousel'|'blog'|'reel'` (FE copy in `just-echo-client.ts`); `inferOutputs(text: string): RequestedOutput[]` (word-boundary, case-insensitive: `clip|clips|cut` clips; `post|posts|linkedin|instagram post|tweet|caption` posts; `carousel|slides` carousel; `blog|article|seo` blog; `reel` reel; `full kit|everything|kit` all five except reel; returns `[]` when nothing matches).
- Chips: Clips, Posts, Carousel, Blog, Reel; labels exactly these. While the user has not tapped a chip, selection follows `inferOutputs(text)` live; once tapped, manual selection wins until send; selection resets after send. Nothing selected sends no `outputs`.

- [ ] **Step 1: Failing tests:** `infer_clips_from_make_clips`, `infer_blog_from_article`, `infer_full_kit_all_but_reel`, `infer_none_returns_empty`; `chips_follow_typing_until_tapped`, `tapped_chip_overrides_inference`, `send_passes_outputs_and_resets`, `no_selection_sends_without_outputs`.
- [ ] **Step 2: Run** `npx vitest run src/lib/just-echo src/components/just-echo`; FAIL. **Step 3: Implement** (style with existing `je-` tokens; chips are buttons with `aria-pressed`). **Step 4: Run**; PASS. `npm run build`; exit 0.
- [ ] **Step 5: Commit** `feat(just-echo): output chips in the Echo box`.

### Task 7: real panels for kit, carousel and clips

**Files:**
- Modify: `src/components/just-echo/panel/PanelHost.tsx` (switch on `target.kind`: `kit`, `carousel`, `clips`; other kinds keep the current placeholder)
- Create: `src/components/just-echo/panel/KitPanel.tsx`, `CarouselPanel.tsx`, `ClipsPanel.tsx`
- Reuse, do not fork: `src/components/content-kit/OutputCard.tsx`, the carousel preview used by `ContentKitDetailContent.tsx`, and the clip list used on the classic clips page (find with `rtk proxy git grep -l "video_clips\|ClipCard" origin/develop -- src/components`)
- BE: ensure the kit fetch the panel uses returns `requested_outputs` (`content-kits.ts` GET `/:id` select list)
- Test: `src/components/just-echo/panel/KitPanel.test.tsx`, `CarouselPanel.test.tsx`

**Interfaces:**
- Consumes: `visibleOutputs` rules (FE port in `src/lib/just-echo/visible-outputs.ts`, same rules as Task 3).
- Produces: panels refetch when a `tool_done` event for their kit arrives (the thread already receives it; pass a `refreshKey` prop from `JustEchoApp`).

- [ ] **Step 1: Failing tests:** `kit_panel_null_requested_outputs_shows_all`, `kit_panel_blog_only_shows_blog_card_only`, `kit_panel_carousel_only_hides_instagram_post`, `carousel_panel_renders_slides_in_order`, `carousel_panel_refetches_on_refresh_key_change`.
- [ ] **Step 2: Run**; FAIL. **Step 3: Implement.** Keep "Open full page" as a secondary action. **Step 4: Run**; PASS; `npm run build`.
- [ ] **Step 5: Commit** `feat(just-echo): kit, carousel and clips panels`.

## Stage 3: carousel chat editing

### Task 8: `edit_carousel` tool

**Files:**
- Create: `src/services/echo/tools/carousel-edit.ts`
- Create: `src/services/image/carousel-edit-service.ts` (extract the write logic the routes use so tools and routes share it)
- Modify: `src/routes/content-kits.ts` handlers to call the extracted service (behaviour unchanged; existing route tests must still pass)
- Modify: `src/services/mcp/tools.ts:160` (register), `src/services/mcp/tiers.ts`, `src/services/echo/panel-targets.ts` (`edit_carousel`, `list_carousel_photos` map to `{ kind: 'carousel', id: kitId }`)
- Test: `tests/unit/echo/carousel-edit.test.ts`

**Interfaces:**
- Consumes: `logCarouselEdit`, `latestEdit`, `photoSourceFromUrl` (Task 1); `normalizeSlides`, `validateSlideCount`, `makeBlankSlide`, `MIN_SLIDES`, `MAX_SLIDES` (`src/services/image/carousel-slide-ops.ts`).
- Produces (service): `applyCarouselOps(input: { userId: string; kitId: string; ops: CarouselOp[]; origin: 'echo'|'mcp'|'manual' }): Promise<{ slides: GeneratedSlide[]; changed: number[] }>` where
  `type CarouselOp = { op: 'set_slide_text'; slide: number; text: { heading?: string; body?: string } } | { op: 'rewrite_slide'; slide: number; instruction: string } | { op: 'add_slide'; after: number; instruction: string } | { op: 'remove_slide'; slide: number } | { op: 'move_slide'; from: number; to: number } | { op: 'swap_photo'; slide: number | 'all'; url: string } | { op: 'restyle'; preset: string } | { op: 'resize'; format: string } | { op: 'undo' }`.
  Slide numbers are 1-based. Text ops never change design fields; `restyle` never changes text. `rewrite_slide` and `add_slide` write in the user's voice via the voice brief and `generateText` with `MODELS.TEXT_LIGHT`, then `finalizeUserText`. `undo` restores `before_slides` of `latestEdit` and logs its own row. All ops for one call run under the existing per-kit regenerate lock and re-read slides inside it.
- Produces (tools): `edit_carousel({ kitId, ops })` riskTier `auto`, receipt `{ verb: 'EDITED', label: 'carousel' }`; `list_carousel_photos({ kitId, slide? })` returns up to 8 candidates `{ url, source: PhotoSource }` from the user's profile images, video snapshots of the kit's source, and the EchoMe library, in that order.
- Tool description must tell the model: the user's words map to ops; "different photo" with no detail means call `list_carousel_photos` and offer 3-4; never call `restyle` unless the user asked about style or look.

- [ ] **Step 1: Failing tests:** `set_slide_text_keeps_design_fields`, `restyle_keeps_text`, `remove_slide_refuses_below_min` (3 slides), `add_slide_refuses_above_max` (20), `move_slide_reorders_1_based`, `undo_restores_previous_slides`, `edit_carousel_rejects_when_carousel_not_ready` (status pending, failed), `edit_carousel_reads_latest_slides_under_lock`, `each_op_logs_one_edit_row_with_origin_echo`.
- [ ] **Step 2: Run** `npx jest tests/unit/echo/carousel-edit.test.ts`; FAIL.
- [ ] **Step 3: Extract** `carousel-edit-service.ts` from the routes; run `npx jest tests/unit/routes` and expect the existing carousel route tests to PASS unchanged.
- [ ] **Step 4: Implement** ops and tools; run the new tests; PASS. `npm run build`.
- [ ] **Step 5: Commit** `feat(echo): edit carousels in chat (edit_carousel, list_carousel_photos) + MCP`.

## Stage 4: search-ready blog

### Task 9: SEO fields and structured data

**Files:**
- Modify: `src/services/generation/blog-planner.ts:24-29` (`BlogPlan` gains `seo: BlogSeo`), planner prompt and validation
- Create: `src/services/generation/blog-seo.ts`
- Create: `supabase/migrations/20261129_kit_blog_seo.sql` (`alter table content_kits add column blog_seo jsonb`)
- Modify: `src/services/content-generation/generation-request-service.ts:562-568` (`blogPlanFields` writes `blog_seo`)
- Test: `tests/unit/generation/blog-seo.test.ts`

**Interfaces:**
- Produces: `interface BlogSeo { seoTitle: string; metaDescription: string; slug: string; primaryKeyword: string; relatedKeywords: string[]; imageAlt: string }`. Rules: `seoTitle` 60 chars or fewer; `metaDescription` = plan `description` trimmed to 155 or fewer at a word boundary; `slug` lowercase ASCII kebab, 75 chars or fewer, no stop-word-only slug; `relatedKeywords` 2-4; `imageAlt` 125 or fewer.
- Produces: `normalizeBlogSeo(raw: unknown, fallback: { title: string; description: string }): BlogSeo` (repairs or derives any missing/invalid field, never throws); `slugify(text: string): string`; `buildBlogJsonLd(input: { headline: string; description: string; authorName: string; datePublished: string; imageUrl?: string; faqs: BlogAtoms['faqs'] }): { article: object; faqPage: object | null }` (Article always; FAQPage only when faqs non-empty, with text identical to the visible FAQ).

- [ ] **Step 1: Failing tests:** `seo_title_truncated_to_60_at_word`, `meta_description_155_from_description`, `slugify_strips_accents_and_symbols`, `normalize_derives_missing_fields_from_fallback`, `related_keywords_clamped_2_to_4`, `jsonld_article_always_faq_only_with_faqs`, `jsonld_faq_text_matches_atoms`.
- [ ] **Step 2: Run**; FAIL. **Step 3: Implement**; extend the planner prompt to return `seo` and pass it through `normalizeBlogSeo`. Apply migration both envs. **Step 4: Run**; PASS.
- [ ] **Step 5: Commit** `feat(blog): SEO title, description, slug, keywords, alt text, Article/FAQ JSON-LD`.

### Task 10: blog package download

**Files:**
- Create: `src/services/blog/blog-package.ts`
- Modify: `src/routes/content-kits.ts` (add `GET /:id/blog-package`, authenticated, owner only)
- Modify: `src/services/mcp/write-tools.ts` (tool `export_blog_package({ kitId })` returns a short-lived signed URL to the ZIP stored in R2), `tiers.ts`
- Add deps: `npm i jszip docx`
- Test: `tests/unit/blog/blog-package.test.ts`

**Interfaces:**
- Consumes: `BlogSeo`, `buildBlogJsonLd` (Task 9); `renderAtomsMarkdown` (`blog-atoms-renderer.ts:11`).
- Produces: `buildBlogPackage(kit: { id: string; title: string; content_blog: string; blog_seo: BlogSeo | null; header_image_url?: string | null }, author: { name: string }): Promise<Buffer>` (ZIP). Contents, exact names: `post.html` (body fragment, no inline styles), `post.md`, `post.docx`, `images/<slug>.jpg` (when a header image exists), `seo-sheet.csv` (columns `field,value,where_to_paste_wordpress,where_to_paste_wix,where_to_paste_squarespace`; rows seo title, meta description, slug, primary keyword, image alt text), `schema.json` (`{ article, faqPage }`), `HOW-TO.html` (printable steps for WordPress, Wix, Squarespace using each platform's field names), `CHECKLIST.txt` (add internal links; add your author bio and a real photo; check every fact and number).
- Plan decision: the spec's "how-to PDF" ships as `HOW-TO.html` (opens in any browser, prints to PDF) to avoid adding a headless browser to the image. Flag in the PR.

- [ ] **Step 1: Failing tests:** `package_contains_all_named_files`, `seo_sheet_has_five_rows`, `schema_json_matches_build_jsonld`, `no_image_folder_when_no_header_image`, `route_404_for_other_users_kit`.
- [ ] **Step 2: Run**; FAIL. **Step 3: Implement.** **Step 4: Run**; PASS; `npm run build`.
- [ ] **Step 5: Commit** `feat(blog): downloadable search-ready blog package + export_blog_package MCP`.

### Task 11: FE rename and blog view

**Files (FE):**
- Modify display copy only (keep component filenames to limit churn): `src/app/app/library/[id]/ContentKitDetailContent.tsx:28,94,677-684,812-815`, `src/components/content-kit/SubstackEditorModal.tsx:11,52,234,323`, `src/components/content-kit/OutputCard.tsx:26,40,139`, `src/lib/clipboard.ts:2`, `src/app/guides/content-kits/page.tsx:73-83`, `src/app/guides/getting-started/page.tsx:90`
- Leave unchanged: `src/components/blog-import-modal.tsx:194` (Substack as an import source is correct), `src/app/blog/office-hours-2026-10-21/page.tsx:46` (historical post), `src/app/article/page.tsx:23` (check context; change only if it names our output)
- Modify: `SubstackEditorModal.tsx` adds an "SEO" section showing each `blog_seo` field with a copy button, the JSON-LD with a copy button, and a "Download blog package" button calling `GET /api/content-kits/:id/blog-package`
- Test: `src/components/content-kit/SubstackEditorModal.test.tsx`

Copy (exact): title "Search-ready blog"; subline "Written to get found on Google and in AI answers (SEO, AEO, GEO)"; button "Download blog package"; empty state for old kits with no `blog_seo`: "SEO details are added to new blogs. Regenerate this one to get them."

- [ ] **Step 1: Failing tests:** `modal_title_is_search_ready_blog`, `seo_fields_render_with_copy_buttons`, `old_kit_without_seo_shows_regenerate_hint`, `download_button_calls_package_route`, plus `rtk proxy git grep -n -i "substack" -- src | grep -v blog-import-modal | grep -v office-hours` returns only intentional matches (record them in the PR).
- [ ] **Step 2: Run** `npx vitest run src/components/content-kit`; FAIL. **Step 3: Implement.** **Step 4: Run**; PASS; `npm run build`.
- [ ] **Step 5: Commit** `feat(blog): Search-ready blog label, SEO panel, package download`.

## Release

### Task 12: ship stages 1-4 and roll the shell to everyone

- [ ] **Step 1:** Open BE and FE PRs into `develop`; CI green (Build, Test & Lint, Claude review). Merge with merge commits.
- [ ] **Step 2:** Staging smoke (`echo-smoke-admin@tryechome.com`): "make clips only from <staging test upload>" gives clips and the one extras question, no posts; "just a carousel about open houses" gives a kit whose panel shows only the carousel; "change slide 2 to say X" then "undo" restores; "different photo on slide 1" offers candidates; "blog about first-time buyers" shows SEO fields and the package downloads and unzips with all named files. Check `carousel_edits` rows exist for each edit with `origin='echo'`.
- [ ] **Step 3:** Retention: on staging, run `sweepRetainedSources` once via `railway run --service echome-backend --environment staging -- npx tsx -e "import('./src/services/clip-finder/failed-source-sweep').then(m=>m.sweepRetainedSources()).then(console.log)"`; confirm only free/cancelled-idle rows were cleared.
- [ ] **Step 4:** Founder click-through on staging, then release PRs `develop` to `main` (merge commits, `--admin`), check prod health and Vercel.
- [ ] **Step 5:** Roll the shell to everyone: `railway variables --service echome-backend --environment production --set 'JUST_ECHO_USERS=*' --skip-deploys`, then redeploy. Verify `/api/echo/access` returns `justEcho: true` for a normal account and that the classic escape link still works. Rollback is setting the variable back to the previous allowlist.
- [ ] **Step 6:** Update memory (`project_output_choice_chat_editing.md`, `session_last.md`) with PR numbers and merge SHAs.
