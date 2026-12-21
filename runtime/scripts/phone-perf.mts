#!/usr/bin/env node
// Page loads on a simulated phone, the way Lighthouse's mobile preset sets the browser up, so that every site's numbers
// are taken alike: a 412 × 823 screen at 1.75×, the processor 4× slower, 150 ms round trips, 1.6 Mbit/s down and
// 750 kbit/s up, an empty cache, a new browser context for every run. Reports the median of N runs of FCP, LCP, the
// page's own first-frame mark (a `performance.mark`, `map-drawn` by default), blocking time and bytes.
//
//   npx orbcraft-phone-perf --url https://example.org --pages /,/map [--runs 5] [--mark map-drawn] [--preset mobile]
//   npx orbcraft-phone-perf --dist dist --pages /                     (serves the build; see "Serving" below)
//   npx orbcraft-phone-perf --site [site.config.mjs] --pages /        (serves the site's build as its configuration says)
//   other flags: --json out.json  --browser path/to/chrome  --settle 1500  --timeout 60000  --close-timeout 10000
//   --vercel path/vercel.json  --serve static|vercel|site  --interact default|steps.json|'[{"kind":"wheel","deltaY":-120}]'
//   --map canvas  --stages stages.json|'[{"name":"close-up","until":{"selector":".map[data-detail=close]"}}]'  --compress [3]  --help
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
// Serving (0.20.0, #157): `--site` reads site.config.mjs (./site's loadSiteConfig) and serves its build as deployed
// (`siteServeConfig`: vercel.json, or the configuration's rules when not deployed); `--vercel` applies that vercel.json
// to `--dist`. `--dist` alone looks beside the folder for a site.config.* whose build it is, then a vercel.json, and
// serves by it; otherwise it serves the folder itself: files with `.br`/`.gz` copies beside them compressed, and the
// layout of precompressAssets (`assets-br/`, `assets-identity/` for `/assets/…`) by the Brotli copy to a browser that
// accepts Brotli. `--serve static|vercel|site` chooses instead of looking. The way chosen is printed to stderr.
// 0.25.0: `--compress [quality]` compresses on the fly what the build does not store compressed (Brotli 3 is what
// Vercel's CDN sends; a precompressed copy is still sent as stored), as `orbcraft-site perf --compress` does.
//
// Steps by page (0.27.0): `--interact`, and the `--site` configuration's `perf.interactions`, may give each page its own steps:
// `{"/": {"map": "canvas", "steps": [...]}, "/entries/*": false}` (keys are page paths or patterns with `*`; `false`, or no
// matching key, for a page without a map; ./perf/steps `interactionsFor`). Without such keys every page takes the same steps.
//
// Stages (0.25.0): `--stages` (or `measurePages({stages})`) times moments of the site's own after the mark: from the
// navigation (or a `from` mark) to `until`, a mark, a visible selector or a fetched resource (./perf/steps
// `measureStages`). Each row gets `stages: {name: {ms, reached}}`, the median over the runs that reached it. A step of
// `--interact` may carry `until` too: its timing then runs to that stage (`untilMs` from the end of its input).
//
// Interactions (0.20.0, #163): `--interact` (or `measurePages({interactions})`) times steps on each page after its mark
// and settling — a tap, a drag, a wheel turn, a `<select>` choice, a key, a click; the descriptions of ./perf/steps,
// which the smoke test's mapInteraction also takes — from each input to the end of the next painted frame, under the
// preset's throttling. Each row gets `interactions`: per step the median over runs of the latency p95 and max, the
// frame gap p95 and the blocking time. `default` is a tap in the middle, a drag and a wheel turn on `--map` (canvas).
//
// Node only. It drives Chromium through Playwright (`playwright-core`, `playwright` or `@playwright/test`, whichever the
// site has; the library adds no dependency) and the Chrome DevTools Protocol. The browser is Playwright's Chromium, or
// --browser / CHROME_PATH, or an installed Chrome or Edge. This is not Lighthouse: Lighthouse's default mobile run
// simulates the network from a fast load; this applies the throttling in the browser. `mobile-devtools` is the
// heavier throttling Lighthouse itself uses when it throttles in the browser (562.5 ms, 1.47 Mbit/s, 675 kbit/s), the
// profile of tools/perf/site.ts. Compare numbers taken on one machine at rest.
//
// Closing (0.16.0, #93): on Windows, Chrome sometimes never answers the request to close, and the command then never
// ended. Every close (a context, the browser) now has a time limit (--close-timeout, default 10 s); past it the
// browser's whole process tree is ended (`taskkill /PID <pid> /T /F` on Windows, the children found with `pgrep -P` and
// then the process on other systems). A visit as a whole has a limit as well, and the command exits once it has
// written its results, whatever handles are left open. `killProcessTree` and `closeBrowser` are exported for scripts
// that run Lighthouse or Chrome themselves.
import {spawnSync} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

/** Throttling and screen of each preset. Throughputs are in kbit/s of 1,024 bits, as Lighthouse states them. */
import type * as API from '../../scripts/phone-perf.mjs'
import type {Browser, BrowserContext, BrowserServer, Page} from 'playwright'

type Observation = {fcp: number | null; lcp: number | null; cls: number; longTasks: [number, number][]}
declare global {interface Window {__phonePerf: Observation}}
type Sample = API.Visit | (Partial<API.Visit> & {error: string})
type BuildOptions = Parameters<typeof API.serveBuild>[0]
export const PRESETS = {
  mobile: {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 4, rttMs: 150, downKbps: 1.6 * 1024, upKbps: 750},
  'mobile-devtools': {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 4, rttMs: 562.5, downKbps: 1474.56, upKbps: 675},
  desktop: {viewport: {width: 1350, height: 940}, deviceScaleFactor: 1, isMobile: false, hasTouch: false, cpu: 1, rttMs: 40, downKbps: 10 * 1024, upKbps: 10 * 1024},
  none: {viewport: {width: 412, height: 823}, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true, cpu: 1, rttMs: 0, downKbps: 0, upKbps: 0},
}

// 0.23.0 (audit group 17): median and blocking time are ./perf/steps's (src/perf/stats), loaded from the built package.
type Stats = {median(values: Iterable<number | null | undefined>): number | null; blockingTime(tasks: Iterable<number | readonly [number, number]>, options?: {from?: number; threshold?: number}): number}
const stats: Stats | null = await import(new URL('../dist/perf-steps.js', import.meta.url).href).catch(() => null)
const built = <T,>(module: T | null, name: string): T => {
  if (!module) throw new Error(`orbcraft-phone-perf: ${name} needs the built package (dist/) beside this script`)
  return module
}

/** The middle value (the lower of the two middle ones for an even count); null without values. An alias of ./perf/steps `median`. */
export function median(values: readonly (number | null | undefined)[]) {
  return built(stats, 'median').median(values)
}

// 0.23.0 (audit groups 15, 16): the server and the precompressed layout are the library's (./site serveStatic,
// ./bundler findPrecompressed), loaded from the built package beside this script; one content-type table for every
// local server. 0.25.0: the deprecated `precompressedCopy` alias is gone (./bundler `findPrecompressed`).

/**
 * Serves a built site from a folder on 127.0.0.1 (./site `serveStatic`): a path without an extension falls back to
 * `path.html`, `path/index.html` and then the root `index.html`; a file with `.br` or `.gz` beside it is sent
 * compressed when the browser accepts that; the precompressAssets layout is served by its Brotli copy to a browser
 * that accepts Brotli. Resolves to {origin, close()}.
 */
export async function serveStatic(dir: string, {port = 0, compress}: {port?: number; compress?: API.ServeCompress} = {}): ReturnType<typeof API.serveStatic> {
  return (await loadSite()).serveStatic(dir, {port, ...(compress === undefined ? {} : {compress})})
}

const CONFIG_FILES = ['site.config.mjs', 'site.config.js', ...(process.versions.bun ? ['site.config.ts'] : [])]
/** ./site from the built package beside this script (only `--site`, `--vercel` and their automatic choice need it). */
const loadSite = () => import(new URL('../dist/site.js', import.meta.url).href)

/**
 * Serves a build for measuring (0.20.0, #157) and says how: `site` (a site.config's build, as deployed), `vercel` (a
 * vercel.json applied to `dist`) or `static` (serveStatic). With neither `site` nor `vercel` nor `serve`, looks beside
 * `dist` for a site.config.* whose output it is, then a vercel.json whose outputDirectory it is. Resolves to
 * {origin, close(), how, dir, config?}.
 */
export async function serveBuild(options: BuildOptions = {}): ReturnType<typeof API.serveBuild> {
  let {dist, site, vercel, serve} = options
  // 0.25.0: on-the-fly compression for what the build does not store compressed (./site ServeCommonOptions.compress).
  const compress = options.compress === undefined ? {} : {compress: options.compress}
  const fs = await import('node:fs')
  if (!serve && !site && !vercel && dist) {
    const dir = resolve(dist), parent = resolve(dir, '..')
    const config = CONFIG_FILES.map(file => join(parent, file)).find(file => existsSync(file))
    if (config) {
      const loaded = await (await loadSite()).loadSiteConfig(config)
      if (resolve(loaded.root, (loaded.vercel && loaded.vercel.outputDirectory) || 'dist') === dir) {site = config; serve = 'site'}
    }
    if (!serve && existsSync(join(parent, 'vercel.json'))) {
      const json = JSON.parse(fs.readFileSync(join(parent, 'vercel.json'), 'utf8'))
      if (resolve(parent, json.outputDirectory ?? 'dist') === dir) {vercel = join(parent, 'vercel.json'); serve = 'vercel'}
    }
    serve ??= 'static'
  }
  serve ??= site ? 'site' : vercel ? 'vercel' : 'static'
  if (serve === 'site') {
    const kit = await loadSite()
    const config = await kit.loadSiteConfig(site === true ? undefined : site)
    const dir = kit.siteOutputDir(config)
    const served = await kit.serveVercel({...compress, dir, config: kit.siteServeConfig(config) ?? undefined, port: options.port ?? 0})
    return {...served, how: 'site', dir, config: config.configFile}
  }
  if (!dist) throw new Error('orbcraft-phone-perf: pass --dist with --serve static or --vercel')
  if (serve === 'vercel') {
    const kit = await loadSite()
    const file = typeof vercel === 'string' ? vercel : join(resolve(dist), '..', 'vercel.json')
    const served = await kit.serveVercel({...compress, dir: resolve(dist), config: JSON.parse(fs.readFileSync(file, 'utf8')), port: options.port ?? 0})
    return {...served, how: 'vercel', dir: resolve(dist), config: file}
  }
  if (serve !== 'static') throw new Error(`orbcraft-phone-perf: --serve ${serve} is not static, vercel or site`)
  return {...await serveStatic(dist, {...compress, port: options.port}), how: 'static', dir: resolve(dist)}
}

async function playwright(): Promise<Pick<typeof import('playwright'), 'chromium'>> {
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
function within(promise: Promise<unknown> | undefined, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    Promise.resolve(promise).then(() => true, () => true),
    new Promise<boolean>(done => {timer = setTimeout(done, ms, false)}),
  ]).finally(() => clearTimeout(timer))
}
/** True while a process with this id runs. */
export function processAlive(pid: number) {
  // kill(0) also succeeds for exited Linux children awaiting waitpid.
  if (process.platform === 'linux' && pid > 0) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      if (stat[stat.lastIndexOf(')') + 2] === 'Z') return false
    } catch { /* Fall back to signal 0 on systems without procfs. */ }
  }
  try {process.kill(pid, 0); return true} catch (error) {return (error as NodeJS.ErrnoException)?.code === 'EPERM'}
}
/**
 * Ends a process and every process it started, at once and without asking: `taskkill /PID <pid> /T /F` on Windows;
 * elsewhere the children (found with `pgrep -P`, depth first) and then the process, with SIGKILL. Returns true when
 * none of them runs afterwards. For a browser or a Lighthouse run that will not close.
 */
export function killProcessTree(pid: number | undefined) {
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) return false
  if (process.platform === 'win32') {
    // By its full path: a PATH too long for Windows to search (or one without System32) does not find `taskkill`.
    // Where it cannot run at all, the process itself is still ended (its children then live on).
    const root = process.env.SystemRoot ?? process.env.windir
    const taskkill = root ? join(root, 'System32', 'taskkill.exe') : 'taskkill'
    const run = spawnSync(taskkill, ['/PID', String(pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true, timeout: 15000})
    if (run.error && processAlive(pid)) {try {process.kill(pid, 'SIGKILL')} catch {}}
  } else {
    const tree: number[] = [], walk = (parent: number) => {
      const found = spawnSync('pgrep', ['-P', String(parent)], {encoding: 'utf8', timeout: 5000})
      for (const line of String(found.stdout ?? '').split('\n')) {
        const child = Number(line.trim())
        if (child > 0 && !tree.includes(child)) {walk(child); tree.push(child)}
      }
    }
    walk(pid)
    tree.push(pid)
    for (const each of tree) {try {process.kill(each, 'SIGKILL')} catch {}}
    // Delivery is asynchronous. Give the kernel a bounded grace period on this last-resort path.
    if (process.platform === 'linux') {
      const wait = new Int32Array(new SharedArrayBuffer(4))
      for (let i = 0; i < 50 && tree.some(processAlive); i++) Atomics.wait(wait, 0, 0, 5)
      return !tree.some(processAlive)
    }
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
export async function launchBrowser(executablePath?: string, {closeTimeoutMs = CLOSE_TIMEOUT_MS, debugPort = false}: {closeTimeoutMs?: number; /** 0.26.0: also open Chrome's remote debugging port (a free one that browsers accept), for Lighthouse: `browserDebugPort(browser)`. */ debugPort?: boolean} = {}): Promise<Browser> {
  const port = debugPort ? await (await loadSite()).freePort() : undefined
  const {chromium} = await playwright()
  const tries = [executablePath, process.env.CHROME_PATH].filter(Boolean)
  if (!tries.length) tries.push(undefined, ...INSTALLED.filter(path => existsSync(path)))
  let last
  for (const path of tries) {
    let server: BrowserServer | undefined
    try {
      server = await chromium.launchServer({...path ? {executablePath: path} : {}, ...port ? {args: [`--remote-debugging-port=${port}`]} : {}})
      const browser = await chromium.connect(server.wsEndpoint())
      const disconnect = browser.close.bind(browser)
      launched.set(browser, {pid: server.process()?.pid, port, close: async () => {await disconnect(); await server!.close()}})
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
export async function closeBrowser(browser: {close(): Promise<unknown>}, {timeoutMs = CLOSE_TIMEOUT_MS, pid}: {timeoutMs?: number; pid?: number} = {}) {
  const own = launched.get(browser)
  const id = pid ?? own?.pid
  const closed = await within(own ? own.close() : browser.close(), timeoutMs)
  const killed = !closed && id !== undefined && processAlive(id) ? killProcessTree(id) : false
  return {closed, killed}
}

/** 0.26.0: the remote debugging port of a browser that `launchBrowser({debugPort: true})` started, else undefined. */
export function browserDebugPort(browser: unknown): number | undefined {
  return typeof browser === 'object' && browser ? launched.get(browser)?.port : undefined
}

/** The process id of a browser that launchBrowser started (undefined for others): what to end, and only that. */
export function browserPid(browser: unknown) {
  return typeof browser === 'object' && browser ? launched.get(browser)?.pid : undefined
}

/**
 * The page paths of a `--pages` value: split at `,` (and `;`, which MSYS writes between rewritten paths), each given
 * its leading `/` when written without, an empty one being the home page. A path that Git Bash's MSYS layer rewrote
 * (`/map` → `C:/Program Files/Git/map`) is turned back: the MSYS root is taken from EXEPATH (its `bin` stripped) or
 * found as a `Git`, `msys64`, `msys32` or `cygwin64` folder. Another drive path is an error that says so (#134).
 */
export function pagePaths(value: string, env: NodeJS.ProcessEnv = process.env) {
  const roots: string[] = []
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
  const seen: Observation = {fcp: null, lcp: null, cls: 0, longTasks: []}
  window.__phonePerf = seen
  const watch = (type: string, each: (entry: PerformanceEntry) => void) => {try {new PerformanceObserver(list => list.getEntries().forEach(each)).observe({type, buffered: true})} catch {}}
  watch('paint', entry => {if (entry.name === 'first-contentful-paint') seen.fcp = entry.startTime})
  watch('largest-contentful-paint', entry => {seen.lcp = entry.startTime})
  watch('longtask', entry => {seen.longTasks.push([entry.startTime, entry.duration])})
  // 0.23.0: cumulative layout shift, the largest session window (shifts less than 1 s apart, at most 5 s long), as
  // tools/perf/site.ts measured it.
  let windowValue = 0, windowStart = 0, windowLast = 0
  watch('layout-shift', entry => {
    const shift = entry as PerformanceEntry & {hadRecentInput: boolean; value: number}
    if (shift.hadRecentInput) return
    if (windowValue && shift.startTime - windowLast < 1000 && shift.startTime - windowStart < 5000) windowValue += shift.value
    else {windowValue = shift.value; windowStart = shift.startTime}
    windowLast = shift.startTime
    if (windowValue > seen.cls) seen.cls = windowValue
  })
}

/**
 * One visit: a new context, throttled, with an empty cache. The visit as a whole may take twice `timeoutMs` and the
 * settling time; past that it rejects (the browser is then best closed with `closeBrowser`).
 */
export async function visit(browser: Browser, url: string, options: API.VisitOptions = {}): Promise<API.Visit> {
  const timeout = options.timeoutMs ?? 60000
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([visitPage(browser, url, options), new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Error(`orbcraft-phone-perf: ${url} took longer than ${2 * timeout + (options.settleMs ?? 1500)} ms`)), 2 * timeout + (options.settleMs ?? 1500))
    })])
  } finally {clearTimeout(timer)}
}
async function visitPage(browser: Browser, url: string, options: API.VisitOptions) {
  const preset = typeof options.preset === 'object' ? options.preset : PRESETS[options.preset ?? 'mobile']
  if (!preset) throw new Error(`Unknown preset ${options.preset}`)
  const mark = options.mark === undefined ? 'map-drawn' : options.mark
  const context = await browser.newContext({viewport: preset.viewport, deviceScaleFactor: preset.deviceScaleFactor, isMobile: preset.isMobile, hasTouch: preset.hasTouch})
  let gone
  try {
    await context.addInitScript(observe)
    const page = await context.newPage()
    // A crashed page answers nothing more: every wait below would last its whole time limit (#121).
    let crashed!: (error: Error) => void
    const crash = new Promise<never>((_, fail) => {crashed = fail})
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
async function measure(page: Page, context: BrowserContext, url: string, options: API.VisitOptions, preset: API.PhonePreset, mark: string | null) {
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
    // 0.25.0: the site's own stages (./perf/steps measureStages), after the mark and before the settling.
    const steps = options.interactions || options.stages?.length ? await import(new URL('../dist/perf-steps.js', import.meta.url).href) : null
    const stages = options.stages?.length ? Object.fromEntries((await steps.measureStages(page, options.stages) as {name: string; ms: number | null}[]).map(stage => [stage.name, stage.ms])) : undefined
    await page.waitForTimeout(options.settleMs ?? 1500)
    const seen = await page.evaluate(() => window.__phonePerf)
    let interactions
    // 0.27.0: `options.interactions` is already this page's steps (measurePages resolves a by-page configuration).
    if (options.interactions) {
      const spec = options.interactions === true ? {} : Array.isArray(options.interactions) ? {steps: options.interactions} : options.interactions
      interactions = await steps.measureInteractions(page, spec)
    }
    const tbt = built(stats, 'blocking time').blockingTime(seen.longTasks, {from: seen.fcp ?? 0})
    return {fcp: seen.fcp, lcp: seen.lcp, cls: seen.cls, mark: markAt, tbt, kb: bytes / 1024, scriptKb: scriptBytes / 1024, requests, ...(stages ? {stages} : {}), ...(interactions ? {interactions} : {})}
}

/**
 * Visits every page `runs` times and reports the medians, page by page, with the runs themselves.
 * Options: origin, pages (paths), runs (default 5), mark (default 'map-drawn'; null for none), preset (a name of
 * PRESETS or an object of the same shape), settleMs, timeoutMs, browser (a launched one) or executablePath.
 */
export async function measurePages(options: Omit<Parameters<typeof API.measurePages>[0], 'browser'> & {browser?: Browser}) {
  const runs = Math.max(1, options.runs ?? 5)
  const launch = () => launchBrowser(options.executablePath, {closeTimeoutMs: options.closeTimeoutMs})
  let browser = options.browser ?? await launch()
  const rows = []
  try {
    // 0.27.0: with steps by page (./perf/steps `interactionsFor`), each page takes its own; one that matches none times no steps.
    const stepsOf = options.interactions ? (await import(new URL('../dist/perf-steps.js', import.meta.url).href)).interactionsFor : null
    for (const path of options.pages ?? ['/']) {
      const url = new URL(path, options.origin).href
      const own = stepsOf ? stepsOf(options.interactions, path) ?? undefined : undefined
      const visitOptions = stepsOf ? {...options, interactions: own} : options
      const samples: Sample[] = []
      for (let run = 0; run < runs; run++) {
        // A failed run is a sample with its error; the rest go on (#121).
        try {samples.push(await visit(browser, url, visitOptions))} catch (error) {
          samples.push({error: String(error instanceof Error ? error.message : error).split('\n')[0]})
          options.onFailure?.({page: path, run, error})
          if (!options.browser && browser.isConnected?.() === false) {
            await browser.close().catch(() => {})
            browser = await launch()
          }
        }
      }
      const of = (key: Exclude<keyof API.Visit, 'error' | 'interactions' | 'stages'>) => median(samples.map(s => s[key]))
      const round = (value: number | null, digits = 0) => value === null ? null : +value.toFixed(digits)
      rows.push({
        page: path, preset: typeof options.preset === 'string' ? options.preset : options.preset ? 'custom' : 'mobile', runs,
        fcp: round(of('fcp')), lcp: round(of('lcp')), mark: round(of('mark')), markName: options.mark === undefined ? 'map-drawn' : options.mark,
        marked: samples.filter(s => typeof s.mark === 'number').length, failed: samples.filter(s => s.error !== undefined).length, tbt: round(of('tbt')), cls: round(of('cls'), 3), kb: round(of('kb'), 1), scriptKb: round(of('scriptKb'), 1), requests: of('requests'),
        ...(options.stages?.length ? {stages: stageMedians(samples, options.stages)} : {}),
        ...(own ? {interactions: interactionMedians(samples)} : {}), samples,
      })
    }
  } finally {
    if (!options.browser) await browser.close()
  }
  return rows
}

/** 0.25.0: each stage's median over the runs that reached it (null when none did), and how many reached it. */
export function stageMedians(samples: readonly Sample[], stages: readonly {name: string}[]) {
  return Object.fromEntries(stages.map(({name}) => {
    const values = samples.map(sample => sample.stages?.[name]).filter((value): value is number => typeof value === 'number')
    return [name, {ms: median(values), reached: values.length}]
  }))
}

/**
 * Each step's medians over the runs that timed it: of the latency p95 and max, the frame gap p95 and the blocking time
 * (0.20.0, #163). `failed` counts the runs in which the step threw or the map was missing.
 */
export function interactionMedians(samples: readonly Sample[]) {
  const byName = new Map<string, API.InteractionTiming[]>()
  for (const sample of samples) for (const timing of sample.interactions ?? []) {
    const list = byName.get(timing.name) ?? byName.set(timing.name, []).get(timing.name)!
    list.push(timing)
  }
  return [...byName].map(([name, list]) => {
    const ok = list.filter(timing => timing.error === undefined)
    return {name, runs: list.length, failed: list.length - ok.length, inputs: median(ok.map(t => t.inputs)),
      latencyP95: median(ok.map(t => t.latency?.p95)), latencyMax: median(ok.map(t => t.latency?.max)),
      frameGapP95: median(ok.map(t => t.frameGap?.p95)), blockingMs: median(ok.map(t => t.blockingMs)),
      ...(list.some(t => t.untilMs !== undefined) ? {untilMs: median(ok.map(t => t.untilMs))} : {}),
      ...(ok.length < list.length ? {error: list.find(t => t.error !== undefined)?.error} : {})}
  })
}

/** The usage, printed by --help and with an argument error: the lines of this file's header that show the command. */
export const USAGE = `Usage: orbcraft-phone-perf (--url <origin> | --dist <folder> | --site [site.config.mjs]) [options]
  --pages /,/map       pages to measure (also written map,about; default /)
  --runs 5             visits per page; the medians are reported
  --mark map-drawn     the page's first-frame performance.mark ('none' for none)
  --preset mobile      mobile, mobile-devtools, desktop or none
  --json out.json      write the rows with their samples
  --dist <folder>      serve a build: by the site.config.* or vercel.json beside it, else the folder itself
  --site [config]      serve the site's build as its configuration says (default site.config.mjs here); its 'perf' block (pages, runs, preset, mark, interactions, stages) gives what is not on the command line
  --vercel <file>      serve --dist as this vercel.json says
  --serve <how>        static, vercel or site, instead of looking beside --dist
  --interact <steps>   time interactions after the mark: default, a JSON file or JSON of ./perf/steps (0.27.0: or steps by page, {"/": {...}, "/entries/*": false})
  --map <selector>     the map the steps act on (default canvas)
  --stages <stages>    time stages of the site's own: JSON or a file of [{name, until, from?}] (./perf/steps)
  --compress [3]       compress on the fly what the build does not store compressed, at this Brotli quality
  --settle 1500  --timeout 60000  --close-timeout 10000  --browser <chrome>
  --help               this text`

const FLAGS = new Set(['help', 'h'])
const VALUES = new Set(['url', 'dist', 'site', 'vercel', 'serve', 'pages', 'runs', 'mark', 'preset', 'json', 'browser', 'settle', 'timeout', 'close-timeout', 'interact', 'map', 'stages', 'compress'])
const OPTIONAL = new Set(['site', 'compress'])
/** The command's flags: `--name value`, `--name=value`, `--help`/`-h`, `--site` with or without a file. Throws on others. */
export function parseArgs(argv: readonly string[]) {
  const out: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') {out.help = true; continue}
    const equals = arg.indexOf('=')
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument ${arg}`)
    const key = arg.slice(2, equals > 2 ? equals : undefined)
    if (!FLAGS.has(key) && !VALUES.has(key)) throw new Error(`Unknown flag --${key}`)
    if (equals > 2) {out[key] = arg.slice(equals + 1); continue}
    if (FLAGS.has(key)) {out[key === 'h' ? 'help' : key] = true; continue}
    if (OPTIONAL.has(key) && (i + 1 >= argv.length || argv[i + 1].startsWith('--'))) {out[key] = true; continue}
    if (i + 1 >= argv.length) throw new Error(`--${key} needs a value`)
    out[key] = argv[++i]
  }
  if (!out.help && [out.url, out.dist, out.site].filter(value => value !== undefined).length !== 1) throw new Error('pass one of --url, --dist or --site')
  return out as BuildOptions & Partial<Record<"pages" | "url" | "interact" | "map" | "mark" | "browser" | "json" | "settle" | "timeout" | "close-timeout" | "runs" | "stages", string>> & {help?: true; preset?: keyof typeof PRESETS}
}
/** `--stages`: JSON of stages (`[{name, until, from?}]`) or a file holding it. */
export async function stagesArg(value?: string) {
  if (value === undefined) return undefined
  const parsed = JSON.parse(/^\s*[\[{]/.test(value) ? value : (await import('node:fs')).readFileSync(value, 'utf8'))
  const list = Array.isArray(parsed) ? parsed : [parsed]
  for (const stage of list) if (!stage || typeof stage.name !== 'string' || stage.until === undefined) throw new Error('--stages: each stage needs a name and until')
  return list
}
/** `--compress`: a Brotli quality (default 3, what Vercel's CDN sends). */
export function compressArg(value?: string | true) {
  if (value === undefined) return undefined
  const quality = value === true ? 3 : Number(value)
  if (!Number.isInteger(quality) || quality < 0 || quality > 11) throw new Error(`--compress ${value}: a Brotli quality from 0 to 11`)
  return quality
}
/** `--interact`: `default`, JSON of steps (an array, or {map, steps, settleMs}), or a file holding it. */
async function interactions(value?: string, map?: string) {
  if (value === undefined) return undefined
  let spec
  if (value === 'default' || value === 'true') spec = {}
  else {
    const text = /^\s*[\[{]/.test(value) ? value : (await import('node:fs')).readFileSync(value, 'utf8')
    const parsed = JSON.parse(text)
    spec = Array.isArray(parsed) ? {steps: parsed} : parsed
  }
  return map ? {...spec, map} : spec
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let args
  try {args = parseArgs(process.argv.slice(2))} catch (error) {
    console.error(`orbcraft-phone-perf: ${error instanceof Error ? error.message : error}\n${USAGE}`)
    process.exit(2)
  }
  if (args.help) {console.log(USAGE); process.exit(0)}
  let server = null
  try {
    const compress = compressArg(args.compress as string | true | undefined)
    server = args.url ? null : await serveBuild({dist: args.dist, site: args.site, vercel: args.vercel, serve: args.serve, ...(compress === undefined ? {} : {compress})})
    if (server) console.error(`serving ${server.dir} (${server.how}${server.config ? `: ${server.config}` : ''}) on ${server.origin}`)
    // 0.26.0: with `--site` the configuration's `perf` block gives what the command line leaves out (pages, runs, preset,
    // mark, interactions, stages), as `orbcraft-site perf` reads it; `--interact default` keeps the block's own steps.
    const own = server?.how === 'site' ? (await (await loadSite()).loadSiteConfig(args.site === true || args.site === undefined ? undefined : String(args.site))).perf ?? {} : {}
    const given = await interactions(args.interact, args.map)
    const fromConfig = own.interactions === undefined || own.interactions === false ? undefined : own.interactions === true ? {} : Array.isArray(own.interactions) ? {steps: own.interactions} : own.interactions
    const steps = given === undefined ? fromConfig : args.interact === 'default' || args.interact === 'true' ? {...fromConfig, ...(args.map ? {map: args.map} : {})} : given
    const rows = await measurePages({
      origin: server ? server.origin : args.url!, pages: args.pages !== undefined ? pagePaths(args.pages) : own.pages?.length ? [...own.pages] : pagePaths('/'), runs: Number(args.runs ?? own.runs ?? 5), interactions: steps, stages: args.stages !== undefined ? await stagesArg(args.stages) : own.stages,
      mark: args.mark === 'none' ? null : args.mark ?? (own.mark === null ? null : own.mark), preset: args.preset ?? own.preset ?? 'mobile', executablePath: args.browser,
      settleMs: args.settle ? Number(args.settle) : undefined, timeoutMs: args.timeout ? Number(args.timeout) : undefined,
      closeTimeoutMs: args['close-timeout'] ? Number(args['close-timeout']) : undefined,
      onFailure: ({page, run, error}) => console.error(`${page} run ${run + 1}: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`),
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
