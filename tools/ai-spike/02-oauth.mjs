// One-time consent by the Google account that manages @loklensnews. Opens a local loopback page, exchanges
// the code and saves YOUTUBE_OAUTH_REFRESH_TOKEN to tools/ai-spike/.env.oauth (git-ignored). The token is
// never printed. Needs: YOUTUBE_OAUTH_CLIENT_ID, YOUTUBE_OAUTH_CLIENT_SECRET (OAuth client of type "Web
// application" with redirect URI http://127.0.0.1:53682/callback).
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

import { getJson, HERE, requireEnv } from './common.mjs'

const env = requireEnv('YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET')
const REDIRECT = 'http://127.0.0.1:53682/callback'
const state = randomBytes(16).toString('hex')

const authUrl =
  'https://accounts.google.com/o/oauth2/v2/auth?' +
  new URLSearchParams({
    client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/youtube.force-ssl',
    access_type: 'offline',
    prompt: 'consent',
    state,
  })

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', REDIRECT)
  if (url.pathname !== '/callback') return void res.writeHead(404).end()
  if (url.searchParams.get('state') !== state) return void res.writeHead(400).end('State mismatch.')
  const code = url.searchParams.get('code')
  if (!code) return void res.writeHead(400).end(`Consent failed: ${url.searchParams.get('error') ?? 'no code'}`)
  try {
    const tokens = await getJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        code,
        client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
        client_secret: env.YOUTUBE_OAUTH_CLIENT_SECRET,
        redirect_uri: REDIRECT,
        grant_type: 'authorization_code',
      }),
    })
    if (!tokens.refresh_token) throw new Error('No refresh token returned (remove the app at myaccount.google.com/permissions and retry).')
    writeFileSync(path.join(HERE, '.env.oauth'), `YOUTUBE_OAUTH_REFRESH_TOKEN=${tokens.refresh_token}\n`, { mode: 0o600 })
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Done. You can close this tab.')
    console.log(`Saved the refresh token to ${path.join(HERE, '.env.oauth')} (not printed). Scope: ${tokens.scope}`)
  } catch (err) {
    res.writeHead(500).end('Token exchange failed; see the terminal.')
    console.error(err.message)
  } finally {
    server.close()
  }
})

server.listen(53682, '127.0.0.1', () => {
  console.log('Sign in as the account that manages the @loklensnews channel (choose the channel/brand account):')
  console.log(authUrl)
})
