import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'

import { META_STATE_COOKIE, checkMetaState, connectWithCode } from '@/lib/meta/connectFlow'
import { checkReporter } from '@/lib/reporter/session'

const BASE = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
const back = (msg: string) => NextResponse.redirect(new URL(`/reporter/social?tab=edit&meta=${msg}`, BASE))

/**
 * Meta sends the reporter back here. The state must match the cookie from /start and belong to this reporter.
 * The code is exchanged on the server; the Page token is stored encrypted and never reaches the browser.
 */
export async function GET(req: NextRequest) {
  const jar = await cookies()
  const cookieValue = jar.get(META_STATE_COOKIE)?.value
  jar.delete({ name: META_STATE_COOKIE, path: '/api/meta/connect' })

  const state = req.nextUrl.searchParams.get('state')
  const code = req.nextUrl.searchParams.get('code')
  if (req.nextUrl.searchParams.get('error')) return back('denied')

  const check = await checkReporter()
  if (!check.ok) return back('signin')
  const { payload, user } = check.session
  if (!state || !code || !checkMetaState(state, cookieValue, user.id as number)) return back('state')

  try {
    const { username } = await connectWithCode(payload, { code, userId: user.id as number })
    return back(`ok&page=${encodeURIComponent(username)}`)
  } catch (err) {
    const message = (err as Error).message
    console.error('[meta connect]', message)
    // The login gave no Page: the reporter must pick the Page on Facebook's Edit settings screen.
    if (message.startsWith('No Facebook Page')) return back('nopage')
    return back('failed')
  }
}
