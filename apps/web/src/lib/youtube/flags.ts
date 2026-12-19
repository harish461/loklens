/** Hard kill switch for YouTube Studio (api-contract.md §9). Anything but "true" means off. */
export function youtubeStudioEnabled(): boolean {
  return process.env.YOUTUBE_STUDIO_ENABLED?.trim().toLowerCase() === 'true'
}

export const STUDIO_OFF_MESSAGE = 'YouTube Studio is switched off.'

/**
 * Visibility follows the deployment, set explicitly by LOKLENS_ENV (not NODE_ENV: a dev or staging server built
 * with `next build` also reports "production"). Only LOKLENS_ENV=production publishes public; anything else is
 * private, so an unset variable can never make a video public by accident.
 */
export function isProductionEnvironment(): boolean {
  return process.env.LOKLENS_ENV?.trim().toLowerCase() === 'production'
}

/** The most public a reporter's YouTube post may be: public in production, private everywhere else. */
export function youtubeMaxPrivacy(): 'private' | 'public' {
  return isProductionEnvironment() ? 'public' : 'private'
}

/** The visibility a reporter's upload gets by default. Reporters do not choose it. */
export function youtubeDefaultPrivacy(): 'private' | 'public' {
  return youtubeMaxPrivacy()
}
