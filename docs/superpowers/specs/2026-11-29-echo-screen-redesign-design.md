# Echo screen redesign (before customers see Just Echo)

Date: 2026-11-29. Status: DRAFT for founder review.
Builds on: `2026-11-27-just-echo-redesign-design.md` (the shell) and `2026-11-28-output-choice-editing-design.md` (output choice and chat editing, stages 1-4 on staging).
Mockups (visual source of truth): https://claude.ai/artifact/Apcpst2gdn4kVzyrgUNkBu, version 8, four screens, all built from one real kit.

## Why

The founder's staging click-through on 11-29 found the new Echo screen "bland and incomplete". It shows the same "Checked kit processing" lines over and over, blank "Ready" tiles, and a one-line "is ready" message. It never says what EchoMe is for. The founder ruled that this must be redesigned before customers see it, so the prod release is held on this work.

The one message the screen must carry, in the founder's words: record a raw video of yourself talking, in the car, getting ready at home, wherever, 5 minutes up to 20 or 30. Drop it in. EchoMe breaks it down into clips and all kinds of content. Repurposing someone else's video is the second line, not the first.

The founder also reviewed Opus Clip on 11-29. Two ideas were adopted:
- **Show a finished example before asking for an upload.** Opus opens new users on demo projects.
- **Give every clip a score and a plain reason, sorted best first.** Opus shows a score out of 100 with graded reasons.

## Goals

1. A brand-new user understands the product from the first screen without reading anything long. That means a headline, one big "drop a video" target, three "where people record" cards, and a real sample kit they can open.
2. A video can be uploaded from inside the Echo screen. This does not exist today: on develop, `EchoBox` takes only text and links.
3. While a kit is being made, one live card shows the progress. Echo stops polling in chat, and the "This needs smaller steps" message never appears after a job has started.
4. A finished kit shows up as a showcase card:
   - clips sorted by score, each with its score and reason
   - a carousel strip
   - a blog card with its search-ready parts
   - previews of the posts
   - "Try saying" suggestions
5. A returning user sees their work up front: Ready-to-post tiles with real pictures, and the week strip.

## Non-goals (this release)

- The Hook, Point and Ending letter grades and the one-tap fix buttons ("Start it at 0:04"). Both are in the mockup, but they need new model output and trim work. Most clips have several source ranges, and the trim route rejects those (`MULTI_RANGE`). Planned as stage 2.
- "Left over from your last video" moments. These are not stored today, because unused candidates are thrown away in `diversity-select.ts`. Planned as stage 2.
- Thumbs up and down that teach Echo what you like. Planned as stage 2.
- Higgsfield imagery. It's a separate experiment later.
- Mobile app changes.

## Anti-goals

- Anything that needs a long explanation on the first screen. If it needs a paragraph, it is wrong.
- Made-up numbers. Every score, reason, count and time shown comes from real data or is left out.
- A sample kit that looks like an ad. It must be a real kit made by EchoMe from a real video, shown exactly as EchoMe made it.

## Constraints

- The copy rules are unchanged:
  - no em dashes
  - no hashtags
  - plain words
  - the light button gets dark text
- Use the shell's approved type (Satoshi, plus DM Mono for machine details) and the tokens in `src/app/just-echo.css`. The mockups used Plus Jakarta Sans only for speed. **Call: keep Satoshi.**
- Model calls go through `callClaude` with `MODELS.X`. No hardcoded models.
- MCP parity: if Echo's tools change behaviour, the MCP tools match.
- Sensitive paths (`src/middleware/`, auth, stripe, email, webhooks) are not touched.
- Railway runs no migrations, and this release adds none in stage 1.

## The four screens

1. **First visit** (the user has no kits):
   - Headline: "Talk for 10 minutes. Get a week of content."
   - A drop target: "Drop a video of you talking. 5 to 30 minutes works best. Phone video is perfect."
   - Three cards: parked between showings, getting ready in the morning, walking out of an appointment.
   - The "See a real one first" sample card, which opens the sample kit.
   - Below that, the link or idea box for repurposing someone else's video or typing an idea.
2. **Coming back:**
   - Greeting plus "What did you talk about today?"
   - A "Drop a video" button and the Echo box with output chips.
   - "Ready to post" tiles with real thumbnails: clip thumbnail, carousel slide 1, or a text tile for a blog.
   - "This week" strip. The existing `HomeSide` stays on the right.
3. **Making it:**
   - Video bubble, then one line from Echo ("I'm turning your 11 minutes into ... You can leave; I'll email you").
   - One progress card:
     - Listened (minutes, words)
     - Finding your best moments
     - Cutting clips: thumbnails appear as each finishes, shimmers for the rest
     - Writing posts, the carousel and the blog
   - A progress bar and a time-left estimate.
   - A "steer it" box.
4. **Done:**
   - Kit card with title, "Schedule it this week" and "Open full kit".
   - Clips best first, with a score badge ("Best one" on the top clip) and the reason line.
   - Carousel strip and blog card.
   - Post previews: LinkedIn, Instagram, email.
   - "Try saying" chips.

## Sample kit

- **Source:** the founder's week 186 market update (YouTube `PEzb2fHTHEc`, 11 minutes). Made on prod 11-29 as kit `56c719dc-7888-4463-9c29-1ecd35472c8d`: 5 clips, 10-slide carousel, 5 written pieces, blog.
- **How it's served:** as a static, read-only snapshot in the frontend (data file plus assets under `public/sample-kit/`), not a live database kit. No backend concept of a public kit exists, and a static snapshot cannot change or leak another account's data. **Call.**
- **Viewing it:** opens in the same panel as a real kit, marked "Sample", with one action: "Make your own" (back to the drop target).
- **Founder decision needed:** using his own face and market report as the sample every new user sees.

## Approaches considered

1. **Restyle the current Just Echo shell and add the missing pieces** (chosen). The shell, conversations, panel and home data already exist on develop. This adds upload, the progress card, the result card, the first-visit screen and the sample, and stops Echo polling. Lowest risk, and it keeps the 11-27 and 11-28 work.
2. **Rebuild the screen from scratch to match the mockups.** Faster to look right, but it throws away the tested shell and its panel, conversation and confirm plumbing.
3. **Point new users at the classic Create page upload flow.** No new upload code, but users leave Echo for an old screen at the most important moment. That's the opposite of the goal.

## Data facts the build relies on

- Clips already store one score and one reason:
  - `video_clips.quality_score` and `selection_reason`
  - returned by `GET /api/clips/:id` as `qualityScore` and `selectionReason`
  - typed in FE `VideoClip`
  - `virality_score` is retired (null)
- On the editor path the reason is the `standalone_check` text, which starts with "Yes, ...". The fix is a backend prompt and mapping change so it reads as a plain sentence.
- Home data `ReadyItem.thumbnailUrl` exists. Kits come back without one, which is why the tiles are blank.
- `EchoClipProgress` already polls upload status every 3 s with a hidden-tab backoff and a give-up timer. The progress card reuses that pattern.
- The Echo loop gives up with "This needs smaller steps" at `MAX_ITERATIONS - 1` (`conversation-loop.ts:259`).
- An upload's R2 source is deleted after a successful run (`clip-finder-service.ts:1349`). Re-clipping an old upload is impossible. YouTube-link sources can be re-run.

## Left to the builder

- Exact component split and file names within `src/components/just-echo/`.
- Whether clip thumbnails stream in during the job or appear together at the end. If clips are inserted in one batch, the card shows shimmers until they all land; that's acceptable.
- Responsive layout below 768 px. Stack everything, sample card under the drop target.
