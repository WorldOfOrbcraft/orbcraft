// Page measurements of a built site against budgets (0.18.0): `orbcraft-site perf`. It serves the build as vercel.json
// says (./serve) and measures each page with ./perf's measurePages (headless Chromium, a phone preset, the median of
// several runs: FCP, LCP, the page's first-frame mark, TBT, transfer and requests), the measure the library's own perf
// runs use. It stands in for the sites' Lighthouse scripts, without Lighthouse: there is no score and no CLS, and the
// numbers are comparable between sites and versions because the preset and the median are fixed. Node only.

import type {SiteIssue, VercelConfig} from './vercel'

/** Upper limits of a page's medians; any unset is not checked. Milliseconds, kB (1,000 bytes as ./perf counts) and counts. */
export interface PerfBudget {fcp?: number; lcp?: number; mark?: number; tbt?: number; kb?: number; scriptKb?: number; requests?: number}
/** One page's medians, as ./perf's measurePages gives them. */
export interface PerfMeasure {page: string; preset: string; runs: number; fcp: number | null; lcp: number | null; mark: number | null; markName: string | null; marked: number; /** 0.19.0: runs that failed (a crashed page); the medians are of the others. */ failed?: number; tbt: number | null; kb: number | null; scriptKb: number | null; requests: number | null}
export interface SitePerfOptions {
  /** Paths to measure; default the configuration's routes, else `/`. */
  pages?: readonly string[]
  /** Default 5. */
  runs?: number
  /** A ./perf preset name (`mobile`, the default; `mobile-devtools`, `desktop`, `none`). */
  preset?: string
  /** The page's first-frame `performance.mark`; default `map-drawn`; null for none. */
  mark?: string | null
  settleMs?: number
  timeoutMs?: number
  /** One budget for every page, or budgets by page path (`'*'` for the rest). */
  budgets?: PerfBudget | Readonly<Record<string, PerfBudget>>
  /** A page whose mark was not set in every run is an error. Default true when `mark` names one (./perf looks for `map-drawn` otherwise, not required). */
  requireMark?: boolean
}
/** The parts of ./perf (scripts/phone-perf.mjs) used here. */
export interface PerfMeasureModule {
  measurePages(options: Record<string, unknown>): Promise<(PerfMeasure & {samples?: unknown[]})[]>
  launchBrowser(executablePath?: string): Promise<unknown>
  closeBrowser(browser: unknown): Promise<unknown>
}

const METRICS: readonly (keyof PerfBudget)[] = ['fcp', 'lcp', 'mark', 'tbt', 'kb', 'scriptKb', 'requests']
const UNITS: Record<keyof PerfBudget, string> = {fcp: 'ms', lcp: 'ms', mark: 'ms', tbt: 'ms', kb: 'kB', scriptKb: 'kB', requests: ''}
const isByPage = (budgets: SitePerfOptions['budgets']): budgets is Readonly<Record<string, PerfBudget>> =>
  !!budgets && Object.keys(budgets).some(key => key.startsWith('/') || key === '*')

/** The issues of measured pages against budgets: a median over its limit, a mark that was not set. */
export function checkPerfBudgets(measures: readonly PerfMeasure[], budgets: SitePerfOptions['budgets'], options: {requireMark?: boolean} = {}): SiteIssue[] {
  const issues: SiteIssue[] = []
  for (const row of measures) {
    const budget = isByPage(budgets) ? budgets[row.page] ?? budgets['*'] : budgets
    const failed = row.failed ?? 0
    if (failed) issues.push({checker: 'perf', severity: failed >= row.runs ? 'error' : 'warning', file: row.page, message: `${failed} of ${row.runs} runs failed (a crashed page or a time limit)${failed >= row.runs ? '' : '; the medians are of the others'}`})
    if (options.requireMark && row.markName && row.marked < row.runs - failed) issues.push({checker: 'perf', severity: 'error', file: row.page, message: `mark ${row.markName} set in ${row.marked} of ${row.runs - failed} runs`})
    if (!budget) continue
    for (const metric of METRICS) {
      const limit = budget[metric], value = row[metric]
      if (limit === undefined) continue
      if (value === null) issues.push({checker: 'perf', severity: 'warning', file: row.page, message: `${metric} was not measured`})
      else if (value > limit) issues.push({checker: 'perf', severity: 'error', file: row.page, message: `${metric} ${value}${UNITS[metric]} > budget ${limit}${UNITS[metric]} (${row.preset}, median of ${row.runs})`})
    }
  }
  return issues
}

/** Loads scripts/phone-perf.mjs from beside this package (two folders up from dist/site/ or src/site/). */
async function loadMeasure(): Promise<PerfMeasureModule> {
  const href = new URL(['..', '..', 'scripts', 'phone-perf.mjs'].join('/'), import.meta.url).href
  return await import(/* @vite-ignore */ href) as PerfMeasureModule
}

/**
 * Measures a built site (`dist`, served as `vercel` says) or a running one (`origin`) and checks the budgets. The
 * server it starts is closed before it resolves.
 */
export async function measureSite(options: SitePerfOptions & {dist?: string; vercel?: VercelConfig; origin?: string; perf?: PerfMeasureModule; browser?: unknown; executablePath?: string; onPage?: (row: PerfMeasure) => void}): Promise<{measures: PerfMeasure[]; issues: SiteIssue[]; ok: boolean}> {
  const perf = options.perf ?? await loadMeasure()
  let served: {origin: string; close(): Promise<void>} | null = null
  if (!options.origin) {
    if (!options.dist) throw new TypeError('measureSite: pass dist or origin')
    const {serveVercel} = await import('./serve')
    served = await serveVercel({dir: options.dist, config: options.vercel})
  }
  const browser = options.browser ?? await perf.launchBrowser(options.executablePath)
  try {
    const pages = options.pages?.length ? options.pages : ['/']
    const measures: PerfMeasure[] = []
    // One page at a time, so each is reported as soon as it is measured.
    for (const page of pages) {
      const [row] = await perf.measurePages({origin: options.origin ?? served!.origin, pages: [page], runs: options.runs ?? 5, preset: options.preset ?? 'mobile',
        ...(options.mark !== undefined ? {mark: options.mark} : {}), settleMs: options.settleMs, timeoutMs: options.timeoutMs, browser})
      const {samples: _, ...measure} = row
      measures.push(measure)
      options.onPage?.(measure)
    }
    const issues = checkPerfBudgets(measures, options.budgets, {requireMark: options.requireMark ?? typeof options.mark === 'string'})
    return {measures, issues, ok: !issues.some(issue => issue.severity === 'error')}
  } finally {
    if (!options.browser) await perf.closeBrowser(browser)
    await served?.close()
  }
}

