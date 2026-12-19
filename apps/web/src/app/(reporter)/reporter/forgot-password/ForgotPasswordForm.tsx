'use client'

import { Mail } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import adminStyles from '@/components/admin/articlesAdmin.module.css'
import styles from '@/components/reporter/reporter.module.css'

/** Asks Payload to email a reset link. Always shows the same message, so it never reveals which emails have accounts. */
export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email') ?? '').trim()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/users/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      if (!res.ok) {
        setError('Could not send the reset link. Try again in a minute.')
        return
      }
      setSent(true)
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <div className={`${styles.alert} ${styles.alertSuccess}`} role="status">
        If an account exists for that email, a reset link has been sent. The link expires in 30 minutes. Check your
        inbox and spam folder.
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit}>
      {error && (
        <div className={`${styles.alert} ${styles.alertDanger}`} role="alert">
          {error}
        </div>
      )}
      <div className={adminStyles.fieldBlock}>
        <label htmlFor="email" className={adminStyles.fieldLabel}>
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="username" required className={adminStyles.textInput} />
      </div>
      <button type="submit" className={adminStyles.fullWidthLimeBtn} disabled={busy}>
        <Mail size={16} /> {busy ? 'Sending…' : 'Send reset link'}
      </button>
    </form>
  )
}
