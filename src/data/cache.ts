export interface ByteCacheKey {
  readonly resource: string
  readonly version: string
  readonly part: string
}

export interface ByteCacheDiagnostics {
  readonly entries: number
  readonly bytes: number
  readonly inFlight: number
  readonly hits: number
  readonly misses: number
  readonly joins: number
  readonly evictions: number
  readonly abortedLoads: number
}

interface Pending<T> {
  readonly controller: AbortController
  readonly promise: Promise<T>
  subscribers: number
  settled: boolean
  /** Set by delete/clear: the load still settles for its subscribers but is not stored. */
  detached: boolean
}

export interface ByteCacheOptions {
  /** Also cap the number of entries; useful when sizes are estimates. */
  readonly maxEntries?: number
  /** Treat a stored value as missing once it is this old (ms); `set`/`get` may override per entry. */
  readonly maxAgeMs?: number
  /** Clock for `maxAgeMs` (default `Date.now`). */
  readonly now?: () => number
}

/** Byte-budgeted LRU with reference-counted cancellation of shared loads. */
export class ByteCache<T> {
  private readonly entries = new Map<string, { value: T; size: number; expires: number }>()
  private readonly pending = new Map<string, Pending<T>>()
  private bytes = 0
  private hits = 0
  private misses = 0
  private joins = 0
  private evictions = 0
  private abortedLoads = 0

  readonly maxEntries: number
  readonly maxAgeMs: number
  private readonly now: () => number

  /** A cache bounded only by its entry count. */
  static count<T>(maxEntries: number, options: Omit<ByteCacheOptions, 'maxEntries'> = {}): ByteCache<T> {
    return new ByteCache<T>(Number.POSITIVE_INFINITY, () => 0, {...options, maxEntries})
  }

  constructor(
    readonly maxBytes: number,
    private readonly sizeOf: (value: T) => number,
    options: ByteCacheOptions = {},
  ) {
    // Infinity makes a count-only cache bounded by `maxEntries`.
    if (!(Number.isSafeInteger(maxBytes) || maxBytes === Number.POSITIVE_INFINITY) || maxBytes < 0) throw new RangeError('Invalid byte budget')
    this.maxEntries = options.maxEntries ?? Number.POSITIVE_INFINITY
    if (this.maxEntries !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1)) throw new RangeError('Invalid entry limit')
    this.maxAgeMs = ByteCache.age(options.maxAgeMs)
    this.now = options.now ?? Date.now
  }

  private static age(value: number | undefined): number {
    if (value === undefined) return Number.POSITIVE_INFINITY
    if (!(value > 0)) throw new RangeError('Invalid maximum age')
    return value
  }

  /** The live entry for `id`; an expired one is dropped. */
  private live(id: string): { value: T; size: number; expires: number } | undefined {
    const entry = this.entries.get(id)
    if (!entry || entry.expires > this.now()) return entry
    this.entries.delete(id)
    this.bytes -= entry.size
    return undefined
  }

  private static id(key: ByteCacheKey): string {
    return JSON.stringify([key.resource, key.version, key.part])
  }

  /** Read a stored value without loading it; it keeps its recency unless `touch` is set. */
  peek(key: ByteCacheKey, options: { touch?: boolean } = {}): T | undefined {
    const id = ByteCache.id(key)
    const entry = this.live(id)
    if (entry && options.touch) { this.entries.delete(id); this.entries.set(id, entry) }
    return entry?.value
  }

  /** Store a value obtained elsewhere, e.g. a record that arrived inside a parent page.
   * A load in flight for the key still settles for its callers but is not stored over it.
   */
  set(key: ByteCacheKey, value: T, options: { maxAgeMs?: number } = {}): void {
    const id = ByteCache.id(key)
    const pending = this.pending.get(id)
    if (pending) { pending.detached = true; this.pending.delete(id) }
    this.store(id, value, options.maxAgeMs === undefined ? this.maxAgeMs : ByteCache.age(options.maxAgeMs))
  }

  has(key: ByteCacheKey): boolean {
    return Boolean(this.live(ByteCache.id(key)))
  }

  /** Forget a stored value, e.g. after it failed to decode. An in-flight load
   * for the key still settles for its callers but is not stored.
   */
  delete(key: ByteCacheKey): boolean {
    const id = ByteCache.id(key)
    const pending = this.pending.get(id)
    if (pending) { pending.detached = true; this.pending.delete(id) }
    const entry = this.entries.get(id)
    if (!entry) return Boolean(pending)
    this.entries.delete(id)
    this.bytes -= entry.size
    return true
  }

  /** Drop every stored value. In-flight loads are detached, or aborted with `abort`. */
  clear(options: { abort?: boolean; reason?: unknown } = {}): void {
    for (const pending of this.pending.values()) {
      pending.detached = true
      if (options.abort && !pending.settled) pending.controller.abort(options.reason)
    }
    this.pending.clear()
    this.entries.clear()
    this.bytes = 0
  }

  get diagnostics(): ByteCacheDiagnostics {
    return {
      entries: this.entries.size, bytes: this.bytes, inFlight: this.pending.size,
      hits: this.hits, misses: this.misses, joins: this.joins,
      evictions: this.evictions, abortedLoads: this.abortedLoads,
    }
  }

  async get(
    key: ByteCacheKey,
    load: (signal: AbortSignal) => Promise<T>,
    options: { signal?: AbortSignal; retain?: boolean; maxAgeMs?: number; abortError?: () => unknown } = {},
  ): Promise<T> {
    const { signal, retain = true } = options
    const maxAge = options.maxAgeMs === undefined ? this.maxAgeMs : ByteCache.age(options.maxAgeMs)
    signal?.throwIfAborted()
    const id = ByteCache.id(key)
    const cached = this.live(id)
    if (cached) {
      this.hits++
      this.entries.delete(id)
      this.entries.set(id, cached)
      return cached.value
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
        if (retain && !pending.detached) this.store(id, value, maxAge)
        return value
      }).finally(() => {
        pending.settled = true
        if (this.pending.get(id) === pending) this.pending.delete(id)
      })
      const pending: Pending<T> = { controller, promise, subscribers: 0, settled: false, detached: false }
      entry = pending
      this.pending.set(id, entry)
    }

    const pending = entry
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
        if (!pending.settled && pending.subscribers === 0) {
          if (this.pending.get(id) === pending) this.pending.delete(id)
          this.abortedLoads++
          pending.controller.abort(signal?.reason)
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

  private store(id: string, value: T, maxAge = this.maxAgeMs): void {
    const byteLength = this.sizeOf(value)
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) throw new RangeError('Invalid cache entry size')
    const size = Math.max(1, byteLength)
    if (size > this.maxBytes) return
    const previous = this.entries.get(id)
    if (previous) { this.entries.delete(id); this.bytes -= previous.size }
    while (this.bytes > this.maxBytes - size || this.entries.size >= this.maxEntries) {
      const oldest = this.entries.entries().next().value!
      this.entries.delete(oldest[0])
      this.bytes -= oldest[1].size
      this.evictions++
    }
    this.entries.set(id, { value, size, expires: this.now() + maxAge })
    this.bytes += size
  }
}

export interface HttpRange {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly start: number
  readonly end: number
  readonly total: number
  readonly etag: string | null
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
  fetch?: typeof fetch
  /** Fixed request settings for this reader. Range and If-Match are managed by the reader. */
  request?: Omit<RequestInit, 'signal' | 'method' | 'body'>
  chunkBytes?: number
  maxReadBytes?: number
  concurrency?: number
}

function strongEtag(value: string | null): string | null {
  return value && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value) ? value : null
}

/** Reads inclusive byte ranges from one pinned asset snapshot. */
export class HttpRangeReader {
  private readonly cache: ByteCache<HttpRange>
  private readonly fetcher: typeof fetch
  private readonly chunkBytes: number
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
      const first = await this.readChunk(start, start + Math.min(end - start, this.chunkBytes - 1), readSignal)
      const last = Math.min(end, first.total - 1)
      const bytes = new Uint8Array(last - start + 1)
      bytes.set(first.bytes)
      let next = first.end + 1
      const workers = Math.min(this.concurrency, Math.ceil((last - first.end) / this.chunkBytes))
      await Promise.all(Array.from({ length: workers }, async () => {
        while (next <= last) {
          const offset = next
          const chunkEnd = offset + Math.min(last - offset, this.chunkBytes - 1)
          next = chunkEnd + 1
          const chunk = await this.readChunk(offset, chunkEnd, readSignal)
          bytes.set(chunk.bytes, offset - start)
        }
      }))
      return { bytes, start, end: last, total: first.total, etag: first.etag }
    } finally {
      controller.abort()
    }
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
