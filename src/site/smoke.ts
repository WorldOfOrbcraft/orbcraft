// A smoke test of a built site: serve the build as vercel.json says (serveVercel, a free port), open each route in
// headless Chromium at each viewport, collect page errors, console errors, failed requests and HTTP errors, run the
// route's checks, take screenshots, and close everything within time limits. Node only.
//
// Every site had a scripts/smoke.ts of 60–120 lines with the same loop; they differed in what a route waits for
// (a selector, a text, the `map-drawn` mark, a non-blank canvas) and in how they ended (a fixed port that had to be
// free, `Bun.sleep(600)` for the server, a browser that on Windows sometimes never closed, #93/#110). Here the waits
// are checks — built in or registered by the site — and the browser is ./perf's launchBrowser, whose close ends the
// process tree (taskkill by its full path, so even a PATH too long for Windows to search does not leave it running).

import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {baselineProblem, compareWithBaseline, type BaselineResult, type ImageDiffOptions} from './baseline'
import {serveStatic, serveVercel, type ServeCommonOptions, type ServedSite} from './serve'
import {expectNow, runSmokeSteps, type FlowPage, type SmokeExpectation, type SmokeStep, type SmokeStepResult} from './flow'
import {a11yCheck, contrastCheck, keyboardCheck} from './a11y'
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
  /** Playwright's resolves to the PNG bytes; 0.25.0 asks for them (no `path`) for a baseline when no folder is set. */
  screenshot(options: {path?: string; animations?: 'disabled' | 'allow'; caret?: 'hide' | 'initial'; /** Playwright locators (`page.locator(selector)`). */ mask?: never[]}): Promise<unknown>
  close(): Promise<void>
  /** 0.24.0: for checks with `init` (Playwright's page has it). */
  addInitScript?(script: string | {content: string}): Promise<unknown>
  /** 0.24.0: for `SMOKE_CHECKS.canvasFollows` and `noSideScroll({width})` (Playwright's page has them). */
  setViewportSize?(size: {width: number; height: number}): Promise<void>
  viewportSize?(): {width: number; height: number} | null
  /** 0.49: for the colour schemes of `SMOKE_CHECKS.a11y` / `contrast` (Playwright's page has it). */
  emulateMedia?(options: {colorScheme?: 'light' | 'dark' | 'no-preference' | null; reducedMotion?: 'reduce' | 'no-preference' | null}): Promise<void>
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
  act?: (page: SmokePage & FlowPage, context: SmokeVisit) => Promise<void>
  /**
   * 0.26.0 (stellaris `check-routes`): a flow of named steps on this route's page, before `act`: type, pick, click,
   * press, reload, wait for the address and expect text, values, attributes, counts and the title (`SmokeStep`).
   * Each is timed in `SmokePageResult.steps`; the first that fails ends the flow and is a problem with its name.
   * The same path may be listed as several routes with a `name` each, one flow per route.
   */
  steps?: readonly SmokeStep[]
  /** 0.26.0: the document title contains this text or matches this RegExp, and `notTitle` does not (`^Entry unavailable`). */
  title?: string | RegExp | {has?: string | RegExp; not?: string | RegExp}
  /** 0.26.0: the first element of this selector (`true`: `main h1, h1`) is visible and its text is not empty. */
  heading?: boolean | string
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
  /** 0.25.0: this route's baseline comparison: false for none, or tolerances and masks of its own (`SmokeBaseline`). */
  baseline?: false | Omit<SmokeBaseline, 'dir' | 'update' | 'diffs'>
}

/**
 * 0.25.0 (open-worlds #6): compare each route's fixed view with a stored screenshot. The view is taken once the page
 * is ready (after the checks that wait or read, before any that interact and before `act`), with animations stopped
 * and the caret hidden, and compared pixel by pixel (./site `compareImages`): a pixel differs when a channel moved by
 * more than `threshold`, the view fails when more than `maxRatio` of its pixels differ.
 */
export interface SmokeBaseline extends ImageDiffOptions {
  /** Folder of `<viewport>-<name>.png` baselines. */
  dir: string
  /**
   * `missing` (the default): a view without a baseline stores the screenshot as one (reported, not a problem); true:
   * every view replaces its baseline (after a change that is meant); false: a missing baseline is a problem.
   */
  update?: boolean | 'missing'
  /** Folder for the difference pictures of views that differ; default `<dir>/diff`. False for none. */
  diffs?: string | false
  /** Selectors of elements painted over in the screenshot (a clock, a random tip): Playwright's `mask`. */
  mask?: readonly string[]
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
  /**
   * 0.24.0: a script added to the page before it loads (`page.addInitScript`), for a check that must watch the page
   * from the start: the source of a function body, run in the page before its own scripts.
   */
  init?: string
  run(page: SmokePage, visit: SmokeVisit): Promise<readonly string[] | void> | readonly string[] | void
}

export interface SmokeOptions {
  routes: readonly (string | SmokeRoute)[]
  /** The built folder to serve; or `origin` for a site already running. */
  dir?: string
  /** The vercel.json the folder is served with (serveVercel). */
  vercel?: VercelConfig
  /**
   * 0.24.0: how `dir` is served. `vercel` (the default): serveVercel with `vercel`; `static`: serveStatic (files, the
   * single-page fallback, stored copies; what a site that is never deployed and has no vercel.json needs, in place of
   * `vite preview`); or a function that starts a server of the site's own and resolves to it (closed after the run).
   */
  serve?: 'vercel' | 'static' | ((dir: string) => Promise<ServedSite>)
  /** 0.24.0: options of the server started (`compress: 3` for Vercel's own Brotli, `encoding`). */
  serveOptions?: Omit<ServeCommonOptions, 'port' | 'onRequest'>
  origin?: string
  /** Viewports by name; default SMOKE_VIEWPORTS. */
  viewports?: Readonly<Record<string, SmokeViewport>>
  /** Folder for `<viewport>-<name>.png`; none by default. */
  screenshots?: string
  /** 0.19.0: when routes take their screenshot unless they say (`SmokeRoute.screenshot`); default `end`. */
  screenshotAt?: SmokeShot
  /** 0.25.0: compare each route's fixed view with a baseline (see SmokeBaseline). */
  baseline?: SmokeBaseline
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
  /**
   * 0.32: before each screenshot (and baseline view), wait for the render to settle (`SmokeSettle`): fonts loaded,
   * images decoded, then captures a few animation frames apart until two in a row are the same bytes. A page that
   * never holds still (a turning globe) is shot when the time is up, and the shot is listed in `unsettled`. Default
   * on; false takes each screenshot at once, as before 0.32.
   */
  settle?: SmokeSettle | false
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
  /**
   * 0.26.0: with no Chromium or Chrome to start, resolve to a report with `skipped` set (and `ok`) instead of
   * throwing, as a site's own check script did on a machine without a browser. A browser that was given is used.
   */
  skipWithoutBrowser?: boolean
}

/** How a screenshot waits for the render to settle (0.32, `SmokeOptions.settle`). */
export interface SmokeSettle {
  /** The longest wait per screenshot, milliseconds. Default 2000. */
  timeoutMs?: number
  /** Animation frames between two captures. Default 2. */
  frames?: number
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
  /** 0.25.0: how the fixed view compared with its baseline. */
  baseline?: BaselineResult
  /** 0.26.0: the route's `steps` as they ran. */
  steps?: SmokeStepResult[]
  /** 0.32: screenshots (paths, or the baseline's name) taken before the render settled within `settle.timeoutMs`. */
  unsettled?: string[]
}
export interface SmokeReport {
  ok: boolean
  pages: SmokePageResult[]
  /** Every problem, prefixed with the viewport and path. */
  problems: string[]
  origin: string
  /** Whether the browser closed by itself, or its process tree had to be ended. */
  closed: {closed: boolean; killed: boolean} | null
  /** 0.25.0: with `baseline`, the views by how they compared (`<viewport> <path>`). */
  baselines?: Record<BaselineResult['status'], string[]>
  /** 0.26.0: with `skipWithoutBrowser`, set when no Chromium was found (`pages` is empty and `ok` true). */
  skipped?: string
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

/** In the page: the canvas of `host` (or `host` itself when it is one) against its host's CSS box times the pixel ratio. */
function canvasFit(args: {host: string; canvas: string | null; maxRatio: number; tolerance: number; frames: number}): Promise<string> {
  const wait = () => new Promise(requestAnimationFrame)
  return (async () => {
    for (let i = 0; i < args.frames; i++) await wait()
    const host = document.querySelector(args.host) as HTMLElement | null
    if (!host) return `no ${args.host}`
    const canvas = (args.canvas ? host.querySelector(args.canvas) : host instanceof HTMLCanvasElement ? host : host.querySelector('canvas')) as HTMLCanvasElement | null
    if (!canvas) return `no canvas in ${args.host}`
    const ratio = Math.min(args.maxRatio, devicePixelRatio || 1), box = host.getBoundingClientRect()
    const ok = Math.abs(canvas.width - box.width * ratio) <= args.tolerance && Math.abs(canvas.height - box.height * ratio) <= args.tolerance
    return ok ? '' : `${canvas.width}x${canvas.height} for ${Math.round(box.width)}x${Math.round(box.height)} at ${ratio}x`
  })()
}

/** The init script of `SMOKE_CHECKS.canvasText`: records every `fillText` on a canvas inside `within`. */
function recordCanvasText(within: string): void {
  const store = ((window as unknown as {__orbcraftTexts?: unknown[]}).__orbcraftTexts = []) as {x: number; y: number; width: number; height: number; text: string; at: number}[]
  const fill = CanvasRenderingContext2D.prototype.fillText
  CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, max?: number) {
    const canvas = this.canvas as HTMLCanvasElement
    if (canvas.closest?.(within)) {
      // The box in CSS pixels of the canvas element: the context's transform (the pixel ratio, a translation) applied.
      const metrics = this.measureText(text), m = this.getTransform(), scale = canvas.width / (canvas.clientWidth || canvas.width) || 1
      const width = Math.min(metrics.width, max ?? Infinity), ascent = metrics.actualBoundingBoxAscent || 0, descent = metrics.actualBoundingBoxDescent || 0
      const align = this.textAlign, left = align === 'center' ? x - width / 2 : align === 'right' || align === 'end' ? x - width : x
      const px = (m.a * left + m.c * (y - ascent) + m.e) / scale, py = (m.b * left + m.d * (y - ascent) + m.f) / scale
      store.push({x: px, y: py, width: width * m.a / scale, height: (ascent + descent) * m.d / scale, text, at: performance.now()})
      if (store.length > 4000) store.splice(0, 2000)
    }
    return fill.call(this, text, x, y, max)
  }
}
/** In the page: the problems of the canvas texts recorded by `recordCanvasText`. */
function canvasTextProblems(args: {within: string; keepOut: string[]; last: number; overlap: boolean; frames: number}): Promise<string[]> {
  return (async () => {
    for (let i = 0; i < args.frames; i++) await new Promise(requestAnimationFrame)
    const all = (window as unknown as {__orbcraftTexts?: {x: number; y: number; width: number; height: number; text: string}[]}).__orbcraftTexts
    if (!all) return ['no texts recorded (the init script did not run)']
    const host = document.querySelector(args.within)
    if (!host) return [`no ${args.within}`]
    const origin = (host.querySelector('canvas') ?? host).getBoundingClientRect()
    const texts = all.slice(-args.last).filter(text => text.text.trim())
    if (!texts.length) return [`no text drawn in ${args.within}`]
    const meets = (a: {left: number; top: number; right: number; bottom: number}, b: typeof a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const boxes = texts.map(text => ({left: text.x, top: text.y, right: text.x + text.width, bottom: text.y + text.height, text: text.text}))
    const problems: string[] = []
    for (const selector of args.keepOut) for (const element of document.querySelectorAll(selector)) {
      const r = element.getBoundingClientRect()
      if (!r.width || !r.height) continue
      const box = {left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top}
      const hit = boxes.filter(text => meets(text, box))
      if (hit.length) problems.push(`${hit.length} of the last ${boxes.length} texts meet ${selector} (${hit.slice(0, 3).map(text => JSON.stringify(text.text)).join(', ')})`)
    }
    if (args.overlap) {
      // Texts of the last frame drawn twice (a halo, then the fill) count once.
      const seen = new Map<string, typeof boxes[number]>()
      for (const box of boxes) seen.set(`${box.text}\0${Math.round(box.left)}\0${Math.round(box.top)}`, box)
      const unique = [...seen.values()], pairs: string[] = []
      for (let i = 0; i < unique.length; i++) for (let j = i + 1; j < unique.length; j++) if (meets(unique[i], unique[j])) pairs.push(`${JSON.stringify(unique[i].text)} / ${JSON.stringify(unique[j].text)}`)
      if (pairs.length) problems.push(`${pairs.length} pairs of texts overlap (${pairs.slice(0, 3).join(', ')})`)
    }
    return problems
  })()
}

// 0.24.0: built-in checks for what sites tested by hand (warhammer's smoke): the canvas follows its host, texts keep
// clear, no sideways scroll. Part of SMOKE_CHECKS.
const layoutChecks = {
  /**
   * The canvas of `host` keeps its pixel size equal to the host's CSS box times the pixel ratio (capped at `maxRatio`,
   * default 2) at each of `sizes` (window sizes, CSS pixels), and once more after the host is hidden, resized and shown
   * (`hidden`, default true). The viewport is put back afterwards. Interacts (runs after the `ready` screenshot).
   */
  canvasFollows: (options: {host: string; canvas?: string; sizes?: readonly (readonly [number, number])[]; maxRatio?: number; tolerance?: number; hidden?: boolean}): SmokeCheck => ({
    name: 'canvas-follows', interacts: true, async run(page) {
      if (!page.setViewportSize) return ['the page cannot change its viewport size (setViewportSize)']
      const before = page.viewportSize?.() ?? null
      const args = {host: options.host, canvas: options.canvas ?? null, maxRatio: options.maxRatio ?? 2, tolerance: options.tolerance ?? 1, frames: 3}
      const problems: string[] = []
      const sizes = options.sizes ?? [[900, 700], [1440, 900], [390, 844], [844, 390]]
      try {
        for (const [width, height] of sizes) {
          await page.setViewportSize({width, height})
          const wrong = await page.evaluate(canvasFit, args)
          if (wrong) problems.push(`at ${width}x${height}: ${wrong}`)
        }
        if (options.hidden !== false) {
          await page.evaluate((host: string) => { const element = document.querySelector(host) as HTMLElement | null; if (element) element.style.display = 'none' }, options.host)
          await page.setViewportSize({width: 1000, height: 760})
          await page.evaluate((host: string) => { const element = document.querySelector(host) as HTMLElement | null; if (element) element.style.display = '' }, options.host)
          const wrong = await page.evaluate(canvasFit, args)
          if (wrong) problems.push(`shown again at 1000x760: ${wrong}`)
        }
      } finally { if (before) await page.setViewportSize(before) }
      return problems
    },
  }),
  /**
   * The texts drawn with `fillText` on canvases inside `within` (recorded from the start by an init script) do not meet
   * the elements of `keepOut` (the controls laid over a map) and, with `overlap`, not each other. The last `last`
   * texts drawn count (default 80: the last frame or two).
   */
  canvasText: (options: {within: string; keepOut?: readonly string[]; overlap?: boolean; last?: number}): SmokeCheck => ({
    name: 'canvas-text', init: `(${recordCanvasText})(${JSON.stringify(options.within)})`,
    async run(page) {
      return page.evaluate(canvasTextProblems, {within: options.within, keepOut: [...options.keepOut ?? []], last: options.last ?? 80, overlap: options.overlap ?? false, frames: 2})
    },
  }),
  /** 0.26.0: the document title has/does not have this text or RegExp (waits up to 5 s for a client-side title). */
  title: (options: string | RegExp | {has?: string | RegExp; not?: string | RegExp}): SmokeCheck => ({name: 'title', async run(page) {
    const want = typeof options === 'string' || options instanceof RegExp ? {has: options} : options
    try { await expectNow(page as unknown as FlowPage, {...want.has !== undefined ? {title: want.has} : {}, ...want.not !== undefined ? {notTitle: want.not} : {}}); return [] } catch (error) { return [String((error as Error).message).replace(/^expected: /, '')] }
  }}),
  /** 0.26.0: the first element of `selector` (default `main h1, h1`) is visible and its text is not empty. */
  heading: (selector = 'main h1, h1'): SmokeCheck => ({name: 'heading', async run(page, visit) {
    const heading = (page as unknown as FlowPage).locator(selector).first()
    try { await heading.waitFor({state: 'visible', timeout: Math.min(visit.timeoutMs, 10000)}) } catch { return [`${selector} not visible`] }
    return ((await heading.textContent()) ?? '').trim() ? [] : [`${selector} is empty`]
  }}),
  /** The page does not scroll sideways (by more than `tolerance` CSS pixels, default 1). */
  noSideScroll: (tolerance = 1): SmokeCheck => ({
    name: 'side-scroll', async run(page) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth, null)
      return overflow > tolerance ? [`scrolls sideways by ${overflow}px`] : []
    },
  }),
}

/**
 * The built-in checks a route asks for with `selector`, `text`, `mark` and `canvas`; 0.24.0 also `canvasFollows`,
 * `canvasText` and `noSideScroll`, for a route's or the run's `checks`.
 */
export const SMOKE_CHECKS = {
  ...layoutChecks,
  // 0.49: accessibility (./a11y): the WCAG 2.2 AA audit, its contrast rule in light and dark, and a walk with Tab.
  a11y: a11yCheck,
  contrast: contrastCheck,
  keyboard: keyboardCheck,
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
  if (route.title !== undefined) checks.push(SMOKE_CHECKS.title(route.title))
  if (route.heading) checks.push(SMOKE_CHECKS.heading(route.heading === true ? undefined : route.heading))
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

type ShotOptions = Parameters<SmokePage['screenshot']>[0]
const sameBytes = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
/**
 * A screenshot of a settled render (0.32): waits for the fonts and the images of the document, then captures `frames`
 * animation frames apart until two captures in a row are equal, or `timeoutMs` has passed. Canvas and WebGL frames are
 * invisible to the DOM, so the pixels themselves are compared. Returns the last capture and whether it settled, or
 * undefined for a page whose `screenshot` gives no bytes (the caller then takes it once, as before).
 */
export async function settledScreenshot(page: SmokePage, options: ShotOptions, settle: SmokeSettle = {}): Promise<{bytes: Uint8Array; settled: boolean} | undefined> {
  const frames = Math.max(1, Math.floor(settle.frames ?? 2)), deadline = Date.now() + Math.max(0, settle.timeoutMs ?? 2000)
  const later = (count: number) => page.evaluate(async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame)
  }, count)
  try {
    await page.evaluate(async (ms: number) => {
      // Limited inside the page as well, so that a font or an image that never loads cannot hold the shot.
      const stop = new Promise(done => setTimeout(done, ms))
      const fonts = (document as Document & {fonts?: {ready: Promise<unknown>}}).fonts?.ready
      const images = Array.from(document.images, image => image.complete ? null : image.decode().catch(() => {}))
      await Promise.race([Promise.all([fonts, ...images]), stop])
    }, Math.max(0, deadline - Date.now()))
    await later(frames)
  } catch { /* a page without a document to wait on is shot as it is */ }
  const first = await page.screenshot(options)
  if (!(first instanceof Uint8Array)) return undefined
  let last: Uint8Array = first
  for (;;) {
    if (Date.now() >= deadline) return {bytes: last, settled: false}
    try { await later(frames) } catch { return {bytes: last, settled: false} }
    const next = await page.screenshot(options)
    if (!(next instanceof Uint8Array)) return undefined
    if (sameBytes(next, last)) return {bytes: next, settled: true}
    last = next
  }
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
  let skipped: string | undefined
  try {
    if (!origin) {
      if (!options.dir) throw new TypeError('runSmoke: pass dir (a build to serve) or origin')
      const how = options.serve ?? 'vercel'
      served = typeof how === 'function' ? await how(options.dir)
        : how === 'static' ? await serveStatic(options.dir, {...options.serveOptions})
        : await serveVercel({...options.serveOptions, dir: options.dir, config: options.vercel})
      origin = served.origin
    }
    if (!browser) {
      perf = options.perf ?? await loadPerf()
      try { browser = await perf.launchBrowser(options.executablePath, {closeTimeoutMs: options.closeTimeoutMs}) } catch (error) {
        if (!options.skipWithoutBrowser) throw error
        skipped = String((error as Error)?.message ?? error).split('\n')[0]
        return {ok: true, pages, problems: [], origin, closed: null, skipped}
      }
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
          const shots: string[] = [], unsettled: string[] = []
          const settle = options.settle === false ? null : options.settle ?? {}
          // 0.32: a screenshot of the settled render, written to `path` when given; its bytes when the page gives them.
          const capture = async (shot: ShotOptions, path: string | undefined, name: string): Promise<unknown> => {
            const steady = settle ? await settledScreenshot(page, shot, settle) : undefined
            if (!steady) return page.screenshot({...shot, ...(path ? {path} : {})})
            if (!steady.settled) unsettled.push(path ?? name)
            if (path) writeFileSync(path, steady.bytes)
            return steady.bytes
          }
          const when = route.screenshot === undefined ? options.screenshotAt ?? 'end' : route.screenshot
          const shotName = `${viewportName}-${route.name ?? smokeName(route.path)}`
          const shoot = async (suffix: string) => {
            if (!options.screenshots || when === false) return
            const path = join(options.screenshots, `${shotName}${suffix}.png`)
            await capture({}, path, shotName + suffix)
            shots.push(path)
          }
          // 0.25.0: the fixed view against its baseline, taken at the ready point (the route's `ready` shot when it has one).
          const baseline = options.baseline && route.baseline !== false ? {...options.baseline, ...route.baseline} : null
          let compared: BaselineResult | undefined
          let steps: SmokeStepResult[] | undefined
          const compare = async () => {
            if (!baseline) return
            const takesReady = options.screenshots && (when === 'ready' || when === 'both')
            const path = takesReady ? join(options.screenshots!, `${shotName}.png`) : undefined
            const bytes = await capture({animations: 'disabled', caret: 'hide', ...(baseline.mask?.length ? {mask: baseline.mask.map(selector => page.locator(selector)) as never[]} : {})}, path, shotName)
            if (path) shots.push(path)
            if (!(bytes instanceof Uint8Array)) throw new TypeError('baseline: the page\'s screenshot() gave no PNG bytes')
            const diffs = baseline.diffs === false ? undefined : baseline.diffs ?? join(baseline.dir, 'diff')
            compared = compareWithBaseline(bytes, join(baseline.dir, `${shotName}.png`), {...baseline, ...(diffs ? {diffPath: join(diffs, `${shotName}.png`)} : {})})
            const problem = baselineProblem(compared, baseline)
            if (problem) problems.push(`baseline: ${problem}`)
          }
          const runChecks = async (checks: readonly SmokeCheck[]) => {
            for (const check of checks) {
              try {
                const found = await check.run(page, visit)
                for (const problem of found ?? []) problems.push(`${check.name}: ${problem}`)
              } catch (error) { problems.push(`${check.name}: ${String((error as Error)?.message ?? error).split('\n')[0]}`) }
            }
          }
          const all = [...checksOf(route, options.mark), ...(route.checks ?? []), ...(options.checks ?? [])]
          const work = (async () => {
            for (const check of all) if (check.init) {
              if (!page.addInitScript) throw new Error(`check ${check.name} needs page.addInitScript`)
              await page.addInitScript({content: check.init})
            }
            const response = await page.goto(url, {waitUntil: options.waitUntil ?? 'load', timeout: timeoutMs})
            if (response && response.status() >= 400) return
            // Checks that wait or read, the fixed view's screenshot, then what interacts (#146).
            await runChecks(all.filter(check => !check.interacts))
            if (baseline) await compare()
            else if (when === 'ready' || when === 'both') await shoot('')
            await runChecks(all.filter(check => check.interacts))
            if (route.steps?.length) {
              steps = await runSmokeSteps(page as unknown as FlowPage, route.steps, {...visit, path: route.path, origin})
              for (const step of steps) if (!step.ok && !step.skipped) problems.push(`step "${step.name}": ${step.error}`)
              if (steps.some(step => !step.ok && !step.skipped)) { await page.waitForTimeout(options.settleMs ?? 300); if (when === 'end') await shoot(''); return }
            }
            if (route.act) await route.act(page as SmokePage & FlowPage, visit)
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
          const result: SmokePageResult = {path: route.path, viewport: viewportName, problems, ms: Date.now() - started, ...(shots.length ? {screenshot: shots[0], screenshots: shots} : {}), ...(compared ? {baseline: compared} : {}), ...(steps ? {steps} : {}), ...(unsettled.length ? {unsettled} : {})}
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
  let baselines: SmokeReport['baselines']
  if (options.baseline) {
    baselines = {match: [], differs: [], size: [], created: [], updated: []}
    for (const page of pages) if (page.baseline) baselines[page.baseline.status].push(`${page.viewport} ${page.path}`)
  }
  return {ok: problems.length === 0, pages, problems, origin, closed, ...(baselines ? {baselines} : {})}
}
