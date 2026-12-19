/**
 * The look of the AI Video Studio's videos, drawn on a 2D canvas: brand colours per mood, Hindi text layout and
 * every on-screen element (intro, headline, captions, name strips, key facts, ticker, logo, outro, transitions).
 * Text is drawn once into small sprite canvases and reused every frame.
 */
import { introImpactAt, type OverlaySchedule, type Timeline } from '../plan'
import type { Mood, SourceInfo, StoryPlan } from '../types'

type Ctx = CanvasRenderingContext2D
type Img = CanvasImageSource

export interface Theme {
  band: string
  bandDark: string
  accent: string
  accentText: string
  ink: string
  live: string
}

/** Logo red, site blue (#0c548d) and saffron (#f5a623), shifted a little per mood. */
export const THEMES: Record<Mood, Theme> = {
  breaking: { band: '#c41d17', bandDark: '#5f0d0a', accent: '#f5a623', accentText: '#0f1720', ink: '#0f1720', live: '#d62828' },
  serious: { band: '#9e1611', bandDark: '#0b2239', accent: '#e6ebed', accentText: '#0f1720', ink: '#0b1622', live: '#d62828' },
  neutral: { band: '#c41d17', bandDark: '#093f6b', accent: '#f5a623', accentText: '#0f1720', ink: '#0f1720', live: '#d62828' },
  positive: { band: '#0c548d', bandDark: '#062a47', accent: '#f5a623', accentText: '#0f1720', ink: '#0f1720', live: '#d62828' },
  sports: { band: '#1f8f4e', bandDark: '#093f6b', accent: '#f5a623', accentText: '#0f1720', ink: '#0f1720', live: '#d62828' },
}

const HI = '"Noto Sans Devanagari", "Montserrat", "Nirmala UI", system-ui, sans-serif'
const LATIN = '"Montserrat", "Noto Sans Devanagari", system-ui, sans-serif'
export const font = (weight: number, size: number, family = HI) => `${weight} ${Math.round(size)}px ${family}`

/** Loads the admin's web fonts (Noto Sans Devanagari, Montserrat) before anything is drawn. */
export async function loadFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  await Promise.all([
    ...[400, 600, 700].map((w) => document.fonts.load(`${w} 48px "Noto Sans Devanagari"`, 'देवनागरी खबर')),
    document.fonts.load('700 48px "Montserrat"', 'loklensnews.com'),
  ]).catch(() => undefined)
}

export function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/* ------------------------------------------------------------------ maths */

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const easeOutCubic = (x: number) => 1 - (1 - clamp01(x)) ** 3
const smooth = (x: number) => {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}
function easeOutBack(x: number) {
  const p = clamp01(x)
  return 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2
}

export function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export function sizeOf(img: Img): { w: number; h: number } {
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return { w: img.naturalWidth, h: img.naturalHeight }
  if (typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement) return { w: img.videoWidth, h: img.videoHeight }
  if (typeof VideoFrame !== 'undefined' && img instanceof VideoFrame) return { w: img.displayWidth, h: img.displayHeight }
  const s = img as { width: number | { baseVal: { value: number } }; height: number | { baseVal: { value: number } } }
  const v = (x: number | { baseVal: { value: number } }) => (typeof x === 'number' ? x : x.baseVal.value)
  return { w: v(s.width), h: v(s.height) }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Draws `img` to fill the box (cropping the overflow). */
export function drawCover(c: Ctx, img: Img, box: Rect, focusY = 0.5) {
  const { w, h } = sizeOf(img)
  if (!w || !h) return
  const s = Math.max(box.w / w, box.h / h)
  const dw = w * s
  const dh = h * s
  c.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) * focusY, dw, dh)
}

/**
 * Where the footage goes on a W×H frame: it fills the frame when the shapes are close (at most ~17% cropped),
 * otherwise it is shown whole over a blurred copy of itself.
 */
export function frameLayout(info: Pick<SourceInfo, 'width' | 'height'>, W: number, H: number): { rect: Rect; contain: boolean } {
  const sa = info.width / info.height || 16 / 9
  const ca = W / H
  const contain = Math.abs(Math.log(sa / ca)) > 0.18
  const s = contain ? Math.min(W / info.width, H / info.height) : Math.max(W / info.width, H / info.height)
  const w = Math.round((info.width * s) / 2) * 2
  const h = Math.round((info.height * s) / 2) * 2
  return { rect: { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h }, contain }
}

/** A soft, blurred copy of `img` filling W×H (downscale twice, then scale up). */
export function paintBlurred(c: Ctx, img: Img, W: number, H: number) {
  const mid = canvas(W / 8, H / 8)
  const small = canvas(W / 32, H / 32)
  drawCover(ctxOf(mid), img, { x: 0, y: 0, w: mid.width, h: mid.height })
  ctxOf(small).drawImage(mid, 0, 0, small.width, small.height)
  c.imageSmoothingEnabled = true
  c.drawImage(small, 0, 0, W, H)
}

/* ------------------------------------------------------------------ text */

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('hi', { granularity: 'grapheme' }) : null
const graphemes = (s: string) => (segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s))

function ellipsize(c: Ctx, s: string, maxWidth: number): string {
  let g = graphemes(s.trimEnd())
  while (g.length && c.measureText(`${g.join('')}…`).width > maxWidth) g = g.slice(0, -1)
  return `${g.join('').trimEnd()}…`
}

/** Breaks text into at most `maxLines` lines of `maxWidth` (current font); the last line gets … when cut. */
export function wrapLines(c: Ctx, text: string, maxWidth: number, maxLines: number): { lines: string[]; cut: boolean } {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const fits = (s: string) => c.measureText(s).width <= maxWidth
  const lines: string[] = []
  let line = ''
  let cut = false
  outer: for (const word of words) {
    const joined = line ? `${line} ${word}` : word
    if (fits(joined)) {
      line = joined
      continue
    }
    if (line) {
      lines.push(line)
      line = ''
      if (lines.length === maxLines) {
        cut = true
        break
      }
    }
    if (fits(word)) {
      line = word
      continue
    }
    // A word wider than the line: break it between letters.
    for (const g of graphemes(word)) {
      if (line && !fits(line + g)) {
        lines.push(line)
        line = ''
        if (lines.length === maxLines) {
          cut = true
          break outer
        }
      }
      line += g
    }
  }
  if (!cut && line) lines.push(line)
  if (cut && lines.length) lines[lines.length - 1] = ellipsize(c, lines[lines.length - 1], maxWidth)
  return { lines, cut }
}

/** The largest size (from maxSize down to minSize) at which the text fits; sets c.font to it. */
export function fitText(c: Ctx, text: string, weight: number, maxSize: number, minSize: number, maxWidth: number, maxLines: number, family = HI) {
  for (let size = maxSize; ; size -= 2) {
    c.font = font(weight, size, family)
    const r = wrapLines(c, text, maxWidth, maxLines)
    if (!r.cut || size - 2 < minSize) return { size, lines: r.lines, advance: Math.round(size * 1.42) }
  }
}

function drawLines(c: Ctx, lines: string[], x: number, top: number, size: number, advance: number, align: CanvasTextAlign, color: string) {
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillStyle = color
  lines.forEach((ln, i) => c.fillText(ln, x, top + advance * (i + 0.5) + size * 0.06))
}

const widest = (c: Ctx, lines: string[]) => lines.reduce((m, l) => Math.max(m, c.measureText(l).width), 0)

/* ---------------------------------------------------------------- sprites */

type Sprite = HTMLCanvasElement

function canvas(w: number, h: number): Sprite {
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.ceil(w))
  el.height = Math.max(1, Math.ceil(h))
  return el
}

function ctxOf(el: HTMLCanvasElement | OffscreenCanvas): Ctx {
  const c = el.getContext('2d') as Ctx | null
  if (!c) throw new Error('Canvas 2D is not available.')
  return c
}

/** Measuring context (any font, no drawing). */
let measurer: Ctx | null = null
function measure(): Ctx {
  measurer ??= ctxOf(canvas(4, 4))
  return measurer
}

/** A block of text, optionally on a rounded box. */
export function textSprite(
  text: string,
  o: { weight: number; size: number; minSize?: number; maxWidth: number; maxLines: number; color: string; align?: CanvasTextAlign; family?: string; box?: string; padX?: number; padY?: number; radius?: number; stroke?: string },
): Sprite {
  const m = measure()
  const fit = fitText(m, text, o.weight, o.size, o.minSize ?? o.size, o.maxWidth, o.maxLines, o.family)
  const padX = o.padX ?? 0
  const padY = o.padY ?? 0
  const w = Math.ceil(widest(m, fit.lines)) + padX * 2 + (o.stroke ? 8 : 0)
  const h = fit.lines.length * fit.advance + padY * 2
  const sp = canvas(w, h)
  const c = ctxOf(sp)
  if (o.box) {
    c.fillStyle = o.box
    c.beginPath()
    c.roundRect(0, 0, w, h, o.radius ?? 12)
    c.fill()
  }
  c.font = font(o.weight, fit.size, o.family)
  const align = o.align ?? 'center'
  const x = align === 'center' ? w / 2 : align === 'right' ? w - padX : padX + (o.stroke ? 4 : 0)
  if (o.stroke) {
    c.lineJoin = 'round'
    c.lineWidth = Math.max(4, fit.size * 0.12)
    c.strokeStyle = o.stroke
    c.textAlign = align
    c.textBaseline = 'middle'
    fit.lines.forEach((ln, i) => c.strokeText(ln, x, padY + fit.advance * (i + 0.5) + fit.size * 0.06))
  }
  drawLines(c, fit.lines, x, padY, fit.size, fit.advance, align, o.color)
  return sp
}

/** Headline card: a label tab over a coloured band with the headline. */
function headlineSprite(text: string, label: string, theme: Theme, width: number, size: number, maxLines: number): Sprite {
  const m = measure()
  m.font = font(700, 30)
  const tabW = Math.ceil(m.measureText(label).width) + 40
  const tabH = 50
  const stripe = 12
  const fit = fitText(m, text, 700, size, Math.round(size * 0.74), width - stripe - 64, maxLines)
  const bandH = fit.lines.length * fit.advance + 40
  const sp = canvas(width, tabH + bandH)
  const c = ctxOf(sp)
  c.fillStyle = theme.accent
  c.beginPath()
  c.roundRect(0, 0, tabW, tabH + 6, [10, 10, 0, 0])
  c.fill()
  c.font = font(700, 30)
  drawLines(c, [label], tabW / 2, 0, 30, tabH, 'center', theme.accentText)
  const g = c.createLinearGradient(0, 0, width, 0)
  g.addColorStop(0, theme.band)
  g.addColorStop(1, rgba(theme.band, 0.88))
  c.fillStyle = g
  c.fillRect(0, tabH, width, bandH)
  c.fillStyle = theme.accent
  c.fillRect(0, tabH, stripe, bandH)
  c.font = font(700, fit.size)
  drawLines(c, fit.lines, stripe + 32, tabH + 20, fit.size, fit.advance, 'left', '#ffffff')
  return sp
}

/** Name strip: the name on the band colour, the role on white below. */
function lowerThirdSprite(name: string, role: string, theme: Theme, maxWidth: number, scale = 1): Sprite {
  const m = measure()
  const n = fitText(m, name, 700, 44 * scale, 34 * scale, maxWidth - 60, 1)
  const nw = widest(m, n.lines)
  const r = role ? fitText(m, role, 600, 30 * scale, 24 * scale, maxWidth - 60, 1) : null
  const rw = r ? widest(m, r.lines) : 0
  const w = Math.min(maxWidth, Math.max(nw, rw) + 60)
  const nh = n.advance + 18
  const rh = r ? r.advance + 12 : 0
  const sp = canvas(Math.max(w, 320 * scale), nh + rh)
  const c = ctxOf(sp)
  c.fillStyle = theme.band
  c.fillRect(0, 0, sp.width, nh)
  if (r) {
    c.fillStyle = '#ffffff'
    c.fillRect(0, nh, sp.width, rh)
  }
  c.fillStyle = theme.accent
  c.fillRect(0, 0, 10, nh + rh)
  c.font = font(700, n.size)
  drawLines(c, n.lines, 34, 9, n.size, n.advance, 'left', '#ffffff')
  if (r) {
    c.font = font(600, r.size)
    drawLines(c, r.lines, 34, nh + 6, r.size, r.advance, 'left', theme.ink)
  }
  return sp
}

/** Key-fact card: a small label and the fact. */
function highlightSprite(text: string, theme: Theme, maxWidth: number, scale = 1): Sprite {
  const m = measure()
  const label = 'मुख्य बात'
  const fit = fitText(m, text, 700, 40 * scale, 30 * scale, maxWidth - 70, 2)
  const tw = widest(m, fit.lines)
  m.font = font(700, 26 * scale)
  const lw = m.measureText(label).width
  const labelH = Math.round(26 * scale * 1.42)
  const w = Math.max(tw, lw) + 70
  const h = 18 + labelH + fit.lines.length * fit.advance + 18
  const sp = canvas(w, h)
  const c = ctxOf(sp)
  c.fillStyle = 'rgba(10, 16, 24, 0.86)'
  c.beginPath()
  c.roundRect(0, 0, w, h, 14)
  c.fill()
  c.fillStyle = theme.accent
  c.beginPath()
  c.roundRect(0, 0, 10, h, [14, 0, 0, 14])
  c.fill()
  c.font = font(700, 26 * scale)
  drawLines(c, [label], 36, 18, 26 * scale, labelH, 'left', theme.accent)
  c.font = font(700, fit.size)
  drawLines(c, fit.lines, 36, 18 + labelH, fit.size, fit.advance, 'left', '#ffffff')
  return sp
}

/** The logo, square with rounded corners. */
export function logoSprite(logo: Img, size: number): Sprite {
  const sp = canvas(size, size)
  const c = ctxOf(sp)
  c.beginPath()
  c.roundRect(0, 0, size, size, size * 0.14)
  c.clip()
  drawCover(c, logo, { x: 0, y: 0, w: size, h: size })
  return sp
}

/** A pill with text; `dot` leaves room on the left for a blinking dot. */
function pillSprite(text: string, bg: string, fg: string, size: number, dot = false, family = HI): Sprite {
  const m = measure()
  m.font = font(700, size, family)
  const pad = Math.round(size * 0.7)
  const dotSpace = dot ? Math.round(size * 0.9) : 0
  const h = Math.round(size * 1.75)
  const w = Math.ceil(m.measureText(text).width) + pad * 2 + dotSpace
  const sp = canvas(w, h)
  const c = ctxOf(sp)
  c.fillStyle = bg
  c.beginPath()
  c.roundRect(0, 0, w, h, h / 2)
  c.fill()
  c.font = font(700, size, family)
  drawLines(c, [text], pad + dotSpace, 0, size, h, 'left', fg)
  return sp
}

/** Place tag with a map-pin mark. */
function locationSprite(text: string, size: number): Sprite {
  const m = measure()
  m.font = font(600, size)
  const h = Math.round(size * 1.7)
  const pin = Math.round(size * 0.9)
  const w = Math.ceil(m.measureText(text).width) + pin + size * 1.6
  const sp = canvas(w, h)
  const c = ctxOf(sp)
  c.fillStyle = 'rgba(0, 0, 0, 0.55)'
  c.beginPath()
  c.roundRect(0, 0, w, h, h / 2)
  c.fill()
  const px = size * 0.7 + pin / 2
  const py = h / 2 - pin * 0.12
  const r = pin * 0.36
  c.fillStyle = '#f5a623'
  c.beginPath()
  c.arc(px, py, r, Math.PI * 0.8, Math.PI * 2.2)
  c.lineTo(px, py + r * 2.1)
  c.closePath()
  c.fill()
  c.fillStyle = 'rgba(0, 0, 0, 0.55)'
  c.beginPath()
  c.arc(px, py, r * 0.4, 0, Math.PI * 2)
  c.fill()
  c.font = font(600, size)
  drawLines(c, [text], size * 0.7 + pin + size * 0.45, 0, size, h, 'left', '#ffffff')
  return sp
}

/* ------------------------------------------------------------- compositor */

interface Anim {
  /** 0 → 1 while coming in. */
  a: number
  /** 1 → 0 while going out. */
  b: number
  /** Overall visibility. */
  v: number
}

function anim(t: number, start: number, end: number, inSec: number, outSec: number): Anim | null {
  if (t < start || t > end) return null
  const a = easeOutCubic((t - start) / inSec)
  const b = smooth((end - t) / outSec)
  return { a, b, v: Math.min(a, b) }
}

export interface CompositorOptions {
  tl: Timeline
  ov: OverlaySchedule
  plan: StoryPlan
  info: Pick<SourceInfo, 'width' | 'height'>
  logo: Img | null
  /** Shown in the intro, e.g. "4 दिसंबर 2026". */
  dateText: string
}

/** Draws one output frame at a time: footage, graphics and transitions. */
export class Compositor {
  readonly W: number
  readonly H: number
  readonly layout: { rect: Rect; contain: boolean }
  private readonly full: boolean
  private readonly theme: Theme
  private readonly sprites = new Map<string, Sprite>()
  private readonly blurMid: Sprite
  private readonly blurSmall: Sprite
  private readonly layer: Sprite
  private first: Img | null = null
  private last: Img | null = null
  private captionKey = ''

  constructor(
    private readonly ctx: Ctx,
    private readonly o: CompositorOptions,
  ) {
    this.W = o.tl.width
    this.H = o.tl.height
    this.full = o.tl.format === 'full'
    this.theme = THEMES[o.plan.mood] ?? THEMES.neutral
    this.layout = frameLayout(o.info, this.W, this.H)
    this.blurMid = canvas(this.W / 8, this.H / 8)
    this.blurSmall = canvas(this.W / 32, this.H / 32)
    this.layer = canvas(this.W, this.H)
  }

  /** First and last frames of the footage, for the intro and outro backgrounds and their crossfades. */
  setStills(first: Img | null, last: Img | null) {
    this.first = first
    this.last = last
  }

  private sprite(key: string, make: () => Sprite): Sprite {
    let s = this.sprites.get(key)
    if (!s) {
      s = make()
      this.sprites.set(key, s)
    }
    return s
  }

  /** Paints with `alpha` through an offscreen layer, so overlapping parts fade as one picture. */
  private withAlpha(alpha: number, paint: (c: Ctx) => void) {
    if (alpha <= 0.001) return
    if (alpha >= 0.999) {
      paint(this.ctx)
      return
    }
    const l = ctxOf(this.layer)
    l.clearRect(0, 0, this.W, this.H)
    paint(l)
    this.ctx.globalAlpha = alpha
    this.ctx.drawImage(this.layer, 0, 0)
    this.ctx.globalAlpha = 1
  }

  private blurred(c: Ctx, img: Img) {
    const mid = ctxOf(this.blurMid)
    drawCover(mid, img, { x: 0, y: 0, w: this.blurMid.width, h: this.blurMid.height })
    const small = ctxOf(this.blurSmall)
    small.drawImage(this.blurMid, 0, 0, this.blurSmall.width, this.blurSmall.height)
    c.imageSmoothingEnabled = true
    c.drawImage(this.blurSmall, 0, 0, this.W, this.H)
  }

  /** Zoom of the footage: slow push-ins at emphasis moments and a small punch at each cut. */
  private zoomAt(t: number): number {
    let z = 1
    for (const e of this.o.ov.emphasis) {
      if (t < e.start || t > e.end) continue
      const p = (t - e.start) / (e.end - e.start)
      z = Math.max(z, 1 + 0.07 * Math.min(smooth(p / 0.35), 1 - smooth((p - 0.75) / 0.25)))
    }
    for (const s of this.o.tl.segments.slice(1)) {
      const d = t - s.outStart
      if (d >= 0 && d < 0.35) z *= 1 + 0.035 * (1 - smooth(d / 0.35))
    }
    return z
  }

  private footage(c: Ctx, frame: Img, t: number) {
    const { rect, contain } = this.layout
    if (contain) {
      this.blurred(c, frame)
      c.fillStyle = 'rgba(0, 0, 0, 0.28)'
      c.fillRect(0, 0, this.W, this.H)
    }
    const z = this.zoomAt(t)
    if (z > 1.0005) {
      const ax = rect.x + rect.w / 2
      const ay = rect.y + rect.h * 0.42
      c.save()
      if (contain) {
        c.beginPath()
        c.rect(rect.x, rect.y, rect.w, rect.h)
        c.clip()
      }
      c.translate(ax, ay)
      c.scale(z, z)
      c.translate(-ax, -ay)
      c.drawImage(frame, rect.x, rect.y, rect.w, rect.h)
      c.restore()
    } else {
      c.drawImage(frame, rect.x, rect.y, rect.w, rect.h)
    }
  }

  /** Draws the frame at output time t. `frame` is the source picture for t (null in the intro and outro). */
  draw(t: number, frame: Img | null) {
    const { ctx: c, o, W, H } = this
    const { tl } = o
    c.globalAlpha = 1
    if (t < tl.introSec) {
      const xf = Math.min(0.35, tl.introSec * 0.2)
      const fadeAt = tl.introSec - xf
      if (t >= fadeAt && this.first) {
        this.footage(c, this.first, tl.introSec)
        this.logoBug(c)
      } else {
        c.fillStyle = '#000'
        c.fillRect(0, 0, W, H)
      }
      this.withAlpha(t >= fadeAt ? 1 - smooth((t - fadeAt) / xf) : 1, (l) => this.intro(l, t))
      return
    }
    if (t < tl.footageEnd || !this.last) {
      const pic = frame ?? this.last ?? this.first
      if (pic) this.footage(c, pic, t)
      else {
        c.fillStyle = '#000'
        c.fillRect(0, 0, W, H)
      }
      if (t < tl.footageEnd) {
        this.overlays(c, t)
        return
      }
    }
    // Outro: crossfade from the last frame, then the end card.
    const d = t - tl.footageEnd
    if (this.last) {
      this.footage(c, this.last, tl.footageEnd)
      this.logoBug(c)
    }
    this.withAlpha(smooth(d / 0.45), (l) => this.outro(l, d))
  }

  /* ----------------------------------------------------------- overlays */

  private logoBug(c: Ctx) {
    if (!this.o.logo) return
    const size = this.full ? 112 : 104
    const sp = this.sprite('logo-bug', () => logoSprite(this.o.logo as Img, size))
    const x = this.full ? this.W - 64 - size : 60
    const y = this.full ? 48 : 96
    c.save()
    c.shadowColor = 'rgba(0, 0, 0, 0.35)'
    c.shadowBlur = 12
    c.globalAlpha = 0.95
    c.drawImage(sp, x, y)
    c.restore()
  }

  private overlays(c: Ctx, t: number) {
    const { o, W, H, theme } = this
    const { tl, ov, plan } = o
    const fs = tl.introSec
    this.logoBug(c)

    // Cut flashes (the Short's jump cuts).
    for (const s of tl.segments.slice(1)) {
      const d = t - s.outStart
      if (d >= 0 && d < 0.16) {
        c.fillStyle = `rgba(255, 255, 255, ${0.55 * (1 - d / 0.16)})`
        c.fillRect(0, 0, W, H)
      }
    }

    if (this.full) {
      // Breaking tag with a blinking dot, and the place.
      let tagY = 52
      if (plan.isBreaking) {
        const sp = this.sprite('breaking', () => pillSprite('ब्रेकिंग न्यूज़', theme.live, '#ffffff', 32, true))
        const p = easeOutCubic((t - fs - 0.2) / 0.4)
        c.globalAlpha = p
        c.drawImage(sp, 64 - (1 - p) * 40, tagY)
        const blink = 0.55 + 0.45 * Math.sin((t - fs) * Math.PI * 2)
        c.globalAlpha = p * blink
        c.fillStyle = '#ffffff'
        c.beginPath()
        c.arc(64 - (1 - p) * 40 + 22 + 10, tagY + sp.height / 2, 9, 0, Math.PI * 2)
        c.fill()
        c.globalAlpha = 1
        tagY += sp.height + 14
      }
      if (plan.location) {
        const sp = this.sprite('location', () => locationSprite(plan.location, 30))
        const p = easeOutCubic((t - fs - 0.4) / 0.4)
        c.globalAlpha = p
        c.drawImage(sp, 64 - (1 - p) * 40, tagY)
        c.globalAlpha = 1
        tagY += sp.height + 14
      }
      // Key facts, top left.
      ov.highlights.forEach((h, i) => {
        const an = anim(t, h.start, h.end, 0.3, 0.3)
        if (!an) return
        const sp = this.sprite(`hl:${i}`, () => highlightSprite(h.text, theme, 780))
        this.pop(c, sp, 64, tagY + 10, an)
      })
      this.ticker(c, t)
    }

    // Bottom stack.
    let y = this.full ? H - 62 - 22 : H - 470
    const gap = 18
    if (this.full) {
      const hl = anim(t, ov.headline.start, ov.headline.end, 0.45, 0.35)
      if (hl) {
        const sp = this.sprite('headline', () => headlineSprite(plan.headline, this.label(), theme, W - 128, 56, 2))
        this.wipe(c, sp, 64, y - sp.height, hl)
        y -= (sp.height + gap) * hl.v
      }
    }
    ov.lowerThirds.forEach((l, i) => {
      const an = anim(t, l.start, l.end, 0.4, 0.3)
      if (!an) return
      const sp = this.sprite(`lt:${i}`, () => lowerThirdSprite(l.name, l.role, theme, this.full ? 900 : 860))
      const x = this.full ? 64 : 60
      c.save()
      c.beginPath()
      c.rect(0, y - sp.height - 4, W, sp.height + 8)
      c.clip()
      c.drawImage(sp, x - (sp.width + x) * (1 - an.a) - (sp.width + x) * (1 - an.b), y - sp.height)
      c.restore()
      y -= (sp.height + gap) * an.v
    })
    this.caption(c, t, y)

    if (!this.full) {
      // The Short keeps its headline at the top, with key facts under it.
      const hl = anim(t, ov.headline.start, tl.footageEnd - 0.05, 0.45, 0.3)
      let top = 228
      if (hl) {
        const sp = this.sprite('headline', () => headlineSprite(plan.shortHeadline || plan.headline, this.label(), theme, W - 120, 52, 3))
        this.wipe(c, sp, 60, top, hl)
        top += (sp.height + 22) * hl.v
      }
      ov.highlights.forEach((h, i) => {
        const an = anim(t, h.start, h.end, 0.3, 0.3)
        if (!an) return
        const sp = this.sprite(`hl:${i}`, () => highlightSprite(h.text, theme, W - 120, 1.05))
        this.pop(c, sp, 60, top, an)
      })
    }
  }

  private label(): string {
    const { plan } = this.o
    const base = plan.isBreaking ? 'ब्रेकिंग न्यूज़' : 'ताज़ा खबर'
    return !this.full && plan.location ? `${base} • ${plan.location}` : base
  }

  /** Wipe in from the left, wipe out to the left. */
  private wipe(c: Ctx, sp: Sprite, x: number, y: number, an: Anim) {
    const shown = sp.width * Math.min(an.a, an.b)
    if (shown < 1) return
    c.save()
    c.beginPath()
    c.rect(x, y - 2, shown, sp.height + 4)
    c.clip()
    c.drawImage(sp, x, y)
    c.restore()
    if (an.a < 1) {
      // A light edge leading the wipe.
      c.fillStyle = 'rgba(255, 255, 255, 0.7)'
      c.fillRect(x + shown - 6, y, 6, sp.height)
    }
  }

  /** Scale up a little and fade in; fade out. */
  private pop(c: Ctx, sp: Sprite, x: number, y: number, an: Anim) {
    const s = 0.9 + 0.1 * easeOutBack(an.a)
    c.save()
    c.globalAlpha = an.v
    c.translate(x, y)
    c.scale(s, s)
    c.drawImage(sp, 0, 0)
    c.restore()
  }

  private caption(c: Ctx, t: number, bottom: number) {
    const caps = this.o.ov.captions
    const i = caps.findIndex((s) => t >= s.start && t < s.end)
    if (i < 0) return
    const cap = caps[i]
    const key = `cap:${i}`
    if (key !== this.captionKey) {
      if (this.captionKey) this.sprites.delete(this.captionKey)
      this.captionKey = key
    }
    const sp = this.sprite(key, () =>
      this.full
        ? textSprite(cap.text, { weight: 600, size: 44, minSize: 36, maxWidth: 1400, maxLines: 2, color: '#ffffff', box: 'rgba(0, 0, 0, 0.68)', padX: 24, padY: 12 })
        : textSprite(cap.text, { weight: 700, size: 50, minSize: 40, maxWidth: this.W - 140, maxLines: 3, color: '#ffffff', box: 'rgba(0, 0, 0, 0.7)', padX: 24, padY: 14 }),
    )
    const alpha = Math.min(1, (t - cap.start) / 0.08, (cap.end - t) / 0.08)
    c.globalAlpha = Math.max(0, alpha)
    c.drawImage(sp, Math.round((this.W - sp.width) / 2), Math.round(bottom - sp.height))
    c.globalAlpha = 1
  }

  private ticker(c: Ctx, t: number) {
    const { o, W, H, theme } = this
    const p = easeOutCubic((t - o.tl.introSec - 0.2) / 0.4)
    if (p <= 0) return
    const h = 62
    const y = H - h * p
    const label = this.sprite('ticker-label', () => {
      const m = measure()
      m.font = font(700, 30)
      const w = Math.ceil(m.measureText('लोकलेंस न्यूज़').width) + 48
      const sp = canvas(w, h)
      const x = ctxOf(sp)
      x.fillStyle = theme.band
      x.fillRect(0, 0, w, h)
      x.font = font(700, 30)
      drawLines(x, ['लोकलेंस न्यूज़'], w / 2, 0, 30, h, 'center', '#ffffff')
      return sp
    })
    const text = this.sprite('ticker-text', () => {
      const items = [o.plan.headline, ...o.plan.highlights.map((x) => x.text), 'आपकी आवाज़, आपकी खबर', 'loklensnews.com'].filter(Boolean)
      return textSprite(`${items.join('   •   ')}   •   `, { weight: 600, size: 30, maxWidth: 30000, maxLines: 1, color: '#ffffff', align: 'left' })
    })
    c.fillStyle = 'rgba(12, 18, 26, 0.92)'
    c.fillRect(0, y, W, h)
    c.fillStyle = theme.accent
    c.fillRect(0, y, W, 4)
    c.save()
    c.beginPath()
    c.rect(label.width, y, W - label.width, h)
    c.clip()
    const speed = 110
    let x = label.width + 30 - (((t - o.tl.introSec) * speed) % text.width)
    while (x < W) {
      c.drawImage(text, x, y + (h - text.height) / 2 + 2)
      x += text.width
    }
    c.restore()
    c.drawImage(label, 0, y)
  }

  /* -------------------------------------------------------- intro/outro */

  private backdrop(c: Ctx, img: Img | null, dim: number) {
    const { W, H, theme } = this
    if (img) {
      this.blurred(c, img)
      c.fillStyle = `rgba(6, 10, 16, ${dim})`
      c.fillRect(0, 0, W, H)
    } else {
      c.fillStyle = theme.ink
      c.fillRect(0, 0, W, H)
    }
    const g = c.createLinearGradient(0, 0, W, H)
    g.addColorStop(0, rgba(theme.band, 0.9))
    g.addColorStop(0.6, rgba(theme.bandDark, 0.72))
    g.addColorStop(1, 'rgba(0, 0, 0, 0.4)')
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
  }

  private logoAt(c: Ctx, cx: number, cy: number, size: number, scale: number, alpha: number) {
    if (!this.o.logo || scale <= 0 || alpha <= 0) return
    const sp = this.sprite(`logo-${size}`, () => logoSprite(this.o.logo as Img, size))
    c.save()
    c.globalAlpha = alpha
    c.translate(cx, cy)
    c.scale(scale, scale)
    c.shadowColor = 'rgba(0, 0, 0, 0.45)'
    c.shadowBlur = 40
    c.drawImage(sp, -size / 2, -size / 2)
    c.restore()
  }

  private intro(c: Ctx, t: number) {
    const { W, H, o, theme } = this
    this.backdrop(c, this.first, 0.5)
    // A light band sweeping across.
    const sweep = (t / 0.9) * (W + H) - H
    if (sweep < W + H) {
      c.save()
      c.globalAlpha = 0.18
      c.fillStyle = '#ffffff'
      c.beginPath()
      c.moveTo(sweep, 0)
      c.lineTo(sweep + 140, 0)
      c.lineTo(sweep + 140 - H * 0.5, H)
      c.lineTo(sweep - H * 0.5, H)
      c.closePath()
      c.fill()
      c.restore()
    }
    const size = this.full ? 240 : 300
    const cy = this.full ? H * 0.34 : H * 0.4
    this.logoAt(c, W / 2, cy, size, easeOutBack((t - 0.08) / 0.5), clamp01((t - 0.05) / 0.2))
    if (this.full) {
      const head = this.sprite('intro-head', () => textSprite(o.plan.headline, { weight: 700, size: 64, minSize: 46, maxWidth: W * 0.8, maxLines: 2, color: '#ffffff' }))
      const p = easeOutCubic((t - 0.55) / 0.5)
      const hy = cy + size / 2 + 48
      if (p > 0) {
        c.save()
        c.beginPath()
        c.rect((W - head.width) / 2, hy - 4, head.width * p, head.height + 8)
        c.clip()
        c.drawImage(head, (W - head.width) / 2, hy)
        c.restore()
      }
      const meta = [o.plan.location, o.dateText].filter(Boolean).join('  •  ')
      if (meta) {
        const ms = this.sprite('intro-meta', () => textSprite(meta, { weight: 600, size: 34, maxWidth: W * 0.8, maxLines: 1, color: theme.accent }))
        c.globalAlpha = clamp01((t - 0.9) / 0.3)
        c.drawImage(ms, (W - ms.width) / 2, hy + head.height + 18)
        c.globalAlpha = 1
      }
    } else {
      const name = this.sprite('intro-name', () => textSprite('लोकलेंस न्यूज़', { weight: 700, size: 64, maxWidth: W - 120, maxLines: 1, color: '#ffffff' }))
      const p = easeOutCubic((t - 0.25) / 0.35)
      c.globalAlpha = p
      c.drawImage(name, (W - name.width) / 2, cy + size / 2 + 40 + (1 - p) * 30)
      c.globalAlpha = 1
    }
    // A short flash on the impact sound. Never on frame 0: players and YouTube show that frame before playback.
    const fx = introImpactAt(o.tl)
    if (t >= fx && t < fx + 0.18) {
      c.fillStyle = `rgba(255, 255, 255, ${0.5 * (1 - (t - fx) / 0.18)})`
      c.fillRect(0, 0, W, H)
    }
  }

  private outro(c: Ctx, d: number) {
    const { W, H, o, theme } = this
    const total = o.tl.outroSec
    this.backdrop(c, this.last, 0.6)
    const size = this.full ? 220 : 300
    const cy = this.full ? H * 0.3 : H * 0.34
    this.logoAt(c, W / 2, cy, size, easeOutBack((d - 0.1) / 0.5), clamp01((d - 0.1) / 0.25))
    let y = cy + size / 2 + 40
    const tag = this.sprite('outro-tag', () => textSprite('आपकी आवाज़, आपकी खबर', { weight: 700, size: this.full ? 54 : 60, maxWidth: W - 120, maxLines: 1, color: '#ffffff' }))
    const p1 = easeOutCubic((d - 0.4) / 0.4)
    c.globalAlpha = p1
    c.drawImage(tag, (W - tag.width) / 2, y + (1 - p1) * 24)
    y += tag.height + 14
    const site = this.sprite('outro-site', () => textSprite('loklensnews.com', { weight: 700, size: this.full ? 40 : 46, maxWidth: W - 120, maxLines: 1, color: theme.accent, family: LATIN }))
    c.globalAlpha = easeOutCubic((d - 0.65) / 0.4)
    c.drawImage(site, (W - site.width) / 2, y)
    c.globalAlpha = 1
    y += site.height + (this.full ? 40 : 56)
    const clickAt = Math.min(1.4, total * 0.45)
    if (d >= clickAt) {
      const sub = this.sprite('outro-sub', () => pillSprite('सब्सक्राइब करें', theme.live, '#ffffff', this.full ? 40 : 46))
      const s = easeOutBack((d - clickAt) / 0.35)
      c.save()
      c.translate(W / 2, y + sub.height / 2)
      c.scale(s, s)
      c.drawImage(sub, -sub.width / 2, -sub.height / 2)
      c.restore()
    }
    const fade = clamp01((d - (total - 0.5)) / 0.5)
    if (fade > 0) {
      c.fillStyle = `rgba(0, 0, 0, ${fade})`
      c.fillRect(0, 0, W, H)
    }
  }
}
