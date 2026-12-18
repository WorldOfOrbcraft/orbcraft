// Page measurements of a built site against budgets (0.18.0; 0.25.0: a median over its budget is a warning unless
// `overBudget: 'error'`): `orbcraft-site perf`. It serves the build as vercel.json
// says (./serve) and measures each page with ./perf's measurePages (headless Chromium, a phone preset, the median of
// several runs: FCP, LCP, the page's first-frame mark, TBT, transfer and requests), the measure the library's own perf
// runs use. It stands in for the sites' Lighthouse scripts, without Lighthouse: there is no score and no CLS, and the
// numbers are comparable between sites and versions because the preset and the median are fixed. Node only.

import type {InteractionsByPage, InteractionStep, PerfStage} from '../perf/steps'
import {withMeasureOrigin} from './measureOrigin'
import type {ServeCommonOptions} from './serve'
import type {SiteIssue, VercelConfig} from './vercel'

/** Upper limits of a page's medians; any unset is not checked. Milliseconds, kB (1,000 bytes as ./perf counts) and counts. */
export interface PerfBudget {
  fcp?: number; lcp?: number; mark?: number; tbt?: number; kb?: number; scriptKb?: number; requests?: number
  /** 0.20.0 (#163): each timed step's latency p95 (input to the end of the next frame), milliseconds. */
  interaction?: number
  /** 0.20.0: each timed step's frame gap p95, milliseconds. */
  frameGap?: number
}
/** 0.20.0 (#163): one step's medians over the runs, as ./perf's measurePages gives them with `interactions`. */
export interface InteractionMeasure {name: string; runs: number; failed: number; inputs: number | null; latencyP95: number | null; latencyMax: number | null; frameGapP95: number | null; blockingMs: number | null; /** 0.25.0: with the step's `until`. */ untilMs?: number | null; error?: string}
/**
 * What to time on each page: true for the default steps, the steps, or the map they act on with them; 0.27.0: or steps by
 * page (`{'/': {map: 'canvas', steps}, '/entries/*': false}`: keys are page paths or patterns with `*`, `false` for a page
 * without a map; ./perf/steps `InteractionsByPage`), the same rules in `orbcraft-phone-perf --site`.
 */
export type PerfInteractions = boolean | readonly InteractionStep[] | {map?: string; steps?: readonly InteractionStep[]; settleMs?: number} | InteractionsByPage
/** One page's medians, as ./perf's measurePages gives them. */
export interface PerfMeasure {page: string; preset: string; runs: number; fcp: number | null; lcp: number | null; mark: number | null; markName: string | null; marked: number; /** 0.19.0: runs that failed (a crashed page); the medians are of the others. */ failed?: number; tbt: number | null; kb: number | null; scriptKb: number | null; requests: number | null
  /** 0.20.0: with `interactions`, each step's medians. */
  interactions?: InteractionMeasure[]
  /** 0.25.0: with `stages`, each stage's median over the runs that reached it, and how many did. */
  stages?: Record<string, {ms: number | null; reached: number}>}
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
  /**
   * 0.25.0: the severity of a median over its budget. `warning` (the default) reports it and leaves `ok` alone;
   * `error` fails the report and `orbcraft-site perf`, as before 0.25.0. Failed runs and a missing mark are errors either way.
   */
  overBudget?: 'warning' | 'error'
  /**
   * 0.20.0 (#163): steps timed on each page after its mark (./perf/steps: tap, drag, wheel, select, press, click, wait,
   * or a function of the site's own), the same descriptions mapInteraction takes; checked against `interaction` and
   * `frameGap` budgets.
   */
  interactions?: PerfInteractions
  /**
   * 0.25.0 (azeroth): moments of the site's own timed on each page after its mark: from the navigation (or a `from`
   * mark) to `until`, a mark, a visible selector or a fetched resource (./perf/steps `PerfStage`). Reported with
   * the page (no limit is set on them); a stage not reached in every run is a warning, one never reached an error.
   */
  stages?: readonly PerfStage[]
  /** A page whose mark was not set in every run is an error. Default true when `mark` names one (./perf looks for `map-drawn` otherwise, not required). */
  requireMark?: boolean
}
/** The parts of ./perf (scripts/phone-perf.mjs) used here. */
export interface PerfMeasureModule {
  measurePages(options: Record<string, unknown>): Promise<(PerfMeasure & {samples?: unknown[]})[]>
  launchBrowser(executablePath?: string): Promise<unknown>
  closeBrowser(browser: unknown): Promise<unknown>
}

const METRICS = ['fcp', 'lcp', 'mark', 'tbt', 'kb', 'scriptKb', 'requests'] as const
const UNITS: Record<(typeof METRICS)[number], string> = {fcp: 'ms', lcp: 'ms', mark: 'ms', tbt: 'ms', kb: 'kB', scriptKb: 'kB', requests: ''}
const isByPage = (budgets: SitePerfOptions['budgets']): budgets is Readonly<Record<string, PerfBudget>> =>
  !!budgets && Object.keys(budgets).some(key => key.startsWith('/') || key === '*')

/**
 * The issues of measured pages against budgets: a median over its limit (a warning, or an error with
 * `overBudget: 'error'`), a mark that was not set, runs that failed.
 */
export function checkPerfBudgets(measures: readonly PerfMeasure[], budgets: SitePerfOptions['budgets'], options: {requireMark?: boolean; overBudget?: 'warning' | 'error'} = {}): SiteIssue[] {
  const issues: SiteIssue[] = []
  const over = options.overBudget ?? 'warning'
  for (const row of measures) {
    const budget = isByPage(budgets) ? budgets[row.page] ?? budgets['*'] : budgets
    const failed = row.failed ?? 0
    if (failed) issues.push({checker: 'perf', severity: failed >= row.runs ? 'error' : 'warning', file: row.page, message: `${failed} of ${row.runs} runs failed (a crashed page or a time limit)${failed >= row.runs ? '' : '; the medians are of the others'}`})
    if (options.requireMark && row.markName && row.marked < row.runs - failed) issues.push({checker: 'perf', severity: 'error', file: row.page, message: `mark ${row.markName} set in ${row.marked} of ${row.runs - failed} runs`})
    if (budget) for (const metric of METRICS) {
      const limit = budget[metric], value = row[metric]
      if (limit === undefined) continue
      if (value === null) issues.push({checker: 'perf', severity: 'warning', file: row.page, message: `${metric} was not measured`})
      else if (value > limit) issues.push({checker: 'perf', severity: over, file: row.page, message: `${metric} ${value}${UNITS[metric]} > budget ${limit}${UNITS[metric]} (${row.preset}, median of ${row.runs})`})
    }
    for (const [name, stage] of Object.entries(row.stages ?? {})) {
      // 0.25.0: stages are reported, not limited; one that the page did not reach is.
      const ran = row.runs - failed
      if (stage.reached < ran) issues.push({checker: 'perf', severity: stage.reached ? 'warning' : 'error', file: row.page, message: `stage ${name} reached in ${stage.reached} of ${ran} runs`})
    }
    if (!budget) continue
    for (const step of row.interactions ?? []) {
      if (step.failed) issues.push({checker: 'perf', severity: step.failed >= step.runs ? 'error' : 'warning', file: row.page, message: `${step.name}: failed in ${step.failed} of ${step.runs} runs (${step.error})`})
      for (const [limit, value, what] of [[budget.interaction, step.latencyP95, 'latency p95'], [budget.frameGap, step.frameGapP95, 'frame gap p95']] as const) {
        if (limit !== undefined && value !== null && value > limit) issues.push({checker: 'perf', severity: over, file: row.page, message: `${step.name}: ${what} ${value}ms > budget ${limit}ms (${row.preset}, median of ${step.runs})`})
      }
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
 * server it starts and the browser it launches are closed before it resolves or rejects, whichever step fails.
 */
export async function measureSite(options: SitePerfOptions & {dist?: string; vercel?: VercelConfig; /** 0.24.0: options of the server started (`compress: 3`). */ serveOptions?: Omit<ServeCommonOptions, 'port' | 'onRequest'>; origin?: string; perf?: PerfMeasureModule; browser?: unknown; executablePath?: string; onPage?: (row: PerfMeasure) => void}): Promise<{measures: PerfMeasure[]; issues: SiteIssue[]; ok: boolean}> {
  const perf = options.perf ?? await loadMeasure()
  // The server (for `dist`) and the browser are opened and closed by ./measureOrigin: both are closed when the browser
  // fails to start or to close; a browser passed in is left to its owner.
  return await withMeasureOrigin('measureSite', {origin: options.origin, dist: options.dist, vercel: options.vercel, serveOptions: options.serveOptions}, {launch: async () => options.browser ?? await perf.launchBrowser(options.executablePath), close: options.browser ? undefined : browser => perf.closeBrowser(browser)}, async (origin, browser) => {
    const pages = options.pages?.length ? options.pages : ['/']
    const measures: PerfMeasure[] = []
    // One page at a time, so each is reported as soon as it is measured.
    for (const page of pages) {
      const [row] = await perf.measurePages({origin, pages: [page], runs: options.runs ?? 5, preset: options.preset ?? 'mobile',
        ...(options.mark !== undefined ? {mark: options.mark} : {}), settleMs: options.settleMs, timeoutMs: options.timeoutMs, browser,
        ...(options.interactions ? {interactions: options.interactions} : {}), ...(options.stages?.length ? {stages: options.stages} : {})})
      const {samples: _, ...measure} = row
      measures.push(measure)
      options.onPage?.(measure)
    }
    const issues = checkPerfBudgets(measures, options.budgets, {requireMark: options.requireMark ?? typeof options.mark === 'string', overBudget: options.overBudget})
    return {measures, issues, ok: !issues.some(issue => issue.severity === 'error')}
  })
}

