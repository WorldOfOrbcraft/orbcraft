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

import type {InteractionPage} from '../perf/steps'

/** Structural contracts keep the site helpers independent of a Playwright installation. */
interface SmokeEvents {
  pageerror: Error
  console: {type(): string; text(): string}
  requestfailed: {url(): string; failure(): {errorText: string} | null}
  response: {status(): number; url(): string}
}
type Locator = ReturnType<ReturnType<InteractionPage['locator']>['first']> & {
  isVisible(): Promise<boolean>
  waitFor(options: {state: 'visible'; timeout: number}): Promise<void>
}
export interface SmokePage extends InteractionPage {
  locator(selector: string): {first(): Locator}
  getByText(text: string, options: {exact: boolean}): {first(): Locator}
  on<K extends keyof SmokeEvents>(event: K, listener: (value: SmokeEvents[K]) => void): unknown
  goto(url: string, options: {waitUntil: 'load' | 'domcontentloaded' | 'networkidle'; timeout: number}): Promise<{status(): number} | null>
  waitForSelector(selector: string, options: {state: 'visible'; timeout: number}): Promise<unknown>
  waitForFunction<T>(fn: string | ((arg: T) => boolean), arg: T, options: {timeout: number; polling?: number}): Promise<unknown>
  screenshot(options: {path: string}): Promise<unknown>
  close(): Promise<void>
}
export interface SmokeBrowser {
  newContext(options: {viewport: {width: number; height: number}; deviceScaleFactor: number; isMobile: boolean; hasTouch: boolean}): Promise<{
    newPage(): Promise<SmokePage>
    close(): Promise<void>
  }>
  close(): Promise<void>
}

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
  /**
   * The first canvas (or this selector) must show at least `minColours` distinct colours (default 12). Since 0.19.0
   * the check waits for it, up to the page's time limit: for the first-frame mark first (`mark` here, else the
   * route's `mark`, else the smoke test's `mark`), then until the canvas has drawn (#120).
   */
  canvas?: boolean | {selector?: string; minColours?: number; mark?: string | null}
  /** Further steps (clicks, selections) after the checks above; throw to fail. */
  act?: (page: SmokePage, context: SmokeVisit) => Promise<void>
  /**
   * 0.19.0 (#146): when the screenshot is taken. `ready` once the page has loaded and the waiting checks passed,
   * before any check that interacts (`SmokeCheck.interacts`) and before `act`, so that it shows the route's fixed
   * view; `end` (the default, as before) after everything; `both` takes the two (`<viewport>-<name>.png` and
   * `<viewport>-<name>-end.png`); false none. Default the smoke test's `screenshotAt`.
   */
  screenshot?: SmokeShot | false
  /** Only at these viewports (names of `viewports`). */
  viewports?: readonly string[]
  /** Extra checks for this route only. */
  checks?: readonly SmokeCheck[]
}

export interface SmokeVisit {route: SmokeRoute; viewport: string; url: string; timeoutMs: number}
/** When a route's screenshot is taken (0.19.0); see SmokeRoute.screenshot. */
export type SmokeShot = 'ready' | 'end' | 'both'
/**
 * A check run on every page after it loaded: return (or resolve to) the problems found; an empty list or nothing
 * for none. Register site-wide checks in `checks`; the built-in ones (selector, text, mark, canvas) are checks too.
 */
export interface SmokeCheck {
  name: string
  /**
   * 0.19.0: the check changes what the page shows (clicks, drags, a projection switch): it runs after the `ready`
   * screenshot, with `act`. Checks that only wait or read run before it.
   */
  interacts?: boolean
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
  /** 0.19.0: when routes take their screenshot unless they say (`SmokeRoute.screenshot`); default `end`. */
  screenshotAt?: SmokeShot
  /**
   * 0.19.0: the page's first-frame `performance.mark` (`map-drawn`, what `afterFirstPaint({mark})` waits for): a
   * route's `canvas` check waits for it when the route names none. Unset: the check waits for the canvas alone.
   */
  mark?: string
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
  browser?: SmokeBrowser
  executablePath?: string
  /** How long closing may take before the browser's process tree is ended; default 10000. */
  closeTimeoutMs?: number
  /** The ./perf module (scripts/phone-perf.mjs); default the one shipped beside this package. */
  perf?: PerfModule
  /** Called after each page, for progress. */
  onPage?: (result: SmokePageResult) => void
}

export interface PerfModule {
  launchBrowser(executablePath?: string, options?: {closeTimeoutMs?: number}): Promise<SmokeBrowser>
  closeBrowser(browser: SmokeBrowser, options?: {timeoutMs?: number}): Promise<{closed: boolean; killed: boolean}>
}

export interface SmokePageResult {
  path: string
  viewport: string
  problems: string[]
  ms: number
  /** The first screenshot taken. */
  screenshot?: string
  /** 0.19.0: every screenshot taken (two with `both`). */
  screenshots?: string[]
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

/** In the page: the distinct colours of a canvas (sampled), through a 2D copy so that WebGL is read too; -1 for none. */
function countColours(at: string): number {
  const canvas = document.querySelector(at) as HTMLCanvasElement | null
  if (!canvas || !canvas.width || !canvas.height) return -1
  const copy = document.createElement('canvas')
  copy.width = Math.min(canvas.width, 512); copy.height = Math.min(canvas.height, 512)
  const context = copy.getContext('2d')!
  context.drawImage(canvas, 0, 0, copy.width, copy.height)
  const data = context.getImageData(0, 0, copy.width, copy.height).data
  const seen = new Set<number>()
  for (let i = 0; i < data.length; i += 4 * 7) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
  return seen.size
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
  /**
   * The canvas shows at least `minColours` colours. Since 0.19.0 it waits (#120): for `mark` when given (the page's
   * first frame), then until the canvas has that many colours, up to the page's time limit, polling every 100 ms.
   */
  canvas: (selector = 'canvas', minColours = 12, options: {mark?: string | null} = {}): SmokeCheck => ({name: 'canvas', async run(page, visit) {
    const started = Date.now()
    if (options.mark) {
      try {
        await page.waitForFunction((mark: string) => performance.getEntriesByName(mark, 'mark').length > 0, options.mark, {timeout: visit.timeoutMs})
      } catch { return [`mark ${options.mark} not set within ${visit.timeoutMs} ms, so ${selector} was not checked`] }
    }
    const left = Math.max(1, visit.timeoutMs - (Date.now() - started))
    const count = (): Promise<number> => page.evaluate(countColours, selector).catch(() => -1)
    try {
      await page.waitForFunction(`(${countColours})(${JSON.stringify(selector)}) >= ${minColours}`, null, {timeout: left, polling: 100})
      return []
    } catch {
      const colours = await count()
      if (colours < 0) return [`no drawn ${selector} within ${visit.timeoutMs} ms`]
      return [`${selector} looks blank (${colours} colours after ${visit.timeoutMs} ms)`]
    }
  }}),
}

function checksOf(route: SmokeRoute, defaultMark?: string): SmokeCheck[] {
  const checks: SmokeCheck[] = []
  if (route.mark) checks.push(SMOKE_CHECKS.mark(route.mark))
  const selectors = listOf(route.selector)
  if (selectors.length) checks.push(SMOKE_CHECKS.selector(selectors))
  const texts = listOf(route.text)
  if (texts.length) checks.push(SMOKE_CHECKS.text(texts))
  if (route.canvas) {
    const options = route.canvas === true ? {} : route.canvas
    // The route's own mark check has waited for its mark already; the site-wide one is waited for here.
    const mark = options.mark !== undefined ? options.mark : route.mark ? null : defaultMark
    checks.push(SMOKE_CHECKS.canvas(options.selector, options.minColours, {mark}))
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
  let browser = options.browser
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
          const shots: string[] = []
          const when = route.screenshot === undefined ? options.screenshotAt ?? 'end' : route.screenshot
          const shoot = async (suffix: string) => {
            if (!options.screenshots || when === false) return
            const path = join(options.screenshots, `${viewportName}-${route.name ?? smokeName(route.path)}${suffix}.png`)
            await page.screenshot({path})
            shots.push(path)
          }
          const runChecks = async (checks: readonly SmokeCheck[]) => {
            for (const check of checks) {
              try {
                const found = await check.run(page, visit)
                for (const problem of found ?? []) problems.push(`${check.name}: ${problem}`)
              } catch (error) { problems.push(`${check.name}: ${String((error as Error)?.message ?? error).split('\n')[0]}`) }
            }
          }
          const work = (async () => {
            const response = await page.goto(url, {waitUntil: options.waitUntil ?? 'load', timeout: timeoutMs})
            if (response && response.status() >= 400) return
            const all = [...checksOf(route, options.mark), ...(route.checks ?? []), ...(options.checks ?? [])]
            // Checks that wait or read, the fixed view's screenshot, then what interacts (#146).
            await runChecks(all.filter(check => !check.interacts))
            if (when === 'ready' || when === 'both') await shoot('')
            await runChecks(all.filter(check => check.interacts))
            if (route.act) await route.act(page, visit)
            await page.waitForTimeout(options.settleMs ?? 300)
            if (when === 'end') await shoot('')
            else if (when === 'both') await shoot('-end')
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
          const result: SmokePageResult = {path: route.path, viewport: viewportName, problems, ms: Date.now() - started, ...(shots.length ? {screenshot: shots[0], screenshots: shots} : {})}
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
