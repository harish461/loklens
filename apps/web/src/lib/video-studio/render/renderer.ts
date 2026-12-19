/**
 * Renders one output, the full news video or the vertical Short, in the browser: decodes the reporter's video,
 * draws every frame with the graphics, mixes the soundtrack and encodes it with WebCodecs (H.264 + AAC in MP4
 * where the browser can; VP9 + Opus in WebM otherwise). Nothing is uploaded here.
 */
import {
  AudioBufferSource,
  CanvasSink,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  type AudioCodec,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny'

import { buildTimeline, overlaySchedule, sfxCues, toSource } from '../plan'
import type { OutputFormat, SourceInfo, StoryPlan } from '../types'
import { Mixer } from './audio'
import { BlobCollector } from './collector'
import { SAMPLE_RATE } from './dsp'
import { Compositor } from './graphics'
import { StudioError, abortError, grabFrame } from './source'

export interface RenderInput {
  video: InputVideoTrack
  audio: InputAudioTrack | null
  info: SourceInfo
  plan: StoryPlan
  format: OutputFormat
  logo: CanvasImageSource | null
  dateText: string
  speechGain: number
  onProgress?: (fraction: number) => void
  /** Called a few times a second with the canvas being encoded (for a live preview). */
  onPreview?: (canvas: HTMLCanvasElement) => void
  signal?: AbortSignal
}

export interface RenderedVideo {
  format: OutputFormat
  blob: Blob
  mimeType: string
  extension: 'mp4' | 'webm'
  durationSec: number
  width: number
  height: number
}

const VIDEO_BITRATE = 4_500_000
const AUDIO_BITRATE = 160_000

interface Codecs {
  container: 'mp4' | 'webm'
  video: 'avc' | 'vp9' | 'vp8'
  audio: 'aac' | 'opus'
}

async function pickCodecs(width: number, height: number): Promise<Codecs> {
  const video = { width, height, frameRate: 30, quality: new Quality({ bitrate: VIDEO_BITRATE }) }
  const audioOk = (codec: AudioCodec) =>
    canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: SAMPLE_RATE, quality: new Quality({ bitrate: AUDIO_BITRATE }) })
  if (await canEncodeVideo('avc', video)) {
    if (await audioOk('aac')) return { container: 'mp4', video: 'avc', audio: 'aac' }
    if (await audioOk('opus')) return { container: 'mp4', video: 'avc', audio: 'opus' }
  }
  for (const codec of ['vp9', 'vp8'] as const) {
    if ((await canEncodeVideo(codec, video)) && (await audioOk('opus'))) return { container: 'webm', video: codec, audio: 'opus' }
  }
  throw new StudioError("This browser can't make video files. Use the latest Chrome or Edge on a computer.")
}

export async function renderVideo(r: RenderInput): Promise<RenderedVideo> {
  const tl = buildTimeline(r.plan, r.format)
  const ov = overlaySchedule(r.plan, tl)
  const cues = sfxCues(tl, ov)
  const codecs = await pickCodecs(tl.width, tl.height)

  const canvas = document.createElement('canvas')
  canvas.width = tl.width
  canvas.height = tl.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new StudioError('This browser cannot draw video frames.')
  const comp = new Compositor(ctx, { tl, ov, plan: r.plan, info: r.info, logo: r.logo, dateText: r.dateText })
  const { rect } = comp.layout

  const firstSeg = tl.segments[0]
  const lastSeg = tl.segments[tl.segments.length - 1]
  const first = firstSeg ? await grabFrame(r.video, firstSeg.srcStart + 0.04, rect.w, rect.h) : null
  const last = lastSeg ? await grabFrame(r.video, Math.max(lastSeg.srcStart, lastSeg.srcEnd - 0.1), rect.w, rect.h) : null
  comp.setStills(first, last)

  const collector = new BlobCollector()
  const output = new Output({
    format: codecs.container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'fragmented' }) : new WebMOutputFormat(),
    target: new StreamTarget(collector.writable),
  })
  const videoSource = new CanvasSource(canvas, { codec: codecs.video, quality: new Quality({ bitrate: VIDEO_BITRATE }), keyFrameInterval: 2 })
  const audioSource = new AudioBufferSource({ codec: codecs.audio, quality: new Quality({ bitrate: AUDIO_BITRATE }) })
  output.addVideoTrack(videoSource, { frameRate: tl.fps })
  output.addAudioTrack(audioSource)

  const mixer = new Mixer({ tl, cues, speech: ov.captions, mood: r.plan.mood, speechGain: r.speechGain }, r.audio)
  const sink = new CanvasSink(r.video, { width: rect.w, height: rect.h, fit: 'fill', poolSize: 2 })
  const totalFrames = Math.round(tl.totalSec * tl.fps)
  const needs = new Uint8Array(totalFrames)
  const srcTimes: number[] = []
  for (let i = 0; i < totalFrames; i++) {
    const s = toSource(i / tl.fps, tl)
    if (s) {
      needs[i] = 1
      srcTimes.push(s.srcTime)
    }
  }
  const frames = sink.canvasesAtTimestamps(srcTimes)

  let started = false
  try {
    await output.start()
    started = true
    let current: CanvasImageSource | null = first
    let lastPreview = 0
    for (let i = 0; i < totalFrames; i++) {
      if (r.signal?.aborted) throw abortError()
      const t = i / tl.fps
      let pic: CanvasImageSource | null = null
      if (needs[i]) {
        const next = await frames.next()
        if (!next.done && next.value) current = next.value.canvas
        pic = current
      }
      comp.draw(t, pic)
      await videoSource.add(t, 1 / tl.fps)
      // Keep the soundtrack about a second ahead of the picture, so the file interleaves evenly.
      while (mixer.doneSec < t + 1) {
        const buf = await mixer.next()
        if (!buf) break
        await audioSource.add(buf)
      }
      const now = performance.now()
      if (now - lastPreview > 250) {
        lastPreview = now
        r.onPreview?.(canvas)
        r.onProgress?.(i / totalFrames)
      }
    }
    for (let buf = await mixer.next(); buf; buf = await mixer.next()) await audioSource.add(buf)
    await output.finalize()
  } catch (err) {
    if (started) await output.cancel().catch(() => undefined)
    throw err
  } finally {
    await frames.return(undefined).catch(() => undefined)
    await mixer.close()
  }
  r.onProgress?.(1)
  const mimeType = codecs.container === 'mp4' ? 'video/mp4' : 'video/webm'
  return {
    format: r.format,
    blob: collector.toBlob(mimeType),
    mimeType,
    extension: codecs.container,
    durationSec: tl.totalSec,
    width: tl.width,
    height: tl.height,
  }
}
