import { describe, expect, it } from 'vitest'

import { clientAddress, isSameSite, readSmallJson, readToken, tokenCookie } from '../../src/lib/survey/http'
import { SURVEY_QUESTIONS, SURVEY_VERSION } from '../../src/lib/survey/questions'
import {
  MIN_GROUP, buildResults, checkSubmission, hiddenAreas, openingProblem, shuffledOptions, surveyState, toSurveySettings, type CountRow,
} from '../../src/lib/survey/rules'

const ID = '3f2b8c1e-5d4a-4b6c-8e7f-0a1b2c3d4e5f'
const NOW = Date.parse('2027-01-10T12:00:00+05:30')
const body = (over: Record<string, unknown> = {}) => ({ version: SURVEY_VERSION, submissionId: ID, consent: true, answers: { area: 'almora' }, ...over })

describe('questions', () => {
  it('have unique codes and no free text', () => {
    expect(new Set(SURVEY_QUESTIONS.map((q) => q.id)).size).toBe(SURVEY_QUESTIONS.length)
    for (const q of SURVEY_QUESTIONS) {
      expect(q.options.length).toBeGreaterThan(1)
      expect(new Set(q.options.map((o) => o.id)).size).toBe(q.options.length)
      for (const o of q.options) expect(o.id).toMatch(/^[a-z0-9_]+$/)
    }
  })
  it('only the area is required, so nobody has to state a party', () => {
    expect(SURVEY_QUESTIONS.filter((q) => q.required).map((q) => q.id)).toEqual(['area'])
  })
  it('shuffles parties only, and loses none', () => {
    const party = SURVEY_QUESTIONS.find((q) => q.id === 'party')!
    const out = shuffledOptions(party.options, () => 0)
    expect(out.map((o) => o.id).sort()).toEqual(party.options.map((o) => o.id).sort())
    expect(out.slice(0, 5).map((o) => o.id)).not.toEqual(party.options.slice(0, 5).map((o) => o.id))
    expect(out.slice(5)).toEqual(party.options.slice(5))
  })
  it('gives every party every position about equally often', () => {
    const party = SURVEY_QUESTIONS.find((q) => q.id === 'party')!
    const first: Record<string, number> = {}
    for (let i = 0; i < 5000; i++) {
      const id = shuffledOptions(party.options)[0].id
      first[id] = (first[id] ?? 0) + 1
    }
    for (const n of Object.values(first)) expect(n).toBeGreaterThan(800)
    expect(Object.keys(first)).toHaveLength(5)
  })
})

describe('opening and closing', () => {
  const open = { status: 'open' as const, sponsor: 'लोक Lens', closesAt: '2027-01-10T12:00:01+05:30' }
  it('closes exactly at the closing time', () => {
    expect(surveyState(open, NOW)).toBe('open')
    expect(surveyState(open, NOW + 1000)).toBe('ended')
  })
  it('stays closed when anything is missing', () => {
    expect(surveyState({ ...open, sponsor: '' }, NOW)).toBe('closed')
    expect(surveyState({ ...open, closesAt: null }, NOW)).toBe('closed')
    expect(surveyState({ ...open, closesAt: 'x' }, NOW)).toBe('closed')
    expect(surveyState(toSurveySettings(null), NOW)).toBe('closed')
  })
  it('refuses to open without a sponsor and a future closing time', () => {
    expect(openingProblem({ sponsor: '', closesAt: open.closesAt }, NOW)).toMatch(/who runs/)
    expect(openingProblem({ sponsor: 'x' }, NOW)).toMatch(/closing time/)
    expect(openingProblem({ sponsor: 'x', closesAt: '2027-01-01T00:00:00Z' }, NOW)).toMatch(/future/)
    expect(openingProblem(open, NOW)).toBeNull()
  })
})

describe('submission', () => {
  it('accepts a minimal answer and keeps nothing else', () => {
    expect(checkSubmission(body({ name: 'राम', phone: '9' }))).toEqual({ ok: true, submissionId: ID, answers: { area: 'almora' }, bot: false })
  })
  it.each([
    ['no consent', { consent: 'true' }],
    ['another version', { version: 99 }],
    ['bad id', { submissionId: '1' }],
    ['no area', { answers: { party: 'bjp' } }],
    ['unknown option', { answers: { area: 'almora', party: 'xyz' } }],
    ['unknown question', { answers: { area: 'almora', name: 'राम' } }],
    ['inherited key', { answers: { area: 'constructor' } }],
    ['array option', { answers: { area: ['almora'] } }],
    ['no answers', { answers: null }],
  ])('refuses %s', (_, over) => expect(checkSubmission(body(over)).ok).toBe(false))
  it('refuses non-objects', () => {
    for (const v of [null, undefined, [], 'x', 1]) expect(checkSubmission(v).ok).toBe(false)
  })
  it('marks bots by the hidden field', () => expect(checkSubmission(body({ website: 'http://x' }))).toMatchObject({ ok: true, bot: true }))
})

describe('http', () => {
  const h = (v: Record<string, string>) => new Headers(v)
  it('accepts only our own page', () => {
    const site = 'https://loklensnews.com'
    expect(isSameSite(h({ origin: site, 'sec-fetch-site': 'same-origin' }), site)).toBe(true)
    expect(isSameSite(h({ origin: 'https://evil.example', host: 'loklensnews.com' }), site)).toBe(false)
    expect(isSameSite(h({ origin: site, 'sec-fetch-site': 'cross-site' }), site)).toBe(false)
    expect(isSameSite(h({ origin: 'null' }), site)).toBe(false)
    expect(isSameSite(h({}), site)).toBe(false)
    expect(isSameSite(h({ 'sec-fetch-site': 'same-origin' }), site)).toBe(true)
    expect(isSameSite(h({ 'sec-fetch-site': 'same-site' }), site)).toBe(false)
  })
  it('reads the address and the cookie defensively', () => {
    expect(clientAddress(h({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4')
    expect(clientAddress(h({}))).toBeNull()
    expect(clientAddress(h({ 'x-forwarded-for': 'x'.repeat(99) }))).toBeNull()
    expect(readToken(h({ cookie: `a=b; ${tokenCookie(ID).split(';')[0]}` }))).toBe(ID)
    expect(readToken(h({ cookie: 'll_survey_almora=zzz' }))).toBeNull()
    expect(tokenCookie(ID)).toContain('HttpOnly')
  })
  it('refuses large or non-JSON bodies', async () => {
    const req = (b: string, type = 'application/json') => new Request('http://x', { method: 'POST', body: b, headers: { 'content-type': type } })
    expect(await readSmallJson(req('{"a":1}'))).toEqual({ a: 1 })
    expect(await readSmallJson(req('{"a":1}', 'text/plain'))).toBeUndefined()
    expect(await readSmallJson(req('{'))).toBeUndefined()
    expect(await readSmallJson(req(JSON.stringify({ a: 'x'.repeat(5000) })))).toBeUndefined()
  })
})

describe('results', () => {
  const rows = (area: string, n: number, party = 'nota'): CountRow[] => [
    { area, question: 'area', option: area, count: n },
    { area, question: 'party', option: party, count: n },
  ]
  it('hides everything below the minimum group', () => {
    expect(buildResults(rows('almora', MIN_GROUP - 1), null).questions).toBeNull()
    expect(buildResults(rows('almora', MIN_GROUP), null).questions).not.toBeNull()
  })
  it('hides a second area when the small one could be worked out by subtraction', () => {
    expect([...hiddenAreas([{ id: 'a', total: 3 }, { id: 'b', total: 40 }, { id: 'c', total: 90 }])]).toEqual(['a', 'b'])
    expect([...hiddenAreas([{ id: 'a', total: 6 }, { id: 'b', total: 7 }, { id: 'c', total: 90 }])]).toEqual(['a', 'b'])
    expect(hiddenAreas([{ id: 'a', total: 10 }, { id: 'b', total: 0 }]).size).toBe(0)
  })
  it('never returns a hidden area, even when asked by address', () => {
    const r = buildResults([...rows('salt', 3), ...rows('almora', 40), ...rows('ranikhet', 90, 'ukd')], 'salt')
    expect(r.questions).toBeNull()
    expect(r.total).toBe(133)
  })
  it('counts the chosen area only and works out percentages of those who answered', () => {
    const data = [...rows('almora', 30), ...rows('ranikhet', 10, 'ukd')]
    const all = buildResults(data, null).questions!.find((q) => q.id === 'party')!
    expect(all.answered).toBe(40)
    expect(all.options.find((o) => o.id === 'nota')).toMatchObject({ count: 30, percent: 75 })
    const one = buildResults(data, 'ranikhet').questions!.find((q) => q.id === 'party')!
    expect(one.options.find((o) => o.id === 'ukd')).toMatchObject({ count: 10, percent: 100 })
    expect(buildResults(data, null).questions!.some((q) => q.id === 'area')).toBe(false)
  })
})
