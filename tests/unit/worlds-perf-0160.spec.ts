import {afterAll, beforeAll, expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {PRESETS, launchBrowser, measurePages, median, serveStatic} from '../../scripts/phone-perf.mjs'

// 0.16.0 lib-worlds (docs/worlds-0160.md, #77): the shared phone measurement (`./perf`, bin orbcraft-phone-perf).
// The presets are Lighthouse's mobile numbers; the server serves a built site as a host does; a page with a 200 kB
// script and a first-frame mark is measured with and without throttling, and the throttled numbers follow from
// 1.6 Mbit/s and 150 ms round trips.
let dir: string, server: { origin: string; close(): Promise<void>; }
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orbcraft-phone-'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>t</title><h1>A map of the world</h1><canvas id=c width=300 height=300></canvas><script src="map.js"></script>')
  writeFileSync(join(dir, 'map.js'), `/*${'x'.repeat(200 * 1024)}*/requestAnimationFrame(() => {document.getElementById('c').getContext('2d').fillRect(0, 0, 300, 300); performance.mark('map-drawn')})`)
  writeFileSync(join(dir, 'page.txt'), 'plain')
  writeFileSync(join(dir, 'page.txt.gz'), gzipSync('compressed'))
  server = await serveStatic(dir)
})
afterAll(async () => {await server?.close(); rmSync(dir, {recursive: true, force: true})})

test('presets are Lighthouse\'s mobile throttling', () => {
  expect(PRESETS.mobile).toMatchObject({viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, cpu: 4, rttMs: 150, downKbps: 1638.4, upKbps: 750})
  expect(PRESETS['mobile-devtools']).toMatchObject({cpu: 4, rttMs: 562.5, downKbps: 1474.56, upKbps: 675})
  expect(median([5, 1, 3])).toBe(3)
  expect(median([4, 1, 3, 2])).toBe(2)
  expect(median([null, 7])).toBe(7)
  expect(median([])).toBeNull()
})

test('the server serves files, falls back to index.html for routes, sends .gz when asked and stays in its folder', async () => {
  const get = (path: string, headers = {}) => fetch(server.origin + path, {headers})
  expect(await (await get('/page.txt', {'accept-encoding': 'identity'})).text()).toBe('plain')
  const gz = await get('/page.txt', {'accept-encoding': 'gzip'})
  expect(gz.headers.get('content-encoding')).toBe('gzip')
  expect(await gz.text()).toBe('compressed')
  expect(await (await get('/some/route')).text()).toContain('<canvas')
  expect((await get('/missing.js')).status).toBe(404)
  expect((await get('/..%2f..%2fetc%2fpasswd')).status).toBe(403)
})

test('a page measured on the phone preset loads as slowly as its bytes and round trips say', async () => {
  let browser
  try {browser = await launchBrowser()} catch (error) {console.warn(`no Chromium, skipped: ${(error as Error).message}`); return}
  try {
    const [fast] = await measurePages({origin: server.origin, pages: ['/'], runs: 2, preset: 'none', settleMs: 200, browser})
    const [slow] = await measurePages({origin: server.origin, pages: ['/'], runs: 2, preset: 'mobile', settleMs: 200, browser})
    for (const row of [fast, slow]) {
      expect(row.marked).toBe(2)
      expect(row.markName).toBe('map-drawn')
      expect(row.scriptKb).toBeGreaterThan(200)
      expect(row.samples.length).toBe(2)
    }
    // 200 kB at 1.6 Mbit/s is about a second, plus round trips for the page and the script.
    expect(slow.mark).toBeGreaterThan(1000)
    expect(slow.mark).toBeGreaterThan(fast.mark! + 800)
    expect(slow.lcp).toBeGreaterThan(fast.lcp!)
  } finally {
    await browser.close()
  }
}, 120000)
