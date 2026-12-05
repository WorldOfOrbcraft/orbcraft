import {decodeGzipBytes, readBoundedStream} from './stream'

/** A published file whose bytes are pinned by content hashes.
 * `sha256` covers the bytes as transmitted. When the file is gzip encoded,
 * `sourceSha256` covers the decoded bytes; otherwise `sha256` alone applies.
 */
export interface VerifiedFile {
  readonly url: string
  readonly sha256?: string
  readonly sourceSha256?: string
  readonly mediaType?: string
  /** Expected transmitted byte count, when the descriptor records it. */
  readonly bytes?: number
  /** Expected decoded byte count of a gzip body (or of a plain body when `bytes` is absent). */
  readonly sourceBytes?: number
}

/** What failed in a pinned file: a digest or a recorded byte count. */
export type VerificationFailure =
  | {readonly kind: 'sha256'; readonly label: string; readonly expected: string; readonly actual: string; readonly decoded: boolean}
  | {readonly kind: 'size'; readonly label: string; readonly expected: number; readonly actual: number; readonly decoded: boolean}

export interface VerifiedFetchOptions {
  /** Resolves relative file URLs. Absolute http(s) URLs are used as is. */
  readonly baseUrl?: string
  /** Hard limit for both the transmitted and the decoded bytes. */
  readonly maximumBytes: number
  readonly signal?: AbortSignal
  readonly fetch?: typeof fetch
  /** Read a Cache Storage copy first; on a hash mismatch evict it and refetch once from the network. */
  readonly cacheStorage?: boolean
  /** Leave gzip bodies encoded. The transmitted hash is still checked. */
  readonly keepEncoded?: boolean
  /** Build the application's own error for a digest or size mismatch (default IntegrityError / RangeError). */
  readonly createError?: (failure: VerificationFailure) => Error
}

function failure(options: Pick<VerifiedFetchOptions, 'createError'>, detail: VerificationFailure): Error {
  if (options.createError) return options.createError(detail)
  return detail.kind === 'sha256' ? new IntegrityError(detail.label, detail.expected, detail.actual)
    : new RangeError(`${detail.label} has ${detail.actual} bytes, expected ${detail.expected}`)
}

function checkSize(file: VerifiedFile, bytes: ArrayBuffer, decoded: boolean, encoded: boolean, label: string, options: Pick<VerifiedFetchOptions, 'createError'>): void {
  const expected = decoded ? (encoded || file.bytes === undefined ? file.sourceBytes : undefined) : file.bytes
  if (expected === undefined) return
  if (!Number.isSafeInteger(expected) || expected < 0) throw new Error(`Invalid recorded size for ${label}`)
  if (bytes.byteLength !== expected) throw failure(options, {kind: 'size', label, expected, actual: bytes.byteLength, decoded})
}

async function checkDigest(bytes: ArrayBuffer, expected: string | undefined, label: string, decoded: boolean, options: Pick<VerifiedFetchOptions, 'createError'>): Promise<void> {
  if (!expected) return
  const actual = await sha256Hex(bytes)
  if (actual !== expected) throw failure(options, {kind: 'sha256', label, expected, actual, decoded})
}

const digestPattern = /^[a-f0-9]{64}$/

export function isGzip(bytes: ArrayBuffer | Uint8Array): boolean {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return view.byteLength >= 2 && view[0] === 0x1f && view[1] === 0x8b
}

/** Lower-case hex SHA-256 through WebCrypto (browsers, workers, Node 20+, Bun). */
export async function sha256Hex(data: ArrayBuffer | ArrayBufferView | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data)
    : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
  let hex = ''
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0')
  return hex
}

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
  const response = cached ?? await (options.fetch ?? fetch)(url, {signal, ...(network ? {cache: 'reload' as const} : {})})
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`Request failed (${response.status}) for ${url}`)
  }
  if (Number(response.headers.get('content-length')) > maximumBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`${url} exceeds ${maximumBytes} bytes`)
  }
  const bytes = response.body ? await readBoundedStream(response.body, maximumBytes, signal) : new ArrayBuffer(0)
  return {bytes, cached: Boolean(cached)}
}

/** Fetch a pinned file, check its hashes and return the decoded bytes. */
export async function fetchVerified(file: VerifiedFile, options: VerifiedFetchOptions): Promise<ArrayBuffer> {
  if (!Number.isSafeInteger(options.maximumBytes) || options.maximumBytes <= 0) throw new RangeError('Invalid byte limit')
  for (const hash of [file.sha256, file.sourceSha256]) if (hash !== undefined && !digestPattern.test(hash)) throw new Error(`Invalid SHA-256 for ${file.url}`)
  const url = resolveFileUrl(file.url, options.baseUrl)
  let attempt = await transmitted(url, options, false)
  for (;;) {
    const encoded = isGzip(attempt.bytes)
    const expected = encoded ? file.sha256 : file.sourceSha256 ?? file.sha256
    try {
      if (encoded || file.bytes !== undefined) checkSize(file, attempt.bytes, false, encoded, file.url, options)
      else checkSize(file, attempt.bytes, true, false, file.url, options)
      await checkDigest(attempt.bytes, expected, file.url, false, options)
      break
    } catch (error) {
      // A stale or corrupt Cache Storage copy must not be served again.
      if (!attempt.cached) throw error
      await evictFromCacheStorage(url)
      attempt = await transmitted(url, options, true)
    }
  }
  if (!isGzip(attempt.bytes) || options.keepEncoded) return attempt.bytes
  const decoded = await decodeGzipBytes(attempt.bytes, options.maximumBytes, options.signal)
  checkSize(file, decoded, true, true, `${file.url} (decoded)`, options)
  await checkDigest(decoded, file.sourceSha256, `${file.url} (decoded)`, true, options)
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
  options: Pick<VerifiedFetchOptions, 'maximumBytes' | 'signal' | 'createError'>): Promise<VerifiedResponse> {
  const label = file.url ?? response.url ?? 'response'
  if (!Number.isSafeInteger(options.maximumBytes) || options.maximumBytes <= 0) throw new RangeError('Invalid byte limit')
  if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error(`Request failed (${response.status}) for ${label}`) }
  if (Number(response.headers.get('content-length')) > options.maximumBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`${label} exceeds ${options.maximumBytes} bytes`)
  }
  const transmitted = response.body ? await readBoundedStream(response.body, options.maximumBytes, options.signal) : new ArrayBuffer(0)
  const encoded = isGzip(transmitted)
  const described = {url: label, ...file}
  if (encoded || file.bytes !== undefined) checkSize(described, transmitted, false, encoded, label, options)
  else checkSize(described, transmitted, true, false, label, options)
  await checkDigest(transmitted, encoded ? file.sha256 : file.sourceSha256 ?? file.sha256, label, false, options)
  let decoded = transmitted
  if (encoded) {
    decoded = await decodeGzipBytes(transmitted, options.maximumBytes, options.signal)
    checkSize(described, decoded, true, true, `${label} (decoded)`, options)
    await checkDigest(decoded, file.sourceSha256, `${label} (decoded)`, true, options)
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
