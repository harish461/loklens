/**
 * /admin/survey (admins only): totals of the Almora election survey (api-contract §11). The role is checked here on
 * the server. Only group totals exist; small groups are hidden by lib/survey/rules.ts.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { AdminViewServerProps } from 'payload'

import { fromStaffCollection, isAdmin, type MaybeUser } from '@/access'
import { formatDateTime } from '@/components/format'
import { SURVEY_PATH, SURVEY_QUESTIONS } from '@/lib/survey/questions'
import { MIN_GROUP, surveyState } from '@/lib/survey/rules'
import { getSurveyResults, getSurveySettings } from '@/lib/survey/store'
import type { User } from '@/payload-types'

import { adminShell } from './ReviewViews'
import styles from './surveyResults.module.css'

const STATE_LABEL = { open: 'Open', closed: 'Closed', ended: 'Ended (closing time passed)' } as const

export async function SurveyResultsView(props: AdminViewServerProps) {
  const user = props.initPageResult?.req.user as User | null | undefined
  if (!user || !props.initPageResult?.permissions?.canAccessAdmin) redirect('/admin/login?redirect=%2Fadmin%2Fsurvey')
  const viewer = user as unknown as MaybeUser
  if (!isAdmin(viewer) || !fromStaffCollection(viewer)) redirect('/admin')

  const payload = props.initPageResult.req.payload
  const raw = (props.searchParams as Record<string, unknown> | undefined)?.area
  const area = SURVEY_QUESTIONS[0].options.find((o) => o.id === raw)?.id ?? null
  const [settings, results] = await Promise.all([getSurveySettings(payload), getSurveyResults(payload, area)])
  const state = surveyState(settings)

  return adminShell(
    props,
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>Election Survey — अल्मोड़ा 2027</h1>
          <p>
            Status: <strong>{STATE_LABEL[state]}</strong>
            {settings.closesAt ? ` · closes ${formatDateTime(settings.closesAt)}` : ''} · {results.total.toLocaleString('en-IN')} answers
          </p>
        </div>
        <div className={styles.links}>
          <Link href="/admin/globals/survey-settings">Open / close survey</Link>
          <a href={SURVEY_PATH} target="_blank" rel="noopener noreferrer">
            View page
          </a>
        </div>
      </header>

      <p className={styles.warning}>
        Readers chose to take part, so these numbers are not a forecast. Do not show or publish any result in the 48 hours
        before voting ends.
      </p>

      <nav className={styles.areas} aria-label="Area">
        <Link href="/admin/survey" aria-current={area === null ? 'page' : undefined}>
          पूरा जिला ({results.total})
        </Link>
        {results.areas.map((a) =>
          a.hidden ? (
            <span key={a.id} title="Hidden: too few answers">
              {a.label} ({a.total === 0 ? 0 : 'too few'})
            </span>
          ) : (
            <Link key={a.id} href={`/admin/survey?area=${a.id}`} aria-current={area === a.id ? 'page' : undefined}>
              {a.label} ({a.total})
            </Link>
          ),
        )}
      </nav>

      {results.questions ? (
        <div className={styles.grid}>
          {results.questions.map((q) => (
            <section key={q.id} className={styles.card}>
              <h2>{q.label}</h2>
              <p className={styles.answered}>{q.answered} answered</p>
              <table>
                <thead className={styles.srOnly}>
                  <tr>
                    <th scope="col">Option</th>
                    <th scope="col">Share</th>
                    <th scope="col">Answers</th>
                  </tr>
                </thead>
                <tbody>
                  {q.options.map((o) => (
                    <tr key={o.id}>
                      <th scope="row">
                        {o.label}
                        <span className={styles.bar} aria-hidden="true">
                          <span style={{ width: `${o.percent}%` }} />
                        </span>
                      </th>
                      <td>{o.percent}%</td>
                      <td>{o.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      ) : (
        <p className={styles.empty}>Results appear when a group has at least {MIN_GROUP} answers, so that nobody can be identified.</p>
      )}
    </div>,
  )
}
