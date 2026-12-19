'use client'

/**
 * AI Video Studio (docs/ai-video-studio.md). One reporter video in; the AI (Gemini) listens to it and writes the
 * story; this browser makes the finished video, a vertical Short, a thumbnail and an article image with effects
 * and sound; an editor checks them and sends everything to review. Nothing is published from here.
 */
import { useEffect, useRef, useState } from 'react'

import { demoPlan } from '@/lib/video-studio/demoPlan'
import { formatTimecode } from '@/lib/video-studio/format'
import { keyframeTimes, snapCaptions, youtubeTexts, type Envelope } from '@/lib/video-studio/plan'
import type { RenderedVideo, SourceMedia } from '@/lib/video-studio/render'
import type { CaptionSegment, OutputFormat, SourceInfo, StoryPlan } from '@/lib/video-studio/types'

import { PickStep } from './PickStep'
import { ResultStep } from './ResultStep'
import type { StepStatus, StepView } from './ui'
import { WorkingStep } from './WorkingStep'

const loadEngine = () => import('@/lib/video-studio/render')

type Stage = 'pick' | 'working' | 'result'
type StepId = 'read' | 'listen' | 'write' | 'full' | 'short' | 'stills'

const STEP_NAMES: Record<StepId, string> = {
  read: 'Reading the video',
  listen: 'Listening to the report',
  write: 'Writing the story',
  full: 'Making the full video',
  short: 'Making the Short',
  stills: 'Making the thumbnail and article image',
}
const STEP_IDS = Object.keys(STEP_NAMES) as StepId[]

type Steps = Record<StepId, { status: StepStatus; progress?: number; note?: string }>
const freshSteps = (): Steps => Object.fromEntries(STEP_IDS.map((id) => [id, { status: 'pending' }])) as Steps

export interface Outputs {
  full: RenderedVideo & { url: string }
  short: RenderedVideo & { url: string }
  thumbnail: { blob: Blob; url: string }
  image: { blob: Blob; url: string }
}

/** YouTube texts as the editor sees them (hashtags space-separated, tags comma-separated). */
export interface YtDraft {
  title: string
  description: string
  hashtags: string
  tags: string
}
export type Drafts = Record<OutputFormat, YtDraft>

function draftFrom(plan: StoryPlan, format: OutputFormat): YtDraft {
  const t = youtubeTexts(plan, format)
  return { title: t.title, description: t.description, hashtags: t.hashtags.join(' '), tags: t.tags.join(', ') }
}

function revoke(o: Outputs | null) {
  if (!o) return
  for (const u of [o.full.url, o.short.url, o.thumbnail.url, o.image.url]) URL.revokeObjectURL(u)
}

const isAbort = (err: unknown) => (err as Error)?.name === 'AbortError'
const messageOf = (err: unknown) =>
  (err as Error)?.name === 'StudioError' ? (err as Error).message : (err as Error)?.message || 'Something went wrong. Please try again.'

interface Material {
  wav: Blob
  envelope: Envelope
  frames: { time: number; blob: Blob }[]
}

async function askAi<T>(form: FormData, signal: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api/admin/video-studio/ai', { method: 'POST', body: form, credentials: 'include', signal })
  } catch (err) {
    if (isAbort(err)) throw err
    throw new Error('The connection to the server dropped. Check the internet, then press "Try again".')
  }
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & T) | null
  if (!res.ok || !body?.ok) {
    const timeout = res.status === 504 || res.status === 524
    throw new Error(body?.error || (timeout ? 'The AI took too long. Press "Try again".' : `The AI step failed (HTTP ${res.status}).`))
  }
  return body
}

export function StudioApp({ aiReady, handoffBlocked, maxMinutes }: { aiReady: boolean; handoffBlocked: string | null; maxMinutes: number }) {
  const [stage, setStage] = useState<Stage>('pick')
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<SourceInfo | null>(null)
  const [probing, setProbing] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)
  const [reporter, setReporter] = useState('')
  const [rights, setRights] = useState(false)
  const [steps, setSteps] = useState<Steps>(freshSteps)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  const [previewShape, setPreviewShape] = useState<OutputFormat>('full')
  const [plan, setPlan] = useState<StoryPlan | null>(null)
  const [outputs, setOutputs] = useState<Outputs | null>(null)
  const [drafts, setDrafts] = useState<Drafts | null>(null)
  const [sent, setSent] = useState(false)

  const mediaRef = useRef<SourceMedia | null>(null)
  const materialRef = useRef<Material | null>(null)
  const captionsRef = useRef<CaptionSegment[] | null>(null)
  const planRef = useRef<StoryPlan | null>(null)
  const logoRef = useRef<HTMLImageElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const previewRef = useRef<HTMLCanvasElement | null>(null)
  const outputsRef = useRef<Outputs | null>(null)
  const pickSeq = useRef(0)

  useEffect(() => {
    outputsRef.current = outputs
  }, [outputs])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      mediaRef.current?.input.dispose()
      revoke(outputsRef.current)
    },
    [],
  )

  // Leaving the page loses the work: warn while working, and while results are not sent yet.
  useEffect(() => {
    if (stage === 'pick' || (stage === 'result' && sent)) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [stage, sent])

  function forgetSource() {
    mediaRef.current?.input.dispose()
    mediaRef.current = null
    materialRef.current = null
    captionsRef.current = null
    planRef.current = null
  }

  async function pick(f: File | null) {
    const seq = ++pickSeq.current
    forgetSource()
    setFile(f)
    setInfo(null)
    setPickError(null)
    setNotice(null)
    if (!f) return
    setProbing(true)
    try {
      const engine = await loadEngine()
      const media = await engine.openSource(f)
      if (seq !== pickSeq.current) {
        media.input.dispose()
        return
      }
      mediaRef.current = media
      setInfo(media.info)
    } catch (err) {
      if (seq === pickSeq.current) setPickError(messageOf(err))
    } finally {
      if (seq === pickSeq.current) setProbing(false)
    }
  }

  const problems: string[] = []
  if (info) {
    if (info.durationSec > maxMinutes * 60) problems.push(`This video is ${formatTimecode(info.durationSec)} long. The studio takes videos up to ${maxMinutes} minutes.`)
    if (info.durationSec < 5) problems.push('This video is too short. Upload the whole report.')
    if (!info.hasAudio) problems.push("This video has no sound we can read. The AI needs the reporter's voice.")
  }

  async function run(rebuild?: StoryPlan) {
    const media = mediaRef.current
    if (!media) return
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller
    let current: StepId = 'read'
    const started: Partial<Record<StepId, number>> = {}
    const mark = (id: StepId, status: StepStatus, progress?: number, note?: string) => {
      current = id
      if (status === 'active') started[id] ??= performance.now()
      let n = note
      if (status === 'active' && progress !== undefined && progress > 0.04 && started[id]) {
        const left = ((performance.now() - started[id]) / progress) * (1 - progress)
        n = `${Math.round(progress * 100)}% · about ${left < 60_000 ? 'a minute' : `${Math.ceil(left / 60_000)} minutes`} left`
      }
      setSteps((s) => ({ ...s, [id]: { status, progress, note: n } }))
    }

    setError(null)
    setNotice(null)
    setRebuilding(Boolean(rebuild))
    setStage('working')
    setSteps(() => {
      const s = freshSteps()
      if (rebuild || planRef.current) {
        for (const id of ['read', 'write'] as const) s[id] = { status: 'done' }
        s.listen = captionsRef.current ? { status: 'done' } : { status: 'skipped', note: 'The AI is not connected' }
      }
      return s
    })

    try {
      const engine = await loadEngine()
      await engine.loadFonts()
      logoRef.current ??= await engine.loadImage('/brand/logo-square-1024.jpg')
      const durationSec = media.info.durationSec

      let story = rebuild ?? planRef.current
      if (!story) {
        if (!materialRef.current) {
          mark('read', 'active', 0)
          if (!media.audio) throw new Error("This video has no sound we can read. The AI needs the reporter's voice.")
          const speech = await engine.extractSpeech(media.audio, durationSec, (p) => mark('read', 'active', p * 0.85), signal)
          const frames = await engine.extractFrames(media.video, keyframeTimes(durationSec, 6), 640, signal)
          materialRef.current = { ...speech, frames }
        }
        mark('read', 'done')
        const m = materialRef.current
        if (aiReady) {
          if (!captionsRef.current) {
            mark('listen', 'active', undefined, 'The AI is writing down what is said…')
            const form = new FormData()
            form.set('step', 'transcribe')
            form.set('durationSec', String(durationSec))
            form.set('audio', m.wav, 'speech.wav')
            const body = await askAi<{ transcript: { segments: CaptionSegment[] } }>(form, signal)
            captionsRef.current = snapCaptions(body.transcript.segments, m.envelope)
          }
          mark('listen', 'done', undefined, `${captionsRef.current.length} caption lines`)
          mark('write', 'active', undefined, 'Headline, edit, Short, article…')
          const form = new FormData()
          form.set('step', 'plan')
          form.set(
            'context',
            JSON.stringify({ durationSec, reporterName: reporter.trim(), captions: captionsRef.current, frameTimes: m.frames.map((f) => f.time) }),
          )
          m.frames.forEach((f, i) => form.append('frames', f.blob, `frame-${i}.jpg`))
          story = (await askAi<{ plan: StoryPlan }>(form, signal)).plan
        } else {
          mark('listen', 'skipped', undefined, 'The AI is not connected')
          story = demoPlan(media.info, reporter.trim())
        }
        planRef.current = story
        mark('write', 'done', undefined, story.source === 'demo' ? 'Sample text (not from your video)' : story.model ? `Written by ${story.model}` : undefined)
      }

      const gain = engine.speechGain(materialRef.current?.envelope.values ?? [])
      const dateText = new Intl.DateTimeFormat('hi-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())
      const preview = (src: HTMLCanvasElement) => {
        const el = previewRef.current
        if (!el) return
        const w = src.width >= src.height ? 640 : 288
        const h = Math.round((w * src.height) / src.width)
        if (el.width !== w || el.height !== h) {
          el.width = w
          el.height = h
        }
        el.getContext('2d')?.drawImage(src, 0, 0, w, h)
      }
      const base = { video: media.video, audio: media.audio, info: media.info, plan: story, logo: logoRef.current, dateText, speechGain: gain, onPreview: preview, signal }

      setPreviewShape('full')
      mark('full', 'active', 0)
      const full = await engine.renderVideo({ ...base, format: 'full', onProgress: (p) => mark('full', 'active', p) })
      mark('full', 'done', undefined, `${formatTimecode(full.durationSec)} · ${(full.blob.size / 1024 / 1024).toFixed(0)} MB`)
      setPreviewShape('short')
      mark('short', 'active', 0)
      const short = await engine.renderVideo({ ...base, format: 'short', onProgress: (p) => mark('short', 'active', p) })
      mark('short', 'done', undefined, `${formatTimecode(short.durationSec)} · ${(short.blob.size / 1024 / 1024).toFixed(0)} MB`)
      mark('stills', 'active')
      const stillInput = { video: media.video, info: media.info, plan: story, logo: logoRef.current }
      const thumbnail = await engine.renderThumbnail(stillInput)
      const image = await engine.renderArticleImage(stillInput)
      mark('stills', 'done')

      const next: Outputs = {
        full: { ...full, url: URL.createObjectURL(full.blob) },
        short: { ...short, url: URL.createObjectURL(short.blob) },
        thumbnail: { blob: thumbnail, url: URL.createObjectURL(thumbnail) },
        image: { blob: image, url: URL.createObjectURL(image) },
      }
      revoke(outputsRef.current)
      outputsRef.current = next
      setOutputs(next)
      setPlan(story)
      planRef.current = story
      setDrafts((d) => (rebuild && d ? d : { full: draftFrom(story, 'full'), short: draftFrom(story, 'short') }))
      setSent(false)
      setStage('result')
    } catch (err) {
      if (isAbort(err)) {
        setStage(rebuild && outputsRef.current ? 'result' : 'pick')
        setNotice('Stopped. Nothing was sent anywhere.')
        return
      }
      console.error('[video-studio]', err)
      mark(current, 'error')
      setError(messageOf(err))
    } finally {
      abortRef.current = null
    }
  }

  function reset() {
    abortRef.current?.abort()
    forgetSource()
    revoke(outputsRef.current)
    outputsRef.current = null
    setOutputs(null)
    setPlan(null)
    setDrafts(null)
    setSent(false)
    setFile(null)
    setInfo(null)
    setRights(false)
    setReporter('')
    setError(null)
    setNotice(null)
    setSteps(freshSteps())
    setStage('pick')
  }

  const stepViews: StepView[] = STEP_IDS.map((id) => ({ id, name: STEP_NAMES[id], ...steps[id] }))

  if (stage === 'working') {
    return (
      <WorkingStep
        steps={stepViews}
        error={error}
        canvasRef={previewRef}
        shape={previewShape}
        rebuilding={rebuilding}
        onCancel={() => abortRef.current?.abort()}
        onRetry={() => void run(rebuilding ? (planRef.current ?? undefined) : undefined)}
        onBack={() => {
          if (rebuilding && outputsRef.current) {
            setError(null)
            setStage('result')
          } else {
            setError(null)
            setStage('pick')
          }
        }}
      />
    )
  }

  if (stage === 'result' && plan && outputs && drafts) {
    return (
      <ResultStep
        plan={plan}
        outputs={outputs}
        drafts={drafts}
        setDrafts={setDrafts}
        notice={notice}
        sent={sent}
        handoffBlocked={handoffBlocked}
        onRebuild={(p) => {
          planRef.current = p
          void run(p)
        }}
        onReset={reset}
        onSent={() => setSent(true)}
      />
    )
  }

  return (
    <PickStep
      file={file}
      info={info}
      probing={probing}
      error={pickError}
      notice={notice}
      problems={problems}
      reporter={reporter}
      setReporter={setReporter}
      rights={rights}
      setRights={setRights}
      aiReady={aiReady}
      maxMinutes={maxMinutes}
      onPick={(f) => void pick(f)}
      onStart={() => void run()}
    />
  )
}
