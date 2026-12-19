/**
 * The soundtrack of one output, made in order, one chunk at a time: the reporter's voice (levelled, with short
 * fades at every cut), the mood's music bed (ducked under speech) and the sound effects, through a limiter.
 */
import { AudioBufferSink, type InputAudioTrack, type WrappedAudioBuffer } from 'mediabunny'

import { musicEnvelope, type SfxCue, type SfxKind, type Timeline } from '../plan'
import type { Mood, TimeRange } from '../types'
import { GainCursor, Limiter, MusicBed, SAMPLE_RATE, synthSfx, type Stereo } from './dsp'

/** Reads one source range as 48 kHz stereo, following the decoded buffers' timestamps (gaps become silence). */
class RangeReader {
  private readonly it: AsyncGenerator<WrappedAudioBuffer, void, unknown>
  private bufL = new Float32Array(0)
  private bufR = new Float32Array(0)
  private pos = 0
  private nextTime: number
  private done = false
  private readonly step: number

  constructor(sink: AudioBufferSink, start: number, end: number, srcRate: number) {
    this.it = sink.buffers(start, end)
    this.nextTime = start
    this.step = srcRate / SAMPLE_RATE
  }

  private append(l: Float32Array, r: Float32Array) {
    const keep = Math.min(Math.floor(this.pos), this.bufL.length)
    const restL = this.bufL.subarray(keep)
    const restR = this.bufR.subarray(keep)
    const nl = new Float32Array(restL.length + l.length)
    const nr = new Float32Array(restR.length + r.length)
    nl.set(restL)
    nl.set(l, restL.length)
    nr.set(restR)
    nr.set(r, restR.length)
    this.bufL = nl
    this.bufR = nr
    this.pos -= keep
  }

  private async pull(): Promise<boolean> {
    if (this.done) return false
    const r = await this.it.next()
    if (r.done) {
      this.done = true
      return false
    }
    const { buffer, timestamp } = r.value
    const rate = buffer.sampleRate
    const a = buffer.getChannelData(0)
    const b = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : a
    const gap = timestamp - this.nextTime
    let from = 0
    if (gap > 0.01) {
      const z = new Float32Array(Math.round(gap * rate))
      this.append(z, z)
      this.nextTime += z.length / rate
    } else if (gap < -0.01) {
      from = Math.min(buffer.length, Math.round(-gap * rate))
    }
    if (from < buffer.length) {
      this.append(a.subarray(from), b.subarray(from))
      this.nextTime += (buffer.length - from) / rate
    }
    return true
  }

  async read(n: number): Promise<Stereo> {
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    const need = Math.floor(this.pos + n * this.step) + 2
    while (this.bufL.length < need && (await this.pull())) {
      /* keep pulling */
    }
    for (let i = 0; i < n; i++) {
      const x = this.pos + i * this.step
      const k = Math.floor(x)
      if (k + 1 >= this.bufL.length) break
      const f = x - k
      L[i] = this.bufL[k] + (this.bufL[k + 1] - this.bufL[k]) * f
      R[i] = this.bufR[k] + (this.bufR[k + 1] - this.bufR[k]) * f
    }
    this.pos += n * this.step
    return [L, R]
  }

  async close() {
    this.done = true
    await this.it.return().catch(() => undefined)
  }
}

export interface MixPlan {
  tl: Timeline
  cues: SfxCue[]
  /** Speech in output time (the captions), for ducking the music. */
  speech: TimeRange[]
  mood: Mood
  speechGain: number
}

const CUT_FADE = Math.round(0.012 * SAMPLE_RATE)

export class Mixer {
  readonly totalFrames: number
  private written = 0
  private readonly sink: AudioBufferSink | null
  private readonly srcRate: number
  private readonly readers = new Map<number, RangeReader>()
  private readonly music: MusicBed
  private readonly musicGain: GainCursor
  private readonly limiter = new Limiter()
  private readonly sfx = new Map<SfxKind, Stereo>()
  private readonly segFrames: { start: number; end: number }[]

  constructor(
    private readonly p: MixPlan,
    audio: InputAudioTrack | null,
  ) {
    this.totalFrames = Math.round(p.tl.totalSec * SAMPLE_RATE)
    this.sink = audio ? new AudioBufferSink(audio) : null
    this.srcRate = audio?.sampleRate || SAMPLE_RATE
    this.music = new MusicBed(p.mood)
    this.musicGain = new GainCursor(musicEnvelope(p.tl, p.speech))
    this.segFrames = p.tl.segments.map((s) => {
      const start = Math.round(s.outStart * SAMPLE_RATE)
      return { start, end: start + Math.round((s.srcEnd - s.srcStart) * SAMPLE_RATE) }
    })
    for (const c of p.cues) if (!this.sfx.has(c.kind)) this.sfx.set(c.kind, synthSfx(c.kind))
  }

  /** Seconds of output audio made so far. */
  get doneSec(): number {
    return this.written / SAMPLE_RATE
  }

  /** The next chunk (at most `maxFrames`), or null at the end. */
  async next(maxFrames = SAMPLE_RATE): Promise<AudioBuffer | null> {
    const from = this.written
    const n = Math.min(maxFrames, this.totalFrames - from)
    if (n <= 0) return null
    const to = from + n
    const [L, R] = this.music.next(n)
    for (let i = 0; i < n; i++) {
      const g = this.musicGain.at((from + i) / SAMPLE_RATE)
      L[i] *= g
      R[i] *= g
    }

    if (this.sink) {
      for (let s = 0; s < this.segFrames.length; s++) {
        const seg = this.segFrames[s]
        const a = Math.max(from, seg.start)
        const b = Math.min(to, seg.end)
        if (b <= a) continue
        let reader = this.readers.get(s)
        if (!reader) {
          const ts = this.p.tl.segments[s]
          reader = new RangeReader(this.sink, ts.srcStart, ts.srcEnd, this.srcRate)
          this.readers.set(s, reader)
        }
        const [vl, vr] = await reader.read(b - a)
        for (let f = a; f < b; f++) {
          const edge = Math.min(1, (f - seg.start) / CUT_FADE, (seg.end - f) / CUT_FADE)
          const g = this.p.speechGain * edge
          L[f - from] += vl[f - a] * g
          R[f - from] += vr[f - a] * g
        }
        if (b >= seg.end) {
          await reader.close()
          this.readers.delete(s)
        }
      }
    }

    for (const c of this.p.cues) {
      const buf = this.sfx.get(c.kind)
      if (!buf) continue
      const start = Math.round(c.at * SAMPLE_RATE)
      const a = Math.max(from, start)
      const b = Math.min(to, start + buf[0].length)
      for (let f = a; f < b; f++) {
        L[f - from] += buf[0][f - start] * c.gain
        R[f - from] += buf[1][f - start] * c.gain
      }
    }

    this.limiter.process(L, R)
    this.written = to
    const out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: SAMPLE_RATE })
    out.copyToChannel(L, 0)
    out.copyToChannel(R, 1)
    return out
  }

  async close() {
    for (const r of this.readers.values()) await r.close()
    this.readers.clear()
  }
}
