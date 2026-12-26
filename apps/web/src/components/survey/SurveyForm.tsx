'use client'

import { useEffect, useRef, useState } from 'react'

import { ShareBar } from '@/components/ShareBar'
import { GA_MEASUREMENT_ID } from '@/lib/analytics'
import { CONSENT_TEXT, SURVEY_VERSION, type SurveyQuestion } from '@/lib/survey/questions'

import styles from './survey.module.css'

const STEPS = ['आपका क्षेत्र', 'आपकी राय', 'मतदान', 'आपके बारे में'] as const

type Result = 'thanks' | 'already' | 'closed' | 'preview'

const RESULT_TEXT: Record<Result, { title: string; text: string }> = {
  thanks: { title: 'धन्यवाद! आपका जवाब दर्ज हो गया', text: 'आपकी राय बिना नाम के दर्ज की गई है।' },
  already: { title: 'इस ब्राउज़र से जवाब दर्ज हो चुका है', text: 'एक ब्राउज़र से एक ही बार जवाब दिया जा सकता है। भाग लेने के लिए धन्यवाद।' },
  closed: { title: 'सर्वे अब बंद हो गया है', text: 'आपका जवाब दर्ज नहीं हुआ। भाग लेने की इच्छा के लिए धन्यवाद।' },
  preview: { title: 'टेस्ट पूरा हुआ', text: 'फ़ॉर्म सही चल रहा है। यह टेस्ट साइट है, इसलिए कोई जवाब दर्ज नहीं हुआ।' },
}

/** crypto.randomUUID needs HTTPS; getRandomValues also works on a phone opening the local test address. */
function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function SurveyForm({ questions: initial, answered, shareUrl }: { questions: SurveyQuestion[]; answered: boolean; shareUrl: string }) {
  // Kept from the first render, so the party order never changes while someone is answering.
  const [questions] = useState(initial)
  const [step, setStep] = useState(1)
  const [consent, setConsent] = useState(false)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<Result | null>(answered ? 'already' : null)
  const submissionId = useRef<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const trap = useRef<HTMLInputElement>(null)
  const moved = useRef(false)

  // Google Analytics may already be running from an earlier page of this visit: silence it while the survey is open.
  useEffect(() => {
    const flags = window as unknown as Record<string, boolean>
    flags[`ga-disable-${GA_MEASUREMENT_ID}`] = true
    return () => {
      flags[`ga-disable-${GA_MEASUREMENT_ID}`] = false
    }
  }, [])

  useEffect(() => {
    if (moved.current) heading.current?.focus()
  }, [step, result])

  function go(to: number) {
    moved.current = true
    setError('')
    setStep(to)
  }

  function next() {
    if (step === 1 && !answers.area) return setError('कृपया अपना विधानसभा क्षेत्र चुनें।')
    if (step === 1 && !consent) return setError('आगे बढ़ने के लिए सहमति ज़रूरी है।')
    if (step < STEPS.length) return go(step + 1)
    void send()
  }

  async function send() {
    submissionId.current ??= newId()
    setSending(true)
    setError('')
    try {
      const res = await fetch('/api/v1/survey/almora/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: SURVEY_VERSION, submissionId: submissionId.current, consent, answers, website: trap.current?.value ?? '' }),
      })
      const body = (await res.json().catch(() => null)) as { preview?: boolean; error?: { code?: string; message?: string } } | null
      moved.current = true
      if (res.ok) return setResult(body?.preview ? 'preview' : 'thanks')
      if (body?.error?.code === 'ALREADY_SUBMITTED') return setResult('already')
      if (body?.error?.code === 'SURVEY_CLOSED') return setResult('closed')
      setError(body?.error?.message ?? 'जवाब दर्ज नहीं हो सका। कृपया फिर कोशिश करें।')
    } catch {
      setError('इंटरनेट कनेक्शन नहीं मिला। आपके जवाब यहीं हैं, कृपया फिर कोशिश करें।')
    } finally {
      setSending(false)
    }
  }

  if (result) {
    return (
      <div className={styles.card}>
        <h2 ref={heading} tabIndex={-1} className={styles.cardTitle}>
          {RESULT_TEXT[result].title}
        </h2>
        <p>{RESULT_TEXT[result].text}</p>
        {(result === 'thanks' || result === 'already') && (
          <>
            <p>यह सर्वे अल्मोड़ा जिले के दूसरे मतदाताओं तक भी पहुँचाएँ:</p>
            <ShareBar url={shareUrl} title="अल्मोड़ा की आवाज़ — चुनावी सर्वे 2027" />
          </>
        )}
      </div>
    )
  }

  return (
    <form
      className={styles.card}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!sending) next()
      }}
    >
      <p className={styles.progressText}>
        चरण {step} / {STEPS.length}
      </p>
      <div className={styles.progress} aria-hidden="true">
        <span style={{ width: `${(step / STEPS.length) * 100}%` }} />
      </div>
      <h2 ref={heading} tabIndex={-1} className={styles.cardTitle}>
        {STEPS[step - 1]}
      </h2>
      {step === 1 && (
        <div className={styles.privacy}>
          <p>
            यह सर्वे अल्मोड़ा जिले के 18 वर्ष या अधिक उम्र के पंजीकृत मतदाताओं के लिए है। हम नाम, फ़ोन, ईमेल या मतदाता
            पहचान संख्या नहीं पूछते। भाग लेना आपकी इच्छा पर है।
          </p>
          <details>
            <summary>आपके जवाब का क्या होगा?</summary>
            <p>
              आपके चुने हुए विकल्प और तारीख बिना नाम के हमारे डेटाबेस में रखे जाते हैं। हम केवल कुल आँकड़े देखते हैं, किसी
              एक व्यक्ति का जवाब नहीं। दोबारा जवाब रोकने के लिए इस ब्राउज़र में एक कुकी रखी जाती है। गलत इस्तेमाल रोकने के
              लिए इंटरनेट पते का कोड में बदला रूप अधिकतम 48 घंटे रखा जाता है। बिना नाम के होने के कारण भेजा हुआ जवाब बाद में
              ढूँढकर हटाया नहीं जा सकता।
            </p>
          </details>
        </div>
      )}
      {step > 1 && <p className={styles.optional}>इस चरण के सभी सवाल वैकल्पिक हैं। जो न बताना चाहें, उसे छोड़ दें।</p>}

      {questions
        .filter((q) => q.step === step)
        .map((q) => (
          <fieldset key={q.id} className={styles.question}>
            <legend>
              {q.label}
              {q.required && <span className={styles.required}> (ज़रूरी)</span>}
            </legend>
            <div className={styles.options}>
              {q.options.map((o) => (
                <label key={o.id} className={styles.option}>
                  <input
                    type="radio"
                    name={q.id}
                    value={o.id}
                    checked={answers[q.id] === o.id}
                    onChange={() => setAnswers((a) => ({ ...a, [q.id]: o.id }))}
                  />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
            {!q.required && answers[q.id] && (
              <button
                type="button"
                className={styles.clear}
                onClick={() =>
                  setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([id]) => id !== q.id)))
                }
              >
                चुनाव हटाएँ<span className="visually-hidden">: {q.label}</span>
              </button>
            )}
          </fieldset>
        ))}

      {step === 1 && (
        <label className={`${styles.option} ${styles.consent}`}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{CONSENT_TEXT}</span>
        </label>
      )}
      <div className={styles.trap} aria-hidden="true">
        <label>
          Website
          <input ref={trap} type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <p className={styles.error} role="alert">
        {error}
      </p>
      <div className={styles.actions}>
        {step > 1 && (
          <button type="button" className={styles.back} onClick={() => go(step - 1)} disabled={sending}>
            पीछे
          </button>
        )}
        <button type="submit" className={styles.next} disabled={sending}>
          {step < STEPS.length ? 'आगे बढ़ें' : sending ? 'भेजा जा रहा है…' : 'जवाब भेजें'}
        </button>
      </div>
    </form>
  )
}
