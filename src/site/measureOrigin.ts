// The origin and the browser that a measurement of a built site runs against, opened and closed in one place: shared by
// `measureSite` (./perf) and `measureLighthouse` (./lighthouse), which both serve a build as vercel.json says, or take
// the origin of a site already running, and measure it in a browser that ./perf starts and ends. Whatever was opened
// is closed in the reverse order, also when a later step fails: a browser that did not start leaves no server behind,
// a browser that does not close does not keep the server open, and a server whose close fails does not hide the
// error of the measurement. Node only; the server (./serve) is imported when a build has to be served.

import type {ServeCommonOptions, ServedSite, ServeVercelOptions} from './serve'
import type {VercelConfig} from './vercel'

/** Where a measurement runs: a site already running (`origin`) or a build to serve (`dist`, as `vercel` says). */
export interface MeasureOriginOptions {
  origin?: string
  dist?: string
  vercel?: VercelConfig
  /** Options of the server started for `dist` (`compress: 3`). */
  serveOptions?: Omit<ServeCommonOptions, 'port' | 'onRequest'>
  /** The server to start for `dist`, in place of ./serve's serveVercel (a seam of the callers' own tests; the measuring functions do not pass it on). */
  serve?: (options: ServeVercelOptions) => Promise<ServedSite>
}
/** An origin to measure, and the end of the server that was started for it (nothing to end for an `origin` given). */
export interface MeasureOrigin {origin: string; close(): Promise<void>}
/** How a measurement gets its browser: `launch` it, and `close` it afterwards (leave `close` out for a browser that was passed in). */
export interface MeasureBrowser<B> {launch(): Promise<B>; close?(browser: B): Promise<unknown>}

/**
 * The origin to measure: `options.origin` as it is, else a server started for `options.dist`. A call with neither is a
 * TypeError naming `caller`. `close()` ends what was started and is safe to call twice.
 */
export async function openMeasureOrigin(caller: string, options: MeasureOriginOptions): Promise<MeasureOrigin> {
  if (options.origin) return {origin: options.origin, close: async () => {}}
  if (!options.dist) throw new TypeError(`${caller}: pass dist or origin`)
  const serveVercel = options.serve ?? (await import('./serve')).serveVercel
  const served = await serveVercel({...options.serveOptions, dir: options.dist, config: options.vercel})
  let closing: Promise<void> | undefined
  return {origin: served.origin, close: () => closing ??= served.close()}
}

/**
 * Opens the origin, then the browser, runs `body` with both and closes them, the browser first and then the server, every
 * one of them whatever happens before. The error of `body` (or of the browser's start) is the one thrown; when only the
 * closing fails, its error is thrown (an AggregateError when both the browser and the server failed to close).
 */
export async function withMeasureOrigin<B, T>(caller: string, options: MeasureOriginOptions, browser: MeasureBrowser<B>, body: (origin: string, browser: B) => Promise<T>): Promise<T> {
  const served = await openMeasureOrigin(caller, options)
  let started: {value: B} | undefined
  let outcome: {value: T} | {error: unknown}
  try {
    started = {value: await browser.launch()}
    outcome = {value: await body(served.origin, started.value)}
  } catch (error) {
    outcome = {error}
  }
  const failures: unknown[] = []
  for (const close of [() => started && browser.close?.(started.value), () => served.close()]) {
    try { await close() } catch (error) { failures.push(error) }
  }
  if ('error' in outcome) throw outcome.error
  if (failures.length === 1) throw failures[0]
  if (failures.length) throw new AggregateError(failures, `${caller}: ${failures.length} things failed to close: ${failures.map(error => String((error as Error)?.message ?? error).split('\n')[0]).join('; ')}`)
  return outcome.value
}
