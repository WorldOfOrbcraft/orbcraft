import {ByteCache} from './cache'
import {PersistentByteStore, type PersistentByteStoreOptions} from './persistent'

/**
 * Memory and persistence tiers for streamed tiles.
 *
 * `TileCache` keeps decoded tiles under a soft byte budget: least-recently-used tiles leave first, but tiles pinned by
 * the current frame never do, so a view that needs more than the budget is still drawn whole and the cache shrinks back
 * once the view moves. (`ByteCache` of `./data/cache` is the hard-budget cache for bytes and shared loads.)
 *
 * `TilePersistence` keeps the encoded bytes across sessions: IndexedDB in browsers (through `PersistentByteStore`, which
 * fails open on quota or timeouts), or a bounded in-memory store in Node, Bun and workers without IndexedDB.
 */

export interface TileCacheOptions<T> {
  /** Soft budget in bytes; may be changed later with `budgetBytes`. */
  readonly budgetBytes: number
  /** Bytes a value holds (decoded arrays, GPU buffers it owns, ...). */
  readonly sizeOf: (value: T) => number
  /** Called when a value leaves the cache (eviction, delete, replace or clear), e.g. to free GPU memory. */
  readonly onEvict?: (value: T, key: string) => void
}

export interface TileCacheDiagnostics {
  readonly entries: number
  readonly bytes: number
  readonly budgetBytes: number
  readonly pinned: number
  readonly pinnedBytes: number
  /** Bytes above the budget held only because they are pinned. */
  readonly overBudgetBytes: number
  readonly hits: number
  readonly misses: number
  readonly evictions: number
}

interface Node<T> {key: string; value: T; size: number; older: Node<T> | undefined; newer: Node<T> | undefined}

export class TileCache<T> {
  private readonly nodes = new Map<string, Node<T>>()
  private oldest: Node<T> | undefined
  private newest: Node<T> | undefined
  private pinned = new Set<string>()
  private total = 0
  private budget: number
  private counters = {hits: 0, misses: 0, evictions: 0}

  constructor(private readonly options: TileCacheOptions<T>) {
    this.budget = TileCache.validBudget(options.budgetBytes)
  }

  private static validBudget(bytes: number) {
    if (!(bytes >= 0) || !Number.isFinite(bytes)) throw new RangeError('Invalid tile cache budget')
    return bytes
  }

  get budgetBytes(): number {return this.budget}
  /** Change the budget (for example on a memory-pressure signal); trims at once. */
  set budgetBytes(bytes: number) {this.budget = TileCache.validBudget(bytes); this.trim()}

  get bytes(): number {return this.total}
  get size(): number {return this.nodes.size}

  get diagnostics(): TileCacheDiagnostics {
    let pinnedBytes = 0
    for (const key of this.pinned) pinnedBytes += this.nodes.get(key)?.size ?? 0
    return {
      entries: this.nodes.size, bytes: this.total, budgetBytes: this.budget, pinned: this.pinned.size, pinnedBytes,
      overBudgetBytes: Math.max(0, this.total - this.budget), ...this.counters,
    }
  }

  private unlink(node: Node<T>) {
    if (node.older) node.older.newer = node.newer
    else this.oldest = node.newer
    if (node.newer) node.newer.older = node.older
    else this.newest = node.older
    node.older = node.newer = undefined
  }

  private append(node: Node<T>) {
    node.older = this.newest
    if (this.newest) this.newest.newer = node
    else this.oldest = node
    this.newest = node
  }

  has(key: string): boolean {return this.nodes.has(key)}

  /** The value, marked as recently used. */
  get(key: string): T | undefined {
    const node = this.nodes.get(key)
    if (!node) {this.counters.misses++; return undefined}
    this.counters.hits++
    if (node !== this.newest) {this.unlink(node); this.append(node)}
    return node.value
  }

  /** The value without changing its recency. */
  peek(key: string): T | undefined {return this.nodes.get(key)?.value}

  /** Store a value (replacing any other under the key) and trim to the budget. Never refuses: the budget is soft. */
  set(key: string, value: T): void {
    const size = this.options.sizeOf(value)
    if (!(size >= 0)) throw new RangeError('Invalid tile size')
    const existing = this.nodes.get(key)
    if (existing) {
      this.unlink(existing)
      this.total -= existing.size
      if (existing.value !== value) this.options.onEvict?.(existing.value, key)
    }
    const node: Node<T> = {key, value, size, older: undefined, newer: undefined}
    this.nodes.set(key, node)
    this.append(node)
    this.total += size
    // The value just stored stays until the next trim (a frame's pin decides then), even when it is not pinned.
    this.trim(key)
  }

  delete(key: string): boolean {
    const node = this.nodes.get(key)
    if (!node) return false
    this.drop(node)
    return true
  }

  clear(): void {
    for (const node of [...this.nodes.values()]) this.drop(node)
    this.pinned.clear()
  }

  private drop(node: Node<T>) {
    this.unlink(node)
    this.nodes.delete(node.key)
    this.total -= node.size
    this.options.onEvict?.(node.value, node.key)
  }

  /** Replace the pinned set (the tiles the current frame draws or needs); pinned tiles are never evicted. */
  pin(keys: Iterable<string>): void {
    this.pinned = new Set(keys)
  }

  isPinned(key: string): boolean {return this.pinned.has(key)}

  /** Evict least-recently-used unpinned tiles (other than `keep`) until the cache is within its budget; returns the bytes freed. */
  trim(keep?: string): number {
    let freed = 0
    for (let node = this.oldest; node && this.total > this.budget;) {
      const next = node.newer
      if (!this.pinned.has(node.key) && node.key !== keep) {
        freed += node.size
        this.drop(node)
        this.counters.evictions++
      }
      node = next
    }
    return freed
  }

  keys(): string[] {return [...this.nodes.keys()]}
}

export interface TilePersistenceDiagnostics {
  readonly kind: TilePersistence['kind']
  readonly reads: number
  readonly hits: number
  readonly writes: number
  readonly skippedWrites: number
}

/** Encoded tile bytes kept across views (memory) or sessions (IndexedDB). Every method fails open. */
export interface TilePersistence {
  readonly kind: 'indexeddb' | 'memory'
  get(key: string, signal?: AbortSignal): Promise<Uint8Array | null>
  /** Store in the background; the bytes are copied. */
  put(key: string, bytes: Uint8Array): void
  /** Resolves once background writes have settled. */
  flush(): Promise<void>
  readonly diagnostics: TilePersistenceDiagnostics
}

/** A bounded in-memory tier (hard budget, LRU), the fallback where IndexedDB does not exist. */
export function memoryTilePersistence(options: {budgetBytes?: number} = {}): TilePersistence {
  const store = new ByteCache<Uint8Array, string>(options.budgetBytes ?? 64 * 1024 * 1024, bytes => bytes.byteLength)
  const counters = {reads: 0, hits: 0, writes: 0, skippedWrites: 0}
  return {
    kind: 'memory',
    async get(key) {
      counters.reads++
      const hit = store.peek(key, {touch: true})
      if (hit) counters.hits++
      return hit ?? null
    },
    put(key, bytes) {
      if (store.set(key, bytes.slice())) counters.writes++
      else counters.skippedWrites++
    },
    flush: async () => {},
    get diagnostics() {return {kind: 'memory' as const, ...counters}},
  }
}

export interface IndexedDbTilePersistenceOptions extends Omit<PersistentByteStoreOptions, 'namespaceOf' | 'isObsolete'> {
  /** Dataset release or tile-set version; records of another namespace are never returned. */
  readonly namespace?: string
  /**
   * Drop records of every other namespace in the database the first time this one is used (default false: they leave
   * through the LRU budget). Turn it on only when one tile set owns the database, as other sets would lose their tiles.
   */
  readonly dropOtherNamespaces?: boolean
}

/**
 * An IndexedDB tier with a global LRU byte budget (`PersistentByteStore`). Writes are queued behind each other; a
 * streaming burst may queue up to `maxPendingBytes` (default 32 MiB; `maxPendingWrites` default 4096 tiles) before
 * further writes are skipped (the tiles still load; they are only not persisted).
 */
export function indexedDbTilePersistence(options: IndexedDbTilePersistenceOptions): TilePersistence {
  const namespace = options.namespace ?? ''
  if (namespace.includes('|')) throw new RangeError('A tile namespace cannot contain |')
  const store = new PersistentByteStore({
    maxPendingWrites: 4096, maxPendingBytes: 32 * 1024 * 1024,
    ...options,
    namespaceOf: key => key.slice(0, key.indexOf('|')),
    isObsolete: options.dropOtherNamespaces ? (stored, active) => stored !== active : undefined,
  })
  const full = (key: string) => `${namespace}|${key}`
  return {
    kind: 'indexeddb',
    async get(key, signal) {
      const buffer = await store.read(full(key), signal)
      return buffer ? new Uint8Array(buffer) : null
    },
    put(key, bytes) {store.schedule(full(key), bytes.slice().buffer)},
    flush: () => store.flush(),
    get diagnostics() {
      const d = store.diagnostics
      return {kind: 'indexeddb' as const, reads: d.reads, hits: d.hits, writes: d.writes, skippedWrites: d.skippedWrites}
    },
  }
}

export interface TilePersistenceOptions {
  /** IndexedDB database name; without one, or without IndexedDB (Node, Bun), the memory tier is used. */
  readonly database?: string
  readonly namespace?: string
  /** Budget of the chosen tier (default 256 MiB for IndexedDB, 64 MiB in memory). */
  readonly budgetBytes?: number
}

/** IndexedDB where it exists and a database is named, else the in-memory tier. */
export function createTilePersistence(options: TilePersistenceOptions = {}): TilePersistence {
  if (options.database && typeof indexedDB !== 'undefined') {
    return indexedDbTilePersistence({database: options.database, namespace: options.namespace, maxBytes: options.budgetBytes})
  }
  return memoryTilePersistence({budgetBytes: options.budgetBytes})
}
