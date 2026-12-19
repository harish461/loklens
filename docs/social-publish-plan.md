# Facebook + Instagram publishing — plan (extends YouTube Studio)

Status: **draft for approval, 2026-11-28. Nothing built.** Each phase needs the user's approval; deploys only on the
user's word. Builds on YouTube Studio Release 1 (`docs/youtube-studio-plan.md`, `api-contract.md` §9).

**Goal:** the same approved post (footage + title + description + hashtags + thumbnail) can also go to the LokLens
**Facebook Page** and **Instagram** account, chosen per post, with the same single admin approval.

## 1. What exists and what it means

| Area | Today | Effect |
|---|---|---|
| Post, approval, history | `youtube-posts` with approval hash, `youtube-post-events` | Reuse: one post, one approval, several destinations |
| Footage | private bucket, ≤45 MiB segments, `readFootageRange` | Reuse for chunked uploads to Meta (no public URL needed) |
| Publisher | `youtubePublish` task on the `youtube` queue, 1 leased step per cron call | Add Meta steps to the same runner (one step per call) |
| Meta config | `architecture.md` §9 already reserves `META_PAGE_ACCESS_TOKEN`, `FACEBOOK_PAGE_ID`, `INSTAGRAM_USER_ID` (home-page feeds, deferred) | Same names; one token for feeds and publishing |

## 2. Meta facts (checked 2026-11-28; re-check in Phase 0)

| Topic | Fact | Effect |
|---|---|---|
| Facebook Page video | `/{page-id}/videos` resumable upload: `start` → `transfer` chunks with `start_offset` → `finish` (publishes) | Fits our segments: stream 4–8 MB chunks, resume by offset, like YouTube |
| Facebook Page Reels | `/{page-id}/video_reels` start → upload to `rupload.facebook.com` → finish with `video_state` PUBLISHED/SCHEDULED; **30 API reels per 24 h**; 3–90 s | Use Reels only for vertical clips ≤90 s; otherwise a normal Page video |
| Instagram | All video posts are **Reels**. Container `POST /{ig-user-id}/media` with `media_type=REELS`, `upload_type=resumable` → bytes to `rupload.facebook.com/ig-api-upload/…` (`offset`, `file_size` headers) → poll `status_code` → `media_publish` | No public video URL needed. **Whether the upload can be sent in parts across several cron steps is not documented: Phase 0 must test it** |
| Instagram limits | Reels file ≤300 MB; 9:16 recommended (landscape is shown with bars); 3 s–15 min (sources differ); API-published posts per 24 h: 50–100 (docs disagree; `content_publishing_limit` tells the real number) | Instagram only for footage ≤300 MB; default Instagram ON only for vertical/Shorts |
| Captions | Instagram caption ≤2200 characters, ≤30 hashtags; Facebook description long | One shared caption = title + description + hashtags, checked against Instagram's limits; optional per-platform override later |
| Thumbnail | Facebook: `thumb` on the video; Instagram: `cover_url` (public JPEG ≤8 MB) or `thumb_offset` | Our media URLs are public: `cover_url` works |
| Access | Meta app (Business), **Page access token** (long-lived) with `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `publish_video`, `instagram_basic`, `instagram_content_publish`, `business_management` | For our own Page/account, the app can stay in Development mode used by people with a role on it (no App Review), to be confirmed in Phase 0 |
| Cost | Free | — |

## 3. Proposed design

- **Per post, choose destinations:** `targets` on `youtube-posts`: YouTube (default on), Facebook (default on),
  Instagram (default on for vertical footage ≤300 MB, off otherwise). Targets are part of the approval hash, so
  adding a platform after approval needs a new approval.
- **New collection `social-deliveries`** (staff only, RLS): one row per post × platform with `status`
  (queued/uploading/processing/published/failed/skipped), `remoteId`, `url`, upload session/offset, `attempts`,
  `lastError`, `nextCheckAt`, lease. YouTube keeps its current fields in Release 1 (no data migration); the history
  stays in `youtube-post-events` with the platform in `detail`.
- **Post status:** a post is `published` when every chosen platform is published; `partly published` is shown when
  one fails (retry per platform from the review tab).
- **Publisher:** the same `youtube` queue runs one step per call, picking the most urgent delivery of any platform.
  Facebook: chunked Page video (or Reel). Instagram: container → upload in chunks if Phase 0 proves it works,
  otherwise one upload per step up to what fits in ~90 s (then Instagram is limited to small files) → poll →
  publish.
- **UI:** platform checkboxes in the editor with each platform's limits (Instagram 2200/30 hashtags), shown in the
  review panel and the checklist; history shows a link per platform.
- **Kill switches:** `FACEBOOK_PUBLISH_ENABLED`, `INSTAGRAM_PUBLISH_ENABLED` (env) + per-platform switches in
  YouTube Settings (renamed "Video publishing settings" in the UI).

## 4. What the user must do (Meta side; secrets are entered by the user)

1. A **Meta developer account** and an **app** (type Business) at developers.facebook.com, with Facebook Login for
   Business, owned by the LokLens Business Manager if there is one.
2. The **Instagram account must be Professional** (Business or Creator) and **linked to the Facebook Page**.
3. Generate a **long-lived Page access token** with the permissions above (I can guide this step by step, and run
   a local helper like the YouTube one; the user clicks Allow).
4. Put `META_PAGE_ACCESS_TOKEN`, `FACEBOOK_PAGE_ID`, `INSTAGRAM_USER_ID` on the server (hPanel).

## 5. Phases

| # | Phase | Deliverable | Verification |
|---|---|---|---|
| 0 | Spike (scripts in `tools/meta-spike/`, no app code) | token check, Page video chunked upload (private/unpublished), Instagram Reel upload in parts across separate calls, limits from `content_publishing_limit`, delete test posts | Findings note |
| 1 | Docs | contract §9 addition, architecture, env names | User review |
| 2 | Data model | `targets`, `social-deliveries`, guard + hash, migration with RLS | Tests, migrate up/down |
| 3 | UI | platform checkboxes, per-platform limits, review + history per platform | Role tests, browser |
| 4 | Publisher | Facebook and Instagram steps, retries, partial-failure handling | Real test posts (unpublished/deleted after) |
| 5 | Launch | env + switches, test on production with a test post, then on | Live checks |

## 6. Risks

| Risk | Mitigation |
|---|---|
| Instagram upload cannot be split across cron steps | Phase 0 test; fallback: Instagram only for clips that upload within one ~90 s step |
| Page token expires or permissions change | Long-lived Page token (does not expire while the user stays admin); clear "reconnect" error |
| App Review needed after all | Phase 0 confirms; if needed, submit with a screencast (takes days) |
| Three uploads per video triple the Hostinger upload time | One step per minute per platform; measure in YouTube's first real test |
| Wrong post goes public on three platforms | Same single admin approval + checklist; per-platform switches; YouTube default stays unlisted |
| Instagram shows landscape video with bars | Default Instagram off for landscape footage; editor can still tick it |

## 7. Decisions needed

1. Approve this plan and start **Phase 0** (needs the Meta app and token first)?
2. Facebook: normal **Page video** for everything, with **Reels** for vertical clips ≤90 s (proposed)?
3. Instagram: default **on only for vertical clips** (proposed), or for all clips?
4. One shared caption for all platforms in Release 1 (proposed), per-platform captions later?

Sources: Meta developer docs — [Instagram content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/),
[Instagram resumable uploads](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads),
[IG User Media (specs)](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media),
[content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit),
[Facebook Reels publishing](https://developers.facebook.com/docs/video-api/guides/reels-publishing),
[Page videos (chunked upload)](https://developers.facebook.com/docs/graph-api/reference/page/videos/),
[Instagram App Review](https://developers.facebook.com/docs/instagram-platform/app-review).
