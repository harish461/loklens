import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { META_STATE_COOKIE, authorizationUrl, metaRedirectUri, newMetaState } from '@/lib/meta/connectFlow'
import { metaConfigProblems } from '@/lib/meta/config'
import { checkReporter } from '@/lib/reporter/session'
import { youtubeStudioEnabled } from '@/lib/youtube/flags'

const BACK = '/reporter/social?tab=edit'

/** Starts "Connect Instagram": a signed-in reporter is sent to Instagram login with a one-time state value. */
export async function GET() {
  const back = (msg: string) =>
    NextResponse.redirect(new URL(`${BACK}&meta=${msg}`, process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'))
  if (!youtubeStudioEnabled()) return back('off')
  const check = await checkReporter()
  if (!check.ok) return back('signin')
  if (metaConfigProblems().length) return back('setup')
  // Instagram login only accepts https addresses; localhost cannot complete the login.
  if (!metaRedirectUri().startsWith('https://')) return back('https')

  const state = newMetaState(check.session.user.id as number)
  const jar = await cookies()
  jar.set(META_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/meta/connect',
    maxAge: 600,
  })
  return NextResponse.redirect(authorizationUrl(state))
}
