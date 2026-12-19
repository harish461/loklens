import { redirect } from 'next/navigation'

import { requireReporter } from '@/lib/reporter/session'

/**
 * The separate Footage section was removed. Uploads now happen in New post, and posts are listed in My posts.
 * Old links land on My posts. The signed-in check runs first so signed-out visitors still go to the login page.
 */
export default async function ReporterFootagePage() {
  await requireReporter()
  redirect('/reporter/social')
}
