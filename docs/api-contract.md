# LokLens News — API Contract (v1)

Status: **draft v2 for approval** (revised after QA review). Source of truth between backend, frontend and
mobile (see `CLAUDE.md`). Change this file first, then the code. Breaking changes need `/api/v2`.

## Principles

- **Payload's raw REST (`/api/{collection}`) is for the admin panel.** It is access-controlled (anonymous
  users see published content only, never emails) but its shape follows the database and may change, so
  web and mobile must not depend on it. GraphQL is disabled.
- **Public consumers use the v1 shapes below:**
  - **Web** calls the typed helpers in `apps/web/src/lib/data/*` (server-side, Payload local API, no HTTP).
  - **Mobile** calls `GET /api/v1/*`, which returns exactly the same shapes from the same helpers.
    **Implemented 2026-11-23 (Phase 6 start)** in `apps/web/src/app/api/v1/*` as thin GET wrappers around the
    web helpers.
- Helpers always query with `overrideAccess: false, draft: false` → **published content only**.
  Draft preview uses separate helpers that are only reachable in Next `draftMode`.
- Dates: stored UTC, **serialised as ISO 8601 with IST offset** (`2026-11-09T15:30:00+05:30`) by one shared
  serializer.
- Text fields are Hindi as entered; slugs are Latin. Strings are Unicode NFC-normalised on save.

---

## 1. Shared types

```ts
type ImageSize = 'thumb' | 'card' | 'article' | 'og' | 'wide' | 'standard' | 'square'

interface Image {
  url: string                   // absolute URL incl. version (?v=…)
  alt: string                   // Hindi alt text, never empty
  width: number
  height: number
  caption?: string
  credit?: string
  isFallback: boolean           // true = site default image (file missing or deleted)
  sizes: Partial<Record<ImageSize, { url: string; width: number; height: number }>>
}

interface CategoryRef { id: number; name: string; slug: string; color?: string }
interface TagRef      { id: number; name: string; slug: string }
interface LocationRef { id: number; name: string; slug: string }

// Byline. "LokLens News Team" (no authors set) is { kind: 'organization', name: 'LokLens News Team', slug: null }
interface AuthorRef   { kind: 'person' | 'organization'; name: string; slug: string | null; photo?: Image }
// name = Users.displayName (Hindi) if set, else Users.name

interface ArticleCard {
  id: number
  title: string
  slug: string
  url: string                   // canonical path, e.g. "/pradesh/cm-dhami-haldwani-142"
  summary: string
  image: Image                  // always present; fallback resolved server-side
  category: CategoryRef
  location?: LocationRef
  publishedAt: string
  updatedAt: string
  isBreaking: boolean           // already false if breakingUntil has passed
  isTrending: boolean
  isFeatured: boolean
}

interface Article extends ArticleCard {
  body: RichTextNode[]          // Lexical JSON, sanitised (§5)
  tags: TagRef[]
  authors: AuthorRef[]          // never empty (organization byline as fallback)
  seo: { title: string; description: string; image: Image; noindex: boolean }  // fallbacks resolved
  related: ArticleCard[]        // up to 6, same category/tags
}

interface Paginated<T> {
  items: T[]
  page: number                  // 1-based
  pageSize: number
  totalItems: number
  totalPages: number
  hasNextPage: boolean
}

interface CursorPage<T> {
  items: T[]
  nextCursor: string | null     // opaque; null = end
}

interface ApiError { error: { code: 'NOT_FOUND' | 'BAD_REQUEST' | 'SERVER_ERROR'; message: string } }
```

## 2. Endpoints (mobile HTTP) and helpers (web)

| HTTP (mobile) | Web helper | Returns |
|---|---|---|
| `GET /api/v1/home` | `getHome()` | `Home` |
| `GET /api/v1/articles` | `listArticles(params)` | `Paginated<ArticleCard>` or `CursorPage<ArticleCard>` |
| `GET /api/v1/articles/{id}` | `getArticle(id)` | `Article` |
| `GET /api/v1/categories` | `listCategories()` | `Category[]` |
| `GET /api/v1/categories/{slug}` | `getCategory(slug)` | `Category` |
| `GET /api/v1/tags/{slug}` | `getTag(slug)` | `TagRef` |
| `GET /api/v1/authors/{slug}` | `getAuthor(slug)` | `Author` |
| `GET /api/v1/videos` | `listVideos(params)` | `Paginated<Video>` |
| `GET /api/v1/videos/{slug}` | `getVideo(slug)` | `Video` |
| `GET /api/v1/epapers` | `listEPapers(params)` | `Paginated<EPaper>` |
| `GET /api/v1/epapers/{date}` | `getEPaper(date)` | `EPaper` |
| `GET /api/v1/pages/{slug}` | `getPage(slug)` | `Page` |
| `GET /api/v1/search?q=` | `search(params)` | `Paginated<ArticleCard>` |
| `GET /api/v1/settings` | `getSiteSettings()` | `SiteSettings` |
| `GET /api/v1/shorts?limit=` | `getYouTubeShorts(limit)` (`src/lib/social`) | `{ items: Short[] }` — newest YouTube Shorts of the LokLens channel |
| — (web only) | `listSitemapEntries()` | `{ url: string; updatedAt: string; type: 'article' \| 'category' \| 'tag' \| 'author' \| 'page' \| 'video' \| 'epaper' }[]` |
| — (web only) | `listRecentForNews(hours = 48)` | `ArticleCard[]` (news sitemap) |
| — (web only) | `listForFeed(category?)` | `ArticleCard[]` (RSS, latest 50) |

Deferred to later versions: locations endpoints, `POST /api/v1/devices` (push, Phase 6).
AI news chat (signed-in readers, POST, streamed): see §10.

### `listArticles` / `GET /api/v1/articles` query parameters
| Param | Type | Default | Notes |
|---|---|---|---|
| `page` | int ≥ 1 | 1 | page mode (web listings) |
| `cursor` | string | — | cursor mode (app infinite scroll); **cannot be combined with `page`** → 400 |
| `pageSize` | int 1–50 | 20 | |
| `category` | slug | — | |
| `tag` | slug | — | |
| `author` | slug | — | |
| `flag` | `breaking` \| `trending` \| `featured` | — | |

Sort: `publishedAt` desc, then `id` desc. The cursor encodes `(publishedAt, id)` of the last item, so items
with equal timestamps are never duplicated or skipped. Response is `CursorPage` when `cursor` is sent
(first app request sends `cursor=` empty), otherwise `Paginated`. Page beyond the last → empty `items`
(API) / 404 (web listing page).

### Search
`q` 2–100 chars, NFC-normalised, matched with case-insensitive `ILIKE` on title and summary (enough at this
size; upgrade to Postgres full-text later if needed). Same pagination as above.

### Other shapes

```ts
interface Home {
  ticker: { title: string; url: string }[]          // max 10
  breaking: ArticleCard[]                           // active breaking, max 5
  featured: ArticleCard[]                           // hero slider, max 6
  latest: ArticleCard[]                             // max 12
  sections: { category: CategoryRef; articles: ArticleCard[] }[]  // categories with showInNav, 5 each
  videos: Video[]                                   // max 4, may be empty
}

interface Category extends CategoryRef {
  description?: string; order: number
  seo: { title: string; description: string }       // fallbacks resolved
}

interface Author extends AuthorRef { bio?: string; social?: { platform: string; url: string }[] }

interface Video {
  id: number; title: string; slug: string; url: string
  youtubeId: string; thumbnail: Image; category?: CategoryRef; publishedAt: string
}

interface EPaper {
  date: string                  // "2026-11-09", unique
  edition: string
  pdfUrl: string
}

interface Page { title: string; slug: string; body: RichTextNode[]; updatedAt: string }

// YouTube Short from the channel's public Shorts feed (no API key). Played in YouTube's official player.
interface Short {
  id: string                    // 11-character YouTube video id
  title: string                 // trimmed to ~120 characters
  url: string                   // https://www.youtube.com/shorts/{id}
  thumbnail: { url: string; width: number; height: number } | null  // hqdefault; crop to 9:16
  publishedAt: string           // ISO 8601 with IST offset
}

interface SiteSettings {
  name: string; tagline: string; logo: Image; defaultImage: Image
  social: { platform: string; url: string }[]
  contact: { email: string; whatsapp?: string }
  policies: { about: string; contact: string; privacy: string; terms: string; editorial: string; corrections: string; disclaimer: string }  // paths
  navigation: { header: NavItem[]; footer: { title: string; items: NavItem[] }[] }
}
interface NavItem { label: string; url: string }
```

## 3. Status codes, caching, limits (HTTP)

| Case | Status | Body |
|---|---|---|
| Found | 200 | the shape |
| Unknown id/slug, or unpublished | 404 | `ApiError` |
| Bad query | 400 | `ApiError` |
| Rate limited | 429 | sent by **Cloudflare** rate-limiting rules (app does not count requests), except AI chat (§10), which the app limits per reader |

`Cache-Control: public, s-maxage=60, stale-while-revalidate=300` on v1 GETs; search `s-maxage=30`.
Publishing purges affected URLs (architecture §4). CORS: v1 GETs allow any origin (read-only, public data).

HTTP details (v1 draft 6):
- Only `GET` and `OPTIONS` (CORS preflight, 204) are served; any other method → 405. v1 never writes.
- CORS headers on every v1 response: `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`.
- Error responses (400/404/500) are `Cache-Control: no-store`; a 500 never includes internal details.
- Unknown `/api/v1/*` paths and article ids that are not positive integers → 404 `NOT_FOUND`.
- Numeric query values (`page`, `pageSize`) that are not integers in range → 400. Unknown query parameters are ignored.
- `GET /api/v1/shorts`: `limit` 1–50 (default 20; the feed holds the newest ~15). If YouTube's feed is
  unreachable → 503 `SERVER_ERROR` (no-store). Cache: `public, s-maxage=300, stale-while-revalidate=600`.
- The `cursor` parameter switches `GET /api/v1/articles` to cursor mode even when empty (`?cursor=`).

## 4. Article URL resolution (web)

`/{category}/{slug}-{id}` → parse trailing `-{id}` → `getArticle(id)`:
- not found / unpublished → 404
- found but path ≠ `article.url` → permanent redirect (308 via `permanentRedirect()`; Google treats it
  like 301) to `article.url`
- found and matches → render

Legacy URLs (`/article.php?id=N` etc.) are handled by the `/legacy` resolver: 301 if an editor added a Redirect, otherwise 410 Gone
(architecture §6).

## 5. Rich text

`body` is Lexical JSON. Allowed nodes: paragraph, heading (h2–h4), list, quote, link, bold/italic/underline,
upload (image → resolved to `Image`), embed, and `relatedArticle` (→ `ArticleCard`).

**Sanitising (server-side on save and again on read):**
- Link URLs: only `http:`, `https:`, `mailto:`, `tel:`; anything else is dropped (text kept). External links
  get `rel="noopener"`.
- Embeds: `{ provider: 'youtube' | 'x' | 'instagram' | 'facebook'; url: string }`; host must match the
  provider's allow-list or the node is removed. Web renders them as **click-to-load facades** (thumbnail +
  button) so third-party scripts never load on page open.
- No raw HTML nodes.

Web renders with `src/lib/richtext`; the app will render the same node list natively. Unknown nodes are
skipped, never crash the renderer.

## 6. Change log

| Version | Date | Change |
|---|---|---|
| v1 draft | 2026-11-09 | Initial contract |
| v1 draft 14 | 2026-12-26 | Almora election survey (§11): `POST /api/v1/survey/almora/responses` for our own survey page only. Answers are never returned by any endpoint. |
| v1 draft 2 | 2026-11-09 | QA fixes: published-only enforcement, IST serializer, fallback images, cursor pagination, byline rule, sanitising, extra web helpers, Cloudflare rate limits, deferred locations/devices |
| v1 draft 3 | 2026-11-09 | No content migration: legacy URLs return 410 unless an editor adds a Redirect |
| v1 draft 4 | 2026-11-09 | Backend implementation (`apps/web/src/lib/data`), decisions made while implementing: invalid query values (page, pageSize, cursor, flag, q, hours, slugs) throw `BadRequestError` (map with `toApiError` → 400); an unknown category/tag/author filter returns an empty list, while single-item helpers return `null`; `search` is not cached (architecture §4); other helpers use `unstable_cache` with the architecture tags plus `settings` on article reads and a 300 s safety net; `sections` lists every `showInNav` category, empty ones included; `latest` is not filtered by `featured`; `listSitemapEntries` URLs, `EPaper.pdfUrl` and `Image.url` are absolute when `NEXT_PUBLIC_SITE_URL` is set; a video without its own thumbnail gets the YouTube `hqdefault` image with `isFallback: false`; raw REST `GET /api/users` never returns `email`, `role`, or session data to anonymous clients |
| v1 draft 12 | 2026-11-30 | **Proposal** — AI news chat (§10): `GET /api/v1/chat/status`, `POST /api/v1/chat/consent`, `POST /api/v1/chat` (SSE stream or `?stream=0` JSON), signed-in app-users who confirmed 18+, per-reader daily limit, error codes `CONSENT_REQUIRED`, `TOO_MANY_REQUESTS`, `AI_UNAVAILABLE`. Chat is the one v1 route the app itself rate-limits. Not implemented yet. (If the multilingual proposal lands first as draft 12, this becomes draft 13.) |
| v1 draft 13 | 2026-12-04 | AI Video Studio (§9a), **internal only**: `POST /api/admin/video-studio/ai` (`transcribe`, `plan`) for signed-in editors and admins. Its results go to the existing `media`, `articles` (draft, `pending_review`), `footage` and `youtube-posts` (submitted for review). No new collections, no `/api/v1` changes. |
| v1 draft 11 | 2026-11-27 | YouTube Studio (§9), **internal only**: new staff-only collections `footage`, `youtube-posts`, `youtube-post-events` and global `youtube-settings`, the post status values and the YouTube field limits. `POST /api/cron` gains `?queue=youtube`, and the plain call runs only the `default` queue. No `/api/v1` shape or route changes. |
| v1 draft 10 | 2026-11-27 | Account deletion (§7): `POST /api/v1/me/delete` with `{ confirm: 'DELETE', password? }` deletes the reader, their sessions, push devices, deliveries and events. Website page `/account/delete` for Google Play. |
| v1 draft 9 | 2026-11-26 | Push notifications (§8): device registration, per-device preferences, open events; payload `data` and deep link; "accepted" vs "handed to Android/iOS" reporting. New internal collections `push-devices`, `push-notifications`, `push-deliveries`, `push-events` and the article field `pushOnPublish` are never exposed on the public read API. |
| v1 draft 8 | 2026-11-24 | Customer accounts (§7): register, login, Google sign-in, password reset, /me and logout on the new app-users collection. Staff users are not used. |
| v1 draft 7 | 2026-11-24 | Added `GET /api/v1/shorts` (YouTube Shorts list for the app's Shorts tab) and the `Short` shape. Additive, no other changes. |
| v1 draft 6 | 2026-11-23 | Phase 6 start: the §2 mobile HTTP endpoints are implemented in `apps/web/src/app/api/v1/*` with the §3 status codes and Cache-Control values, plus the §3 "HTTP details" (GET/OPTIONS only, CORS for any origin, `no-store` errors, 404 for unknown v1 paths). No shape changes. Push/devices still deferred. |
| v1 draft 5 | 2026-11-12 | Reporter workspace (architecture §8): new internal fields that the v1 shapes and public helpers do **not** expose — articles `workflowStatus`, `reviewNote`, `submittedAt`, `reviewedAt`, `reviewedBy`, `featureRequested`, `everPublished`, `articleType`, `language` (stored only; the site stays Hindi), `seo.focusKeyword`; users `isActive`, `canPublish`, `assignedCategories`, `mobile`, `designation`; media `caption`. Raw REST never returns the user admin fields or article review fields to anonymous clients. `/reporter` uses server-side helpers in `src/lib/reporter` (session-checked, never cached) — not part of the public contract. |

---

## 7. Customer accounts (app-users) — draft v8

Mobile readers can sign in. Customer accounts live in the `app-users` collection, never in `users` (staff).
Public news stays anonymous; these routes add personal features only.

Authentication: the app stores the token returned by `/auth/login`, `/auth/register` or `/auth/google` in
secure device storage and sends `Authorization: JWT <token>` on authenticated requests. Tokens last 30 days.

| HTTP | Purpose | Auth | Body → Response |
|---|---|---|---|
| `POST /api/v1/auth/register` | Create an account | none | `{ name, email, password }` → `{ token, user }` (201) |
| `POST /api/v1/auth/login` | Email and password sign-in | none | `{ email, password }` → `{ token, user }` |
| `POST /api/v1/auth/google` | Sign in or create with Google | none | `{ idToken }` → `{ token, user }` |
| `POST /api/v1/auth/forgot` | Send a reset email | none | `{ email }` → `{ ok: true }` (always, so accounts are not revealed) |
| `POST /api/v1/auth/reset` | Set a new password | reset token | `{ token, password }` → `{ ok: true }` |
| `GET /api/v1/me` | Current user | JWT | → `{ user }` |
| `POST /api/v1/auth/logout` | End the session | JWT | → `{ ok: true }` |
| `POST /api/v1/me/delete` | Delete the account permanently | JWT | `{ confirm: 'DELETE', password? }` → `{ ok: true }` |

**User shape (`AppUser`):** `{ id, name, email, provider: 'password' | 'google', createdAt }`. Never returned:
password hash, Google subject ID, reset tokens, session list.

**Errors:** `401 UNAUTHORIZED` (missing, invalid or expired token); `409 CONFLICT` (email already registered);
`422 VALIDATION` (bad email, or password under 8 characters); `429` (too many attempts; after 5 failures the
account is locked for 15 minutes). Auth responses are `Cache-Control: no-store`. Only GET, POST and OPTIONS
are served.

**Google rules (v1 draft 8):** the server verifies the ID token locally against Google's published signing keys
(JWKS): signature (RS256), issuer (accounts.google.com), audience (the Web client ID, from `GOOGLE_CLIENT_IDS`),
expiry, and a verified Google email. A Google sign-in never links to an existing password account
(`409 CONFLICT`); that customer signs in with the password instead. Google accounts have no usable password: a new random
password is set on each Google sign-in, so the only way in is Google. `/api/v1/auth/reset` returns only `{ ok: true }`;
the app then signs in again with the new password.

**Account deletion (v1 draft 10):** required by Google Play for apps with sign-up. `confirm` must be the exact
string `DELETE`. Password accounts must also send the current `password` (`401` if wrong; failed attempts count
towards the 5-attempt lock). Google accounts have no usable password, so the confirmation and a valid session are
enough. On success the server deletes the `app-users` record (and with it every session), the reader's
`push-devices` and their `push-deliveries`, and their `push-events`. Aggregate notification counters keep their
numbers but no longer point to the reader. Bookmarks live only on the device. The app then forgets its token and
returns to sign-in. The website page `/account/delete` explains the in-app steps and how to request deletion by
email; its URL is the one given to Google Play.

**Not part of v1 auth:** email verification, profile editing, and server-side bookmarks (bookmarks stay on the
device).

## 8. Push notifications — draft v9

Signed-in readers can receive push notifications on Android (iOS once an iOS build exists). The app gets an
Expo push token with `expo-notifications` and registers it here. All routes need `Authorization: JWT <token>`
(section 7); the server takes the user from the session, never from the request body. Responses are
`Cache-Control: no-store`. Only GET, POST and OPTIONS are served.

| HTTP | Purpose | Body → Response |
|---|---|---|
| `POST /api/v1/push/devices` | Register or refresh this device's token | `{ token, platform: 'android' \| 'ios', deviceId?, appVersion? }` → `{ device }` |
| `POST /api/v1/push/devices/unregister` | Stop pushes to this device (sign-out) | `{ token }` → `{ ok: true }` |
| `GET /api/v1/push/preferences?token=…` | This device's settings and the category list | → `{ preferences, categories }` |
| `POST /api/v1/push/preferences` | Save this device's settings | `{ token, preferences }` → `{ preferences }` |
| `POST /api/v1/push/events` | Record that a notification was opened | `{ notificationId, token?, type: 'opened' }` → `{ ok: true }` |

**Token rules:** `token` must look like an Expo push token (`ExponentPushToken[…]` or `ExpoPushToken[…]`). One
record per token: registering again updates it (platform, app version, user, last seen) and reactivates it.
A token registered by another account moves to the current account. Unregister and preference calls only
touch a token that belongs to the current account (`404` otherwise).

**Preferences shape:** `{ enabled: boolean, breaking: boolean, general: boolean, mutedCategories: number[] }`.
`enabled` is the master switch. `mutedCategories` lists category IDs the reader turned off, so new categories
are on by default. `categories` is `{ id, name, slug }[]`, the same list as `GET /api/v1/categories`.

**Who receives a notification:** active devices with `enabled` on, and
- type `breaking`: `breaking` on;
- type `article` (category news): the article's category not in `mutedCategories`;
- type `general` (announcements): `general` on.

**Payload sent to Expo:** `title`, `body`, optional image, Android channel `news`, and `data`:
`{ notificationId, notificationType, articleId?, articleSlug?, category?, deepLink }`, where `deepLink` is
`loklens://article/{articleId}` for article notifications and `loklens://` otherwise. Tapping opens `deepLink`.

**Delivery status:** "accepted" means Expo accepted the message (push ticket `ok`); a receipt `ok` means
Expo handed it to Apple/Google. Neither proves the phone showed it, so the admin reports them as
"accepted" and "handed to Android/iOS", never as "delivered". Receipts with `DeviceNotRegistered` deactivate the device.

**Errors:** `401` (no or bad session), `404` (token not registered to this account), `422 VALIDATION`.

## 9. YouTube Studio (internal) — draft v11

Staff publish videos and Shorts to the @loklensnews channel from the Payload admin. Plan:
`docs/youtube-studio-plan.md`. **Nothing in this section is public.** The `/api/v1` routes and shapes do not
change: the website and app keep reading published videos from the channel feed (`GET /api/v1/videos`,
`GET /api/v1/shorts`). The mobile app never calls these collections.

**Collections and global (staff only, never readable anonymously):**

| Slug | Purpose | Read | Write |
|---|---|---|---|
| `footage` | Raw reporter video in the **private** bucket (`FOOTAGE_S3_BUCKET`) | admin, editor: all; reporter: own | create: staff; update: owner while unused, editor/admin; delete: editor/admin |
| `youtube-posts` | One YouTube upload: metadata, privacy, approval, upload state | admin, editor: all; reporter: own | create: staff; update: editor/admin, or reporter for own posts (status rules below) |
| `youtube-post-events` | Append-only history of each post | editor, admin | server only (no update/delete over the API) |
| `youtube-settings` (global) | Switches and limits | admin | admin |

Raw Payload REST on these slugs follows the same access rules and is not a supported API: the admin uses
server actions (`src/lib/youtube/actions.ts`, reporters `src/lib/reporter/footageActions.ts`).

**Footage details (2026-11-28):** besides title and brief, a reporter can attach a suggested `image` (a `media`
image, uploaded first through `/api/media`) and suggested `hashtags` (≤15). A new post pre-fills its thumbnail and
hashtags from the chosen footage when it has none yet. The YouTube Studio and footage screens use **English** UI
text (user decision 2026-11-28); post content stays Hindi.

**Footage storage (decided 2026-11-27):** Supabase Free caps every object at 50 MB, so a video is stored as
segments of at most 45 MiB (a multiple of 256 KiB) under `footage/<id>-<random>/seg-0001` … with the segment
count and sizes on the `footage` row. The browser uploads each segment with its own presigned PUT (valid 1 hour);
resume skips segments already stored. On completion the server checks every segment's size and the container
magic bytes (MP4/MOV/WebM). Footage is never served through a public URL. Staff preview it through
`GET /api/youtube/footage/:id` (internal, signed-in staff, read as the user so a reporter only gets their own;
HTTP Range across segments, at most 4 MB per response, `Cache-Control: private, no-store`, 404 while the studio
is switched off). Default limits: 2 GB per file. Unused footage is deleted 30 days after upload
(`youtube-settings.footageRetentionDays`), and uploads never finished within 48 hours are deleted too (hourly
`footageRetention` job, default queue). A post in review or on its way to YouTube keeps its footage.

**`youtube-posts.status`:** `draft` → `pending_review` → `approved` → `uploading` → `processing` →
`published`, or `scheduled` (with `publishAt`), then `published`. A rejection returns the post to `draft` with a
`reviewNote` (required when an admin returns it). `failed` can be retried (back to `approved`), and `cancelled` is
final. Only admins approve or retry, and only after ticking the 4-point checklist (rights and consent, no
identification of minors or victims, no defamation, accurate title and description).

**Reporters publish their own posts (Social Media Studio, decided 2026-12-17 by the user).** A reporter creates a
post from footage they uploaded and clicks *Publish to YouTube*: the post goes straight to `approved` without admin
review, stamped with the reporter's id and the hash of what was published. The same content checks apply (title,
visibility, future schedule, YouTube limits). A reporter can also withdraw a published post back to `draft`
(which is needed before it is uploaded) and cancel it. Editing a published or failed post returns it to `draft`
until it is published again. Reporters cannot see or change other people's posts, cannot use footage they did not
upload, and cannot set review or upload statuses. The admin checklist and approval remain for editors' posts.
Reporters publish **only** from Social Media Studio (`/reporter/social`). The old `/reporter/footage` address
redirects to its footage tab, and no other reporter screen offers YouTube publishing.
Approval locks the footage
(no expiry while in use); cancelling releases it.
Only the publisher job moves a post to `uploading`, `processing`, `published`, `scheduled` or `failed`. Editing the
title, description, tags, thumbnail or footage of an approved post sends it back to `pending_review` (for a reporter's own post, back to `draft`).

**Field rules (YouTube's limits, checked on the server):** `title` 1–100 characters, no `<` or `>`;
`description` at most 5000 **bytes** (Devanagari ≈ 3 bytes per character); `tags` at most 500 characters in total;
`hashtags` at most 15; `privacyStatus` `public | unlisted | private` (always sent, default `unlisted`);
`publishAt` forces a private upload that YouTube publishes later; `postType` `video | short` (a Short must be
vertical or square and at most 3 minutes); the `thumbnail` is a `media` image, sent as JPEG.

**Metadata is typed by editors.** AI suggestions are off (`YOUTUBE_AI_ENABLED` unset). When switched on later,
they only fill the form and still go through review.

**Jobs and cron:** a plain `POST /api/cron` (with `x-cron-secret`) runs only the `default` queue.
`POST /api/cron?queue=youtube` runs one job from the `youtube` queue per call; Hostinger calls it every minute.
The `youtubePublish` task (scheduled every minute on that queue) does one step per call for the most urgent
post: open the resumable upload (approved → uploading), send chunks for about 40 seconds reading the footage
segments (resuming from the offset YouTube reports), set the thumbnail (videos only), and poll processing
(→ published, or scheduled when `publishAt` is in the future). A lease on the post stops two runners from working
on it. Quota errors wait an hour, network or 5xx errors back off (failed after 8 attempts), an expired upload
session starts a new one, and other errors mark the post failed with a short reason. The daily upload limit
(`youtube-settings.dailyUploadLimit`, India day) is checked before each new upload. Publishing releases the
footage for retention. Nothing runs unless `YOUTUBE_STUDIO_ENABLED` and `youtube-settings.enabled` are both on;
with the env switch off the admin screens show "बंद है".

**Environment (names only):** `YOUTUBE_STUDIO_ENABLED`, `YOUTUBE_OAUTH_CLIENT_ID`,
`YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_OAUTH_REFRESH_TOKEN`, `FOOTAGE_S3_BUCKET`, and optionally
`YOUTUBE_CHUNK_MB` (default 8) and `YOUTUBE_AI_ENABLED`. The footage bucket uses the existing `S3_*` credentials.

## 10. AI news chat — draft v12

Status: routes implemented 2026-11-30 (`apps/web/src/app/api/v1/chat/*`, `src/lib/chat/*`); switched off until an admin turns on
`ai-chat-settings.enabled`. Website page `/ask` implemented (Phase 5; header link shown only where chat is available), plus an
"Ask LokLens-AI" button (bottom right) that opens the same chat in a box on every page; source links open the article page
inside the site and the box stays open. App screen still
to come.

Readers ask questions in Hindi, English or Hinglish; the answer is written **only** from published LokLens
articles found by vector search (retrieval-augmented generation), with numbered links to those articles. Plan and
Phase 0 measurements: `tools/chat-spike/README.md`.

**Who may chat:** signed-in app-users only (`Authorization: JWT <token>` as in §7, or the website session cookie),
who have confirmed once that they are 18 or older. Google's Gemini API terms do not allow API clients that are
likely to be used by people under 18, so anonymous chat is not offered.

| HTTP | Purpose | Auth | Body → Response |
|---|---|---|---|
| `GET /api/v1/chat/status` | Is chat on, has this reader confirmed 18+, how many questions are left today | JWT | → `ChatStatus` |
| `POST /api/v1/chat/consent` | Record the 18+ confirmation (once per account) | JWT | `{ confirmAdult: true }` → `ChatStatus` |
| `POST /api/v1/chat` | Ask a question; the answer streams | JWT + consent | `ChatRequest` → `text/event-stream` (or JSON with `?stream=0`) |

```ts
interface ChatStatus {
  enabled: boolean              // global switch (admin) and server configuration
  consented: boolean            // 18+ confirmed
  remainingToday: number        // questions left for this reader today (India day)
}

interface ChatRequest {
  message: string               // 1–500 characters after trimming, NFC-normalised
  history?: ChatTurn[]          // the last ≤ 4 turns shown on screen, oldest first (the server stores no chats)
  articleId?: number            // optional: "ask about this article" from an article page
}
interface ChatTurn { role: 'user' | 'assistant'; text: string }   // text ≤ 1,000 characters each

type ChatLanguage = 'hi' | 'en' | 'hinglish'   // detected on the server from the reader's own words

interface ChatSource {
  n: number                     // the number the answer cites as [n]
  id: number
  title: string
  url: string                   // absolute article URL
  publishedAt: string           // ISO 8601, IST offset (§1)
  image: Image | null
}
```

**Stream format** (`Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-store,
no-transform`, `X-Accel-Buffering: no`). Events, in order:

| Event | `data` (JSON) | When |
|---|---|---|
| `meta` | `{ language: ChatLanguage; sources: ChatSource[] }` | first, before any text |
| `delta` | `{ text: string }` | zero or more times; concatenate in order |
| `done` | `{ finishReason: 'stop' \| 'length' \| 'not_found' \| 'blocked'; remainingToday: number }` | last event on success |
| `error` | `{ code: ChatErrorCode; message: string }` | instead of `done` if the answer fails mid-stream; `message` is Hindi |

`?stream=0` returns the same content as one JSON body:
`{ language, sources, answer: string, finishReason, remainingToday }`. Clients use it only when streaming is not
available.

**Rules:**
- Answers use only the retrieved sources and cite them as `[n]`. Clients turn `[n]` into a link to `sources[n-1]`
  and show only sources that are actually cited. Answers are plain text: clients never render them as HTML or
  Markdown links.
- When no article is relevant enough, the server sends `meta` with `sources: []`, a fixed "not found" text in the
  reader's language and `done` with `finishReason: 'not_found'`, without calling the AI model.
- **Time questions (draft v12, 2026-12-03):** when the question names a time — today / yesterday / latest / this week
  (Hindi, English or Hinglish, e.g. "आज", "kal", "ताज़ा", "latest", "is hafte") — the server takes the sources from
  LokLens articles published in that period (India time), newest first. With a topic as well ("kal Dehradun mein
  kya hua") it searches by meaning within that period. If the period has no articles, it uses the newest articles
  and the answer says so. Answers still come only from LokLens articles; the prompt tells the model today's date.
  The response shapes do not change.
- The server keeps no chat transcript. It logs, per question: reader id, time, model, token counts, latency and
  outcome, for cost control (`ai-usage`, staff only). The question text is not stored. Deleting the account (§7) keeps
  these rows for the cost totals but removes the link to the reader.
- Every answer is generated: clients show a short note such as "AI द्वारा तैयार, गलती हो सकती है" under it.
- Hard limits: 45 s per answer, about 600 output tokens. Closing the connection cancels the answer.

**Index (Phase 3, internal):** published articles are split into chunks and embedded into `article_chunks` by
background jobs on their own `ai` queue: `articleEmbed` after a publish, an edit of a published article or an unpublish
(drafts are never indexed; deleting an article deletes its chunks), and `articleEmbedBackfill` every 2 minutes for
published articles without chunks (first run, new embedding model) or changed since they were indexed (edits made on a
site without `GEMINI_API_KEY`; dev and production share one database). Sites with `CRON_SECRET` run the queue through
`POST /api/cron?queue=ai` (up to 5 jobs per call); sites without it run it in-process. Nothing is embedded while
`GEMINI_API_KEY` is unset.

**Errors** (JSON `ApiError` before the stream starts; the `error` event after):

| Status | `code` | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | empty or too-long message, bad history |
| 401 | `UNAUTHORIZED` | not signed in |
| 403 | `CONSENT_REQUIRED` | 18+ not confirmed yet |
| 429 | `TOO_MANY_REQUESTS` | daily or per-minute limit reached; `Retry-After` header in seconds |
| 503 | `AI_UNAVAILABLE` | chat switched off, daily budget used up, or the AI provider is down |
| 500 | `SERVER_ERROR` | anything else (no internal details) |

`ChatErrorCode` is one of these codes. Chat responses are never cached (`no-store`). Only GET, POST and OPTIONS are
served; the website calls the same routes on the same origin, so no CORS headers are added.

**Mobile (Expo):** the app reads the stream with `fetch` from `expo/fetch` and `response.body.getReader()`, splits
events on blank lines and parses each `data:` line as JSON. No API key is ever in the app or the website bundle:
the AI provider is called only from the server.
## 9a. AI Video Studio (internal) — draft v12

One reporter video in; the editor's browser makes a full video, a Short, a thumbnail and an article draft, which go
to review (`docs/ai-video-studio.md`). **Nothing in this section is public**, and the `/api/v1` routes and shapes
do not change. There are no new collections: the studio writes to `media`, `articles`, `footage` and
`youtube-posts` through the existing access rules (`overrideAccess: false`, as the signed-in user).

**`POST /api/admin/video-studio/ai`** (signed-in, active editors and admins; `multipart/form-data`;
`Cache-Control: no-store`). Each call is one Gemini request, finished in under 80 s. Nothing is stored.

| `step` | Fields | 200 response |
|---|---|---|
| `transcribe` | `audio` (WAV, 16 kHz mono, at most ≈1.9 MB per minute + 0.5 min), `durationSec` | `{ ok: true, transcript: { segments: { start, end, text }[], model } }` |
| `plan` | `context` (JSON: `durationSec`, `reporterName` ≤60, `captions` ≤2000, `frameTimes`), `frames[]` (JPEG ≤700 KB, at most 8) | `{ ok: true, plan: StoryPlan }`, every field checked and trimmed by `sanitizePlan` (`src/lib/video-studio/types.ts`) |

Errors are `{ ok: false, code, error }` with an English message for the screen: 400 `bad_request`, 401
`unauthorized`, 403 `forbidden`, 413 `bad_request` (audio too large), 422 `refused` (Gemini's safety filter),
429 `quota` (Gemini free limit), 502 `upstream`, `bad_output` or `refused` (answer stopped by Gemini's safety
filter), 503 `not_configured` (no key, or Gemini rejects the key), 504 `timeout`, 500 `error`. Videos are limited
to `VIDEO_STUDIO_MAX_MINUTES` (default 20).

**Hand-off (unchanged rules from §9 and the article workflow):**

- `media`: thumbnail (1280×720 JPEG) and article image (1920×1080 JPEG), alt = headline.
- `articles`: one draft per video through the server action `createAiArticleDraft` (`src/lib/video-studio/actions.ts`):
  `workflowStatus: 'pending_review'`, `_status: 'draft'`, `pushOnPublish: 'skip'`, no authors, and a `reviewNote`
  marking it as an AI draft with the facts to check. Never published by the studio.
- `footage` ×2 (full video and Short) through the segmented upload, then `youtube-posts` ×2 (`video`, `short`;
  `unlisted`), submitted to `pending_review`. An admin approves them as in §9. The AI's texts only fill these
  fields, as §9 says of AI suggestions. `YOUTUBE_AI_ENABLED` is unrelated and stays off.
- A plan made without the AI (`source: 'demo'`, sample text) is never sent.

**Environment (names only):** `GEMINI_API_KEY` (server only), optional `GEMINI_MODEL` and
`VIDEO_STUDIO_MAX_MINUTES`. Sending also needs YouTube Studio's `YOUTUBE_STUDIO_ENABLED` and `FOOTAGE_S3_BUCKET`.

---

## 11. Almora election survey — draft v14

Page `/survey/almora`; admin view `/admin/survey` (admins only); switch: global `survey-settings` (admins only).
Background: `docs/election-survey/`.

**Rules**

- Six assembly areas of Almora district, 11 fixed-choice questions (`src/lib/survey/questions.ts`). Only the area is
  required. No free text and no name, phone, email, ID number or account.
- The survey runs only with status `open`, a sponsor and a closing time, and ends by itself at that time.
- Answers are in hand-written tables, not Payload collections. **No endpoint returns answers.** Only admins see totals,
  and groups under 10 answers are hidden.
- `dev.loklensnews.com` shares the live database, so it shows the form but never records an answer.
- Codes are permanent once the survey has opened. A changed question needs a new `SURVEY_VERSION`.

**`POST /api/v1/survey/almora/responses`** — same site only (`Origin` is checked, no CORS), JSON up to 4 KB, `no-store`.

```json
{ "version": 1, "submissionId": "<UUID v4>", "consent": true, "answers": { "area": "almora", "issue": "jobs" } }
```

| Status | Code | Meaning |
|---|---|---|
| 201 | – | Recorded. Sets the `ll_survey_almora` cookie (HttpOnly, 180 days) |
| 200 | – | `{ "ok": true, "preview": true }`: dev site, not recorded |
| 403 | `FORBIDDEN` | Not sent by our own page |
| 409 | `ALREADY_SUBMITTED` | This browser or this form was already counted |
| 409 | `SURVEY_CLOSED` | Closed or past the closing time |
| 422 | `VALIDATION` | No consent, no area, or an unknown question or option |
| 429 | `TOO_MANY_REQUESTS` | 60 per address and hour, 300 for everyone per minute |
| 500 | `SERVER_ERROR` | Not recorded; safe to retry with the same `submissionId` |

**Kept:** random ID, survey, version, answer codes, date. **Not kept with an answer:** time, address, browser, cookie.
A keyed hash of the cookie sits in a separate table without any reference to the answer. A keyed hash of the address,
with a key that changes daily, is deleted within 48 hours.
