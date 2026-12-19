# YouTube Studio Release 1: Phase 0 spike

Throwaway measurement scripts for `docs/youtube-studio-plan.md` (Phase 0). They are **not** part of the app.
Nothing here is built or deployed, and nothing touches the database or the live site. The scripts never
print key values or tokens.

Every test video is uploaded as **unlisted** or **private**, never public, with subscriber notifications off.
Each one is recorded in `out/uploads.json`. The thumbnail and delete scripts refuse any video not in that file.

## Step 1: accounts and keys (you)

### A. Google (shared with the AI News Studio spike)
If you already did `tools/ai-spike/README.md` step A and ran `npm run oauth` there, skip to B. These scripts
load `tools/ai-spike/.env` and `.env.oauth` automatically: one OAuth client and one refresh token for both.
Otherwise:
1. Follow `tools/ai-spike/README.md` step A, points 1, 2, 4 and 5. The API key is not needed here. The
   consent screen must be **In production**, with scope `youtube.force-ssl`.
2. `cd tools/ai-spike; npm install; npm run oauth`. Sign in and choose the **@loklensnews brand account**.

### B. Verify the channel
YouTube Studio → Settings → Channel → Feature eligibility → verify with a phone number. Without this,
custom thumbnails fail with 403 and videos over 15 minutes are refused.

### C. Supabase (done 2026-11-27)
The private `loklens-footage` bucket exists. The project is on Free, where each object is capped at 50 MB
(confirmed), so footage is stored as ≤45 MB **segments** under `spike/<id>/` with a `manifest.json`. The S3
keys come from `apps/web/.env`; only the `S3_*` lines are read.

### D. AI (skipped for now)
AI metadata is deferred (user decision, 2026-11-27): editors type the title, description and tags. `06-metadata.mjs`
supports the Gemini free tier (`GEMINI_API_KEY`) or Anthropic, but it is not part of the current run.

### E. Test material
- A **landscape** news clip (1–3 minutes, ideally 100–300 MB) that LokLens owns.
- A **vertical** clip under 3 minutes, for the Short.
- One image for the thumbnail (any JPG/PNG/WebP, landscape).


## Step 2: run

```powershell
cd "C:\My Web Sites\loklens\tools\youtube-spike"
copy .env.example .env
npm install
```

```powershell
npm run channel
```
1 unit. Shows the right channel and its verification state.

```powershell
npm run footage
```
Open http://127.0.0.1:53683 and upload the landscape clip (it is cut into 45 MB segments). To test resume, reload mid-upload and pick the same file. Note the `spike/<id>` prefix it prints.

```powershell
npm run upload -- --from-s3 spike/<id>
```
The real path: segments in S3 → this machine → YouTube, in 60 s steps (unlisted).

```powershell
npm run upload -- "D:\clips\vertical.mp4" --short
```
The Short, uploaded straight from disk.

```powershell
npm run status
```
Processing state and real privacy (shows the private lock if it applies).

```powershell
npm run thumbnail -- <landscapeVideoId> "D:\clips\thumb.jpg"
```

```powershell
npm run thumbnail -- <shortVideoId> "D:\clips\thumb.jpg" --short
```

Afterwards, delete each test video (add `--yes` to actually delete) and the test object:

```powershell
npm run delete -- <videoId> --yes
```

```powershell
npm run footage -- --delete spike/<id>
```

YouTube quota used: about 2 uploads in the upload bucket (100 a day), plus about 200 units of the 10,000. Cost: $0.

## Step 3: what to send back

Paste the terminal output (it contains no secrets) and the text log from the footage page. These answers decide
Phases 3, 4 and 7:

1. **Channel:** is it the right channel, and is `longUploadsStatus` "allowed"?
2. **Private lock:** did the unlisted uploads stay unlisted, or show "Private (locked)"?
3. **Browser segments:** did every segment PUT work from the browser? Did it pass on Slow 4G? Did resume skip finished segments?
4. **Footage privacy:** did the footage bucket's public URL return an error? Is the media bucket public? (informational)
5. **Throughput:** MB/s per 60 s step, S3 read time vs YouTube time. This sets the chunk size per cron run.
6. **Thumbnails:** did they work on the normal video, and on the Short?
7. **Shorts:** did the vertical clip appear under the channel's Shorts tab?


Not covered here: the speed from **Hostinger's** network. The upload test runs on your machine. Hostinger is
measured in Phase 7 on the deployed app, with the kill switch on and private uploads.

Delete `.env` when done, or keep it only on this machine. Nothing in this folder is committed.
