export interface ByteCacheKey {
  readonly resource: string
  readonly version: string
  readonly part: string
}

/** A cache key: a plain string or number, or a structured resource/version/part triple. */
export type CacheKey = string | number | ByteCacheKey

export interface ByteCacheDiagnostics {
  readonly entries: number
  readonly bytes: number
  readonly inFlight: number
  readonly hits: number
  readonly misses: number
  readonly joins: number
  readonly evictions: number
  readonly abortedLoads: number
  /** Hits whose `verify` rejected the stored value, which was then reloaded. */
  readonly rejectedHits: number
}

/** Why a stored value left the cache. */
export type EvictionReason = 'evict' | 'expire' | 'delete' | 'clear' | 'replace' | 'invalid'

interface Pending<T> {
  readonly controller: AbortController
  readonly promise: Promise<T>
  subscribers: number
  deferredAbort?: ReturnType<typeof setTimeout>
  settled: boolean
  /** Set by delete/clear: the load still settles for its subscribers but is not stored. */
  detached: boolean
}

// Entries form an intrusive recency list (head = next to evict): a Map that deletes and
// re-inserts keys to track recency slows down as deleted slots pile up at its front.
interface Entry<K, T> {
  readonly id: string; readonly key: K; readonly value: T; readonly size: number; readonly expires: number
  older: Entry<K, T> | undefined; newer: Entry<K, T> | undefined
}

export interface ByteCacheOptions<T = unknown, K extends CacheKey = CacheKey> {
  /** Also cap the number of entries; useful when sizes are estimates. */
  readonly maxEntries?: number
  /** Treat a stored value as missing once it is this old (ms); `set`/`get` may override per entry. */
  readonly maxAgeMs?: number
  /** Clock for `maxAgeMs` (default `Date.now`). */
  readonly now?: () => number
  /** `lru` (default) refreshes an entry on every hit; `fifo` evicts in insertion order. */
  readonly policy?: 'lru' | 'fifo'
  /** Transform a loaded or `set` value before it is stored, e.g. clone or freeze it.
   * Returning `undefined` stores nothing; callers still receive the loaded value. */
  readonly admit?: (value: T, key: K) => T | undefined
  /** Release resources held by a value when it leaves the cache for any reason. */
  readonly onEvict?: (value: T, key: K, reason: EvictionReason) => void
}

export interface ByteCacheGetOptions<T> {
  readonly signal?: AbortSignal
  /** Store the loaded value (default true). */
  readonly retain?: boolean
  readonly maxAgeMs?: number
  /** Rejection for a caller whose signal aborts (default: the signal's reason). */
  readonly abortError?: () => unknown
  /** What a caller's abort does to the shared load. `abort` (default) aborts it once
   * the last caller leaves. `defer` waits one task for a replacement subscriber
   * (for example, a new viewport with overlapping tiles). `detach` runs to completion. */
  readonly abandon?: 'abort' | 'defer' | 'detach'
  /** Check a stored value before it is returned; a stored value that fails
   * (returns false or throws) is dropped and loaded again. */
  readonly verify?: (value: T, signal?: AbortSignal) => boolean | Promise<boolean>
}

/** Byte-budgeted LRU (or FIFO) with reference-counted cancellation of shared loads.
 * Failed loads are never stored. */
export class ByteCache<T, K extends CacheKey = CacheKey> {
  private readonly entries = new Map<string, Entry<K, T>>()
  private oldest: Entry<K, T> | undefined
  private newest: Entry<K, T> | undefined
  private readonly pending = new Map<string, Pending<T>>()
  private readonly pendingKeys = new WeakMap<Pending<T>, K>()
  private bytes = 0
  private hits = 0
  private misses = 0
  private joins = 0
  private evictions = 0
  private abortedLoads = 0
  private rejectedHits = 0

  readonly maxEntries: number
  readonly maxAgeMs: number
  readonly policy: 'lru' | 'fifo'
  private readonly now: () => number
  private readonly admit: ((value: T, key: K) => T | undefined) | undefined
  private readonly onEvict: ((value: T, key: K, reason: EvictionReason) => void) | undefined

  /** A cache bounded only by its entry count. */
  static count<T, K extends CacheKey = CacheKey>(maxEntries: number, options: Omit<ByteCacheOptions<T, K>, 'maxEntries'> = {}): ByteCache<T, K> {
    return new ByteCache<T, K>(Number.POSITIVE_INFINITY, () => 0, {...options, maxEntries})
  }

  constructor(
    readonly maxBytes: number,
    private readonly sizeOf: (value: T) => number,
    options: ByteCacheOptions<T, K> = {},
  ) {
    // Infinity makes a count-only cache bounded by `maxEntries`.
    if (!(Number.isSafeInteger(maxBytes) || maxBytes === Number.POSITIVE_INFINITY) || maxBytes < 0) throw new RangeError('Invalid byte budget')
    this.maxEntries = options.maxEntries ?? Number.POSITIVE_INFINITY
    if (this.maxEntries !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1)) throw new RangeError('Invalid entry limit')
    this.maxAgeMs = ByteCache.age(options.maxAgeMs)
    this.now = options.now ?? Date.now
    this.policy = options.policy ?? 'lru'
    if (this.policy !== 'lru' && this.policy !== 'fifo') throw new RangeError('Invalid cache policy')
    this.admit = options.admit
    this.onEvict = options.onEvict
  }

  private static age(value: number | undefined): number {
    if (value === undefined) return Number.POSITIVE_INFINITY
    if (!(value > 0)) throw new RangeError('Invalid maximum age')
    return value
  }

  private static id(key: CacheKey): string {
    if (typeof key === 'string') return 's' + key
    if (typeof key === 'number') return 'n' + String(key)
    return JSON.stringify([key.resource, key.version, key.part])
  }

  private unlink(entry: Entry<K, T>): void {
    if (entry.older) entry.older.newer = entry.newer
    else this.oldest = entry.newer
    if (entry.newer) entry.newer.older = entry.older
    else this.newest = entry.older
    entry.older = entry.newer = undefined
  }

  private append(entry: Entry<K, T>): void {
    entry.older = this.newest
    entry.newer = undefined
    if (this.newest) this.newest.newer = entry
    else this.oldest = entry
    this.newest = entry
  }

  /** Stored entries, oldest first (a snapshot, safe to drop from while iterating). */
  private ordered(): Entry<K, T>[] {
    const list: Entry<K, T>[] = []
    for (let entry = this.oldest; entry; entry = entry.newer) list.push(entry)
    return list
  }

  private drop(id: string, entry: Entry<K, T>, reason: EvictionReason): void {
    this.entries.delete(id)
    this.unlink(entry)
    this.bytes -= entry.size
    this.onEvict?.(entry.value, entry.key, reason)
  }

  /** The live entry for `id`; an expired one is dropped. */
  private live(id: string): Entry<K, T> | undefined {
    const entry = this.entries.get(id)
    if (!entry || entry.expires === Number.POSITIVE_INFINITY || entry.expires > this.now()) return entry
    this.drop(id, entry, 'expire')
    return undefined
  }

  private refresh(id: string, entry: Entry<K, T>): void {
    if (this.policy === 'fifo' || this.newest === entry || this.entries.get(id) !== entry) return
    this.unlink(entry)
    this.append(entry)
  }

  /** Read a stored value without loading it; it keeps its recency unless `touch` is set. */
  peek(key: K, options: { touch?: boolean } = {}): T | undefined {
    const id = ByteCache.id(key)
    const entry = this.live(id)
    if (entry && options.touch) this.refresh(id, entry)
    return entry?.value
  }

  /** Store a value obtained elsewhere, e.g. a record that arrived inside a parent page.
   * A load in flight for the key still settles for its callers but is not stored over it.
   * Returns false when the value was not stored (too large, or refused by `admit`).
   */
  set(key: K, value: T, options: { maxAgeMs?: number } = {}): boolean {
    const id = ByteCache.id(key)
    const pending = this.pending.get(id)
    if (pending) { pending.detached = true; this.pending.delete(id) }
    return this.store(id, key, value, options.maxAgeMs === undefined ? this.maxAgeMs : ByteCache.age(options.maxAgeMs))
  }

  has(key: K): boolean {
    return Boolean(this.live(ByteCache.id(key)))
  }

  /** Whether a load for `key` is in flight. */
  loading(key: K): boolean {
    return this.pending.has(ByteCache.id(key))
  }

  /** Forget a stored value, e.g. after it failed to decode. An in-flight load
   * for the key still settles for its callers but is not stored.
   */
  delete(key: K): boolean {
    const id = ByteCache.id(key)
    const pending = this.pending.get(id)
    if (pending) { pending.detached = true; this.pending.delete(id) }
    const entry = this.entries.get(id)
    if (!entry) return Boolean(pending)
    this.drop(id, entry, 'delete')
    return true
  }

  /** The keys of live stored values, oldest (next to evict) first. */
  keys(): K[] {
    const keys: K[] = []
    for (const {id} of this.ordered()) { const entry = this.live(id); if (entry) keys.push(entry.key) }
    return keys
  }

  /** Forget every stored value, and detach every in-flight load, whose key matches.
   * Returns the number of stored values removed. */
  invalidate(matches: (key: K, value: T | undefined) => boolean): number {
    let removed = 0
    for (const entry of this.ordered()) {
      const {id} = entry
      if (this.entries.get(id) === entry && matches(entry.key, entry.value)) { this.drop(id, entry, 'delete'); removed++ }
    }
    for (const [id, pending] of [...this.pending]) {
      const key = this.pendingKeys.get(pending)
      if (key !== undefined && matches(key, undefined)) { pending.detached = true; this.pending.delete(id) }
    }
    return removed
  }

  /** Drop every stored value. In-flight loads are detached, or aborted with `abort`. */
  clear(options: { abort?: boolean; reason?: unknown } = {}): void {
    for (const pending of this.pending.values()) {
      pending.detached = true
      if (options.abort && !pending.settled) pending.controller.abort(options.reason)
    }
    this.pending.clear()
    const entries = this.ordered()
    this.entries.clear()
    this.oldest = this.newest = undefined
    this.bytes = 0
    if (this.onEvict) for (const entry of entries) this.onEvict(entry.value, entry.key, 'clear')
  }

  get diagnostics(): ByteCacheDiagnostics {
    return {
      entries: this.entries.size, bytes: this.bytes, inFlight: this.pending.size,
      hits: this.hits, misses: this.misses, joins: this.joins,
      evictions: this.evictions, abortedLoads: this.abortedLoads, rejectedHits: this.rejectedHits,
    }
  }

  async get(key: K, load: (signal: AbortSignal) => Promise<T>, options: ByteCacheGetOptions<T> = {}): Promise<T> {
    const { signal, retain = true, verify } = options
    const maxAge = options.maxAgeMs === undefined ? this.maxAgeMs : ByteCache.age(options.maxAgeMs)
    signal?.throwIfAborted()
    const id = ByteCache.id(key)
    const cached = this.live(id)
    if (cached) {
      let valid = true
      if (verify) {
        try { valid = await verify(cached.value, signal) } catch { signal?.throwIfAborted(); valid = false }
        signal?.throwIfAborted()
      }
      if (valid) {
        this.hits++
        const current = this.entries.get(id)
        if (current) this.refresh(id, current)
        return cached.value
      }
      this.rejectedHits++
      if (this.entries.get(id) === cached) this.drop(id, cached, 'invalid')
    }

    let entry = this.pending.get(id)
    if (entry) {
      this.joins++
    } else {
      this.misses++
      const controller = new AbortController()
      const promise = Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return load(controller.signal)
      }).then(value => {
        controller.signal.throwIfAborted()
        if (retain && !pending.detached) this.store(id, key, value, maxAge)
        return value
      }).finally(() => {
        pending.settled = true
        if (this.pending.get(id) === pending) this.pending.delete(id)
      })
      const pending: Pending<T> = { controller, promise, subscribers: 0, settled: false, detached: false }
      // A detached caller may leave before anyone observes the outcome.
      promise.catch(() => undefined)
      this.pendingKeys.set(pending, key)
      entry = pending
      this.pending.set(id, entry)
    }

    const pending = entry
    if (pending.deferredAbort !== undefined) {
      clearTimeout(pending.deferredAbort)
      pending.deferredAbort = undefined
    }
    pending.subscribers++
    return new Promise<T>((resolve, reject) => {
      let active = true
      const release = () => {
        active = false
        signal?.removeEventListener('abort', abort)
        pending.subscribers--
      }
      const abort = () => {
        release()
        if (options.abandon !== 'detach' && !pending.settled && !pending.subscribers) {
          const cancel = () => {
            if (pending.settled || pending.subscribers || pending.controller.signal.aborted) return
            if (this.pending.get(id) === pending) this.pending.delete(id)
            this.abortedLoads++
            pending.controller.abort(signal?.reason)
          }
          if (options.abandon === 'defer') pending.deferredAbort = setTimeout(cancel, 0)
          else cancel()
        }
        reject(options.abortError ? options.abortError() : signal?.reason)
      }
      signal?.addEventListener('abort', abort, { once: true })
      pending.promise.then(value => {
        if (active) {
          release()
          resolve(value)
        }
      }, error => {
        if (active) {
          release()
          reject(error)
        }
      })
    })
  }

  private store(id: string, key: K, loaded: T, maxAge = this.maxAgeMs): boolean {
    const value = this.admit ? this.admit(loaded, key) : loaded
    if (value === undefined) return false
    const byteLength = this.sizeOf(value)
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) throw new RangeError('Invalid cache entry size')
    const size = Math.max(1, byteLength)
    if (size > this.maxBytes) return false
    const previous = this.entries.get(id)
    if (previous) this.drop(id, previous, 'replace')
    while (this.bytes > this.maxBytes - size || this.entries.size >= this.maxEntries) {
      const oldest = this.oldest!
      this.drop(oldest.id, oldest, 'evict')
      this.evictions++
    }
    const entry: Entry<K, T> = { id, key, value, size, expires: maxAge === Number.POSITIVE_INFINITY ? maxAge : this.now() + maxAge, older: undefined, newer: undefined }
    this.entries.set(id, entry)
    this.append(entry)
    this.bytes += size
    return true
  }
}

/** Anything a `CacheGroup` can clear. */
export interface ClearableCache {
  clear(options?: { abort?: boolean; reason?: unknown }): void
  readonly diagnostics?: unknown
}

export interface CacheGroupOptions {
  /** Same-origin BroadcastChannel name: a clear in one realm (tab, worker) clears
   * the groups with this name in the others. Omit to stay realm-local. */
  readonly channel?: string
}

/** The caches belonging to one dataset or session, cleared together.
 *
 * `clear` bumps `generation`, aborts `signal` (work started for the old
 * generation stops) and clears every member; a result computed for an older
 * generation can be dropped with `isCurrent`. */
export class CacheGroup {
  private readonly members = new Map<string, ClearableCache>()
  private readonly listeners = new Set<(reason: unknown) => void>()
  private controller = new AbortController()
  private value = 0
  private readonly channel: BroadcastChannel | undefined

  constructor(readonly name: string, options: CacheGroupOptions = {}) {
    if (options.channel && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(options.channel)
      this.channel.onmessage = event => {
        const data = event.data as { type?: string; group?: string } | null
        if (data?.type === 'orbcraft-cache-clear' && data.group === this.name) this.clearLocal('remote')
      }
    }
  }

  /** Register a cache; returns it so a declaration can read `const x = group.add('x', new ByteCache(...))`. */
  add<C extends ClearableCache>(name: string, cache: C): C {
    if (this.members.has(name)) throw new Error(`Cache ${name} is already registered`)
    this.members.set(name, cache)
    return cache
  }

  remove(name: string): boolean { return this.members.delete(name) }

  get generation(): number { return this.value }

  /** Aborted by the next `clear`; pass it to loads that belong to the current generation. */
  get signal(): AbortSignal { return this.controller.signal }

  isCurrent(generation: number): boolean { return generation === this.value }

  /** Called after every clear, local or remote, e.g. to reset non-cache state. */
  onClear(listener: (reason: unknown) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Clear every member (aborting their in-flight loads unless `abort` is false) and tell other realms. */
  clear(options: { abort?: boolean; reason?: unknown } = {}): void {
    this.clearLocal(options.reason, options.abort)
    this.channel?.postMessage({ type: 'orbcraft-cache-clear', group: this.name })
  }

  private clearLocal(reason: unknown = new DOMException('Cache cleared', 'AbortError'), abort = true): void {
    this.value++
    const controller = this.controller
    this.controller = new AbortController()
    controller.abort(reason)
    for (const cache of this.members.values()) cache.clear({ abort, reason })
    for (const listener of [...this.listeners]) listener(reason)
  }

  get diagnostics(): Record<string, unknown> {
    return Object.fromEntries([...this.members].map(([name, cache]) => [name, cache.diagnostics]))
  }

  dispose(): void {
    this.channel?.close()
    this.members.clear()
    this.listeners.clear()
  }
}

export interface ByteReservation {
  readonly bytes: number
  /** Return the bytes; idempotent. */
  release(): void
}

/** A shared byte allowance for resources that live outside one cache, e.g.
 * decoded kernels or GPU buffers held by several owners. Nothing is evicted:
 * a reservation that does not fit is refused. */
export class ByteBudget {
  private usedBytes = 0
  constructor(readonly limit: number) {
    if (!(Number.isSafeInteger(limit) && limit >= 0)) throw new RangeError('Invalid byte budget')
  }

  get used(): number { return this.usedBytes }
  get available(): number { return this.limit - this.usedBytes }

  /** Reserve `bytes`, or return null when they do not fit. */
  tryReserve(bytes: number): ByteReservation | null {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new RangeError('Invalid reservation size')
    if (bytes > this.available) return null
    this.usedBytes += bytes
    let held = true
    return { bytes, release: () => { if (held) { held = false; this.usedBytes -= bytes } } }
  }

  /** Reserve `bytes` or throw `error()` (default RangeError) when they do not fit. */
  reserve(bytes: number, error?: () => unknown): ByteReservation {
    const reservation = this.tryReserve(bytes)
    if (!reservation) throw error ? error() : new RangeError(`Byte budget of ${this.limit} exceeded`)
    return reservation
  }
}

export interface Memo<A extends readonly unknown[], R> {
  (...args: A): R
  /** Forget the remembered result. */
  clear(): void
}

/** Remember the result for the most recent arguments only (compared with `Object.is`,
 * or `equals`). The typical one-slot cache for a derived view of the latest input. */
export function memoLast<A extends readonly unknown[], R>(
  compute: (...args: A) => R,
  equals: (previous: A, next: A) => boolean = (previous, next) => previous.length === next.length && previous.every((value, index) => Object.is(value, next[index])),
): Memo<A, R> {
  let slot: { args: A; result: R } | undefined
  const memo = ((...args: A) => {
    if (slot && equals(slot.args, args)) return slot.result
    const result = compute(...args)
    slot = { args, result }
    return result
  }) as Memo<A, R>
  memo.clear = () => { slot = undefined }
  return memo
}

/** Like `memoLast`, but `compute` receives the previous result so it can reuse its
 * allocations (typed arrays, index structures) for the new arguments. */
export function memoLastReuse<A extends readonly unknown[], R>(
  compute: (previous: R | undefined, ...args: A) => R,
  equals?: (previous: A, next: A) => boolean,
): Memo<A, R> {
  let last: R | undefined
  const memo = memoLast((...args: A) => (last = compute(last, ...args)), equals)
  const clear = memo.clear
  memo.clear = () => { clear(); last = undefined }
  return memo
}

export interface KeyedMemo<K, A extends readonly unknown[], R> {
  (key: K, ...args: A): R
  /** Forget the result for one key. */
  delete(key: K): boolean
  clear(): void
}

/** Remember one result per key object, held weakly: the entry goes away with the key.
 * Further arguments are compared like `memoLast` (only the latest per key is kept). */
export function memoWeak<K extends object, A extends readonly unknown[], R>(
  compute: (key: K, ...args: A) => R,
  equals?: (previous: A, next: A) => boolean,
): KeyedMemo<K, A, R> {
  let slots = new WeakMap<K, Memo<A, R>>()
  const memo = ((key: K, ...args: A) => {
    let slot = slots.get(key)
    if (!slot) { slot = memoLast((...rest: A) => compute(key, ...rest), equals); slots.set(key, slot) }
    return slot(...args)
  }) as KeyedMemo<K, A, R>
  memo.delete = key => slots.delete(key)
  memo.clear = () => { slots = new WeakMap() }
  return memo
}

/** Remember every result by key in a scope that is discarded as a whole, e.g. a
 * per-call recursion memo. For a long-lived bounded cache use `ByteCache`. */
export function memoMap<K, R>(compute: (key: K) => R): KeyedMemo<K, [], R> & { readonly size: number } {
  const values = new Map<K, R>()
  const memo = ((key: K) => {
    if (values.has(key)) return values.get(key) as R
    const value = compute(key)
    values.set(key, value)
    return value
  }) as KeyedMemo<K, [], R> & { size: number }
  memo.delete = key => values.delete(key)
  memo.clear = () => values.clear()
  Object.defineProperty(memo, 'size', { get: () => values.size })
  return memo
}

export interface AsyncMemo<A extends readonly unknown[], R> {
  (...args: A): Promise<R>
  /** Abort the computation in flight and forget the remembered result. */
  clear(reason?: unknown): void
}

/** An async `memoLast`: calls with the same arguments share one computation or its
 * result; new arguments abort the superseded computation (its callers reject with
 * the abort reason). A failed computation is not remembered. */
export function memoLastAsync<A extends readonly unknown[], R>(
  compute: (signal: AbortSignal, ...args: A) => Promise<R>,
  equals: (previous: A, next: A) => boolean = (previous, next) => previous.length === next.length && previous.every((value, index) => Object.is(value, next[index])),
): AsyncMemo<A, R> {
  let slot: { args: A; promise: Promise<R>; controller: AbortController } | undefined
  const memo = ((...args: A) => {
    if (slot && equals(slot.args, args)) return slot.promise
    slot?.controller.abort(new DOMException('Superseded', 'AbortError'))
    const controller = new AbortController()
    const promise = Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      return compute(controller.signal, ...args)
    }).then(value => { controller.signal.throwIfAborted(); return value })
    const current = { args, promise, controller }
    slot = current
    promise.catch(() => { if (slot === current) slot = undefined })
    return promise
  }) as AsyncMemo<A, R>
  memo.clear = reason => {
    slot?.controller.abort(reason ?? new DOMException('Cleared', 'AbortError'))
    slot = undefined
  }
  return memo
}

export interface IdleResourceOptions<T> {
  readonly create: () => Promise<T>
  readonly dispose: (value: T) => void | Promise<void>
  /** Dispose this long after the last holder released it (default 30 s). */
  readonly idleMs?: number
}

/** A resource created on first use, shared by every holder and disposed once it was
 * idle for `idleMs`, e.g. a database engine or worker. A failed creation is retried
 * by the next `acquire`. */
export class IdleResource<T> {
  private current: Promise<T> | undefined
  private holders = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  readonly idleMs: number

  constructor(private readonly options: IdleResourceOptions<T>) {
    this.idleMs = options.idleMs ?? 30_000
    if (!(this.idleMs >= 0)) throw new RangeError('Invalid idle time')
  }

  /** Whether the resource exists or is being created. */
  get active(): boolean { return this.current !== undefined }

  async acquire(): Promise<{ value: T; release(): void }> {
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
    this.holders++
    if (!this.current) {
      const created = this.options.create()
      this.current = created
      created.catch(() => { if (this.current === created) this.current = undefined })
    }
    let value: T
    try { value = await this.current } catch (error) { this.holders--; throw error }
    let held = true
    return { value, release: () => { if (held) { held = false; this.leave() } } }
  }

  /** Run `use` with the resource and release it afterwards. */
  async use<R>(use: (value: T) => Promise<R> | R): Promise<R> {
    const lease = await this.acquire()
    try { return await use(lease.value) } finally { lease.release() }
  }

  private leave(): void {
    if (--this.holders > 0) return
    this.timer = setTimeout(() => { this.timer = undefined; void this.dispose() }, this.idleMs)
  }

  /** Dispose now (holders keep their value until they release it). */
  async dispose(): Promise<void> {
    if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
    const current = this.current
    this.current = undefined
    if (!current) return
    const value = await current.catch(() => undefined as T | undefined)
    if (value !== undefined) await this.options.dispose(value)
  }
}

export interface ConditionalResourceOptions<T> {
  /** Decode a 200 response. */
  readonly parse: (response: Response) => Promise<T>
  /** Keep the previous value (and its identity) when a new body decodes to an equal value. */
  readonly equals?: (previous: T, next: T) => boolean
  readonly fetch?: import('./stream').FetchRequest
  readonly init?: Omit<RequestInit, 'signal'>
  /** Error for a status other than 200 or 304 (default Error with the status). */
  readonly createError?: (response: Response) => unknown
}

export interface ConditionalResult<T> {
  readonly value: T
  /** False for a 304, or a body equal to the previous value. */
  readonly changed: boolean
}

/** A polled resource revalidated with If-None-Match: a 304 (or an equal body)
 * returns the previous value unchanged, so consumers can compare by identity. */
export class ConditionalResource<T> {
  private etagValue: string | null = null
  private current: { value: T } | undefined
  private readonly fetcher: import('./stream').FetchRequest

  constructor(readonly url: string, private readonly options: ConditionalResourceOptions<T>) {
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  get etag(): string | null { return this.etagValue }
  get value(): T | undefined { return this.current?.value }

  /** Forget the stored value and validator; the next refresh downloads in full. */
  reset(): void { this.etagValue = null; this.current = undefined }

  async refresh(signal?: AbortSignal): Promise<ConditionalResult<T>> {
    const headers = new Headers(this.options.init?.headers)
    if (this.current && this.etagValue) headers.set('If-None-Match', this.etagValue)
    const response = await this.fetcher(this.url, { ...this.options.init, headers, signal })
    if (response.status === 304 && this.current) {
      await response.body?.cancel().catch(() => undefined)
      return { value: this.current.value, changed: false }
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)
      throw this.options.createError ? this.options.createError(response) : new Error(`Request for ${this.url} failed (${response.status})`)
    }
    const etag = response.headers.get('etag')
    const next = await this.options.parse(response)
    signal?.throwIfAborted()
    this.etagValue = etag
    if (this.current && this.options.equals?.(this.current.value, next)) return { value: this.current.value, changed: false }
    this.current = { value: next }
    return { value: next, changed: true }
  }
}

export interface HttpRange {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly start: number
  readonly end: number
  readonly total: number
  readonly etag: string | null
}

export interface RangeResponseExpectation {
  readonly start: number
  /** Inclusive end that was requested; the reply may end earlier at EOF. */
  readonly end?: number
  /** Known total size of the resource. */
  readonly total?: number
  /** Required strong validator (ETag). */
  readonly etag?: string | null
  /** Accept a 200 with the whole resource for a range starting at 0. */
  readonly allowFull?: boolean
}

/** Check a ranged response (status, Content-Range, total and strong ETag) before its
 * body is read; the body is cancelled on failure. */
export async function validateRangeResponse(response: Response, expected: RangeResponseExpectation,
  createError: (message: string) => unknown = message => new Error(message)): Promise<{start: number; end: number; total: number | null; etag: string | null; full: boolean}> {
  const fail = async (message: string): Promise<never> => { await response.body?.cancel().catch(() => undefined); throw createError(message) }
  const etag = strongEtag(response.headers.get('etag'))
  if (expected.etag != null && etag !== expected.etag) return fail('Range response does not match the expected ETag')
  if (response.status === 200 && expected.allowFull && expected.start === 0) {
    const length = Number(response.headers.get('content-length') ?? Number.NaN)
    const total = Number.isSafeInteger(length) ? length : null
    if (expected.total !== undefined && total !== null && total !== expected.total) return fail('Full response has an unexpected size')
    return {start: 0, end: total === null ? -1 : total - 1, total, etag, full: true}
  }
  if (response.status !== 206) return fail(`Invalid range response (${response.status})`)
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(response.headers.get('content-range') ?? '')
  if (!match) return fail('Missing or invalid Content-Range')
  const start = Number(match[1]), end = Number(match[2]), total = match[3] === '*' ? null : Number(match[3])
  if (start !== expected.start || end < start || (total !== null && end >= total)) return fail('Range response covers other bytes')
  if (expected.end !== undefined && end !== (total === null ? expected.end : Math.min(expected.end, total - 1))) return fail('Range response covers other bytes')
  if (expected.total !== undefined && total !== expected.total) return fail('Range response reports another total size')
  return {start, end, total, etag, full: false}
}

export interface HttpRangeReaderOptions {
  /** Immutable asset version. Enables retention when the server has no strong ETag. */
  version?: string
  /** Strong ETag when already known. Sent as If-Match on the first request. */
  etag?: string
  /** Reject responses without either an explicit version or a visible strong ETag. */
  requireValidator?: boolean
  /** Send If-Match on pinned reads. Disable for cross-origin servers allowing only Range. */
  conditional?: boolean
  /** Share only within one fetch and ambient credential scope. Fixed request settings are keyed separately. */
  cache?: ByteCache<HttpRange>
  fetch?: import('./stream').FetchRequest
  /** Fixed request settings for this reader. Range and If-Match are managed by the reader. */
  request?: Omit<RequestInit, 'signal' | 'method' | 'body'>
  chunkBytes?: number
  /** Read whole aligned chunks so overlapping ranges can share fetches and cached bytes. */
  alignChunks?: boolean
  maxReadBytes?: number
  concurrency?: number
}

function strongEtag(value: string | null): string | null {
  return value && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value) ? value : null
}

/** Reads inclusive byte ranges from one pinned asset snapshot. */
export class HttpRangeReader {
  private readonly cache: ByteCache<HttpRange>
  private readonly fetcher: import('./stream').FetchRequest
  private readonly chunkBytes: number
  private readonly alignChunks: boolean
  private readonly maxReadBytes: number
  private readonly concurrency: number
  private readonly version: string | undefined
  private readonly expectedEtag: string | null
  private readonly requireValidator: boolean
  private readonly conditional: boolean
  private readonly request: NonNullable<HttpRangeReaderOptions['request']>
  private readonly resourceKey: string
  private etag: string | null
  private total: number | undefined

  constructor(readonly url: string, options: HttpRangeReaderOptions = {}) {
    this.version = options.version
    this.expectedEtag = options.etag ?? null
    this.etag = this.expectedEtag
    this.requireValidator = options.requireValidator ?? false
    this.conditional = options.conditional ?? true
    this.cache = options.cache ?? new ByteCache(0, value => value.bytes.byteLength)
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
    const headers = new Headers(options.request?.headers)
    headers.delete('Range')
    headers.delete('If-Match')
    this.request = { ...options.request, headers }
    const { cache, credentials, integrity, mode, redirect, referrer, referrerPolicy } = this.request
    this.resourceKey = JSON.stringify([
      url, Array.from(headers), cache, credentials ?? 'same-origin',
      integrity, mode, redirect, referrer, referrerPolicy, this.requireValidator, this.conditional,
    ])
    this.chunkBytes = options.chunkBytes ?? 1_000_000
    this.alignChunks = options.alignChunks ?? false
    this.maxReadBytes = options.maxReadBytes ?? 32_000_001
    this.concurrency = options.concurrency ?? 3
    if (this.etag !== null && !strongEtag(this.etag)) throw new Error('Expected a strong ETag')
    if (![this.chunkBytes, this.maxReadBytes, this.concurrency].every(value => Number.isSafeInteger(value) && value > 0)) {
      throw new RangeError('Invalid HTTP range reader limits')
    }
  }

  async read(start: number, end: number, signal?: AbortSignal): Promise<HttpRange> {
    signal?.throwIfAborted()
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end - start >= this.maxReadBytes) {
      throw new RangeError('Invalid HTTP byte range')
    }

    const controller = new AbortController()
    const readSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    try {
      if (this.total !== undefined && start >= this.total) throw new RangeError('HTTP byte range starts beyond EOF')
      const firstOffset = this.alignChunks ? start - start % this.chunkBytes : start
      const first = await this.readChunk(firstOffset, this.chunkEnd(firstOffset, end), readSignal)
      if (start >= first.total) throw new RangeError('HTTP byte range starts beyond EOF')
      const last = Math.min(end, first.total - 1)
      const bytes = new Uint8Array(last - start + 1)
      bytes.set(first.bytes.subarray(start - firstOffset, last - firstOffset + 1))
      let next = first.end + 1
      const workers = Math.min(this.concurrency, Math.ceil((last - first.end) / this.chunkBytes))
      await Promise.all(Array.from({ length: workers }, async () => {
        while (next <= last) {
          const offset = next
          const chunkEnd = this.chunkEnd(offset, last)
          next = Math.min(chunkEnd, last) + 1
          const chunk = await this.readChunk(offset, chunkEnd, readSignal)
          bytes.set(chunk.bytes.subarray(0, last - offset + 1), offset - start)
        }
      }))
      return { bytes, start, end: last, total: first.total, etag: first.etag }
    } finally {
      controller.abort()
    }
  }

  private chunkEnd(offset: number, end: number): number {
    const limit = this.alignChunks ? Number.MAX_SAFE_INTEGER : end
    return offset + Math.min(limit - offset, this.chunkBytes - 1)
  }

  private async readChunk(start: number, end: number, signal: AbortSignal): Promise<HttpRange> {
    const etag = this.etag
    const cacheEtag = this.version === undefined ? etag : this.expectedEtag
    const key = { resource: this.resourceKey, version: JSON.stringify([this.version, cacheEtag]), part: `${start}-${end}` }
    const chunk = await this.cache.get(key, async fetchSignal => {
      const headers = new Headers(this.request.headers)
      headers.set('Range', `bytes=${start}-${end}`)
      if (etag !== null && this.conditional) headers.set('If-Match', etag)
      const response = await this.fetcher(this.url, { ...this.request, method: 'GET', headers, signal: fetchSignal })
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
      const reportedStart = Number(match?.[1])
      const reportedEnd = Number(match?.[2])
      const total = Number(match?.[3])
      const responseEtag = strongEtag(response.headers.get('etag'))
      if (response.status !== 206 || !Number.isSafeInteger(total) || total <= start ||
          reportedStart !== start || reportedEnd !== Math.min(end, total - 1)) {
        await response.body?.cancel()
        throw new Error(`Invalid HTTP range response (${response.status})`)
      }
      if ((etag !== null && responseEtag !== etag) ||
          (this.requireValidator && this.version === undefined && responseEtag === null)) {
        await response.body?.cancel()
        throw new Error('HTTP range response does not match a pinned asset version')
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength !== reportedEnd - start + 1) throw new Error('Incomplete HTTP range body')
      return { bytes, start, end: reportedEnd, total, etag: responseEtag }
    }, { signal, retain: this.version !== undefined || etag !== null })

    if (this.total !== undefined && (chunk.total !== this.total || chunk.etag !== this.etag)) {
      throw new Error('HTTP range asset changed during read')
    }
    this.total = chunk.total
    this.etag = chunk.etag
    return chunk
  }
}
