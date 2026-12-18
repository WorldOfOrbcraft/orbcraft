import {fetchVerified, isSha256Hex, safeRelativePath} from './verified'
import type {FetchRequest} from './stream'

/** A single immutable, checksum-pinned asset relative to its pack directory. */
export interface AtlasLevel {
  readonly file: string
  readonly width: number
  readonly height: number
  readonly bytes: number
  readonly sha256: string
  readonly decodedSha256?: string
}

export interface AtlasReadOptions {
  readonly baseUrl: string
  readonly fetch?: FetchRequest
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

/** Gzip responses must retain their stored bytes unless the manifest also pins the decoded hash. */
export function checkAtlasLevel(level: AtlasLevel, registration: 'node' | 'cell') {
  const {file, width, height, bytes, sha256, decodedSha256} = level
  const extra = registration === 'node' ? 1 : 0
  if (!safeRelativePath(file) || !isSha256Hex(sha256) || (decodedSha256 !== undefined && !isSha256Hex(decodedSha256))
      || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 128 * 1024 * 1024
      || !Number.isSafeInteger(height) || height < 2 || width !== height * 2 - extra || width > 16384 + extra) {
    throw new RangeError('Invalid global atlas level')
  }
}

/** Select the smallest sufficient level. A device limit is hard, the requested width is a target. */
export function atlasLevel<T extends AtlasLevel>(levels: readonly T[], width: number, limit = Infinity): T | undefined {
  if (!(width > 0) || !(limit > 0)) return
  let best: T | undefined
  for (const level of levels) {
    if (level.width > limit) continue
    if (!best || (best.width < width ? level.width > best.width : level.width >= width && level.width < best.width)) best = level
  }
  return best
}

export async function readAtlasLevel(level: AtlasLevel, options: AtlasReadOptions, decodedBytes?: number): Promise<ArrayBuffer> {
  if (decodedBytes !== undefined && (!Number.isSafeInteger(decodedBytes) || decodedBytes < 1 || decodedBytes > 256 * 1024 * 1024))
    throw new RangeError('Invalid atlas byte count')
  const bytes = await fetchVerified({
    url: level.file, bytes: level.bytes, sha256: level.sha256, sourceBytes: decodedBytes, sourceSha256: level.decodedSha256,
  }, {
    baseUrl: options.baseUrl, maximumBytes: Math.max(level.bytes, decodedBytes ?? 0),
    signal: options.signal, timeoutMs: options.timeoutMs ?? 60000, fetch: options.fetch,
  })
  options.signal?.throwIfAborted()
  return bytes
}
