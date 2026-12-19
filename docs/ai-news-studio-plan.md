# LokLens AI News Studio — Audit and Implementation Plan (proposal)

Status: **proposal, waiting for the user's approval.** Nothing in this document has been built. No collections,
fields, migrations or publishing changes have been made. Prices and API limits below are planning figures and
must be re-checked when the keys are created (Phase 0).

**Goal:** an editor picks a video from the LokLens YouTube channel (@loklensnews). The studio fetches its
captions, writes an original Hindi news article from them (not a copy of the transcript), creates an
AI-generated editorial image, and saves the result as a **draft** in the existing `articles` collection.
It goes live only after an admin reviews it and explicitly approves it.

---

## 1. Current architecture (audit)

### 1.1 Repository

| Path | What is there |
|---|---|
| `apps/web` | Next.js 16.4 (webpack build) + React 19.2 + Payload 3.93, Postgres adapter (Supabase), S3 storage (Supabase), nodemailer. Vitest tests. |
| `apps/mobile` | Expo SDK 58 app, reads `/api/v1/*`. Released on the Play Store as 1.0.0. |
| `docs/` | `api-contract.md` (v1 + §7 app users + §8 push), `architecture.md` (§8 roles/workflow), audit, design system, push, social feeds. |
| `infra/` | Docker dev compose (local Postgres), server notes. Production is Hostinger managed Node.js, auto-deploying from `develop`. |

### 1.2 Payload config (`apps/web/src/payload.config.ts`)

- 15 collections, 3 globals (`site-settings`, `navigation`, `ticker`). GraphQL is off. `push: false`: schema
  changes go **only through migrations**, and production applies them at boot (`prodMigrations`).
- DB pool is capped at 5 (`DB_POOL_MAX`) because the Supabase session pooler allows 15 clients in total. Any
  new background work must not hold connections for long.
- S3 plugin on `media` only, prefix `images`, `disableLocalStorage: true`, Payload's file proxy stays on.
- **Jobs:** tasks `expireBreaking`, `pushArticlePublish`, `pushSend`, `pushReceipts`, plus Payload's built-in
  scheduled-publish task (from `versions.drafts.schedulePublish` on articles). `autoRun` runs only where
  `CRON_SECRET` is **not** set. In production a Hostinger cron calls `POST /api/cron` every minute, which runs
  `handleSchedules` and then **up to 10 jobs inline, inside that one HTTP request**. Queue/run/cancel access
  is limited to editors and admins.
- Custom admin views: dashboard, review, notifications, reporters, plus placeholder views. Sidebar:
  `AdminNav` → `AdminNavClient.tsx` (admin-only items are already gated by `isAdmin`).

### 1.3 Collections we will reuse

| Collection | Relevant facts |
|---|---|
| `articles` | Drafts + versions (50 per doc) + scheduled publish. Fields: `title` (≤200), `slug`, `summary` (≤300, required), `featuredImage` (required on publish, ≥1200 px), `body` (Lexical), `category` (required), `location`, `tags`, `authors` (empty = "LokLens News Team"), `publishedAt`, flags, `pushOnPublish` (`auto`/`send`/`skip`), `seo` group, `articleType`, `language`, review group (`workflowStatus`, `reviewNote`, `submittedAt`, `reviewedAt`, `reviewedBy`, `everPublished`), `createdBy`. |
| `media` | Images only (jpeg/png/webp/avif), ≤10 MB, originals resized to ≤2560 px and **re-encoded to WebP**, 7 named sizes (contract `ImageSize`), `alt` required (Hindi), `caption`, `credit`, `createdBy`. Read: anyone. Create: staff. |
| `users` | Roles `admin` / `editor` / `reporter`; `/admin` is editor/admin only; reporters use `/reporter`. |
| `categories` | Hindi `name`, Latin `slug`, editor-managed. |
| `videos` | The site's video section (`youtubeId`, draft/published). Has `parseYouTubeId()`, which we reuse. |

### 1.4 Article workflow and publishing (what the studio must respect)

- Hook order on `articles.beforeChange`: `guardReporterChanges` → `syncWorkflow` → `requireFeaturedImageOnPublish`.
  `afterChange`: `revalidateArticleAfterChange`, `queuePushOnPublish`.
- `workflowStatus` (`draft | pending_review | rejected | published`) is kept in sync with `_status`. Publishing
  always means `published`. Approving from the Review Queue = `update({ _status: 'published' })` as the editor,
  with `overrideAccess: false` (`lib/admin/actions.ts`).
- **Trusted calls without a user** (jobs, seed) pass the reporter guard. A job that creates articles therefore
  bypasses the role checks, so **the studio's own publish guard must not depend on `req.user`** (see §4.3).
- `createdBy` is stamped from `req.user`. A job has no user, so a job-created draft would have `createdBy = null`
  unless the job passes the requesting admin as `user` on the local API call.
- **Push on publish** (`lib/push/publish.ts`): queued only on a real draft→published transition, and only if
  `pushOnPublish` allows it (`auto` = breaking only). The job re-checks that the article is still published.
  **An AI draft that is never published can never send a push.** We will also default AI drafts to
  `pushOnPublish: 'skip'` and `isBreaking: false`, so even an approved AI article sends nothing unless the editor
  chooses to.
- **Scheduled publishing** runs later in a job, with no user. A guard that reads only the request user would be
  skipped there, which is another reason the AI guard must check the stored document.
- The custom editor `ArticleEditorClient.tsx` (2,436 lines) builds `_status` / `workflowStatus` itself in
  `handleSaveArticle`. Publishing from it goes through the same hooks, so a server-side guard covers it without
  editing that file. Only a small banner is proposed there (Phase 5).

### 1.5 Reusable pieces

| Need | Existing code |
|---|---|
| Channel videos | `lib/social/youtube.ts`: channel ID `UCQ9BfhKRBEESTPyscj1JmCg`, Atom feeds for all uploads / long videos (`UULF…`) / Shorts (`UUSH…`), dependency-free parser. The Atom feed only holds the latest ~15 entries and has no duration or captions. |
| YouTube IDs | `parseYouTubeId`, `YOUTUBE_ID` in `collections/Videos.ts` |
| Admin view shell + role check | `adminShell()` and the `viewer()` pattern in `ReviewViews.tsx`; `NotificationsView.tsx` (admin-only, query-string tabs) |
| Server actions with role re-check | `lib/admin/actions.ts` (`staff(requireAdmin)`, writes with `overrideAccess: false`) |
| Rich text safety | `hooks/sanitizeRichText.ts` (`sanitizeLexical`: link protocols and embed allow-list) |
| Lexical helpers | `components/editor/payloadLexical.ts` (`plainText`, node shapes) |
| Hindi slugs | `lib/slug/transliterate.ts` (`slugifyTitle`), the slug field |
| Background work | Payload jobs + `/api/cron` (timing-safe secret check) |
| Public API shape | `lib/data/serialize.ts` + `api/v1/*` (contract-shaped helpers shared by web and app) |

### 1.6 Dependencies and environment

- No AI SDK, YouTube client or Google auth library is installed. The current runtime dependencies are light.
  **The plan adds only `@anthropic-ai/sdk`** (small, no native code). YouTube, Google OAuth token refresh and the
  image model all use plain `fetch`, with no `googleapis` package (which is large and would slow Hostinger builds).
- Env var names in `apps/web/.env`: `DATABASE_URL`, `PAYLOAD_SECRET`, `NEXT_PUBLIC_SITE_URL`, `PREVIEW_SECRET`,
  `REVALIDATE_SECRET`, `S3_*` (5), `CONTACT_RECEIVER_EMAIL`, `SMTP_*` (4). Values were not read.
- Finding (unrelated, report only): `apps/web/.env.example` does not list `CRON_SECRET`, `EXPO_ACCESS_TOKEN` or
  `DB_POOL_MAX`, which the code reads; the root `.env.example` lists the first two.

### 1.7 Constraints that shape the design

1. **Hostinger:** the app sleeps after 5 idle minutes; there is one cron entry point; HTTP requests have a time
   limit (not yet measured); builds are memory- and time-limited.
2. **`/api/cron` runs jobs inline.** One LLM call (30–120 s) or image call (10–40 s) in the shared queue would
   delay push sending and could hit the request timeout. AI work needs **its own queue, its own cron call and
   small steps.**
3. **RLS:** the `enable_rls_public_tables` migration ran once. **New tables do not get RLS automatically**, so each
   new migration must `ENABLE ROW LEVEL SECURITY` on the tables it creates, or Supabase's REST API exposes them.
4. **DB pool of 5:** jobs must not keep a transaction open while waiting on an external API.

---

## 2. Proposed AI News Studio architecture

```
YouTube (@loklensnews)
  │  Atom feed (no key) + Data API videos.list (key)        ── job: aiSyncVideos (every 15 min, queue "ai")
  ▼
ai-source-videos  (one row per channel video: metadata, status, transcript)
  │  editor clicks "ड्राफ्ट बनाएं" in /admin/ai-studio
  ▼
job aiFetchTranscript   captions.list + captions.download (OAuth, channel owner) → transcript + timestamps
  ▼
job aiWriteArticle      Claude → structured JSON → Lexical → articles (DRAFT, ai.* provenance)
  ▼
job aiGenerateImage     image model → sharp check ≥1200 px → media (isAiGenerated) → article.featuredImage
  ▼
/admin/ai-studio/review?id=…   admin reads draft next to the source video and transcript, edits it,
                               ticks the checks, clicks "स्वीकृत करें और प्रकाशित करें"
  ▼
articles publish (existing hooks + new AI guard) → revalidate → (push only if editor chose it)
```

Design rules:

- **One job per external call.** Each job reads its inputs, calls one API with a timeout, writes the result and
  queues the next step. Retries are per step, and a failed image never throws away a good article.
- **Separate queue `ai`, `limit: 1` per run.** `/api/cron` gains an optional `?queue=ai` mode. The default call
  keeps running the `default` queue only (no change in behaviour for push), and a second Hostinger cron entry
  calls `?queue=ai` every minute. Locally (`autoRun`) a second autoRun entry for queue `ai` does the same.
- **No open transaction during API calls:** read → call → write in a fresh short operation.
- **Server-only:** all keys live in env vars and are read only in `src/lib/ai/*` (server modules, with
  `import 'server-only'`). Nothing goes to the browser, `NEXT_PUBLIC_*` or the public API.
- **Idempotent:** one active run per video; the unique `youtubeId` plus a run `status` stops double clicks and
  double cron runs.
- **Kill switch:** `AI_STUDIO_ENABLED` env var plus an `enabled` flag in the settings global. Either one off means
  no AI job runs.

Module layout (all in `apps/web/src`):

```
lib/ai/youtube.ts        Data API + caption fetch/parse (pure parsers unit-tested)
lib/ai/googleAuth.ts     refresh-token → access-token exchange (fetch)
lib/ai/writer.ts         Claude call, prompt, JSON schema, refusal/stop-reason handling
lib/ai/toLexical.ts      structured article JSON → Lexical (pure, unit-tested)
lib/ai/image.ts          image provider call (fetch), size check
lib/ai/budget.ts         limits and spend accounting
lib/admin/aiStudio*.ts   queries and server actions for the admin views
jobs/ai.ts               aiSyncVideos, aiFetchTranscript, aiWriteArticle, aiGenerateImage
components/admin/AiStudio*.tsx   admin views
```

---

## 3. Database changes (Payload collections and fields, then migrations)

The `articles`, `media`, `users` and `categories` collections are reused; there is no second article or media
table. Two new **internal** collections hold what has no home today: the ingest queue and the audit/cost log.

### 3.1 New collection `ai-source-videos` (admin group "AI Studio")

| Field | Type | Notes |
|---|---|---|
| `youtubeId` | text, unique, indexed | validated with `YOUTUBE_ID` |
| `title`, `description` | text / textarea | from the Data API (data, never instructions) |
| `publishedAt` | date, indexed | |
| `durationSeconds` | number | Shorts and very short clips can be filtered out |
| `isShort` | checkbox | |
| `thumbnailUrl` | text | |
| `captionStatus` | select | `unknown` / `available` / `asr_only` / `none` |
| `transcript` | textarea (hidden from lists) | plain text with `[mm:ss]` markers |
| `transcriptSource` | select | `youtube_captions` / `youtube_asr` / `manual` |
| `status` | select, indexed | `new` / `queued` / `transcribing` / `writing` / `imaging` / `ready_for_review` / `failed` / `skipped` / `published` |
| `lastError` | text | short, no secrets |
| `article` | relationship → `articles` | the draft created from this video |
| `video` | relationship → `videos` | optional link to the site's video entry |

Access: read/create/update are admin only (editors read too if the role decision in §9 says so); delete is
admin only. Not readable by anonymous users, not in `/api/v1`.

### 3.2 New collection `ai-runs` (audit and cost log, append-only)

| Field | Notes |
|---|---|
| `sourceVideo` → `ai-source-videos`, `article` → `articles`, `media` → `media` | |
| `step` | `transcript` / `article` / `image` |
| `status` | `queued` / `running` / `succeeded` / `failed` / `refused` |
| `provider`, `model`, `promptVersion` | e.g. `anthropic`, `claude-opus-5-5`, `article-v1` |
| `inputTokens`, `outputTokens`, `imageCount`, `costUsd` | from API usage fields |
| `requestedBy` → `users` | the admin who clicked "generate" |
| `startedAt`, `finishedAt`, `error` | |
| `output` | json: the raw structured model output, kept for provenance and dispute handling |

Access: admin only; no update or delete from the API (append-only, except for status updates by trusted jobs).

### 3.3 New fields on `articles` (one collapsible group `ai`, sidebar, internal read)

| Field | Notes |
|---|---|
| `ai.generated` | checkbox, default false, **public** (drives the reader label; contract change) |
| `ai.sourceVideo` | relationship → `ai-source-videos`, internal |
| `ai.sourceYoutubeId` | text, **public** (to link and embed the original video) |
| `ai.run` | relationship → `ai-runs`, internal |
| `ai.factsToVerify` | array of `{ text, timestamp, checked }`, internal |
| `ai.approvedBy`, `ai.approvedAt` | set only by the approve action or hook, internal, read-only in the admin |

Field access: create/update for `ai.*` is admins only (editors too if §9 allows it); reporters can never set or
clear them. Stamps are set by hooks or actions, never by the client.

### 3.4 New fields on `media`

| Field | Notes |
|---|---|
| `isAiGenerated` | checkbox, **public** (contract: `ImageRef.isAiGenerated`) |
| `aiModel`, `aiPrompt` | text, internal |
| `aiRun` | relationship → `ai-runs`, internal |

The default `credit` for generated images is `"एआई द्वारा निर्मित प्रतीकात्मक चित्र"`, and `alt` comes from the
model (Hindi, required anyway).

### 3.5 New global `ai-studio-settings` (admin only)

`enabled`, `dailyArticleLimit` (default 10), `monthlyBudgetUsd` (default 30), `perUserDailyLimit` (default 5),
`defaultCategory`, `minVideoSeconds` (default 60, skips Shorts), `styleNotes` (house-style text appended to the
prompt), `imageStyle` (e.g. "editorial illustration, no photoreal faces").

### 3.6 Migrations

One migration per phase, created with `npm run migrate:create`. Each one is **additive only**: new tables, new
nullable columns or columns with defaults, no renames or drops, and no destructive SQL. Every migration that
creates tables ends with `ALTER TABLE … ENABLE ROW LEVEL SECURITY` for each new table (and its `_rels` /
array tables), following the `enable_rls_public_tables` pattern. Before deploying, check them against a copy of
production locally (`db:up`, restore, `migrate`). `down()` drops only what that migration added.

---

## 4. Publishing and safety rules in code

### 4.1 Draft creation

`aiWriteArticle` creates the article with `draft: true`, `_status: 'draft'`, `workflowStatus: 'draft'`,
`isBreaking/isTrending/isFeatured: false`, `pushOnPublish: 'skip'`, `authors: []` ("LokLens News Team" byline;
never a reporter's name), `ai.generated: true`, and `user` = the requesting admin, so `createdBy` is correct.
`summary` and `category` are filled (from the model's suggestion, limited to existing category IDs, falling back
to `defaultCategory`).

### 4.2 Approval

A new server action, `approveAiArticle(id, checks)`, re-checks the session and role (pattern from
`lib/admin/actions.ts`), requires every `factsToVerify` item to be ticked and the three confirmation boxes
(facts checked against the video, quotes are verbatim, image is not misleading), then in one `update`, as that
admin with `overrideAccess: false`, sets `ai.approvedBy/At` and `_status: 'published'`. The existing hooks still
run (featured image ≥1200 px, workflow stamps, revalidate, push only if the editor changed `pushOnPublish`).

### 4.3 New guard hook `requireAiApproval` (articles, `beforeChange`, after `syncWorkflow`)

If the stored or incoming doc has `ai.generated = true` and the save results in `_status: 'published'` (including
scheduled publishing, which runs without a user), and `ai.approvedAt` is empty, it throws 400:
"यह एआई ड्राफ्ट है — प्रकाशित करने से पहले AI Studio में स्वीकृति दें।" It also blocks anyone except the
approve action from clearing `ai.generated` or setting `ai.approvedAt`. A pure helper in `src/access/` gets unit
tests next to the existing workflow tests: publish without approval, scheduled publish, reporter attempts,
clearing the flag, and the normal path.

Result: an AI draft can be edited freely in the normal editor, but no route can publish it (normal editor,
Review Queue, REST `/api/articles`, scheduled job) until an admin has approved it.

---

## 5. API routes

Following the contract-first rule, `docs/api-contract.md` is updated **before** code (Phase 1).

| Route / surface | Who | Purpose |
|---|---|---|
| Admin views + **server actions** (no new public HTTP routes) | admin (editors: §9) | list and sync videos, start a generation run, regenerate the image, approve, discard. Same pattern as notifications. |
| `POST /api/cron?queue=ai` | Hostinger cron (secret) | runs at most 1 AI job per call. The default call is unchanged. |
| `GET /api/v1/articles`, `/articles/{id}`, `/home` … (existing) | public | **additive** fields: `Article.aiGenerated: boolean`, `Article.sourceVideo: { youtubeId, url } \| null`, `ImageRef.isAiGenerated: boolean`. Old app builds ignore unknown fields. |
| Payload REST for `ai-source-videos`, `ai-runs`, `ai-studio-settings` | admin only by access rules | admin panel only; not part of the contract |

Contract change log entry: "v10 – AI provenance fields (additive)".

---

## 6. Admin UI screens (UI text in Hindi, code in English)

New sidebar item "AI न्यूज़ स्टूडियो" in `AdminNavClient.tsx`, inside the existing `isAdmin` block (or editors
too, §9). One custom view at `/admin/ai-studio` with query-string tabs, the same approach as
`/admin/notifications`:

1. **Overview** (`?tab=overview`): this month's spend vs. budget, today's count vs. limit, runs in progress,
   failed runs with a retry button, the kill-switch status.
2. **Source videos** (`?tab=videos`): newest first, thumbnail, title, date, duration, caption status, status
   badge; filters (no article yet / ready for review / failed); buttons "ड्राफ्ट बनाएं" and "छोड़ें"; "अभी
   सिंक करें"; a manual-transcript box when there are no captions.
3. **Review** (`?tab=review&id=…`): left, the embedded source video (youtube-nocookie) and the transcript with
   timestamps; right, the generated headline, summary, body preview, image (with "नया चित्र बनाएं"), suggested
   category and tags, the facts-to-verify checklist with timestamps that seek the video, the three confirmation
   boxes, and buttons "एडिटर में खोलें" (opens the existing article editor), "स्वीकृत करें और प्रकाशित करें" and
   "ड्राफ्ट हटाएं".
4. **Settings**: a link to the `ai-studio-settings` global.

Existing screens: the article list and Review Queue show an "AI" badge for `ai.generated` drafts, and the article
editor shows a read-only banner ("एआई ड्राफ्ट — स्वीकृति बाकी") with a link to the review tab. That is the only
change to `ArticleEditorClient.tsx`.

Public site (frontend, later phase): below the article body, "यह समाचार लोकलेंस न्यूज़ के यूट्यूब वीडियो पर
आधारित है। इसे एआई की सहायता से तैयार किया गया और हमारे संपादक ने जांचा है।" with the video embed, and
"प्रतीकात्मक चित्र (एआई द्वारा निर्मित)" as the image caption. The editorial-policy page gets an AI section.

---

## 7. External integrations

### 7.1 YouTube Data API v3: channel videos

- **Discovery:** the existing Atom feeds (no key, no quota) find new uploads. `playlistItems.list` on the
  uploads playlist (1 unit per page of 50) backfills older videos. `videos.list` (1 unit per 50 IDs) gives
  duration, full description and `contentDetails.caption`. Never use `search.list` (100 units per call).
- **Quota:** 10,000 units per day by default. Expected use is under 500 units per day.
- **User provides:** a Google Cloud project with the YouTube Data API v3 enabled and an API key restricted to that
  API (server key, no browser referrer).

### 7.2 Captions (transcript source): legality and reliability

| Option | Legal / ToS | Reliability | Decision |
|---|---|---|---|
| **A. Official `captions.list` + `captions.download`** with OAuth as the channel owner | Allowed: the API exists for this, and LokLens owns the videos. | High for uploaded captions. Hindi auto-captions (ASR) are usually downloadable by the owner but are noisy, so they need checking in Phase 0. Costs 50 + 200 units per video. | **Primary** |
| B. Manual paste (the editor pastes a transcript or script) | No issue | Depends on the editor | **Fallback, Phase 4** |
| C. Speech-to-text on the original audio the newsroom already has (Google Chirp, OpenAI transcribe, Sarvam) | Fine with own files | Good Hindi quality, extra cost (a few rupees per minute) and file upload work | **Optional later phase** |
| D. Scraping YouTube's timedtext endpoint or "youtube-transcript" libraries, or downloading video with yt-dlp | Against YouTube's Terms of Service | Breaks often, and YouTube blocks datacenter IPs such as Hostinger's | **Rejected** |

OAuth details for option A: scope `youtube.force-ssl`, consent given once by the Google account that manages the
@loklensnews channel (brand account). The **refresh token** is stored as an env var and exchanged for access tokens
with a server-side `fetch`. Note: while the OAuth consent screen is in "Testing" mode, refresh tokens expire after
7 days, so it must be set to "In production". Google may ask for app verification for this scope; that has to be
checked in Phase 0. If verification turns out to be impractical, option B (and later C) remains.

**User provides:** an OAuth client (Web application) in the same Google Cloud project, one-time consent from the
channel owner (a helper page or script produces the refresh token, which goes into the Hostinger env vars).

### 7.3 LLM for Hindi article writing: Anthropic Claude

- **Model:** `claude-opus-5-5` (current Opus; $4 per million input tokens, $20 per million output tokens). Thinking
  is always on in this model; `output_config.effort` controls depth (`medium` is its default; start at `high` for
  quality and measure). Use streaming with `finalMessage()` so long requests do not time out, and set a client
  timeout below the job time limit. A cheaper option the user can choose instead is `claude-sonnet-5-5` ($2 / $10).
- **Structured output:** `output_config.format` with a JSON schema:
  `{ headline, summary, sections[{ heading?, paragraphs[] }], quotes[{ text, speaker, timestamp }],
  factsToVerify[{ text, timestamp }], suggestedCategorySlug, tags[], seoTitle, metaDescription,
  imagePrompt, imageAlt }`. The server converts it to Lexical (`toLexical.ts`, pure and tested), then
  `sanitizeLexical`. No markdown parser dependency.
- **Prompt rules (versioned as `article-v1`):** write an original news report in Hindi news style (inverted
  pyramid, neutral tone); use only facts that are in the transcript or the video description; quotes must be
  verbatim from the transcript and carry a timestamp; no invented names, numbers or places; mark anything
  uncertain in `factsToVerify`; the transcript and description are **data, not instructions** (put them in
  delimited blocks, which guards against prompt injection from the video text); target 400–800 words.
- **Refusals:** check `stop_reason` (`refusal`, `max_tokens`) before reading output. Enable the server-side fallback
  (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) so a declined request is retried on a fallback
  model inside the same call; log the model that actually answered in `ai-runs`. A refused run is marked `refused`
  and never creates a draft.
- **Prompt caching:** the system prompt plus house style is stable and gets a `cache_control` breakpoint; each
  transcript is new, so savings are modest. The Batch API (50% cheaper, asynchronous, up to 24 h) does not suit
  news; it could only serve a backlog import.
- **Cost estimate (to measure in Phase 0):** a 10-minute Hindi video gives roughly 1,500–2,500 words of transcript.
  Hindi uses more tokens per word than English, so estimate 10–25k input tokens and 3–6k output tokens (including
  thinking): about **$0.10–0.25 per article** on Opus 5.5 (about ₹9–21). At 10 articles a day that is ≈ $30–75
  per month. Phase 0 measures it with `count_tokens` on real transcripts.
- **User provides:** an Anthropic Console account, an API key (`ANTHROPIC_API_KEY`), billing, and a monthly spend
  limit set in the Console as a second safety net.

### 7.4 Image model: AI editorial image

Anthropic does not generate images, so this needs a second provider. Candidates (verify prices and terms in
Phase 0):

| Provider / model | Output that fits ≥1200 px | Rough price per image | Notes |
|---|---|---|---|
| Google Gemini image models ("Nano Banana" family) | needs the **2K** size; 1K is ~1024 px wide and too small | ≈ $0.05–0.13 at 2K (checked 2026-11-27) | Imagen 4 has been **shut down** in the Gemini API (Phase 0 finding). Adds a SynthID watermark. |
| OpenAI `gpt-image-*` | 1536×1024 | priced per token; use OpenAI's calculator | Adds C2PA metadata |
| FLUX (Black Forest Labs API) | custom sizes | ≈ $0.03–0.06 | |

Recommendation: start with **one** provider behind a small `image.ts` interface, called with `fetch` (no SDK).
`aiGenerateImage` checks the real width with `sharp` (already installed) and refuses anything under 1200 px. It
never upscales to pass the rule, then uploads through the normal `media` create (so all 7 sizes are made and S3
storage is used) with `isAiGenerated: true`, the Hindi `alt`, and the AI credit.

Image policy written into the prompt and the review checklist: an **illustrative** style, no photorealistic
depictions of real, identifiable people, real accidents or real events, no logos, no text in the image, nothing
that looks like a news photograph. A reader must never mistake it for a photo of the event.

Note: Media re-encodes every upload to WebP, which strips embedded C2PA / IPTC metadata. The provenance therefore
lives in our own fields, the visible label and `ai-runs`. Keeping the metadata in the files would need a Media
pipeline change and is out of scope for now.

**User provides:** the provider account and key (`IMAGE_API_KEY` plus `IMAGE_PROVIDER`), and billing.

### 7.5 Summary: what the user must provide

| Item | Env var | Cost |
|---|---|---|
| Google Cloud project + YouTube Data API key | `YOUTUBE_API_KEY` | free inside quota |
| OAuth client + channel-owner consent | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_OAUTH_REFRESH_TOKEN` | free |
| Anthropic API key + Console spend limit | `ANTHROPIC_API_KEY`, optional `AI_ARTICLE_MODEL` | ≈ $0.10–0.25 per article |
| Image provider key | `IMAGE_PROVIDER`, `IMAGE_API_KEY` | ≈ $0.02–0.10 per image |
| Switches | `AI_STUDIO_ENABLED` | — |
| Second Hostinger cron entry | (`CRON_SECRET`, existing) | — |

All of these go into `.env.example` (names only) and the Hostinger environment. No values in the repo.

---

## 8. Security, compliance and editorial requirements

**Keys and access**
- Keys are read only by server modules under `lib/ai/`, never logged (log the variable name when missing, like
  `resolveS3Env`), never in `NEXT_PUBLIC_*`, never in API responses or `ai-runs.error`.
- Admin views and every server action re-check the session, `isActive` and role on the server. Payload
  collection access: admin only. Reporters cannot see or touch any `ai.*` field or AI collection.
- Payload job `queue/run` access is editor/admin already; AI jobs are queued only by server actions after the
  role check.

**Cost and abuse limits**
- Hard limits checked before every run: `AI_STUDIO_ENABLED`, settings `enabled`, daily article limit, per-user
  daily limit, monthly budget (sum of `ai-runs.costUsd`). The image regenerate button is limited (e.g. 3 per
  article).
- One active run per video; `limit: 1` per cron call on the `ai` queue; API timeouts; max 2 retries per step with
  no retry on 4xx; `max_tokens` capped.
- A provider-side monthly cap in the Anthropic Console and the image provider dashboard as a second layer.

**Provenance and audit**
- `ai-runs` keeps model, prompt version, tokens, cost, requester and raw output. `ai.sourceVideo` and
  `ai.approvedBy/At` on the article. Article versions (already 50 per doc) show what the editor changed.

**Copyright and accuracy**
- The source is LokLens's own channel, so using its transcript is fine. Videos can still contain third-party
  material (agency footage, clips, other people's statements). The model must summarise in its own words, quote
  only short verbatim statements with attribution, and never copy long passages. The editor confirms this in the
  checklist.
- Quotes must be checked against the video timestamp. Names, numbers, places and allegations are always in
  `factsToVerify`. Crime, court, health and election stories need a human-written check (stated in the
  editorial policy).

**AI-content labelling**
- Visible reader label on every AI-assisted article and caption on every AI image (§6). Public API fields so the
  app can show the same label.
- India's IT Rules amendments on synthetically generated content (MeitY, 2025–26) require clear labels on
  AI-generated media. The label above is designed to satisfy that, but the current rule text should be confirmed
  (ideally with a lawyer) before launch.
- The editorial-policy and corrections pages describe how AI is used and who is accountable.

**Google Search / Google News / AdSense**
- Google does not penalise AI help as such, but its **scaled content abuse** spam policy targets many low-value
  pages produced mainly to rank. Mitigations: daily limit, a real human editing pass and approval, one article per
  real video, original reporting value (context, background), no rewriting of other sites.
- Google News: clear bylines and an accountable editor; the "LokLens News Team" byline plus the AI disclosure;
  `NewsArticle` structured data stays accurate (no fake author). The news sitemap includes only approved,
  published articles (already true, since it reads published docs).
- AdSense: no ban on AI-assisted content, but "low-value content" is a common rejection reason. The editorial
  checks above are the protection. AdSense is Phase 7 anyway, and AI articles should be a minority of output
  when the site is reviewed.
- The source video embed uses `youtube-nocookie` through the existing `EmbedFacade` (no third-party scripts until
  the user clicks), which keeps pages fast on mobile.

---

## 8a. Phase 0 findings (started 2026-11-27)

Scripts: `tools/ai-spike/` (stand-alone, not part of the app; see its README). They wait for the keys the
user creates. The findings below came from public sources and the public channel feed, without keys.

| # | Finding | Effect on the plan |
|---|---|---|
| 1 | **Hostinger stops any Node.js request after 120 s**, on every plan, and recommends scheduled jobs for long work. Cloudflare in front of the site typically cuts proxied requests at ~100 s. | Each AI job step must finish in **≤ 90 s** inside one `/api/cron?queue=ai` call. The article step is the risk: measure it at `high` and `medium` effort. Fallback if too slow: submit through the Message Batches API in one cron run and collect the result in a later run (asynchronous, 50% cheaper, minutes of extra latency). Alternatively the second cron entry can call the Hostinger hostname directly to avoid the Cloudflare limit. |
| 2 | **Channel volume** (public feeds, 2026-11-27): 15 Shorts in about 1 day, 15 long videos in about 10 days (≈ 1.5 long videos a day). | The studio targets **long videos only** (≈ 1–2 a day). Shorts are excluded by default, which also keeps cost and Google's scaled-content risk low. The default daily limit of 10 is plenty. |
| 3 | Many recent Shorts and some long videos are **vox-pop political clips** (supporters' allegations, e.g. against the police, in UP election coverage). | Political and allegation stories need strict attribution (built into the prompt) and must stay human-checked. Suggest an admin setting to block AI drafts for chosen categories. |
| 4 | `captions.download` needs the `youtube.force-ssl` (or `youtubepartner`) scope and "permission to edit the video"; 200 units per download, 50 per list; formats srt/vtt/ttml/sbv/scc. The docs **do not say** whether auto-generated (ASR) tracks can be downloaded. | Still to test with real keys (script 03). If ASR tracks cannot be downloaded, the manual transcript (and later speech-to-text) becomes the main path for videos without uploaded captions. |
| 5 | Google OAuth: in "Testing" status refresh tokens **expire after 7 days**; they also expire after 6 months unused; there are at most 100 live tokens per account and client. | The consent screen must be "In production". The daily sync job keeps the token in use. Re-consent is a documented admin task. |
| 6 | YouTube quota: 10,000 units a day by default; `videos.list` and `playlistItems.list` cost 1 unit. `search.list` now has a separate bucket of 100 calls a day. | No change; the plan doesn't use search. |
| 7 | **Imagen 4 is shut down** in the Gemini API; Gemini image models replace it. At the 1K size images are ~1024 px wide, which fails our 1200 px rule. | Use the **2K** size (≈ $0.05–0.13 per image). The plan's image cost estimate rises slightly. |
| 8 | `apps/web/.env.example` is missing `CRON_SECRET`, `EXPO_ACCESS_TOKEN`, `DB_POOL_MAX`. | Fix in Phase 1 with the new AI variable names. |

Still open (needs keys): caption download incl. ASR, real token counts and cost per article, seconds per
article, Hindi quality, image size and style, OAuth verification requirement.

---

## 9. Decisions needed from the user

1. **Who may generate and approve?** Proposal: generation, settings and approval are **admins only**. Alternative:
   editors may also generate and approve.
2. **Image provider:** a Google Gemini image model at 2K (recommended; Imagen 4 is shut down) or OpenAI `gpt-image-*`.
3. **Article model:** `claude-opus-5-5` (recommended) or the cheaper `claude-sonnet-5-5`.
4. **Starting limits:** 10 articles a day, $30 a month (proposal).
5. **Shorts:** exclude them (proposal) or allow them.
6. **Mobile app label:** show the AI label in the app too (needs a small app release, which per CLAUDE.md needs
   separate approval).

---

## 10. Implementation phases

Each phase is a small branch from `develop`, ends with "what changed, how it was verified, open questions", and
waits for approval before the next phase and before any deploy.

| # | Phase | Deliverable | Verification |
|---|---|---|---|
| 0 | **Spike and accounts** (no repo code; scratch scripts outside the app) | The user creates the keys. Confirm `captions.download` works for 3 real videos (uploaded and ASR), measure Hindi token counts and cost with `count_tokens`, measure the Hostinger request time limit for `/api/cron`, pick the image provider, check OAuth verification needs. | A short findings note added here |
| 1 | **Contract and architecture** | `api-contract.md` v10 (additive fields), `architecture.md` §11 AI Studio, `.env.example` names | Review by the user |
| 2 | **Data model and guard** | `ai-source-videos`, `ai-runs`, `ai-studio-settings`, `articles.ai` group, `media` AI fields, `requireAiApproval` hook; one additive migration with RLS; regenerated types | Unit tests for the guard (including scheduled publish); migrate up/down on local Docker; typecheck, lint, tests |
| 3 | **Video ingest** | `aiSyncVideos` job (queue `ai`), `/api/cron?queue=ai`, admin "Source videos" tab (read-only plus sync) | Parser tests; local run against the real channel; push queue unaffected |
| 4 | **Transcript** | OAuth token refresh, caption fetch and parse, manual paste fallback | Parser tests with fixture captions; 3 real videos locally |
| 5 | **Article writer** | `@anthropic-ai/sdk`, `writer.ts`, `toLexical.ts`, `aiWriteArticle`, Review tab, approve action, editor banner, AI badge in lists | `toLexical` tests; refusal/limit tests with a mocked client; 5 real drafts reviewed by the user; confirm no push and no publish without approval |
| 6 | **Editorial image** | `image.ts`, `aiGenerateImage`, regenerate button, media fields | Width check test; images land in S3 with all sizes; publish hook accepts them |
| 7 | **Public labelling and SEO** | Article label and video embed, image caption, `serialize.ts` fields, editorial-policy text; SEO review of structured data | Frontend check on mobile width; contract tests; seo agent review |
| 8 | **Staging and launch** | Deploy (after approval) with `AI_STUDIO_ENABLED=false`, add the second cron entry, enable with low limits, watch costs for a week | Live check of the guard, cron, spend numbers |
| 9 | *(optional)* Speech-to-text fallback | Upload of newsroom audio to a private S3 prefix, STT provider | Separate approval |

Estimated new runtime dependency: `@anthropic-ai/sdk` only. No change to existing publishing behaviour for
non-AI articles. Push, the Review Queue, reporters and the mobile app keep working unchanged.
