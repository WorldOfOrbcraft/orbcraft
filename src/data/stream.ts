import {inflateStream, isGzip} from './gzip'

/** A request callback does not need host-specific static helpers such as Bun's preconnect. */
export type FetchRequest = (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>

/** A body or decoded artifact passed its byte limit. Keeps the plain `Error` name and message. */
export class ByteLimitError extends Error {
  constructor(message: string, readonly maximumBytes: number) {
    super(message)
  }
}

/** Read a body into owned bytes while bounding retained storage and cancelling incomplete reads. */
export async function readBoundedStream(stream: ReadableStream<Uint8Array>, maximumBytes: number, signal?: AbortSignal,
  options: {expectedBytes?: number} = {}): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid artifact byte limit')
  const expected = options.expectedBytes
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 0)) throw new RangeError('Invalid expected byte count')
  const reader = stream.getReader()
  // A known length (e.g. Content-Length or a recorded size) is allocated once instead of grown by doubling.
  let buffer = new Uint8Array(expected === undefined ? 0 : Math.min(expected, maximumBytes))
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
      if (value.byteLength > maximumBytes - size) throw new ByteLimitError(`Artifact exceeds ${maximumBytes} bytes`, maximumBytes)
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
  /** Apply independent limits to the encoded body and the verified source bytes. */
  gzip?: {maximumEncodedBytes: number}
  signal?: AbortSignal
  timeoutMs?: number
  acquire?: (signal: AbortSignal) => Promise<() => void>
  verify?: (bytes: ArrayBuffer, signal: AbortSignal) => void | Promise<void>
  fetch?: FetchRequest
}

/** Decode an already-owned gzip artifact without copying it into a Blob, bounding the inflated size.
 * 0.23.0: the member's recorded size (ISIZE, its last four bytes) sizes the output once instead of doubling it; it
 * is only a hint, capped by `maximumBytes`, and a wrong one costs a regrowth, never a wrong result.
 */
export function decodeGzipBytes(bytes: ArrayBuffer | Uint8Array, maximumBytes: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const n = view.byteLength
  const expectedBytes = isGzip(view) ? (view[n - 4] | view[n - 3] << 8 | view[n - 2] << 16 | view[n - 1] << 24) >>> 0 : undefined
  return readBoundedStream(inflateStream(view, 'gzip'), maximumBytes, signal, {expectedBytes: expectedBytes === undefined ? undefined : Math.min(expectedBytes, maximumBytes)})
}

async function readGzipArtifact(source: ReadableStream<Uint8Array>, maximumEncodedBytes: number, maximumBytes: number, signal: AbortSignal) {
  let decoder: DecompressionStream
  try {
    decoder = new DecompressionStream('gzip')
  } catch (error) {
    await source.cancel(error).catch(() => undefined)
    throw error
  }
  let remaining = maximumEncodedBytes
  const limit = new TransformStream<Uint8Array, Uint8Array<ArrayBuffer>>({transform(chunk, stream) {
    if (chunk.byteLength > remaining) throw new ByteLimitError(`Encoded artifact exceeds ${maximumEncodedBytes} bytes`, maximumEncodedBytes)
    remaining -= chunk.byteLength
    // Fetch bodies contain ArrayBuffer-backed views. Forward each view without copying it.
    stream.enqueue(chunk as Uint8Array<ArrayBuffer>)
  }})
  const encoded: ReadableStream<BufferSource> = limit.readable
  const cleanup = Promise.allSettled([source.pipeTo(limit.writable, {signal}), encoded.pipeTo(decoder.writable, {signal})])
  try {
    return await readBoundedStream(decoder.readable, maximumBytes, signal)
  } finally {
    // Keep admission until cancellation propagates through both pipes to the source.
    await cleanup
  }
}

/** Bound fetch, body consumption and verification under the same admission lease and deadline. */
export async function readStreamArtifact(url: string | URL, options: StreamArtifactOptions): Promise<ArrayBuffer> {
  const {maximumBytes, signal, timeoutMs, acquire, verify, gzip} = options
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid artifact byte limit')
  const maximumEncodedBytes = gzip?.maximumEncodedBytes ?? maximumBytes
  if (!Number.isSafeInteger(maximumEncodedBytes) || maximumEncodedBytes < 0) throw new RangeError('Invalid encoded artifact byte limit')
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
    const oversized = Number(response.headers.get('content-length')) > maximumEncodedBytes
    try {
      check()
      if (!response.ok) throw new Error(`Failed to load artifact: ${response.status}`)
      if (oversized) throw new ByteLimitError(`Artifact exceeds ${maximumEncodedBytes} bytes`, maximumEncodedBytes)
      if (gzip && !response.body) throw new Error('Gzip artifact response is empty')
    } catch (error) {
      await response.body?.cancel(error).catch(() => undefined)
      throw error
    }
    const bytes = gzip
      ? await readGzipArtifact(response.body!, maximumEncodedBytes, maximumBytes, controller.signal)
      : response.body ? await readBoundedStream(response.body, maximumBytes, controller.signal) : new ArrayBuffer(0)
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

export interface MaybeGzipOptions {
  /** Limit for the body as transmitted. */
  readonly maximumEncodedBytes: number
  /** Limit for the bytes after decoding a gzip body (defaults to `maximumEncodedBytes`). */
  readonly maximumBytes?: number
  readonly signal?: AbortSignal
}

/** Read a body that may or may not still be gzip (a host may already have decoded it):
 * the gzip header is detected from the bytes and each side has its own limit.
 */
export async function readMaybeGzip(body: ReadableStream<Uint8Array> | null, options: MaybeGzipOptions): Promise<ArrayBuffer> {
  const {maximumEncodedBytes, signal} = options
  const bytes = body ? await readBoundedStream(body, maximumEncodedBytes, signal) : new ArrayBuffer(0)
  if (!isGzip(bytes)) return bytes
  return decodeGzipBytes(bytes, options.maximumBytes ?? maximumEncodedBytes, signal)
}

export interface NdjsonLineOptions {
  /** Longest line in UTF-8 bytes, the newline excluded. */
  readonly maxLineBytes: number
  readonly signal?: AbortSignal
  /** The application's own error for an oversized line. */
  readonly lineTooLong?: () => Error
}

/** Yield the non-blank lines of a newline-delimited stream, bounding each line's
 * size while it is still incomplete. The stream is cancelled when iteration stops early.
 */
export async function* readNdjsonLines(stream: ReadableStream<Uint8Array>, options: NdjsonLineOptions): AsyncGenerator<string> {
  const {maxLineBytes, signal} = options
  if (!Number.isSafeInteger(maxLineBytes) || maxLineBytes < 1) throw new RangeError('Invalid line byte limit')
  const tooLong = () => options.lineTooLong?.() ?? new ByteLimitError(`Line exceeds ${maxLineBytes} bytes`, maxLineBytes)
  const encoder = new TextEncoder()
  const bytesOf = (text: string) => text.length > maxLineBytes ? text.length : text.length * 3 <= maxLineBytes ? 0 : encoder.encode(text).byteLength
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      signal?.throwIfAborted()
      const chunk = await reader.read()
      signal?.throwIfAborted()
      buffer += decoder.decode(chunk.value, {stream: !chunk.done})
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      if (bytesOf(buffer) > maxLineBytes) throw tooLong()
      for (const line of lines) {
        if (bytesOf(line) > maxLineBytes) throw tooLong()
        if (line.trim()) yield line
        signal?.throwIfAborted()
      }
      if (chunk.done) break
    }
    if (buffer.trim()) yield buffer
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/** Why a declared-length body was rejected. */
export type DeclaredBodyFailure =
  | {readonly kind: 'content-type'; readonly expected: string; readonly actual: string}
  | {readonly kind: 'length'; readonly declared: string | null}
  | {readonly kind: 'exceeds'; readonly declared: number}
  | {readonly kind: 'mismatch'; readonly declared: number; readonly actual: number}

export interface DeclaredBodyOptions {
  /** Largest allowed declared length. */
  readonly maximumBytes: number
  /** Required media type, compared lower-case without parameters. */
  readonly contentType?: string
  readonly signal?: AbortSignal
  /** The application's own errors (defaults are plain Errors). */
  readonly createError?: (failure: DeclaredBodyFailure) => Error
}

/** Read a response whose `Content-Length` is required, within `maximumBytes`, and must
 * match the body exactly; the buffer is allocated once at the declared size. An unread
 * body is cancelled before a rejection settles.
 */
export async function readDeclaredBody(response: Response, options: DeclaredBodyOptions): Promise<Uint8Array> {
  const {maximumBytes, signal} = options
  const fail = (failure: DeclaredBodyFailure) => options.createError?.(failure) ?? new Error(
    failure.kind === 'content-type' ? `Unexpected content type ${failure.actual || 'none'}, expected ${failure.expected}`
      : failure.kind === 'length' ? 'Missing or invalid content length'
        : failure.kind === 'exceeds' ? `Body exceeds its declared ${failure.declared} bytes`
          : `Body has ${failure.actual} bytes, declared ${failure.declared}`)
  let declared: number
  try {
    signal?.throwIfAborted()
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid response byte limit')
    if (options.contentType !== undefined) {
      const actual = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase()
      if (actual !== options.contentType.toLowerCase()) throw fail({kind: 'content-type', expected: options.contentType, actual})
    }
    const raw = response.headers.get('content-length')
    declared = raw === null ? Number.NaN : Number(raw)
    if (!Number.isSafeInteger(declared) || declared < 0 || declared > maximumBytes) throw fail({kind: 'length', declared: raw})
    if (!response.body) {
      const body = new Uint8Array(await response.arrayBuffer())
      signal?.throwIfAborted()
      if (body.byteLength !== declared) throw fail({kind: 'mismatch', declared, actual: body.byteLength})
      return body
    }
  } catch (error) {
    await response.body?.cancel().catch(() => undefined)
    throw error
  }
  let body: ArrayBuffer
  try {
    body = await readBoundedStream(response.body, declared, signal, {expectedBytes: declared})
  } catch (error) {
    if (error instanceof ByteLimitError) throw fail({kind: 'exceeds', declared})
    throw error
  }
  if (body.byteLength !== declared) throw fail({kind: 'mismatch', declared, actual: body.byteLength})
  return new Uint8Array(body)
}

/** Reject a response whose declared `Content-Length` exceeds `maximumBytes` before
 * reading it; the body is cancelled first. A missing or unparseable length passes, so
 * pair this with a bounded reader. Returns the declared length, or null. */
export async function checkContentLength(response: Response, maximumBytes: number, createError?: (declared: number) => unknown): Promise<number | null> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 0) throw new RangeError('Invalid response byte limit')
  const raw = response.headers.get('content-length')
  const declared = raw === null || raw.trim() === '' ? Number.NaN : Number(raw)
  if (!Number.isSafeInteger(declared) || declared < 0) return null
  if (declared > maximumBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw createError ? createError(declared) : new Error(`Response declares ${declared} bytes, more than ${maximumBytes}`)
  }
  return declared
}
