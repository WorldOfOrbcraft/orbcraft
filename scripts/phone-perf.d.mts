// Types of scripts/phone-perf.mjs (the `./perf` export, Node only).
import type {Browser} from 'playwright-core'
import type {InteractionStep, InteractionTiming, InteractionsByPage, InteractionsConfig, PerfStage} from '../dist/types/perf/steps'
import type {OnTheFlyCompression} from '../dist/types/site/serve'
export type {InteractionStep, InteractionTiming, InteractionsByPage, InteractionsConfig, PerfStage}
/** 0.25.0: on-the-fly compression of the local server: a Brotli quality, or ./site's `{br, gzip, types}`. */
export type ServeCompress = number | OnTheFlyCompression
export interface PhonePreset {
  viewport: {width: number; height: number}
  deviceScaleFactor: number
  isMobile: boolean
  hasTouch: boolean
  /** Processor slowdown (4 = four times slower). */
  cpu: number
  /** Added round trip per request, milliseconds. */
  rttMs: number
  /** Throughputs in kbit/s of 1,024 bits; 0 for none. */
  downKbps: number
  upKbps: number
}
export declare const PRESETS: {mobile: PhonePreset; 'mobile-devtools': PhonePreset; desktop: PhonePreset; none: PhonePreset}
export declare function median(values: readonly (number | null | undefined)[]): number | null
/**
 * Serves a folder: a path without an extension falls back to `.html`, `/index.html` and the root page; `.br`/`.gz`
 * beside a file are sent compressed; since 0.20.0 (#157) the layout of precompressAssets (`assets-br/`,
 * `assets-identity/` for `/assets/…`) is served too.
 */
export declare function serveStatic(dir: string, options?: {port?: number; /** 0.25.0 */ compress?: ServeCompress}): Promise<{origin: string; close(): Promise<void>}>
/**
 * 0.20.0 (#157): serves a build for measuring: `site` (a site.config's build as deployed, ./site `siteServeConfig`),
 * `vercel` (a vercel.json applied to `dist`) or `static`; without `serve`, `site` or `vercel`, looks beside `dist` for a
 * site.config.* whose build it is, then a vercel.json. Needs the built package (dist) for `site` and `vercel`.
 */
export declare function serveBuild(options: {dist?: string; site?: string | true; vercel?: string; serve?: 'static' | 'vercel' | 'site'; port?: number; /** 0.25.0: `--compress` */ compress?: ServeCompress}):
  Promise<{origin: string; close(): Promise<void>; how: 'static' | 'vercel' | 'site'; dir: string; config?: string}>
/** 0.20.0 (#176): the command's usage, printed by --help. */
export declare const USAGE: string
/** 0.20.0 (#176): the command's flags; throws on an unknown argument or without one of --url, --dist, --site (unless --help). */
export declare function parseArgs(argv: readonly string[]): Record<string, string | true>
/** 0.20.0 (#163): each step's medians over the samples that timed it. */
export declare function interactionMedians(samples: readonly Visit[]): InteractionMedian[]
/** 0.25.0: each stage's median over the samples that reached it, and how many did. */
export declare function stageMedians(samples: readonly Visit[], stages: readonly {name: string}[]): Record<string, StageMedian>
export interface StageMedian {ms: number | null; reached: number}
/** 0.25.0: `--stages`, JSON or a file of stages; undefined without a value. Throws on a stage without name or until. */
export declare function stagesArg(value?: string): Promise<PerfStage[] | undefined>
/** 0.25.0: `--compress`, a Brotli quality from 0 to 11 (3 when given without a value). */
export declare function compressArg(value?: string | true): number | undefined
export interface InteractionMedian {
  name: string
  runs: number
  failed: number
  inputs: number | null
  latencyP95: number | null
  latencyMax: number | null
  frameGapP95: number | null
  blockingMs: number | null
  /** 0.25.0: with the step's `until`, the median time from the end of its input to that stage. */
  untilMs?: number | null
  error?: string
}
/** How long a close may take before the process tree is ended, milliseconds (10000). */
export declare const CLOSE_TIMEOUT_MS: number
/** True while a process with this id runs. */
export declare function processAlive(pid: number): boolean
/**
 * Ends a process and every process it started (`taskkill /PID <pid> /T /F` on Windows, `pgrep -P` and SIGKILL
 * elsewhere). True when the process no longer runs afterwards.
 */
export declare function killProcessTree(pid: number | undefined): boolean
/**
 * A Playwright Chromium browser, run as a browser server whose process is known; its `close()` is `closeBrowser`
 * (since 0.16.0, #93).
 */
export declare function launchBrowser(executablePath?: string, options?: {closeTimeoutMs?: number; /** 0.26.0: also open Chrome's remote debugging port (see `browserDebugPort`). */ debugPort?: boolean}): Promise<Browser>
/** 0.26.0: the remote debugging port of a browser that `launchBrowser({debugPort: true})` started; undefined for others. */
export declare function browserDebugPort(browser: unknown): number | undefined
/**
 * Closes a browser within `timeoutMs` (default 10 s) and otherwise ends its process tree: a browser of
 * launchBrowser, or any object with `close()` and the `pid` of its process.
 */
export declare function closeBrowser(browser: {close(): Promise<unknown>}, options?: {timeoutMs?: number; pid?: number}): Promise<{closed: boolean; killed: boolean}>
/** The process id of a browser that launchBrowser started; undefined for others (0.19.0). */
export declare function browserPid(browser: unknown): number | undefined
/**
 * The page paths of a `--pages` value (0.19.0, #134): split at `,` and `;`, a missing leading `/` added, and a path
 * that Git Bash's MSYS layer rewrote (`C:/Program Files/Git/map`) turned back into `/map`. Throws on another drive path.
 */
export declare function pagePaths(value: string, env?: Record<string, string | undefined>): string[]
export interface VisitOptions {
  /** Default 'mobile'. */
  preset?: keyof typeof PRESETS | PhonePreset
  /** Name of the page's first-frame `performance.mark`. Default 'map-drawn'; null for none. */
  mark?: string | null
  /** Wait after load (and the mark) for late paints, milliseconds. Default 1500. */
  settleMs?: number
  /** Default 60000. A visit as a whole may take twice this and `settleMs`. */
  timeoutMs?: number
  /** How long closing a context or the browser may take before the browser's process tree is ended. Default 10000. */
  closeTimeoutMs?: number
  /**
   * 0.20.0 (#163): steps timed after the mark and settling (./perf/steps): true for the default ones (a tap, a drag, a
   * wheel turn on the canvas), the steps, or `{map, steps, settleMs}`.
   */
  interactions?: boolean | readonly InteractionStep[] | {map?: string; steps?: readonly InteractionStep[]; settleMs?: number}
  /** 0.25.0: stages of the site's own, timed after the mark (./perf/steps `measureStages`). */
  stages?: readonly PerfStage[]
}
export interface Visit {
  /** 0.19.0: set on a failed sample (a crashed page, a time limit, a browser gone), which has no measures. */
  error?: string
  fcp: number | null
  lcp: number | null
  /** Start time of the mark, or null when the page did not set it in time. */
  mark: number | null
  /** Blocking time after FCP: what each long task runs beyond 50 ms. */
  tbt: number
  /** 0.23.0: cumulative layout shift (the largest session window). */
  cls?: number
  kb: number
  scriptKb: number
  requests: number
  /** 0.20.0: with `interactions`, each step's timing in this visit. */
  interactions?: InteractionTiming[]
  /** 0.25.0: with `stages`, each stage's milliseconds (null when it was not reached). */
  stages?: Record<string, number | null>
}
export declare function visit(browser: Browser, url: string, options?: VisitOptions): Promise<Visit>
export interface PageMeasure {
  page: string
  preset: string
  runs: number
  fcp: number | null
  lcp: number | null
  mark: number | null
  markName: string | null
  /** Runs in which the mark was set. */
  marked: number
  /** 0.19.0 (#121): runs that failed (their samples carry `error`); the medians are of the others. */
  failed: number
  tbt: number | null
  /** 0.23.0: median cumulative layout shift. */
  cls: number | null
  kb: number | null
  scriptKb: number | null
  requests: number | null
  /** 0.20.0: with `interactions`, each step's medians over the runs. */
  interactions?: InteractionMedian[]
  /** 0.25.0: with `stages`, each stage's median over the runs that reached it. */
  stages?: Record<string, StageMedian>
  samples: Visit[]
}
export declare function measurePages(options: Omit<VisitOptions, 'interactions'> & {
  /**
   * 0.27.0: as VisitOptions' `interactions`, or steps by page (./perf/steps `InteractionsByPage`: keys are page paths or
   * patterns with `*`; `false` for a page that takes none). Without by-page keys every page takes the same, as before.
   * A page that takes none has no `interactions` in its row.
   */
  interactions?: InteractionsConfig
  origin: string
  pages?: readonly string[]
  /** Default 5. */
  runs?: number
  browser?: Browser
  executablePath?: string
  /** 0.19.0: told of each failed run, which is recorded and passed over. */
  onFailure?: (failure: {page: string; run: number; error: unknown}) => void
}): Promise<PageMeasure[]>
