/** @deprecated Synchronous byte LRU kept for compatibility; use `ByteCache` from
 * `@dajiaohuang/orbcraft/data/cache` with `peek`/`set` and `onEvict` instead. */
export class ByteCache<K, V> {
  private entries = new Map<K, {value: V; bytes: number}>()
  bytes = 0
  constructor(readonly limit: number, private release: (value: V) => void = () => {}) {if (limit <= 0) throw Error('Cache budget must be positive')}
  get(key: K): V | undefined {const entry = this.entries.get(key); if (!entry) return; this.entries.delete(key); this.entries.set(key, entry); return entry.value}
  set(key: K, value: V, bytes: number): boolean {
    if (bytes > this.limit) return false
    this.delete(key)
    while (this.bytes + bytes > this.limit) this.delete(this.entries.keys().next().value!)
    this.entries.set(key, {value, bytes}); this.bytes += bytes; return true
  }
  delete(key: K) {const entry = this.entries.get(key); if (entry) {this.entries.delete(key); this.bytes -= entry.bytes; this.release(entry.value)}}
  clear() {for (const key of this.entries.keys()) this.delete(key)}
}
export class FrameBudget {
  private samples: number[] = []
  ratio: number
  constructor(readonly maximum = 1.75, readonly minimum = .75, readonly targetMs = 16.7) {this.ratio = maximum}
  settle() {
    this.samples = []
    this.ratio = this.maximum
  }
  observe(duration: number): boolean {
    this.samples.push(duration); if (this.samples.length < 24) return false
    const median = this.samples.sort((a, b) => a - b)[12]; this.samples = []
    const previous = this.ratio
    if (median > this.targetMs * 1.45) this.ratio = Math.max(this.minimum, this.ratio - .25)
    return previous !== this.ratio
  }
}
/** Cancel superseded work and never publish a result from an older request. */
export class LatestRequest<T> {
  private controller: AbortController | null = null
  private revision = 0
  /** `discard` releases a result that arrived after it was superseded (e.g. closes an ImageBitmap). */
  async run(load: (signal: AbortSignal) => Promise<T>, publish: (result: T) => void, discard?: (result: T) => void): Promise<void> {
    this.controller?.abort(); const controller = this.controller = new AbortController(), revision = ++this.revision
    try {const result = await load(controller.signal); if (revision === this.revision && !controller.signal.aborted) publish(result); else discard?.(result)}
    catch (error) {if (!controller.signal.aborted) throw error}
  }
  cancel() {++this.revision; this.controller?.abort()}
}
