/**
 * Meta (Facebook Pages and Instagram) configuration, read on the server only.
 * Every value is a placeholder until the Meta Developer App is set up (see META_DEVELOPER_SETUP_GUIDE.md).
 * Nothing here is ever sent to the browser: do not import this file from a client component.
 */

/** Graph API version. Confirm the current one in the Meta changelog before go-live. */
export function metaGraphVersion(): string {
  return process.env.META_GRAPH_VERSION?.trim() || 'v23.0'
}

/** Publishing to Facebook and Instagram stays off until the setup is finished and tested. */
export function metaPublishingEnabled(): boolean {
  return process.env.META_PUBLISHING_ENABLED?.trim() === 'true'
}

/** Names of the Meta variables that are still missing. Empty when the app is fully configured. */
export function metaConfigProblems(): string[] {
  const missing: string[] = []
  if (!process.env.META_APP_ID?.trim()) missing.push('META_APP_ID')
  if (!process.env.META_APP_SECRET?.trim()) missing.push('META_APP_SECRET')
  return missing
}
