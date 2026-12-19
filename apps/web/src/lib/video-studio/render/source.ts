/**
 * Reading the reporter's video in the browser (Mediabunny): facts about it, the speech as 16 kHz mono WAV for
 * the AI, a loudness envelope and a few still frames. Nothing here leaves the browser by itself.
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny'

import type { Envelope } from '../plan'
import type { SourceInfo } from '../types'

/** A problem to show to the user as it is. */
export class StudioError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StudioError'
  }
}

export const abortError = () => new DOMException('Cancelled', 'AbortError')

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError()
}

export interface SourceMedia {
  input: Input
  video: InputVideoTrack
  audio: InputAudioTrack | null
  info: SourceInfo
}

/** Opens the file and checks that this browser can decode it. Call dispose() on `input` when done. */
export async function openSource(file: Blob): Promise<SourceMedia> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const video = await input.getPrimaryVideoTrack().catch(() => null)
    if (!video) throw new StudioError('This file has no video we can read. Upload an MP4, MOV or WebM video.')
    if (!(await video.canDecode())) {
      throw new StudioError("This browser can't read this video's format. Try Chrome or Edge, or export the video as MP4 (H.264).")
    }
    let audio = await input.getPrimaryAudioTrack().catch(() => null)
    if (audio && !(await audio.canDecode())) audio = null
    const durationSec = await input.computeDuration()
    if (!(durationSec > 0)) throw new StudioError('The video length could not be read.')
    return {
      input,
      video,
      audio,
      info: { durationSec, width: video.displayWidth, height: video.displayHeight, hasAudio: Boolean(audio) },
    }
  } catch (err) {
    input.dispose()
    if (err instanceof StudioError) throw err
    throw new StudioError('This file could not be read as a video. Upload an MP4, MOV or WebM video.')
  }
}

export const AI_SAMPLE_RATE = 16_000
export const ENVELOPE_RATE = 20

function wavHeader(samples: number, rate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44)
  const v = new DataView(buf)
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, samples * 2, true)
  return buf
}

/**
 * Decodes the whole audio track to 16 kHz mono PCM (a WAV for the AI) and an RMS envelope (ENVELOPE_RATE values
 * a second) for caption timing and the speech level. Gaps in the track become silence, so times stay true.
 */
export async function extractSpeech(
  audio: InputAudioTrack,
  durationSec: number,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ wav: Blob; envelope: Envelope }> {
  const srcRate = audio.sampleRate
  const ratio = AI_SAMPLE_RATE / srcRate
  let out = new Int16Array(Math.ceil((durationSec + 2) * AI_SAMPLE_RATE))
  let n = 0
  const env: number[] = []
  const block = AI_SAMPLE_RATE / ENVELOPE_RATE
  let envSum = 0
  let envCount = 0
  // Box-filter resampler: average the source samples that fall into each output sample.
  let srcIndex = 0
  let bucket = 0
  let sum = 0
  let count = 0

  const emit = (v: number) => {
    if (n >= out.length) {
      const grown = new Int16Array(out.length * 2)
      grown.set(out)
      out = grown
    }
    const c = Math.max(-1, Math.min(1, v))
    out[n++] = Math.round(c * 32767)
    envSum += c * c
    if (++envCount === block) {
      env.push(Math.sqrt(envSum / block))
      envSum = 0
      envCount = 0
    }
  }
  const push = (v: number) => {
    const target = Math.floor(srcIndex * ratio)
    while (bucket < target) {
      emit(count ? sum / count : 0)
      bucket++
      sum = 0
      count = 0
    }
    sum += v
    count++
    srcIndex++
  }

  const sink = new AudioBufferSink(audio)
  let lastReport = 0
  for await (const { buffer, timestamp } of sink.buffers(0, durationSec)) {
    throwIfAborted(signal)
    const gap = timestamp - srcIndex / srcRate
    let from = 0
    if (gap > 0.02) for (let i = Math.round(gap * srcRate); i > 0; i--) push(0)
    else if (gap < -0.02) from = Math.min(buffer.length, Math.round(-gap * srcRate))
    const chans = Math.min(2, buffer.numberOfChannels)
    const a = buffer.getChannelData(0)
    const b = chans > 1 ? buffer.getChannelData(1) : a
    for (let i = from; i < buffer.length; i++) push((a[i] + b[i]) / 2)
    if (timestamp - lastReport > 2) {
      lastReport = timestamp
      onProgress(Math.min(1, timestamp / durationSec))
    }
  }
  if (count) emit(sum / count)
  onProgress(1)
  const pcm = out.slice(0, n)
  return {
    wav: new Blob([wavHeader(n, AI_SAMPLE_RATE), pcm.buffer], { type: 'audio/wav' }),
    envelope: { rate: ENVELOPE_RATE, values: Float32Array.from(env) },
  }
}

export function canvasToJpeg(canvas: HTMLCanvasElement | OffscreenCanvas, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality })
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be made.'))), 'image/jpeg', quality),
  )
}

/** Small JPEG stills at the given times (the longer side `maxSide` px), for the AI to look at. */
export async function extractFrames(video: InputVideoTrack, times: number[], maxSide = 640, signal?: AbortSignal): Promise<{ time: number; blob: Blob }[]> {
  const scale = Math.min(1, maxSide / Math.max(video.displayWidth, video.displayHeight))
  const width = Math.max(2, Math.round((video.displayWidth * scale) / 2) * 2)
  const height = Math.max(2, Math.round((video.displayHeight * scale) / 2) * 2)
  const sink = new CanvasSink(video, { width, height, fit: 'fill' })
  const out: { time: number; blob: Blob }[] = []
  let i = 0
  for await (const wrapped of sink.canvasesAtTimestamps(times)) {
    throwIfAborted(signal)
    const time = times[i++]
    if (wrapped) out.push({ time, blob: await canvasToJpeg(wrapped.canvas, 0.8) })
  }
  return out
}

/** One frame at `time`, drawn at width × height (the caller keeps the aspect ratio). */
export async function grabFrame(video: InputVideoTrack, time: number, width: number, height: number): Promise<HTMLCanvasElement | OffscreenCanvas | null> {
  const sink = new CanvasSink(video, { width: Math.max(2, Math.round(width)), height: Math.max(2, Math.round(height)), fit: 'fill' })
  const first = await video.getFirstTimestamp().catch(() => 0)
  const wrapped = await sink.getCanvas(Math.max(time, first))
  return wrapped?.canvas ?? null
}
