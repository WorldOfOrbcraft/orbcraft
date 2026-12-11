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
/** A Playwright Chromium browser. */
export declare function launchBrowser(executablePath?: string): Promise<any>
export interface VisitOptions {
  /** Default 'mobile'. */
  preset?: keyof typeof PRESETS | PhonePreset
  /** Name of the page's first-frame `performance.mark`. Default 'map-drawn'; null for none. */
  mark?: string | null
  /** Wait after load (and the mark) for late paints, milliseconds. Default 1500. */
  settleMs?: number
  /** Default 60000. */
  timeoutMs?: number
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
