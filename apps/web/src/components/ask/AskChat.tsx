'use client'

/**
 * AI news chat on the website (/ask, api-contract §10). Readers sign in with their LokLens account (same
 * /api/v1/auth routes as the app), confirm once that they are 18+, then ask questions; the answer streams in.
 *
 * Security: the reader's token stays in this browser's localStorage and is sent only to our own /api/v1 routes.
 * Answers are rendered as plain text (no HTML, no Markdown links); the only links are the source articles
 * returned by the server. No AI key is ever in the browser: the server calls the AI provider.
 */
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { answerLines, citedNumbers, parseSse, splitCitations } from '@/lib/chat/client'

import styles from './AskChat.module.css'

const TOKEN_KEY = 'loklens.reader.token'
const MAX_CHARS = 500
const HISTORY_TURNS = 4

interface Source {
  n: number
  id: number
  title: string
  url: string
  publishedAt: string
}

interface Turn {
  id: number
  question: string
  answer: string
  sources: Source[]
  state: 'thinking' | 'streaming' | 'done' | 'error' | 'stopped'
  notFound?: boolean
  error?: string
}

type Phase = 'checking' | 'signed-out' | 'consent' | 'ready' | 'off'

interface Status {
  enabled: boolean
  consented: boolean
  remainingToday: number
}

const EXAMPLES = ['उत्तराखंड की ताज़ा खबरें क्या हैं?', 'What is the latest news from Dehradun?', 'Kedarnath yatra ke baare mein kya khabar hai?']

const dateFormat = new Intl.DateTimeFormat('hi-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })

function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token)
    else window.localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Private mode without storage: the reader signs in again next time.
  }
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
  return body?.error?.message || fallback
}

/** `page`: the /ask page. `panel`: inside the "Ask LokLens-AI" box (own scroll area, compact). */
export function AskChat({ articleId, variant = 'page' }: { articleId?: number; variant?: 'page' | 'panel' }) {
  const [phase, setPhase] = useState<Phase>('checking')
  const [token, setToken] = useState<string | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const nextId = useRef(1)
  const listEnd = useRef<HTMLDivElement | null>(null)
  const thread = useRef<HTMLDivElement | null>(null)

  const authHeaders = useCallback((t: string | null = token) => ({ 'Content-Type': 'application/json', ...(t ? { Authorization: `JWT ${t}` } : {}) }), [token])

  const applyStatus = useCallback((s: Status) => {
    setRemaining(s.remainingToday)
    setPhase(!s.enabled ? 'off' : s.consented ? 'ready' : 'consent')
  }, [])

  const signOut = useCallback(async () => {
    const t = readToken()
    writeToken(null)
    setToken(null)
    setTurns([])
    setPhase('signed-out')
    if (t) await fetch('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: `JWT ${t}` } }).catch(() => {})
  }, [])

  const loadStatus = useCallback(
    async (t: string) => {
      const res = await fetch('/api/v1/chat/status', { headers: authHeaders(t), cache: 'no-store' }).catch(() => null)
      if (!res) {
        setNotice('इंटरनेट कनेक्शन जांचें और पेज फिर से खोलें।')
        setPhase('signed-out')
        return
      }
      if (res.status === 401) {
        writeToken(null)
        setToken(null)
        setPhase('signed-out')
        return
      }
      if (!res.ok) {
        setPhase('off')
        return
      }
      applyStatus((await res.json()) as Status)
    },
    [applyStatus, authHeaders],
  )

  useEffect(() => {
    // localStorage exists only in the browser, so the saved sign-in is read after the first render.
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      const t = readToken()
      if (!t) {
        setPhase('signed-out')
        return
      }
      setToken(t)
      void loadStatus(t)
    })
    return () => {
      cancelled = true
    }
  }, [loadStatus])

  useEffect(() => {
    // In the panel only the conversation scrolls; on the page the window does.
    if (variant === 'panel' && thread.current) thread.current.scrollTop = thread.current.scrollHeight
    else if (turns.length) listEnd.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [turns, variant])

  async function onSignedIn(newToken: string) {
    writeToken(newToken)
    setToken(newToken)
    setNotice('')
    setPhase('checking')
    await loadStatus(newToken)
  }

  async function confirmAdult() {
    setBusy(true)
    const res = await fetch('/api/v1/chat/consent', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ confirmAdult: true }) }).catch(() => null)
    setBusy(false)
    if (res?.ok) applyStatus((await res.json()) as Status)
    else if (res?.status === 401) await signOut()
    else setNotice(res ? await errorMessage(res, 'पुष्टि नहीं हो सकी।') : 'इंटरनेट कनेक्शन जांचें।')
  }

  const updateTurn = (id: number, patch: (t: Turn) => Partial<Turn>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)))

  async function ask(question: string) {
    const message = question.trim()
    if (!message || busy || !token) return
    const id = nextId.current++
    const history = turns
      .filter((t) => t.state === 'done' && !t.notFound)
      .slice(-(HISTORY_TURNS / 2))
      .flatMap((t) => [
        { role: 'user' as const, text: t.question.slice(0, 1000) },
        { role: 'assistant' as const, text: t.answer.slice(0, 1000) },
      ])
    setTurns((all) => [...all, { id, question: message, answer: '', sources: [], state: 'thinking' }])
    setInput('')
    setNotice('')
    setBusy(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const res = await fetch('/api/v1/chat', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ message, ...(history.length ? { history } : {}), ...(articleId ? { articleId } : {}) }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        if (res.status === 401) {
          await signOut()
          return
        }
        if (res.status === 403) setPhase('consent')
        const msg = await errorMessage(res, 'जवाब नहीं मिल सका। कृपया फिर कोशिश करें।')
        updateTurn(id, () => ({ state: 'error', error: msg }))
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const parsed = parseSse(buffer + decoder.decode(value, { stream: true }))
        buffer = parsed.rest
        for (const e of parsed.events) {
          const data = e.data as Record<string, unknown>
          if (e.event === 'meta') updateTurn(id, () => ({ sources: (data.sources as Source[]) ?? [], state: 'streaming' }))
          else if (e.event === 'delta') updateTurn(id, (t) => ({ answer: t.answer + String(data.text ?? ''), state: 'streaming' }))
          else if (e.event === 'done') {
            updateTurn(id, () => ({ state: 'done', notFound: data.finishReason === 'not_found' }))
            if (typeof data.remainingToday === 'number') setRemaining(data.remainingToday)
          } else if (e.event === 'error') updateTurn(id, () => ({ state: 'error', error: String(data.message ?? '') }))
        }
      }
      updateTurn(id, (t) => (t.state === 'streaming' || t.state === 'thinking' ? { state: 'done' } : {}))
    } catch (err) {
      const stopped = (err as Error)?.name === 'AbortError'
      updateTurn(id, () => (stopped ? { state: 'stopped' } : { state: 'error', error: 'कनेक्शन टूट गया। कृपया फिर कोशिश करें।' }))
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void ask(input)
  }

  // In the panel the steps before the chat get some breathing room; the chat itself fills the panel.
  const pad = (node: ReactNode) => (variant === 'panel' ? <div className={styles.panelPad}>{node}</div> : node)

  if (phase === 'checking') return pad(<p className={styles.muted}>लोड हो रहा है…</p>)
  if (phase === 'off') return pad(<p className={styles.panel}>AI चैट अभी उपलब्ध नहीं है। कृपया बाद में फिर आएं।</p>)
  if (phase === 'signed-out') return pad(<SignIn onSignedIn={onSignedIn} notice={notice} />)

  if (phase === 'consent') {
    return pad(
      <div className={styles.panel}>
        <h2 className={styles.panelTitle}>एक बार पुष्टि करें</h2>
        <p>AI चैट केवल 18 वर्ष या उससे अधिक उम्र के पाठकों के लिए है। जवाब AI द्वारा तैयार होते हैं और उनमें गलती हो सकती है।</p>
        <ConsentForm busy={busy} onConfirm={confirmAdult} />
        {notice && <p className={styles.error} role="alert">{notice}</p>}
        <button type="button" className={styles.linkBtn} onClick={() => void signOut()}>
          साइन आउट
        </button>
      </div>
    )
  }

  return (
    <div className={variant === 'panel' ? `${styles.chat} ${styles.panelChat}` : styles.chat}>
      <div className={styles.thread} ref={thread}>
      {articleId && <p className={styles.context}>आप इस खबर के बारे में पूछ रहे हैं। दूसरी खबरों पर भी सवाल पूछ सकते हैं।</p>}

      {turns.length === 0 && (
        <div className={styles.examples}>
          <p className={styles.muted}>उदाहरण:</p>
          {EXAMPLES.map((q) => (
            <button key={q} type="button" className={styles.chip} onClick={() => void ask(q)} disabled={busy}>
              {q}
            </button>
          ))}
        </div>
      )}

      <ol className={styles.turns} aria-live="polite">
        {turns.map((t) => (
          <li key={t.id} className={styles.turn}>
            <p className={styles.question}>{t.question}</p>
            <Answer turn={t} />
          </li>
        ))}
      </ol>
      <div ref={listEnd} />
      </div>

      <form onSubmit={onSubmit} className={styles.form}>
        <label htmlFor="ask-input" className="visually-hidden">
          आपका सवाल
        </label>
        <textarea
          id="ask-input"
          value={input}
          onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void ask(input)
            }
          }}
          placeholder="अपना सवाल लिखें…"
          rows={2}
          maxLength={MAX_CHARS}
          disabled={remaining === 0}
        />
        {busy ? (
          <button type="button" className={styles.stop} onClick={() => abortRef.current?.abort()}>
            रोकें
          </button>
        ) : (
          <button type="submit" className={styles.send} disabled={!input.trim() || remaining === 0}>
            पूछें
          </button>
        )}
      </form>
      <div className={styles.footer}>
        <span>{remaining === null ? '' : remaining === 0 ? 'आज के सवाल पूरे हो गए। कल फिर आएं।' : `आज ${remaining} सवाल बाकी`}</span>
        <button type="button" className={styles.linkBtn} onClick={() => void signOut()}>
          साइन आउट
        </button>
      </div>
      <p className={styles.disclaimer}>जवाब AI द्वारा लोक Lens की खबरों से तैयार किए जाते हैं और इनमें गलती हो सकती है। पूरी जानकारी के लिए खबर पढ़ें।</p>
      {notice && <p className={styles.error} role="alert">{notice}</p>}
    </div>
  )
}

/**
 * Link to a source article's own page. Same-site URLs become client-side links, so the chat box (which lives in the
 * site layout) stays open with its conversation while the reader reads the article.
 */
function ArticleLink({ url, className, label, children }: { url?: string; className?: string; label?: string; children: ReactNode }) {
  if (!url) return <span className={className}>{children}</span>
  let href = url
  try {
    const u = new URL(url, window.location.origin)
    if (u.origin === window.location.origin) href = u.pathname + u.search
  } catch {
    // keep the absolute URL
  }
  return href.startsWith('/') ? (
    <Link href={href} className={className} aria-label={label}>
      {children}
    </Link>
  ) : (
    <a href={href} className={className} aria-label={label}>
      {children}
    </a>
  )
}

function Answer({ turn }: { turn: Turn }) {
  if (turn.state === 'thinking') return <p className={styles.muted}>खबरें खोजी जा रही हैं…</p>
  if (turn.state === 'error') return <p className={styles.error}>{turn.error || 'जवाब नहीं मिल सका। कृपया फिर कोशिश करें।'}</p>
  const cited = citedNumbers(turn.answer, turn.sources.length)
  const shown = turn.sources.filter((s) => cited.includes(s.n))
  return (
    <div className={styles.answer}>
      {answerLines(turn.answer).map((line, i) =>
        line === '' ? (
          <br key={i} />
        ) : (
          <p key={i}>
            {splitCitations(line, turn.sources.length).map((part, j) =>
              part.type === 'text' ? (
                <span key={j}>{part.text}</span>
              ) : (
                <ArticleLink key={j} url={turn.sources[part.n - 1]?.url} className={styles.cite} label={`स्रोत ${part.n}: ${turn.sources[part.n - 1]?.title ?? ''}`}>
                  {part.n}
                </ArticleLink>
              ),
            )}
          </p>
        ),
      )}
      {turn.state === 'streaming' && <span className={styles.cursor} aria-hidden="true" />}
      {turn.state === 'stopped' && <p className={styles.muted}>जवाब रोक दिया गया।</p>}
      {shown.length > 0 && (
        <ul className={styles.sources} aria-label="स्रोत खबरें">
          {shown.map((s) => (
            <li key={s.n}>
              <ArticleLink url={s.url}>
                <span className={styles.sourceN}>{s.n}</span>
                <span className={styles.sourceTitle}>{s.title}</span>
                <span className={styles.sourceDate}>{dateFormat.format(new Date(s.publishedAt))}</span>
              </ArticleLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ConsentForm({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const [checked, setChecked] = useState(false)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (checked) onConfirm()
      }}
      className={styles.consent}
    >
      <label className={styles.check}>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>मैं पुष्टि करता/करती हूँ कि मेरी उम्र 18 वर्ष या उससे अधिक है।</span>
      </label>
      <button type="submit" className={styles.send} disabled={!checked || busy}>
        आगे बढ़ें
      </button>
    </form>
  )
}

function SignIn({ onSignedIn, notice }: { onSignedIn: (token: string) => Promise<void>; notice: string }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const path = mode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register'
    const body = mode === 'login' ? { email, password } : { name, email, password }
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    setBusy(false)
    if (!res) return setError('इंटरनेट कनेक्शन जांचें।')
    if (!res.ok) return setError(await errorMessage(res, 'साइन इन नहीं हो सका।'))
    const data = (await res.json()) as { token?: string }
    if (data.token) await onSignedIn(data.token)
  }

  return (
    <div className={styles.panel}>
      <h2 className={styles.panelTitle}>{mode === 'login' ? 'साइन इन करें' : 'नया खाता बनाएं'}</h2>
      <p className={styles.muted}>AI चैट के लिए अपने लोक Lens खाते से साइन इन करें — वही खाता जो ऐप में चलता है।</p>
      <form onSubmit={submit} className={styles.signin}>
        {mode === 'register' && (
          <label>
            नाम
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
          </label>
        )}
        <label>
          ईमेल
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label>
          पासवर्ड
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </label>
        <button type="submit" className={styles.send} disabled={busy}>
          {busy ? 'कृपया रुकें…' : mode === 'login' ? 'साइन इन' : 'खाता बनाएं'}
        </button>
      </form>
      {(error || notice) && (
        <p className={styles.error} role="alert">
          {error || notice}
        </p>
      )}
      <button type="button" className={styles.linkBtn} onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
        {mode === 'login' ? 'खाता नहीं है? नया खाता बनाएं' : 'पहले से खाता है? साइन इन करें'}
      </button>
    </div>
  )
}
