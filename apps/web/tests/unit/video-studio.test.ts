import { describe, expect, it } from 'vitest'

import { paragraphsToLexical } from '@/lib/video-studio/articleBody'
import { demoPlan } from '@/lib/video-studio/demoPlan'
import { formatTimecode, utf8Bytes } from '@/lib/video-studio/format'
import {
  LIMITS,
  MUSIC_LEVEL,
  buildTimeline,
  cleanLine,
  gainAt,
  introImpactAt,
  keyframeTimes,
  mapSpans,
  musicEnvelope,
  normalizeHashtag,
  overlaySchedule,
  planProblems,
  revisePlan,
  sanitizePlan,
  sanitizeTranscript,
  sfxCues,
  snapCaptions,
  toOutput,
  toSource,
  youtubeTexts,
  type PlanContext,
} from '@/lib/video-studio/plan'
import { BlobCollector } from '@/lib/video-studio/render/collector'
import { GainCursor, Limiter, MusicBed, peakOf, speechGain, synthSfx } from '@/lib/video-studio/render/dsp'
import type { CaptionSegment, StoryPlan } from '@/lib/video-studio/types'

const caps = (...spans: [number, number][]): CaptionSegment[] => spans.map(([start, end], i) => ({ start, end, text: `वाक्य ${i + 1}` }))

function ctx(over: Partial<PlanContext> = {}): PlanContext {
  return { durationSec: 120, captions: caps([5, 9], [9.5, 14], [20, 26], [100, 108]), categories: [{ slug: 'pradesh' }, { slug: 'desh' }], frameTimes: [10, 30, 50], model: 'gemini-test', ...over }
}

function aiPlan(over: Record<string, unknown> = {}, c: Partial<PlanContext> = {}): StoryPlan {
  return sanitizePlan(
    {
      headline: 'देहरादून में भारी बारिश से कई सड़कें बंद',
      shortHeadline: 'देहरादून में भारी बारिश',
      title: 'देहरादून में भारी बारिश, कई सड़कें बंद | LokLens',
      shortTitle: 'देहरादून में बारिश का कहर',
      description: 'देहरादून में रात से हो रही बारिश के कारण कई सड़कें बंद हैं।',
      hashtags: ['#Uttarakhand', 'देहरादून', '#बारिश'],
      tags: ['देहरादून', 'बारिश'],
      mood: 'serious',
      isBreaking: false,
      location: 'देहरादून',
      reporterName: '',
      categorySlug: 'pradesh',
      trim: { start: 2, end: 115 },
      lowerThirds: [{ start: 20, name: 'सुनील कुमार', role: 'स्थानीय निवासी' }],
      highlights: [
        { start: 30, text: '12 सड़कें बंद' },
        { start: 60, text: 'स्कूलों में छुट्टी' },
      ],
      emphasis: [40, 70],
      shortRanges: [
        { start: 5, end: 26 },
        { start: 100, end: 108 },
      ],
      thumbnailFrame: 1,
      thumbnailText: 'बारिश का कहर',
      article: { title: 'देहरादून में बारिश', summary: 'सारांश।', paragraphs: ['पहला अनुच्छेद।', 'दूसरा अनुच्छेद।'], factsToVerify: ['12 सड़कें'] },
      ...over,
    },
    ctx(c),
  )
}

describe('text helpers', () => {
  it('cleans lines and hashtags', () => {
    expect(cleanLine('  <b>नमस्ते</b>\n दुनिया  ', 50)).toBe('bनमस्ते/b दुनिया')
    expect(cleanLine(42, 10)).toBe('')
    expect(normalizeHashtag('देहरादून')).toBe('#देहरादून')
    expect(normalizeHashtag('#Uttara khand!')).toBe('#Uttarakhand')
    expect(normalizeHashtag('###')).toBeNull()
  })
  it('formats times and counts bytes', () => {
    expect(formatTimecode(65)).toBe('01:05')
    expect(formatTimecode(3725)).toBe('1:02:05')
    expect(formatTimecode(Number.NaN)).toBe('--:--')
    expect(utf8Bytes('क')).toBe(3)
  })
})

describe('sanitizeTranscript', () => {
  it('drops junk, sorts, removes overlaps and keeps captions inside the video', () => {
    const out = sanitizeTranscript(
      {
        segments: [
          { start: 10, end: 12, text: 'दूसरा' },
          { start: 1, end: 11, text: 'पहला' },
          { start: 'x', end: 3, text: 'बेकार' },
          { start: 5, end: 6, text: '' },
          { start: 200, end: 210, text: 'बाहर' },
        ],
      },
      60,
    )
    expect(out.map((s) => s.text)).toEqual(['पहला', 'दूसरा'])
    for (let i = 1; i < out.length; i++) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].end)
    expect(out[0].end - out[0].start).toBeLessThanOrEqual(LIMITS.captionMaxSec)
    expect(out.every((s) => s.end <= 60)).toBe(true)
  })
  it('splits long captions and never lets the minimum length overlap the next one', () => {
    const long = Array.from({ length: 30 }, (_, i) => `शब्द${i}`).join(' ')
    const out = sanitizeTranscript({ segments: [{ start: 0, end: 6, text: long }, { start: 6.1, end: 6.2, text: 'छोटा' }, { start: 6.4, end: 8, text: 'अगला' }] }, 20)
    expect(out.filter((s) => s.text.startsWith('शब्द')).length).toBeGreaterThan(1)
    expect(out.every((s) => s.text.length <= LIMITS.captionChars)).toBe(true)
    for (let i = 1; i < out.length; i++) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].end)
  })
  it('returns nothing for garbage', () => {
    expect(sanitizeTranscript(null, 10)).toEqual([])
    expect(sanitizeTranscript({ segments: 'x' }, 10)).toEqual([])
  })
})

describe('snapCaptions', () => {
  it('moves a caption start onto a nearby pause', () => {
    const values = new Float32Array(200).fill(0.2)
    values[96] = 0.001 // a pause at 4.8 s (rate 20)
    const out = snapCaptions(caps([1, 4.6], [5, 8]), { rate: 20, values })
    expect(out[1].start).toBe(4.8)
    expect(out[0].end).toBeLessThanOrEqual(4.8)
  })
  it('leaves captions alone without a clear pause', () => {
    const values = new Float32Array(200).fill(0.2)
    expect(snapCaptions(caps([1, 4.6], [5, 8]), { rate: 20, values })).toEqual(caps([1, 4.6], [5, 8]))
  })
})

describe('sanitizePlan', () => {
  it('never throws and fills safe defaults from garbage', () => {
    const p = sanitizePlan('not json', ctx())
    expect(p.headline).toBe('वाक्य 1')
    expect(p.mood).toBe('neutral')
    expect(p.categorySlug).toBeNull()
    expect(p.trim.start).toBeLessThan(5)
    expect(p.shortRanges.length).toBeGreaterThan(0)
    expect(p.article.paragraphs).toEqual([])
  })
  it('keeps speech inside the trim and only known categories', () => {
    const p = aiPlan({ trim: { start: 7, end: 50 }, categorySlug: 'nope' })
    expect(p.trim.start).toBeLessThanOrEqual(5 - 0.3)
    expect(p.trim.end).toBeGreaterThanOrEqual(108)
    expect(p.categorySlug).toBeNull()
  })
  it("adds the uploader's reporter strip and spaces the graphics", () => {
    const p = aiPlan({}, { reporterName: 'अंकिता' })
    expect(p.reporterName).toBe('अंकिता')
    expect(p.lowerThirds.some((l) => l.name === 'अंकिता' && l.role === 'संवाददाता, देहरादून')).toBe(true)
    for (let i = 1; i < p.lowerThirds.length; i++) expect(p.lowerThirds[i].start - p.lowerThirds[i - 1].start).toBeGreaterThanOrEqual(6)
    expect(p.emphasis.every((t) => t >= p.trim.start + 6)).toBe(true)
  })
  it('makes a Short of 15–60 s, falling back to the opening', () => {
    const total = (p: StoryPlan) => p.shortRanges.reduce((n, r) => n + r.end - r.start, 0)
    const p = aiPlan()
    expect(total(p)).toBeGreaterThanOrEqual(LIMITS.shortMinSec)
    expect(total(p)).toBeLessThanOrEqual(LIMITS.shortMaxSec)
    const fallback = aiPlan({ shortRanges: [{ start: 30, end: 33 }] })
    expect(fallback.shortRanges).toEqual([{ start: fallback.trim.start, end: fallback.trim.start + 45 }])
  })
  it('normalises hashtags, picks the thumbnail frame and empties a thin article', () => {
    const p = aiPlan({ article: { title: 'x', summary: 'y', paragraphs: ['केवल एक'], factsToVerify: [] } })
    expect(p.hashtags).toEqual(['#Uttarakhand', '#देहरादून', '#बारिश'])
    expect(p.thumbnail.time).toBe(30)
    expect(p.article.paragraphs).toEqual([])
  })
})

describe('youtubeTexts', () => {
  it('adds the channel footer, #Shorts for the Short and stays inside the limits', () => {
    const p = aiPlan({ description: 'लंबा '.repeat(3000), tags: Array.from({ length: 12 }, (_, i) => `टैग नंबर ${i} बहुत लंबा शब्द`) })
    const full = youtubeTexts(p, 'full')
    const short = youtubeTexts(p, 'short')
    expect(full.description).toContain('https://loklensnews.com')
    expect(utf8Bytes(full.description)).toBeLessThanOrEqual(LIMITS.ytDescriptionBytes)
    expect(short.hashtags[0]).toBe('#Shorts')
    expect(full.hashtags).toContain('#LokLensNews')
    expect(full.hashtags).not.toContain('#Shorts')
    expect(full.title.length).toBeLessThanOrEqual(100)
    const cost = full.tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 2 : 0) + 1, 0)
    expect(cost).toBeLessThanOrEqual(LIMITS.ytTagsChars)
    expect(full.tags[0]).toBe('LokLens News')
  })
})

describe('timeline', () => {
  const p = aiPlan()
  it('lays the full video out as intro + trimmed footage + outro', () => {
    const tl = buildTimeline(p, 'full')
    expect(tl.width).toBe(1920)
    expect(tl.segments).toHaveLength(1)
    expect(tl.footageEnd).toBeCloseTo(tl.introSec + (p.trim.end - p.trim.start), 2)
    expect(tl.totalSec).toBeCloseTo(tl.footageEnd + tl.outroSec, 2)
    expect(toOutput(p.trim.start + 10, tl)).toBeCloseTo(tl.introSec + 10, 2)
    expect(toSource(1, tl)).toBeNull()
    expect(toSource(tl.introSec + 1, tl)?.srcTime).toBeCloseTo(p.trim.start + 1, 2)
  })
  it('joins the Short ranges back to back and maps spans per range', () => {
    const tl = buildTimeline(p, 'short')
    expect(tl.height).toBe(1920)
    expect(tl.segments.length).toBe(p.shortRanges.length)
    const [a, b] = tl.segments
    expect(b.outStart).toBeCloseTo(a.outStart + (a.srcEnd - a.srcStart), 2)
    expect(toOutput(50, tl)).toBeNull()
    const spans = mapSpans([{ start: 24, end: 102, text: 'x' }], tl)
    expect(spans).toHaveLength(2)
    expect(spans[1].start).toBeCloseTo(b.outStart, 2)
  })
  it('schedules overlays inside the footage and sounds inside the video', () => {
    const tl = buildTimeline(p, 'short')
    const ov = overlaySchedule(p, tl)
    expect(ov.headline.start).toBeGreaterThan(tl.introSec)
    for (const l of ov.lowerThirds) expect(l.start).toBeGreaterThanOrEqual(ov.headline.end)
    const cues = sfxCues(tl, ov)
    expect(cues[0]).toMatchObject({ at: 0, kind: 'sting' })
    expect(cues.every((c, i) => c.at >= 0 && c.at < tl.totalSec && (i === 0 || c.at >= cues[i - 1].at))).toBe(true)
    // One swoosh at the Short's cut.
    expect(cues.some((c) => c.kind === 'swoosh' && Math.abs(c.at - (tl.segments[1].outStart - 0.12)) < 0.01)).toBe(true)
  })
  it('puts the intro impact (sound and flash) inside the intro, never on frame 0', () => {
    for (const format of ['full', 'short'] as const) {
      const tl = buildTimeline(p, format)
      const at = introImpactAt(tl)
      expect(at).toBeGreaterThan(0.3)
      expect(at + 0.18).toBeLessThan(tl.introSec)
      expect(sfxCues(tl, overlaySchedule(p, tl)).find((c) => c.kind === 'impact')?.at).toBe(at)
    }
  })
})

describe('music envelope', () => {
  const p = aiPlan()
  const tl = buildTimeline(p, 'full')
  const speech = overlaySchedule(p, tl).captions
  const keys = musicEnvelope(tl, speech)
  it('is loud in the intro, ducked under speech, up in long pauses and silent at the end', () => {
    expect(gainAt(keys, 0.5)).toBe(MUSIC_LEVEL.intro)
    expect(gainAt(keys, speech[0].start + 1)).toBeCloseTo(MUSIC_LEVEL.underSpeech, 5)
    const gap = speech.find((s, i) => speech[i + 1] && speech[i + 1].start - s.end > 10)
    expect(gap).toBeDefined()
    expect(gainAt(keys, gap!.end + 3)).toBeCloseTo(MUSIC_LEVEL.gap, 5)
    expect(gainAt(keys, tl.totalSec)).toBe(0)
    for (let i = 1; i < keys.length; i++) expect(keys[i].t).toBeGreaterThan(keys[i - 1].t)
  })
  it('GainCursor matches gainAt for times that move forward', () => {
    const cur = new GainCursor(keys)
    for (let t = 0; t <= tl.totalSec; t += 0.37) expect(cur.at(t)).toBeCloseTo(gainAt(keys, t), 9)
  })
})

describe('keyframes, demo plan and review gate', () => {
  it('spreads keyframes inside the video', () => {
    const k = keyframeTimes(60)
    expect(k).toHaveLength(6)
    expect(k.every((t) => t >= 0.5 && t <= 59.5)).toBe(true)
    expect(keyframeTimes(0)).toEqual([])
  })
  it('lets a real plan through and stops sample plans', () => {
    expect(planProblems(aiPlan())).toEqual([])
    const demo = demoPlan({ durationSec: 90, width: 1920, height: 1080, hasAudio: true }, 'राहुल')
    expect(demo.source).toBe('demo')
    expect(demo.reporterName).toBe('राहुल')
    expect(planProblems(demo)[0]).toMatch(/sample/i)
  })
})

describe('revisePlan', () => {
  it('applies corrections, removes cleared items and keeps the timing', () => {
    const p = aiPlan({}, { reporterName: 'अंकिता' })
    const r = revisePlan(p, {
      headline: '  नया <शीर्षक>  ',
      shortHeadline: '',
      lowerThirds: p.lowerThirds.map((l, i) => (i === 0 ? { name: 'सुनील कुमार रावत', role: l.role } : { name: '', role: '' })),
      highlights: ['', '15 सड़कें बंद'],
      captions: p.captions.map((c, i) => (i === 0 ? 'सुधरा हुआ कैप्शन' : c.text)),
    })
    expect(r.headline).toBe('नया शीर्षक')
    expect(r.shortHeadline).toBe(p.shortHeadline)
    expect(r.lowerThirds).toHaveLength(1)
    expect(r.lowerThirds[0]).toMatchObject({ name: 'सुनील कुमार रावत', start: p.lowerThirds[0].start })
    expect(r.highlights).toEqual([{ start: p.highlights[1].start, text: '15 सड़कें बंद' }])
    expect(r.captions[0]).toMatchObject({ start: p.captions[0].start, text: 'सुधरा हुआ कैप्शन' })
    expect(r.trim).toEqual(p.trim)
    expect(revisePlan(p, { showCaptions: false }).showCaptions).toBe(false)
  })
})

describe('article body', () => {
  it('turns paragraphs into Lexical JSON', () => {
    const body = paragraphsToLexical(['पहला  अनुच्छेद', '  ', 'दूसरा'])
    expect(body.root.children).toHaveLength(2)
    expect(body.root.children[0].children[0]).toMatchObject({ type: 'text', text: 'पहला अनुच्छेद' })
  })
})

describe('sound', () => {
  it('synthesises every effect: audible, finite, under full scale and the same each time', () => {
    for (const kind of ['sting', 'impact', 'whoosh', 'swoosh', 'ding', 'hit', 'riser', 'click'] as const) {
      const s = synthSfx(kind, 16_000)
      const peak = peakOf(s)
      expect(peak, kind).toBeGreaterThan(0.5)
      expect(peak, kind).toBeLessThanOrEqual(1)
      expect(s[0].every(Number.isFinite), kind).toBe(true)
      expect(synthSfx(kind, 16_000)[0]).toEqual(s[0])
    }
  })
  it('renders the music bed the same in chunks as in one go', () => {
    const one = new MusicBed('breaking', 8000).next(16_000)
    const bed = new MusicBed('breaking', 8000)
    const a = bed.next(7000)
    const b = bed.next(9000)
    expect(Array.from(a[0])).toEqual(Array.from(one[0].subarray(0, 7000)))
    expect(Array.from(b[0])).toEqual(Array.from(one[0].subarray(7000)))
    expect(peakOf(one)).toBeLessThan(1.6)
    expect(peakOf(one)).toBeGreaterThan(0.05)
  })
  it('levels speech within bounds and limits peaks', () => {
    expect(speechGain([])).toBe(1)
    expect(speechGain(new Array(100).fill(0.05))).toBe(4)
    expect(speechGain(new Array(100).fill(0.2))).toBeCloseTo(1, 5)
    expect(speechGain(new Array(100).fill(0.9))).toBe(0.7)
    const L = Float32Array.from([0.2, 1.5, -2, 0.5])
    const R = Float32Array.from([0.1, 0.1, 0.1, 3])
    new Limiter(0.9, 8000).process(L, R)
    expect(Math.max(...L.map(Math.abs), ...R.map(Math.abs))).toBeLessThanOrEqual(0.9 + 1e-6)
  })
})

describe('BlobCollector', () => {
  it('collects sequential writes and patches pending bytes', async () => {
    const col = new BlobCollector(8)
    const w = col.writable.getWriter()
    await w.write({ type: 'write', data: new Uint8Array([1, 2, 3, 4]), position: 0 })
    await w.write({ type: 'write', data: new Uint8Array([5, 6, 7, 8, 9, 10]), position: 4 }) // flushes at 8+ bytes
    await w.write({ type: 'write', data: new Uint8Array([11, 12]), position: 10 })
    await w.write({ type: 'write', data: new Uint8Array([99]), position: 11 }) // patch inside pending
    await w.write({ type: 'write', data: new Uint8Array([13]), position: 13 }) // gap → zero fill
    await w.close()
    const bytes = new Uint8Array(await col.toBlob('video/mp4').arrayBuffer())
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 99, 0, 13])
  })
  it('refuses to rewrite bytes already moved out', async () => {
    const col = new BlobCollector(4)
    const w = col.writable.getWriter()
    await w.write({ type: 'write', data: new Uint8Array([1, 2, 3, 4, 5]), position: 0 })
    await expect(w.write({ type: 'write', data: new Uint8Array([0]), position: 1 })).rejects.toThrow(/out of order/)
  })
})
