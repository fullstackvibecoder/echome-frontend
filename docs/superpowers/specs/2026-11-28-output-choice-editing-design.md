# Design: output choice, chat iteration, chat video editing, carousel editing, search-ready blog

Date: 2026-11-28. Status: APPROVED by founder 2026-11-28 ("agree with all your recommendations, let's do this"). Builds on the Just Echo redesign (`2026-11-27-just-echo-redesign-design.md`); file:line facts live in `2026-11-28-output-choice-editing-research.md` (same folder) and are not repeated here.

## 1. Intent

EchoMe today has one shape: you give it something, it gives you a whole kit, and the first result is what you get. Before the founder moves past the TLL audience into paid ads, the product has to show what it can actually do:

- **The user picks what they want back.** A full kit, only clips from a raw video, only a carousel, only a blog, or any mix.
- **Nothing is final on the first shot.** Every output can be reworked by talking to Echo, and small fixes stay manual (text edits, trim).
- **Video becomes a real editor, driven by chat**, in the spirit of Descript: find a better moment, shorter, start on the hook, rewrite a caption, change the caption style, reframe, add b-roll or music, clean up the voice.
- **The blog becomes a search-ready blog** that we market with the words people are buying on (AEO, SEO, GEO, "get found") and that genuinely earns those words.

Success: a new user from an ad can say "just clips from this video" or "just a carousel about X", get it, change it in two or three sentences, and post it, without learning the classic UI.

## 2. Goals, non-goals, anti-goals

Goals
- G1. Per-request output choice, by typing it or by one tap.
- G2. Chat iteration on every output type: posts, clips, carousel, blog, reel.
- G3. Confirm-the-moments step before clips render: ON by default, switchable off in settings and per request.
- G4. Self-built clip editing engine that re-renders from the original video.
- G5. Carousel editing in chat (rewrite a slide, add/remove/reorder, swap photo, restyle).
- G6. Search-ready blog: SEO fields, structured data, downloadable package, direct publish to WordPress and Wix.
- G7. MCP parity: every new Echo tool ships its MCP tool (standing rule).
- G8. First release carries as much of this as possible (founder, 11-28).

Non-goals
- A timeline/multitrack editor UI. Chat plus today's manual controls (trim, caption text, position) is the surface.
- Using Descript or any third-party editor UI (ruled out 11-28 on terms and export model).
- Connectors for Squarespace, Substack, LinkedIn articles, Medium, or real-estate site builders (no publishing APIs; package covers them).
- Charging for edits or re-renders (founder: only the original upload's minutes count, for now).

Anti-goals (failure even if it technically works)
- Echo produces a full kit when the user asked for one thing.
- An edit silently changes something the user didn't ask to change (a caption edit re-picks the moments; a slide rewrite restyles the deck).
- A user loses a manual edit because a chat edit re-rendered over it.
- Marketing promises something the output doesn't do (for example FAQ rich results, which Google stopped showing in May 2026).
- Any edit path breaks the download, extraction or production pipelines.
- Copyright claims on users' posts from music we supplied.

## 3. Constraints

- Railway 1000-pid cap: every new ffmpeg call goes through `withThreadLimits`; render concurrency stays bounded (`CLIP_CONCURRENCY`).
- Deploys kill in-flight processing: anything that waits (the confirm step) must be a persisted state, not a held promise.
- Never await external work in HTTP handlers (sync-poll pattern); renders are background jobs settled through `conversation-jobs`.
- Models via `MODELS.X` only; LLM calls via `callClaude()`.
- Railway runs no migrations: columns are applied and verified in both envs before merge.
- Sensitive paths (auth, stripe, middleware, email, webhooks) are not modified without explicit founder sign-off.
- Release policy: develop to staging to main, merge commits, release merges `--admin`.
- Mobile is a web companion: mobile gets read/approve parity later, not the editor.
- Music: only tracks licensed for end users posting on their own accounts (YouTube, Instagram, TikTok, Facebook, LinkedIn).

## 4. Approaches considered

**Editing engine (the big choice; founder picked option 3 on 11-28)**
1. Patch the cropped master (extend today's shrink-only trim). Cheap, but can never extend past the AI cut, re-crop, or pick a different moment, because the raw source is deleted on success. Rejected.
2. Descript API. Real export exists now, but terms 8.3 need written consent, tokens are personal Drive-scoped, and the user leaves EchoMe. Rejected.
3. **Self-built, recipe-based re-render from the retained original** + buy voice cleanup and licensed music. Chosen. Each clip becomes a recipe (ranges, crop, captions, overlays, audio) rendered from the original; every chat or manual edit changes the recipe, never the pixels directly.

**How chat edits are interpreted**
- A. Model writes ffmpeg commands. Rejected (unsafe, unreviewable, breaks the pid cap).
- B. **Model maps the instruction to a fixed set of typed recipe operations** using the transcript with word timings. Chosen: validated, undoable, testable, and the same ops back the manual UI.

**Output choice surface**
- Echo infers only / toggles only / **both** (chosen: Echo infers from the message, quick chips in the box confirm or change it in one tap; founder said users state intent up front and Echo follows).

## 5. The design

### 5.1 Output choice

- One request-level field `outputs`: any of `clips`, `posts` (with `platforms`), `carousel`, `blog`, `reel`. Accepted by `/api/generate`, `/api/generate/from-url`, `/clips/:id/process`, and every Echo/MCP tool that creates content. Extends today's `outputs: ['clips'|'written']` and `generateContent` flag rather than replacing them.
- Defaults when the user says nothing: a video of the user talking defaults to `clips` and Echo asks once "want posts, a carousel or a blog with these?"; text/URL/idea defaults to today's kit platforms. Echo never silently adds outputs the user excluded.
- **Carousel-only and blog-only become real paths.** Today a carousel only comes from the Instagram post and the blog only inside a kit. Both get their own generation entry that still runs voice + KB context (the "voice + KB everywhere" guards apply).
- Echo box: a row of output chips under the input (Clips, Posts, Carousel, Blog, Reel). Echo pre-selects from the message as the user types; a tap toggles. Sent with the message as `outputs`.
- Kit record keeps a `requested_outputs` column so panels show only what was asked for, and "add a blog to this" later appends to the same kit.

### 5.2 Original video retention (founder 11-28)

- Stop deleting the raw source on success. Keep it while the account is active.
- Delete when the user deletes that video, closes the account, or 90 days after a cancelled account goes unused. A nightly sweep enforces this, reusing the failed-source sweep pattern.
- Privacy policy and the CASA pack state the rule.
- Cost is not a factor (about $3.60/month for every source ever, 09-24 census; zero egress on R2).
- Existing clips whose source is already gone: editing is limited to what works on the master (today's trim, captions); Echo says so plainly and offers "re-upload the original to unlock full editing".

### 5.3 Confirm the moments (ON by default)

- After moments are picked and before rendering, the job stops in a persisted status `awaiting_confirmation` with the proposed moments saved (start/end, transcript text, why it was picked, hook line).
- Echo posts a moments panel: each moment as a card with its transcript snippet and a short preview from the original (a cheap low-res preview, not a full render). User can keep, drop, nudge ("start two sentences earlier"), or ask for more ("find one about pricing"). Then "Make these".
- Setting: "Show me the moments before you make clips" (default on), plus a per-request override ("just make them"). MCP: the tool returns the moments and a confirmation step, same two-call pattern as posting.
- If the user leaves, the job waits. EchoMe emails "your moments are ready to pick" once (via the existing kit-ready email path), and the job stays resumable from the panel. No auto-render on timeout (my call: auto-rendering would bill and produce what they didn't confirm; revisit if many jobs sit unconfirmed).
- Minutes are charged once, at upload, as today.

### 5.4 Clip recipe and chat editing

Each clip gets a versioned recipe:
- `ranges`: one or more source ranges (allows "cut the middle sentence", multi-range).
- `crop`: auto (face/speaker tracking, as today) or a manual center/keyframes.
- `captions`: preset, position, size, per-segment text overrides (existing `caption_config` fields move here).
- `overlays`: b-roll inserts (time, source, duration), text callouts.
- `audio`: voice cleanup on/off, music track + volume + ducking, filler removal (existing auto-clean).
- `format`: aspect ratio / export target.

Typed operations (the only things chat or UI can do): `set_ranges`, `extend`, `shrink`, `find_moment(query)`, `cut_span`, `set_crop`, `reset_crop`, `set_caption_style`, `edit_caption_text`, `move_captions`, `add_broll`, `remove_broll`, `set_music`, `remove_music`, `set_voice_cleanup`, `set_format`, `undo`, `revert_to_version`.

- Echo tool `edit_clip(clipId, instruction)`: Claude reads the clip's transcript with word timings plus the recipe, returns a list of ops; the server validates them (ranges inside the source, durations within platform limits) and renders a new version in the background. Panel shows before/after; one tap to undo.
- **Manual edits are recipe ops too**, so a later chat edit applies on top and never wipes them (anti-goal). Today's shrink-only trim becomes `shrink`; the trim UI gains extend handles once the source is retained.
- Render pipeline: one renderer that takes a recipe and the original, reusing today's cut/normalize/crop/caption/auto-clean steps. Caption burn-in stays at export as today. Each version is a row with its recipe and output URL; keep the last 10 versions per clip (my call).
- B-roll sources, in order: frames/segments from the user's own videos (`broll-extraction`), the user's library, then AI b-roll via the existing Kling route. No stock library in v1 (my call; add one only if users ask).
- Voice cleanup: Cleanvoice Studio Sound API, async, after a 10-clip bake-off on real car/phone clips against ElevenLabs Voice Isolator. Commercial-use terms confirmed in writing before launch. DeepFilterNet in-container stays as the no-vendor fallback.
- Music: Epidemic Sound Partner API with per-user channel safelisting. Starts on the free developer tier; paid tier and the Partner API Services Agreement need a legal read before users can publish with it. Fallback Storyblocks. Existing `music_tracks` table and reel music picker get backed by it.
- "Find a better moment" works on the whole original transcript, not just around the current clip.

### 5.5 Carousel editing in chat

- Echo tool `edit_carousel(kitId, instruction)` mapping to typed ops over the existing endpoints: `rewrite_slide(n, instruction)`, `set_slide_text(n, text)`, `add_slide(after, instruction)`, `remove_slide(n)`, `move_slide(from, to)`, `swap_photo(n, source)`, `restyle(preset)`, `resize(format)`, `regenerate(instruction)`.
- Photo swap sources, in the order users already use them (prod data 11-28): their profile photos, frames from their videos, AI-generated, the EchoMe library, their own upload. Echo shows 3-4 candidates in the panel when the request is vague ("a different photo").
- Founder priority: photo swap and copy edits first-class; the data shows regenerate/restyle is the most-used edit today (113 of 1,666 carousels, a floor).
- Edits only touch what was asked: a slide rewrite keeps the design; a restyle keeps the words.
- Add `carousel_edits` logging (kit, user, type, slide, field, source, time), bump `updated_at` on slide edits, and keep the original slides so we can measure what people change. This ships first so the data accrues during the build.

### 5.6 Search-ready blog

Naming and copy (founder: use the hot terms, back them up)
- Product label: **"Search-ready blog"** with the line "Written to get found on Google and in AI answers (SEO, AEO, GEO)". Replaces "Substack" everywhere in the FE (kit card, editor modal title, guides) and in Echo's language. Final wording gets a founder read before release (my proposal).
- Marketing never promises FAQ rich results or rankings. It promises what the output contains.

Output (extends the existing blog planner, which already writes a direct answer, conclusion-first description, question-shaped sections, self-contained FAQs, defined terms and real sources)
- New fields: SEO title (60 chars or fewer), meta description (155 or fewer, from the existing description), URL slug, primary keyword and 2-4 related phrases, header image alt text, author line.
- Structured data: Article JSON-LD always; FAQPage JSON-LD optional and matching the visible FAQ.
- The blog keeps chat iteration via `regenerate_output` / `update_kit_content`, plus targeted ops ("make the intro shorter", "add a section on X", "change the keyword to Y").

Delivery
- Download package (ZIP): `post.html` (clean fragment), `post.md`, `post.docx`, `images/` with descriptive names and alt text, an SEO sheet (title, description, slug, alt text, keyword, with where to paste it in WordPress, Wix and Squarespace), `schema.json`, a short how-to PDF, and a pre-publish checklist (internal links, author bio and real photo, fact check).
- Direct publish, built in this order:
  1. WordPress self-hosted via Application Passwords (no app review). Draft by default, publish on confirm. SEO fields via Yoast or Rank Math meta when present; JSON-LD only when the account can post it.
  2. Wix via a Wix app (OAuth, blog scope), with an HTML-to-Ricos converter; draft then publish. Needs Wix app review, so it may land after WordPress.
  Publishing uses the same two-call confirm as posting. Credentials stored like other connected accounts.
- Webflow, HubSpot, Ghost only on customer demand. Squarespace, Substack, LinkedIn articles, Medium, and real-estate site builders get the package; ask Lofty, BoldTrail and Real Geeks for partner API access.

### 5.7 Billing and cost watch

- Only the original upload's minutes count (founder). Edits, re-renders, previews and the confirm step are free.
- Every render, voice-cleanup call and music license logs to `api_usage` with the user, so a weekly view shows edit cost per user. Revisit if edit cost per active user passes a threshold the founder sets (proposed: flag at $2/user/month).
- Fair-use guard (my call): cap re-renders at 30 per clip per day to stop loops; Echo explains when hit.

### 5.8 MCP parity

New tools: `edit_clip`, `confirm_moments`, `edit_carousel`, `export_blog_package`, `publish_blog`, plus an `outputs` argument on `make_clips_from_video`, `create_kit_from_text`, `create_kit_from_url` (today `make_clips_from_video` hardcodes `generateContent: true`).

## 6. Build order inside the one release

Founder wants as much as possible in the first release; these are internal stages, each shippable behind flags, all released together unless one slips:

1. Instrumentation + retention: `carousel_edits`, `updated_at` fix, stop deleting originals, retention sweep, policy text.
2. Output choice: `outputs` field end to end, carousel-only and blog-only paths, Echo chips, MCP args.
3. Carousel chat editing (`edit_carousel` over existing endpoints).
4. Search-ready blog: new fields, JSON-LD, rename, package ZIP.
5. Clip recipe + renderer from original, `edit_clip` with range/crop/caption ops, extend handles.
6. Confirm the moments.
7. Audio and overlays: voice cleanup (after bake-off), b-roll ops, music (after legal read).
8. WordPress publish, then Wix publish.

Stages 7 and 8 have outside dependencies (vendor terms, Epidemic contract, Wix review). If those aren't cleared, the release ships 1-6 plus whatever of 7-8 is ready, and the rest follows.

## 7. Left to the builder

- Exact schema for recipes and versions; whether captions config migrates into the recipe or is referenced.
- Preview format for moment cards (low-res proxy vs poster frames).
- The op-mapping prompt and its eval set (target: correct op list on a 40-instruction test set before launch).
- HTML-to-Ricos converter approach.
- How to detect Yoast vs Rank Math on a WordPress site.

## 8. Calls made after the builder check (Claude's, founder can override)

- Retention scope: applies to every clip-job source, uploads and links alike (links are the user's own videos per the 09-25 ruling). Library items saved with `retain_until` follow the same active-account rule instead of their own expiry. Failed-upload sweep unchanged.
- Scheduled and posted clips are locked to the render they were scheduled with. An edit makes a new version; Echo asks "update the scheduled post too?" and only swaps on yes.
- Inputs for carousel-only and blog-only: idea text, URL, or video. From a video they still transcribe (no clip render) and the upload's minutes count once, as for clips.
- Music ships only with properly licensed tracks. If the Epidemic contract isn't cleared, `set_music` stays off; no stopgap library.
- Op mapping: the eval set gates turning `edit_clip` on for users, not the release. Anything Echo can't map gets a plain "I can't do that yet, here's what I can do" reply.
- Blog connector credentials (WordPress app passwords, Wix tokens) live in a new encrypted table of our own, not Outstand; it is a new route, not a change to existing sensitive paths.

## 9. Founder rulings (2026-11-28, approved with the design)

1. Surface: the new features live in the Just Echo shell, and this release rolls the shell out to everyone (retire the `JUST_ECHO_USERS` allowlist as the gate for prod). Mobile and classic upload keep today's behaviour: render straight away, no moments step (`confirm: false` on those paths).
2. Date: no hard date. Full scope is the target. If time runs short, stages 1-4 (instrumentation and retention, output choice, carousel chat editing, search-ready blog) ship first and video editing follows.
3. Plans: every paid plan gets everything; trials get everything while they last; free-plan users keep originals 30 days and cannot direct-publish to WordPress or Wix. Carousel-only and blog-only requests count as one generation, same as a kit.
4. Wix: approved. Founder creates the Wix developer account and app (founder action); connector credentials stored in our own encrypted table.
