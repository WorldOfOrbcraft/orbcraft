// Lighthouse scores of a built site (0.26.0, paradox-atlas: its scripts/perf/lighthouse.ts could not move to `./perf`,
// which times pages and gives no scores). What Lighthouse is, here: the real thing — the `lighthouse` package, which a
// site installs itself (an optional peer: the library does not carry its 100 MB) — run on the page as the site's
// vercel.json serves it, in the browser that ./perf starts and ends (the process tree of Chrome is ended by its pid
// when it does not close), over the debugging port that browser opens. The numbers are Lighthouse's, with its own
// throttling (simulated: `mobile` is its default emulated phone on slow 4G, `desktop` its desktop configuration); they
// are not ./perf's, whose throttling is applied to the browser, and the two are not to be compared with each other.
// A score is an audit result of one lab run: several runs (`runs`) give a median, as ./perf does. Node only.

import {createRequire} from 'node:module'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {withMeasureOrigin} from './measureOrigin'
import type {PerfModule} from './smoke'
import type {ServeCommonOptions} from './serve'
import type {SiteIssue, VercelConfig} from './vercel'

/** The part of Lighthouse's result that is read. */
export interface LighthouseResult {
  lhr: {
    lighthouseVersion?: string
    finalDisplayedUrl?: string
    categories: Record<string, {score: number | null}>
    audits: Record<string, {numericValue?: number; score?: number | null}>
    runWarnings?: string[]
  }
}
/** `lighthouse(url, flags, config)`: the default export of the `lighthouse` package. */
export type LighthouseFunction = (url: string, flags: Record<string, unknown>, config?: unknown) => Promise<LighthouseResult | undefined>

export interface LighthouseOptions {
  /** Paths to measure; default `/`. */
  pages?: readonly string[]
  /** Runs per page; default 3 (the median is reported). */
  runs?: number
  /** `mobile` (Lighthouse's default: emulated phone, simulated slow 4G) or `desktop`. */
  preset?: 'mobile' | 'desktop'
  /** Categories to score; default `performance`. */
  categories?: readonly ('performance' | 'accessibility' | 'best-practices' | 'seo')[]
  /** Lowest score (0–1) per category, or one for `performance`: lower is a warning (an error with `onLow: 'error'`). */
  minScores?: number | Readonly<Record<string, number>>
  onLow?: 'warning' | 'error'
  /** Per page, milliseconds; default 120000. */
  timeoutMs?: number
  /** A site already running instead of a build. */
  origin?: string
  /** The `lighthouse` function; default the `lighthouse` package, imported when it is needed. */
  lighthouse?: LighthouseFunction
  /** Lighthouse's own configuration, in place of the preset's (`desktop` reads its `desktop-config.js`). */
  config?: unknown
  /** The ./perf module (scripts/phone-perf.mjs); default the one beside this package. */
  perf?: Pick<PerfModule, 'closeBrowser'> & {launchBrowser(executablePath?: string, options?: {closeTimeoutMs?: number; debugPort?: boolean}): Promise<unknown>; browserDebugPort(browser: unknown): number | undefined}
  executablePath?: string
  onPage?: (row: LighthouseRow) => void
}
export interface LighthouseRow {
  page: string
  preset: 'mobile' | 'desktop'
  runs: number
  failed: number
  /** The median score of each category, 0–1 (null when no run gave one). */
  scores: Record<string, number | null>
  /** The medians of the performance audits, milliseconds (`cls` unitless, `bytes` bytes); null when not measured. */
  metrics: {fcp: number | null; lcp: number | null; tbt: number | null; cls: number | null; speedIndex: number | null; bytes: number | null}
  /** The score of each run, by category (null for a run that failed). */
  samples: Record<string, (number | null)[]>
  version?: string
  /** Lighthouse's own warnings of its runs, once each. */
  warnings: string[]
  error?: string
}

const median = (values: readonly (number | null | undefined)[]): number | null => {
  const found = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b)
  return found.length ? (found.length % 2 ? found[(found.length - 1) / 2] : (found[found.length / 2 - 1] + found[found.length / 2]) / 2) : null
}

async function loadPerf(): Promise<NonNullable<LighthouseOptions['perf']>> {
  const href = new URL(['..', '..', 'scripts', 'phone-perf.mjs'].join('/'), import.meta.url).href
  return await import(/* @vite-ignore */ href) as NonNullable<LighthouseOptions['perf']>
}
/**
 * Imports a package of the site's: found from the working directory first (where the site installed it), then from
 * beside this library; resolved at run time, so that no bundler of a site's tries to include it (it is an optional peer).
 */
async function importFromSite(specifier: string): Promise<{default?: unknown}> {
  let found: string | undefined
  for (const base of [join(process.cwd(), 'noop.js'), import.meta.url]) {
    try { found = createRequire(base).resolve(specifier); break } catch { /* try the next place */ }
  }
  if (!found) throw new Error(`cannot find ${specifier} from ${process.cwd()}`)
  return await import(/* @vite-ignore */ pathToFileURL(found).href)
}
/** The `lighthouse` package's function, or an error that says what to install. */
async function loadLighthouse(): Promise<LighthouseFunction> {
  try {
    const module = await importFromSite('lighthouse')
    if (typeof module.default !== 'function') throw new TypeError('the lighthouse package has no default function')
    return module.default as LighthouseFunction
  } catch (error) {
    throw new Error(`Lighthouse scores need the lighthouse package (bun add -d lighthouse), or pass the function as \`lighthouse\`: ${String((error as Error)?.message ?? error).split('\n')[0]}`)
  }
}
async function desktopConfig(): Promise<unknown> {
  return (await importFromSite('lighthouse/core/config/desktop-config.js')).default
}

/**
 * Lighthouse scores of the pages of a build (`dist`, served as `vercel` says) or a running site (`origin`), one page at
 * a time. A run that Lighthouse fails (a page that never loads) counts in `failed`; with every run failed the row has
 * an `error` and the report is not ok. Scores under `minScores` are warnings (`onLow: 'error'` fails the report).
 */
export async function measureLighthouse(options: LighthouseOptions & {dist?: string; vercel?: VercelConfig; serveOptions?: Omit<ServeCommonOptions, 'port' | 'onRequest'>}): Promise<{rows: LighthouseRow[]; issues: SiteIssue[]; ok: boolean}> {
  const preset = options.preset ?? 'mobile', categories = [...options.categories ?? ['performance']], runs = options.runs ?? 3
  const lighthouse = options.lighthouse ?? await loadLighthouse()
  const config = options.config ?? (preset === 'desktop' && !options.lighthouse ? await desktopConfig() : undefined)
  const perf = options.perf ?? await loadPerf()
  const rows: LighthouseRow[] = [], issues: SiteIssue[] = []
  // The server (for `dist`) and the browser are opened and closed by ./measureOrigin, in the order, and both are
  // closed when the browser fails to start or to close.
  await withMeasureOrigin('measureLighthouse', {origin: options.origin, dist: options.dist, vercel: options.vercel, serveOptions: options.serveOptions}, {launch: async () => await perf.launchBrowser(options.executablePath, {debugPort: true}), close: browser => perf.closeBrowser(browser as never)}, async (served, browser) => {
    const origin = served.replace(/\/+$/, '')
    const port = perf.browserDebugPort(browser)
    if (!port) throw new Error('measureLighthouse: the browser has no debugging port (launch it with launchBrowser({debugPort: true}))')
    for (const page of options.pages?.length ? options.pages : ['/']) {
      const samples: Record<string, (number | null)[]> = Object.fromEntries(categories.map(category => [category, []]))
      const audit = {fcp: [] as (number | null)[], lcp: [] as (number | null)[], tbt: [] as (number | null)[], cls: [] as (number | null)[], speedIndex: [] as (number | null)[], bytes: [] as (number | null)[]}
      const warnings = new Set<string>()
      let failed = 0, version: string | undefined, error: string | undefined
      for (let run = 0; run < runs; run++) {
        try {
          const result = await Promise.race([
            lighthouse(origin + (page.startsWith('/') ? page : '/' + page), {port, output: 'json', logLevel: 'error', onlyCategories: categories, ...preset === 'desktop' && !config ? {formFactor: 'desktop', screenEmulation: {disabled: true}} : {}}, config),
            new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`Lighthouse took longer than ${options.timeoutMs ?? 120000} ms`)), options.timeoutMs ?? 120000).unref?.()),
          ])
          if (!result) throw new Error('Lighthouse gave no result')
          const {lhr} = result
          version ??= lhr.lighthouseVersion
          for (const warning of lhr.runWarnings ?? []) warnings.add(warning)
          for (const category of categories) samples[category].push(lhr.categories[category]?.score ?? null)
          const value = (id: string) => lhr.audits[id]?.numericValue ?? null
          audit.fcp.push(value('first-contentful-paint')); audit.lcp.push(value('largest-contentful-paint')); audit.tbt.push(value('total-blocking-time'))
          audit.cls.push(value('cumulative-layout-shift')); audit.speedIndex.push(value('speed-index')); audit.bytes.push(value('total-byte-weight'))
        } catch (cause) {
          failed++; error = String((cause as Error)?.message ?? cause).split('\n')[0]
          for (const category of categories) samples[category].push(null)
        }
      }
      const round = (value: number | null) => value === null ? null : Math.round(value)
      const row: LighthouseRow = {page, preset, runs, failed, scores: Object.fromEntries(categories.map(category => [category, median(samples[category])])), samples, warnings: [...warnings],
        metrics: {fcp: round(median(audit.fcp)), lcp: round(median(audit.lcp)), tbt: round(median(audit.tbt)), cls: median(audit.cls), speedIndex: round(median(audit.speedIndex)), bytes: round(median(audit.bytes))},
        ...(version ? {version} : {}), ...(failed ? {error} : {})}
      rows.push(row)
      options.onPage?.(row)
      if (failed) issues.push({checker: 'lighthouse', severity: failed >= runs ? 'error' : 'warning', file: page, message: `${failed} of ${runs} runs failed (${error})${failed >= runs ? '' : '; the medians are of the others'}`})
      const minimum = typeof options.minScores === 'number' ? {performance: options.minScores} : options.minScores ?? {}
      for (const [category, floor] of Object.entries(minimum)) {
        const score = row.scores[category]
        if (score !== null && score !== undefined && score < floor) issues.push({checker: 'lighthouse', severity: options.onLow ?? 'warning', file: page, message: `${category} score ${Math.round(score * 100)} < ${Math.round(floor * 100)} (${preset}, median of ${runs - failed})`})
      }
    }
  })
  return {rows, issues, ok: !issues.some(issue => issue.severity === 'error')}
}
