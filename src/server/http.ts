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

export function sendJson(response: ResponseLike, status: number, body: unknown, cacheControl = NO_STORE): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', cacheControl)
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.end(JSON.stringify(body))
}

function matchesEtag(request: RequestLike, etag: string): boolean {
  const header = request.headers['if-none-match']
  const value = Array.isArray(header) ? header.join(',') : header ?? ''
  return value.split(',').some(tag => { const trimmed = tag.trim(); return trimmed === '*' || trimmed.replace(/^W\//, '') === etag })
}

export interface CachedBody {
  /** Strong validator, quoted or not; usually a content hash. */
  readonly etag: string
  readonly body: Uint8Array
  /** `body` is gzip encoded; it is passed through to clients that accept gzip and decoded for the rest. */
  readonly gzip?: boolean
  readonly contentType?: string
  readonly cacheControl?: string
}

/** Send bytes with an ETag, answering a matching If-None-Match with 304. */
export function sendCached(request: RequestLike, response: ResponseLike, cached: CachedBody): void {
  const etag = cached.etag.startsWith('"') ? cached.etag : `"${cached.etag}"`
  response.setHeader('ETag', etag)
  response.setHeader('Cache-Control', cached.cacheControl ?? MUTABLE_CONTENT)
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (cached.gzip) response.setHeader('Vary', 'Accept-Encoding')
  if (matchesEtag(request, etag)) {
    response.statusCode = 304
    response.end()
    return
  }
  const acceptsGzip = /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))
  response.statusCode = 200
  response.setHeader('Content-Type', cached.contentType ?? 'application/json; charset=utf-8')
  if (cached.gzip && acceptsGzip) response.setHeader('Content-Encoding', 'gzip')
  response.end(cached.gzip && !acceptsGzip ? gunzipSync(cached.body) : cached.body)
}

export interface OffsetPage {
  readonly limit: number
  readonly offset: number
  /** Rows to request: one more than `limit`, so the next cursor needs no count query. */
  readonly probe: number
  /** Trim the probed rows and derive the cursor of the next page. */
  page<T>(rows: readonly T[]): {records: T[]; nextCursor?: string}
}

/** Parse `limit` and an opaque numeric `cursor` from a query string. */
export function parseOffsetPage(query: URLSearchParams, defaults: {limit: number; max: number}): OffsetPage {
  const requested = Number(query.get('limit') ?? defaults.limit)
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(defaults.max, Math.trunc(requested))) : defaults.limit
  const cursor = query.get('cursor') ?? ''
  if (cursor && !/^\d{1,9}$/.test(cursor)) throw new HttpError(400, 'Invalid cursor')
  const offset = cursor ? Number(cursor) : 0
  return {limit, offset, probe: limit + 1, page: rows => ({
    records: rows.slice(0, limit),
    ...(rows.length > limit ? {nextCursor: String(offset + limit)} : {}),
  })}
}

/** Parse `west,south,east,north` in degrees; longitudes may cross the antimeridian (west > east). */
export function parseBbox(value: string | null, maximumSpanDegrees = 360): [number, number, number, number] {
  const parts = (value ?? '').split(',').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part))) throw new HttpError(400, 'bbox must be west,south,east,north')
  const [west, south, east, north] = parts
  if (west < -180 || west > 180 || east < -180 || east > 180 || south < -90 || north > 90 || south >= north) throw new HttpError(400, 'bbox is outside the globe or empty')
  const span = east >= west ? east - west : east + 360 - west
  if (span > maximumSpanDegrees || north - south > maximumSpanDegrees) throw new HttpError(400, `bbox exceeds ${maximumSpanDegrees} degrees`)
  return [west, south, east, north]
}

export interface ReadOnlyContext {
  readonly url: URL
  readonly request: RequestLike
  readonly response: ResponseLike
}

/** Wrap a GET/HEAD handler: other methods get 405, thrown HttpErrors become a
 * JSON error envelope, and unexpected errors are logged without leaking details.
 */
export function readOnlyHandler(handle: (context: ReadOnlyContext) => Promise<void> | void, options: {internalErrorMessage?: string} = {}) {
  return async (request: RequestLike, response: ResponseLike): Promise<void> => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'This API is read-only', {Allow: 'GET, HEAD'})
      await handle({url: new URL(request.url ?? '/', 'http://localhost'), request, response})
    } catch (error) {
      const known = error instanceof HttpError
      if (!known) console.error(error)
      if (known) for (const [name, value] of Object.entries(error.headers)) response.setHeader(name, value)
      sendJson(response, known ? error.status : 500, {error: {message: known ? error.message : options.internalErrorMessage ?? 'Internal server error'}})
    }
  }
}
