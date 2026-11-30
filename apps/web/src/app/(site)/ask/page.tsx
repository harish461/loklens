import type { Metadata } from 'next'

import { AskChat } from '@/components/ask/AskChat'
import { Breadcrumbs } from '@/components/Navigation'
import ui from '@/components/ui.module.css'
import { isChatAvailable } from '@/lib/chat/status'

import styles from './ask.module.css'

/** AI news chat page (api-contract §10). Personal and dynamic: never indexed. */
export const metadata: Metadata = {
  title: 'AI से पूछें',
  description: 'लोक Lens न्यूज़ की खबरों के बारे में सवाल पूछें — हिंदी, English या Hinglish में।',
  robots: { index: false, follow: false },
}

type Props = { searchParams: Promise<{ article?: string | string[] }> }

export default async function AskPage({ searchParams }: Props) {
  const sp = await searchParams
  const raw = Number(Array.isArray(sp.article) ? sp.article[0] : sp.article)
  const articleId = Number.isInteger(raw) && raw > 0 ? raw : undefined
  const available = await isChatAvailable()

  return (
    <>
      <div className={ui.pageHead}>
        <div className="container">
          <Breadcrumbs items={[{ label: 'होम', href: '/' }, { label: 'AI से पूछें' }]} />
          <h1 className={ui.pageTitle}>AI से पूछें</h1>
          <p className={styles.intro}>
            लोक Lens न्यूज़ पर छपी खबरों के बारे में हिंदी, English या Hinglish में सवाल पूछें। जवाब केवल हमारी खबरों से
            बनता है और हर जवाब के साथ खबर का लिंक मिलता है।
          </p>
        </div>
      </div>
      <div className={`container ${styles.body}`}>
        {available ? (
          <AskChat articleId={articleId} />
        ) : (
          <p className={styles.unavailable} role="status">
            AI चैट अभी उपलब्ध नहीं है। कृपया बाद में फिर आएं।
          </p>
        )}
      </div>
    </>
  )
}
