/** Survey rules as pure functions (no Payload imports), so they can be unit-tested. api-contract §11. */
import { SURVEY_QUESTIONS, SURVEY_VERSION, type SurveyOption, type SurveyQuestion } from './questions'

export type SurveyAnswers = Record<string, string>

export interface SurveySettings {
  status: 'closed' | 'open'
  closesAt: string | null
  sponsor: string
}

export type SurveyState = 'open' | 'closed' | 'ended'

export function toSurveySettings(doc: Record<string, unknown> | null | undefined): SurveySettings {
  return {
    status: doc?.status === 'open' ? 'open' : 'closed',
    closesAt: typeof doc?.closesAt === 'string' ? doc.closesAt : null,
    sponsor: typeof doc?.sponsor === 'string' ? doc.sponsor.trim() : '',
  }
}

/** Anything missing means closed: the survey never runs without a closing time and a disclosed sponsor. */
export function surveyState(s: SurveySettings, now: number = Date.now()): SurveyState {
  if (s.status !== 'open' || !s.sponsor || !s.closesAt) return 'closed'
  const closes = new Date(s.closesAt).getTime()
  if (Number.isNaN(closes)) return 'closed'
  return now < closes ? 'open' : 'ended'
}

/** Why the survey may not be opened with these settings, or null when it may. */
export function openingProblem(s: { closesAt?: unknown; sponsor?: unknown }, now: number = Date.now()): string | null {
  if (typeof s.sponsor !== 'string' || !s.sponsor.trim()) return 'Before opening, write who runs or pays for the survey.'
  const closes = s.closesAt ? new Date(s.closesAt as string).getTime() : NaN
  if (Number.isNaN(closes)) return 'Before opening, set the closing time.'
  if (closes <= now) return 'The closing time must be in the future.'
  return null
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isSubmissionId(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4.test(value)
}

export type Checked = { ok: true; submissionId: string; answers: SurveyAnswers; bot: boolean } | { ok: false; reason: string }

/** Accepts only known questions with one of their own options. Nothing else from the request is ever kept. */
export function checkSubmission(body: unknown): Checked {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'body' }
  const b = body as Record<string, unknown>
  if (b.version !== SURVEY_VERSION) return { ok: false, reason: 'version' }
  if (b.consent !== true) return { ok: false, reason: 'consent' }
  if (!isSubmissionId(b.submissionId)) return { ok: false, reason: 'submissionId' }
  if (!b.answers || typeof b.answers !== 'object' || Array.isArray(b.answers)) return { ok: false, reason: 'answers' }
  const given = b.answers as Record<string, unknown>
  const answers: SurveyAnswers = {}
  for (const q of SURVEY_QUESTIONS) {
    const value = Object.hasOwn(given, q.id) ? given[q.id] : undefined
    if (value === undefined || value === null || value === '') {
      if (q.required) return { ok: false, reason: q.id }
      continue
    }
    if (typeof value !== 'string' || !q.options.some((o) => o.id === value)) return { ok: false, reason: q.id }
    answers[q.id] = value
  }
  if (Object.keys(given).some((k) => !SURVEY_QUESTIONS.some((q) => q.id === k))) return { ok: false, reason: 'answers' }
  // "website" is a field people never see; only form-filling bots complete it.
  return { ok: true, submissionId: b.submissionId, answers, bot: typeof b.website === 'string' && b.website.length > 0 }
}

/** Party options in a random order (Fisher–Yates); all other options stay where they are. */
export function shuffledOptions(options: readonly SurveyOption[], random: () => number = Math.random): SurveyOption[] {
  const moving = options.filter((o) => o.shuffle)
  for (let i = moving.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[moving[i], moving[j]] = [moving[j], moving[i]]
  }
  let next = 0
  return options.map((o) => (o.shuffle ? moving[next++] : o))
}

export function questionsForVisit(random: () => number = Math.random): SurveyQuestion[] {
  return SURVEY_QUESTIONS.map((q) => ({ ...q, options: shuffledOptions(q.options, random) }))
}

/* ---------------------------------------------------------------- results */

/** Answers of a group smaller than this are never shown, so nobody's answer can be guessed. */
export const MIN_GROUP = 10

export interface CountRow {
  area: string
  question: string
  option: string
  count: number
}

export interface QuestionResult {
  id: string
  label: string
  answered: number
  options: { id: string; label: string; count: number; percent: number }[]
}

export interface SurveyResults {
  total: number
  areas: { id: string; label: string; total: number; hidden: boolean }[]
  /** Null when the chosen group is too small. */
  questions: QuestionResult[] | null
}

/**
 * Areas whose answers stay hidden: those under MIN_GROUP, plus the next smallest one when the hidden areas together
 * are still under MIN_GROUP. Otherwise "all areas minus the visible ones" would reveal the small area.
 */
export function hiddenAreas(totals: { id: string; total: number }[]): Set<string> {
  const sorted = totals.filter((a) => a.total > 0).sort((a, b) => a.total - b.total)
  const hidden = new Set<string>()
  let sum = 0
  for (const a of sorted) {
    if (a.total < MIN_GROUP || (hidden.size > 0 && sum < MIN_GROUP)) {
      hidden.add(a.id)
      sum += a.total
    } else break
  }
  return hidden
}

/** Totals for the whole district, or for one area. Never combines age, gender or any other two answers. */
export function buildResults(rows: CountRow[], area: string | null): SurveyResults {
  const areaQuestion = SURVEY_QUESTIONS[0]
  const totals = areaQuestion.options.map((o) => ({
    id: o.id,
    label: o.label,
    total: rows.filter((r) => r.question === 'area' && r.option === o.id).reduce((n, r) => n + r.count, 0),
  }))
  const hidden = hiddenAreas(totals)
  const total = totals.reduce((n, a) => n + a.total, 0)
  const areas = totals.map((a) => ({ ...a, hidden: a.total === 0 || hidden.has(a.id) }))
  const groupTotal = area ? (totals.find((a) => a.id === area)?.total ?? 0) : total
  if (groupTotal < MIN_GROUP || (area && hidden.has(area))) return { total, areas, questions: null }
  const questions = SURVEY_QUESTIONS.filter((q) => q.id !== 'area').map((q) => {
    const counts = q.options.map((o) => ({
      id: o.id,
      label: o.label,
      count: rows
        .filter((r) => r.question === q.id && r.option === o.id && (!area || r.area === area))
        .reduce((n, r) => n + r.count, 0),
    }))
    const answered = counts.reduce((n, o) => n + o.count, 0)
    return {
      id: q.id,
      label: q.label,
      answered,
      options: counts.map((o) => ({ ...o, percent: answered ? Math.round((o.count / answered) * 1000) / 10 : 0 })),
    }
  })
  return { total, areas, questions }
}
