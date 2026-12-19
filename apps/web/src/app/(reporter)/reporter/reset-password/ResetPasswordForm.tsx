'use client'

import { KeyRound } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'

import adminStyles from '@/components/admin/articlesAdmin.module.css'
import styles from '@/components/reporter/reporter.module.css'

const MIN_LENGTH = 8

/** Sets a new password from the emailed link. The old password stops working as soon as this succeeds. */
export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const password = String(form.get('password') ?? '')
    const confirm = String(form.get('confirm') ?? '')
    if (password.length < MIN_LENGTH) {
      setError(`The new password must be at least ${MIN_LENGTH} characters.`)
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const body = (await res.json().catch(() => null)) as { errors?: { message?: string }[] } | null
      if (!res.ok) {
        setError(body?.errors?.[0]?.message || 'This link is invalid or has expired. Request a new one.')
        return
      }
      // Sign out any session the reset created, so the reporter signs in with the new password.
      await fetch('/api/users/logout', { method: 'POST', credentials: 'include' }).catch(() => null)
      router.replace('/reporter/login?reset=ok')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {error && (
        <div className={`${styles.alert} ${styles.alertDanger}`} role="alert">
          {error}
        </div>
      )}
      <div className={adminStyles.fieldBlock}>
        <label htmlFor="password" className={adminStyles.fieldLabel}>
          New password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          required
          className={adminStyles.textInput}
        />
      </div>
      <div className={adminStyles.fieldBlock}>
        <label htmlFor="confirm" className={adminStyles.fieldLabel}>
          Confirm new password
        </label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          minLength={MIN_LENGTH}
          required
          className={adminStyles.textInput}
        />
      </div>
      <button type="submit" className={adminStyles.fullWidthLimeBtn} disabled={busy}>
        <KeyRound size={16} /> {busy ? 'Saving…' : 'Set new password'}
      </button>
    </form>
  )
}
