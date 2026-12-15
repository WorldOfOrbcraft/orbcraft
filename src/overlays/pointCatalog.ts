// Point catalogues in levels of detail and a compact binary form (0.25.0, orions-arm: an 8,555-star table of about
// 600 KB of JSON). Points go into levels by rank (the brightest stars first); each level is one block of the file, so
// the first levels can be decoded and drawn from the start of the bytes while the rest arrives. Coordinates are
// whatever the page's frame is (longitude, latitude in degrees, or a plane's units, two or three of them).
//
// Layout, little-endian:
//   header   "OPCT", u16 version (1), u8 dimensions (2 or 3), u8 bytes per coordinate (4 or 8), u16 attributes,
//            u8 flags (1: names), u8 0, u32 levels, u32 points; then each attribute's name (u16 length, UTF-8);
//            padded to 8 bytes
//   level    u32 points, u32 length of the body in bytes; body: coordinates (points × dimensions), each attribute as
//            float32 (points), with names: u32 offsets (points + 1) and UTF-8; every array padded to 8 bytes

const MAGIC = 0x5443504f // "OPCT"

export interface PointCatalogEncodeOptions<T> {
  /** A point's coordinates: `dimensions` numbers. */
  coordinates: (item: T, index: number) => ArrayLike<number>
  /** 2 (default) or 3. */
  dimensions?: 2 | 3
  /** `float32` (default; about a metre in degrees, a thousandth of a light year in hundreds) or `float64`. */
  precision?: 'float32' | 'float64'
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
  /** Bytes read: the next level starts here. */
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
    const n = Math.max(0, Math.floor(size))
    levels.push(order.slice(at, at + n)); at += n
  }
  if (at < count) levels.push(order.slice(at))
  return levels
}

const pad8 = (n: number) => (n + 7) & ~7

/** Encodes points as a catalogue in levels (see the layout above). The items are not changed. */
export function encodePointCatalog<T>(items: readonly T[], options: PointCatalogEncodeOptions<T>): Uint8Array {
  const dims = options.dimensions ?? 2, wide = options.precision === 'float64', size = wide ? 8 : 4
  if (dims !== 2 && dims !== 3) throw new RangeError('encodePointCatalog: dimensions must be 2 or 3')
  const levels = options.levels ?? [items.map((_, i) => i)]
  const seen = new Uint8Array(items.length)
  for (const level of levels) for (const i of level) {
    if (!Number.isInteger(i) || i < 0 || i >= items.length || seen[i]) throw new RangeError(`encodePointCatalog: level index ${i} is out of range or repeated`)
    seen[i] = 1
  }
  const encoder = new TextEncoder(), names = Object.keys(options.attributes ?? {}), getters = names.map(name => options.attributes![name])
  const nameBytes = names.map(name => encoder.encode(name))
  let header = 20
  for (const bytes of nameBytes) header += 2 + bytes.length
  header = pad8(header)
  // Each level's names, encoded once.
  const texts = options.name ? levels.map(level => level.map(i => encoder.encode(options.name!(items[i], i)))) : null
  const bodies = levels.map((level, k) => {
    let body = pad8(level.length * dims * size) + names.length * pad8(level.length * 4)
    if (texts) body += pad8((level.length + 1) * 4) + pad8(texts[k].reduce((sum, t) => sum + t.length, 0))
    return body
  })
  const total = header + bodies.reduce((sum, body) => sum + 8 + body, 0)
  const out = new Uint8Array(total), view = new DataView(out.buffer)
  view.setUint32(0, MAGIC, true); view.setUint16(4, 1, true); out[6] = dims; out[7] = size
  view.setUint16(8, names.length, true); out[10] = texts ? 1 : 0
  view.setUint32(12, levels.length, true); view.setUint32(16, levels.reduce((sum, level) => sum + level.length, 0), true)
  let at = 20
  for (const bytes of nameBytes) {view.setUint16(at, bytes.length, true); out.set(bytes, at + 2); at += 2 + bytes.length}
  at = header
  levels.forEach((level, k) => {
    const n = level.length
    view.setUint32(at, n, true); view.setUint32(at + 4, bodies[k], true); at += 8
    const coords = wide ? new Float64Array(out.buffer, at, n * dims) : new Float32Array(out.buffer, at, n * dims)
    level.forEach((i, j) => {
      const c = options.coordinates(items[i], i)
      for (let d = 0; d < dims; d++) coords[j * dims + d] = c[d]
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

/**
 * Decodes a catalogue, or the levels that the bytes given hold whole (the start of a file still arriving: decode
 * again with more bytes, or from `byteLength` on with `decodePointCatalog(bytes, previous)`). Coordinates and
 * attributes are views of the bytes when aligned (copies otherwise), so keep the bytes unchanged while they are used.
 */
export function decodePointCatalog(bytes: Uint8Array, previous?: PointCatalog): PointCatalog {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 20 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a point catalogue (OPCT)')
  if (view.getUint16(4, true) !== 1) throw new Error(`Point catalogue version ${view.getUint16(4, true)} is not supported`)
  const dims = bytes[6] as 2 | 3, size = bytes[7], count = view.getUint16(8, true), named = (bytes[10] & 1) === 1
  if ((dims !== 2 && dims !== 3) || (size !== 4 && size !== 8)) throw new Error('Point catalogue header is invalid')
  const levelCount = view.getUint32(12, true), pointCount = view.getUint32(16, true)
  const decoder = new TextDecoder(), attributes: string[] = []
  let at = 20
  for (let a = 0; a < count; a++) {
    const length = view.getUint16(at, true)
    attributes.push(decoder.decode(bytes.subarray(at + 2, at + 2 + length))); at += 2 + length
  }
  at = pad8(at)
  const levels: PointCatalogLevel[] = previous ? [...previous.levels] : []
  let start = 0
  if (previous) {at = previous.byteLength; for (const level of levels) start += level.count}
  const array = <A extends Float32Array | Float64Array | Uint32Array>(Kind: {new (buffer: ArrayBufferLike, offset: number, length: number): A; new (length: number): A; BYTES_PER_ELEMENT: number}, offset: number, length: number): A => {
    const absolute = bytes.byteOffset + offset
    if (absolute % Kind.BYTES_PER_ELEMENT === 0) return new Kind(bytes.buffer, absolute, length)
    const copy = new Kind(length)
    new Uint8Array(copy.buffer).set(bytes.subarray(offset, offset + length * Kind.BYTES_PER_ELEMENT))
    return copy
  }
  while (levels.length < levelCount && at + 8 <= bytes.length) {
    const n = view.getUint32(at, true), body = view.getUint32(at + 4, true)
    if (at + 8 + body > bytes.length) break
    let o = at + 8
    const coordinates = size === 8 ? array(Float64Array, o, n * dims) : array(Float32Array, o, n * dims)
    o += pad8(n * dims * size)
    const values: Record<string, Float32Array> = {}
    for (const name of attributes) {values[name] = array(Float32Array, o, n); o += pad8(n * 4)}
    const level: PointCatalogLevel = {start, count: n, coordinates, attributes: values}
    if (named) {
      const offsets = array(Uint32Array, o, n + 1)
      o += pad8((n + 1) * 4)
      const blob = decoder.decode(bytes.subarray(o, o + offsets[n])), names: string[] = new Array(n)
      // One decode of the level's names: when it is ASCII, byte offsets are string offsets.
      if (blob.length === offsets[n]) for (let j = 0; j < n; j++) names[j] = blob.slice(offsets[j], offsets[j + 1])
      else for (let j = 0; j < n; j++) names[j] = decoder.decode(bytes.subarray(o + offsets[j], o + offsets[j + 1]))
      level.names = names
    }
    levels.push(level)
    start += n
    at += 8 + body
  }
  return {dimensions: dims, attributes, levelCount, pointCount, levels, complete: levels.length === levelCount, byteLength: at}
}
