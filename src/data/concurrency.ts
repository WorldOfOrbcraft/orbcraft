/** Reject when `signal` aborts without cancelling the shared operation itself. */
export function raceAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value) },
      error => { signal.removeEventListener('abort', abort); reject(error) })
  })
}

export function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return Promise.reject(new RangeError('Invalid delay'))
  return raceAbort(new Promise<void>(resolve => {
    const timer = setTimeout(resolve, milliseconds)
    signal?.addEventListener('abort', () => clearTimeout(timer), {once: true})
  }), signal)
}

export interface AdmissionDiagnostics {
  readonly active: number
  readonly waiting: number
}

/** First-in-first-out slots. A waiter that aborts leaves the queue; a release
 * is idempotent, so a lease can be handed to `readStreamArtifact({acquire})`.
 */
export class Admission {
  private active = 0
  private readonly waiters: Array<{grant: () => void}> = []

  constructor(readonly limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Admission limit must be a positive integer')
  }

  get diagnostics(): AdmissionDiagnostics {
    return {active: this.active, waiting: this.waiters.length}
  }

  acquire(signal?: AbortSignal, timeoutMs?: number): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.active < this.limit && !this.waiters.length) {
      this.active++
      return Promise.resolve(this.lease())
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const leave = (reason: unknown) => {
        const index = this.waiters.indexOf(waiter)
        if (index < 0) return
        this.waiters.splice(index, 1)
        cleanup()
        reject(reason)
      }
      const abort = () => leave(signal!.reason)
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
      const waiter = {grant: () => { cleanup(); this.active++; resolve(this.lease()) }}
      this.waiters.push(waiter)
      signal?.addEventListener('abort', abort, {once: true})
      if (timeoutMs !== undefined) timer = setTimeout(() => leave(new DOMException('Admission wait exceeded its deadline', 'TimeoutError')), timeoutMs)
    })
  }

  /** Run `task` inside one slot and release it however the task settles. */
  async run<T>(task: (signal?: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal)
    try { return await task(signal) } finally { release() }
  }

  private lease(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      this.waiters.shift()?.grant()
    }
  }
}

/** Map with at most `limit` tasks in flight, keeping input order. The first
 * failure aborts the remaining tasks through the signal they receive.
 */
export async function mapBounded<T, R>(items: readonly T[], limit: number,
  task: (item: T, index: number, signal: AbortSignal) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Concurrency limit must be a positive integer')
  signal?.throwIfAborted()
  const controller = new AbortController()
  const forward = () => controller.abort(signal!.reason)
  signal?.addEventListener('abort', forward, {once: true})
  const results = new Array<R>(items.length)
  let next = 0
  try {
    await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => {
      while (next < items.length) {
        controller.signal.throwIfAborted()
        const index = next++
        try { results[index] = await task(items[index], index, controller.signal) }
        catch (error) { controller.abort(error); throw error }
      }
    }))
    return results
  } finally {
    signal?.removeEventListener('abort', forward)
  }
}
