// Browser persistence tiers for immutable data: an IndexedDB byte store with a
// global LRU byte budget, and Cache Storage helpers for verified offline copies.
// Every operation is optional persistence: it fails open (a miss, or a skipped
// write) instead of blocking or failing network delivery.

const MiB = 1024 * 1024

export interface PersistentByteStoreOptions {
  /** IndexedDB database name. */
  readonly database: string
  /** Database version; raise it only together with the store names. Default 1. */
  readonly version?: number
  /** Object store for payload records. Default 'payloads'. */
  readonly payloadStore?: string
  /** Object store for last-access times, so a hit never rewrites a payload. Default 'access'. */
  readonly accessStore?: string
  /** Key of the byte-total receipt kept inside the payload store. */
  readonly totalKey?: string
  /** Upper bound of the whole store (default 256 MiB). */
  readonly maxBytes?: number
  /** Fraction of the origin quota the store may use when that is smaller (default 0.25). */
  readonly quotaFraction?: number
  /** Skip a write that would leave less than this much origin quota free (default 16 MiB). */
  readonly minFreeBytes?: number
  /** Largest record read or written (default `maxBytes`). */
  readonly maxEntryBytes?: number
  /** Give up on a single open, estimate or transaction after this long (default 1500 ms). */
  readonly timeoutMs?: number
  /** Namespace of a key, e.g. the dataset release in its URL (default ''). A record
   * is only returned for a key whose namespace still matches the one it was stored under. */
  readonly namespaceOf?: (key: string) => string
  /** Whether a record stored under `stored` is dropped while `active` is in use.
   * Default: never; records then leave only through the LRU byte budget. */
  readonly isObsolete?: (stored: string, active: string) => boolean
  /** Write-behind queue limits for `schedule` (default 4 entries / 64 MiB retained). */
  readonly maxPendingWrites?: number
  readonly maxPendingBytes?: number
  /**
   * 0.50: scheduled writes of one namespace committed together, up to this many in one transaction (default 1, one
   * transaction a write as before). A streaming burst of small tiles spends most of its time opening transactions;
   * a batch keeps the same budget, eviction and receipt rules and stores the same records.
   */
  readonly maxBatchWrites?: number
}

export interface PersistentByteStoreDiagnostics {
  readonly pendingWrites: number
  readonly retainedBytes: number
  readonly reads: number
  readonly hits: number
  readonly writes: number
  readonly skippedWrites: number
}

/** The stored record. `datasetVersion` holds the namespace. */
interface StoredRecord {
  buffer: ArrayBuffer
  datasetVersion: string
  byteLength: number
  lastAccessed: number
}

interface TotalReceipt { kind: 'cache-total-v1'; activeVersion: string; totalBytes: number }

function isStoredRecord(value: unknown): value is StoredRecord {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<StoredRecord>
  return candidate.buffer instanceof ArrayBuffer && typeof candidate.datasetVersion === 'string' &&
    candidate.byteLength === candidate.buffer.byteLength && Number.isFinite(candidate.lastAccessed)
}

/** An IndexedDB store of immutable byte payloads under one global LRU byte budget.
 *
 * - Writes reserve and evict in one transaction, so sibling tabs never overshoot.
 * - Small writes use a byte-total receipt instead of rescanning every record.
 * - Records of obsolete namespaces are pruned once per active namespace.
 * - Every phase times out and fails open; nothing here throws to the caller. */
export class PersistentByteStore {
  readonly maxBytes: number
  private readonly maxEntryBytes: number
  private readonly timeoutMs: number
  private readonly payloads: string
  private readonly access: string
  private readonly totalKey: string
  private readonly namespaceOf: (key: string) => string
  private readonly isObsolete: (stored: string, active: string) => boolean
  private readonly quotaFraction: number
  private readonly minFreeBytes: number
  private readonly maxPendingWrites: number
  private readonly maxPendingBytes: number
  private readonly maxBatchWrites: number
  private readonly queue = new Map<string, { key: string; value: ArrayBuffer; bytes: number }>()
  private active: { key: string | null; keys?: Set<string>; done: Promise<void> } | null = null
  private invalidation: Promise<void> | null = null
  private retainedBytes = 0
  private prepared = new Map<string, Promise<void>>()
  private counters = { reads: 0, hits: 0, writes: 0, skippedWrites: 0 }

  constructor(private readonly options: PersistentByteStoreOptions) {
    this.maxBytes = options.maxBytes ?? 256 * MiB
    this.maxEntryBytes = options.maxEntryBytes ?? this.maxBytes
    this.timeoutMs = options.timeoutMs ?? 1500
    this.payloads = options.payloadStore ?? 'payloads'
    this.access = options.accessStore ?? 'access'
    this.totalKey = options.totalKey ?? '__orbcraft_cache_total_v1__'
    this.namespaceOf = options.namespaceOf ?? (() => '')
    this.isObsolete = options.isObsolete ?? (() => false)
    this.quotaFraction = options.quotaFraction ?? 0.25
    this.minFreeBytes = options.minFreeBytes ?? 16 * MiB
    this.maxPendingWrites = options.maxPendingWrites ?? 4
    this.maxPendingBytes = options.maxPendingBytes ?? 64 * MiB
    this.maxBatchWrites = options.maxBatchWrites ?? 1
    if (![this.maxBytes, this.maxEntryBytes, this.timeoutMs, this.minFreeBytes, this.maxPendingWrites, this.maxPendingBytes]
      .every(value => Number.isSafeInteger(value) && value >= 0) || !(this.quotaFraction > 0 && this.quotaFraction <= 1) ||
      !(Number.isSafeInteger(this.maxBatchWrites) && this.maxBatchWrites >= 1)) {
      throw new RangeError('Invalid persistent store limits')
    }
  }

  get diagnostics(): PersistentByteStoreDiagnostics {
    return { pendingWrites: this.queue.size + (this.active ? 1 : 0), retainedBytes: this.retainedBytes, ...this.counters }
  }

  private open(): Promise<IDBDatabase | null> {
    return new Promise(resolve => {
      if (typeof indexedDB === 'undefined') { resolve(null); return }
      let settled = false
      const finish = (database: IDBDatabase | null) => {
        if (settled) { database?.close(); return }
        settled = true
        clearTimeout(timer)
        if (database) database.onversionchange = () => database.close()
        resolve(database)
      }
      // e.g. another tab holds an old version open during an upgrade.
      const timer = setTimeout(() => finish(null), this.timeoutMs)
      let request: IDBOpenDBRequest
      try { request = indexedDB.open(this.options.database, this.options.version ?? 1) } catch { finish(null); return }
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(this.payloads)) database.createObjectStore(this.payloads)
        if (!database.objectStoreNames.contains(this.access)) database.createObjectStore(this.access)
      }
      request.onsuccess = () => finish(request.result)
      request.onerror = () => finish(null)
      request.onblocked = () => finish(null)
    })
  }

  /** Run `body` in one transaction; resolves when it completes, aborts, fails or times out. */
  private async transact<R>(mode: IDBTransactionMode, body: (stores: { payloads: IDBObjectStore; access: IDBObjectStore }, done: (value: R) => void) => void,
    fallback: R, signal?: AbortSignal, onComplete?: (database: IDBDatabase, value: R) => void): Promise<R> {
    const database = await this.open()
    if (!database) return fallback
    return new Promise<R>(resolve => {
      let settled = false
      let result = fallback
      let transaction: IDBTransaction | undefined
      const finish = (value: R, complete = false) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        if (!complete) { try { transaction?.abort() } catch { /* Already complete. */ } }
        if (complete && onComplete) { try { onComplete(database, value) } catch { /* Optional. */ } }
        database.close()
        resolve(value)
      }
      const cancel = () => finish(fallback)
      const timer = setTimeout(cancel, this.timeoutMs)
      if (signal?.aborted) { cancel(); return }
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        transaction = database.transaction([this.payloads, this.access], mode)
        transaction.oncomplete = () => finish(result, true)
        transaction.onabort = cancel
        transaction.onerror = cancel
        body({ payloads: transaction.objectStore(this.payloads), access: transaction.objectStore(this.access) }, value => { result = value })
      } catch { cancel() }
    })
  }

  private estimate(): Promise<StorageEstimate | undefined> {
    return new Promise(resolve => {
      let settled = false
      const finish = (value?: StorageEstimate) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value) } }
      const timer = setTimeout(() => finish(), this.timeoutMs)
      try { Promise.resolve(globalThis.navigator?.storage?.estimate?.()).then(finish, () => finish()) } catch { finish() }
    })
  }

  /** The byte budget for this origin: `maxBytes`, or a fraction of the quota when smaller. */
  async budget(): Promise<number> {
    const estimate = await this.estimate()
    return estimate?.quota ? Math.min(this.maxBytes, Math.floor(estimate.quota * this.quotaFraction)) : this.maxBytes
  }

  /** Drop obsolete namespaces and enforce the budget, once per active namespace. */
  prepare(namespace: string): Promise<void> {
    const existing = this.prepared.get(namespace)
    if (existing) return existing
    const prepared = this.budget().then(budget => this.prune(namespace, budget)).then(() => undefined, () => undefined)
    this.prepared.set(namespace, prepared)
    return prepared
  }

  private prune(activeVersion: string, maximumBytes: number, incoming?: { key: string; record: StoredRecord }): Promise<boolean> {
    return this.pruneMany(activeVersion, maximumBytes, incoming ? [incoming] : undefined)
  }

  /** `prune` with any number of incoming records (0.50 batches); one incoming record is the write of before. */
  private pruneMany(activeVersion: string, maximumBytes: number, incomings?: readonly { key: string; record: StoredRecord }[]): Promise<boolean> {
    const incomingKeys = new Set(incomings?.map(entry => entry.key))
    const incomingBytes = incomings?.reduce((sum, entry) => sum + entry.record.byteLength, 0) ?? 0
    return this.transact<boolean>('readwrite', ({ payloads, access }, done) => {
      const scan = () => {
        const entries: Array<{ key: IDBValidKey; byteLength: number; lastAccessed: number }> = []
        const times = new Map<IDBValidKey, number>()
        const accessCursor = access.openCursor()
        accessCursor.onsuccess = () => {
          const cursor = accessCursor.result
          if (!cursor) { scanPayloads(); return }
          if (typeof cursor.value === 'number') times.set(cursor.primaryKey, cursor.value)
          cursor.continue()
        }
        const scanPayloads = () => {
          const request = payloads.openCursor()
          request.onsuccess = () => {
            const cursor = request.result
            if (!cursor) {
              entries.sort((left, right) => right.lastAccessed - left.lastAccessed)
              let retained = incomingBytes
              for (const entry of entries) {
                if (retained + entry.byteLength > maximumBytes) { payloads.delete(entry.key); access.delete(entry.key) } else retained += entry.byteLength
              }
              for (const incoming of incomings ?? []) { payloads.put(incoming.record, incoming.key); access.put(incoming.record.lastAccessed, incoming.key) }
              for (const key of times.keys()) access.delete(key)
              payloads.put({ kind: 'cache-total-v1', activeVersion, totalBytes: retained } satisfies TotalReceipt, this.totalKey)
              done(true)
              return
            }
            const key = cursor.primaryKey
            if (key === this.totalKey || incomingKeys.has(key as string)) {
              // The receipt is rewritten below; a replaced record's bytes are not counted twice.
            } else if (!isStoredRecord(cursor.value) || this.isObsolete(cursor.value.datasetVersion, activeVersion)) {
              cursor.delete()
              access.delete(key)
            } else {
              entries.push({ key, byteLength: cursor.value.byteLength, lastAccessed: Math.max(cursor.value.lastAccessed, times.get(key) ?? 0) })
            }
            times.delete(key)
            cursor.continue()
          }
        }
      }
      if (!incomings?.length) { scan(); return }
      // Below the budget a write only adjusts the receipt instead of reading every record again.
      const total = payloads.get(this.totalKey)
      const previous = incomings.map(incoming => payloads.get(incoming.key))
      let completed = 0
      const update = () => {
        if (++completed !== previous.length + 1) return
        let oldBytes = 0
        for (const request of previous) if (isStoredRecord(request.result)) oldBytes += request.result.byteLength
        const receipt = total.result as Partial<TotalReceipt> | undefined
        const bytes = receipt?.totalBytes
        if (receipt?.kind === 'cache-total-v1' && receipt.activeVersion === activeVersion && typeof bytes === 'number' &&
            Number.isSafeInteger(bytes) && bytes >= oldBytes && bytes <= this.maxBytes &&
            bytes - oldBytes + incomingBytes <= maximumBytes) {
          for (const incoming of incomings) {
            payloads.put(incoming.record, incoming.key)
            access.put(incoming.record.lastAccessed, incoming.key)
          }
          payloads.put({ kind: 'cache-total-v1', activeVersion, totalBytes: bytes - oldBytes + incomingBytes } satisfies TotalReceipt, this.totalKey)
          done(true)
        } else scan()
      }
      total.onsuccess = update
      for (const request of previous) request.onsuccess = update
    }, false)
  }

  /** The stored bytes for `key`, or null on a miss, a namespace mismatch, a timeout or any failure. */
  async read(key: string, signal?: AbortSignal): Promise<ArrayBuffer | null> {
    this.counters.reads++
    const namespace = this.namespaceOf(key)
    await this.prepare(namespace)
    if (signal?.aborted) return null
    const value = await this.transact<ArrayBuffer | null>('readonly', ({ payloads }, done) => {
      const request = payloads.get(key)
      request.onsuccess = () => {
        const record = request.result
        // A record from another namespace cannot establish the identity of this key.
        if (isStoredRecord(record) && record.datasetVersion === namespace && record.byteLength > 0 && record.byteLength <= this.maxEntryBytes) done(record.buffer)
      }
    }, null, signal, (database, buffer) => {
      // A separate store records the hit without cloning or rewriting the payload.
      if (buffer) database.transaction(this.access, 'readwrite').objectStore(this.access).put(Date.now(), key)
    })
    if (value) this.counters.hits++
    return value
  }

  /** Store `value` now. Returns whether it was written. */
  async write(key: string, value: ArrayBuffer): Promise<boolean> {
    const namespace = this.namespaceOf(key)
    await this.prepare(namespace)
    const budget = await this.budget()
    if (!value.byteLength || value.byteLength > budget || value.byteLength > this.maxEntryBytes) { this.counters.skippedWrites++; return false }
    const estimate = await this.estimate()
    if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < value.byteLength + this.minFreeBytes) {
      this.counters.skippedWrites++
      return false
    }
    const written = await this.prune(namespace, budget, { key, record: { buffer: value, datasetVersion: namespace, byteLength: value.byteLength, lastAccessed: Date.now() } })
    if (written) this.counters.writes++
    else this.counters.skippedWrites++
    return written
  }

  /**
   * 0.50: store several values of one namespace in one transaction. Each value passes the same checks as `write`
   * (empty, over the budget or the entry limit: skipped); the quota check covers their sum. Returns how many were
   * written (all or none of those that passed).
   */
  async writeMany(entries: readonly { key: string; value: ArrayBuffer }[]): Promise<number> {
    if (!entries.length) return 0
    const namespace = this.namespaceOf(entries[0].key)
    if (entries.some(entry => this.namespaceOf(entry.key) !== namespace)) throw new RangeError('writeMany: every key must share one namespace')
    await this.prepare(namespace)
    const budget = await this.budget()
    const accepted = entries.filter(({ value }) => value.byteLength && value.byteLength <= budget && value.byteLength <= this.maxEntryBytes)
    this.counters.skippedWrites += entries.length - accepted.length
    if (!accepted.length) return 0
    const sum = accepted.reduce((total, entry) => total + entry.value.byteLength, 0)
    const estimate = await this.estimate()
    if (sum > budget || estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < sum + this.minFreeBytes) {
      this.counters.skippedWrites += accepted.length
      return 0
    }
    const now = Date.now()
    const written = await this.pruneMany(namespace, budget, accepted.map(({ key, value }) =>
      ({ key, record: { buffer: value, datasetVersion: namespace, byteLength: value.byteLength, lastAccessed: now } })))
    if (written) this.counters.writes += accepted.length
    else this.counters.skippedWrites += accepted.length
    return written ? accepted.length : 0
  }

  /** Queue a write behind the current one, retaining at most the configured entries and bytes;
   * returns false when it was dropped. Do not modify or transfer `value` afterwards. */
  schedule(key: string, value: ArrayBuffer): boolean {
    if (this.active?.key === key || this.active?.keys?.has(key) || this.queue.has(key)) return true
    const bytes = value.byteLength
    if (!bytes || bytes > this.maxPendingBytes - this.retainedBytes || this.queue.size >= this.maxPendingWrites) {
      this.counters.skippedWrites++
      return false
    }
    this.queue.set(key, { key, value, bytes })
    this.retainedBytes += bytes
    this.drain()
    return true
  }

  /** Resolves once every queued write has settled. */
  flush(): Promise<void> {
    if (!this.active && !this.queue.size) return Promise.resolve()
    return new Promise(resolve => { this.idle.push(resolve) })
  }

  private idle: Array<() => void> = []

  private drain(): void {
    if (this.active || this.invalidation) return
    if (!this.queue.size) { for (const resolve of this.idle.splice(0)) resolve(); return }
    const entry = this.queue.values().next().value!
    this.queue.delete(entry.key)
    if (this.maxBatchWrites > 1) {
      // The queued writes of the first one's namespace, in order, up to the batch size.
      const namespace = this.namespaceOf(entry.key), batch = [entry]
      for (const next of this.queue.values()) {
        if (batch.length >= this.maxBatchWrites) break
        if (this.namespaceOf(next.key) === namespace) batch.push(next)
      }
      for (const next of batch) this.queue.delete(next.key)
      if (batch.length > 1) {
        const keys = new Set(batch.map(next => next.key))
        const done = Promise.resolve().then(() => this.writeMany(batch)).catch(() => 0).then(() => {
          for (const next of batch) this.retainedBytes -= next.bytes
          this.active = null
          this.drain()
        })
        this.active = { key: entry.key, keys, done }
        return
      }
    }
    const done = Promise.resolve().then(() => this.write(entry.key, entry.value)).catch(() => false).then(() => {
      this.retainedBytes -= entry.bytes
      this.active = null
      this.drain()
    })
    this.active = { key: entry.key, done }
  }

  /** Let affected writes settle before removal, and hold later scheduled writes until it completes. */
  private invalidate(remove: () => Promise<void>, writing?: Promise<void>): Promise<void> {
    const pending = Promise.all([this.invalidation, writing]).then(remove)
    this.invalidation = pending
    return pending.finally(() => {
      if (this.invalidation === pending) {
        this.invalidation = null
        this.drain()
      }
    })
  }

  /** Forget `key` and its scheduled writes, e.g. after its stored copy failed validation. */
  delete(key: string): Promise<void> {
    const queued = this.queue.get(key)
    if (queued) {
      this.queue.delete(key)
      this.retainedBytes -= queued.bytes
    }
    const active = this.active?.key === key || this.active?.keys?.has(key) ? this.active : null
    if (active) { active.key = null; active.keys?.delete(key) }
    return this.invalidate(() =>
      this.transact<void>('readwrite', ({ payloads, access }) => { payloads.delete(key); access.delete(key) }, undefined), active?.done)
  }

  /** Remove every record and drop scheduled writes. */
  clear(): Promise<void> {
    for (const entry of this.queue.values()) this.retainedBytes -= entry.bytes
    this.queue.clear()
    const active = this.active
    if (active) { active.key = null; active.keys?.clear() }
    return this.invalidate(() => {
      this.prepared.clear()
      return this.transact<void>('readwrite', ({ payloads, access }) => { payloads.clear(); access.clear() }, undefined)
    }, active?.done)
  }

  /** Read through the store: a stored copy is validated first and dropped (then
   * loaded again) when validation fails; a loaded copy is persisted only after it
   * passed validation. `validate` receives the bytes to keep; it must not transfer them
   * when they are to be persisted. Cancellation never invalidates a stored copy. */
  async load(key: string, load: (signal?: AbortSignal) => Promise<ArrayBuffer>,
    options: { validate?: (buffer: ArrayBuffer, signal?: AbortSignal) => void | Promise<void>; signal?: AbortSignal; persist?: boolean } = {}): Promise<{ buffer: ArrayBuffer; cached: boolean }> {
    const { validate, signal, persist = true } = options
    const stored = await this.read(key, signal)
    signal?.throwIfAborted()
    if (stored) {
      try {
        await validate?.(stored, signal)
        return { buffer: stored, cached: true }
      } catch (error) {
        if (signal?.aborted) throw error
        await this.delete(key)
      }
    }
    const buffer = await load(signal)
    signal?.throwIfAborted()
    await validate?.(buffer, signal)
    signal?.throwIfAborted()
    if (persist) this.schedule(key, buffer)
    return { buffer, cached: false }
  }
}

/** Whether Cache Storage can be used in this realm. */
export function cacheStorageAvailable(): boolean {
  return typeof caches !== 'undefined' && typeof caches.open === 'function'
}

export interface CacheVerifiedOptions {
  /** Check a response (stored or fetched) and return the response to keep; throw to reject it. */
  readonly verify?: (response: Response, signal?: AbortSignal) => Promise<Response>
  readonly signal?: AbortSignal
  readonly fetch?: import('./stream').FetchRequest
  /** Request settings for the download (default `{cache: 'reload'}`). */
  readonly init?: Omit<RequestInit, 'signal'>
}

/** Make sure `cache` holds a verified copy of `url`: a stored copy that fails
 * verification is deleted and downloaded again; the download is stored only
 * after it passed. Returns whether a download was needed. */
export async function cacheVerified(cache: Cache, url: string, options: CacheVerifiedOptions = {}): Promise<'cached' | 'fetched'> {
  const { verify = async (response: Response) => response, signal } = options
  const stored = await cache.match(url)
  if (stored) {
    try { await verify(stored, signal); return 'cached' } catch (error) {
      if (signal?.aborted) throw error
      await cache.delete(url)
    }
  }
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  const response = await fetcher(url, { cache: 'reload', ...options.init, signal })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`Unable to save ${url} (${response.status})`)
  }
  const verified = await verify(response, signal)
  signal?.throwIfAborted()
  await cache.put(url, verified)
  return 'fetched'
}

/** Delete the caches whose names start with one of `prefixes`, except `keep`. Returns the deleted names. */
export async function pruneCacheStorage(prefixes: readonly string[], keep: readonly string[] = []): Promise<string[]> {
  if (!cacheStorageAvailable()) return []
  const names = (await caches.keys()).filter(name => prefixes.some(prefix => name.startsWith(prefix)) && !keep.includes(name))
  await Promise.all(names.map(name => caches.delete(name)))
  return names
}

export interface NetworkFirstOptions {
  /** Named caches searched in order before every other cache. */
  readonly cacheNames?: readonly string[]
  /** Also search every cache of the origin (default true). */
  readonly anyCache?: boolean
  readonly fetch?: import('./stream').FetchRequest
  readonly init?: RequestInit
  readonly createError?: (url: string) => unknown
}

/** A fresh response when the network answers with 2xx, else a stored copy, e.g.
 * for bootstrap files that an offline download put into Cache Storage. */
export async function networkFirst(url: string, options: NetworkFirstOptions = {}): Promise<Response> {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
  try {
    const response = await fetcher(url, { cache: 'no-store', ...options.init })
    if (response.ok) return response
    await response.body?.cancel().catch(() => undefined)
  } catch (error) {
    if (options.init?.signal?.aborted) throw error
  }
  if (cacheStorageAvailable()) {
    for (const name of options.cacheNames ?? []) {
      const stored = await (await caches.open(name)).match(url)
      if (stored) return stored
    }
    if (options.anyCache ?? true) {
      const stored = await caches.match(url)
      if (stored) return stored
    }
  }
  throw options.createError ? options.createError(url) : new Error(`Request failed for ${url}`)
}
