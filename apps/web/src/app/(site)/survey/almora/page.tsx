import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { getPayload } from 'payload'

import config from '@payload-config'
import { formatDateTime } from '@/components/format'
import { Breadcrumbs } from '@/components/Navigation'
import { SurveyForm } from '@/components/survey/SurveyForm'
import styles from '@/components/survey/survey.module.css'
import ui from '@/components/ui.module.css'
import { getSiteSettings } from '@/lib/data'
import { buildListingMetadata, getSiteOrigin, isStagingEnvironment } from '@/lib/seo'
import { SURVEY_COOKIE } from '@/lib/survey/http'
import { DISCLAIMER, SURVEY_PATH } from '@/lib/survey/questions'
import { isSubmissionId, questionsForVisit, surveyState, type SurveySettings } from '@/lib/survey/rules'
import { getSurveySettings } from '@/lib/survey/store'

export const dynamic = 'force-dynamic'

const CLOSED: SurveySettings = { status: 'closed', closesAt: null, sponsor: '' }

async function load() {
  const payload = await getPayload({ config })
  // If the settings cannot be read, the survey is simply shown as closed.
  const settings = await getSurveySettings(payload).catch(() => CLOSED)
  return { settings, state: surveyState(settings) }
}

export async function generateMetadata(): Promise<Metadata> {
  const [{ state }, site] = await Promise.all([load(), getSiteSettings()])
  return buildListingMetadata({
    title: 'अल्मोड़ा की आवाज़ — चुनावी सर्वे 2027',
    description: 'अल्मोड़ा जिले के मतदाता स्थानीय मुद्दों और चुनाव पर अपनी राय दें। बिना नाम, बिना फ़ोन नंबर, लगभग 3 मिनट।',
    path: SURVEY_PATH,
    settings: site,
    noindex: state !== 'open',
  })
}

export default async function AlmoraSurveyPage() {
  const { settings, state } = await load()
  const preview = isStagingEnvironment()
  const answered = !preview && isSubmissionId((await cookies()).get(SURVEY_COOKIE)?.value)

  return (
    <>
      <div className={ui.pageHead}>
        <div className="container">
          <Breadcrumbs items={[{ label: 'होम', href: '/' }, { label: 'अल्मोड़ा सर्वे 2027' }]} />
          <h1 className={ui.pageTitle}>अल्मोड़ा की आवाज़</h1>
          <p className={styles.intro}>चुनावी सर्वे 2027 · अल्मोड़ा जिला · लगभग 3 मिनट</p>
        </div>
      </div>
      <div className={`container ${styles.body}`}>
        {preview && (
          <p className={styles.preview} role="note">
            टेस्ट साइट: यहाँ दिए गए जवाब कहीं दर्ज नहीं होते।
          </p>
        )}
        {preview || state === 'open' ? (
          <SurveyForm questions={questionsForVisit()} answered={answered} shareUrl={`${getSiteOrigin()}${SURVEY_PATH}`} />
        ) : (
          <div className={styles.card} role="status">
            <h2 className={styles.cardTitle}>{state === 'ended' ? 'सर्वे समाप्त हो चुका है' : 'सर्वे अभी बंद है'}</h2>
            <p>{state === 'ended' ? 'भाग लेने वाले सभी पाठकों का धन्यवाद।' : 'सर्वे शुरू होने पर आप यहीं अपनी राय दे सकेंगे।'}</p>
          </div>
        )}
        <section className={styles.notes} aria-label="सर्वे की जानकारी">
          <p>{DISCLAIMER}</p>
          {state === 'open' && settings.closesAt && (
            <p>
              आयोजक: {settings.sponsor} · अंतिम समय: {formatDateTime(settings.closesAt)}
            </p>
          )}
        </section>
      </div>
    </>
  )
}
