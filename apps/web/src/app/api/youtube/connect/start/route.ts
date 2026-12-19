import { randomBytes } from 'node:crypto'

import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { checkReporter } from '@/lib/reporter/session'
import { CONNECT_STATE_COOKIE, authorizationUrl } from '@/lib/google/connectFlow'
import { googleOAuthProblems } from '@/lib/google/oauth'
import { youtubeStudioEnabled } from '@/lib/youtube/flags'

const BACK = '/reporter/social?tab=edit'

/** Starts "Connect LokLens YouTube": a signed-in reporter is sent to Google with a one-time state value. */
export async function GET() {
  const back = (msg: string) => NextResponse.redirect(new URL(`${BACK}&connect=${msg}`, process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'))
  if (!youtubeStudioEnabled()) return back('off')
  const check = await checkReporter()
  if (!check.ok) return back('signin')
  const missing = googleOAuthProblems(true)
  if (missing.length) return back('setup')

  const state = randomBytes(32).toString('hex')
  const jar = await cookies()
  jar.set(CONNECT_STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/youtube/connect', maxAge: 600 })
  return NextResponse.redirect(authorizationUrl(state))
}
