import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'

import { savePending } from '@/lib/google/connection'
import { CONNECT_STATE_COOKIE, listMyChannels, redirectUri } from '@/lib/google/connectFlow'
import { exchangeAuthCode } from '@/lib/google/oauth'
import { checkReporter } from '@/lib/reporter/session'

const BASE = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
const back = (msg: string) => NextResponse.redirect(new URL(`/reporter/social?tab=edit&connect=${msg}`, BASE))

/**
 * Google sends the reporter back here. The state must match the cookie from /start. The code is exchanged on the
 * server, and the channels on the account are kept (encrypted) until the reporter picks the LokLens channel.
 */
export async function GET(req: NextRequest) {
  const jar = await cookies()
  const expected = jar.get(CONNECT_STATE_COOKIE)?.value
  jar.delete({ name: CONNECT_STATE_COOKIE, path: '/api/youtube/connect' })

  const state = req.nextUrl.searchParams.get('state')
  const code = req.nextUrl.searchParams.get('code')
  if (req.nextUrl.searchParams.get('error')) return back('denied')
  if (!expected || !state || state !== expected || !code) return back('state')

  const check = await checkReporter()
  if (!check.ok) return back('signin')
  const { payload, user } = check.session

  try {
    const { accessToken, refreshToken } = await exchangeAuthCode(code, redirectUri())
    if (!refreshToken) return back('norefresh')
    const channels = await listMyChannels(accessToken)
    if (channels.length === 0) return back('nochannel')
    await savePending(payload, { refreshToken, channels, userId: user.id as number })
    return back('pick')
  } catch (err) {
    console.error('[youtube connect]', (err as Error).message)
    return back('failed')
  }
}
