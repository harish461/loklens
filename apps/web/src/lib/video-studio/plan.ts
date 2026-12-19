/**
 * Pure rules for the AI Video Studio: clean what the AI returns (it is untrusted text), build the output
 * timelines, and derive the overlay, sound-effect and music-level schedules the browser renderer follows.
 * No DOM, no network: unit-tested in tests/unit/video-studio.test.ts.
 */
import { utf8Bytes } from './format'
import {
  MOODS,
  type ArticleDraft,
  type CaptionSegment,
  type CategoryOption,
  type Highlight,
  type LowerThird,
  type Mood,
  type OutputFormat,
  type StoryPlan,
  type TimeRange,
} from './types'

export const LIMITS = {
  headlineChars: 70,
  shortHeadlineChars: 48,
  ytTitleChars: 100,
  /** YouTube allows 5000 bytes; the publisher appends the hashtags line, so the text keeps a margin. */
  ytDescriptionBytes: 4300,
  ytHashtags: 15,
  ytTagsChars: 450,
  planHashtags: 8,
  planTags: 12,
  captionChars: 84,
  captionMaxSec: 7,
  lowerThirds: 4,
  highlights: 6,
  highlightChars: 48,
  emphasis: 6,
  shortMinSec: 15,
  shortMaxSec: 60,
  shortRanges: 3,
  articleTitleChars: 150,
  articleSummaryChars: 300,
  articleParagraphs: 12,
  paragraphChars: 1200,
  facts: 10,
  thumbnailChars: 40,
  nameChars: 40,
  roleChars: 50,
  locationChars: 60,
} as const

/* ------------------------------------------------------------------ text */

/** Control characters except tab and newline (\n is handled per field). */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​﻿]/g

/** One line of plain text: no markup characters, no line breaks, at most `max` characters (cut at a space). */
export function cleanLine(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  const s = v.replace(CONTROL, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
  return cutAtWord(s, max)
}

/** Multi-line plain text (paragraph breaks kept, at most two newlines in a row). */
export function cleanBlock(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  const s = v
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .replace(/[<>]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return cutAtWord(s, max)
}

function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trim()
}

/** "#Dehradun", "देहरादून" → "#देहरादून"; letters, digits and underscores only (any script). */
export function normalizeHashtag(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const body = v
    .replace(/^#+/, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}_]/gu, '')
    .slice(0, 40)
  return body ? `#${body}` : null
}

function uniqueBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((t) => {
    const k = key(t)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/* ------------------------------------------------------------------ time */

/** Seconds from a number or a "mm:ss(.s)" / "hh:mm:ss" string; null when unreadable. */
export function parseTime(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t)
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(t)
  if (!m) return null
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

const round2 = (n: number) => Math.round(n * 100) / 100

function clampTime(v: unknown, lo: number, hi: number): number | null {
  const t = parseTime(v)
  if (t === null) return null
  return round2(Math.min(hi, Math.max(lo, t)))
}

/* ------------------------------------------------------------- transcript */

/** Splits a long caption at spaces into parts of at most `maxChars`; time is shared out by length. */
export function splitCaption(seg: CaptionSegment, maxChars: number = LIMITS.captionChars): CaptionSegment[] {
  if (seg.text.length <= maxChars) return [seg]
  const words = seg.text.split(' ')
  const parts: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (next.length > maxChars && cur) {
      parts.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) parts.push(cur)
  const total = parts.reduce((n, p) => n + p.length, 0) || 1
  const span = seg.end - seg.start
  let t = seg.start
  return parts.map((text, i) => {
    const end = i === parts.length - 1 ? seg.end : round2(t + (span * text.length) / total)
    const out = { start: round2(t), end, text }
    t = end
    return out
  })
}

/**
 * Cleans the AI transcript: readable times, text present, sorted, no overlaps, long phrases split, every caption
 * between 0.6 s and 7 s. Unusable entries are dropped, never invented.
 */
export function sanitizeTranscript(raw: unknown, durationSec: number): CaptionSegment[] {
  const list = (raw as { segments?: unknown } | null)?.segments
  if (!Array.isArray(list) || !(durationSec > 0)) return []
  const segs: CaptionSegment[] = []
  for (const item of list.slice(0, 2000)) {
    const r = item as Record<string, unknown>
    const text = cleanLine(r?.text, 400)
    const start = clampTime(r?.start, 0, durationSec)
    if (!text || start === null) continue
    let end = clampTime(r?.end, 0, durationSec)
    if (end === null || end <= start) end = round2(Math.min(durationSec, start + Math.max(1.5, Math.min(6, text.length / 14))))
    if (end <= start) continue
    segs.push({ start, end, text })
  }
  segs.sort((a, b) => a.start - b.start)
  const out: CaptionSegment[] = []
  for (const s of segs.flatMap((x) => splitCaption(x))) {
    const prev = out[out.length - 1]
    if (prev && prev.end > s.start) prev.end = s.start
    if (prev && prev.end - prev.start < 0.3) out.pop()
    const end = Math.min(s.end, s.start + LIMITS.captionMaxSec)
    if (end - s.start >= 0.3) out.push({ start: s.start, end: round2(end), text: s.text })
  }
  // Very short captions can't be read: give each at least 0.6 s, without running into the next one.
  return out.map((s, i) => {
    const limit = Math.min(durationSec, out[i + 1]?.start ?? durationSec)
    return { ...s, end: round2(Math.max(s.end, Math.min(limit, s.start + 0.6))) }
  })
}

/** Energy envelope of the speech track: one RMS value per `1 / rate` seconds. */
export interface Envelope {
  rate: number
  values: Float32Array | number[]
}

/**
 * Moves caption starts (and the previous caption's end) to the quietest point within ±maxShift seconds, when
 * that point is clearly a pause. AI timestamps drift a little; pauses in the audio do not.
 */
export function snapCaptions(segs: CaptionSegment[], env: Envelope | null, maxShift = 0.5): CaptionSegment[] {
  if (!env || env.values.length < 10 || segs.length === 0) return segs
  const vals = Array.from(env.values)
  const sorted = [...vals].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] || 0
  if (median <= 0) return segs
  const at = (t: number) => Math.round(t * env.rate)
  const out = segs.map((s) => ({ ...s }))
  for (let i = 0; i < out.length; i++) {
    const s = out[i]
    const lo = Math.max(0, at(s.start - maxShift))
    const hi = Math.min(vals.length - 1, at(s.start + maxShift))
    let best = -1
    let bestVal = Infinity
    for (let k = lo; k <= hi; k++) {
      if (vals[k] < bestVal) {
        bestVal = vals[k]
        best = k
      }
    }
    if (best < 0 || bestVal > median * 0.5) continue
    const t = round2(best / env.rate)
    const prev = out[i - 1]
    if (t >= s.end - 0.4 || (prev && t <= prev.start + 0.4)) continue
    s.start = t
    if (prev) prev.end = Math.min(prev.end, t)
  }
  return out
}

/* ------------------------------------------------------------------- plan */

export interface PlanContext {
  durationSec: number
  captions: CaptionSegment[]
  categories: Pick<CategoryOption, 'slug'>[]
  /** Typed by the uploader; wins over a name the AI heard. */
  reporterName?: string
  /** Times of the keyframes sent to the AI (index = thumbnailFrame). */
  frameTimes: number[]
  model: string | null
  source?: StoryPlan['source']
}

function spaced<T extends { start: number }>(items: T[], gap: number): T[] {
  const out: T[] = []
  for (const it of [...items].sort((a, b) => a.start - b.start)) {
    const prev = out[out.length - 1]
    if (!prev || it.start - prev.start >= gap) out.push(it)
  }
  return out
}

/** Merges overlapping ranges, keeps the order of time, cuts the total to `maxTotal` seconds. */
export function normalizeRanges(ranges: TimeRange[], maxTotal: number, maxCount: number): TimeRange[] {
  const sorted = ranges.filter((r) => r.end - r.start >= 1).sort((a, b) => a.start - b.start)
  const merged: TimeRange[] = []
  for (const r of sorted) {
    const prev = merged[merged.length - 1]
    if (prev && r.start <= prev.end + 0.5) prev.end = Math.max(prev.end, r.end)
    else merged.push({ ...r })
  }
  const out: TimeRange[] = []
  let total = 0
  for (const r of merged.slice(0, maxCount)) {
    if (total >= maxTotal) break
    const len = Math.min(r.end - r.start, maxTotal - total)
    if (len < 1) break
    out.push({ start: r.start, end: round2(r.start + len) })
    total += len
  }
  return out
}

/** Moves range edges onto caption boundaries within `tolerance` seconds so a cut never lands mid-sentence. */
export function snapRangesToCaptions(ranges: TimeRange[], captions: CaptionSegment[], tolerance = 1.5): TimeRange[] {
  if (!captions.length) return ranges
  const nearest = (t: number, pick: (c: CaptionSegment) => number) => {
    let best = t
    let dist = tolerance
    for (const c of captions) {
      const d = Math.abs(pick(c) - t)
      if (d <= dist) {
        dist = d
        best = pick(c)
      }
    }
    return best
  }
  return ranges.map((r) => {
    const start = round2(Math.max(0, nearest(r.start, (c) => c.start) - 0.15))
    const end = round2(nearest(r.end, (c) => c.end) + 0.25)
    return end - start >= 1 ? { start, end } : r
  })
}

const total = (ranges: TimeRange[]) => ranges.reduce((n, r) => n + (r.end - r.start), 0)

function cleanArticle(raw: unknown): ArticleDraft {
  const a = (raw ?? {}) as Record<string, unknown>
  const paragraphs = (Array.isArray(a.paragraphs) ? a.paragraphs : [])
    .map((p) => cleanBlock(p, LIMITS.paragraphChars).replace(/\n+/g, ' '))
    .filter((p) => p.length >= 20)
    .slice(0, LIMITS.articleParagraphs)
  const facts = (Array.isArray(a.factsToVerify) ? a.factsToVerify : [])
    .map((f) => cleanLine(f, 200))
    .filter(Boolean)
    .slice(0, LIMITS.facts)
  const title = cleanLine(a.title, LIMITS.articleTitleChars)
  const summary = cleanLine(a.summary, LIMITS.articleSummaryChars)
  // Too little to be an article: the studio then offers none instead of a stub.
  if (!title || !summary || paragraphs.length < 2) return { title: '', summary: '', paragraphs: [], factsToVerify: [] }
  return { title, summary, paragraphs, factsToVerify: facts }
}

/** Turns the AI's JSON (untrusted) into a complete, safe plan. Never throws; missing parts get safe defaults. */
export function sanitizePlan(raw: unknown, ctx: PlanContext): StoryPlan {
  const r = (raw ?? {}) as Record<string, unknown>
  const D = ctx.durationSec
  const caps = ctx.captions

  const headline = cleanLine(r.headline, LIMITS.headlineChars) || cleanLine(caps[0]?.text, LIMITS.headlineChars) || 'लोकलेंस न्यूज़'
  const shortHeadline = cleanLine(r.shortHeadline, LIMITS.shortHeadlineChars) || cutAtWord(headline, LIMITS.shortHeadlineChars)
  const title = cleanLine(r.title, LIMITS.ytTitleChars) || cutAtWord(headline, LIMITS.ytTitleChars)
  const shortTitle = cleanLine(r.shortTitle, LIMITS.ytTitleChars) || cutAtWord(shortHeadline, LIMITS.ytTitleChars)
  const mood: Mood = MOODS.includes(r.mood as Mood) ? (r.mood as Mood) : 'neutral'
  const location = cleanLine(r.location, LIMITS.locationChars)
  const reporterName = cleanLine(ctx.reporterName, LIMITS.nameChars) || cleanLine(r.reporterName, LIMITS.nameChars)
  const slugs = new Set(ctx.categories.map((c) => c.slug))
  const categorySlug = typeof r.categorySlug === 'string' && slugs.has(r.categorySlug) ? r.categorySlug : null

  // Trim dead air: at most 15 s (or a quarter) from either end, never into a caption.
  const rawTrim = (r.trim ?? {}) as Record<string, unknown>
  let tStart = clampTime(rawTrim.start, 0, Math.min(15, D / 4)) ?? 0
  let tEnd = clampTime(rawTrim.end, Math.max(D - 15, (D * 3) / 4), D) ?? D
  if (caps.length) {
    tStart = Math.max(0, Math.min(tStart, caps[0].start - 0.3))
    tEnd = Math.min(D, Math.max(tEnd, caps[caps.length - 1].end + 0.5))
  }
  if (tEnd - tStart < Math.min(D, 5)) {
    tStart = 0
    tEnd = D
  }
  const trim = { start: round2(tStart), end: round2(tEnd) }
  const inTrim = (t: number) => t >= trim.start && t <= trim.end

  const captions = caps.filter((c) => c.end > trim.start && c.start < trim.end)

  let lowerThirds: LowerThird[] = (Array.isArray(r.lowerThirds) ? r.lowerThirds : [])
    .map((x) => {
      const o = x as Record<string, unknown>
      return { start: clampTime(o.start, 0, D) ?? -1, name: cleanLine(o.name, LIMITS.nameChars), role: cleanLine(o.role, LIMITS.roleChars) }
    })
    .filter((l) => l.name && l.start >= 0 && inTrim(l.start))
  // The reporter's own strip, after the headline card, unless the AI already placed one.
  if (reporterName && !lowerThirds.some((l) => l.name === reporterName)) {
    lowerThirds.push({
      start: round2(Math.min(trim.end - 1, trim.start + 7)),
      name: reporterName,
      role: location ? `संवाददाता, ${location}` : 'संवाददाता',
    })
  }
  lowerThirds = spaced(lowerThirds, 6).slice(0, LIMITS.lowerThirds)

  const highlights: Highlight[] = spaced(
    (Array.isArray(r.highlights) ? r.highlights : [])
      .map((x) => {
        const o = x as Record<string, unknown>
        return { start: clampTime(o.start, 0, D) ?? -1, text: cleanLine(o.text, LIMITS.highlightChars) }
      })
      .filter((h) => h.text && h.start >= 0 && inTrim(h.start)),
    5,
  ).slice(0, LIMITS.highlights)

  const emphasis = spaced(
    (Array.isArray(r.emphasis) ? r.emphasis : [])
      .map((t) => clampTime(t, 0, D))
      .filter((t): t is number => t !== null && inTrim(t) && t >= trim.start + 6 && t <= trim.end - 3)
      .map((start) => ({ start })),
    8,
  )
    .slice(0, LIMITS.emphasis)
    .map((e) => e.start)

  // The Short: the AI's ranges, cut at sentence boundaries, 15–60 s; otherwise the opening 45 s.
  const rawRanges = (Array.isArray(r.shortRanges) ? r.shortRanges : [])
    .map((x) => {
      const o = x as Record<string, unknown>
      const start = clampTime(o.start, trim.start, trim.end)
      const end = clampTime(o.end, trim.start, trim.end)
      return start !== null && end !== null && end > start ? { start, end } : null
    })
    .filter((x): x is TimeRange => x !== null)
  let shortRanges = normalizeRanges(snapRangesToCaptions(rawRanges, captions), LIMITS.shortMaxSec, LIMITS.shortRanges)
  if (total(shortRanges) < LIMITS.shortMinSec) {
    shortRanges = [{ start: trim.start, end: round2(Math.min(trim.end, trim.start + 45)) }]
  }

  const frameIndex = typeof r.thumbnailFrame === 'number' && Number.isInteger(r.thumbnailFrame) ? r.thumbnailFrame : -1
  const thumbTime = ctx.frameTimes[frameIndex] ?? ctx.frameTimes[1] ?? ctx.frameTimes[0] ?? round2(D * 0.3)
  const thumbnail = {
    time: round2(Math.min(D, Math.max(0, thumbTime))),
    text: cleanLine(r.thumbnailText, LIMITS.thumbnailChars) || cutAtWord(shortHeadline, LIMITS.thumbnailChars),
  }

  const hashtags = uniqueBy(
    (Array.isArray(r.hashtags) ? r.hashtags : []).map(normalizeHashtag).filter((h): h is string => Boolean(h)),
    (h) => h.toLowerCase(),
  ).slice(0, LIMITS.planHashtags)
  const tags = uniqueBy(
    (Array.isArray(r.tags) ? r.tags : []).map((t) => cleanLine(t, 30).replace(/^#/, '')).filter(Boolean),
    (t) => t.toLowerCase(),
  ).slice(0, LIMITS.planTags)

  return {
    source: ctx.source ?? 'ai',
    model: ctx.model,
    headline,
    shortHeadline,
    title,
    shortTitle,
    description: cleanBlock(r.description, 3000),
    hashtags,
    tags,
    mood,
    isBreaking: r.isBreaking === true,
    location,
    reporterName,
    categorySlug,
    trim,
    captions,
    showCaptions: captions.length > 0,
    lowerThirds,
    highlights,
    emphasis,
    shortRanges,
    thumbnail,
    article: cleanArticle(r.article),
  }
}

/** Text corrections from "Fix text & rebuild". Lists follow the plan's order; an empty entry removes that item. */
export interface PlanEdits {
  headline?: string
  shortHeadline?: string
  thumbnailText?: string
  location?: string
  lowerThirds?: { name: string; role: string }[]
  highlights?: string[]
  captions?: string[]
  showCaptions?: boolean
}

/** The plan with the editor's corrections (texts only; timing stays the AI's). Cleaned like the AI's answer. */
export function revisePlan(plan: StoryPlan, e: PlanEdits): StoryPlan {
  const keep = (v: string | undefined, max: number, old: string) => (v === undefined ? old : cleanLine(v, max) || old)
  const lowerThirds = e.lowerThirds
    ? plan.lowerThirds
        .map((l, i) => ({ ...l, name: cleanLine(e.lowerThirds?.[i]?.name ?? l.name, LIMITS.nameChars), role: cleanLine(e.lowerThirds?.[i]?.role ?? l.role, LIMITS.roleChars) }))
        .filter((l) => l.name)
    : plan.lowerThirds
  const highlights = e.highlights
    ? plan.highlights.map((h, i) => ({ ...h, text: cleanLine(e.highlights?.[i] ?? h.text, LIMITS.highlightChars) })).filter((h) => h.text)
    : plan.highlights
  const captions = e.captions
    ? plan.captions.map((c, i) => ({ ...c, text: cleanLine(e.captions?.[i] ?? c.text, LIMITS.captionChars + 40) })).filter((c) => c.text)
    : plan.captions
  return {
    ...plan,
    headline: keep(e.headline, LIMITS.headlineChars, plan.headline),
    shortHeadline: keep(e.shortHeadline, LIMITS.shortHeadlineChars, plan.shortHeadline),
    thumbnail: { ...plan.thumbnail, text: keep(e.thumbnailText, LIMITS.thumbnailChars, plan.thumbnail.text) },
    location: e.location === undefined ? plan.location : cleanLine(e.location, LIMITS.locationChars),
    lowerThirds,
    highlights,
    captions,
    showCaptions: (e.showCaptions ?? plan.showCaptions) && captions.length > 0,
  }
}

/* ---------------------------------------------------------- YouTube texts */

export interface YoutubeTexts {
  title: string
  description: string
  tags: string[]
  hashtags: string[]
}

const FOOTER = 'लोकलेंस न्यूज़ — आपकी आवाज़, आपकी खबर\nhttps://loklensnews.com'

/** Title, description, tags and hashtags for one output, inside YouTube's limits. */
export function youtubeTexts(plan: StoryPlan, format: OutputFormat): YoutubeTexts {
  const title = cleanLine(format === 'short' ? plan.shortTitle : plan.title, LIMITS.ytTitleChars) || cleanLine(plan.headline, LIMITS.ytTitleChars)
  let body = plan.description.trim()
  const parts = [body, FOOTER].filter(Boolean)
  let description = parts.join('\n\n')
  while (utf8Bytes(description) > LIMITS.ytDescriptionBytes && body.length > 0) {
    body = cutAtWord(body, Math.floor(body.length * 0.9))
    description = [body, FOOTER].filter(Boolean).join('\n\n')
  }
  const hashtags = uniqueBy([...(format === 'short' ? ['#Shorts'] : []), ...plan.hashtags, '#LokLensNews'], (h) => h.toLowerCase()).slice(
    0,
    LIMITS.ytHashtags,
  )
  const tags: string[] = []
  let chars = 0
  for (const t of uniqueBy(['LokLens News', 'लोकलेंस न्यूज़', ...plan.tags], (x) => x.toLowerCase())) {
    // YouTube counts a tag with a space as quoted (+2) and a comma between tags.
    const cost = t.length + (t.includes(' ') ? 2 : 0) + 1
    if (chars + cost > LIMITS.ytTagsChars) break
    tags.push(t)
    chars += cost
  }
  return { title, description, tags, hashtags }
}

/* --------------------------------------------------------------- timeline */

export interface TimelineSegment {
  srcStart: number
  srcEnd: number
  /** Output time at which this segment starts. */
  outStart: number
}

export interface Timeline {
  format: OutputFormat
  width: number
  height: number
  fps: number
  introSec: number
  outroSec: number
  segments: TimelineSegment[]
  /** Output time where the footage ends and the outro starts. */
  footageEnd: number
  totalSec: number
}

export const FPS = 30

export function buildTimeline(plan: StoryPlan, format: OutputFormat): Timeline {
  const full = format === 'full'
  const introSec = full ? 2.4 : 1.2
  const outroSec = full ? 4 : 2.5
  const ranges = full ? [plan.trim] : plan.shortRanges
  const segments: TimelineSegment[] = []
  let t = introSec
  for (const r of ranges) {
    segments.push({ srcStart: r.start, srcEnd: r.end, outStart: round2(t) })
    t += r.end - r.start
  }
  const footageEnd = round2(t)
  return {
    format,
    width: full ? 1920 : 1080,
    height: full ? 1080 : 1920,
    fps: FPS,
    introSec,
    outroSec,
    segments,
    footageEnd,
    totalSec: round2(footageEnd + outroSec),
  }
}

/** Source time → output time, or null when that moment is not in the output. */
export function toOutput(srcTime: number, tl: Timeline): number | null {
  for (const s of tl.segments) {
    if (srcTime >= s.srcStart && srcTime < s.srcEnd) return round2(s.outStart + (srcTime - s.srcStart))
  }
  return null
}

/** Output time → the segment and source time under it, or null in the intro/outro. */
export function toSource(outTime: number, tl: Timeline): { segment: number; srcTime: number } | null {
  for (let i = 0; i < tl.segments.length; i++) {
    const s = tl.segments[i]
    const len = s.srcEnd - s.srcStart
    if (outTime >= s.outStart && outTime < s.outStart + len) return { segment: i, srcTime: s.srcStart + (outTime - s.outStart) }
  }
  return null
}

/** Source-time spans → output-time spans, clipped to each segment they touch. */
export function mapSpans<T extends TimeRange>(items: T[], tl: Timeline): T[] {
  const out: T[] = []
  for (const it of items) {
    for (const s of tl.segments) {
      const start = Math.max(it.start, s.srcStart)
      const end = Math.min(it.end, s.srcEnd)
      if (end - start < 0.25) continue
      out.push({ ...it, start: round2(s.outStart + start - s.srcStart), end: round2(s.outStart + end - s.srcStart) })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Source-time points → output-time points (dropped when not in the output). */
export function mapPoints<T extends { start: number }>(items: T[], tl: Timeline): T[] {
  const out: T[] = []
  for (const it of items) {
    const t = toOutput(it.start, tl)
    if (t !== null) out.push({ ...it, start: t })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Everything drawn over the footage, in output time. */
export interface OverlaySchedule {
  /** Headline card shown at the start of the footage. */
  headline: TimeRange
  captions: CaptionSegment[]
  lowerThirds: (LowerThird & { end: number })[]
  highlights: (Highlight & { end: number })[]
  emphasis: TimeRange[]
}

export function overlaySchedule(plan: StoryPlan, tl: Timeline): OverlaySchedule {
  const footageStart = tl.introSec
  const headline = { start: round2(footageStart + 0.3), end: round2(Math.min(tl.footageEnd, footageStart + (tl.format === 'full' ? 6.3 : 4))) }
  const busy = (t: number) => t >= headline.start - 0.2 && t <= headline.end + 0.3
  const lowerThirds = mapPoints(plan.lowerThirds, tl)
    .map((l) => ({ ...l, start: busy(l.start) ? headline.end + 0.4 : l.start }))
    .map((l) => ({ ...l, end: round2(Math.min(tl.footageEnd - 0.5, l.start + 5)) }))
    .filter((l) => l.end - l.start >= 2)
  const highlights = mapPoints(plan.highlights, tl)
    .filter((h) => !busy(h.start))
    .map((h) => ({ ...h, end: round2(Math.min(tl.footageEnd - 0.3, h.start + 4)) }))
    .filter((h) => h.end - h.start >= 2)
  const emphasis = mapPoints(
    plan.emphasis.map((start) => ({ start })),
    tl,
  )
    .map((e) => ({ start: e.start, end: round2(Math.min(tl.footageEnd - 0.5, e.start + 3.5)) }))
    .filter((e) => e.end - e.start >= 1.5)
  return {
    headline,
    captions: plan.showCaptions ? mapSpans(plan.captions, tl) : [],
    lowerThirds,
    highlights,
    emphasis,
  }
}

/* ------------------------------------------------------------ sound design */

export type SfxKind = 'sting' | 'impact' | 'whoosh' | 'swoosh' | 'ding' | 'hit' | 'riser' | 'click'

export interface SfxCue {
  at: number
  kind: SfxKind
  gain: number
}

/** The intro's impact beat: the impact sound plays here and the picture flashes with it. */
export function introImpactAt(tl: Timeline): number {
  return round2(Math.max(0, tl.introSec * 0.32))
}

/** When each sound effect plays (output time). Quiet under speech, louder in the intro and outro. */
export function sfxCues(tl: Timeline, ov: OverlaySchedule): SfxCue[] {
  const cues: SfxCue[] = [
    { at: 0, kind: 'sting', gain: 0.75 },
    { at: introImpactAt(tl), kind: 'impact', gain: 0.6 },
    { at: Math.max(0, tl.introSec - 0.35), kind: 'whoosh', gain: 0.55 },
    { at: ov.headline.start, kind: 'swoosh', gain: 0.32 },
  ]
  for (const l of ov.lowerThirds) cues.push({ at: l.start, kind: 'swoosh', gain: 0.22 })
  for (const h of ov.highlights) cues.push({ at: h.start, kind: 'ding', gain: 0.2 })
  for (const e of ov.emphasis) cues.push({ at: e.start, kind: 'hit', gain: 0.22 })
  // Jump cuts in the Short get a flash on screen and a soft swoosh.
  for (const s of tl.segments.slice(1)) cues.push({ at: round2(Math.max(0, s.outStart - 0.12)), kind: 'swoosh', gain: 0.18 })
  cues.push({ at: Math.max(0, tl.footageEnd - 1.4), kind: 'riser', gain: 0.35 })
  cues.push({ at: tl.footageEnd, kind: 'whoosh', gain: 0.5 })
  cues.push({ at: round2(tl.footageEnd + Math.min(1.4, tl.outroSec * 0.45)), kind: 'click', gain: 0.5 })
  return cues.filter((c) => c.at >= 0 && c.at < tl.totalSec).sort((a, b) => a.at - b.at)
}

export interface GainKey {
  t: number
  g: number
}

export const MUSIC_LEVEL = { intro: 0.5, underSpeech: 0.075, gap: 0.15, outro: 0.45 } as const

/**
 * Music bed level over time: full in the intro and outro, ducked under speech, a little up in long pauses.
 * Speech is the captions in output time; without captions the bed stays at the speech level.
 */
export function musicEnvelope(tl: Timeline, speech: TimeRange[]): GainKey[] {
  const ramp = 0.35
  const keys: GainKey[] = [
    { t: 0, g: MUSIC_LEVEL.intro },
    { t: tl.introSec - 0.1, g: MUSIC_LEVEL.intro },
    { t: tl.introSec + ramp, g: MUSIC_LEVEL.underSpeech },
  ]
  if (speech.length) {
    const sorted = [...speech].sort((a, b) => a.start - b.start)
    for (let i = 0; i < sorted.length - 1; i++) {
      const gapStart = sorted[i].end
      const gapEnd = sorted[i + 1].start
      if (gapEnd - gapStart >= 1.6) {
        keys.push({ t: gapStart + 0.2, g: MUSIC_LEVEL.underSpeech }, { t: gapStart + 0.2 + ramp, g: MUSIC_LEVEL.gap })
        keys.push({ t: gapEnd - ramp - 0.1, g: MUSIC_LEVEL.gap }, { t: gapEnd - 0.1, g: MUSIC_LEVEL.underSpeech })
      }
    }
  }
  keys.push({ t: tl.footageEnd - 0.2, g: MUSIC_LEVEL.underSpeech }, { t: tl.footageEnd + ramp, g: MUSIC_LEVEL.outro })
  keys.push({ t: tl.totalSec - 0.8, g: MUSIC_LEVEL.outro }, { t: tl.totalSec, g: 0 })
  // Keep keys in time order and drop any a short timeline made non-increasing.
  const out: GainKey[] = []
  for (const k of keys.sort((a, b) => a.t - b.t)) {
    if (k.t < 0) continue
    const prev = out[out.length - 1]
    if (prev && k.t <= prev.t) prev.g = k.g
    else out.push({ t: round2(k.t), g: k.g })
  }
  return out
}

/** Linear interpolation over gain keys. */
export function gainAt(keys: GainKey[], t: number): number {
  if (!keys.length) return 0
  if (t <= keys[0].t) return keys[0].g
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]
    if (t <= b.t) {
      const a = keys[i - 1]
      const f = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t)
      return a.g + (b.g - a.g) * f
    }
  }
  return keys[keys.length - 1].g
}

/* ----------------------------------------------------------------- misc */

/** Evenly spread keyframe times for the AI to look at (inside the video, never the first/last second). */
export function keyframeTimes(durationSec: number, count = 6): number[] {
  if (!(durationSec > 0)) return []
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push(round2(Math.min(durationSec - 0.5, Math.max(0.5, (durationSec * (i + 0.5)) / count))))
  return [...new Set(out)]
}

/** Whether the plan may go to review: real AI text, a title and at least one output. */
export function planProblems(plan: StoryPlan): string[] {
  const p: string[] = []
  if (plan.source !== 'ai') p.push('This is sample text, not from your video. Connect the AI to send real posts.')
  if (!plan.title.trim()) p.push('The video needs a title.')
  if (!plan.shortTitle.trim()) p.push('The Short needs a title.')
  return p
}
