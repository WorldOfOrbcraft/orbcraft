// A smoke test of a built site: serve the build as vercel.json says (serveVercel, a free port), open each route in
// headless Chromium at each viewport, collect page errors, console errors, failed requests and HTTP errors, run the
// route's checks, take screenshots, and close everything within time limits. Node only.
//
// Every site had a scripts/smoke.ts of 60–120 lines with the same loop; they differed in what a route waits for
// (a selector, a text, the `map-drawn` mark, a non-blank canvas) and in how they ended (a fixed port that had to be
// free, `Bun.sleep(600)` for the server, a browser that on Windows sometimes never closed, #93/#110). Here the waits
// are checks — built in or registered by the site — and the browser is ./perf's launchBrowser, whose close ends the
// process tree (taskkill by its full path, so even a PATH too long for Windows to search does not leave it running).

import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {serveVercel, type ServedSite} from './serve'
import type {VercelConfig} from './vercel'

/** The Playwright page, typed loosely: the library does not depend on Playwright. */
export type SmokePage = any

export interface SmokeViewport {width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean; hasTouch?: boolean}
/** Desktop 1366 × 820 and a phone 390 × 844 at 2×, the sizes most sites tested. */
export const SMOKE_VIEWPORTS: Readonly<Record<string, SmokeViewport>> = {
  desktop: {width: 1366, height: 820},
  phone: {width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true},
}

export interface SmokeRoute {
  /** URL path with its query (`/entries/waterdeep?lang=en`). */
  path: string
  /** Name of the screenshots; default from the path. */
  name?: string
  /** Wait for each of these selectors to be visible. */
  selector?: string | readonly string[]
  /** Text that must be visible (any one element containing it). */
  text?: string | readonly string[]
  /** A `performance.mark` the page sets when drawn (`map-drawn`). */
  mark?: string
  /** The first canvas (or this selector) must show at least `minColours` distinct colours (default 12). */
  canvas?: boolean | {selector?: string; minColours?: number}
  /** Further steps (clicks, selections) after the checks above; throw to fail. */
  act?: (page: SmokePage, context: SmokeVisit) => Promise<void>
  /** Only at these viewports (names of `viewports`). */
  viewports?: readonly string[]
  /** Extra checks for this route only. */
  checks?: readonly SmokeCheck[]
}

export interface SmokeVisit {route: SmokeRoute; viewport: string; url: string; timeoutMs: number}
/**
 * A check run on every page after it loaded: return (or resolve to) the problems found; an empty list or nothing
 * for none. Register site-wide checks in `checks`; the built-in ones (selector, text, mark, canvas) are checks too.
 */
export interface SmokeCheck {
  name: string
  run(page: SmokePage, visit: SmokeVisit): Promise<readonly string[] | void> | readonly string[] | void
}

export interface SmokeOptions {
  routes: readonly (string | SmokeRoute)[]
  /** The built folder to serve; or `origin` for a site already running. */
  dir?: string
  /** The vercel.json the folder is served with (serveVercel). */
  vercel?: VercelConfig
  origin?: string
  /** Viewports by name; default SMOKE_VIEWPORTS. */
  viewports?: Readonly<Record<string, SmokeViewport>>
  /** Folder for `<viewport>-<name>.png`; none by default. */
  screenshots?: string
  /** Per page, milliseconds; default 30000. */
  timeoutMs?: number
  /** Wait after load and the checks for late errors, milliseconds; default 300. */
  settleMs?: number
  /** `load` (the default) or `networkidle`. */
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'
  /** Console errors and failed requests to ignore (a favicon, an analytics host). */
  ignore?: readonly RegExp[]
  /** Checks for every page, after the route's own. */
  checks?: readonly SmokeCheck[]
  /** Browser context options (locale, colorScheme …). */
  context?: Record<string, unknown>
  /** A browser that is already open (it is not closed); otherwise ./perf's launchBrowser starts one. */
  browser?: SmokePage
  executablePath?: string
  /** How long closing may take before the browser's process tree is ended; default 10000. */
  closeTimeoutMs?: number
  /** The ./perf module (scripts/phone-perf.mjs); default the one shipped beside this package. */
  perf?: PerfModule
  /** Called after each page, for progress. */
  onPage?: (result: SmokePageResult) => void
}

export interface PerfModule {
  launchBrowser(executablePath?: string, options?: {closeTimeoutMs?: number}): Promise<SmokePage>
  closeBrowser(browser: unknown, options?: {timeoutMs?: number}): Promise<{closed: boolean; killed: boolean}>
}

export interface SmokePageResult {
  path: string
  viewport: string
  problems: string[]
  ms: number
  screenshot?: string
}
export interface SmokeReport {
  ok: boolean
  pages: SmokePageResult[]
  /** Every problem, prefixed with the viewport and path. */
  problems: string[]
  origin: string
  /** Whether the browser closed by itself, or its process tree had to be ended. */
  closed: {closed: boolean; killed: boolean} | null
}

const listOf = <T>(value: T | readonly T[] | undefined): readonly T[] => value === undefined ? [] : Array.isArray(value) ? value as readonly T[] : [value as T]
export function smokeName(path: string): string {
  return path.replace(/^\/+/, '').replace(/[^A-Za-z0-9À-￿_-]+/g, '-').replace(/^-+|-+$/g, '') || 'home'
}

/** The built-in checks a route asks for with `selector`, `text`, `mark` and `canvas`. */
export const SMOKE_CHECKS = {
  selector: (selectors: readonly string[]): SmokeCheck => ({name: 'selector', async run(page, visit) {
    const problems: string[] = []
    for (const selector of selectors) {
      try { await page.waitForSelector(selector, {state: 'visible', timeout: visit.timeoutMs}) } catch { problems.push(`selector ${selector} not visible`) }
    }
    return problems
  }}),
  text: (texts: readonly string[]): SmokeCheck => ({name: 'text', async run(page, visit) {
    const problems: string[] = []
    for (const text of texts) {
      try { await page.getByText(text, {exact: false}).first().waitFor({state: 'visible', timeout: Math.min(visit.timeoutMs, 10000)}) } catch { problems.push(`text "${text}" not visible`) }
    }
    return problems
  }}),
  mark: (name: string): SmokeCheck => ({name: 'mark', async run(page, visit) {
    try {
      await page.waitForFunction((mark: string) => performance.getEntriesByName(mark, 'mark').length > 0, name, {timeout: visit.timeoutMs})
      return []
    } catch { return [`mark ${name} not set within ${visit.timeoutMs} ms`] }
  }}),
  canvas: (selector = 'canvas', minColours = 12): SmokeCheck => ({name: 'canvas', async run(page) {
    const colours: number = await page.evaluate(([at]: [string]) => {
      const canvas = document.querySelector(at) as HTMLCanvasElement | null
      if (!canvas || !canvas.width || !canvas.height) return -1
      // Through a 2D copy, so that a WebGL canvas is read too.
      const copy = document.createElement('canvas')
      copy.width = Math.min(canvas.width, 512); copy.height = Math.min(canvas.height, 512)
      const context = copy.getContext('2d')!
      context.drawImage(canvas, 0, 0, copy.width, copy.height)
      const data = context.getImageData(0, 0, copy.width, copy.height).data
      const seen = new Set<number>()
      for (let i = 0; i < data.length; i += 4 * 7) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
      return seen.size
    }, [selector])
    if (colours < 0) return [`no drawn ${selector}`]
    return colours < minColours ? [`${selector} looks blank (${colours} colours)`] : []
  }}),
}

function checksOf(route: SmokeRoute): SmokeCheck[] {
  const checks: SmokeCheck[] = []
  if (route.mark) checks.push(SMOKE_CHECKS.mark(route.mark))
  const selectors = listOf(route.selector)
  if (selectors.length) checks.push(SMOKE_CHECKS.selector(selectors))
  const texts = listOf(route.text)
  if (texts.length) checks.push(SMOKE_CHECKS.text(texts))
  if (route.canvas) {
    const options = route.canvas === true ? {} : route.canvas
    checks.push(SMOKE_CHECKS.canvas(options.selector, options.minColours))
  }
  return checks
}

/** Loads scripts/phone-perf.mjs from beside this package (two folders up from dist/site/ or src/site/). */
async function loadPerf(): Promise<PerfModule> {
  const href = new URL(['..', '..', 'scripts', 'phone-perf.mjs'].join('/'), import.meta.url).href
  return await import(/* @vite-ignore */ href) as PerfModule
}

/** Resolves true when the promise settles within `ms`. */
function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([promise.then(() => true, () => true), new Promise<boolean>(done => { timer = setTimeout(done, ms, false) })]).finally(() => clearTimeout(timer))
}

/**
 * Runs the smoke test and resolves to a report (it does not throw for failing pages; `report.ok` says).
 *
 * ```ts
 * import {runSmoke} from '@dajiaohuang/orbcraft/site'
 * const report = await runSmoke({dir: 'dist', vercel: JSON.parse(readFileSync('vercel.json', 'utf8')),
 *   routes: [{path: '/', mark: 'map-drawn', canvas: true}, {path: '/entries/aquilonia', text: 'Aquilonia'}],
 *   screenshots: '.local/shots'})
 * ```
 */
export async function runSmoke(options: SmokeOptions): Promise<SmokeReport> {
  const timeoutMs = options.timeoutMs ?? 30000
  const viewports = options.viewports ?? SMOKE_VIEWPORTS
  const ignore = options.ignore ?? []
  const ignored = (text: string) => ignore.some(pattern => pattern.test(text))
  const routes = options.routes.map(route => typeof route === 'string' ? {path: route} : route)
  if (options.screenshots) mkdirSync(options.screenshots, {recursive: true})
  let served: ServedSite | null = null
  let browser: SmokePage = options.browser
  let perf: PerfModule | null = null
  const pages: SmokePageResult[] = []
  let closed: SmokeReport['closed'] = null
  let origin = options.origin ?? ''
  try {
    if (!origin) {
      if (!options.dir) throw new TypeError('runSmoke: pass dir (a build to serve) or origin')
      served = await serveVercel({dir: options.dir, config: options.vercel})
      origin = served.origin
    }
    if (!browser) {
      perf = options.perf ?? await loadPerf()
      browser = await perf.launchBrowser(options.executablePath, {closeTimeoutMs: options.closeTimeoutMs})
    }
    for (const [viewportName, viewport] of Object.entries(viewports)) {
      const context = await browser.newContext({viewport: {width: viewport.width, height: viewport.height}, deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
        isMobile: viewport.isMobile ?? false, hasTouch: viewport.hasTouch ?? false, ...options.context})
      try {
        for (const route of routes) {
          if (route.viewports && !route.viewports.includes(viewportName)) continue
          const started = Date.now()
          const url = origin.replace(/\/+$/, '') + (route.path.startsWith('/') ? route.path : '/' + route.path)
          const visit: SmokeVisit = {route, viewport: viewportName, url, timeoutMs}
          const problems: string[] = []
          const page = await context.newPage()
          page.on('pageerror', (error: Error) => { const text = `page error: ${error.message}`; if (!ignored(text)) problems.push(text) })
          page.on('console', (message: {type(): string; text(): string}) => { if (message.type() === 'error') { const text = `console: ${message.text()}`; if (!ignored(text)) problems.push(text) } })
          page.on('requestfailed', (request: {url(): string; failure(): {errorText: string} | null}) => {
            const text = `request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`.trim(); if (!ignored(text)) problems.push(text)
          })
          page.on('response', (response: {status(): number; url(): string}) => { if (response.status() >= 400) { const text = `HTTP ${response.status()} ${response.url()}`; if (!ignored(text)) problems.push(text) } })
          let screenshot: string | undefined
          const work = (async () => {
            const response = await page.goto(url, {waitUntil: options.waitUntil ?? 'load', timeout: timeoutMs})
            if (response && response.status() >= 400) return
            for (const check of [...checksOf(route), ...(route.checks ?? []), ...(options.checks ?? [])]) {
              try {
                const found = await check.run(page, visit)
                for (const problem of found ?? []) problems.push(`${check.name}: ${problem}`)
              } catch (error) { problems.push(`${check.name}: ${String((error as Error)?.message ?? error).split('\n')[0]}`) }
            }
            if (route.act) await route.act(page, visit)
            await page.waitForTimeout(options.settleMs ?? 300)
            if (options.screenshots) {
              screenshot = join(options.screenshots, `${viewportName}-${route.name ?? smokeName(route.path)}.png`)
              await page.screenshot({path: screenshot})
            }
          })()
          // A page past its time keeps running until it is closed below; its failure then is not reported twice.
          work.catch(() => {})
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([work, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`took longer than ${2 * timeoutMs} ms`)), 2 * timeoutMs) })])
          } catch (error) {
            problems.push(String((error as Error)?.message ?? error).split('\n')[0])
          } finally { clearTimeout(timer) }
          await within(page.close(), options.closeTimeoutMs ?? 10000)
          const result: SmokePageResult = {path: route.path, viewport: viewportName, problems, ms: Date.now() - started, ...(screenshot ? {screenshot} : {})}
          pages.push(result)
          options.onPage?.(result)
        }
      } finally {
        await within(context.close(), options.closeTimeoutMs ?? 10000)
      }
    }
  } finally {
    if (browser && !options.browser) closed = perf ? await perf.closeBrowser(browser, {timeoutMs: options.closeTimeoutMs}) : null
    if (served) await within(served.close(), 5000)
  }
  const problems = pages.flatMap(page => page.problems.map(problem => `${page.viewport} ${page.path}: ${problem}`))
  return {ok: problems.length === 0, pages, problems, origin, closed}
}
