# AI news chatbot — Phase 0 spike (Gemini)

**Status: Phase 0 complete (2026-11-30).** All checks are recorded below (findings 1–13). Only the two RPD numbers in finding 13 were cut off in the screenshot; they do not change any decision, because live chat runs on the paid tier.

Throwaway measurement scripts for the Gemini RAG chatbot. They are **not** part of the app, are not built or
deployed, and write nothing to the database or the live site. Articles are read from the public, read-only
`/api/v1` (published content only). Results go to `out/` (git-ignored by `tools/chat-spike/.gitignore`).

Decisions taken with the Phase 0 approval (2026-11-30): chat requires app-user sign-in with an 18+ confirmation;
live chat runs on the **paid** tier. The free tier is fine for these scripts (public article text only — do not
type personal information into them).

## Findings

| # | Finding | Effect on the plan |
|---|---|---|
| 1 | `@google/genai` **3.6.1** (Node ≥ 22, deps: google-auth-library, ws, protobufjs, p-retry; 33 MB installed with `pg`). It exposes **both** `ai.models.generateContentStream` / `embedContent` / `countTokens` **and** `ai.interactions.create`. | Use `models.generateContentStream`: it is stateless. `interactions.create` stores conversations on Google's side unless `store: false`. |
| 2 | Usage fields on `usageMetadata`: `promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, `totalTokenCount`, `cachedContentTokenCount`. Thinking: `config.thinkingConfig.thinkingLevel` = `MINIMAL`/`LOW`/`MEDIUM`/`HIGH`/`XHIGH`. Errors: `ApiError` with `.status`. | These map 1:1 to the `ai-usage` columns and the retry rule (429/500/503). |
| 3 | Live site: **46 published articles** → **198 chunks** with the prototype chunker (1–15 per article, 130–1,001 chars, avg 858). Bodies are plain paragraphs with line breaks. | Backfill is one small job run. 198 × 768 floats ≈ 0.6 MB. |
| 4 | **Dev site streams (2026-11-30).** dev.loklensnews.com is served by Hostinger's CDN (`server: hcdn`, no Cloudflare). SSE 20 × 0.5 s: 22 pieces, first after 1.5 s (cold), total 11.4 s. NDJSON 3 runs: 21–22 pieces, first after ~470 ms. SSE 60 × 1 s: 62 pieces over 60.6 s, not cut off. No `content-encoding` on the streams (the 404 page is `br`). | Streaming SSE over a Next.js route handler works on Hostinger; `?stream=0` stays a fallback only. Production goes through **Cloudflare** and needs one more check before the chatbot launches there. |
| 5 | `apps/web/.env` points at a local Postgres (not running), so the Supabase pgvector check waits for you (step 3). | — |
| 6 | **Chat, `gemini-3.5-flash-lite`, thinking `MINIMAL`, free tier (2026-11-30):** first token 0.77–1.4 s, full answer 0.8–1.6 s, `STOP` every time, 0 thinking tokens. ≈ 2,200 input + 80–200 output tokens with 4 sources of ≤ 1,800 chars. Off-topic → "not found"; a user injection and an injection planted inside a source were both ignored. | Default model confirmed. Paid cost ≈ **$0.001 per answer** (≈ ₹0.08). The 45 s cap is far away. |
| 7 | **Language:** with only a "reply in the user's language" rule, English and Hinglish questions got **Hindi** answers (the sources are Hindi). With a server-side detector (`detectLanguage` in `common.mjs`, 14/14 on samples) and an explicit "Reply language" line, all 8 cases answered in the right language and script, also with a pasted Hindi headline. | `lib/chat/language.ts` detects the language; the prompt names it. Words that are also English (`the`, `to`, `me`) must stay out of the Hinglish word list. |
| 8 | "Not found" answers sometimes still cite a source (`[2]`). | The threshold path (no LLM call) handles most cases; the UI shows only sources that are actually cited, and the prompt says not to cite when nothing is found. |
| 9 | **Embeddings, `gemini-embedding-2` at 768:** vectors are length 768 with norm 1.0000 (normalised). 153 chunks ≈ 54,900 tokens (≈ 360 per chunk, ≈ 2.4 chars per token). **At most 100 texts per `embedContent` call** (400 otherwise). | Batch ≤ 100. All 46 articles ≈ 71k tokens ≈ $0.014 once on the paid tier. |
| 10 | **Free-tier quota:** 100 embeddings **per minute** per project for `gemini-embedding-2`, and **every text in a batch counts**. 429 `RESOURCE_EXHAUSTED` carries `retryDelay` (e.g. 59 s). | The backfill job paces itself (≤ 100 per minute on free tier) and the retry honours `retryDelay`. Chat needs 1 embedding per question. |
| 11 | **Retrieval, 30 articles × 3 questions each (written by Gemini):** recall@1 Hindi 30/30, Hinglish 30/30, English 29/30 (the miss was a near-duplicate article, 0.8417 vs 0.8412); recall@3 100 % everywhere. Correct top scores ≥ 0.763; off-topic top scores ≤ 0.656. | Similarity threshold **0.70** to start (admin setting). No keyword fallback needed for launch. The generated questions are easier than real readers' ones; re-check with real questions on the dev site. |
| 12 | **pgvector on Supabase (SQL Editor, 2026-11-30):** `vector` is offered, default version **0.8.2**, **not installed yet** (line 2: no rows). `current_user = postgres`, CREATE on the database = **true**. | The Phase 2 migration can run `CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions` itself; no dashboard step needed. 0.8.2 has HNSW (`vector` ≤ 2,000 dims), so `vector(768)` + HNSW works. The app connects through the pooler as `postgres.<project>`, which is the same `postgres` role; the migration log will confirm it. |
| 13 | **AI Studio limits, free tier, loklensnews project (screenshot 2026-11-30):** `Gemini 3.5 Flash Lite` **15 RPM, 250K TPM, RPD shown as "50"** (the right edge was cut off; to confirm). `Gemini Embedding 2` **100 RPM, 30K TPM**, RPD cut off ("1…"). Usage at the time: embedding 100/100 RPM and 34.25K/30K TPM (our test run), 346 requests today; Flash Lite 8/15 RPM, 15 requests today. | The free tier cannot serve live chat: about 50 questions a day and 15 a minute in total. This confirms **paid Tier 1** for launch. Embedding is limited by **tokens**: 30K TPM ≈ 80 chunks a minute, so the backfill paces by tokens and texts (≤ 25K tokens and ≤ 90 texts a minute) on the free tier. All 46 articles take about 3 minutes. |

## Step 1: Gemini API key (you)

1. <https://aistudio.google.com/> → **Get API key** → create it in the existing **loklensnews** Google Cloud project.
   This is a Gemini Developer API key; a Google AI Pro subscription does not work here.
2. For live chat later: in the same project turn on billing (Tier 1) and add a **budget alert** in Google Cloud
   Billing (e.g. ₹1,000/month). Not needed for these scripts.
3. Open <https://aistudio.google.com/rate-limit> and note the RPM / TPM / RPD for `gemini-3.5-flash-lite` and
   `gemini-embedding-2` (the docs no longer list them).
4. Copy `.env.example` to `.env` and paste the key into `GEMINI_API_KEY`.

## Step 2: run the measurements

```powershell
cd "C:\My Web Sites\loklens\tools\chat-spike"
npm install
npm run sdk          # no key, no network call: SDK version and methods
npm run chat         # 6 streamed answers: Hindi, English, Hinglish, off-topic, 2 injection attempts
npm run embed        # 15 articles: chunk, embed at 768 dims, recall@1/@3 per language, threshold hint
```

Free-tier cost: ₹0. On the paid tier the two runs together are well under $0.01.

## Step 3: pgvector on Supabase (you, read-only)

Either put the Supabase **session pooler** connection string into `.env` as `DATABASE_URL` and run
`npm run pgvector`, or paste this into the Supabase SQL editor and send me the result:

```sql
SELECT name, default_version, installed_version FROM pg_available_extensions WHERE name = 'vector';
SELECT e.extversion, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector';
SELECT current_user, has_database_privilege(current_user, current_database(), 'CREATE');
```

## Step 4: streaming through Hostinger and Cloudflare (needs your approval)

Approved 2026-11-30. The temporary route `POST /api/chat-probe` is committed on branch `feat/chat-stream-probe`
(worktree `C:\My Web Sites\loklens-chat-probe`, based on `origin/develop`). It is a **404 on any site without
`CHAT_PROBE_SECRET`**, makes no AI or database call, and stops after 60 s. Tested locally: 404 without or with a
wrong secret; SSE and NDJSON both arrive in pieces.

After it is deployed: set `CHAT_PROBE_SECRET` (any long random string) on the dev site, restart, put the same value
in `tools/chat-spike/.env`, then run from the repo root (or this folder) and replace the host. The tool is
`apps/web/scripts/stream-probe.mjs`; if PowerShell blocks `npm.ps1`, type `npm.cmd` instead of `npm`.
Options: `--requests N` (≤ 20), `--concurrency C` (≤ 5), `--count`, `--interval`, `--format`, `--timeout`;
production hosts are refused unless `--allow-production`.

```powershell
cd "C:\My Web Sites\loklens"
```
```powershell
npm run stream-probe -- "https://DEV-HOST/api/chat-probe?count=20&intervalMs=500" POST
```
```powershell
npm run stream-probe -- "https://DEV-HOST/api/chat-probe?count=20&intervalMs=500&format=ndjson" POST
```

Run both through the Cloudflare hostname and, if the dev site has one, its direct `*.hostingersite.com` hostname.
`STREAMED` on both means streaming works; `BUFFERED` means `?stream=0` (one JSON answer) becomes the default.
Done 2026-11-30 (both STREAMED, see finding 4). The route was removed again from `develop` (abfad0c); delete `CHAT_PROBE_SECRET` on the dev site. The probe tool stays for the Cloudflare check on production before launch.

## What to send back

`out/chat-report.json`, `out/embeddings-report.json`, the AI Studio rate limits, and the pgvector result.
They decide: default model and thinking level, the similarity threshold, whether Hinglish retrieval is good enough
(or needs a keyword fallback), and whether `?stream=0` must become the default.
