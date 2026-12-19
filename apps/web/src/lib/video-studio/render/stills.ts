/**
 * Still images from the reporter's video: the YouTube thumbnail (1280×720, with the AI's thumbnail words) and the
 * website article's featured image (1920×1080, the frame itself with a small logo).
 */
import type { InputVideoTrack } from 'mediabunny'

import type { SourceInfo, StoryPlan } from '../types'
import { THEMES, frameLayout, logoSprite, paintBlurred, textSprite } from './graphics'
import { StudioError, canvasToJpeg, grabFrame } from './source'

function stage(W: number, H: number) {
  const el = document.createElement('canvas')
  el.width = W
  el.height = H
  const c = el.getContext('2d', { alpha: false })
  if (!c) throw new StudioError('This browser cannot draw images.')
  return { el, c }
}

/** The frame at `time`, filling W×H (or whole over a blurred copy when the shapes differ a lot). */
async function frameInto(c: CanvasRenderingContext2D, video: InputVideoTrack, info: SourceInfo, time: number, W: number, H: number) {
  const { rect, contain } = frameLayout(info, W, H)
  const frame = await grabFrame(video, time, rect.w, rect.h)
  c.fillStyle = '#0f1720'
  c.fillRect(0, 0, W, H)
  if (!frame) return
  if (contain) {
    paintBlurred(c, frame, W, H)
    c.fillStyle = 'rgba(0, 0, 0, 0.3)'
    c.fillRect(0, 0, W, H)
  }
  c.drawImage(frame, rect.x, rect.y, rect.w, rect.h)
}

export async function renderThumbnail(r: { video: InputVideoTrack; info: SourceInfo; plan: StoryPlan; logo: CanvasImageSource | null }): Promise<Blob> {
  const W = 1280
  const H = 720
  const { el, c } = stage(W, H)
  const theme = THEMES[r.plan.mood] ?? THEMES.neutral
  await frameInto(c, r.video, r.info, r.plan.thumbnail.time, W, H)

  const g = c.createLinearGradient(0, H * 0.3, 0, H)
  g.addColorStop(0, 'rgba(0, 0, 0, 0)')
  g.addColorStop(1, 'rgba(0, 0, 0, 0.9)')
  c.fillStyle = g
  c.fillRect(0, 0, W, H)

  const words = r.plan.thumbnail.text || r.plan.shortHeadline || r.plan.headline
  const text = textSprite(words, { weight: 700, size: 96, minSize: 62, maxWidth: W - 110, maxLines: 2, color: '#ffffff', align: 'left', stroke: 'rgba(0, 0, 0, 0.85)' })
  const textY = H - 44 - text.height
  c.drawImage(text, 44, textY)

  const label = r.plan.isBreaking ? 'ब्रेकिंग न्यूज़' : r.plan.location
  if (label) {
    const tag = textSprite(label, { weight: 700, size: 34, maxWidth: 600, maxLines: 1, color: '#ffffff', box: r.plan.isBreaking ? theme.live : theme.band, padX: 20, padY: 4, radius: 8 })
    c.drawImage(tag, 52, textY - tag.height - 12)
  }
  if (r.logo) {
    c.save()
    c.shadowColor = 'rgba(0, 0, 0, 0.4)'
    c.shadowBlur = 16
    c.drawImage(logoSprite(r.logo, 128), W - 36 - 128, 32)
    c.restore()
  }
  return canvasToJpeg(el, 0.9)
}

export async function renderArticleImage(r: { video: InputVideoTrack; info: SourceInfo; plan: StoryPlan; logo: CanvasImageSource | null }): Promise<Blob> {
  const W = 1920
  const H = 1080
  const { el, c } = stage(W, H)
  await frameInto(c, r.video, r.info, r.plan.thumbnail.time, W, H)
  if (r.logo) {
    c.save()
    c.globalAlpha = 0.92
    c.drawImage(logoSprite(r.logo, 112), W - 40 - 112, H - 40 - 112)
    c.restore()
  }
  return canvasToJpeg(el, 0.86)
}
