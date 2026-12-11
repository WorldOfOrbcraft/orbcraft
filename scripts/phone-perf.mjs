#!/usr/bin/env node
// Page loads on a simulated phone, the way Lighthouse's mobile preset sets the browser up, so that every site's numbers
// are taken alike: a 412 × 823 screen at 1.75×, the processor 4× slower, 150 ms round trips, 1.6 Mbit/s down and
// 750 kbit/s up, an empty cache, a new browser context for every run. Reports the median of N runs of FCP, LCP, the
// page's own first-frame mark (a `performance.mark`, `map-drawn` by default), blocking time and bytes.
//
//   npx orbcraft-phone-perf --url https://example.org --pages /,/map [--runs 5] [--mark map-drawn] [--preset mobile]
//   npx orbcraft-phone-perf --dist dist --pages /                     (serves the folder itself, .br/.gz beside files)
//   other flags: --json out.json  --browser path/to/chrome  --settle 1500  --timeout 60000
//
// Node only. It drives Chromium through Playwright (`playwright-core`, `playwright` or `@playwright/test`, whichever the
// site has; the library adds no dependency) and the Chrome DevTools Protocol. The browser is Playwright's Chromium, or
// --browser / CHROME_PATH, or an installed Chrome or Edge. This is not Lighthouse: Lighthouse's default mobile run
// simulates the network from a fast load; this applies the throttling in the browser. `mobile-devtools` is the
// heavier throttling Lighthouse itself uses when it throttles in the browser (562.5 ms, 1.47 Mbit/s, 675 kbit/s), the
// profile of tools/perf/site.mjs. Compare numbers taken on one machine at rest.
import {createReadStream, existsSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join, normalize, resolve, sep} from 'node:path'
import {pathToFileURL} from 'node:url'

/** Throttling and screen of each preset. Throughputs are in kbit/s of 1,024 bits, as Lighthouse states them. */
export const PRESETS = {
  mobile: {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 4, rttMs: 150, downKbps: 1.6 * 1024, upKbps: 750},
  'mobile-devtools': {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 4, rttMs: 562.5, downKbps: 1474.56, upKbps: 675},
  desktop: {viewport: {width: 1350, height: 940}, deviceScaleFactor: 1, isMobile: false, hasTouch: false, cpu: 1, rttMs: 40, downKbps: 10 * 1024, upKbps: 10 * 1024},
  none: {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 1, rttMs: 0, downKbps: 0, upKbps: 0},
}

/** The middle value (the lower of the two middle ones for an even count); null without values. */
export function median(values) {
  const list = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b)
  return list.length ? list[(list.length - 1) >> 1] : null
}

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.pbf': 'application/x-protobuf', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon'}

/**
 * Serves a built site from a folder on 127.0.0.1: a path without an extension falls back to `path.html`,
 * `path/index.html` and then the root `index.html`; a file with `.br` or `.gz` beside it is sent compressed when the
 * browser accepts that. Resolves to {origin, close()}.
 */
export function serveStatic(dir, {port = 0} = {}) {
  const root = resolve(dir)
  const server = createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, 'http://x').pathname)
    let file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) {response.writeHead(403).end(); return}
    const isFile = f => existsSync(f) && statSync(f).isFile()
    if (!isFile(file)) {
      const candidates = extname(path) ? [] : [file + '.html', join(file, 'index.html'), join(root, 'index.html')]
      file = candidates.find(isFile)
      if (!file) {response.writeHead(404).end(); return}
    }
    const accepts = String(request.headers['accept-encoding'] ?? '')
    const headers = {'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', vary: 'accept-encoding'}
    let body = file
    if (/\bbr\b/.test(accepts) && isFile(file + '.br')) {body = file + '.br'; headers['content-encoding'] = 'br'}
    else if (/\bgzip\b/.test(accepts) && isFile(file + '.gz')) {body = file + '.gz'; headers['content-encoding'] = 'gzip'}
    headers['content-length'] = statSync(body).size
    response.writeHead(200, headers)
    if (request.method === 'HEAD') response.end(); else createReadStream(body).pipe(response)
  })
  return new Promise((done, failed) => {
    server.once('error', failed)
    server.listen(port, '127.0.0.1', () => done({origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(end => server.close(() => end()))}))
  })
}

async function playwright() {
  for (const name of ['playwright-core', 'playwright', '@playwright/test']) {
    try {const module = await import(name); if (module.chromium) return module} catch {}
  }
  throw new Error('orbcraft-phone-perf needs playwright-core, playwright or @playwright/test installed')
}
const INSTALLED = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']

/** Starts Chromium: the given executable, CHROME_PATH, Playwright's own, or an installed Chrome or Edge. */
export async function launchBrowser(executablePath) {
  const {chromium} = await playwright()
  const tries = [executablePath, process.env.CHROME_PATH].filter(Boolean)
  if (!tries.length) tries.push(undefined, ...INSTALLED.filter(path => existsSync(path)))
  let last
  for (const path of tries) {
    try {return await chromium.launch(path ? {executablePath: path} : {})} catch (error) {last = error}
  }
  throw last ?? new Error('No Chromium found; pass --browser or set CHROME_PATH')
}

/** Runs in the page before its scripts. */
function observe() {
  const seen = window.__phonePerf = {fcp: null, lcp: null, longTasks: []}
  const watch = (type, each) => {try {new PerformanceObserver(list => list.getEntries().forEach(each)).observe({type, buffered: true})} catch {}}
  watch('paint', entry => {if (entry.name === 'first-contentful-paint') seen.fcp = entry.startTime})
  watch('largest-contentful-paint', entry => {seen.lcp = entry.startTime})
  watch('longtask', entry => {seen.longTasks.push([entry.startTime, entry.duration])})
}

/** One visit: a new context, throttled, with an empty cache. */
export async function visit(browser, url, options = {}) {
  const preset = typeof options.preset === 'object' ? options.preset : PRESETS[options.preset ?? 'mobile']
  if (!preset) throw new Error(`Unknown preset ${options.preset}`)
  const mark = options.mark === undefined ? 'map-drawn' : options.mark
  const context = await browser.newContext({viewport: preset.viewport, deviceScaleFactor: preset.deviceScaleFactor, isMobile: preset.isMobile, hasTouch: preset.hasTouch})
  try {
    await context.addInitScript(observe)
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', {cacheDisabled: true})
    if (preset.rttMs || preset.downKbps) {
      await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: preset.rttMs,
        downloadThroughput: preset.downKbps ? preset.downKbps * 1024 / 8 : -1, uploadThroughput: preset.upKbps ? preset.upKbps * 1024 / 8 : -1})
    }
    if (preset.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate: preset.cpu})
    const kinds = new Map()
    let bytes = 0, scriptBytes = 0, requests = 0
    cdp.on('Network.responseReceived', event => {kinds.set(event.requestId, event.type)})
    cdp.on('Network.loadingFinished', event => {
      requests++
      bytes += event.encodedDataLength
      if (kinds.get(event.requestId) === 'Script') scriptBytes += event.encodedDataLength
    })
    const timeout = options.timeoutMs ?? 60000
    await page.goto(url, {waitUntil: 'load', timeout})
    let markAt = null
    if (mark) {
      try {
        await page.waitForFunction(name => performance.getEntriesByName(name, 'mark').length > 0, mark, {timeout})
        markAt = await page.evaluate(name => performance.getEntriesByName(name, 'mark')[0].startTime, mark)
      } catch {}
    }
    await page.waitForTimeout(options.settleMs ?? 1500)
    const seen = await page.evaluate(() => window.__phonePerf)
    let tbt = 0
    for (const [start, duration] of seen.longTasks) {
      const from = Math.max(start, seen.fcp ?? 0)
      if (start + duration - from > 50) tbt += start + duration - from - 50
    }
    return {fcp: seen.fcp, lcp: seen.lcp, mark: markAt, tbt, kb: bytes / 1024, scriptKb: scriptBytes / 1024, requests}
  } finally {
    await context.close()
  }
}

/**
 * Visits every page `runs` times and reports the medians, page by page, with the runs themselves.
 * Options: origin, pages (paths), runs (default 5), mark (default 'map-drawn'; null for none), preset (a name of
 * PRESETS or an object of the same shape), settleMs, timeoutMs, browser (a launched one) or executablePath.
 */
export async function measurePages(options) {
  const runs = Math.max(1, options.runs ?? 5)
  const browser = options.browser ?? await launchBrowser(options.executablePath)
  const rows = []
  try {
    for (const path of options.pages ?? ['/']) {
      const url = new URL(path, options.origin).href
      const samples = []
      for (let run = 0; run < runs; run++) samples.push(await visit(browser, url, options))
      const of = key => median(samples.map(s => s[key]))
      const round = (value, digits = 0) => value === null ? null : +value.toFixed(digits)
      rows.push({
        page: path, preset: typeof options.preset === 'string' ? options.preset : options.preset ? 'custom' : 'mobile', runs,
        fcp: round(of('fcp')), lcp: round(of('lcp')), mark: round(of('mark')), markName: options.mark === undefined ? 'map-drawn' : options.mark,
        marked: samples.filter(s => s.mark !== null).length, tbt: round(of('tbt')), kb: round(of('kb'), 1), scriptKb: round(of('scriptKb'), 1), requests: of('requests'), samples,
      })
    }
  } finally {
    if (!options.browser) await browser.close()
  }
  return rows
}

function parse(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--') || i + 1 >= argv.length) throw new Error(`Unexpected argument ${argv[i]}`)
    out[argv[i].slice(2)] = argv[++i]
  }
  if (!out.url === !out.dist) throw new Error('Usage: orbcraft-phone-perf (--url <origin> | --dist <folder>) [--pages /,/map] [--runs 5] [--mark map-drawn] [--preset mobile] [--json out.json]')
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parse(process.argv.slice(2))
  const server = args.dist ? await serveStatic(args.dist) : null
  try {
    const rows = await measurePages({
      origin: server ? server.origin : args.url, pages: (args.pages ?? '/').split(','), runs: Number(args.runs ?? 5),
      mark: args.mark === 'none' ? null : args.mark, preset: args.preset ?? 'mobile', executablePath: args.browser,
      settleMs: args.settle ? Number(args.settle) : undefined, timeoutMs: args.timeout ? Number(args.timeout) : undefined,
    })
    for (const {samples, ...row} of rows) console.log(JSON.stringify(row))
    if (args.json) (await import('node:fs')).writeFileSync(args.json, JSON.stringify(rows, null, 2) + '\n')
  } finally {
    await server?.close()
  }
}
