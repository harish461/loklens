/** Server-side settings for the AI Video Studio (names only in .env.example). */

/** Longest reporter video the studio accepts, in minutes (browser memory and the AI's answer size grow with it). */
export function studioMaxMinutes(): number {
  const n = Number(process.env.VIDEO_STUDIO_MAX_MINUTES)
  return Number.isFinite(n) && n >= 1 && n <= 60 ? Math.floor(n) : 20
}

/** Upload limits for the AI route (the browser sends 16 kHz mono WAV: about 1.9 MB a minute). */
export const AI_LIMITS = {
  wavBytesPerMinute: 16_000 * 2 * 60,
  maxFrames: 8,
  maxFrameBytes: 700 * 1024,
  maxCaptions: 2000,
} as const
