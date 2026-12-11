// Types of scripts/phone-perf.mjs (the `./perf` export, Node only).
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
export declare function serveStatic(dir: string, options?: {port?: number}): Promise<{origin: string; close(): Promise<void>}>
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
export declare function launchBrowser(executablePath?: string, options?: {closeTimeoutMs?: number}): Promise<any>
/**
 * Closes a browser within `timeoutMs` (default 10 s) and otherwise ends its process tree: a browser of
 * launchBrowser, or any object with `close()` and the `pid` of its process.
 */
export declare function closeBrowser(browser: {close(): Promise<unknown>}, options?: {timeoutMs?: number; pid?: number}): Promise<{closed: boolean; killed: boolean}>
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
}
export interface Visit {
  fcp: number | null
  lcp: number | null
  /** Start time of the mark, or null when the page did not set it in time. */
  mark: number | null
  /** Blocking time after FCP: what each long task runs beyond 50 ms. */
  tbt: number
  kb: number
  scriptKb: number
  requests: number
}
export declare function visit(browser: any, url: string, options?: VisitOptions): Promise<Visit>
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
  tbt: number | null
  kb: number | null
  scriptKb: number | null
  requests: number | null
  samples: Visit[]
}
export declare function measurePages(options: VisitOptions & {
  origin: string
  pages?: readonly string[]
  /** Default 5. */
  runs?: number
  browser?: any
  executablePath?: string
}): Promise<PageMeasure[]>
