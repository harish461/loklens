import { describe, expect, it } from 'vitest'

import {
  checkFormat,
  checkThumbnail,
  checkVideoFile,
  describeShape,
  formatDuration,
  addChip,
  formatSize,
  normalizeHashtag,
  normalizeTag,
  postTypeFor,
  reporterCanCancel,
  reporterCanChangeDetails,
  reporterCanEdit,
  reporterCanRetry,
} from '@/lib/youtube/studioRules'

describe('chip input rules', () => {
  it('normalizes tags without a leading # and with single spaces', () => {
    expect(normalizeTag('  #Uttarakhand   News ')).toBe('Uttarakhand News')
    expect(normalizeTag('   ')).toBe('')
  })

  it('normalizes hashtags to one leading # and no spaces', () => {
    expect(normalizeHashtag('breaking news')).toBe('#breakingnews')
    expect(normalizeHashtag('#LokLensNews')).toBe('#LokLensNews')
    expect(normalizeHashtag('##')).toBe('')
  })

  it('refuses duplicates case-insensitively', () => {
    const list = ['Dehradun']
    expect(addChip(list, 'dehradun')).toBe(list)
    expect(addChip(list, 'Haridwar')).toEqual(['Dehradun', 'Haridwar'])
  })
})

describe('format checks', () => {
  it('accepts landscape only for 16:9 shapes', () => {
    expect(checkFormat('landscape', 1920, 1080)).toBeNull()
    expect(checkFormat('landscape', 1080, 1920)).toMatch(/not 16:9/)
  })

  it('accepts portrait only for 9:16 shapes', () => {
    expect(checkFormat('portrait', 1080, 1920)).toBeNull()
    expect(checkFormat('portrait', 1920, 1080)).toMatch(/not 9:16/)
  })

  it('refuses a video whose size could not be read', () => {
    expect(checkFormat('landscape', null, null)).toMatch(/Could not read/)
  })

  it('maps the formats to the existing post types', () => {
    expect(postTypeFor('landscape')).toBe('video')
    expect(postTypeFor('portrait')).toBe('short')
  })

  it('describes common shapes', () => {
    expect(describeShape(1920, 1080)).toBe('16:9')
    expect(describeShape(1080, 1920)).toBe('9:16')
    expect(describeShape(1000, 1000)).toBe('1:1')
    expect(describeShape(4, 3)).toBe('Other')
  })
})

describe('file checks', () => {
  it('accepts video files by type or extension', () => {
    expect(checkVideoFile({ name: 'clip.mp4', type: '' })).toBeNull()
    expect(checkVideoFile({ name: 'clip.bin', type: 'video/quicktime' })).toBeNull()
  })

  it('rejects other files', () => {
    expect(checkVideoFile({ name: 'notes.pdf', type: 'application/pdf' })).toMatch(/MP4, MOV, M4V or WebM/)
  })

  it('accepts JPG, PNG and WebP thumbnails up to 10 MB', () => {
    expect(checkThumbnail({ type: 'image/png', size: 1024 })).toBeNull()
    expect(checkThumbnail({ type: 'image/gif', size: 1024 })).toMatch(/JPG, PNG or WebP/)
    expect(checkThumbnail({ type: 'image/jpeg', size: 11 * 1024 * 1024 })).toMatch(/10 MB/)
  })
})

describe('reporter post actions', () => {
  it('lets a reporter retry only failed posts', () => {
    expect(reporterCanRetry('failed')).toBe(true)
    expect(reporterCanRetry('published')).toBe(false)
  })

  it('lets a reporter cancel only drafts, approved and failed posts', () => {
    expect(reporterCanCancel('draft')).toBe(true)
    expect(reporterCanCancel('failed')).toBe(true)
    expect(reporterCanCancel('published')).toBe(false)
  })

  it('keeps details read-only once a post has gone to YouTube or was cancelled', () => {
    expect(reporterCanChangeDetails('draft')).toBe(true)
    expect(reporterCanChangeDetails('failed')).toBe(true)
    expect(reporterCanChangeDetails('published')).toBe(false)
    expect(reporterCanChangeDetails('cancelled')).toBe(false)
  })

  it('does not allow editing while a video is uploading or processing', () => {
    expect(reporterCanEdit('uploading')).toBe(false)
    expect(reporterCanEdit('processing')).toBe(false)
    expect(reporterCanEdit('published')).toBe(true)
  })
})

describe('display helpers', () => {
  it('formats durations', () => {
    expect(formatDuration(75)).toBe('1:15')
    expect(formatDuration(3725)).toBe('1:02:05')
    expect(formatDuration(null)).toBe('Unknown')
  })

  it('formats sizes', () => {
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatSize(2 * 1024 * 1024 * 1024)).toBe('2.00 GB')
  })
})
