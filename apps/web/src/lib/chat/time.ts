/**
 * Time questions for the AI chat (api-contract §10 "Time questions"). Vector search matches meaning, so
 * "kal kya hua tha" or "latest news" match no article by topic; the server instead takes the newest LokLens articles
 * from the period the reader names. Pure and dependency-free, so it is easy to test.
 *
 * Periods are India calendar days (Asia/Kolkata, UTC+05:30, no daylight saving).
 * Note: Hindi "kal" / "कल" means both yesterday and tomorrow; in news questions it almost always means yesterday.
 */

export type TimeKind = 'today' | 'yesterday' | 'week' | 'latest'

export interface TimeWindow {
  kind: TimeKind
  from: Date
  to: Date
  /** The question also names a topic ("kal Dehradun mein kya hua"): search by meaning within the period. */
  hasTopic: boolean
}

const IST_OFFSET_MS = 330 * 60_000
const DAY_MS = 86_400_000

/** Words (lower-case, NFC) that name a period. Multi-word phrases are matched first. */
const PHRASES: [RegExp, TimeKind][] = [
  [/\b(this|last|past)\s+week\b/, 'week'],
  [/\b(is|pichhle|pichle|iss)\s+(hafte|hafta|saptah)\b/, 'week'],
  [/(इस|पिछले)\s+(हफ्ते|हफ़्ते|सप्ताह)/, 'week'],
  [/\bkal\s+raat\b|कल\s+रात/, 'yesterday'],
]

const WORDS: Record<string, TimeKind> = {
  // today
  aaj: 'today', aj: 'today', today: 'today', tonight: 'today', 'आज': 'today',
  // yesterday
  kal: 'yesterday', kl: 'yesterday', yesterday: 'yesterday', 'कल': 'yesterday',
  // this week
  week: 'week', hafte: 'week', hafta: 'week', saptah: 'week', 'हफ्ते': 'week', 'हफ़्ते': 'week', 'सप्ताह': 'week',
  // latest / now
  latest: 'latest', recent: 'latest', recently: 'latest', newest: 'latest', current: 'latest', breaking: 'latest',
  taaza: 'latest', taza: 'latest', tazaa: 'latest', taazaa: 'latest', abhi: 'latest', aajkal: 'latest',
  'ताज़ा': 'latest', 'ताजा': 'latest', 'ताज़ी': 'latest', 'ताजी': 'latest', 'अभी': 'latest', 'आजकल': 'latest',
  'हाल': 'latest', 'ब्रेकिंग': 'latest',
}

/** Words that carry no topic in a news question (question words, "news", the state's name, fillers). */
const GENERIC = new Set(
  (
    'kya kyaa hai hain hua hui hue tha thi the ki ka ke ko se mein me par aur ya news khabar khabre khabren khabrein ' +
    'khabron samachar update updates batao bataiye bataye bata sunao kuch koi naya nayi nai sab saari sari ' +
    'what whats is are was were a an of in on at about tell me any happened happening there show give please ' +
    'from top main big important headlines headline todays today\'s kripya uttarakhand loklens lok lens ' +
    'क्या है हैं हुआ हुई हुए था थी थे की का के को से में पर और खबर खबरें ख़बर ख़बरें खबरों ख़बरों समाचार ' +
    'बताओ बताइए बताएं बताएँ कुछ कोई नया नई नए सब सारी मुख्य बड़ी बड़ी प्रमुख उत्तराखंड लोकलेंस लोक'
  ).split(/\s+/),
)

function istStartOfDay(now: Date): number {
  const ist = now.getTime() + IST_OFFSET_MS
  return ist - (ist % DAY_MS) - IST_OFFSET_MS
}

function windowFor(kind: TimeKind, now: Date): { from: Date; to: Date } {
  const today = istStartOfDay(now)
  switch (kind) {
    case 'today':
      return { from: new Date(today), to: now }
    case 'yesterday':
      return { from: new Date(today - DAY_MS), to: new Date(today) }
    case 'week':
      return { from: new Date(now.getTime() - 7 * DAY_MS), to: now }
    case 'latest':
      return { from: new Date(now.getTime() - 2 * DAY_MS), to: now }
  }
}

const PRIORITY: TimeKind[] = ['yesterday', 'today', 'week', 'latest']

function tokens(text: string): string[] {
  return text.match(/[\p{L}\p{M}\p{N}']+/gu) ?? []
}

/** The period a question asks about, or null when it names none. */
export function detectTimeWindow(message: string, now: Date = new Date()): TimeWindow | null {
  let text = message.normalize('NFC').toLowerCase()
  const kinds = new Set<TimeKind>()
  for (const [re, kind] of PHRASES) {
    if (re.test(text)) {
      kinds.add(kind)
      text = text.replace(re, ' ')
    }
  }
  const rest: string[] = []
  for (const raw of tokens(text)) {
    const t = raw.replace(/'s$/, '')
    const kind = WORDS[t]
    if (kind) kinds.add(kind)
    else rest.push(t)
  }
  if (kinds.size === 0) return null

  // Several periods ("aaj aur kal"): cover all of them, labelled by the most specific.
  const ordered = PRIORITY.filter((k) => kinds.has(k))
  const windows = ordered.map((k) => windowFor(k, now))
  const from = new Date(Math.min(...windows.map((w) => w.from.getTime())))
  const to = new Date(Math.max(...windows.map((w) => w.to.getTime())))

  const hasTopic = rest.some((t) => !GENERIC.has(t) && !/^\d+$/.test(t) && (/[a-z]/.test(t) ? t.length >= 3 : t.length >= 2))
  return { kind: ordered[0], from, to, hasTopic }
}

const DATE_EN = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** "3 December 2026" in India time, for the prompt. */
export function indiaDate(date: Date): string {
  return DATE_EN.format(date)
}

const PERIOD_EN: Record<TimeKind, string> = {
  today: 'today',
  yesterday: 'yesterday',
  week: 'the last 7 days',
  latest: 'the last 2 days',
}

/** English description of the period for the prompt (the model replies in the reader's language). */
export function periodLabel(window: TimeWindow): string {
  // A single day is named as that day ("yesterday (2 December 2026)"); `to` of a past day is the next midnight.
  if (window.kind === 'today' || window.kind === 'yesterday') return `${PERIOD_EN[window.kind]} (${indiaDate(window.from)}, India time)`
  return `${PERIOD_EN[window.kind]} (${indiaDate(window.from)} to ${indiaDate(window.to)}, India time)`
}
