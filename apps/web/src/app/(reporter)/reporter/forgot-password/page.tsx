import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import styles from '@/components/reporter/reporter.module.css'
import { checkReporter } from '@/lib/reporter/session'

import { ForgotPasswordForm } from './ForgotPasswordForm'

export const metadata: Metadata = { title: 'Forgot password' }

export default async function ForgotPasswordPage() {
  const check = await checkReporter()
  if (check.ok) redirect('/reporter')
  if (!check.ok && check.reason === 'staff') redirect('/admin')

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
        <h1 className={styles.loginTitle}>Forgot password</h1>
        <p className={styles.loginSub}>Enter your reporter email. We will send you a link to set a new password.</p>
        <ForgotPasswordForm />
        <p className={styles.loginSub}>
          <Link href="/reporter/login">Back to sign in</Link>
        </p>
      </div>
    </div>
  )
}
