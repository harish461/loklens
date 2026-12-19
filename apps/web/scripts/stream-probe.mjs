#!/usr/bin/env node
/**
 * Stream probe for the TEMPORARY `POST /api/chat-probe` route (AI chatbot Phase 0, tools/chat-spike/README.md).
 * Answers: does a streamed response reach the client in pieces through Hostinger and Cloudflare, or is it buffered?
 *
 *   npm run stream-probe -- <url> [GET|POST] [--requests N] [--concurrency C] [--count N] [--interval MS]
 *                            [--format sse|ndjson] [--timeout MS] [--allow-production]
 *   npm run stream-probe -- serve [--port 8787]     local test server: /sse streams, any other path is 404
 *
 * Auth: if CHAT_PROBE_SECRET is set in the environment (or tools/chat-spike/.env), it is sent as `x-probe-secret`.
 * The value is never printed. Response bodies are never printed either: only sizes, piece counts and timings.
 * Safety: production hosts (loklensnews.com) are refused unless --allow-production is given; requests ≤ 20 and
 * concurrency ≤ 5 so this can never become a load test.
 * Exit codes: 0 all requests OK and streamed; 1 a request failed or was buffered; 2 bad usage or refused.
 */
import http from 'node:http'

const PRODUCTION_HOSTS = new Set(['loklensnews.com', 'www.loklensnews.com'])
const LIMITS = { requests: 20, concurrency: 5 }

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) positional.push(a)
    else if (a === '--allow-production') flags.allowProduction = true
    else {
      const [name, inline] = a.slice(2).split('=', 2)
      flags[name] = inline ?? argv[++i]
    }
  }
  return { positional, flags }
}

function fail(message, code = 2) {
  console.error(`stream-probe: ${message}`)
  process.exit(code)
}

function intFlag(flags, name, fallback, min, max) {
  if (flags[name] === undefined) return fallback
  const n = Number(flags[name])
  if (!Number.isInteger(n) || n < min || n > max) fail(`--${name} must be an integer from ${min} to ${max}`)
  return n
}

const { positional, flags } = parseArgs(process.argv.slice(2))
const [target, methodArg = 'POST'] = positional

// ---- local test server -------------------------------------------------------------------------
if (target === 'serve') {
  const port = intFlag(flags, 'port', 8787, 1024, 65535)
  http
    .createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (url.pathname !== '/sse') {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
        return
      }
      const count = Math.min(Number(url.searchParams.get('count')) || 10, 100)
      const interval = Math.min(Number(url.searchParams.get('intervalMs')) || 500, 5000)
      const buffered = url.searchParams.get('buffer') === '1' // simulates a buffering proxy
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' })
      let i = 0
      let held = ''
      const t = setInterval(() => {
        const frame = `event: delta\ndata: {"n":${++i}}\n\n`
        if (buffered) held += frame
        else res.write(frame)
        if (i >= count) {
          clearInterval(t)
          res.end(`${held}event: done\ndata: {}\n\n`)
        }
      }, interval)
      req.on('close', () => clearInterval(t))
    })
    .listen(port, '127.0.0.1', () => console.log(`serving http://127.0.0.1:${port}/sse (add ?buffer=1 to simulate buffering)`))
} else {
  await probe()
}

// ---- probe -------------------------------------------------------------------------------------
async function probe() {
  if (!target) fail('usage: stream-probe <url> [GET|POST] [--requests N] [--concurrency C] [--count N] [--interval MS] [--format sse|ndjson] [--allow-production]')

  let url
  try {
    url = new URL(target)
  } catch {
    fail(`invalid URL: ${JSON.stringify(target.slice(0, 200))}`)
  }
  if (!['http:', 'https:'].includes(url.protocol)) fail(`only http and https URLs are supported (got ${url.protocol})`)
  if (/^DEV-HOST$/i.test(url.hostname)) fail('replace DEV-HOST with the dev site hostname')
  if (PRODUCTION_HOSTS.has(url.hostname.toLowerCase()) && !flags.allowProduction) {
    fail(`${url.hostname} is production. Chatbot tests run on the dev site; pass --allow-production only if you really mean it.`)
  }

  const method = methodArg.toUpperCase()
  if (!['GET', 'POST'].includes(method)) fail(`method must be GET or POST (got ${methodArg})`)
  const requests = intFlag(flags, 'requests', 1, 1, LIMITS.requests)
  const concurrency = Math.min(intFlag(flags, 'concurrency', 1, 1, LIMITS.concurrency), requests)
  const timeoutMs = intFlag(flags, 'timeout', 110_000, 1_000, 115_000)
  if (flags.count !== undefined) url.searchParams.set('count', String(intFlag(flags, 'count', 10, 1, 200)))
  if (flags.interval !== undefined) url.searchParams.set('intervalMs', String(intFlag(flags, 'interval', 500, 50, 5000)))
  if (flags.format !== undefined) {
    if (!['sse', 'ndjson'].includes(flags.format)) fail('--format must be sse or ndjson')
    url.searchParams.set('format', flags.format)
  }

  const secret = process.env.CHAT_PROBE_SECRET?.trim()
  const headers = { Accept: 'text/event-stream, application/x-ndjson', 'Content-Type': 'application/json' }
  if (secret) headers['x-probe-secret'] = secret

  console.log(`${method} ${url.origin}${url.pathname}${url.search}`)
  console.log(`requests ${requests}, concurrency ${concurrency}, timeout ${timeoutMs} ms, probe secret ${secret ? 'set' : 'NOT set'}\n`)

  const started = Date.now()
  const results = []
  let next = 0
  async function worker() {
    while (next < requests) {
      const n = ++next
      const r = await oneRequest(n, url, method, headers, timeoutMs)
      results.push(r)
      printRow(r)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  summarise(results, Date.now() - started, Boolean(secret))
}

async function oneRequest(n, url, method, headers, timeoutMs) {
  const t0 = performance.now()
  const r = { n, ok: false, status: null, ttfbMs: null, firstChunkMs: null, totalMs: null, pieces: 0, bytes: 0, verdict: null, error: null }
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? '{}' : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    })
    r.ttfbMs = Math.round(performance.now() - t0)
    r.status = res.status
    r.contentType = res.headers.get('content-type')?.split(';')[0] ?? '-'
    r.encoding = res.headers.get('content-encoding') ?? '-'
    r.cfCache = res.headers.get('cf-cache-status') ?? '-'
    const times = []
    if (res.body) {
      for await (const piece of res.body) {
        times.push(performance.now() - t0)
        r.bytes += piece.byteLength
      }
    }
    r.totalMs = Math.round(performance.now() - t0)
    r.pieces = times.length
    r.firstChunkMs = times.length ? Math.round(times[0]) : null
    if (res.status < 200 || res.status >= 300) {
      const state = res.headers.get('x-probe-state')
      const why =
        state === 'off'
          ? ' (probe off: the site has no CHAT_PROBE_SECRET — set it and restart)'
          : state === 'denied'
            ? ' (secret mismatch: the site has CHAT_PROBE_SECRET but it differs from yours)'
            : res.status === 404
              ? ' (route missing, or CHAT_PROBE_SECRET not set on the site / wrong secret)'
              : ''
      r.error = `HTTP ${res.status}${why}`
      return r
    }
    r.ok = true
    // Buffered = everything arrived in one piece, or the first piece came only at the very end.
    const span = r.totalMs - r.ttfbMs
    r.verdict = r.pieces <= 1 || (span > 500 && r.firstChunkMs > r.totalMs * 0.8) ? 'BUFFERED' : 'STREAMED'
  } catch (err) {
    r.totalMs = Math.round(performance.now() - t0)
    // undici wraps socket errors; IPv4 + IPv6 attempts arrive as an AggregateError in `cause.errors`.
    const code = err?.cause?.code ?? err?.cause?.errors?.[0]?.code ?? err?.name ?? 'ERROR'
    r.error =
      code === 'TimeoutError' ? 'timeout' : err?.cause?.message === 'bad port' ? 'port blocked by fetch (use a normal port)' : code === 'ENOTFOUND' ? 'host not found (DNS)' : code === 'ECONNREFUSED' ? 'connection refused' : `connection error (${code})`
  }
  return r
}

function printRow(r) {
  if (r.error) {
    console.log(`#${r.n}  FAIL  ${r.error}  after ${r.totalMs} ms`)
    return
  }
  console.log(
    `#${r.n}  ${r.status}  ${r.verdict}  ttfb ${r.ttfbMs} ms  first chunk ${r.firstChunkMs} ms  total ${r.totalMs} ms  ` +
      `${r.pieces} pieces / ${r.bytes} B  [${r.contentType}, encoding ${r.encoding}, cf-cache ${r.cfCache}]`,
  )
}

function stats(values) {
  const v = values.filter((x) => typeof x === 'number')
  if (!v.length) return '-'
  return `avg ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} / min ${Math.min(...v)} / max ${Math.max(...v)} ms`
}

function summarise(results, wallMs, secretSet) {
  const ok = results.filter((r) => r.ok)
  const failed = results.filter((r) => !r.ok)
  const buffered = ok.filter((r) => r.verdict === 'BUFFERED')
  console.log('\n---- summary')
  console.log(`successful ${ok.length}/${results.length}, failed ${failed.length}, streamed ${ok.length - buffered.length}, buffered ${buffered.length}`)
  console.log(`total latency   ${stats(ok.map((r) => r.totalMs))}`)
  console.log(`ttfb (headers)  ${stats(ok.map((r) => r.ttfbMs))}`)
  console.log(`first chunk     ${stats(ok.map((r) => r.firstChunkMs))}`)
  console.log(`throughput      ${(results.length / (wallMs / 1000)).toFixed(2)} req/s over ${wallMs} ms`)
  if (failed.some((r) => r.status === 404) && !secretSet) console.log('hint: CHAT_PROBE_SECRET is not set locally, so the route answers 404 by design.')
  const verdict = failed.length ? 'FAILED' : buffered.length ? 'BUFFERED' : 'STREAMED'
  console.log(`result: ${verdict}`)
  process.exitCode = verdict === 'STREAMED' ? 0 : 1
}
