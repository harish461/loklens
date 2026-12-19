// Phase 4 live check against a deployed site (default: the dev site). Signs in as the test reader from .env
// (CHAT_TEST_EMAIL / CHAT_TEST_PASSWORD), never prints the token, and asks the questions given on the command line.
//   node --env-file=.env 06-live-chat.mjs status
//   node --env-file=.env 06-live-chat.mjs consent
//   node --env-file=.env 06-live-chat.mjs ask "सवाल 1" "question 2" ...
//   node --env-file=.env 06-live-chat.mjs ask-json "सवाल"          (?stream=0)
import { requireEnv } from './common.mjs'

const SITE = (process.env.CHAT_SITE || 'https://dev.loklensnews.com').replace(/\/+$/, '')
if (/^https:\/\/(www\.)?loklensnews\.com$/.test(SITE)) {
  console.error('Refusing to test production. Chatbot tests run on the dev site.')
  process.exit(2)
}
const { CHAT_TEST_EMAIL, CHAT_TEST_PASSWORD } = requireEnv('CHAT_TEST_EMAIL', 'CHAT_TEST_PASSWORD')
const [command = 'status', ...questions] = process.argv.slice(2)

const login = await fetch(`${SITE}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: CHAT_TEST_EMAIL, password: CHAT_TEST_PASSWORD }),
})
if (!login.ok) {
  console.error('login failed', login.status)
  process.exit(1)
}
const { token } = await login.json()
const auth = { Authorization: `JWT ${token}`, 'content-type': 'application/json' }

const show = async (label, res) => console.log(label, res.status, res.headers.get('retry-after') ? `Retry-After ${res.headers.get('retry-after')}` : '', await res.text())

if (command === 'status') await show('status', await fetch(`${SITE}/api/v1/chat/status`, { headers: auth }))
if (command === 'consent') await show('consent', await fetch(`${SITE}/api/v1/chat/consent`, { method: 'POST', headers: auth, body: JSON.stringify({ confirmAdult: true }) }))

if (command === 'ask-json') {
  for (const q of questions) {
    const t0 = Date.now()
    const res = await fetch(`${SITE}/api/v1/chat?stream=0`, { method: 'POST', headers: auth, body: JSON.stringify({ message: q }) })
    const body = await res.json()
    console.log(`\nQ: ${q}\n${res.status} in ${Date.now() - t0} ms`, JSON.stringify({ ...body, sources: body.sources?.map((s) => ({ n: s.n, title: s.title, url: s.url })) }, null, 1))
  }
}

if (command === 'ask') {
  for (const q of questions) {
    const t0 = Date.now()
    const res = await fetch(`${SITE}/api/v1/chat`, { method: 'POST', headers: auth, body: JSON.stringify({ message: q }) })
    if (res.status !== 200) {
      await show(`\nQ: ${q}\n`, res)
      continue
    }
    let buffer = ''
    let firstText = null
    let answer = ''
    const events = []
    const decoder = new TextDecoder()
    for await (const piece of res.body) {
      buffer += decoder.decode(piece, { stream: true })
      let cut
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 2)
        const event = /^event: (.*)$/m.exec(block)?.[1]
        const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null')
        events.push({ event, data, at: Date.now() - t0 })
        if (event === 'delta') {
          firstText ??= Date.now() - t0
          answer += data.text
        }
      }
    }
    const meta = events.find((e) => e.event === 'meta')
    const end = events.at(-1)
    console.log(`\nQ: ${q}`)
    console.log(`  ${res.headers.get('content-type')} | meta after ${meta?.at} ms, first text after ${firstText} ms, total ${Date.now() - t0} ms, ${events.length} events`)
    console.log(`  language ${meta?.data?.language} | sources: ${JSON.stringify((meta?.data?.sources ?? []).map((s) => `[${s.n}] ${s.title.slice(0, 50)}`))}`)
    console.log(`  answer: ${answer.replace(/\s+/g, ' ')}`)
    console.log(`  end: ${end?.event} ${JSON.stringify(end?.data)}`)
  }
}
