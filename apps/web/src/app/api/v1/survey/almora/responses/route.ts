import { getPayload } from 'payload'

import config from '@payload-config'
import { isStagingEnvironment } from '@/lib/seo'
import { clientAddress, isSameSite, readSmallJson, readToken, surveyError, surveyJson, tokenCookie } from '@/lib/survey/http'
import { checkSubmission, surveyState } from '@/lib/survey/rules'
import { getSurveySettings, saveResponse, withinLimits } from '@/lib/survey/store'

/**
 * POST /api/v1/survey/almora/responses (api-contract §11). Web only: called by our own survey page.
 * Never log the body or the answers here.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isSameSite(request.headers)) return surveyError(403, 'FORBIDDEN', 'यह फ़ॉर्म केवल loklensnews.com पर भरा जा सकता है।')
    const checked = checkSubmission(await readSmallJson(request))
    if (!checked.ok) return surveyError(422, 'VALIDATION', 'कृपया सहमति दें, अपना विधानसभा क्षेत्र चुनें और फिर कोशिश करें।')

    // The dev site shares the live database, so it must never record an answer.
    if (isStagingEnvironment()) return surveyJson(200, { ok: true, preview: true })
    if (checked.bot) return surveyJson(201, { ok: true })

    const payload = await getPayload({ config })
    if (surveyState(await getSurveySettings(payload)) !== 'open') return surveyError(409, 'SURVEY_CLOSED', 'सर्वे अभी बंद है।')
    if (!(await withinLimits(payload, clientAddress(request.headers)))) {
      return surveyError(429, 'TOO_MANY_REQUESTS', 'अभी बहुत लोग जवाब भेज रहे हैं। कृपया कुछ देर बाद कोशिश करें।', { 'Retry-After': '300' })
    }
    const token = readToken(request.headers) ?? checked.submissionId
    const saved = await saveResponse(payload, token, checked.answers)
    const cookie = { 'Set-Cookie': tokenCookie(token) }
    if (!saved) return surveyError(409, 'ALREADY_SUBMITTED', 'इस ब्राउज़र से जवाब पहले ही दर्ज हो चुका है।', cookie)
    return surveyJson(201, { ok: true }, cookie)
  } catch (err) {
    console.error('[LokLens survey] submission failed:', err instanceof Error ? err.name : 'unknown error')
    return surveyError(500, 'SERVER_ERROR', 'जवाब दर्ज नहीं हो सका। कृपया फिर कोशिश करें।')
  }
}
