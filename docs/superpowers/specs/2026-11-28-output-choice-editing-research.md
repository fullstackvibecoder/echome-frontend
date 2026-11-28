# Research notes: output choice, chat iteration, self-built video editing (11-28)

Input for the design doc (not written yet; paused 11-28 to close loose ends). Facts from BE `origin/develop` on 11-28.

## Founder decisions so far (11-28)
- Users choose the output per request: full kit, clips only from raw video, carousel only, blog only, any mix. Not separate modes.
- Every output can be iterated in chat instead of accepting the first shot. Manual edits stay (text edits, trim) for small fixes.
- Clip editing should feel like Descript but chat powered: pick/trim ("better moment", "shorter", "start on the hook", caption rewrite) AND look changes (caption style, framing/crop, b-roll, music, voice cleanup).
- Confirm found moments before rendering: ON by default, user can turn it off.
- Build approach: option 3 = self-built editing engine + buy only voice cleanup (Auphonic / Dolby.io / ElevenLabs class) and a licensed music library. Descript not used (terms 8.3 need written consent; personal Drive-scoped tokens; beta).
- Scope also includes: carousel iteration in chat, blog relaunch with AEO/GEO/SEO wording and output to back it.

## Clip pipeline today (clip-finder-service.ts)
- processVideo :648, runProcessingPipeline :717. Download :872, metadata :887, transcribe+snapshots :903 (diarize), transcript saved :940.
- Moments: Step 4 :951 (status analyzing), identifyClips ~:1010-1024 (editorMode via CLIP_EDITOR). Fallbacks :1027-1075.
- Render: Step 5 :1095, extractAndSaveClips :1109 (def :2236): cut, normalize :2410, speaker tracking / face crop :2431-2720, captions files :2728+, auto-clean ~:3100, upload :3045, thumbnail, video_clips insert ~:3200. CLIP_CONCURRENCY.
- => natural pause point for "confirm moments" is between :1024 and :1095.
- Kit: Step 7 :1151 only if generateContent !== false && !parentKitId. createContentKit :3410 (config.platforms :3479). Then autoCreateFromContentKit B-roll reel :1220.
- maxClips === 0 skips clips (:976). Route POST /clips/:id/process already has `outputs: ['clips'|'written']` (routes/clips.ts:107, handler :1152-1160). MCP make_clips_from_video hardcodes generateContent: true (mcp/clip-tools.ts:96).
- ClipJobConfig (clip-finder/types.ts:328): maxClips, min/maxClipDuration, targetFormat, captionStyle, generateContent, platforms, knowledgeBaseId, focusAreas, brandVoice, normalizeVideo, useFaceCrop, useSpeakerTracking, designPreset, carouselBackground, generateReel, reelTemplate, reelMusicTrackId, parentKitId.

## Source retention
- Successful job deletes raw R2 source in finally :1358-1380 (status completed, not shutting down). So after success only the cropped master remains: no re-crop, no extend, no "different moment".
- Failed: kept; failed-source-sweep cron 05:00 UTC, 7 days (user-terminal codes) / 30 days (system errors); sweepExpiredLibrarySources purges status 'saved' past retain_until.

## video_clips + trim
- Editing columns: start/end_time, source_ranges, duration, crop_method, content_center, face_crop_center, speaker_tracking_*, split_screen_*, caption_style, has_captions, captions_burned_in (false), caption_url, srt_path, exports[], cleaned_url, cleaned_segments, auto_clean_applied, caption_config (JSONB), caption_position, original_start/end_time, trimmed_url, trim_status.
- Trim (clip-trim-service.ts): shrink-only, re-encodes window of master exports[0].url; rejects MULTI_RANGE; reset re-derives from master. Routes POST /:id/clips/:clipId/trim, /trim/reset, GET trim (routes/clips.ts:1529/1608/1679).
- PATCH /:id/clips/:clipId (:1426): title, is_selected, captionStyle, captionPosition, suggestedCaption, caption_config incl. segmentOverrides [{index,text}], captionPositionXY, captionSizeScale.

## Captions
- CAPTION_PRESETS (captioning.ts:84): modern, classic, bold, minimal, highlight, karaoke, underline, word_by_word.
- Not burned into master; burned at export (routes/clips.ts:1828) and by social-posting/clip-finalizer.ts (stylePreset :36, overrides :148-265, part of export cache key).

## Crop
- Face crop default when source wider than target; speaker tracking auto when speakerCount > 1 (:2369). cropWithKeyframes :2465, face crop :2558. clampCropCenterX 0.2-0.8.
- Persisted: crop_method, centers, keyframes; no user override field. Re-crop impossible today (master already cropped, raw deleted).

## B-roll / music
- Clip path never adds b-roll or music. Reels: reel-orchestrator.ts (BeatSync, templates), broll-composer.ts (loop + drawtext + optional music, downloadMusicTrack :693), beat-detection.ts (librosa subprocess).
- music_tracks table (20260209_reel_maker_tables.sql:9): file_url, tempo, beats, genre, mood, license_type. GET /api/reels/music. Seeding/bucket not found.

## Carousel
- Generated in background in generation-request-service.ts:420-500 when 'instagram' in platforms; carousel_status pending/ready/failed. Derived from Instagram post; no carousel-only generation.
- Endpoints (routes/content-kits.ts): POST /:id/regenerate-carousel :635 (background, designPreset, slideOverrides, per-kit lock), PATCH /:id/carousel/slides/:slideNumber :1229, PATCH /:id/carousel/slides :1457, POST /:id/resize-carousel :1477, POST /:id/generate-carousel-reel :1967.
- FE manual editor: reorder/insert/delete slides (3-20), text, style, per-slide photo (CarouselEditorModal, carousel-slide-ops.ts). No Echo tool touches carousels; no auto 'carousel' panel target.

## Kit output choice
- WRITTEN_PLATFORMS: linkedin, twitter, instagram, blog, email, tiktok, youtube, video-script. Default linkedin, instagram, twitter, email, blog. instagram implies carousel.
- POST /api/generate requires platforms (min 1); /from-url :771.

## Echo
- EchoTool riskTier 'auto' | 'confirm'; receipt {verb,label,link}. Panel kinds kit, clips, carousel, calendar, voice, list.
- conversation-jobs.ts: uploadId -> video job, requestId -> generation; settle via get_kit_status; one job_done message; >24h stale.
- Existing written iteration: regenerate_output (instructions), update_kit_content (verbatim text).

## Billing
- Minutes charged once per upload (recordMinutesOnce :4222, idempotent). Trim/PATCH/export not gated. regenerate/resize carousel require subscription.

## Blog
- Planner (generation/blog-planner.ts): directAnswer (one quotable sentence), description 140-160 chars stating the conclusion, claim/question section names, requiredFacts per section from sources, 3-5 self-contained FAQs (40-80 words), definedTerms, sources (never invented). Atoms rendered as visible prose, not JSON-LD (blog-atoms-renderer.ts).
- Missing: SEO title, slug, target keyword, optional schema block; FE labels it "Substack" everywhere (kit card, SubstackEditorModal "Substack Article", guides). Planner path not testable on staging (no vectors).

## Vendor research (11-28, web; verify contracts before signing)
Voice cleanup:
- PRIMARY Cleanvoice Studio Sound v4 API: async, ~$0.01-0.025/audio-min (~$25-125/mo at 2k-10k min), ~30s for 2-3 min clip, mp4/mov in, EU-hosted, files deleted after 7 days, not used for training, DPA + ISO 27001; startups can request up to 200 free hrs. Get commercial-use terms in writing.
- FALLBACK ElevenLabs Voice Isolator API: ~$0.12/min (5-10x), strong on heavy noise.
- Free tier in-house: DeepFilterNet (PESQ 2.81-3.08) >> ffmpeg arnndn/RNNoise (2.34); DFN needs a binary in the Docker image.
- Avoid: Dolby.io Media Enhance (rebranded OptiView, likely legacy); Adobe Podcast Enhance (no public API).
- Do a 10-clip bake-off on real car/phone recordings.
Music (end users post to their own socials):
- PRIMARY Epidemic Sound Partner API: end-user sublicensing on higher API tier, Safelisting API per end-user channel (YouTube/IG/TikTok/FB/Twitch), free self-serve tier to start, 55k tracks; paid tier pricing unpublished (est. low hundreds-low thousands/mo). Legal read of Partner API Services Agreement required.
- FALLBACK Storyblocks API (clear published end-user social terms) or Soundstripe Enterprise (indemnity, CDN-served audio).
- Not: Mubert (no Content ID registration), Adobe/Uppbeat (no API).

## Blog publishing research (11-28, web)
Connectors (build natively; no unified wrapper, Zernio claims unverified):
1. WordPress.org self-hosted: POST /wp/v2/posts (status, slug, featured_media, excerpt, meta); Application Passwords, no app review. Core has no SEO title/description: Yoast/RankMath meta keys (verify). JSON-LD <script> survives only with unfiltered_html (admins). Some hosts/security plugins block REST.
2. Wix: POST /blog/v3/draft-posts + publish; Wix app OAuth SCOPE.DC-BLOG.MANAGE-BLOG, memberId required; seoSlug, seoData, excerpt, heroImage.altText; body is Ricos JSON (needs HTML->Ricos converter); likely marketplace review.
3. Webflow (on demand): CMS items API, HTML rich text, custom collections need field mapping UI.
4. HubSpot (headHtml allows JSON-LD; needs Marketing Pro/CMS Starter) / Ghost (meta_title, codeinjection_head): on request only.
Package-only: Squarespace (no write API), Substack, LinkedIn articles, Medium (API closed), all RE site builders (Lofty, BoldTrail/kvCORE, Real Geeks, Placester, Luxury Presence, Sierra, Agent Image: no public blog API; ask for partner access).
Google guidance: FAQ rich results stopped showing May 7 2026 (docs removed Jun 15 2026): do NOT promise rich results; keep visible FAQ for readers + AI answers. AI Overviews/AI Mode need no special schema: indexable helpful text, structured data must match visible page.
Package (ZIP): post.html (clean fragment), post.md, post.docx, images/ (WebP+JPG, descriptive names, alt text), SEO sheet (meta title <=60, description <=155, slug, alt, primary keyword, per-platform "paste here"), schema.json (Article JSON-LD, optional FAQPage), HOW-TO.pdf (WordPress/Wix/Squarespace field names), pre-publish checklist (internal links, author bio + real photo, fact check).

## Carousel edit data (prod, 11-28; edits barely instrumented, all numbers are floors)
- 1,666 carousels / 195 users (245 in last 60d). Detectable edits ~7% (113 carousels, 28 users) via regenerate/restyle/compose (indistinguishable).
- Slide text/structured edits: 85 logged edits, 9 kits, ~4 weeks (only single-slide route logs). Add/delete: 19 carousels, 12 users. Carousel reel: 9 reels, 6 users, 0 in 60d.
- Photo sources across 8,735 photo slides: profile-images 3,107, video-snapshots 2,669, AI generated 1,834, library 464, user uploads 223 (65 carousels, 14 users = clearest deliberate swaps).
- Gaps: no edit/audit table; slide PATCH routes don't bump updated_at; original slides not kept (can't diff); reorder/resize/photo swap invisible. Need carousel_edits table (kit_id, user_id, type, slide, field, source, ts) + updated_at bump + original snapshot.
