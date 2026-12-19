import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import styles from '@/components/reporter/reporter.module.css'
import { checkReporter } from '@/lib/reporter/session'

import { ResetPasswordForm } from './ResetPasswordForm'

export const metadata: Metadata = { title: 'Set new password' }

type Props = { searchParams: Promise<{ token?: string }> }

export default async function ResetPasswordPage({ searchParams }: Props) {
  const check = await checkReporter()
  if (check.ok) redirect('/reporter')
  if (!check.ok && check.reason === 'staff') redirect('/admin')
  const { token } = await searchParams

  return (
    <div className={styles.loginPage}>
      <div className={styles.loginCard}>
        <div className={styles.loginBrand}>
          <Image src="/brand/logo-96.webp" width={40} height={40} alt="" unoptimized />
          <div>
            <strong>LokLens News</strong>
            <span>Reporter Desk</span>
          </div>
        </div>
        <h1 className={styles.loginTitle}>Set new password</h1>
        {token ? (
          <>
            <p className={styles.loginSub}>Enter a new password, then confirm it. It must be at least 8 characters.</p>
            <ResetPasswordForm token={token} />
          </>
        ) : (
          <div className={`${styles.alert} ${styles.alertDanger}`} role="alert">
            This reset link is incomplete. <Link href="/reporter/forgot-password">Request a new link</Link>.
          </div>
        )}
      </div>
    </div>
  )
}
