# AI News Studio — Phase 0 spike

Throwaway measurement scripts (plan: `docs/ai-news-studio-plan.md`, Phase 0). They are **not** part of the app,
are not built or deployed, and change nothing in the database or on the live site. Keys go into
`tools/ai-spike/.env` (git-ignored, copy from `.env.example`). The scripts never print key values.

## Step 1: create the accounts and keys (you)

### A. Google Cloud (YouTube)
1. Go to <https://console.cloud.google.com/> → create a project, e.g. "LokLens AI Studio".
2. APIs & Services → Library → enable **YouTube Data API v3**.
3. Credentials → Create credentials → **API key** → restrict it to "YouTube Data API v3". Put it in `.env`
   as `YOUTUBE_API_KEY`.
4. OAuth consent screen: user type **External**, app name "LokLens AI Studio", your support email, scope
   `.../auth/youtube.force-ssl`. Then set the publishing status to **In production**. In "Testing" mode
   Google expires refresh tokens after 7 days. If Google asks for verification, note what it asks for; that is
   one of the Phase 0 findings.
5. Credentials → Create credentials → **OAuth client ID** → type "Web application" → authorised redirect URI
   `http://127.0.0.1:53682/callback`. Put the client ID and secret in `.env`.

### B. Anthropic (article writing)
1. <https://console.anthropic.com/> → create an organisation, add billing, and set a **monthly spend limit**
   (e.g. $20 for testing).
2. API keys → create a key named "loklens-ai-spike" → `ANTHROPIC_API_KEY` in `.env`.

### C. Google AI Studio (editorial image)
1. <https://aistudio.google.com/> → Get API key (you can use the same Google Cloud project) → `GEMINI_API_KEY`.
   Image generation needs the paid tier (billing on the project).
2. On <https://aistudio.google.com/docs/pricing>, choose an image model that supports **2K** output and copy
   its exact model ID into `IMAGE_MODEL`. Note: Imagen 4 has been shut down, and 1K images are too narrow
   for our 1200 px rule.

## Step 2: run the measurements

```powershell
cd "C:\My Web Sites\loklens\tools\ai-spike"
npm install
npm run videos                       # 2 quota units: newest 50 uploads, durations, caption flags
npm run oauth                        # once: sign in as the account that manages @loklensnews
npm run captions -- ID1 ID2 ID3      # 3 long videos; ~750 quota units
npm run article -- out/ID1.txt       # one article: tokens, seconds, USD (repeat for ID2, ID3)
npm run image -- out/ID1.article.json   # one image: size, seconds
```

Expected total cost for the whole spike: under $2.

## Step 3: what to send back

Paste the terminal output (it contains no secrets) and open `out/*.article.json` to judge the Hindi quality.
These questions decide the next phases:

1. Can the owner account download captions, including the auto-generated (ASR) Hindi track? How noisy is it?
2. Prompt tokens, output tokens and USD per article; seconds per article (must stay well under ~90 s).
3. Is the Hindi article usable after light editing? Are quotes really verbatim?
4. Image width ≥ 1200 px, style acceptable, seconds and price per image.
5. Did Google require app verification for the OAuth scope?

Delete `tools/ai-spike/.env` and `.env.oauth` when the spike is done, or move the values to the Hostinger
environment in Phase 8.
