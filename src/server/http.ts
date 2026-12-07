import {gunzipSync} from 'node:zlib'
import type {IncomingMessage, ServerResponse} from 'node:http'

// Node-only helpers for read-only JSON HTTP endpoints (Vercel functions, node:http).
// They know nothing about any database; storage stays in the application.

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly headers: Record<string, string> = {}) {
    super(message)
    this.name = 'HttpError'
  }
}

export type RequestLike = Pick<IncomingMessage, 'method' | 'url' | 'headers'>
export type ResponseLike = Pick<ServerResponse, 'setHeader' | 'end'> & {statusCode: number}

export const NO_STORE = 'no-store'
/** For immutable releases: browsers revalidate after 5 minutes, the CDN keeps a day and serves stale for a week. */
export const IMMUTABLE_RELEASE = 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800'
/** For content a database write can change: the CDN keeps a copy for 5 minutes and refreshes in the background. */
export const MUTABLE_CONTENT = 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400'

export interface CachePolicy {
  /** Shared caches may store it (default false: `private`). Ignored with `noStore`. */
  readonly public?: boolean
  readonly noStore?: boolean
  /** Browser freshness in seconds. */
  readonly maxAge?: number
  /** Shared-cache freshness in seconds (`s-maxage`). */
  readonly sMaxAge?: number
  readonly staleWhileRevalidate?: number
  readonly staleIfError?: number
  readonly immutable?: boolean
  readonly mustRevalidate?: boolean
  readonly noCache?: boolean
}

function seconds(name: string, value: number | undefined): string[] {
  if (value === undefined) return []
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Invalid ${name}`)
  return [`${name}=${value}`]
}

/** A Cache-Control value from a policy, e.g. `cacheControl({public: true, maxAge: 300, sMaxAge: 86400})`. */
export function cacheControl(policy: CachePolicy): string {
  if (policy.noStore) return policy.maxAge === 0 ? 'no-store, max-age=0' : 'no-store'
  return [
    policy.public ? 'public' : 'private',
    ...(policy.noCache ? ['no-cache'] : []),
    ...seconds('max-age', policy.maxAge),
    ...seconds('s-maxage', policy.sMaxAge),
    ...seconds('stale-while-revalidate', policy.staleWhileRevalidate),
    ...seconds('stale-if-error', policy.staleIfError),
    ...(policy.mustRevalidate ? ['must-revalidate'] : []),
    ...(policy.immutable ? ['immutable'] : []),
  ].join(', ')
}

/** Headers for a browser policy and an optional separate CDN policy (sent as
 * `cdnHeader`, default Vercel-CDN-Cache-Control), ready for `sendJson` or `setHeader`. */
export function cacheHeaders(browser: CachePolicy | string, cdn?: CachePolicy | string, cdnHeader = 'Vercel-CDN-Cache-Control'): Record<string, string> {
  const value = (policy: CachePolicy | string) => typeof policy === 'string' ? policy : cacheControl(policy)
  return cdn === undefined ? {'Cache-Control': value(browser)} : {'Cache-Control': value(browser), [cdnHeader]: value(cdn)}
}

/** Set every header in `headers` (e.g. from `cacheHeaders`) on a response. */
export function setHeaders(response: Pick<ResponseLike, 'setHeader'>, headers: Record<string, string | number | readonly string[]>): void {
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value as string)
}

/** `headers` adds or overrides headers, e.g. a CDN-specific cache policy. */
export function sendJson(response: ResponseLike, status: number, body: unknown, cacheControl = NO_STORE, headers: Record<string, string> = {}): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', cacheControl)
  response.setHeader('X-Content-Type-Options', 'nosniff')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

function matchesEtag(request: RequestLike, etag: string): boolean {
  const header = request.headers['if-none-match']
  const value = Array.isArray(header) ? header.join(',') : header ?? ''
  return value.split(',').some(tag => { const trimmed = tag.trim(); return trimmed === '*' || trimmed.replace(/^W\//, '') === etag })
}

function selectStoredGzipEncoding(header: string | undefined): 'gzip' | 'identity' | null {
  const qualities = new Map<string, number>()
  for (const value of (header ?? '').split(',')) {
    const match = /^\s*(gzip|x-gzip|identity|\*)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(value)
    if (match) qualities.set(match[1].toLowerCase(), Number(match[2] ?? 1))
  }
  const wildcard = qualities.get('*')
  const gzip = qualities.get('gzip') ?? qualities.get('x-gzip') ?? wildcard ?? 0
  const identity = qualities.get('identity')
  if (gzip > 0 && (identity === undefined || gzip >= identity)) return 'gzip'
  return (identity ?? (wildcard === 0 ? 0 : 1)) > 0 ? 'identity' : null
}

export interface CachedBody {
  /** Strong validator, quoted or not; usually a content hash. For stored gzip,
   * each representation's validator adds its encoding to this value. */
  readonly etag: string
  readonly body: Uint8Array
  /** `body` is gzip encoded; it is passed through to clients that accept gzip and decoded for the rest. */
  readonly gzip?: boolean
  readonly contentType?: string
  readonly cacheControl?: string
}

/** Send bytes with an ETag, answering a matching If-None-Match with 304. */
export function sendCached(request: RequestLike, response: ResponseLike, cached: CachedBody): void {
  const encoding = cached.gzip ? selectStoredGzipEncoding(request.headers['accept-encoding']) : 'identity'
  if (cached.gzip) response.setHeader('Vary', 'Accept-Encoding')
  if (encoding === null) {
    response.statusCode = 406
    response.setHeader('Cache-Control', NO_STORE)
    response.end()
    return
  }
  const opaqueTag = cached.etag.startsWith('"') ? cached.etag.slice(1, -1) : cached.etag
  const etag = `"${opaqueTag}${cached.gzip ? `:${encoding}` : ''}"`
  response.setHeader('ETag', etag)
  response.setHeader('Cache-Control', cached.cacheControl ?? MUTABLE_CONTENT)
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (matchesEtag(request, etag)) {
    response.statusCode = 304
    response.end()
    return
  }
  response.statusCode = 200
  response.setHeader('Content-Type', cached.contentType ?? 'application/json; charset=utf-8')
  if (encoding === 'gzip') response.setHeader('Content-Encoding', 'gzip')
  response.end(cached.gzip && encoding === 'identity' ? gunzipSync(cached.body) : cached.body)
}

export interface OffsetPage {
  readonly limit: number
  readonly offset: number
  /** Rows to request: one more than `limit`, so the next cursor needs no count query. */
  readonly probe: number
  /** Trim the probed rows and derive the cursor of the next page. */
  page<T>(rows: readonly T[]): {records: T[]; nextCursor?: string}
  /** Numeric offset of the next page, or null on the last page, for protocols that expose offsets.
   * Pass `kept` when the host trimmed the page (e.g. by a byte budget) so no rows are skipped.
   */
  nextOffset(rows: readonly unknown[], kept?: number): number | null
}

/** Parse `limit` and an opaque numeric `cursor` from a query string. `cursorParam`
 * and `limitParam` adapt it to an existing protocol, e.g. `offset`.
 */
export interface OffsetPageOptions {
  readonly limit: number
  readonly max: number
  readonly cursorParam?: string
  /** Query parameter for the page size; null uses the fixed `limit`. */
  readonly limitParam?: string | null
  readonly maximumOffset?: number
  readonly invalidCursorMessage?: string
}

export function parseOffsetPage(query: URLSearchParams, defaults: OffsetPageOptions): OffsetPage {
  const cursorParam = defaults.cursorParam ?? 'cursor'
  const limitParam = defaults.limitParam === undefined ? 'limit' : defaults.limitParam
  const requested = Number((limitParam === null ? null : query.get(limitParam)) ?? defaults.limit)
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(defaults.max, Math.trunc(requested))) : defaults.limit
  const cursor = query.get(cursorParam) ?? ''
  if (cursor && (!/^\d{1,9}$/.test(cursor) || Number(cursor) > (defaults.maximumOffset ?? Number.MAX_SAFE_INTEGER))) throw new HttpError(400, defaults.invalidCursorMessage ?? `Invalid ${cursorParam}`)
  const offset = cursor ? Number(cursor) : 0
  return {limit, offset, probe: limit + 1,
    page: rows => ({records: rows.slice(0, limit), ...(rows.length > limit ? {nextCursor: String(offset + limit)} : {})}),
    nextOffset: (rows, kept) => {
      const shown = Math.min(limit, kept ?? limit)
      return rows.length > shown ? offset + shown : null
    }}
}

export interface BboxOptions {
  readonly maximumSpanDegrees?: number
  /** Accept west > east as a box crossing the antimeridian (default true). */
  readonly antimeridian?: boolean
  /** Largest accepted east longitude, e.g. 360 for 0–360 tiling (default 180). */
  readonly maximumEast?: number
  /** Largest accepted west longitude, e.g. 360 when a crossing box may be written 190,…,200 (default 180). */
  readonly maximumWest?: number
  /** Override the error messages. */
  readonly messages?: {format?: string; range?: string; span?: string}
}

/** Parse `west,south,east,north` in degrees. Blank or non-numeric parts are rejected. */
export function parseBbox(value: string | null, options: number | BboxOptions = {}): [number, number, number, number] {
  const settings: BboxOptions = typeof options === 'number' ? {maximumSpanDegrees: options} : options
  const maximumSpan = settings.maximumSpanDegrees ?? 360, maximumEast = settings.maximumEast ?? 180, maximumWest = settings.maximumWest ?? 180
  const raw = (value ?? '').split(',')
  const parts = raw.map(part => part.trim() === '' ? Number.NaN : Number(part))
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part))) throw new HttpError(400, settings.messages?.format ?? 'bbox must be west,south,east,north')
  const [west, south, east, north] = parts
  const crosses = west > east
  if (west < -180 || west > maximumWest || east < -180 || east > maximumEast || south < -90 || north > 90 || south >= north
    || (crosses && settings.antimeridian === false)) {
    throw new HttpError(400, settings.messages?.range ?? 'bbox is outside the globe or empty')
  }
  const span = crosses ? east + 360 - west : east - west
  if (span > maximumSpan || north - south > maximumSpan) throw new HttpError(400, settings.messages?.span ?? `bbox exceeds ${maximumSpan} degrees`)
  return [west, south, east, north]
}

export interface ReadOnlyContext {
  readonly url: URL
  readonly request: RequestLike
  readonly response: ResponseLike
}

export interface ReadOnlyOptions {
  readonly internalErrorMessage?: string
  /** Accepted methods (default GET and HEAD). */
  readonly methods?: readonly string[]
  readonly methodNotAllowedMessage?: string
  /** Cache-Control of error responses (default no-store). */
  readonly errorCacheControl?: string
  /** Error body for a status and message (default `{error: {message}}`). */
  readonly errorBody?: (status: number, message: string) => unknown
}

/** Wrap a GET/HEAD handler: other methods get 405, thrown HttpErrors become a
 * JSON error envelope, and unexpected errors are logged without leaking details.
 */
export function readOnlyHandler(handle: (context: ReadOnlyContext) => Promise<void> | void, options: ReadOnlyOptions = {}) {
  const methods = options.methods ?? ['GET', 'HEAD']
  return async (request: RequestLike, response: ResponseLike): Promise<void> => {
    try {
      if (!methods.includes(request.method ?? '')) throw new HttpError(405, options.methodNotAllowedMessage ?? 'This API is read-only', {Allow: methods.join(', ')})
      await handle({url: new URL(request.url ?? '/', 'http://localhost'), request, response})
    } catch (error) {
      const known = error instanceof HttpError
      if (!known) console.error(error)
      if (known) for (const [name, value] of Object.entries(error.headers)) response.setHeader(name, value)
      const status = known ? error.status : 500, message = known ? error.message : options.internalErrorMessage ?? 'Internal server error'
      sendJson(response, status, options.errorBody ? options.errorBody(status, message) : {error: {message}}, options.errorCacheControl)
    }
  }
}

/** A signal that aborts when the client goes away before the response ended,
 * e.g. to cancel an upstream fetch. Call `dispose` when done.
 */
export function abortOnClose(response: Pick<ServerResponse, 'once' | 'off' | 'writableEnded'>): {signal: AbortSignal; dispose(): void} {
  const controller = new AbortController()
  const close = () => { if (!response.writableEnded) controller.abort() }
  response.once('close', close)
  return {signal: controller.signal, dispose: () => { response.off('close', close) }}
}

/** Parse a single closed `Range: bytes=start-end` header; null when absent,
 * malformed, reversed or spanning more than `maximumSpan` bytes (end - start).
 */
export function parseByteRange(header: unknown, maximumSpan = Number.MAX_SAFE_INTEGER): {start: number; end: number; header: string} | null {
  const match = typeof header === 'string' ? /^bytes=(\d+)-(\d+)$/.exec(header) : null
  if (!match) return null
  const start = Number(match[1]), end = Number(match[2])
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || end - start > maximumSpan) return null
  return {start, end, header: header as string}
}

/** Headers to forward a range upstream: the range, plus the client's `If-Match`
 * when it is one well-formed strong entity tag.
 */
export function rangeRequestHeaders(range: string, ifMatch: unknown): Record<string, string> {
  const headers: Record<string, string> = {Range: range}
  if (typeof ifMatch === 'string' && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(ifMatch)) headers['If-Match'] = ifMatch
  return headers
}

/** Copy the upstream `ETag`, so the client can send it back as `If-Match`. */
export function relayValidator(upstream: Response, response: Pick<ServerResponse, 'setHeader'>): void {
  const etag = upstream.headers.get('etag')
  if (etag) response.setHeader('ETag', etag)
}
