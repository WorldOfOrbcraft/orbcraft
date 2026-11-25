/** Read a body into owned bytes while bounding retained storage and cancelling incomplete reads. */
export async function readBoundedStream(stream: ReadableStream<Uint8Array>, maximumBytes: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid artifact byte limit')
  const reader = stream.getReader()
  let buffer = new Uint8Array(0)
  let size = 0
  let complete = false
  let cancellation: Promise<void> | undefined
  const cancel = (reason?: unknown) => cancellation ??= reader.cancel(reason).catch(() => undefined)
  const abort = () => { void cancel(signal?.reason) }
  signal?.addEventListener('abort', abort, {once: true})
  try {
    signal?.throwIfAborted()
    while (true) {
      const {done, value} = await reader.read()
      signal?.throwIfAborted()
      if (done) {complete = true; break}
      if (value.byteLength > maximumBytes - size) throw new Error(`Artifact exceeds ${maximumBytes} bytes`)
      const nextSize = size + value.byteLength
      if (nextSize > buffer.length) {
        const next = new Uint8Array(Math.min(maximumBytes, Math.max(nextSize, buffer.length * 2, 64 * 1024)))
        next.set(buffer.subarray(0, size))
        buffer = next
      }
      buffer.set(value, size)
      size = nextSize
    }
    return size === buffer.length ? buffer.buffer : buffer.slice(0, size).buffer
  } finally {
    signal?.removeEventListener('abort', abort)
    if (!complete) await cancel(signal?.reason)
    reader.releaseLock()
  }
}

export type StreamArtifactOptions = {
  maximumBytes: number
  signal?: AbortSignal
  timeoutMs?: number
  acquire?: (signal: AbortSignal) => Promise<() => void>
  verify?: (bytes: ArrayBuffer, signal: AbortSignal) => void | Promise<void>
  fetch?: typeof fetch
}

/** Bound fetch, body consumption and verification under the same admission lease and deadline. */
export async function readStreamArtifact(url: string | URL, options: StreamArtifactOptions): Promise<ArrayBuffer> {
  const {maximumBytes, signal, timeoutMs, acquire, verify} = options
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid artifact byte limit')
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647)) {
    throw new RangeError('Invalid artifact deadline')
  }
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', abort, {once: true})
  if (signal?.aborted) abort()
  const deadline = timeoutMs === undefined ? undefined : performance.now() + timeoutMs
  const expire = () => controller.abort(new DOMException('Artifact deadline exceeded', 'TimeoutError'))
  const timer = timeoutMs === undefined ? undefined : setTimeout(expire, timeoutMs)
  const check = () => {
    if (deadline !== undefined && performance.now() >= deadline) expire()
    controller.signal.throwIfAborted()
  }
  let release: (() => void) | undefined
  try {
    check()
    if (acquire) release = await acquire(controller.signal)
    check()
    const response = await (options.fetch ?? fetch)(url, {signal: controller.signal})
    const oversized = Number(response.headers.get('content-length')) > maximumBytes
    try {
      check()
      if (!response.ok) throw new Error(`Failed to load artifact: ${response.status}`)
      if (oversized) throw new Error(`Artifact exceeds ${maximumBytes} bytes`)
    } catch (error) {
      await response.body?.cancel(error).catch(() => undefined)
      throw error
    }
    const bytes = response.body ? await readBoundedStream(response.body, maximumBytes, controller.signal) : new ArrayBuffer(0)
    check()
    if (verify) {
      await verify(bytes, controller.signal)
      check()
    }
    return bytes
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    release?.()
  }
}

export type ShardWindowDiagnostics = {scheduled: number; delivered: number; discarded: number; peakBuffered: number}
type ShardOutcome<T> = {value: T} | {error: unknown}

/** Prefetch keyed shards with a hard bound on unresolved and buffered results.
 * Take keys in the consumer's release order and close the window in a finally block.
 * The loader receives the window signal and must release its resources before settling.
 */
export function createShardWindow<Key, Shard>(options: {capacity: number; signal?: AbortSignal; diagnostics?: boolean}) {
  const {capacity, signal} = options
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError('Invalid shard window capacity')
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', abort, {once: true})
  if (signal?.aborted) abort()
  const pending = new Map<Key, {result: Promise<ShardOutcome<Shard>>; taking: boolean}>()
  const diagnostics: ShardWindowDiagnostics | undefined = options.diagnostics
    ? {scheduled: 0, delivered: 0, discarded: 0, peakBuffered: 0} : undefined
  let closing: Promise<void> | undefined

  return {
    schedule(key: Key, load: (signal: AbortSignal) => Shard | Promise<Shard>) {
      controller.signal.throwIfAborted()
      if (pending.has(key)) return
      if (pending.size >= capacity) throw new Error('Shard window capacity exceeded')
      let settle!: (outcome: ShardOutcome<Shard>) => void
      const result = new Promise<ShardOutcome<Shard>>(resolve => {settle = resolve})
      pending.set(key, {result, taking: false})
      if (diagnostics) {
        diagnostics.scheduled++
        diagnostics.peakBuffered = Math.max(diagnostics.peakBuffered, pending.size)
      }
      try {
        Promise.resolve(load(controller.signal)).then(value => settle({value}), error => settle({error}))
      } catch (error) {
        settle({error})
      }
    },
    async take(key: Key): Promise<Shard> {
      controller.signal.throwIfAborted()
      const entry = pending.get(key)
      if (!entry || entry.taking) throw new Error('Shard is unavailable for delivery')
      entry.taking = true
      try {
        const outcome = await entry.result
        controller.signal.throwIfAborted()
        if ('error' in outcome) throw outcome.error
        if (diagnostics) diagnostics.delivered++
        return outcome.value
      } finally {
        pending.delete(key)
      }
    },
    close() {
      if (closing) return closing
      signal?.removeEventListener('abort', abort)
      const entries = [...pending.values()]
      if (diagnostics) diagnostics.discarded = entries.length
      pending.clear()
      closing = Promise.all(entries.map(entry => entry.result)).then(() => undefined)
      controller.abort()
      return closing
    },
    getDiagnostics(): ShardWindowDiagnostics | undefined {
      return diagnostics && {...diagnostics}
    },
  }
}
