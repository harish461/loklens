/**
 * Sound for the AI Video Studio, made in code: sound effects, a music bed per mood, a speech level and a
 * limiter. No audio files and no licences. Pure functions over Float32Arrays (no Web Audio), so every browser
 * renders the same sound and the tests can run them.
 */
import type { GainKey, SfxKind } from '../plan'
import type { Mood } from '../types'

export const SAMPLE_RATE = 48_000

export type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]

/** Seeded PRNG (mulberry32), so a render always sounds the same. Returns [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const midiHz = (note: number) => 440 * 2 ** ((note - 69) / 12)

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (x: number) => {
  const c = clamp(x, 0, 1)
  return c * c * (3 - 2 * c)
}
const frac = (x: number) => x - Math.floor(x)

/** RBJ-cookbook biquad (transposed direct form II). Band-pass has a 0 dB peak. */
export class Biquad {
  private b0 = 1
  private b1 = 0
  private b2 = 0
  private a1 = 0
  private a2 = 0
  private z1 = 0
  private z2 = 0

  constructor(
    private readonly type: 'lowpass' | 'highpass' | 'bandpass',
    freq: number,
    q: number,
    private readonly sr: number = SAMPLE_RATE,
  ) {
    this.set(freq, q)
  }

  set(freq: number, q: number): void {
    const w = (2 * Math.PI * clamp(freq, 10, this.sr * 0.45)) / this.sr
    const cos = Math.cos(w)
    const alpha = Math.sin(w) / (2 * q)
    let b0: number
    let b1: number
    let b2: number
    if (this.type === 'lowpass') {
      b1 = 1 - cos
      b0 = b1 / 2
      b2 = b0
    } else if (this.type === 'highpass') {
      b1 = -(1 + cos)
      b0 = (1 + cos) / 2
      b2 = b0
    } else {
      b0 = alpha
      b1 = 0
      b2 = -alpha
    }
    const a0 = 1 + alpha
    this.b0 = b0 / a0
    this.b1 = b1 / a0
    this.b2 = b2 / a0
    this.a1 = (-2 * cos) / a0
    this.a2 = (1 - alpha) / a0
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1
    this.z1 = this.b1 * x - this.a1 * y + this.z2
    this.z2 = this.b2 * x - this.a2 * y
    return y
  }
}

/* -------------------------------------------------------------- wavetables */

const TABLE = 4096

function table(harmonics: number[]): Float32Array {
  const t = new Float32Array(TABLE + 1)
  let peak = 0
  for (let i = 0; i <= TABLE; i++) {
    let v = 0
    for (let h = 0; h < harmonics.length; h++) v += harmonics[h] * Math.sin((2 * Math.PI * (h + 1) * i) / TABLE)
    t[i] = v
    peak = Math.max(peak, Math.abs(v))
  }
  for (let i = 0; i <= TABLE; i++) t[i] /= peak || 1
  return t
}

/** Soft, warm tone (pads, bass). */
const WARM = table([1, 0.32, 0.14, 0.06])
/** Bright, saw-like tone (stings). */
const BRIGHT = table([1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.12, 0.1])

/** Wavetable lookup with linear interpolation; phase in cycles. */
function osc(t: Float32Array, phase: number): number {
  const x = frac(phase) * TABLE
  const i = x | 0
  return t[i] + (t[i + 1] - t[i]) * (x - i)
}

/* ---------------------------------------------------------- sound effects */

function alloc(sec: number, sr: number): Stereo {
  const n = Math.max(1, Math.ceil(sec * sr))
  return [new Float32Array(n), new Float32Array(n)]
}

export function peakOf(s: Stereo): number {
  let m = 0
  for (const ch of s) for (let i = 0; i < ch.length; i++) m = Math.max(m, Math.abs(ch[i]))
  return m
}

function normalize(s: Stereo, peak: number): Stereo {
  const m = peakOf(s)
  if (m > 0) {
    const k = peak / m
    for (const ch of s) for (let i = 0; i < ch.length; i++) ch[i] *= k
  }
  return s
}

/** Short fades at both ends so a sound never clicks. */
function edges(s: Stereo, sr: number, inSec = 0.002, outSec = 0.03): Stereo {
  const n = s[0].length
  const a = Math.max(1, Math.round(inSec * sr))
  const b = Math.max(1, Math.round(outSec * sr))
  for (const ch of s) {
    for (let i = 0; i < Math.min(a, n); i++) ch[i] *= i / a
    for (let i = 0; i < Math.min(b, n); i++) ch[n - 1 - i] *= i / b
  }
  return s
}

/** Brand sting: a minor chord stab with a low boom and a short cymbal wash. */
function sting(sr: number): Stereo {
  const out = alloc(1.8, sr)
  const [L, R] = out
  const randL = rng(7)
  const randR = rng(8)
  const hpL = new Biquad('highpass', 4000, 0.7, sr)
  const hpR = new Biquad('highpass', 4000, 0.7, sr)
  const freqs = [57, 64, 69, 72, 76].map(midiHz)
  for (let i = 0; i < L.length; i++) {
    const t = i / sr
    const amp = Math.min(1, t / 0.004) * Math.exp(-t / 0.42)
    let l = 0
    let r = 0
    for (const f of freqs) {
      l += osc(BRIGHT, f * 0.997 * t)
      r += osc(BRIGHT, f * 1.003 * t)
    }
    const boom = Math.sin(2 * Math.PI * (55 * t + 20 * 0.05 * (1 - Math.exp(-t / 0.05)))) * Math.exp(-t / 0.35)
    const wash = Math.exp(-t / 0.5) * 0.35
    L[i] = (l / freqs.length) * amp + boom * 0.7 + hpL.process(randL() * 2 - 1) * wash
    R[i] = (r / freqs.length) * amp + boom * 0.7 + hpR.process(randR() * 2 - 1) * wash
  }
  return normalize(edges(out, sr, 0.001, 0.08), 0.9)
}

/** Deep cinematic hit. */
function impact(sr: number): Stereo {
  const out = alloc(1.4, sr)
  const [L, R] = out
  const rand = rng(11)
  const lp = new Biquad('lowpass', 520, 0.8, sr)
  let phase = 0
  for (let i = 0; i < L.length; i++) {
    const t = i / sr
    phase += (38 + 60 * Math.exp(-t / 0.12)) / sr
    const sub = Math.sin(2 * Math.PI * phase) * Math.exp(-t / 0.45)
    const body = lp.process(rand() * 2 - 1) * Math.exp(-t / 0.09)
    const click = t < 0.004 ? (rand() * 2 - 1) * (1 - t / 0.004) * 0.6 : 0
    const v = sub + body * 0.9 + click
    L[i] = v
    R[i] = v
  }
  return normalize(edges(out, sr, 0.0005, 0.08), 0.95)
}

/** Filtered-noise sweep (whoosh, swoosh): the band rises to `f1` at `peakAt`, then falls to `f2`; pans across. */
function sweep(sr: number, sec: number, f0: number, f1: number, f2: number, peakAt: number, seed: number, panFrom: number, panTo: number): Stereo {
  const out = alloc(sec, sr)
  const [L, R] = out
  const rand = rng(seed)
  const bp1 = new Biquad('bandpass', f0, 1.3, sr)
  const bp2 = new Biquad('bandpass', f0, 1.3, sr)
  const n = L.length
  for (let i = 0; i < n; i++) {
    const x = i / n
    if (i % 32 === 0) {
      const f = x < peakAt ? f0 * (f1 / f0) ** (x / peakAt) : f1 * (f2 / f1) ** ((x - peakAt) / (1 - peakAt))
      bp1.set(f, 1.3)
      bp2.set(f, 1.3)
    }
    const amp = x < peakAt ? (x / peakAt) ** 2 : (1 - (x - peakAt) / (1 - peakAt)) ** 1.6
    const v = bp2.process(bp1.process(rand() * 2 - 1)) * amp
    const a = ((panFrom + (panTo - panFrom) * x + 1) * Math.PI) / 4
    L[i] = v * Math.cos(a)
    R[i] = v * Math.sin(a)
  }
  return normalize(edges(out, sr), 0.85)
}

/** Soft bell for a key fact. */
function ding(sr: number): Stereo {
  const out = alloc(1.1, sr)
  const [L, R] = out
  const f = midiHz(84)
  const partials: [number, number, number][] = [
    [1, 1, 0.38],
    [2.76, 0.42, 0.16],
    [5.4, 0.22, 0.07],
    [0.5, 0.25, 0.5],
  ]
  const delay = Math.round(0.0004 * sr)
  for (let i = 0; i < L.length; i++) {
    const t = i / sr
    let v = 0
    for (const [ratio, amp, tau] of partials) v += amp * Math.sin(2 * Math.PI * f * ratio * t) * Math.exp(-t / tau)
    v *= Math.min(1, t / 0.003)
    L[i] = v
    if (i + delay < R.length) R[i + delay] = v
  }
  return normalize(edges(out, sr), 0.7)
}

/** Low thump for an emphasis zoom. */
function hit(sr: number): Stereo {
  const out = alloc(0.7, sr)
  const [L, R] = out
  const rand = rng(17)
  const lp = new Biquad('lowpass', 2500, 0.7, sr)
  let phase = 0
  for (let i = 0; i < L.length; i++) {
    const t = i / sr
    phase += (55 + 65 * Math.exp(-t / 0.05)) / sr
    const v = Math.sin(2 * Math.PI * phase) * Math.exp(-t / 0.16) + lp.process(rand() * 2 - 1) * Math.exp(-t / 0.025) * 0.5
    L[i] = v
    R[i] = v
  }
  return normalize(edges(out, sr, 0.0005), 0.9)
}

/** Rising noise and tone into the outro. */
function riser(sr: number): Stereo {
  const out = alloc(1.4, sr)
  const [L, R] = out
  const randL = rng(31)
  const randR = rng(32)
  const bpL = new Biquad('bandpass', 300, 2, sr)
  const bpR = new Biquad('bandpass', 300, 2, sr)
  const n = L.length
  let phase = 0
  for (let i = 0; i < n; i++) {
    const x = i / n
    if (i % 32 === 0) {
      bpL.set(300 * (5000 / 300) ** x, 2)
      bpR.set(320 * (5200 / 320) ** x, 2)
    }
    phase += (220 * 4 ** x) / sr
    const amp = x ** 2.2
    const tone = osc(WARM, phase) * 0.22
    L[i] = (bpL.process(randL() * 2 - 1) + tone) * amp
    R[i] = (bpR.process(randR() * 2 - 1) + tone) * amp
  }
  return normalize(edges(out, sr, 0.002, 0.03), 0.8)
}

/** Two soft ticks (the subscribe button). */
function click(sr: number): Stereo {
  const out = alloc(0.25, sr)
  const [L, R] = out
  const rand = rng(41)
  const hp = new Biquad('highpass', 3000, 0.7, sr)
  for (let i = 0; i < L.length; i++) {
    const t = i / sr
    let v = 0
    for (const [at, f, amp] of [
      [0, 2200, 1],
      [0.07, 1800, 0.6],
    ] as const) {
      const d = t - at
      if (d < 0) continue
      v += amp * (Math.sin(2 * Math.PI * f * d) * Math.exp(-d / 0.012) + hp.process(rand() * 2 - 1) * Math.exp(-d / 0.003))
    }
    L[i] = v
    R[i] = v
  }
  return normalize(edges(out, sr, 0.0005), 0.7)
}

/** One sound effect as a stereo buffer (deterministic). */
export function synthSfx(kind: SfxKind, sr = SAMPLE_RATE): Stereo {
  switch (kind) {
    case 'sting':
      return sting(sr)
    case 'impact':
      return impact(sr)
    case 'whoosh':
      return sweep(sr, 0.85, 250, 2400, 700, 0.6, 21, -0.6, 0.6)
    case 'swoosh':
      return sweep(sr, 0.42, 900, 6000, 2500, 0.35, 23, 0.5, -0.5)
    case 'ding':
      return ding(sr)
    case 'hit':
      return hit(sr)
    case 'riser':
      return riser(sr)
    case 'click':
      return click(sr)
  }
}

/* -------------------------------------------------------------- music bed */

interface MoodMusic {
  bpm: number
  /** One chord a bar (MIDI notes, root position). */
  chords: number[][]
  /** Bass hits, in beats within a bar. */
  bass: number[]
  bassDecay: number
  /** Plucked arpeggio in 8ths, every other 4-bar section. */
  arp: number
  /** Kick drum, in beats within a bar. */
  kick: number[]
  kickLevel: number
  /** Hi-hat ticks per beat (0 = none). */
  hat: number
  hatLevel: number
  /** Hand claps, in beats within a bar. */
  clap: number[]
  pad: number
}

const MUSIC: Record<Mood, MoodMusic> = {
  breaking: {
    bpm: 120,
    chords: [
      [57, 60, 64],
      [53, 57, 60],
      [50, 53, 57],
      [52, 56, 59],
    ],
    bass: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
    bassDecay: 0.16,
    arp: 0,
    kick: [0, 1, 2, 3],
    kickLevel: 0.4,
    hat: 4,
    hatLevel: 0.07,
    clap: [],
    pad: 0.42,
  },
  serious: {
    bpm: 76,
    chords: [
      [50, 53, 57],
      [46, 50, 53],
      [43, 46, 50],
      [45, 49, 52],
    ],
    bass: [0],
    bassDecay: 2.2,
    arp: 0,
    kick: [0],
    kickLevel: 0.3,
    hat: 0,
    hatLevel: 0,
    clap: [],
    pad: 0.5,
  },
  neutral: {
    bpm: 96,
    chords: [
      [48, 52, 55],
      [45, 48, 52],
      [41, 45, 48],
      [43, 47, 50],
    ],
    bass: [0, 1.5, 2, 3],
    bassDecay: 0.35,
    arp: 0.16,
    kick: [0, 2],
    kickLevel: 0.3,
    hat: 2,
    hatLevel: 0.04,
    clap: [],
    pad: 0.42,
  },
  positive: {
    bpm: 108,
    chords: [
      [43, 47, 50],
      [50, 54, 57],
      [40, 43, 47],
      [48, 52, 55],
    ],
    bass: [0, 0.75, 1.5, 2, 2.75, 3.5],
    bassDecay: 0.25,
    arp: 0.2,
    kick: [0, 1, 2, 3],
    kickLevel: 0.28,
    hat: 2,
    hatLevel: 0.06,
    clap: [1, 3],
    pad: 0.38,
  },
  sports: {
    bpm: 128,
    chords: [
      [40, 43, 47],
      [36, 40, 43],
      [43, 47, 50],
      [38, 42, 45],
    ],
    bass: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
    bassDecay: 0.14,
    arp: 0,
    kick: [0, 1, 2, 3],
    kickLevel: 0.5,
    hat: 2,
    hatLevel: 0.08,
    clap: [1, 3],
    pad: 0.34,
  },
}

/** Moves a note into [lo, lo + 12). */
function inOctave(note: number, lo: number): number {
  let n = note
  while (n < lo) n += 12
  while (n >= lo + 12) n -= 12
  return n
}

/** Seconds since the last hit at `beats` (in beats within a bar), or Infinity before the first one. */
function sinceHit(inBar: number, beats: number[], beatSec: number): number {
  let last = -Infinity
  for (const b of beats) if (b <= inBar && b > last) last = b
  return last === -Infinity ? Infinity : (inBar - last) * beatSec
}

/**
 * Procedural music bed for one mood: pad chords, bass, optional arpeggio and light drums. Rendered in order,
 * chunk by chunk (call next() with consecutive lengths). Peak stays under about 1.
 */
export class MusicBed {
  private readonly m: MoodMusic
  private n = 0
  private readonly rand = rng(99)
  private readonly hatHp: Biquad
  private readonly clapBp: Biquad
  private readonly pads: number[][]
  private readonly bass: number[]

  constructor(
    mood: Mood,
    private readonly sr = SAMPLE_RATE,
  ) {
    this.m = MUSIC[mood] ?? MUSIC.neutral
    this.hatHp = new Biquad('highpass', 7000, 0.7, sr)
    this.clapBp = new Biquad('bandpass', 1500, 0.9, sr)
    this.pads = this.m.chords.map((c) => c.map((note) => midiHz(inOctave(note, 55))))
    this.bass = this.m.chords.map((c) => midiHz(inOctave(c[0], 36)))
  }

  next(frames: number): Stereo {
    const { m, sr } = this
    const L = new Float32Array(frames)
    const R = new Float32Array(frames)
    const beatSec = 60 / m.bpm
    const chords = this.pads.length
    for (let i = 0; i < frames; i++) {
      const t = (this.n + i) / sr
      const beat = t / beatSec
      const bar = Math.floor(beat / 4)
      const inBar = beat - bar * 4
      const ci = bar % chords
      const pi = (ci + chords - 1) % chords

      // Pads: the new chord fades in over the first beat while the old one fades out.
      const xf = bar === 0 ? 1 : smooth(inBar)
      const swell = Math.min(1, t / 0.4) * (1 + 0.07 * Math.sin(2 * Math.PI * 0.2 * t))
      let padL = 0
      let padR = 0
      for (const f of this.pads[ci]) {
        padL += osc(WARM, f * 0.9975 * t) * xf
        padR += osc(WARM, f * 1.0025 * t) * xf
      }
      if (xf < 1) {
        for (const f of this.pads[pi]) {
          padL += osc(WARM, f * 0.9975 * t) * (1 - xf)
          padR += osc(WARM, f * 1.0025 * t) * (1 - xf)
        }
      }
      const pad = (m.pad / 3) * swell

      // Bass on the chord root.
      const dtB = sinceHit(inBar, m.bass, beatSec)
      const bass = dtB === Infinity ? 0 : osc(WARM, this.bass[ci] * t) * Math.exp(-dtB / m.bassDecay) * Math.min(1, dtB / 0.006) * 0.34

      // Arpeggio in 8ths (every other 4-bar section, so the bed breathes).
      let arpL = 0
      let arpR = 0
      if (m.arp > 0 && Math.floor(bar / 4) % 2 === 1) {
        const step = Math.floor(inBar * 2)
        const dt = (inBar * 2 - step) * (beatSec / 2)
        const order = [0, 1, 2, 1]
        const f = this.pads[ci][order[step % 4]] * 2
        const v = osc(WARM, f * t) * Math.exp(-dt / 0.2) * Math.min(1, dt / 0.003) * m.arp
        const pan = step % 2 === 0 ? 0.35 : 0.65
        arpL = v * Math.cos((pan * Math.PI) / 2)
        arpR = v * Math.sin((pan * Math.PI) / 2)
      }

      // Kick: a short sine sweep.
      const dtK = sinceHit(inBar, m.kick, beatSec)
      const kick =
        dtK < 0.5 ? Math.sin(2 * Math.PI * (45 * dtK + 75 * 0.03 * (1 - Math.exp(-dtK / 0.03)))) * Math.exp(-dtK / 0.2) * m.kickLevel : 0

      // Hi-hat ticks and claps from filtered noise.
      const noise = this.rand() * 2 - 1
      let hat = 0
      if (m.hat > 0) {
        const sub = inBar * m.hat
        const dt = (sub - Math.floor(sub)) * (beatSec / m.hat)
        const accent = Math.floor(sub) % 2 === 1 ? 1 : 0.6
        hat = this.hatHp.process(noise) * Math.exp(-dt / 0.025) * m.hatLevel * accent
      }
      let clap = 0
      if (m.clap.length) {
        const dtC = sinceHit(inBar, m.clap, beatSec)
        const v = this.clapBp.process(noise)
        clap = dtC < 0.3 ? v * Math.exp(-dtC / 0.06) * 0.22 : 0
      }

      const common = bass + kick + clap
      L[i] = padL * pad + arpL + common + hat * 0.85
      R[i] = padR * pad + arpR + common + hat
    }
    this.n += frames
    return [L, R]
  }
}

/* ------------------------------------------------------- levels and limits */

/**
 * Gain that brings the reporter's voice to a steady level: the loud end of speech (90th percentile of the RMS
 * envelope) goes to about 0.2. Quiet phone recordings get up to +12 dB; hot ones are turned down a little.
 */
export function speechGain(envelope: ArrayLike<number>): number {
  const vals = Array.from(envelope)
    .filter((v) => v > 0.003)
    .sort((a, b) => a - b)
  if (vals.length < 20) return 1
  const p90 = vals[Math.floor(vals.length * 0.9)]
  return p90 > 0 ? clamp(0.2 / p90, 0.7, 4) : 1
}

/** gainAt() for times that only move forward (one pass over the keys instead of a search per sample). */
export class GainCursor {
  private i = 0

  constructor(private readonly keys: GainKey[]) {}

  at(t: number): number {
    const k = this.keys
    if (!k.length) return 0
    if (t <= k[0].t) return k[0].g
    while (this.i < k.length - 2 && t > k[this.i + 1].t) this.i++
    const a = k[this.i]
    const b = k[this.i + 1]
    if (!b || t >= b.t) return (b ?? a).g
    return a.g + (b.g - a.g) * ((t - a.t) / (b.t - a.t || 1))
  }
}

/** Peak limiter: instant attack, smooth release, hard ceiling. Keeps state across chunks. */
export class Limiter {
  private g = 1
  private readonly release: number

  constructor(
    private readonly ceiling = 0.94,
    sr = SAMPLE_RATE,
    releaseSec = 0.12,
  ) {
    this.release = 1 - Math.exp(-1 / (releaseSec * sr))
  }

  process(L: Float32Array, R: Float32Array): void {
    for (let i = 0; i < L.length; i++) {
      const peak = Math.max(Math.abs(L[i]), Math.abs(R[i]))
      const target = peak > this.ceiling ? this.ceiling / peak : 1
      this.g = target < this.g ? target : this.g + (target - this.g) * this.release
      L[i] = clamp(L[i] * this.g, -1, 1)
      R[i] = clamp(R[i] * this.g, -1, 1)
    }
  }
}
