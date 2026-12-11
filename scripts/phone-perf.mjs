#!/usr/bin/env node
// Page loads on a simulated phone, the way Lighthouse's mobile preset sets the browser up, so that every site's numbers
// are taken alike: a 412 × 823 screen at 1.75×, the processor 4× slower, 150 ms round trips, 1.6 Mbit/s down and
// 750 kbit/s up, an empty cache, a new browser context for every run. Reports the median of N runs of FCP, LCP, the
// page's own first-frame mark (a `performance.mark`, `map-drawn` by default), blocking time and bytes.
//
//   npx orbcraft-phone-perf --url https://example.org --pages /,/map [--runs 5] [--mark map-drawn] [--preset mobile]
//   npx orbcraft-phone-perf --dist dist --pages /                     (serves the folder itself, .br/.gz beside files)
//   other flags: --json out.json  --browser path/to/chrome  --settle 1500  --timeout 60000  --close-timeout 10000
//   pages may be written without their slash (`--pages map,about`; `,` alone or `''` is the home page) and as
//   `--pages=/map`; under Git Bash, whose MSYS layer rewrites `/map` into `C:/Program Files/Git/map`, the rewritten
//   form is recognised and turned back (#134).
//
// A page that crashes, or a run that fails, is a failed sample (0.19.0, #121): it is recorded with its error, the
// browser is started again if it went with it, and the other runs and pages go on; the medians are of the runs that
// finished, `failed` counts the others, and the command exits 1 when any sample failed.
//
// Several sites measured at once (0.19.0): each run serves on a free port of its own (port 0) and starts a browser of
// its own (a new profile each time); a script that must end one ends it by the process id it was given
// (`browserPid(browser)`, `killProcessTree(pid)`), never by a command-line pattern, which would end other runs too.
//
// Node only. It drives Chromium through Playwright (`playwright-core`, `playwright` or `@playwright/test`, whichever the
// site has; the library adds no dependency) and the Chrome DevTools Protocol. The browser is Playwright's Chromium, or
// --browser / CHROME_PATH, or an installed Chrome or Edge. This is not Lighthouse: Lighthouse's default mobile run
// simulates the network from a fast load; this applies the throttling in the browser. `mobile-devtools` is the
// heavier throttling Lighthouse itself uses when it throttles in the browser (562.5 ms, 1.47 Mbit/s, 675 kbit/s), the
// profile of tools/perf/site.mjs. Compare numbers taken on one machine at rest.
//
// Closing (0.16.0, #93): on Windows, Chrome sometimes never answers the request to close, and the command then never
// ended. Every close (a context, the browser) now has a time limit (--close-timeout, default 10 s); past it the
// browser's whole process tree is ended (`taskkill /PID <pid> /T /F` on Windows, the children found with `pgrep -P` and
// then the process on other systems). A visit as a whole has a limit as well, and the command exits once it has
// written its results, whatever handles are left open. `killProcessTree` and `closeBrowser` are exported for scripts
// that run Lighthouse or Chrome themselves.
import {spawnSync} from 'node:child_process'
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

/** How long a close may take before the process tree is ended, milliseconds. */
export const CLOSE_TIMEOUT_MS = 10000

/** Resolves true when the promise settles within `ms`, false when the time runs out first (the promise is left to run). */
function within(promise, ms) {
  let timer
  return Promise.race([
    Promise.resolve(promise).then(() => true, () => true),
    new Promise(done => {timer = setTimeout(done, ms, false)}),
  ]).finally(() => clearTimeout(timer))
}
/** True while a process with this id runs. */
export function processAlive(pid) {
  try {process.kill(pid, 0); return true} catch (error) {return error?.code === 'EPERM'}
}
/**
 * Ends a process and every process it started, at once and without asking: `taskkill /PID <pid> /T /F` on Windows;
 * elsewhere the children (found with `pgrep -P`, depth first) and then the process, with SIGKILL. Returns true when
 * none of them runs afterwards. For a browser or a Lighthouse run that will not close.
 */
export function killProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (process.platform === 'win32') {
    // By its full path: a PATH too long for Windows to search (or one without System32) does not find `taskkill`.
    // Where it cannot run at all, the process itself is still ended (its children then live on).
    const root = process.env.SystemRoot ?? process.env.windir
    const taskkill = root ? join(root, 'System32', 'taskkill.exe') : 'taskkill'
    const run = spawnSync(taskkill, ['/PID', String(pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true, timeout: 15000})
    if (run.error && processAlive(pid)) {try {process.kill(pid, 'SIGKILL')} catch {}}
  } else {
    const tree = [], walk = parent => {
      const found = spawnSync('pgrep', ['-P', String(parent)], {encoding: 'utf8', timeout: 5000})
      for (const line of String(found.stdout ?? '').split('\n')) {
        const child = Number(line.trim())
        if (child > 0 && !tree.includes(child)) {walk(child); tree.push(child)}
      }
    }
    walk(pid)
    for (const each of [...tree, pid]) {try {process.kill(each, 'SIGKILL')} catch {}}
  }
  return !processAlive(pid)
}

/** The process of each browser that launchBrowser started, and how to close it as Playwright would. */
const launched = new WeakMap()
/**
 * Starts Chromium: the given executable, CHROME_PATH, Playwright's own, or an installed Chrome or Edge. The browser
 * runs as a Playwright browser server whose process id is known, and its `close()` is `closeBrowser`: it ends the
 * process tree when Chrome does not close within `closeTimeoutMs` (default 10 s).
 */
export async function launchBrowser(executablePath, {closeTimeoutMs = CLOSE_TIMEOUT_MS} = {}) {
  const {chromium} = await playwright()
  const tries = [executablePath, process.env.CHROME_PATH].filter(Boolean)
  if (!tries.length) tries.push(undefined, ...INSTALLED.filter(path => existsSync(path)))
  let last
  for (const path of tries) {
    let server
    try {
      server = await chromium.launchServer(path ? {executablePath: path} : {})
      const browser = await chromium.connect(server.wsEndpoint())
      const disconnect = browser.close.bind(browser)
      launched.set(browser, {pid: server.process()?.pid, close: async () => {await disconnect(); await server.close()}})
      browser.close = () => closeBrowser(browser, {timeoutMs: closeTimeoutMs}).then(() => {})
      return browser
    } catch (error) {
      last = error
      if (server) killProcessTree(server.process()?.pid)
    }
  }
  throw last ?? new Error('No Chromium found; pass --browser or set CHROME_PATH')
}
/**
 * Closes a browser within `timeoutMs` (default 10 s), and otherwise ends its process tree (`killProcessTree`). The
 * browser is one launchBrowser started, or any object with `close()` together with the `pid` of its process. Resolves
 * to {closed: whether it closed by itself, killed: whether its process tree had to be ended}.
 */
export async function closeBrowser(browser, {timeoutMs = CLOSE_TIMEOUT_MS, pid} = {}) {
  const own = launched.get(browser)
  const id = pid ?? own?.pid
  const closed = await within(own ? own.close() : browser.close(), timeoutMs)
  const killed = !closed && id !== undefined && processAlive(id) ? killProcessTree(id) : false
  return {closed, killed}
}

/** The process id of a browser that launchBrowser started (undefined for others): what to end, and only that. */
export function browserPid(browser) {
  return launched.get(browser)?.pid
}

/**
 * The page paths of a `--pages` value: split at `,` (and `;`, which MSYS writes between rewritten paths), each given
 * its leading `/` when written without, an empty one being the home page. A path that Git Bash's MSYS layer rewrote
 * (`/map` → `C:/Program Files/Git/map`) is turned back: the MSYS root is taken from EXEPATH (its `bin` stripped) or
 * found as a `Git`, `msys64`, `msys32` or `cygwin64` folder. Another drive path is an error that says so (#134).
 */
export function pagePaths(value, env = process.env) {
  const roots = []
  if (env.EXEPATH) roots.push(String(env.EXEPATH).replace(/\\/g, '/').replace(/\/+$/, '').replace(/\/(?:usr\/)?bin$/i, ''))
  if (env.MSYS_ROOT) roots.push(String(env.MSYS_ROOT).replace(/\\/g, '/').replace(/\/+$/, ''))
  return String(value).split(/[,;]/).map(raw => {
    let path = raw.trim().replace(/\\/g, '/')
    if (/^[A-Za-z]:\//.test(path)) {
      const root = roots.find(root => root && (path.toLowerCase().startsWith(root.toLowerCase() + '/') || path.toLowerCase() === root.toLowerCase()))
      const found = root ? path.slice(root.length) : /^[A-Za-z]:\/(?:.*?\/)?(?:Git|msys64|msys32|cygwin64)(\/.*)?$/i.exec(path)?.[1]
      if (found === undefined && !root) throw new Error(`orbcraft-phone-perf: page ${raw} is a Windows path; Git Bash rewrites /paths (write the pages without their slash, or set MSYS_NO_PATHCONV=1)`)
      path = found ?? ''
    }
    return path.startsWith('/') ? path : '/' + path
  })
}

/** Runs in the page before its scripts. */
function observe() {
  const seen = window.__phonePerf = {fcp: null, lcp: null, longTasks: []}
  const watch = (type, each) => {try {new PerformanceObserver(list => list.getEntries().forEach(each)).observe({type, buffered: true})} catch {}}
  watch('paint', entry => {if (entry.name === 'first-contentful-paint') seen.fcp = entry.startTime})
  watch('largest-contentful-paint', entry => {seen.lcp = entry.startTime})
  watch('longtask', entry => {seen.longTasks.push([entry.startTime, entry.duration])})
}

/**
 * One visit: a new context, throttled, with an empty cache. The visit as a whole may take twice `timeoutMs` and the
 * settling time; past that it rejects (the browser is then best closed with `closeBrowser`).
 */
export async function visit(browser, url, options = {}) {
  const timeout = options.timeoutMs ?? 60000
  let timer
  try {
    return await Promise.race([visitPage(browser, url, options), new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error(`orbcraft-phone-perf: ${url} took longer than ${2 * timeout + (options.settleMs ?? 1500)} ms`)), 2 * timeout + (options.settleMs ?? 1500))
    })])
  } finally {clearTimeout(timer)}
}
async function visitPage(browser, url, options) {
  const preset = typeof options.preset === 'object' ? options.preset : PRESETS[options.preset ?? 'mobile']
  if (!preset) throw new Error(`Unknown preset ${options.preset}`)
  const mark = options.mark === undefined ? 'map-drawn' : options.mark
  const context = await browser.newContext({viewport: preset.viewport, deviceScaleFactor: preset.deviceScaleFactor, isMobile: preset.isMobile, hasTouch: preset.hasTouch})
  let gone
  try {
    await context.addInitScript(observe)
    const page = await context.newPage()
    // A crashed page answers nothing more: every wait below would last its whole time limit (#121).
    let crashed
    const crash = new Promise((_, fail) => {crashed = fail})
    crash.catch(() => {})
    page.once('crash', () => crashed(new Error(`orbcraft-phone-perf: the page crashed (${url})`)))
    gone = () => crashed(new Error('orbcraft-phone-perf: the browser went away'))
    browser.on?.('disconnected', gone)
    return await Promise.race([measure(page, context, url, options, preset, mark), crash])
  } finally {
    if (gone) browser.off?.('disconnected', gone)
    // A context that does not close goes with the browser.
    await within(context.close(), options.closeTimeoutMs ?? CLOSE_TIMEOUT_MS)
  }
}
async function measure(page, context, url, options, preset, mark) {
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
}

/**
 * Visits every page `runs` times and reports the medians, page by page, with the runs themselves.
 * Options: origin, pages (paths), runs (default 5), mark (default 'map-drawn'; null for none), preset (a name of
 * PRESETS or an object of the same shape), settleMs, timeoutMs, browser (a launched one) or executablePath.
 */
export async function measurePages(options) {
  const runs = Math.max(1, options.runs ?? 5)
  const launch = () => launchBrowser(options.executablePath, {closeTimeoutMs: options.closeTimeoutMs})
  let browser = options.browser ?? await launch()
  const rows = []
  try {
    for (const path of options.pages ?? ['/']) {
      const url = new URL(path, options.origin).href
      const samples = []
      for (let run = 0; run < runs; run++) {
        // A failed run is a sample with its error; the rest go on (#121).
        try {samples.push(await visit(browser, url, options))} catch (error) {
          samples.push({error: String(error?.message ?? error).split('\n')[0]})
          options.onFailure?.({page: path, run, error})
          if (!options.browser && browser.isConnected?.() === false) {
            await browser.close().catch(() => {})
            browser = await launch()
          }
        }
      }
      const of = key => median(samples.map(s => s[key]))
      const round = (value, digits = 0) => value === null ? null : +value.toFixed(digits)
      rows.push({
        page: path, preset: typeof options.preset === 'string' ? options.preset : options.preset ? 'custom' : 'mobile', runs,
        fcp: round(of('fcp')), lcp: round(of('lcp')), mark: round(of('mark')), markName: options.mark === undefined ? 'map-drawn' : options.mark,
        marked: samples.filter(s => typeof s.mark === 'number').length, failed: samples.filter(s => s.error !== undefined).length, tbt: round(of('tbt')), kb: round(of('kb'), 1), scriptKb: round(of('scriptKb'), 1), requests: of('requests'), samples,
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
    const equals = argv[i].indexOf('=')
    if (argv[i].startsWith('--') && equals > 2) {out[argv[i].slice(2, equals)] = argv[i].slice(equals + 1); continue}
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
      origin: server ? server.origin : args.url, pages: pagePaths(args.pages ?? '/'), runs: Number(args.runs ?? 5),
      mark: args.mark === 'none' ? null : args.mark, preset: args.preset ?? 'mobile', executablePath: args.browser,
      settleMs: args.settle ? Number(args.settle) : undefined, timeoutMs: args.timeout ? Number(args.timeout) : undefined,
      closeTimeoutMs: args['close-timeout'] ? Number(args['close-timeout']) : undefined,
      onFailure: ({page, run, error}) => console.error(`${page} run ${run + 1}: ${String(error?.message ?? error).split('\n')[0]}`),
    })
    for (const {samples, ...row} of rows) console.log(JSON.stringify(row))
    if (rows.some(row => row.failed)) process.exitCode = 1
    if (args.json) (await import('node:fs')).writeFileSync(args.json, JSON.stringify(rows, null, 2) + '\n')
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    await within(server?.close(), 5000)
  }
  // Whatever a browser or a socket left open, the command ends here.
  process.exit(process.exitCode ?? 0)
}
