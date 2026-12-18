import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {measureLighthouse} from '../../src/site/lighthouse'
import {openMeasureOrigin, withMeasureOrigin} from '../../src/site/measureOrigin'
import {measureSite, type PerfMeasure} from '../../src/site/perf'
import type {ServedSite, ServeVercelOptions} from '../../src/site/serve'

// The two measurement paths of ./site (measureSite, measureLighthouse) open their origin and browser in
// ./measureOrigin: an origin given is used as it is, a build is served for real and the server is gone afterwards,
// and a browser that fails to start or to close, or a server that fails to close, leaves nothing behind.
const root = fileURLToPath(new URL('../../', import.meta.url))
function build() {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'measure-origin-'))
  writeFileSync(join(dir, 'index.html'), 'home')
  return dir
}
async function reachable(origin: string) {
  try { await fetch(origin, {signal: AbortSignal.timeout(2000)}); return true } catch { return false }
}
const row = (page: string): PerfMeasure & {samples: unknown[]} => ({page, preset: 'none', runs: 1, fcp: 1, lcp: 1, mark: null, markName: null, marked: 0, tbt: 0, kb: 1, scriptKb: 0, requests: 1, samples: []})

/** A fake ./perf module that records what happens and fetches the page it is asked to measure. */
function fakePerf(options: {launch?: Error; close?: Error; fetchPages?: boolean} = {}) {
  const log = {launched: 0, closed: 0, origins: [] as string[], reached: [] as boolean[]}
  return {log, perf: {
    async launchBrowser() { log.launched++; if (options.launch) throw options.launch; return {fake: true} },
    async closeBrowser() { log.closed++; if (options.close) throw options.close },
    browserDebugPort: () => 9222,
    async measurePages(o: {origin: string; pages: string[]}) {
      log.origins.push(o.origin)
      if (options.fetchPages) log.reached.push((await fetch(new URL(o.pages[0], o.origin))).ok)
      return [row(o.pages[0])]
    },
  }}
}

describe('measureSite: origin and browser lifecycle', () => {
  test('an origin that is given is measured as it is: no server is started, and the browser is the caller\'s own to keep', async () => {
    const {log, perf} = fakePerf()
    const report = await measureSite({origin: 'http://127.0.0.1:9/base', pages: ['/', '/a'], perf, runs: 1})
    expect(log.origins).toEqual(['http://127.0.0.1:9/base', 'http://127.0.0.1:9/base'])
    expect(report.measures.map(m => m.page)).toEqual(['/', '/a'])
    expect([log.launched, log.closed]).toEqual([1, 1])
    // A browser passed in is used and never closed here.
    const own = fakePerf()
    await measureSite({origin: 'http://127.0.0.1:9', perf: own.perf, browser: {mine: true}, runs: 1})
    expect([own.log.launched, own.log.closed]).toEqual([0, 0])
  })
  test('a build is served for real while it is measured, and the server is gone afterwards', async () => {
    const dir = build()
    try {
      const {log, perf} = fakePerf({fetchPages: true})
      const report = await measureSite({dist: dir, pages: ['/'], perf, runs: 1})
      expect(report.ok).toBe(true)
      expect(log.reached).toEqual([true])
      expect(log.origins[0]).toMatch(/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/)
      expect(await reachable(log.origins[0])).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('neither dist nor origin is a TypeError before any browser starts', async () => {
    const {log, perf} = fakePerf()
    await expect(measureSite({perf})).rejects.toThrow(new TypeError('measureSite: pass dist or origin'))
    expect(log.launched).toBe(0)
  })
  test('a browser that fails to start leaves no server behind and its error is the one thrown', async () => {
    const dir = build()
    try {
      const seen: string[] = []
      const failure = new Error('no chromium here')
      const {log, perf} = fakePerf({launch: failure})
      await expect(measureSite({dist: dir, perf, runs: 1, onPage: r => seen.push(r.page)})).rejects.toBe(failure)
      expect(seen).toEqual([])
      expect([log.launched, log.closed]).toEqual([1, 0])
      // The server of the failed start is closed: the same build is served again without trouble.
      const again = fakePerf({fetchPages: true})
      await measureSite({dist: dir, perf: again.perf, runs: 1})
      expect(await reachable(again.log.origins[0])).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a browser that throws on close still lets the server close, and its error is thrown', async () => {
    const dir = build()
    try {
      const failure = new Error('close failed')
      const {log, perf} = fakePerf({close: failure, fetchPages: true})
      await expect(measureSite({dist: dir, perf, runs: 1})).rejects.toBe(failure)
      expect(await reachable(log.origins[0])).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a measurement that fails keeps its own error over a failing close, and both are still closed', async () => {
    const dir = build()
    try {
      const {log, perf} = fakePerf({close: new Error('close failed'), fetchPages: true})
      const failure = new Error('page crashed')
      const broken = {...perf, async measurePages(o: {origin: string; pages: string[]}) { log.origins.push(o.origin); throw failure }}
      await expect(measureSite({dist: dir, perf: broken as never, runs: 1})).rejects.toBe(failure)
      expect(log.closed).toBe(1)
      expect(await reachable(log.origins[0])).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('measureLighthouse: origin and browser lifecycle', () => {
  const lighthouse = async () => ({lhr: {categories: {performance: {score: 0.9}}, audits: {}}})
  test('an origin that is given is measured as it is, and a build is served for real and gone afterwards', async () => {
    const urls: string[] = []
    const {log, perf} = fakePerf()
    const given = await measureLighthouse({origin: 'http://127.0.0.1:9/', pages: ['/x'], runs: 1, perf: perf as never, lighthouse: async url => { urls.push(url); return lighthouse() }})
    expect(urls).toEqual(['http://127.0.0.1:9/x'])
    expect(given.ok).toBe(true)
    expect([log.launched, log.closed]).toEqual([1, 1])
    const dir = build()
    try {
      let served = ''
      const real = await measureLighthouse({dist: dir, runs: 1, perf: perf as never, lighthouse: async url => { served = new URL(url).origin; expect((await fetch(url)).ok).toBe(true); return lighthouse() }})
      expect(real.rows[0].scores.performance).toBe(0.9)
      expect(await reachable(served)).toBe(false)
      expect(log.closed).toBe(2)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a browser that fails to start or to close, or one without a debugging port, leaves no server behind', async () => {
    const dir = build()
    try {
      const origins: string[] = []
      const run = (perf: unknown) => measureLighthouse({dist: dir, runs: 1, perf: perf as never, lighthouse: async url => { origins.push(new URL(url).origin); return lighthouse() }})
      const start = new Error('launch failed')
      await expect(run(fakePerf({launch: start}).perf)).rejects.toBe(start)
      const end = new Error('close failed')
      await expect(run(fakePerf({close: end}).perf)).rejects.toBe(end)
      const noPort = fakePerf()
      await expect(run({...noPort.perf, browserDebugPort: () => undefined})).rejects.toThrow(/no debugging port/)
      expect(noPort.log.closed).toBe(1)
      // The close failure came after a real run: its server is gone as well.
      expect(origins.length).toBe(1)
      expect(await reachable(origins[0])).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('neither dist nor origin is a TypeError before any browser starts', async () => {
    const {log, perf} = fakePerf()
    await expect(measureLighthouse({perf: perf as never, lighthouse: async () => undefined})).rejects.toThrow(new TypeError('measureLighthouse: pass dist or origin'))
    expect(log.launched).toBe(0)
  })
})

describe('withMeasureOrigin', () => {
  const served = (log: string[], closeError?: Error): ((options: ServeVercelOptions) => Promise<ServedSite>) => async options => {
    log.push(`serve ${options.dir}`)
    return {origin: 'http://127.0.0.1:1', port: 1, async close() { log.push('server closed'); if (closeError) throw closeError }}
  }
  test('closes the browser before the server, and returns what the body returns', async () => {
    const log: string[] = []
    const value = await withMeasureOrigin('t', {dist: 'd', serve: served(log)}, {launch: async () => 'b', close: async b => { log.push(`browser ${b} closed`) }}, async (origin, browser) => `${origin} ${browser}`)
    expect(value).toBe('http://127.0.0.1:1 b')
    expect(log).toEqual(['serve d', 'browser b closed', 'server closed'])
  })
  test('a server that fails to close is the error when the measurement went well, and never hides the measurement\'s own', async () => {
    const closeError = new Error('server close failed')
    const log: string[] = []
    await expect(withMeasureOrigin('t', {dist: 'd', serve: served(log, closeError)}, {launch: async () => 1, close: async () => { log.push('browser closed') }}, async () => 'ok')).rejects.toBe(closeError)
    expect(log).toEqual(['serve d', 'browser closed', 'server closed'])
    const failure = new Error('body failed')
    await expect(withMeasureOrigin('t', {dist: 'd', serve: served([], closeError)}, {launch: async () => 1}, async () => { throw failure })).rejects.toBe(failure)
  })
  test('two closing failures are one AggregateError that names both', async () => {
    const error = await withMeasureOrigin('t', {dist: 'd', serve: served([], new Error('server close failed'))}, {launch: async () => 1, close: async () => { throw new Error('browser close failed') }}, async () => 'ok').catch(caught => caught)
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors.map((e: Error) => e.message)).toEqual(['browser close failed', 'server close failed'])
    expect(error.message).toBe('t: 2 things failed to close: browser close failed; server close failed')
  })
  test('a real server is closed when the browser fails to start', async () => {
    const dir = build()
    try {
      const {serveVercel} = await import('../../src/site/serve')
      let origin = ''
      const failure = new Error('no chromium here')
      await expect(withMeasureOrigin('t', {dist: dir, serve: async options => { const site = await serveVercel(options); origin = site.origin; expect(await reachable(origin)).toBe(true); return site }}, {launch: async () => { throw failure }}, async () => 1)).rejects.toBe(failure)
      expect(origin).not.toBe('')
      expect(await reachable(origin)).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a server that fails to start is the error and no browser is launched; a given origin has nothing to close', async () => {
    let launched = 0
    const failure = new Error('port busy')
    await expect(withMeasureOrigin('t', {dist: 'd', serve: async () => { throw failure }}, {launch: async () => ++launched}, async () => 1)).rejects.toBe(failure)
    expect(launched).toBe(0)
    const given = await openMeasureOrigin('t', {origin: 'http://x', dist: 'ignored', serve: async () => { throw new Error('not started') }})
    expect(given.origin).toBe('http://x')
    await given.close()
  })
})
