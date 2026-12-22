import {inflateStream} from './gzip'
import type {PmtilesHeader} from './cogTypes'

// Limits protect both network reads and decompression from untrusted archives.
const MAX_BYTES = 32 * 1024 * 1024
const MAX_DIRECTORIES = 32
type Entry = {id: number; run: number; length: number; offset: number}
type ArchiveHeader = PmtilesHeader & {leafDirectoryLength: number; tileDataLength: number}

function safeAdd(a: number, b: number): number {
  const result = a + b
  if (!Number.isSafeInteger(result)) throw new Error('PMTiles: integer overflow')
  return result
}

function tileId(z: number, x: number, y: number): number {
  if (!Number.isInteger(z) || z < 0 || z > 26 || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw new Error('PMTiles: invalid tile coordinates (supported zooms: 0–26)')
  let distance = 0
  for (let size = 2 ** (z - 1); size >= 1; size /= 2) {
    const rx = Math.floor(x / size) % 2
    const ry = Math.floor(y / size) % 2
    distance += size * size * ((3 * rx) ^ ry)
    if (ry === 0) {
      if (rx === 1) {x = 2 ** z - 1 - x; y = 2 ** z - 1 - y}
      ;[x, y] = [y, x]
    }
  }
  return (4 ** z - 1) / 3 + distance
}

async function decompress(data: ArrayBuffer, compression: number): Promise<ArrayBuffer> {
  if (compression === 1) return data
  if (compression !== 2) throw new Error(`PMTiles: unsupported compression ${compression}`)
  if (typeof DecompressionStream === 'undefined') throw new Error('PMTiles: gzip requires DecompressionStream')
  const reader = inflateStream(data).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.length
      if (total > MAX_BYTES) {await reader.cancel(); throw new Error('PMTiles: decompressed data exceeds limit')}
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {out.set(chunk, at); at += chunk.length}
  return out.buffer
}

function directory(data: ArrayBuffer): Entry[] {
  const bytes = new Uint8Array(data)
  let pos = 0
  function varint(): number {
    let value = 0, factor = 1
    for (let i = 0; i < 10; i++) {
      if (pos >= bytes.length) throw new Error('PMTiles: truncated directory')
      const byte = bytes[pos++]!
      value += (byte & 127) * factor
      if (!Number.isSafeInteger(value)) throw new Error('PMTiles: directory integer overflow')
      if (!(byte & 128)) return value
      factor *= 128
    }
    throw new Error('PMTiles: invalid directory varint')
  }
  const count = varint()
  if (!count || count > 500_000 || count > Math.floor((bytes.length - pos) / 4)) throw new Error('PMTiles: invalid or oversized directory entry count')
  const entries: Entry[] = []
  let id = 0
  for (let i = 0; i < count; i++) {
    const delta = varint()
    if (i && delta === 0) throw new Error('PMTiles: unordered directory')
    id = safeAdd(id, delta)
    entries.push({id, run: 0, length: 0, offset: 0})
  }
  for (const e of entries) e.run = varint()
  for (const e of entries) {e.length = varint(); if (!e.length) throw new Error('PMTiles: zero entry length')}
  for (let i = 0; i < count; i++) {
    const value = varint(), previous = entries[i - 1]
    if (!value && !previous) throw new Error('PMTiles: invalid first offset')
    entries[i]!.offset = value ? value - 1 : safeAdd(previous!.offset, previous!.length)
    const entry = entries[i]!
    safeAdd(entry.offset, entry.length)
    const end = safeAdd(entry.id, entry.run)
    if (entry.run && i + 1 < count && end > entries[i + 1]!.id) throw new Error('PMTiles: overlapping tile runs')
  }
  if (pos !== bytes.length) throw new Error('PMTiles: trailing directory bytes')
  return entries
}

export function pmtilesSource(url: string) {
  let header: ArchiveHeader | undefined
  const directories = new Map<string, Entry[]>()
  let cachedBytes = 0
  async function range(offset: number, length: number, signal?: AbortSignal) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length <= 0 || length > MAX_BYTES) throw new Error('PMTiles: invalid or oversized range')
    const end = safeAdd(offset, length) - 1
    const headers: Record<string, string> = {Range: `bytes=${offset}-${end}`}
    if (header?.etag && !header.etag.startsWith('W/')) headers['If-Match'] = header.etag
    const response = await fetch(url, {headers, signal})
    if (response.status !== 206 && !(response.status === 200 && offset === 0)) throw new Error(`PMTiles: expected HTTP range response, got ${response.status}`)
    const contentRange = response.headers.get('content-range')
    if (response.status === 206 && (!contentRange || !new RegExp(`^bytes ${offset}-${end}/(?:\\d+|\\*)$`, 'i').test(contentRange))) throw new Error('PMTiles: invalid Content-Range')
    const declared = response.headers.get('content-length')
    if (declared !== null && Number(declared) !== length) throw new Error('PMTiles: invalid response length')
    if (header?.etag && response.headers.get('etag') && header.etag !== response.headers.get('etag')) throw new Error('PMTiles: archive changed during read')
    if (!response.body) throw new Error('PMTiles: missing response body')
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let received = 0
    try {
      while (true) {
        const {done, value} = await reader.read()
        if (done) break
        received += value.length
        if (received > length) {await reader.cancel(); throw new Error('PMTiles: oversized response')}
        chunks.push(value)
      }
    } finally {reader.releaseLock()}
    if (received !== length) throw new Error('PMTiles: truncated response')
    const bytes = new Uint8Array(length)
    let at = 0
    for (const chunk of chunks) {bytes.set(chunk, at); at += chunk.length}
    return {data: bytes.buffer, etag: response.headers.get('etag') ?? undefined, cacheControl: response.headers.get('cache-control') ?? undefined, expires: response.headers.get('expires') ?? undefined}
  }
  // Share cold metadata reads across concurrent tiles. A caller that supplies
  // an AbortSignal owns its request and must never cancel another reader.
  let pendingHeader: Promise<ArchiveHeader> | undefined
  const pendingDirectories = new Map<string, Promise<Entry[]>>()
  function getHeader(signal?: AbortSignal) {
    if (signal || header) return loadHeader(signal)
    return pendingHeader ??= loadHeader().finally(() => {pendingHeader = undefined})
  }
  async function loadHeader(signal?: AbortSignal): Promise<ArchiveHeader> {
    signal?.throwIfAborted()
    if (header) return header
    const result = await range(0, 127, signal), view = new DataView(result.data)
    if (new TextDecoder().decode(new Uint8Array(result.data, 0, 7)) !== 'PMTiles' || view.getUint8(7) !== 3) throw new Error('PMTiles: expected version 3 archive')
    function u64(offset: number): number {
      const value = view.getBigUint64(offset, true)
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('PMTiles: header integer overflow')
      return Number(value)
    }
    const h: ArchiveHeader = {specVersion: 3, rootDirectoryOffset: u64(8), rootDirectoryLength: u64(16), jsonMetadataOffset: u64(24), jsonMetadataLength: u64(32), leafDirectoryOffset: u64(40), leafDirectoryLength: u64(48), tileDataOffset: u64(56), tileDataLength: u64(64), numAddressedTiles: u64(72), numTileEntries: u64(80), numTileContents: u64(88), clustered: !!view.getUint8(96), internalCompression: view.getUint8(97), tileCompression: view.getUint8(98), tileType: view.getUint8(99), minZoom: view.getUint8(100), maxZoom: view.getUint8(101), minLon: view.getInt32(102, true) / 1e7, minLat: view.getInt32(106, true) / 1e7, maxLon: view.getInt32(110, true) / 1e7, maxLat: view.getInt32(114, true) / 1e7, centerZoom: view.getUint8(118), centerLon: view.getInt32(119, true) / 1e7, centerLat: view.getInt32(123, true) / 1e7, etag: result.etag}
    if (view.getUint8(96) > 1 || h.minZoom > h.maxZoom || h.maxZoom > 26 || h.rootDirectoryOffset < 127 || !h.rootDirectoryLength || safeAdd(h.rootDirectoryOffset, h.rootDirectoryLength) > 16384) throw new Error('PMTiles: invalid header')
    for (const [offset, length] of [[h.jsonMetadataOffset, h.jsonMetadataLength], [h.leafDirectoryOffset, h.leafDirectoryLength], [h.tileDataOffset, h.tileDataLength]] as const) safeAdd(offset, length)
    header = h
    return h
  }
  async function getDirectory(offset: number, length: number, compression: number, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const key = `${offset}:${length}`
    const cached = directories.get(key)
    if (cached) {directories.delete(key); directories.set(key, cached); return cached}
    const load = () => loadDirectory(key, offset, length, compression, signal)
    if (signal) return load()
    const pending = pendingDirectories.get(key)
    if (pending) return pending
    if (pendingDirectories.size >= MAX_DIRECTORIES) return load()
    const task = load().finally(() => {pendingDirectories.delete(key)})
    pendingDirectories.set(key, task)
    return task
  }
  async function loadDirectory(key: string, offset: number, length: number, compression: number, signal?: AbortSignal) {
    const result = directory(await decompress((await range(offset, length, signal)).data, compression))
    if (directories.has(key)) return directories.get(key)!
    // Approximate per-entry object overhead to keep the cache bounded independently of compression.
    const size = result.length * 64
    if (size <= MAX_BYTES) {
      while (directories.size && (directories.size >= MAX_DIRECTORIES || cachedBytes + size > MAX_BYTES)) {
        const oldest = directories.keys().next().value!
        cachedBytes -= directories.get(oldest)!.length * 64
        directories.delete(oldest)
      }
      directories.set(key, result)
      cachedBytes += size
    }
    return result
  }
  return {id: url, async header(): Promise<PmtilesHeader> {return {...await getHeader()}}, async read(z: number, x: number, y: number, signal?: AbortSignal) {
    const id = tileId(z, x, y), h = await getHeader(signal)
    if (z < h.minZoom || z > h.maxZoom) return null
    let offset = h.rootDirectoryOffset, length = h.rootDirectoryLength
    for (let depth = 0; depth < 4; depth++) {
      const entries = await getDirectory(offset, length, h.internalCompression, signal)
      let lo = 0, hi = entries.length
      while (lo < hi) {const mid = (lo + hi) >>> 1; if (entries[mid]!.id <= id) lo = mid + 1; else hi = mid}
      const entry = entries[lo - 1]
      if (!entry || (entry.run && id - entry.id >= entry.run)) return null
      const sectionLength = entry.run ? h.tileDataLength : h.leafDirectoryLength
      if (safeAdd(entry.offset, entry.length) > sectionLength) throw new Error('PMTiles: entry outside section')
      offset = safeAdd(entry.run ? h.tileDataOffset : h.leafDirectoryOffset, entry.offset)
      length = entry.length
      if (entry.run) {
        const result = await range(offset, length, signal)
        return {data: await decompress(result.data, h.tileCompression), cacheControl: result.cacheControl, expires: result.expires}
      }
    }
    throw new Error('PMTiles: directory nesting exceeds limit')
  }}
}
