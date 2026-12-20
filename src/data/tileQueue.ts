import type {NetworkStatus} from './network'

/**
 * A priority queue of tile loads with a concurrency limit and cancellation.
 *
 * - Higher `priority` starts first; equal priorities start in request order. A queued request can be re-prioritised.
 * - Requests for one key share one load; each caller's signal leaves only that caller, and the load is aborted when the
 *   last caller leaves.
 * - `retain(keys)` cancels everything not in the current wanted set, queued or running: call it once per frame so a
 *   moved camera stops the loads of the view it left. `abortOn(signal)` cancels everything when a navigation signal
 *   fires.
 */

export interface TileQueueOptions {
  /** Loads running at once (default 6, the per-host connection limit of HTTP/1.1 browsers). */
  readonly concurrency?: number
  /** Report the queued count here. */
  readonly status?: NetworkStatus
}

export interface TileRequestOptions {
  /** Higher first (default 0). A join raises the priority of the shared load to the highest asked. */
  readonly priority?: number
  readonly signal?: AbortSignal
}

export interface TileQueueDiagnostics {
  readonly queued: number
  readonly active: number
  readonly started: number
  readonly completed: number
  readonly failed: number
  readonly cancelled: number
  readonly joined: number
}

interface Caller<T> {resolve(value: T): void; reject(reason: unknown): void; cleanup(): void}

interface Entry<T> {
  readonly key: string
  readonly load: (signal: AbortSignal) => Promise<T>
  readonly controller: AbortController
  readonly callers: Set<Caller<T>>
  priority: number
  seq: number
  state: 'queued' | 'active' | 'settled'
  /** Position in the heap, or -1. */
  heapIndex: number
}

/** The reason a request was cancelled by the queue (not by its own caller). */
export class TileRequestCancelled extends DOMException {
  constructor(readonly key: string, message = 'Tile request cancelled') {super(message, 'AbortError')}
}

export class TileRequestQueue<T = unknown> {
  readonly concurrency: number
  private readonly entries = new Map<string, Entry<T>>()
  private readonly heap: Entry<T>[] = []
  private active = 0
  private seq = 0
  private counters = {started: 0, completed: 0, failed: 0, cancelled: 0, joined: 0}
  private readonly status: NetworkStatus | undefined

  constructor(options: TileQueueOptions = {}) {
    this.concurrency = options.concurrency ?? 6
    if (!Number.isSafeInteger(this.concurrency) || this.concurrency < 1) throw new RangeError('Concurrency must be a positive integer')
    this.status = options.status
  }

  get diagnostics(): TileQueueDiagnostics {
    return {queued: this.heap.length, active: this.active, ...this.counters}
  }

  get size(): number {return this.entries.size}
  has(key: string): boolean {return this.entries.has(key)}
  isActive(key: string): boolean {return this.entries.get(key)?.state === 'active'}

  /** Load `key` (or join its load in progress). */
  request(key: string, load: (signal: AbortSignal) => Promise<T>, options: TileRequestOptions = {}): Promise<T> {
    const {signal} = options, priority = options.priority ?? 0
    if (signal?.aborted) return Promise.reject(signal.reason)
    let entry = this.entries.get(key)
    if (entry) {
      this.counters.joined++
      if (priority > entry.priority) this.prioritize(key, priority)
    } else {
      entry = {key, load, controller: new AbortController(), callers: new Set(), priority, seq: this.seq++, state: 'queued', heapIndex: -1}
      this.entries.set(key, entry)
      this.push(entry)
    }
    const shared = entry
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        if (!shared.callers.delete(caller)) return
        caller.cleanup()
        reject(signal!.reason)
        if (!shared.callers.size) this.cancelEntry(shared, signal!.reason)
      }
      const caller: Caller<T> = {resolve, reject, cleanup: () => signal?.removeEventListener('abort', leave)}
      shared.callers.add(caller)
      signal?.addEventListener('abort', leave, {once: true})
      this.pump()
    })
  }

  /** Change the priority of a queued request; false when it is unknown or already running. */
  prioritize(key: string, priority: number): boolean {
    const entry = this.entries.get(key)
    if (!entry || entry.state !== 'queued') return false
    const before = entry.priority
    entry.priority = priority
    if (priority > before) this.up(entry.heapIndex)
    else if (priority < before) this.down(entry.heapIndex)
    return true
  }

  /** Cancel one request, queued or running; its callers reject with `reason`. */
  cancel(key: string, reason: unknown = new TileRequestCancelled(key)): boolean {
    const entry = this.entries.get(key)
    if (!entry) return false
    this.cancelEntry(entry, reason)
    return true
  }

  /** Cancel every request whose key is not kept; returns how many were cancelled. */
  retain(keep: Iterable<string> | ((key: string) => boolean), reason?: unknown): number {
    const test = typeof keep === 'function' ? keep : (set => (key: string) => set.has(key))(new Set(keep))
    let cancelled = 0
    for (const entry of [...this.entries.values()]) {
      if (test(entry.key)) continue
      this.cancelEntry(entry, reason ?? new TileRequestCancelled(entry.key, 'Tile no longer wanted'))
      cancelled++
    }
    return cancelled
  }

  cancelAll(reason?: unknown): number {return this.retain(() => false, reason)}

  /** Cancel everything when `signal` aborts (for example `navigationSignal().signal`); returns the unsubscribe. */
  abortOn(signal: AbortSignal): () => void {
    const abort = () => this.cancelAll(signal.reason)
    if (signal.aborted) {abort(); return () => {}}
    signal.addEventListener('abort', abort, {once: true})
    return () => signal.removeEventListener('abort', abort)
  }

  private cancelEntry(entry: Entry<T>, reason: unknown) {
    if (entry.state === 'settled') return
    if (entry.state === 'queued') this.remove(entry)
    else this.active--
    entry.state = 'settled'
    this.entries.delete(entry.key)
    this.counters.cancelled++
    entry.controller.abort(reason)
    for (const caller of entry.callers) {caller.cleanup(); caller.reject(reason)}
    entry.callers.clear()
    this.report()
    this.pump()
  }

  private pump() {
    while (this.active < this.concurrency && this.heap.length) {
      const entry = this.pop()
      entry.state = 'active'
      this.active++
      this.counters.started++
      let promise: Promise<T>
      try {promise = entry.load(entry.controller.signal)}
      catch (error) {promise = Promise.reject(error)}
      promise.then(value => this.settle(entry, true, value), error => this.settle(entry, false, error))
    }
    this.report()
  }

  private settle(entry: Entry<T>, ok: boolean, result: unknown) {
    if (entry.state !== 'active') return
    entry.state = 'settled'
    this.active--
    this.entries.delete(entry.key)
    if (ok) this.counters.completed++
    else this.counters.failed++
    for (const caller of entry.callers) {
      caller.cleanup()
      if (ok) caller.resolve(result as T)
      else caller.reject(result)
    }
    entry.callers.clear()
    this.pump()
  }

  private report() {this.status?.setQueued(this, this.heap.length)}

  // Binary max-heap on (priority, -seq).
  private before(a: Entry<T>, b: Entry<T>) {return a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)}
  private place(entry: Entry<T>, index: number) {this.heap[index] = entry; entry.heapIndex = index}
  private push(entry: Entry<T>) {this.place(entry, this.heap.length); this.up(this.heap.length - 1)}
  private pop(): Entry<T> {
    const top = this.heap[0], last = this.heap.pop()!
    if (this.heap.length) {this.place(last, 0); this.down(0)}
    top.heapIndex = -1
    return top
  }
  private remove(entry: Entry<T>) {
    const index = entry.heapIndex, last = this.heap.pop()!
    entry.heapIndex = -1
    if (index < this.heap.length) {this.place(last, index); this.up(index); this.down(last.heapIndex)}
  }
  private up(index: number) {
    const entry = this.heap[index]
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!this.before(entry, this.heap[parent])) break
      this.place(this.heap[parent], index)
      index = parent
    }
    this.place(entry, index)
  }
  private down(index: number) {
    const entry = this.heap[index], length = this.heap.length
    for (;;) {
      const left = index * 2 + 1, right = left + 1
      let best = index, bestEntry = entry
      if (left < length && this.before(this.heap[left], bestEntry)) {best = left; bestEntry = this.heap[left]}
      if (right < length && this.before(this.heap[right], bestEntry)) {best = right; bestEntry = this.heap[right]}
      if (best === index) break
      this.place(bestEntry, index)
      index = best
    }
    this.place(entry, index)
  }
}
