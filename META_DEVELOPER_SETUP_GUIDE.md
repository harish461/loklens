# Meta Developer Setup Guide (Facebook Pages and Instagram Reels)

This guide lists everything you must set up in the Meta Developer Console so that LokLens can publish one video to
YouTube, Facebook and Instagram from the reporter Social Media Studio.

Meta changes menu names, permission names and API versions often. Before each step, open the official link beside it
and follow the current wording if it differs.

Legend:

- **[YOU]** a console step you do yourself.
- **[SHARE]** a value you send to us (developer). Never post it in chat, email or screenshots. Send it through the
  secure channel we agree on, and rotate it if it was ever pasted in chat.
- **[SERVER]** a value that goes only into the server `.env` (or the production secret store). It must never reach
  browser code.

---

## 0. Before you start

| Item | Needed for | Notes |
|---|---|---|
| Meta (Facebook) account with admin rights on the **LokLens News Facebook Page** | Page publishing | The person who manages the Page must be an admin of it. |
| **Instagram Professional account** (Business or Creator) linked to that Facebook Page | Reels publishing | A personal Instagram account cannot publish through the API. |
| A **Meta Business Portfolio** (recommended) | App ownership and App Review | https://business.facebook.com/ |
| Access to the Meta Developer Console | Everything below | https://developers.facebook.com/ |

---

## 1. Create the Meta Developer App

1. **[YOU]** Open https://developers.facebook.com/apps and sign in with the admin account.
2. **[YOU]** Click **Create App**.
3. **[YOU]** Choose the **use case** that covers Facebook Login for business and the Instagram/Pages content APIs.
   Choose the option that lists **Manage messaging & content on Instagram** and **Facebook Login** (or "Access the
   Facebook and Instagram APIs" in newer consoles). Do not pick a use case for ads, payments or games.
   - Docs: https://developers.facebook.com/docs/development/create-an-app/
4. **[YOU]** Enter an app name such as `LokLens Publisher` and your contact email.
5. **[YOU]** Select the **Business Portfolio** that owns the Page (recommended). Without one you cannot complete
   Business Verification later.
6. **[YOU]** Finish. The app starts in **Development** mode (see section 13).

App name rules: avoid the words "Facebook" and "Instagram" in the app name.

---

## 3. Add and configure Facebook Login

1. **[YOU]** In the app dashboard, open **Use cases → (your use case) → Customize** (or **Add product → Facebook Login**).
2. **[YOU]** Open **Facebook Login → Settings**.
3. **[YOU]** Turn on **Client OAuth login** and **Web OAuth login**.
4. **[YOU]** In **Valid OAuth Redirect URIs**, add these exact values (see section 11):
   - `http://localhost:3000/api/meta/connect/callback` (local development)
   - `https://dev.loklensnews.com/api/meta/connect/callback` (development server)
   - `https://loklensnews.com/api/meta/connect/callback` (production, added later, before go-live)
5. **[YOU]** In **App Domains** (Settings → Basic), add `localhost`, `dev.loklensnews.com` and `loklensnews.com`.
6. **[YOU]** Save changes.
   - Docs: https://developers.facebook.com/docs/facebook-login/web/

---

## 4. Connect the Facebook Page

The reporter's Page must be managed by a person who is an **admin** of the Page.

1. **[YOU]** Open https://www.facebook.com/pages/ and confirm the LokLens News Page exists and you are an admin
   (Page → Settings → Page access → Page roles).
2. **[YOU]** In the Meta Business Suite (https://business.facebook.com/), open **Settings → Accounts → Pages** and check
   that the Page is assigned to your Business Portfolio. Assign it if it is not.
3. **[YOU]** Add yourself as a **Developer** or **Tester** of the app while it is in Development mode:
   App dashboard → **App roles → Roles** → **Add people**.
   - Docs: https://developers.facebook.com/docs/development/build-and-test/app-roles/
4. The LokLens connect flow (which we will build) asks Meta to authorize the Page. You approve it once, in the browser,
   while logged in as the admin.

### 4a. Get the Page ID

- **[YOU]** Page → **About → Page transparency** or **Settings → Page info** shows the Page ID.
- Or in the Graph API Explorer (https://developers.facebook.com/tools/explorer/), run `me/accounts` with the user
  token; each entry has an `id` (the Page ID) and an `access_token` (the Page token).
- Docs: https://developers.facebook.com/docs/pages-api/getting-started/

---

## 5. Set up the Instagram Professional account

1. **[YOU]** In the Instagram app: **Settings and privacy → Account type and tools → Switch to professional account**.
   Choose **Creator** or **Business**. Personal accounts cannot publish through the API.
2. **[YOU]** Link it to the Facebook Page: Instagram app → **Settings → Account center → Add/Manage Accounts** or
   Facebook Page → **Settings → Linked accounts → Instagram** (wording varies).
3. **[YOU]** Confirm in **Meta Business Suite → Settings → Accounts → Instagram accounts** that the Instagram account
   appears under the Business Portfolio and is connected to the Page.
   - Docs: https://developers.facebook.com/docs/instagram-platform/

---

## 6. Connect Instagram to the Facebook Page (API link)

The Instagram Graph API reaches the Instagram Professional account through the Facebook Page it is linked to. No
separate Instagram app is needed if you use Facebook Login.

1. **[YOU]** Make sure the Instagram account is linked to the Page (section 5, step 2).
2. **[YOU]** After the connect flow is built, you will approve the app for both the Page and the Instagram account
   on the same consent screen.

---

## 7. Permissions and access levels

Request only what the features need (principle of least privilege).

| Permission | Used for | Feature |
|---|---|---|
| `pages_show_list` | List the Pages the admin manages (to pick the LokLens Page) | Connect flow |
| `pages_read_engagement` | Read Page details and linked Instagram account | Connect flow |
| `pages_manage_posts` | Create Page posts and videos/Reels on the Page | Facebook publishing |
| `instagram_basic` | Read the Instagram professional account and its ID | Instagram connect |
| `instagram_content_publish` | Create and publish Instagram Reels | Instagram publishing |
| `business_management` | Only if the Page is managed through a Business Portfolio and the connect flow cannot list it | Connect flow (only if needed) |

Access levels:

- **Standard Access**: works for app roles (admins, developers, testers) during Development mode and for people with a
  role on the app.
- **Advanced Access**: required for other Facebook users (the public) to use these permissions in Live mode. It needs
  **App Review** and usually **Business Verification**.
- Check the **App Review → Permissions and Features** page for the current status of each permission.
  - Docs: https://developers.facebook.com/docs/permissions/
  - App Review: https://developers.facebook.com/docs/app-review/

Note: LokLens's reporters are the only people who connect these accounts, so some setups can run with Standard Access
on app roles. Confirm this with us before App Review, because App Review applies to the Live release.

---

## 8. Get the App ID and App Secret

1. **[YOU]** Open **App settings → Basic** (https://developers.facebook.com/apps/ → your app → Settings → Basic).
2. **[YOU]** Copy **App ID**. **[SHARE]**
3. **[YOU]** Click **Show** next to **App secret**, enter your password, and copy it. **[SERVER]** Do not share it in
   chat. Send it only through the secure channel. If it is ever exposed, click **Reset** and tell us.
4. **[YOU]** Set **Privacy Policy URL** and **Terms of Service URL** (required for App Review) to the LokLens policy
   pages on the site (they already exist: `/privacy` and `/terms` once published).
5. **[YOU]** Upload an **App icon** (1024×1024).

Environment variables (server only):

```
META_APP_ID=<App ID>                 # [SHARE] from section 8, then placed in .env by us
META_APP_SECRET=<App secret>         # [SERVER] never in frontend code
META_GRAPH_VERSION=v23.0             # check https://developers.facebook.com/docs/graph-api/changelog/ before go-live
META_OAUTH_REDIRECT_URI=http://localhost:3000/api/meta/connect/callback
```

Never put `META_APP_SECRET` into a `NEXT_PUBLIC_` variable.

---

## 9. Generate the access tokens

We need two kinds of tokens. **Never share the long-lived tokens in chat.**

1. **User access token (short-lived)**: created by the Facebook Login flow when the admin approves the permissions.
2. **Long-lived user token**: exchange the short-lived token for a longer one (about 60 days).
   - `GET https://graph.facebook.com/oauth/access_token?grant_type=fb_exchange_token&client_id=<APP_ID>&client_secret=<APP_SECRET>&fb_exchange_token=<SHORT_TOKEN>`
   - Docs: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/
3. **Page access token**: needed to publish to the Page. Get it from `GET /me/accounts` using the user token. It is
   usually long-lived when the user token is long-lived.
4. **Verify tokens**: https://developers.facebook.com/tools/debug/accesstoken/ shows scopes and expiry.

For Instagram publishing, the Page access token is used with the Instagram account ID (section 10).

Quick manual test (Graph API Explorer, https://developers.facebook.com/tools/explorer/):

- Select your app, click **Generate Access Token**, tick the permissions in section 7, then run `me/accounts`.

Token rules for LokLens:

- Tokens are stored **encrypted on the server** (the same way the YouTube refresh token is stored), never in the browser.
- We refresh the long-lived token before it expires. If it expires, the reporter sees "reconnect Facebook" on the
  Social Media Studio page.

---

## 10. Get the Facebook Page ID and the Instagram Account ID

| ID | How to get it | Use |
|---|---|---|
| Facebook Page ID | `GET /me/accounts` (Page `id`), or Page About page | `POST /{page-id}/video_reels` |
| Instagram account ID | `GET /{page-id}?fields=instagram_business_account` | `POST /{ig-user-id}/media` |

Example checks in the Graph API Explorer:

- `GET /me/accounts`
- `GET /{page-id}?fields=name,instagram_business_account`
- `GET /{ig-user-id}?fields=username,account_type`

Send us the **Page ID** and the **Instagram account ID** and the **Page name** and **Instagram username**. These are
identifiers, not secrets, but still send them through the agreed channel.

---

## 11. OAuth redirect URLs (exact values)

Add these in **Facebook Login → Settings → Valid OAuth Redirect URIs**. The path must match the route we build.

| Environment | Redirect URI |
|---|---|
| Local | `http://localhost:3000/api/meta/connect/callback` |
| Development server | `https://dev.loklensnews.com/api/meta/connect/callback` |
| Production (add before go-live) | `https://loklensnews.com/api/meta/connect/callback` |

Rules:

- Use `https` for every non-local address.
- No trailing slash.
- Each address must exactly match `META_OAUTH_REDIRECT_URI` for that environment.

---

## 12. App Review and Business Verification

- **App Review**: submit each permission in section 7 that needs Advanced Access. For each, give a screen recording of
  how it is used, the step-by-step test instructions, and a clear reason. Docs: https://developers.facebook.com/docs/app-review/submission-guide/
- **Business Verification**: required for Advanced Access. Use the legal name and documents of the organisation
  (LokLens News). Settings → **Business settings → Security Center → Start verification**. Docs:
  https://developers.facebook.com/docs/development/release/business-verification/
- Prepare these before review: privacy policy URL, terms URL, data deletion instructions URL, app icon, screencasts,
  and a test user account for the reviewers (App roles → Test users).

Expect review to take days to weeks. Start it early.

---

## 13. Development Mode versus Live Mode

| Mode | Who can use the app | When to use |
|---|---|---|
| **Development** | Only people with a role on the app (admin, developer, tester) | Building and testing now |
| **Live** | Everyone, once permissions have Advanced Access | Production release |

- The app switch is at the top of the app dashboard. Keep it in **Development** until App Review and Business
  Verification pass.
- In Development mode, publish test videos to the LokLens Page and test Instagram account only.
- Turning on **Live** before App Review can cause permission errors for other users.

---

## 14. Environment variables for Hostinger production

Set these on the production server (Hostinger / Docker environment), never in Git. Values come from the Meta console and
from us.

```
# Meta (Facebook Pages + Instagram)
META_APP_ID=<from section 8>                 # [SHARE]
META_APP_SECRET=<from section 8>             # [SERVER] secret store only
META_GRAPH_VERSION=v23.0                     # confirm current version
META_OAUTH_REDIRECT_URI=https://loklensnews.com/api/meta/connect/callback
META_TOKEN_ENCRYPTION_KEY=<generated by us>  # [SERVER] 64 hex characters, like YOUTUBE_TOKEN_ENCRYPTION_KEY
META_PUBLISHING_ENABLED=false                # set to true only after tests pass
```

Optional identifiers once known (we can also store them in the connection record from the connect flow):

```
META_FACEBOOK_PAGE_ID=<Page ID>              # [SHARE]
META_INSTAGRAM_ACCOUNT_ID=<Instagram ID>     # [SHARE]
```

Do **not** change these existing YouTube variables: `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`,
`YOUTUBE_TOKEN_ENCRYPTION_KEY`.

Development server (`dev.loklensnews.com`) uses the same keys with the development redirect URI.

---

## 15. How to test before production

1. **Local test (Development mode)**
   - Add yourself and the reporter test account as app roles.
   - Start the app locally, sign in as a reporter, click **Connect Facebook**, approve the Page and the Instagram account.
   - Publish a **test video in Private mode** to the Facebook Page (Page videos can be set to not published or private
     in the Page's Video settings if needed; check first on a test post).
2. **Development server test** (`dev.loklensnews.com`): repeat with the development redirect URI.
3. **Instagram Reels test**: use a short vertical video (9:16, 3–60 seconds, MP4 H.264 + AAC, under 300 MB). The video
   must be reachable by a public URL for the duration of publishing. We provide a short-lived signed URL.
4. **Check the results**:
   - Facebook: the Reel appears on the Page; the URL is saved in My Posts.
   - Instagram: the Reel appears on the account; the permalink is saved in My Posts.
   - Errors (wrong permission, expired token, rate limit) show on the platform's card, and Retry works without
     re-uploading to the other platforms.
5. **Before production**: complete App Review (section 12), switch the app to **Live** (section 13), and run the same
   test on the production domain with a small test post.

---

## Summary: what you need to do vs what we need from you

**You do (console):** sections 1–8, 10–13.

**You share with us (through the secure channel):** App ID; the App Secret (only once, and only through the secure
channel); Facebook Page ID and name; Instagram account ID and username; confirmation that Business Portfolio and
Instagram Professional account are set up.

**We do (code):** redirect routes, token storage (encrypted), Page and Instagram selection, publishing services, retry,
My Posts status per platform.

---

## Official references

- Meta for Developers: https://developers.facebook.com/
- Create an app: https://developers.facebook.com/docs/development/create-an-app/
- Facebook Login: https://developers.facebook.com/docs/facebook-login/
- Access tokens: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/
- Permissions reference: https://developers.facebook.com/docs/permissions/
- App Review: https://developers.facebook.com/docs/app-review/
- Business verification: https://developers.facebook.com/docs/development/release/business-verification/
- Graph API changelog (versions): https://developers.facebook.com/docs/graph-api/changelog/
- Graph API Explorer: https://developers.facebook.com/tools/explorer/
- Access token debugger: https://developers.facebook.com/tools/debug/accesstoken/
- Pages API: https://developers.facebook.com/docs/pages-api/
- Facebook Reels publishing: https://developers.facebook.com/docs/video-api/guides/reels-publishing/
- Instagram Platform (content publishing): https://developers.facebook.com/docs/instagram-platform/content-publishing/
- Instagram Reels publishing (Graph API): https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/content-publishing/
- Instagram media endpoint: https://developers.facebook.com/docs/instagram-platform/reference/ig-user/media/
