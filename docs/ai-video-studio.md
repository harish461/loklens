# AI Video Studio

Status: **built on `feat/ai-video-studio`, not merged or deployed.** Concept approved by the user on 2026-12-04
(the earlier manual-editor concept was rejected the same day). Internal admin tool. The contract is in
`api-contract.md` §9a.

**Goal:** a reporter records one video that covers the whole story. An editor uploads it, and the studio makes:

- a finished **full video** (16:9) with an intro, the LokLens graphics, captions, music, sound effects and an outro;
- a **Short / Reel** (9:16, up to 60 s of the best moments);
- a YouTube **thumbnail**;
- a **website article draft** with an image from the video.

Nothing is published automatically. Both videos go to YouTube Studio → Review, and the article goes to the
Review Queue. An admin approves each video, and an editor publishes the article.

## Flow

| Step | Where | What happens |
|---|---|---|
| 1. Pick | Browser | Admin → **AI Video Studio** (`/admin/video-studio`, editors and admins). The editor picks the video (MP4, MOV or WebM, 5 s to `VIDEO_STUDIO_MAX_MINUTES`, with sound), types the reporter's name (optional) and confirms the rights. The file stays in the browser. |
| 2. Read | Browser | The speech is extracted as 16 kHz mono WAV (about 1.9 MB a minute). The studio also takes six frames (JPEG, 640 px) and a loudness curve. |
| 3. Listen | Server → Gemini | `transcribe`: timed Hindi captions of what is said. Audio over 13 MiB (about 7 minutes) goes through the Gemini Files API and is deleted right after. |
| 4. Write | Server → Gemini | `plan`: headline, Short headline, mood, breaking flag, place, name strips, key facts, emphasis moments, trim, the Short's parts (15–60 s, at most 3), thumbnail text and frame, YouTube title, description, hashtags and tags for both videos, and the article (title, summary, paragraphs, facts to check, category). The server checks and trims every field (`sanitizePlan`). |
| 5. Make | Browser | Mediabunny with the browser's WebCodecs builds the full video, the Short, the thumbnail and the article image, with a live preview. |
| 6. Check | Browser | Watch and download the outputs and edit the YouTube texts. **Fix text & rebuild** corrects on-screen text (headline, place, names, key facts, captions) and makes the videos again with the same edit. |
| 7. Send to review | Browser → server | See "Send to review" below. Each step is remembered, so a failed send continues where it stopped. |

Without `GEMINI_API_KEY`, steps 3–4 use **sample text** (`source: 'demo'`). The videos are still made and can be
downloaded, but they cannot be sent.

## Send to review

The browser does these steps, each as the signed-in editor (`overrideAccess: false`):

1. It uploads the thumbnail and the article image to `media` (`POST /api/media`, alt text = headline).
2. It saves the article: `createAiArticleDraft` (server action) creates an `articles` draft with
   `workflowStatus: 'pending_review'`, the AI's category (else प्रदेश), the place if it exists in `locations`,
   `pushOnPublish: 'skip'`, no author, and a `reviewNote` that says it is an AI draft and lists the facts to check.
   This step is skipped when the AI wrote fewer than 2 paragraphs.
3. It uploads both videos as `footage` through the existing segmented upload (`startFootage` → presigned PUTs →
   `completeFootage`, resumable). The notes say the AI made the video and name the reporter.
4. It saves two `youtube-posts`: `postType` `video` or `short`, `unlisted`, the thumbnail on the full video, the
   edited texts. It then submits both (`pending_review`).

Approval, the 4-point checklist and publishing are unchanged (§9 of the contract and `youtube-studio-plan.md`).
The AI's YouTube texts only fill the form. The admin reads and approves them like any other post.

Sending needs YouTube Studio switched on (`YOUTUBE_STUDIO_ENABLED`) and footage storage (`FOOTAGE_S3_BUCKET`).
Without them the studio says so, and the videos can still be made and downloaded.

## The look and the sound

- **Pictures:** intro (2.4 s full, 1.2 s Short) with the logo, headline, place and date. On the footage: a logo
  bug, a breaking pill, a place pill, a headline card, name strips, key-fact cards and captions. The full video
  also has a ticker. The Short has the headline on top, flashes at its jump cuts and push-ins on emphasis moments.
  The outro (4 s full, 2.5 s Short) shows the logo, "आपकी आवाज़, आपकी खबर", the site and a subscribe pill, then
  fades to black. A landscape clip in the Short sits over a blurred copy of itself instead of being cropped.
- **Colours** follow the brand (logo red, site blue, saffron) and change a little with the AI's mood (breaking,
  serious, neutral, positive, sports).
- **Sound:** the reporter's voice is levelled. A music bed for the mood plays under it and ducks while someone
  speaks. The sound effects (sting, impact, whoosh, swoosh, ding, hit, riser, click) mark the graphics. A limiter
  sits at the end. **All music and effects are generated in code**: no licensed or downloaded audio, so nothing
  can trigger a Content ID claim.

## Outputs

| Output | Size | Format |
|---|---|---|
| Full video | 1920×1080, 30 fps, intro + trimmed report + outro | MP4: H.264 4.5 Mbps, AAC 160 kbps 48 kHz stereo |
| Short | 1080×1920, 30 fps, at most 1.2 + 60 + 2.5 s | same |
| Thumbnail | 1280×720 | JPEG (q 0.9, under YouTube's 2 MB) |
| Article image | 1920×1080 | JPEG; `media` stores it as WebP |

If the browser cannot encode H.264 + AAC, the studio tries H.264 + Opus (MP4), then VP9/VP8 + Opus (WebM). If none
works, it says so before starting. The MP4 is written as fragmented MP4 (fMP4), streamed into memory.

## Where it runs, speed and cost

- **All video work happens in the editor's browser**, so it costs nothing on the server. Use desktop Chrome or
  Edge. The tab must stay open. Measured in development on this PC: a 30 s full video took about 45–50 s and a
  25 s Short about 25 s, so a 5-minute report needs roughly 5–10 minutes. Phones are not a target.
- **The server only runs the AI step** (`POST /api/admin/video-studio/ai`). Each request is one Gemini call under
  80 s (Hostinger stops requests at 120 s). Nothing is stored until "Send to review".
- **Gemini free tier:** each video is 2 requests (transcribe + plan). The free tier has per-minute and per-day
  request limits per model, which Google changes often. When a limit is hit, the studio says the free limit is used up
  and to try again a little later; nothing is lost.
  On the free tier **Google may use the prompts and answers** (here: the reporter's audio and frames) to improve
  its products. The paid tier does not, and costs money per request. Check the current limits and terms before
  relying on it:
  - [Gemini Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing)
  - [Gemini API Free Tier in 2026 (apidog)](https://apidog.com/blog/gemini-api-free-tier/)
  - [gemini-free-tier-limits README](https://github.com/naveencreation/gemini-free-tier-limits/blob/main/README.md)

## Safety rules

- Editors and admins only. The view checks the role, and so do the AI route and every server action.
- Sample text can never be sent (`planProblems`). The AI's facts to check are shown on the result screen and saved
  in the article's review note.
- The rights checkbox must be ticked. The footage upload repeats YouTube Studio's own rights confirmation.
- `containsSyntheticMedia` is `false`. The studio adds graphics, captions, music and cuts to real footage, which
  YouTube does not count as altered or synthetic content. The admin can change it at review.

## Configuration (`apps/web/.env`, names only)

| Variable | Meaning | Default |
|---|---|---|
| `GEMINI_API_KEY` | Google AI Studio key (free tier). Server only. | unset: sample text |
| `GEMINI_MODEL` | Pin a model | newest stable "flash" model the key can use |
| `VIDEO_STUDIO_MAX_MINUTES` | Longest video, 1–60 | `20` |

## Code

| Path | What |
|---|---|
| `src/components/admin/VideoStudioView.tsx` | Admin view (role check, hand-off switch) |
| `src/components/video-studio/` | `StudioApp` (steps and state), `PickStep`, `WorkingStep`, `ResultStep`, `FixDialog`, `SendPanel`, the player, styles |
| `src/app/api/admin/video-studio/ai/route.ts` | AI route (`transcribe`, `plan`) |
| `src/lib/video-studio/gemini.ts`, `prompts.ts` | Gemini REST client and prompts (server only) |
| `src/lib/video-studio/plan.ts` | Pure logic: checking the AI's answer, timeline, overlay timing, sound cues, YouTube texts, `revisePlan` |
| `src/lib/video-studio/render/` | Browser engine: source reading, graphics, audio mix, synthesis (`dsp.ts`), encoder, stills |
| `src/lib/video-studio/actions.ts`, `upload.ts` | Article draft action; media and footage uploads |
| `tests/unit/video-studio.test.ts` | Unit tests for the pure parts |

## Open questions

1. A real run with the AI needs `GEMINI_API_KEY`. So far only the sample-text path has been run end to end.
2. Videos near 20 minutes have not been tried. Browser memory and the AI's answer size grow with the length.
3. Should the studio also take a video a reporter already uploaded (a `footage` row), instead of a file on the
   editor's computer?
4. In the test on 2026-12-04 (the Claude app's browser pane), a rebuild stopped at 0 % while the app window was
   covered, and the page froze. It has not been tried in Chrome with the window minimized. Until then, keep the
   studio's window visible while it works.
