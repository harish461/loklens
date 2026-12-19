import { describe, expect, it } from 'vitest'

import { classifyGraphError, MetaApiError, safeMetaMessage } from '@/lib/meta/graph'
import { publishFacebookReel, publishFacebookVideo, facebookVideoState } from '@/lib/meta/facebookPublish'
import { publishInstagramReel } from '@/lib/meta/instagramPublish'

const V = 'v23.0'

/** A fake fetch that answers from a list of responses, in order, and records each request. */
function scripted(responses: Array<{ status?: number; body: unknown }>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('unexpected extra request: ' + String(url))
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetchImpl, calls }
}

const bytes = new Uint8Array([1, 2, 3, 4])

describe('Graph error classification', () => {
  it('treats expired or invalid tokens as auth errors (reconnect)', () => {
    expect(classifyGraphError(400, 190, false)).toBe('auth')
    expect(classifyGraphError(403, null, false)).toBe('auth')
  })

  it('treats rate limits and transient errors as retry', () => {
    expect(classifyGraphError(400, 613, false)).toBe('retry')
    expect(classifyGraphError(500, null, false)).toBe('retry')
    expect(classifyGraphError(400, 1, true)).toBe('retry')
  })

  it('treats other errors as permanent', () => {
    expect(classifyGraphError(400, 100, false)).toBe('permanent')
  })

  it('never returns a token in an error message', () => {
    const out = safeMetaMessage('bad token EAAGabcdefghijklmnop and Bearer abc.def')
    expect(out).not.toContain('EAAGabcdefghijklmnop')
    expect(out).not.toContain('abc.def')
  })
})

describe('Facebook Reel publishing', () => {
  it('runs start, upload and finish, with the token in headers only', async () => {
    const { fetchImpl, calls } = scripted([
      { body: { video_id: 'V1', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/V1' } },
      { body: { success: true } },
      { body: { success: true } },
    ])
    const r = await publishFacebookReel({ version: V, pageId: 'P1', pageToken: 'PAGE_TOKEN', file: bytes, description: 'desc', published: true, fetchImpl })
    expect(r.videoId).toBe('V1')
    expect(calls[0].url).toBe('https://graph.facebook.com/v23.0/P1/video_reels')
    expect(String(calls[0].init.body)).toContain('upload_phase=start')
    expect(calls[1].url).toBe('https://rupload.facebook.com/video-upload/v23.0/V1')
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe('OAuth PAGE_TOKEN')
    expect((calls[1].init.headers as Record<string, string>).file_size).toBe('4')
    expect(String(calls[2].init.body)).toContain('video_state=PUBLISHED')
    // the token is never in a URL
    for (const c of calls) expect(c.url).not.toContain('PAGE_TOKEN')
  })

  it('refuses an empty file without calling Meta', async () => {
    const { fetchImpl, calls } = scripted([])
    await expect(
      publishFacebookReel({ version: V, pageId: 'P1', pageToken: 't', file: new Uint8Array(), description: '', published: true, fetchImpl }),
    ).rejects.toBeInstanceOf(MetaApiError)
    expect(calls).toHaveLength(0)
  })

  it('reports a Meta error as a classified MetaApiError', async () => {
    const { fetchImpl } = scripted([{ status: 400, body: { error: { message: 'Invalid OAuth access token', code: 190 } } }])
    const err = await publishFacebookReel({ version: V, pageId: 'P1', pageToken: 't', file: bytes, description: '', published: true, fetchImpl }).catch((e) => e)
    expect(err).toBeInstanceOf(MetaApiError)
    expect((err as MetaApiError).kind).toBe('auth')
  })

  it('refuses a landscape video over 1 GB until the resumable upload exists', async () => {
    const big = { byteLength: 1024 * 1024 * 1024 + 1 } as unknown as Uint8Array
    const { fetchImpl, calls } = scripted([])
    await expect(
      publishFacebookVideo({ version: V, pageId: 'P1', pageToken: 't', file: big, fileName: 'a.mp4', title: 't', description: '', published: true, fetchImpl }),
    ).rejects.toBeInstanceOf(MetaApiError)
    expect(calls).toHaveLength(0)
  })

  it('publishes as a draft when published is false (development)', async () => {
    const { fetchImpl, calls } = scripted([
      { body: { video_id: 'V1', upload_url: 'https://rupload.facebook.com/x' } },
      { body: { success: true } },
      { body: { success: true } },
    ])
    await publishFacebookReel({ version: V, pageId: 'P1', pageToken: 't', file: bytes, description: '', published: false, fetchImpl })
    expect(String(calls[2].init.body)).toContain('video_state=DRAFT')
  })

  it('maps the processing status', async () => {
    const { fetchImpl } = scripted([{ body: { status: { video_status: 'processing' } } }, { body: { status: { video_status: 'ready' } } }])
    expect(await facebookVideoState({ version: V, videoId: 'V1', pageToken: 't', fetchImpl })).toBe('processing')
    expect(await facebookVideoState({ version: V, videoId: 'V1', pageToken: 't', fetchImpl })).toBe('ready')
  })
})

describe('Instagram Reel publishing', () => {
  const base = { version: V, igUserId: 'IG1', token: 'TOKEN', videoUrl: 'https://media.example.com/r.mp4', caption: 'cap' }

  it('creates the container, waits for FINISHED, publishes and reads the permalink', async () => {
    const { fetchImpl, calls } = scripted([
      { body: { id: 'C1' } },
      { body: { status_code: 'IN_PROGRESS' } },
      { body: { status_code: 'FINISHED' } },
      { body: { id: 'M1' } },
      { body: { permalink: 'https://www.instagram.com/reel/abc/' } },
    ])
    const r = await publishInstagramReel({ ...base, fetchImpl, sleep: async () => {}, pollMs: 1 })
    expect(r).toEqual({ mediaId: 'M1', permalink: 'https://www.instagram.com/reel/abc/' })
    expect(String(calls[0].init.body)).toContain('media_type=REELS')
    expect(String(calls[3].init.body)).toContain('creation_id=C1')
    expect(calls[3].url).toBe('https://graph.instagram.com/v23.0/IG1/media_publish')
  })

  it('stops with a permanent error when Meta reports ERROR', async () => {
    const { fetchImpl } = scripted([{ body: { id: 'C1' } }, { body: { status_code: 'ERROR' } }])
    const err = await publishInstagramReel({ ...base, fetchImpl, sleep: async () => {}, pollMs: 1 }).catch((e) => e)
    expect((err as MetaApiError).kind).toBe('permanent')
  })

  it('asks for a retry when processing takes longer than the wait limit', async () => {
    const { fetchImpl } = scripted([{ body: { id: 'C1' } }, { body: { status_code: 'IN_PROGRESS' } }])
    const err = await publishInstagramReel({ ...base, fetchImpl, sleep: async () => {}, pollMs: 1, maxWaitMs: 0 }).catch((e) => e)
    expect((err as MetaApiError).kind).toBe('retry')
  })

  it('refuses a video link that is not https', async () => {
    const { fetchImpl, calls } = scripted([])
    await expect(publishInstagramReel({ ...base, videoUrl: 'http://x/y.mp4', fetchImpl })).rejects.toBeInstanceOf(MetaApiError)
    expect(calls).toHaveLength(0)
  })

  it('still reports success when the permalink lookup fails', async () => {
    const { fetchImpl } = scripted([
      { body: { id: 'C1' } },
      { body: { status_code: 'FINISHED' } },
      { body: { id: 'M1' } },
      { status: 500, body: { error: { message: 'temporary' } } },
    ])
    const r = await publishInstagramReel({ ...base, fetchImpl, sleep: async () => {}, pollMs: 1 })
    expect(r).toEqual({ mediaId: 'M1', permalink: null })
  })
})
