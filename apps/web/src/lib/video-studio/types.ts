/**
 * AI Video Studio (docs/ai-video-studio.md): one reporter video in; the AI writes the story plan and the browser
 * renders a finished news video, a vertical Short, a thumbnail and an article draft from it.
 * All times are seconds in the SOURCE video unless a name says otherwise.
 */

export type Mood = 'breaking' | 'serious' | 'neutral' | 'positive' | 'sports'
export const MOODS: readonly Mood[] = ['breaking', 'serious', 'neutral', 'positive', 'sports']

export interface TimeRange {
  start: number
  end: number
}

/** One on-screen caption phrase (what is said, in Devanagari). */
export interface CaptionSegment extends TimeRange {
  text: string
}

/** A name strip for someone introduced by name in the audio. */
export interface LowerThird {
  start: number
  name: string
  role: string
}

/** A short key fact, as said in the video, shown as a card. */
export interface Highlight {
  start: number
  text: string
}

export interface ArticleDraft {
  title: string
  summary: string
  paragraphs: string[]
  /** Names, numbers and claims an editor should check against the video. */
  factsToVerify: string[]
}

/** What the AI decided for one video. Everything the renderer and the hand-off need. */
export interface StoryPlan {
  /** 'demo' = sample text, not from the video; it can never be sent for review. */
  source: 'ai' | 'demo'
  model: string | null
  /** On-screen headline for the full video (Hindi). */
  headline: string
  /** On-screen headline for the Short (Hindi, shorter). */
  shortHeadline: string
  /** YouTube titles. */
  title: string
  shortTitle: string
  description: string
  hashtags: string[]
  tags: string[]
  mood: Mood
  isBreaking: boolean
  location: string
  reporterName: string
  /** One of the site's category slugs, or null. */
  categorySlug: string | null
  /** The part of the source used for the full video (dead air at either end removed). */
  trim: TimeRange
  captions: CaptionSegment[]
  showCaptions: boolean
  lowerThirds: LowerThird[]
  highlights: Highlight[]
  /** Moments for a slow zoom-in. */
  emphasis: number[]
  /** The source ranges that make up the Short (in order, 15–60 s in total). */
  shortRanges: TimeRange[]
  thumbnail: { time: number; text: string }
  article: ArticleDraft
}

export interface Transcript {
  segments: CaptionSegment[]
  model: string | null
}

export interface CategoryOption {
  id: number
  name: string
  slug: string
}

/** Facts about the uploaded video, read in the browser. */
export interface SourceInfo {
  durationSec: number
  width: number
  height: number
  hasAudio: boolean
}

export type OutputFormat = 'full' | 'short'
