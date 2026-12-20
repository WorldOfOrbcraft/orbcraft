// Scheduling work for after the first screen (0.16.0, #91): data that the first paint does not need (a map's
// detailed layers, an index for search) are best fetched and decoded once the page has painted, so that they never
// hold up First Contentful Paint or the first frame of the map. Each site wrote its own (lovecraft-atlas's
// afterFirstPaint); this is that, with the fallbacks written once.

export interface AfterPaintOptions {
  /**
   * Wait for this `performance.mark` (the page's own first frame, e.g. 'map-drawn') instead of the browser's first
   * contentful paint.
   */
  mark?: string
  /**
   * The longest wait for the paint (or the mark), milliseconds: where paint timing is missing (Safari before 14.1, a
   * page in a background tab, which does not paint) the work starts after this. Default 1000.
   */
  timeoutMs?: number
  /**
   * After the paint, wait as well for the browser to be idle (`requestIdleCallback`), at most this long, milliseconds;
   * 0 for no wait for idle time. Where `requestIdleCallback` is missing (Safari) a task after the next frame stands in
   * for it. Default 500.
   */
  idleTimeoutMs?: number
  /** Aborting it rejects the promise with the signal's reason, and the wait stops. */
  signal?: AbortSignal
}

type Scope = {
  performance?: Performance
  PerformanceObserver?: typeof PerformanceObserver
  document?: {visibilityState?: string}
  requestAnimationFrame?: (callback: () => void) => number
  requestIdleCallback?: (callback: () => void, options?: {timeout: number}) => number
  cancelIdleCallback?: (handle: number) => void
}

/** True when the paint (or the mark) has happened already. */
function painted(scope: Scope, mark: string | undefined): boolean {
  const entries = scope.performance?.getEntriesByName?.(mark ?? 'first-contentful-paint', mark ? 'mark' : 'paint')
  return !!entries && entries.length > 0
}

/**
 * Resolves once the page has painted its first content (or set `mark`), and then the browser has been idle or
 * `idleTimeoutMs` has passed: the moment to start loading what the first screen does not need. Resolves at once
 * (after the idle wait) where there is no document, as in a Worker, and after `timeoutMs` where the paint is never
 * reported. Never earlier than the next task: work started from it does not run inside the caller's task.
 *
 * ```ts
 * afterFirstPaint({mark: 'map-drawn'}).then(() => import('./detail')).then(detail => detail.load())
 * ```
 */
export function afterFirstPaint(options: AfterPaintOptions = {}): Promise<void> {
  const scope = globalThis as unknown as Scope, signal = options.signal
  const timeout = options.timeoutMs ?? 1000, idle = options.idleTimeoutMs ?? 500
  return new Promise<void>((resolve, reject) => {
    const undo: (() => void)[] = []
    const clear = () => {for (const step of undo.splice(0)) step()}
    const abort = () => {clear(); reject(signal!.reason)}
    if (signal?.aborted) return reject(signal.reason)
    signal?.addEventListener('abort', abort, {once: true})
    undo.push(() => signal?.removeEventListener('abort', abort))
    const done = () => {clear(); resolve()}
    const later = (step: () => void, ms: number) => {
      const timer = setTimeout(step, ms)
      undo.push(() => clearTimeout(timer))
    }
    let started = false
    const whenIdle = () => {
      if (started) return
      started = true
      clear()
      if (signal) {signal.addEventListener('abort', abort, {once: true}); undo.push(() => signal.removeEventListener('abort', abort))}
      if (!(idle > 0)) return later(done, 0)
      if (typeof scope.requestIdleCallback === 'function') {
        const handle = scope.requestIdleCallback(done, {timeout: idle})
        undo.push(() => scope.cancelIdleCallback?.(handle))
      } else if (typeof scope.requestAnimationFrame === 'function') {
        // The frame after the paint, then a task: what a browser without idle callbacks offers closest to idle time.
        let gone = false
        undo.push(() => {gone = true})
        scope.requestAnimationFrame(() => {if (!gone) later(done, 0)})
        later(done, idle)
      } else later(done, 0)
    }
    if (!scope.document || painted(scope, options.mark)) return later(whenIdle, 0)
    later(whenIdle, timeout)
    const Observer = scope.PerformanceObserver
    if (typeof Observer === 'function') {
      try {
        const observer = new Observer(list => {
          if (list.getEntriesByName(options.mark ?? 'first-contentful-paint').length) whenIdle()
        })
        observer.observe({type: options.mark ? 'mark' : 'paint', buffered: true})
        undo.push(() => observer.disconnect())
      } catch {/* no such entry type: the time limit stands */}
    }
  })
}

/**
 * Runs `tasks` one after another once the first paint is past (`afterFirstPaint`), each in its own idle period, so that
 * a long list of loads does not become one long task. Resolves to what each returned (awaited); aborting `signal`
 * stops before the next task and rejects with its reason.
 */
export async function runAfterFirstPaint<T>(tasks: readonly (() => T | Promise<T>)[], options: AfterPaintOptions = {}): Promise<Awaited<T>[]> {
  const results: Awaited<T>[] = []
  for (let i = 0; i < tasks.length; i++) {
    await afterFirstPaint(i ? {...options, timeoutMs: 0} : options)
    results.push(await tasks[i]())
  }
  return results
}

/** What `preloadKernels` takes: the loader of a kernel that comes on demand (`loadEpochKernel` of `./terrain/epochs`,
 * `loadDiscReliefKernel` of `./gpu/planet-discs`, `loadImpactRockKernel` of `./simulation/impact-rock`) or one's own of
 * the same shape. */
export type KernelPreloader = (options?: {compile?: boolean}) => Promise<boolean>
export interface PreloadKernelsOptions extends AfterPaintOptions {
  /** Compile and instantiate each kernel's WebAssembly as well (`WebAssembly.compile`, off the main thread where the engine does), so
   * that the first call pays neither the fetch nor the compile. Default true; false only fetches the chunks. */
  compile?: boolean
}

/**
 * 0.45: warm the kernels that load on demand in idle time after the first paint, so that the first large call takes
 * the kernel instead of the TypeScript path and pays no compile. Each loader runs in its own idle period, one after
 * another (`runAfterFirstPaint`). It takes the loaders, not their names, so that a bundle carries only the kernels the
 * page imports already; nothing is loaded that the page does not ask for. Resolves to whether each kernel is ready (a
 * chunk that cannot be fetched or a realm without WebAssembly gives false, and that kernel keeps loading on demand as
 * before); aborting `signal` stops before the next loader and rejects with its reason. The results are the same bits
 * whether or not a kernel is warmed. docs/guides/gpu.md#preload-kernels says when it pays.
 *
 * ```ts
 * preloadKernels([loadDiscReliefKernel, loadImpactRockKernel], {mark: 'map-drawn'})
 * ```
 */
export function preloadKernels(loaders: readonly KernelPreloader[], options: PreloadKernelsOptions = {}): Promise<boolean[]> {
  const compile = options.compile ?? true
  return runAfterFirstPaint(loaders.map(load => () => load({compile}).catch(() => false)), options)
}

/** Call on each complete frame. One mark per callback, optionally shared across this page's views. */
export function createDrawMarker(name = 'map-drawn', scope: 'view' | 'page' = 'view'): () => void {
  let done = false
  return () => {
    if (done || typeof performance === 'undefined') return
    if (scope === 'view' || !performance.getEntriesByName(name, 'mark').length) performance.mark(name)
    done = true
  }
}
