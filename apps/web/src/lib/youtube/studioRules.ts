/**
 * Rules for the reporter Social Media Studio. Pure functions, shared by the form and the unit tests.
 * Platform-specific limits live here so each platform can be added without touching the form.
 */

export type VideoFormat = 'landscape' | 'portrait'
export type PlatformKey = 'youtube' | 'facebook' | 'instagram'

/** `ready` is false until that platform's publishing is built and its Meta setup is done. */
export const PLATFORMS: { key: PlatformKey; name: string; ready: boolean }[] = [
  { key: 'youtube', name: 'YouTube', ready: true },
  // Facebook is out of scope for this release; it stays ready: false until it is built later.
  { key: 'facebook', name: 'Facebook', ready: false },
  { key: 'instagram', name: 'Instagram', ready: true },
]

/** Aspect ratio windows. A video must fall inside the window for its format; the window allows small crops. */
export const FORMATS: Record<VideoFormat, { label: string; ratio: string; min: number; max: number; uses: string }> = {
  landscape: {
    label: 'Landscape (16:9)',
    ratio: '16:9',
    min: 1.6,
    max: 1.9,
    uses: 'Regular YouTube videos and landscape Facebook videos',
  },
  portrait: {
    label: 'Portrait (9:16)',
    ratio: '9:16',
    min: 0.5,
    max: 0.6,
    uses: 'YouTube Shorts, Instagram Reels and Facebook Reels',
  },
}

export const TITLE_MAX = 100
export const DESCRIPTION_MAX = 5000
export const TAGS_MAX = 500
export const HASHTAGS_MAX = 400
export const THUMB_MAX_BYTES = 10 * 1024 * 1024
export const THUMB_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** The server field `postType` keeps its existing values: 'video' for landscape, 'short' for portrait. */
export function postTypeFor(format: VideoFormat): 'video' | 'short' {
  return format === 'portrait' ? 'short' : 'video'
}

/** Returns the reason the video does not fit the chosen format, or null when it fits. */
export function checkFormat(format: VideoFormat, width: number | null, height: number | null): string | null {
  if (!width || !height) return "Could not read this video's size. Try another file."
  const f = FORMATS[format]
  const ratio = width / height
  if (ratio < f.min || ratio > f.max) {
    return `This video is ${width}×${height}, which is not ${f.ratio}. Choose the matching format, or pick a ${f.ratio} video.`
  }
  return null
}

/** A short label for the shape of a video, for display. */
export function describeShape(width: number, height: number): string {
  const ratio = width / height
  if (ratio >= FORMATS.landscape.min && ratio <= FORMATS.landscape.max) return '16:9'
  if (ratio >= FORMATS.portrait.min && ratio <= FORMATS.portrait.max) return '9:16'
  if (ratio >= 0.95 && ratio <= 1.05) return '1:1'
  return 'Other'
}

export function checkVideoFile(file: { name: string; type: string }): string | null {
  if (/^video\//.test(file.type) || /\.(mp4|mov|m4v|webm)$/i.test(file.name)) return null
  return 'Choose an MP4, MOV, M4V or WebM video.'
}

export function checkThumbnail(file: { type: string; size: number }): string | null {
  if (!THUMB_TYPES.includes(file.type)) return 'The thumbnail must be a JPG, PNG or WebP image.'
  if (file.size > THUMB_MAX_BYTES) return 'The thumbnail must be 10 MB or smaller.'
  return null
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'Unknown'
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = String(total % 60).padStart(2, '0')
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${sec}`
  return `${m}:${sec}`
}

/** Chip inputs: the server's own limits (50 tags, 15 hashtags) so the form never builds a rejected post. */
export const TAG_LIMIT = 50
export const HASHTAG_LIMIT = 15

/** A tag: trimmed, single spaces, no leading #, at most 100 characters. */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 100)
}

/** A hashtag: no spaces, exactly one leading #, at most 60 characters. Empty when nothing is left. */
export function normalizeHashtag(raw: string): string {
  const body = raw.replace(/\s+/g, '').replace(/^#+/, '')
  return body ? `#${body}`.slice(0, 60) : ''
}

/** Adds a value unless the list already has it (case-insensitive). Returns the same array when nothing changes. */
export function addChip(list: string[], value: string): string[] {
  if (!value) return list
  const lower = value.toLowerCase()
  return list.some((v) => v.toLowerCase() === lower) ? list : [...list, value]
}

/** What a reporter may do to one of their posts, by its status. The server enforces the same moves. */
const IN_FLIGHT = ['uploading', 'processing']
export function reporterCanEdit(status: string): boolean {
  return !IN_FLIGHT.includes(status)
}
/** Same list as the server (YT_LOCKED_STATUSES): once a post has gone to YouTube or been cancelled, details are read-only. */
const LOCKED = ['uploading', 'processing', 'scheduled', 'published', 'cancelled']
export function reporterCanChangeDetails(status: string): boolean {
  return !LOCKED.includes(status)
}
export function reporterCanRetry(status: string): boolean {
  return status === 'failed'
}
/** "Delete" in My posts cancels the post and keeps its record; it does not delete the YouTube video. */
export function reporterCanCancel(status: string): boolean {
  return ['draft', 'approved', 'failed'].includes(status)
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
