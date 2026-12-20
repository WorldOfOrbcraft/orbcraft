import {ByteLimitError, decodeGzipBytes, readBoundedStream} from './stream'
import {isGzip} from './gzip'
import {abortableDelay, deadlineSignal} from './concurrency'
import {sha256Hex} from './sha256'

// Kept in its own module so `orbcraft/content` can hash packs without the stream and retry code.
export {sha256Hex}

/** A published file whose bytes are pinned by content hashes.
 * `sha256` covers the bytes as transmitted. When the file is gzip encoded,
 * `sourceSha256` covers the decoded bytes; otherwise `sha256` alone applies.
 */
export interface VerifiedFile {
  readonly url: string
  readonly sha256?: string
  readonly sourceSha256?: string
  readonly mediaType?: string
  /** Expected byte count of the gzip body as stored. Checked only when the body
   * arrives gzip encoded, because a browser may already have decoded it.
   */
  readonly bytes?: number
  /** Expected decoded byte count; a plain body falls back to `bytes` when absent, like the hashes. */
  readonly sourceBytes?: number
}

/** What failed in a pinned file: a digest or a recorded byte count. */
/** `encoded` tells whether the body arrived gzip encoded; `decoded` whether the
 * failing check ran on the bytes after decoding them here.
 */
export type VerificationFailure =
  | {readonly kind: 'sha256'; readonly label: string; readonly expected: string; readonly actual: string; readonly decoded: boolean; readonly encoded: boolean}
  | {readonly kind: 'size'; readonly label: string; readonly expected: number; readonly actual: number; readonly decoded: boolean; readonly encoded: boolean}
  | {readonly kind: 'http'; readonly label: string; readonly status: number}
  /** The announced, transmitted or decoded body passed `maximumBytes`. */
  | {readonly kind: 'limit'; readonly label: string; readonly maximum: number; readonly decoded: boolean}
  /** The response's media type differs from `contentType`. */
  | {readonly kind: 'content-type'; readonly label: string; readonly expected: string; readonly actual: string | null}

export interface VerifiedFetchOptions {
  /** Resolves relative file URLs. Absolute http(s) URLs are used as is. */
  readonly baseUrl?: string
  /** Hard limit for both the transmitted and the decoded bytes. */
  readonly maximumBytes: number
  readonly signal?: AbortSignal
  readonly fetch?: import('./stream').FetchRequest
  /** Read a Cache Storage copy first; on a hash mismatch evict it and refetch once from the network. */
  readonly cacheStorage?: boolean
  /** Leave gzip bodies encoded. The transmitted hash is still checked. */
  readonly keepEncoded?: boolean
  /** Build the application's own error for a failed request, digest, size or byte limit
   * (default Error / IntegrityError / RangeError / ByteLimitError).
   */
  readonly createError?: (failure: VerificationFailure) => Error
  /** Abort the whole fetch, read and check after this many ms (a `TimeoutError` unless `signal` aborts first). */
  readonly timeoutMs?: number
  /** Required media type, compared without parameters and case; e.g. 'application/json'. */
  readonly contentType?: string
  /** Extra request options, e.g. `redirect: 'error'`; `signal` and `cache` are set here. */
  readonly init?: Omit<RequestInit, 'signal'>
}

function failure(options: Pick<VerifiedFetchOptions, 'createError'>, detail: VerificationFailure): Error {
  if (options.createError) return options.createError(detail)
  if (detail.kind === 'http') return new Error(`Request failed (${detail.status}) for ${detail.label}`)
  if (detail.kind === 'limit') return new ByteLimitError(`${detail.label} exceeds ${detail.maximum} bytes`, detail.maximum)
  if (detail.kind === 'content-type') return new Error(`${detail.label} has media type ${detail.actual ?? 'none'}, expected ${detail.expected}`)
  return detail.kind === 'sha256' ? new IntegrityError(detail.label, detail.expected, detail.actual)
    : new RangeError(`${detail.label} has ${detail.actual} bytes, expected ${detail.expected}`)
}

type Checks = Pick<VerifiedFetchOptions, 'createError'>

/** Read or decode within the limit; without `createError` the original limit error is kept. */
async function bounded<T>(work: Promise<T>, label: string, decoded: boolean, options: Checks): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof ByteLimitError && options.createError) {
      throw options.createError({kind: 'limit', label, maximum: error.maximumBytes, decoded})
    }
    throw error
  }
}

/** Check the body as received: a gzip body against `bytes`/`sha256`, a plain one
 * against the source values with the transmitted ones as fallback.
 */
async function checkReceived(file: Omit<VerifiedFile, 'url'>, body: ArrayBuffer, label: string, options: Checks): Promise<void> {
  const encoded = isGzip(body)
  await check(body, encoded ? file.bytes : file.sourceBytes ?? file.bytes, encoded ? file.sha256 : file.sourceSha256 ?? file.sha256, label, false, encoded, options)
}

async function check(bytes: ArrayBuffer, size: number | undefined, digest: string | undefined, label: string, decoded: boolean, encoded: boolean, options: Checks): Promise<void> {
  if (size !== undefined) {
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`Invalid recorded size for ${label}`)
    if (bytes.byteLength !== size) throw failure(options, {kind: 'size', label, expected: size, actual: bytes.byteLength, decoded, encoded})
  }
  if (!digest) return
  const actual = await sha256Hex(bytes)
  if (actual !== digest) throw failure(options, {kind: 'sha256', label, expected: digest, actual, decoded, encoded})
}

const digestPattern = /^[a-f0-9]{64}$/

/** Whether `value` is a lower-case hex SHA-256 digest. */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && digestPattern.test(value)
}

/** Whether `path` is a plain relative path: no empty, `.` or `..` segment, no leading
 * slash, backslash, `?`, `#`, `%` or control character; optionally under `prefix`.
 */
export function safeRelativePath(path: unknown, prefix = ''): path is string {
  return typeof path === 'string' && path.length > prefix.length && path.startsWith(prefix)
    && !/[\\?#%]/.test(path) && ![...path].some(character => character.charCodeAt(0) < 32)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

function mediaTypeOf(response: Response): string | null {
  const header = response.headers.get('content-type')
  return header === null ? null : header.split(';')[0].trim().toLowerCase()
}

async function checkContentType(response: Response, label: string, options: Pick<VerifiedFetchOptions, 'contentType' | 'createError'>): Promise<void> {
  if (options.contentType === undefined) return
  const actual = mediaTypeOf(response)
  if (actual === options.contentType.toLowerCase()) return
  await response.body?.cancel().catch(() => undefined)
  throw failure(options, {kind: 'content-type', label, expected: options.contentType, actual})
}

/** Alias of `./data/gzip` isGzip (0.23.0: at least 18 bytes starting `1f 8b 08`; it was any two bytes `1f 8b`). */
export {isGzip}

export class IntegrityError extends Error {
  constructor(readonly label: string, readonly expected: string, readonly actual: string) {
    super(`SHA-256 mismatch for ${label}`)
    this.name = 'IntegrityError'
  }
}

/** Throw `IntegrityError`, or the caller's own error, when the digest differs; otherwise return the digest. */
export async function assertSha256(data: ArrayBuffer | ArrayBufferView | string, expected: string, label = 'artifact',
  createError?: (actual: string) => Error): Promise<string> {
  if (!digestPattern.test(expected)) throw new Error(`Invalid expected SHA-256 for ${label}`)
  const actual = await sha256Hex(data)
  if (actual !== expected) throw createError?.(actual) ?? new IntegrityError(label, expected, actual)
  return actual
}

export function resolveFileUrl(url: string, baseUrl?: string): string {
  if (!baseUrl || /^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return url
  return `${baseUrl.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`
}

async function evictFromCacheStorage(url: string): Promise<void> {
  if (typeof caches === 'undefined') return
  await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).delete(url)))
}

async function transmitted(url: string, options: VerifiedFetchOptions, network: boolean): Promise<{bytes: ArrayBuffer; cached: boolean}> {
  const {signal, maximumBytes} = options
  signal?.throwIfAborted()
  const cached = !network && options.cacheStorage && typeof caches !== 'undefined' && typeof caches.match === 'function'
    ? await caches.match(url) : undefined
  const response = cached ?? await (options.fetch ?? fetch)(url, {...options.init, signal, ...(network ? {cache: 'reload' as const} : {})})
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw failure(options, {kind: 'http', label: url, status: response.status})
  }
  await checkContentType(response, url, options)
  if (Number(response.headers.get('content-length')) > maximumBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw failure(options, {kind: 'limit', label: url, maximum: maximumBytes, decoded: false})
  }
  const bytes = response.body ? await bounded(readBoundedStream(response.body, maximumBytes, signal), url, false, options) : new ArrayBuffer(0)
  return {bytes, cached: Boolean(cached)}
}

/** Fetch a pinned file, check its hashes and return the decoded bytes. */
export async function fetchVerified(file: VerifiedFile, options: VerifiedFetchOptions): Promise<ArrayBuffer> {
  if (options.timeoutMs === undefined) return fetchVerifiedOnce(file, options)
  const deadline = deadlineSignal(options.timeoutMs, {signal: options.signal})
  try {
    const bytes = await fetchVerifiedOnce(file, {...options, signal: deadline.signal})
    deadline.check()
    return bytes
  } finally { deadline.clear() }
}

async function fetchVerifiedOnce(file: VerifiedFile, options: VerifiedFetchOptions): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(options.maximumBytes) || options.maximumBytes <= 0) throw new RangeError('Invalid byte limit')
  for (const hash of [file.sha256, file.sourceSha256]) if (hash !== undefined && !digestPattern.test(hash)) throw new Error(`Invalid SHA-256 for ${file.url}`)
  const url = resolveFileUrl(file.url, options.baseUrl)
  let attempt = await transmitted(url, options, false)
  for (;;) {
    try {
      await checkReceived(file, attempt.bytes, file.url, options)
      break
    } catch (error) {
      // A stale or corrupt Cache Storage copy must not be served again.
      if (!attempt.cached) throw error
      await evictFromCacheStorage(url)
      attempt = await transmitted(url, options, true)
    }
  }
  if (!isGzip(attempt.bytes) || options.keepEncoded) return attempt.bytes
  const decoded = await bounded(decodeGzipBytes(attempt.bytes, options.maximumBytes, options.signal), `${file.url} (decoded)`, true, options)
  await check(decoded, file.sourceBytes, file.sourceSha256, `${file.url} (decoded)`, true, true, options)
  return decoded
}

export interface VerifiedResponse {
  /** The bytes as transmitted, after their hash was checked. */
  readonly transmitted: ArrayBuffer
  /** Decoded bytes (the same buffer when the body was not gzip). */
  readonly decoded: ArrayBuffer
  /** A fresh, unread copy of the response, e.g. to put into Cache Storage. */
  readonly response: Response
}

/** Verify a response the caller fetched itself, returning its bytes and an unread copy. */
export async function verifyResponse(response: Response, file: Omit<VerifiedFile, 'url'> & {url?: string},
  options: Pick<VerifiedFetchOptions, 'maximumBytes' | 'signal' | 'createError' | 'contentType'>): Promise<VerifiedResponse> {
  const label = file.url || response.url || 'response'
  if (!Number.isSafeInteger(options.maximumBytes) || options.maximumBytes <= 0) throw new RangeError('Invalid byte limit')
  if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw failure(options, {kind: 'http', label, status: response.status}) }
  await checkContentType(response, label, options)
  if (Number(response.headers.get('content-length')) > options.maximumBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw failure(options, {kind: 'limit', label, maximum: options.maximumBytes, decoded: false})
  }
  const transmitted = response.body ? await bounded(readBoundedStream(response.body, options.maximumBytes, options.signal), label, false, options) : new ArrayBuffer(0)
  const encoded = isGzip(transmitted)
  await checkReceived(file, transmitted, label, options)
  let decoded = transmitted
  if (encoded) {
    decoded = await bounded(decodeGzipBytes(transmitted, options.maximumBytes, options.signal), `${label} (decoded)`, true, options)
    await check(decoded, file.sourceBytes, file.sourceSha256, `${label} (decoded)`, true, true, options)
  }
  const copy = new Response(transmitted.slice(0), {status: response.status, statusText: response.statusText, headers: response.headers})
  return {transmitted, decoded, response: copy}
}

/** Decode UTF-8 JSON strictly; `application/x-ndjson` files return one value per line. */
export function parseVerifiedJson<T>(bytes: ArrayBuffer, mediaType?: string): T {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
  return (mediaType === 'application/x-ndjson'
    ? text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as unknown)
    : JSON.parse(text)) as T
}

export async function fetchVerifiedJson<T>(file: VerifiedFile, options: VerifiedFetchOptions): Promise<T> {
  return parseVerifiedJson<T>(await fetchVerified(file, options), file.mediaType)
}

/** Delay advertised by a `Retry-After` header (delta seconds or HTTP date), capped
 * at `maximumMs`; undefined when absent or invalid. Huge values saturate at the cap.
 */
export function retryAfterMs(response: Response, maximumMs = 30_000): number | undefined {
  const raw = response.headers.get('retry-after')?.trim()
  if (!raw) return undefined
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw)
    if (!Number.isFinite(seconds) || seconds >= maximumMs / 1000) return maximumMs
    return Math.max(0, Math.ceil(seconds * 1000))
  }
  const delay = Date.parse(raw) - Date.now()
  return Number.isFinite(delay) ? Math.min(maximumMs, Math.max(0, Math.ceil(delay))) : undefined
}

export interface FetchRetryOptions {
  readonly signal?: AbortSignal
  readonly fetch?: import('./stream').FetchRequest
  /** Total attempts including the first (default 2). */
  readonly attempts?: number
  /** Statuses worth another attempt (default 408, 429 and 5xx). */
  readonly retryStatus?: (status: number) => boolean
  /** Replay after a transport error (default true); a replay may repeat server work. */
  readonly retryNetworkErrors?: boolean
  /** Retry a status only when the server advertised `Retry-After`. */
  readonly requireRetryAfter?: boolean
  /** Wait when no `Retry-After` applies (default 100 ms); a function of the attempt that failed (0 first) gives a backoff. */
  readonly delayMs?: number | ((attempt: number) => number)
  /** Cap for an advertised delay (default 30 s). */
  readonly maxRetryAfterMs?: number
  /** Told before each wait: which attempt failed, how long the wait is, and the status or error that caused it. */
  readonly onRetry?: (retry: FetchRetryEvent) => void
  /** The wait itself (default an abortable timer), e.g. to also wait until the browser is back online. */
  readonly wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void>
}

/** One retry decision of `fetchWithRetry`. */
export interface FetchRetryEvent {
  /** The attempt that failed, 0 for the first. */
  readonly attempt: number
  readonly delayMs: number
  readonly status?: number
  readonly error?: unknown
}

const transientStatus = (status: number) => status === 408 || status === 429 || status >= 500

/** Fetch, retrying transient statuses and transport errors. A retried response's body is
 * cancelled before waiting; the final response, successful or not, is the caller's.
 */
export async function fetchWithRetry(input: RequestInfo | URL, init: Omit<RequestInit, 'signal'> = {}, options: FetchRetryOptions = {}): Promise<Response> {
  const {signal, attempts = 2, delayMs = 100} = options
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new RangeError('Invalid attempt count')
  const fetcher = options.fetch ?? fetch
  const retryStatus = options.retryStatus ?? transientStatus
  const backoff = (attempt: number) => typeof delayMs === 'function' ? delayMs(attempt) : delayMs
  const pause = options.wait ?? abortableDelay
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    const last = attempt + 1 >= attempts
    let response: Response
    try {
      response = await fetcher(input, {...init, signal})
    } catch (error) {
      signal?.throwIfAborted()
      if (last || options.retryNetworkErrors === false) throw error
      const wait = backoff(attempt)
      options.onRetry?.({attempt, delayMs: wait, error})
      if (wait > 0 || options.wait) await pause(wait, signal)
      continue
    }
    if (last || !retryStatus(response.status)) return response
    const advertised = retryAfterMs(response, options.maxRetryAfterMs)
    if (options.requireRetryAfter && advertised === undefined) return response
    await response.body?.cancel().catch(() => undefined)
    const wait = advertised ?? backoff(attempt)
    options.onRetry?.({attempt, delayMs: wait, status: response.status})
    if (wait > 0 || options.wait) await pause(wait, signal)
  }
}

/** Why `fetchJson` or `fetchText` failed. */
export type JsonFetchFailure =
  | {readonly kind: 'status'; readonly status: number; readonly response: Response
    /** The error body when `errorBody` is set: parsed JSON (`'json'`, undefined when it is not JSON) or text. */
    readonly body?: unknown
    /** The error body as text when `errorBody` is set. */
    readonly text?: string}
  | {readonly kind: 'limit'; readonly maximum: number}
  /** `requireContentLength` was set and the response declared no length. */
  | {readonly kind: 'length'; readonly response: Response}
  /** The media type did not match `contentType`. */
  | {readonly kind: 'contentType'; readonly contentType: string | null}
  | {readonly kind: 'parse'; readonly error: unknown}
  | {readonly kind: 'invalid'; readonly error: unknown}

export type TextFetchFailure = JsonFetchFailure

export interface BoundedFetchOptions {
  readonly signal?: AbortSignal
  readonly init?: Omit<RequestInit, 'signal'>
  readonly fetch?: import('./stream').FetchRequest
  /** Largest body (default 32 MiB). */
  readonly maximumBytes?: number
  /** Deadline for the whole fetch, retries and body included. */
  readonly timeoutMs?: number
  /** Retry transient statuses and transport errors (see `fetchWithRetry`). */
  readonly retry?: Omit<FetchRetryOptions, 'signal' | 'fetch'>
  /** Take an admission slot (e.g. `Admission.acquire`) before fetching; released after the body is read. */
  readonly acquire?: (signal?: AbortSignal) => Promise<() => void>
  /** Reject a response without a valid Content-Length. */
  readonly requireContentLength?: boolean
  /** Required media type(s), compared without parameters, e.g. `'application/json'`. */
  readonly contentType?: string | readonly string[]
  /** Read a failed response's body (up to `maximumErrorBytes`, default 64 KiB) into the
   * status failure, e.g. an API's `{error}` message. */
  readonly errorBody?: 'json' | 'text'
  readonly maximumErrorBytes?: number
  readonly createError?: (failure: JsonFetchFailure, url: string) => unknown
}

export interface JsonFetchOptions<T> extends BoundedFetchOptions {
  /** Check the parsed value; throw to reject it. */
  readonly validate?: (value: unknown) => void
}

export interface TextFetchOptions extends BoundedFetchOptions {
  /** Check the text; throw to reject it. */
  readonly validate?: (text: string) => void
}

/** Read at most `maximumBytes` of a response body as text, e.g. an error message; never throws
 * for an oversized or broken body (returns what fits, or undefined). */
export async function readErrorText(response: Response, maximumBytes = 64 * 1024, signal?: AbortSignal): Promise<string | undefined> {
  if (!response.body) return undefined
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < maximumBytes) {
      signal?.throwIfAborted()
      const {done, value} = await reader.read()
      if (done) break
      const room = maximumBytes - size
      chunks.push(value.byteLength > room ? value.subarray(0, room) : value)
      size += Math.min(room, value.byteLength)
    }
  } catch (error) {
    if (signal?.aborted) throw error
    if (!chunks.length) return undefined
  } finally {
    reader.cancel().catch(() => undefined)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return new TextDecoder().decode(bytes)
}

const defaultFailureMessage = (failure: JsonFetchFailure, url: string, what: string) =>
  failure.kind === 'status' ? `Request for ${url} failed (${failure.status})`
    : failure.kind === 'limit' ? `Response for ${url} exceeds ${failure.maximum} bytes`
      : failure.kind === 'length' ? `Response for ${url} has no declared length`
        : failure.kind === 'contentType' ? `Unexpected content type ${failure.contentType ?? '(none)'} from ${url}`
          : failure.kind === 'parse' ? `Invalid ${what} from ${url}` : `Unexpected ${what} from ${url}`

async function fetchBoundedBytes(url: string, options: BoundedFetchOptions, fail: (failure: JsonFetchFailure) => unknown): Promise<ArrayBuffer> {
  const maximumBytes = options.maximumBytes ?? 32 * 1024 * 1024
  const deadline = options.timeoutMs === undefined ? undefined : deadlineSignal(options.timeoutMs, {signal: options.signal})
  const signal = deadline?.signal ?? options.signal
  let release: (() => void) | undefined
  try {
    if (options.acquire) release = await options.acquire(signal)
    const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
    const response = options.retry
      ? await fetchWithRetry(url, options.init, {...options.retry, signal, fetch: fetcher})
      : await fetcher(url, {...options.init, signal})
    if (!response.ok) {
      if (!options.errorBody) {
        await response.body?.cancel().catch(() => undefined)
        throw fail({kind: 'status', status: response.status, response})
      }
      const text = await readErrorText(response, options.maximumErrorBytes ?? 64 * 1024, signal)
      let body: unknown = text
      if (options.errorBody === 'json') {
        try { body = text === undefined ? undefined : JSON.parse(text) } catch { body = undefined }
      }
      throw fail({kind: 'status', status: response.status, response, body, text})
    }
    if (options.contentType !== undefined) {
      const wanted = typeof options.contentType === 'string' ? [options.contentType] : options.contentType
      const actual = response.headers.get('content-type')
      const base = actual?.split(';')[0].trim().toLowerCase()
      if (!base || !wanted.some(type => type.toLowerCase() === base)) {
        await response.body?.cancel().catch(() => undefined)
        throw fail({kind: 'contentType', contentType: actual})
      }
    }
    const header = response.headers.get('content-length')
    const declared = header !== null && /^\d+$/.test(header.trim()) ? Number(header) : Number.NaN
    if (options.requireContentLength && !Number.isSafeInteger(declared)) {
      await response.body?.cancel().catch(() => undefined)
      throw fail({kind: 'length', response})
    }
    if (Number.isSafeInteger(declared) && declared > maximumBytes) {
      await response.body?.cancel().catch(() => undefined)
      throw fail({kind: 'limit', maximum: maximumBytes})
    }
    try {
      return response.body ? await readBoundedStream(response.body, maximumBytes, signal) : await response.arrayBuffer()
    } catch (error) {
      if (error instanceof ByteLimitError) throw fail({kind: 'limit', maximum: maximumBytes})
      throw error
    }
  } finally {
    release?.()
    deadline?.clear()
  }
}

/** Fetch an unpinned JSON resource: 2xx required, bounded body, strict UTF-8, optional
 * retry, admission, media-type and length checks and validation. For a published file
 * pinned by hashes use `fetchVerifiedJson`. */
export async function fetchJson<T>(url: string, options: JsonFetchOptions<T> = {}): Promise<T> {
  const fail = (failure: JsonFetchFailure) => options.createError?.(failure, url) ?? new Error(defaultFailureMessage(failure, url, 'JSON'))
  const bytes = await fetchBoundedBytes(url, options, fail)
  let value: unknown
  try { value = parseVerifiedJson<unknown>(bytes) } catch (error) { throw fail({kind: 'parse', error}) }
  if (options.validate) {
    try { options.validate(value) } catch (error) { throw fail({kind: 'invalid', error}) }
  }
  return value as T
}

/** The text counterpart of `fetchJson`: strict UTF-8, same limits and checks. */
export async function fetchText(url: string, options: TextFetchOptions = {}): Promise<string> {
  const fail = (failure: JsonFetchFailure) => options.createError?.(failure, url) ?? new Error(defaultFailureMessage(failure, url, 'text'))
  const bytes = await fetchBoundedBytes(url, options, fail)
  let text: string
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes) } catch (error) { throw fail({kind: 'parse', error}) }
  if (options.validate) {
    try { options.validate(text) } catch (error) { throw fail({kind: 'invalid', error}) }
  }
  return text
}
