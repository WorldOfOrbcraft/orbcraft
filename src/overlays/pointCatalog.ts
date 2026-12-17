// Point catalogues in levels of detail and a compact binary form (0.25.0, orions-arm: an 8,555-star table of about
// 600 KB of JSON). Points go into levels by rank (the brightest stars first); each level is one block of the file, so
// the first levels can be decoded and drawn from the start of the bytes while the rest arrives. Coordinates are
// whatever the page's frame is (longitude, latitude in degrees, or a plane's units, two or three of them).
//
// Layout, little-endian:
//   header   "OPCT", u16 version (1 or 2), u8 dimensions (2 or 3), u8 bytes per coordinate (4 or 8), u16 attributes,
//            u8 flags (1: names), u8 0, u32 levels, u32 points; then each attribute's name (u16 length, UTF-8);
//            padded to 8 bytes
//   level    u32 points, u32 length of the body in bytes; body: coordinates (points × dimensions), each attribute as
//            float32 (points), with names: u32 offsets (points + 1) and UTF-8; every array padded to 8 bytes
//   v2       each body starts with a float64 scale; signed int32 coordinates are ZigZag-coded into four byte
//            planes, least-significant byte first. Divide the reconstructed integers by the scale.

const MAGIC = 0x5443504f // "OPCT"
const UINT32_MAX = 0xffffffff

export interface PointCatalogEncodeOptions<T> {
  /** A point's coordinates: `dimensions` numbers. */
  coordinates: (item: T, index: number) => ArrayLike<number>
  /** 2 (default) or 3. */
  dimensions?: 2 | 3
  /** `float32` (default), `float64`, or signed 32-bit fixed point. */
  precision?: 'float32' | 'float64' | 'fixed32'
  /** Fixed-point steps per coordinate unit. Supply one positive finite scale or one per level. */
  scale?: number | readonly number[]
  /** Numbers kept per point, stored as float32 (a magnitude, a colour index, a class). */
  attributes?: Readonly<Record<string, (item: T, index: number) => number>>
  /** A name per point (UTF-8). */
  name?: (item: T, index: number) => string
  /**
   * Source indices of each level, most important level first (`pointCatalogLevels`); default one level of every
   * point in source order. An index may appear once in all.
   */
  levels?: readonly (readonly number[])[]
}

/** One decoded level: its points in order, with the source position of its first point among all levels. */
export interface PointCatalogLevel {
  /** Points before this level (the catalogue's index of its first point). */
  start: number
  count: number
  /** `count × dimensions` numbers. */
  coordinates: Float32Array | Float64Array
  attributes: Record<string, Float32Array>
  names?: string[]
}

/** A decoded catalogue, or as much of it as the bytes given hold. */
export interface PointCatalog {
  dimensions: 2 | 3
  attributes: string[]
  /** Levels in the file, and points in all of them. */
  levelCount: number
  pointCount: number
  /** The levels decoded, first first: all of them when `complete`. */
  levels: PointCatalogLevel[]
  complete: boolean
  /** Bytes read. Zero while waiting for the rest of the header, otherwise the next level starts here. */
  byteLength: number
}

/**
 * Levels of detail by rank (lower first: a magnitude, a rank): indices of the `count` points sorted by `rank`
 * (equal ranks in source order), cut into levels of `sizes` points, the rest in one last level. `sizes` [500, 2000]
 * gives the 500 most important points, the next 2000, then the others. Points whose rank is not a number come last.
 */
export function pointCatalogLevels(count: number, rank: (index: number) => number, sizes: readonly number[]): number[][] {
  const keys = new Float64Array(count)
  for (let i = 0; i < count; i++) {const r = rank(i); keys[i] = r === r ? r : Infinity}
  const order = Array.from({length: count}, (_, i) => i).sort((a, b) => keys[a] - keys[b] || a - b)
  const levels: number[][] = []
  let at = 0
  for (const size of sizes) {
    if (at >= count) break
    const n = size > 0 ? Math.floor(size) : 0
    levels.push(order.slice(at, at + n)); at += n
  }
  if (at < count) levels.push(order.slice(at))
  return levels
}

const pad8 = (n: number) => Math.ceil(n / 8) * 8

/** Encodes points as a catalogue in levels (see the layout above). The items are not changed. */
export function encodePointCatalog<T>(items: readonly T[], options: PointCatalogEncodeOptions<T>): Uint8Array {
  const dims = options.dimensions ?? 2, wide = options.precision === 'float64', size = wide ? 8 : 4
  const fixed = options.precision === 'fixed32'
  if (dims !== 2 && dims !== 3) throw new RangeError('encodePointCatalog: dimensions must be 2 or 3')
  if (!fixed && options.precision !== undefined && options.precision !== 'float32' && !wide) throw new RangeError('encodePointCatalog: unsupported precision')
  if (!fixed && options.scale !== undefined) throw new RangeError('encodePointCatalog: scale requires fixed32 precision')
  const levels = options.levels ?? [items.map((_, i) => i)]
  const scale = options.scale
  const validScale = (value: number) => Number.isFinite(value) && value > 0
  if (fixed && (typeof scale === 'number' ? !validScale(scale) :
    !scale || scale.length !== levels.length || Array.from(scale).some(value => !validScale(value)))) {
    throw new RangeError('encodePointCatalog: fixed32 requires one positive finite scale or one per level')
  }
  const pointCount = levels.reduce((sum, level) => sum + level.length, 0)
  if (levels.length > UINT32_MAX || pointCount > UINT32_MAX) throw new RangeError('encodePointCatalog: too many levels or points')
  const seen = new Uint8Array(items.length)
  for (const level of levels) for (const i of level) {
    if (!Number.isInteger(i) || i < 0 || i >= items.length || seen[i]) throw new RangeError(`encodePointCatalog: level index ${i} is out of range or repeated`)
    seen[i] = 1
  }
  const encoder = new TextEncoder(), names = Object.keys(options.attributes ?? {}), getters = names.map(name => options.attributes![name])
  const nameBytes = names.map(name => encoder.encode(name))
  if (names.length > 0xffff || nameBytes.some(bytes => bytes.length > 0xffff)) throw new RangeError('encodePointCatalog: too many attributes or attribute name too long')
  let header = 20
  for (const bytes of nameBytes) header += 2 + bytes.length
  header = pad8(header)
  // Each level's names, encoded once.
  const texts = options.name ? levels.map(level => level.map(i => encoder.encode(options.name!(items[i], i)))) : null
  const bodies = levels.map((level, k) => {
    let body = (fixed ? 8 : 0) + pad8(level.length * dims * size) + names.length * pad8(level.length * 4)
    if (texts) body += pad8((level.length + 1) * 4) + pad8(texts[k].reduce((sum, t) => sum + t.length, 0))
    if (body > UINT32_MAX) throw new RangeError('encodePointCatalog: level too large')
    return body
  })
  const total = header + bodies.reduce((sum, body) => sum + 8 + body, 0)
  const out = new Uint8Array(total), view = new DataView(out.buffer)
  view.setUint32(0, MAGIC, true); view.setUint16(4, fixed ? 2 : 1, true); out[6] = dims; out[7] = size
  view.setUint16(8, names.length, true); out[10] = texts ? 1 : 0
  view.setUint32(12, levels.length, true); view.setUint32(16, pointCount, true)
  let at = 20
  for (const bytes of nameBytes) {view.setUint16(at, bytes.length, true); out.set(bytes, at + 2); at += 2 + bytes.length}
  at = header
  levels.forEach((level, k) => {
    const n = level.length
    view.setUint32(at, n, true); view.setUint32(at + 4, bodies[k], true); at += 8
    const levelScale = typeof scale === 'number' ? scale : scale?.[k]
    if (levelScale !== undefined) {view.setFloat64(at, levelScale, true); at += 8}
    const elements = n * dims
    const coords = levelScale !== undefined ? undefined : wide ? new Float64Array(out.buffer, at, elements) : new Float32Array(out.buffer, at, elements)
    level.forEach((i, j) => {
      const c = options.coordinates(items[i], i)
      for (let d = 0; d < dims; d++) {
        const index = j * dims + d
        if (levelScale === undefined) {coords![index] = c[d]; continue}
        if (!Number.isFinite(c[d])) throw new RangeError(`encodePointCatalog: coordinate ${d} of point ${i} must be a finite number`)
        const value = Math.round(c[d] * levelScale)
        if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff || !Number.isFinite(value / levelScale)) {
          throw new RangeError(`encodePointCatalog: coordinate ${d} of point ${i} exceeds fixed32 range`)
        }
        const zigzag = (value << 1) ^ (value >> 31)
        for (let lane = 0; lane < 4; lane++) out[at + lane * elements + index] = zigzag >>> (lane * 8)
      }
    })
    at += pad8(n * dims * size)
    getters.forEach(get => {
      const values = new Float32Array(out.buffer, at, n)
      level.forEach((i, j) => {values[j] = get(items[i], i)})
      at += pad8(n * 4)
    })
    if (texts) {
      const offsets = new Uint32Array(out.buffer, at, n + 1)
      at += pad8((n + 1) * 4)
      let o = 0
      texts[k].forEach((t, j) => {offsets[j] = o; out.set(t, at + o); o += t.length})
      offsets[n] = o
      at += pad8(o)
    }
  })
  return out
}

const dataView = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function readHeader(bytes: Uint8Array) {
  const view = dataView(bytes)
  if (bytes.length < 20 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a point catalogue (OPCT)')
  const version = view.getUint16(4, true)
  if (version !== 1 && version !== 2) throw new Error(`Point catalogue version ${version} is not supported`)
  const dimensions = bytes[6], coordinateBytes = bytes[7], flags = bytes[10]
  if ((dimensions !== 2 && dimensions !== 3) || (coordinateBytes !== 4 && (coordinateBytes !== 8 || version === 2)) ||
      (version === 2 && (flags > 1 || bytes[11] !== 0))) {
    throw new Error('Point catalogue header is invalid')
  }
  const levelCount = view.getUint32(12, true), pointCount = view.getUint32(16, true)
  if (!levelCount && pointCount) throw new Error('Point catalogue point count does not match its levels')
  return {dimensions, coordinateBytes, fixed: version === 2, named: (flags & 1) === 1, attributeCount: view.getUint16(8, true), levelCount, pointCount} as const
}

type CatalogHeader = ReturnType<typeof readHeader>
const utf8 = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true})

function validateLevel(header: CatalogHeader, n: number, length: number, start: number, last: boolean) {
  if (n > header.pointCount - start || (last && start + n !== header.pointCount)) {
    throw new Error('Point catalogue point count does not match its levels')
  }
  const coordinates = pad8(n * header.dimensions * header.coordinateBytes)
  const attributes = header.attributeCount * pad8(n * 4)
  const minimum = (header.fixed ? 8 : 0) + coordinates + attributes + (header.named ? pad8((n + 1) * 4) : 0)
  if (length % 8 || length < minimum || (!header.named && length !== minimum)) throw new Error('Point catalogue level length is invalid')
}

function decodeArray<A extends Float32Array | Float64Array | Uint32Array>(
  Kind: {new (buffer: ArrayBufferLike, offset: number, length: number): A; new (length: number): A; BYTES_PER_ELEMENT: number},
  bytes: Uint8Array, offset: number, count: number,
): A {
  const absolute = bytes.byteOffset + offset
  if (absolute % Kind.BYTES_PER_ELEMENT === 0) return new Kind(bytes.buffer, absolute, count)
  const copy = new Kind(count)
  new Uint8Array(copy.buffer).set(bytes.subarray(offset, offset + count * Kind.BYTES_PER_ELEMENT))
  return copy
}

function decodeLevel(body: Uint8Array, header: CatalogHeader, attributes: string[], start: number, count: number): PointCatalogLevel {
  let offset = 0
  const elements = count * header.dimensions
  let coordinates: Float32Array | Float64Array
  if (header.fixed) {
    const scale = dataView(body).getFloat64(0, true)
    if (!Number.isFinite(scale) || scale <= 0) throw new Error('Point catalogue fixed32 scale is invalid')
    coordinates = new Float64Array(elements)
    for (let i = 0; i < elements; i++) {
      const at = 8 + i
      const zigzag = body[at] | (body[at + elements] << 8) | (body[at + 2 * elements] << 16) | (body[at + 3 * elements] << 24)
      const integer = (zigzag >>> 1) ^ -(zigzag & 1)
      const value = integer / scale
      if (!Number.isFinite(value)) throw new Error('Point catalogue fixed32 coordinate is out of range')
      coordinates[i] = value
    }
    offset += 8
  } else {
    coordinates = header.coordinateBytes === 8 ? decodeArray(Float64Array, body, 0, elements) : decodeArray(Float32Array, body, 0, elements)
  }
  offset += pad8(elements * header.coordinateBytes)
  const values = Object.fromEntries(attributes.map(name => {
    const column = decodeArray(Float32Array, body, offset, count)
    offset += pad8(count * 4)
    return [name, column] as const
  }))
  const level: PointCatalogLevel = {start, count, coordinates, attributes: values}
  if (header.named) {
    const offsets = decodeArray(Uint32Array, body, offset, count + 1)
    offset += pad8((count + 1) * 4)
    const length = offsets[count]
    if (offsets[0] !== 0 || pad8(length) !== body.length - offset) throw new Error('Point catalogue name offsets are invalid')
    const names = new Array<string>(count), blob = utf8.decode(body.subarray(offset, offset + length))
    for (let i = 0; i < count; i++) {
      if (offsets[i + 1] < offsets[i]) throw new Error('Point catalogue name offsets are invalid')
      // One decode is enough for ASCII, whose byte and string offsets agree.
      names[i] = blob.length === length ? blob.slice(offsets[i], offsets[i + 1]) : utf8.decode(body.subarray(offset + offsets[i], offset + offsets[i + 1]))
    }
    level.names = names
  }
  return level
}

/**
 * Decode complete levels from a catalogue prefix of at least 20 bytes. To continue with `previous`, pass the growing prefix again.
 * Aligned floating-point columns are views of the supplied bytes. Fixed-point coordinates are decoded to Float64.
 */
export function decodePointCatalog(bytes: Uint8Array, previous?: PointCatalog): PointCatalog {
  const header = readHeader(bytes), view = dataView(bytes), attributes: string[] = []
  const {dimensions, levelCount, pointCount} = header
  if (previous && (previous.dimensions !== dimensions || previous.levelCount !== levelCount ||
      previous.pointCount !== pointCount || previous.byteLength > bytes.length)) {
    throw new Error('Previous point catalogue does not match the prefix')
  }
  const incomplete = (): PointCatalog => ({dimensions, attributes: [], levelCount, pointCount, levels: [], complete: false, byteLength: 0})
  let offset = 20
  for (let i = 0; i < header.attributeCount; i++) {
    if (offset + 2 > bytes.length) return incomplete()
    const length = view.getUint16(offset, true)
    offset += 2
    if (offset + length > bytes.length) return incomplete()
    attributes.push(utf8.decode(bytes.subarray(offset, offset + length)))
    offset += length
  }
  offset = pad8(offset)
  if (offset > bytes.length) return incomplete()
  if (new Set(attributes).size !== attributes.length) throw new Error('Point catalogue attribute names are repeated')
  const levels = previous ? [...previous.levels] : []
  let start = 0
  if (previous?.byteLength) {
    if (previous.byteLength < offset || previous.attributes.length !== attributes.length ||
        previous.attributes.some((name, i) => name !== attributes[i])) throw new Error('Previous point catalogue does not match the prefix')
    offset = previous.byteLength
    for (const level of levels) start += level.count
  }
  while (levels.length < levelCount && offset + 8 <= bytes.length) {
    const count = view.getUint32(offset, true), length = view.getUint32(offset + 4, true)
    validateLevel(header, count, length, start, levels.length + 1 === levelCount)
    const body = offset + 8, end = body + length
    if (end > bytes.length) break
    levels.push(decodeLevel(bytes.subarray(body, end), header, attributes, start, count))
    start += count
    offset = end
  }
  return {dimensions, attributes, levelCount, pointCount, levels, complete: levels.length === levelCount && offset <= bytes.length, byteLength: offset}
}

export interface PointCatalogStreamLevel extends PointCatalogLevel {
  dimensions: 2 | 3
  levelIndex: number
  levelCount: number
  pointCount: number
}

export interface PointCatalogStreamOptions {
  signal?: AbortSignal
}

/** Decode each level once as it becomes available, without keeping the previously read prefix. */
export async function* pointCatalogStream(source: Response | ReadableStream<Uint8Array>,
  {signal}: PointCatalogStreamOptions = {}): AsyncGenerator<PointCatalogStreamLevel> {
  signal?.throwIfAborted()
  const stream = 'getReader' in source ? source : source.body
  if (!stream) throw new Error('Point catalogue response has no body')
  const reader = stream.getReader()
  let chunk: Uint8Array | undefined, cursor = 0, finished = false, released = false
  // A consumer can pause indefinitely at yield. Aborting must release the body even if it never resumes.
  function release() {
    if (released) return
    released = true
    chunk = undefined
    signal?.removeEventListener('abort', release)
    try {
      if (!finished) void reader.cancel(signal?.reason).catch(() => {})
    } finally { reader.releaseLock() }
  }
  signal?.addEventListener('abort', release, {once: true})
  async function take(length: number, isolate = false): Promise<Uint8Array> {
    const segments: Uint8Array[] = []
    let remaining = length
    while (remaining > 0) {
      signal?.throwIfAborted()
      if (!chunk || cursor === chunk.length) {
        const result = await reader.read()
        signal?.throwIfAborted()
        if (result.done) {finished = true; throw new Error('Point catalogue stream is truncated')}
        chunk = result.value
        cursor = 0
      }
      const consumed = Math.min(chunk.length - cursor, remaining)
      if (!consumed) continue
      const part = chunk.subarray(cursor, cursor + consumed)
      cursor += consumed
      if (cursor === chunk.length) chunk = undefined
      remaining -= consumed
      if (remaining === 0 && !segments.length) {
        // A decoded level must not retain neighboring levels from the same network chunk.
        return isolate && part.buffer.byteLength !== length ? part.slice() : part
      }
      segments.push(part)
    }
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const part of segments) {bytes.set(part, offset); offset += part.length}
    return bytes
  }

  try {
    const header = readHeader(await take(20)), attributes: string[] = []
    let headerBytes = 20
    for (let i = 0; i < header.attributeCount; i++) {
      const length = dataView(await take(2)).getUint16(0, true)
      attributes.push(utf8.decode(await take(length)))
      headerBytes += 2 + length
    }
    if (new Set(attributes).size !== attributes.length) throw new Error('Point catalogue attribute names are repeated')
    await take(pad8(headerBytes) - headerBytes)
    const {dimensions, levelCount, pointCount} = header
    let start = 0
    for (let levelIndex = 0; levelIndex < levelCount; levelIndex++) {
      const view = dataView(await take(8))
      const count = view.getUint32(0, true), length = view.getUint32(4, true)
      validateLevel(header, count, length, start, levelIndex + 1 === levelCount)
      const level = decodeLevel(await take(length, true), header, attributes, start, count)
      signal?.throwIfAborted()
      yield {...level, dimensions, levelIndex, levelCount, pointCount}
      signal?.throwIfAborted()
      start += count
    }
  } finally {
    release()
  }
}
