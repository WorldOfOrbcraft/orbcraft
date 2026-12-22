import type {Feature, Geometry, Position} from '../core/geojson'
import type {Bounds} from '../core/types'
import {inflateBytes, isGzip} from './gzip'
import {wrapLongitude} from '../core/angles'

/**
 * Mapbox Vector Tile (specification 2.1) decoding without dependencies.
 *
 * Coordinates of a tile at z/x/y are placed on the Web Mercator square of the planet: longitude
 * `(x * extent + px) / (extent * 2^z) * 360 - 180`, latitude the inverse Mercator of the row. Points in the buffer
 * of a tile keep their position past the tile and past ±180°, which the caller may wrap. Polygons keep the winding of
 * the tile: specification 2 draws exteriors clockwise with y down, which is clockwise in longitude and latitude too,
 * the winding d3-geo expects and the opposite of RFC 7946.
 */
export type MvtValue = string | number | boolean
export interface MvtFeature extends Feature<Geometry, Record<string, MvtValue>> {
  /** Feature ids beyond 2^53 are given as exact decimal strings. */
  id?: number | string
}
export interface MvtLayer {name: string; version: number; extent: number; features: MvtFeature[]}
export interface MvtDecodeOptions {
  /** Layer names to decode; other layers are skipped without decoding their features. */
  layers?: readonly string[]
}
export class MvtFormatError extends Error {override name = 'MvtFormatError'}

class Reader {
  pos = 0
  constructor(readonly bytes: Uint8Array, public end = bytes.length) {}
  varint(): number {
    let result = 0, shift = 0
    for (;;) {
      if (this.pos >= this.end) throw new MvtFormatError('Truncated varint')
      const byte = this.bytes[this.pos++]
      result += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return result
      shift += 7
      if (shift > 63) throw new MvtFormatError('Varint longer than 10 bytes')
    }
  }
  /** Exact unsigned 64-bit varint, as a number when it is a safe integer and a decimal string otherwise. */
  uint64(): number | string {
    const start = this.pos, value = this.varint()
    if (Number.isSafeInteger(value)) return value
    let big = 0n, shift = 0n
    for (let i = start; i < this.pos; i++) {big |= BigInt(this.bytes[i] & 0x7f) << shift; shift += 7n}
    return BigInt.asUintN(64, big).toString()
  }
  int64(): number | string {
    const start = this.pos, value = this.varint()
    if (value < 2 ** 63) return Number.isSafeInteger(value) ? value : this.exact(start, false)
    return this.exact(start, false)
  }
  sint64(): number | string {
    const start = this.pos, value = this.varint()
    if (Number.isSafeInteger(value)) return value % 2 ? -(value + 1) / 2 : value / 2
    return this.exact(start, true)
  }
  private exact(start: number, zigzag: boolean): number | string {
    let big = 0n, shift = 0n
    for (let i = start; i < this.pos; i++) {big |= BigInt(this.bytes[i] & 0x7f) << shift; shift += 7n}
    big = BigInt.asUintN(64, big)
    const signed = zigzag ? (big & 1n ? -(big >> 1n) - 1n : big >> 1n) : BigInt.asIntN(64, big)
    const number = Number(signed)
    return Number.isSafeInteger(number) ? number : signed.toString()
  }
  bytesField(): Reader {
    const length = this.varint(), start = this.pos
    if (start + length > this.end) throw new MvtFormatError('Field runs past its message')
    this.pos += length
    const reader = new Reader(this.bytes, start + length)
    reader.pos = start
    return reader
  }
  string(): string {
    const field = this.bytesField()
    return decoder.decode(this.bytes.subarray(field.pos, field.end))
  }
  view(size: number): DataView {
    if (this.pos + size > this.end) throw new MvtFormatError('Truncated fixed-width field')
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.pos, size)
    this.pos += size
    return view
  }
  skip(wire: number) {
    if (wire === 0) this.varint()
    else if (wire === 1) this.view(8)
    else if (wire === 2) this.bytesField()
    else if (wire === 5) this.view(4)
    else throw new MvtFormatError(`Unsupported wire type ${wire}`)
  }
  packed(out: number[]) {
    const field = this.bytesField()
    while (field.pos < field.end) out.push(field.varint())
  }
}
const decoder = new TextDecoder('utf-8', {fatal: true})

function readValue(reader: Reader): MvtValue {
  let value: MvtValue | undefined
  while (reader.pos < reader.end) {
    const tag = reader.varint(), field = tag >> 3, wire = tag & 7
    if (field === 1 && wire === 2) value = reader.string()
    else if (field === 2 && wire === 5) value = reader.view(4).getFloat32(0, true)
    else if (field === 3 && wire === 1) value = reader.view(8).getFloat64(0, true)
    else if (field === 4 && wire === 0) value = reader.int64()
    else if (field === 5 && wire === 0) value = reader.uint64()
    else if (field === 6 && wire === 0) value = reader.sint64()
    else if (field === 7 && wire === 0) value = reader.varint() !== 0
    else reader.skip(wire)
  }
  if (value === undefined) throw new MvtFormatError('Value message without a value')
  return value
}

interface RawFeature {id?: number | string; tags: number[]; type: number; geometry: number[]}
function readFeature(reader: Reader): RawFeature {
  const feature: RawFeature = {tags: [], type: 0, geometry: []}
  while (reader.pos < reader.end) {
    const tag = reader.varint(), field = tag >> 3, wire = tag & 7
    if (field === 1 && wire === 0) feature.id = reader.uint64()
    else if (field === 2 && wire === 2) reader.packed(feature.tags)
    else if (field === 3 && wire === 0) feature.type = reader.varint()
    else if (field === 4 && wire === 2) reader.packed(feature.geometry)
    else reader.skip(wire)
  }
  return feature
}

/** Rings or lines of tile coordinates from the command stream of one feature. */
function commands(stream: readonly number[], type: number): number[][][] {
  const lines: number[][][] = []
  let line: number[][] | undefined, x = 0, y = 0
  for (let i = 0; i < stream.length;) {
    const command = stream[i] & 7, count = Math.floor(stream[i++] / 8)
    if (command === 7) {
      if (count !== 1 || type !== 3 || !line) throw new MvtFormatError('ClosePath outside a polygon ring')
      line.push(line[0].slice())
      continue
    }
    if (command !== 1 && command !== 2) throw new MvtFormatError(`Unknown geometry command ${command}`)
    if (i + 2 * count > stream.length) throw new MvtFormatError('Geometry command runs past its parameters')
    for (let k = 0; k < count; k++) {
      const dx = stream[i++], dy = stream[i++]
      x += dx % 2 ? -(dx + 1) / 2 : dx / 2
      y += dy % 2 ? -(dy + 1) / 2 : dy / 2
      if (command === 1) {line = [[x, y]]; lines.push(line)}
      else if (!line) throw new MvtFormatError('LineTo before MoveTo')
      else line.push([x, y])
    }
  }
  return lines
}

/** Twice the signed area in tile coordinates (y down); positive for an exterior ring of specification 2.
 * TODO(0.23.0, audit group 3): equals 2 × `openRingArea(ring, ring.length)` (content/kernel) and the shoelace of the
 * planar module the planar line adds; call that module once it lands. Local for now so ./data/mvt pulls no region kernel.
 */
function ringArea(ring: readonly number[][]): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return sum
}

/**
 * Polygons from rings: a ring wound like the first ring with area starts a polygon, a ring wound the other way is a
 * hole of the polygon before it. Rings of zero area are dropped. Tiles of specification 1, which did not fix the
 * winding, decode the same way when their exteriors share a winding.
 */
function classify(rings: number[][][]): number[][][][] {
  const polygons: number[][][][] = []
  let sign = 0
  for (const ring of rings) {
    const area = ringArea(ring)
    if (!area) continue
    if (!sign) sign = Math.sign(area)
    if (Math.sign(area) === sign) polygons.push([ring])
    else if (polygons.length) polygons[polygons.length - 1].push(ring)
  }
  return polygons
}

function projector(extent: number, z: number, x: number, y: number) {
  const size = extent * 2 ** z, x0 = extent * x, y0 = extent * y
  return (point: readonly number[]): Position => [
    (point[0] + x0) * 360 / size - 180,
    360 / Math.PI * Math.atan(Math.exp((1 - (point[1] + y0) * 2 / size) * Math.PI)) - 90,
  ]
}

function toGeometry(raw: RawFeature, project: (point: readonly number[]) => Position): Geometry | null {
  const lines = commands(raw.geometry, raw.type)
  if (raw.type === 1) {
    const points = lines.flatMap(line => line.map(project))
    if (!points.length) return null
    return points.length === 1 ? {type: 'Point', coordinates: points[0]} : {type: 'MultiPoint', coordinates: points}
  }
  if (raw.type === 2) {
    const kept = lines.filter(line => line.length >= 2).map(line => line.map(project))
    if (!kept.length) return null
    return kept.length === 1 ? {type: 'LineString', coordinates: kept[0]} : {type: 'MultiLineString', coordinates: kept}
  }
  const polygons = classify(lines.filter(ring => ring.length >= 4)).map(polygon => polygon.map(ring => ring.map(project)))
  if (!polygons.length) return null
  return polygons.length === 1 ? {type: 'Polygon', coordinates: polygons[0]} : {type: 'MultiPolygon', coordinates: polygons}
}

function readLayer(reader: Reader, wanted: ReadonlySet<string> | null, z: number, x: number, y: number): MvtLayer | null {
  let name: string | undefined, version = 1, extent = 4096
  const keys: string[] = [], values: MvtValue[] = [], features: Reader[] = []
  while (reader.pos < reader.end) {
    const tag = reader.varint(), field = tag >> 3, wire = tag & 7
    if (field === 1 && wire === 2) name = reader.string()
    else if (field === 2 && wire === 2) features.push(reader.bytesField())
    else if (field === 3 && wire === 2) keys.push(reader.string())
    else if (field === 4 && wire === 2) values.push(readValue(reader.bytesField()))
    else if (field === 5 && wire === 0) extent = reader.varint()
    else if (field === 15 && wire === 0) version = reader.varint()
    else reader.skip(wire)
  }
  if (name === undefined) throw new MvtFormatError('Layer without a name')
  if (wanted && !wanted.has(name)) return null
  if (!(extent > 0)) throw new MvtFormatError(`Layer ${name} has extent ${extent}`)
  const project = projector(extent, z, x, y), out: MvtFeature[] = []
  for (const field of features) {
    const raw = readFeature(field)
    // Specification 2: features of UNKNOWN type may be ignored.
    if (raw.type < 1 || raw.type > 3) continue
    if (raw.tags.length % 2) throw new MvtFormatError(`Odd tag list in layer ${name}`)
    const properties: Record<string, MvtValue> = {}
    for (let i = 0; i < raw.tags.length; i += 2) {
      const key = keys[raw.tags[i]], value = values[raw.tags[i + 1]]
      if (key === undefined || value === undefined) throw new MvtFormatError(`Tag index out of range in layer ${name}`)
      properties[key] = value
    }
    const geometry = toGeometry(raw, project)
    if (!geometry) continue
    const feature: MvtFeature = {type: 'Feature', geometry, properties}
    if (raw.id !== undefined) feature.id = raw.id
    out.push(feature)
  }
  return {name, version, extent, features: out}
}

/** Decode one tile at z/x/y into its layers, keyed by name. The bytes must already be decompressed. */
export function decodeMvt(data: ArrayBuffer | Uint8Array, z: number, x: number, y: number, options: MvtDecodeOptions = {}): Record<string, MvtLayer> {
  const n = 2 ** z
  if (!Number.isInteger(z) || z < 0 || z > 30 || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n) throw new RangeError(`Invalid tile ${z}/${x}/${y}`)
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (isGzip(bytes)) throw new MvtFormatError('Tile is gzip-compressed; decompress it first (see readMvt)')
  const reader = new Reader(bytes), wanted = options.layers ? new Set(options.layers) : null, layers: Record<string, MvtLayer> = {}
  while (reader.pos < reader.end) {
    const tag = reader.varint(), wire = tag & 7
    if (tag >> 3 === 3 && wire === 2) {
      const layer = readLayer(reader.bytesField(), wanted, z, x, y)
      if (layer) layers[layer.name] = layer
    } else reader.skip(wire)
  }
  return layers
}

/** A tile source as `pmtilesSource` and plain fetchers give it: bytes, `{data}`, or null for a missing tile. */
export interface VectorTileSource {
  read(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer | Uint8Array | {data: ArrayBuffer | Uint8Array} | null | undefined>
}

/** Read and decode one tile, decompressing gzip bodies; null where the source has no tile. */
export async function readMvt(source: VectorTileSource, z: number, x: number, y: number, options: MvtDecodeOptions & {signal?: AbortSignal} = {}): Promise<Record<string, MvtLayer> | null> {
  const body = await source.read(z, x, y, options.signal)
  if (!body) return null
  const raw = body instanceof Uint8Array || body instanceof ArrayBuffer ? body : body.data
  let bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  if (isGzip(bytes)) {
    if (typeof DecompressionStream === 'undefined') throw new MvtFormatError('Gzip tile and no DecompressionStream to read it')
    bytes = await inflateBytes(bytes)
  }
  options.signal?.throwIfAborted()
  return decodeMvt(bytes, z, x, y, options)
}

const MERCATOR_LIMIT = 360 / Math.PI * Math.atan(Math.exp(Math.PI)) - 90

/**
 * Tiles of zoom z that cover a view, west to east and north to south. A view whose west lies east of its east
 * crosses the antimeridian. Latitudes past the Mercator limit (±85.0511°) are clamped to it.
 */
export function tilesInBounds(bounds: Bounds, z: number): [z: number, x: number, y: number][] {
  const [west, south, east, north] = bounds
  if (!Number.isInteger(z) || z < 0 || z > 30) throw new RangeError(`Invalid zoom ${z}`)
  if (![west, south, east, north].every(Number.isFinite) || south > north || south < -90 || north > 90) throw new RangeError('Invalid bounds')
  const n = 2 ** z
  const column = (lon: number) => Math.min(n - 1, Math.max(0, Math.floor((lon + 180) / 360 * n)))
  const row = (lat: number) => {
    const phi = Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, lat)) * Math.PI / 180
    return Math.min(n - 1, Math.max(0, Math.floor((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2 * n)))
  }
  const columns: number[] = []
  if (east - west >= 360) for (let x = 0; x < n; x++) columns.push(x)
  else {
    const w = wrapLongitude(west), e = east === 180 ? 180 : wrapLongitude(east)
    const ranges = w <= e ? [[column(w), column(e)]] : [[column(w), n - 1], [0, column(e)]]
    for (const [a, b] of ranges) for (let x = a; x <= b; x++) if (!columns.includes(x)) columns.push(x)
  }
  const tiles: [number, number, number][] = []
  for (let y = row(north); y <= row(south); y++) for (const x of columns) tiles.push([z, x, y])
  return tiles
}

export interface MvtViewOptions extends MvtDecodeOptions {
  signal?: AbortSignal
  /** Refuse views that need more tiles than this (default 64). */
  maxTiles?: number
  /** Concurrent tile reads (default 6). */
  concurrency?: number
}
export interface MvtViewResult {
  tiles: [z: number, x: number, y: number][]
  missing: [z: number, x: number, y: number][]
  /** Features of each layer, tile by tile. A feature that crosses tiles comes once from each tile, clipped by it. */
  layers: Record<string, MvtFeature[]>
}

/** Read and decode the tiles of zoom z that cover a view from an XYZ, PMTiles or other tile source. */
export async function mvtFeaturesInView(source: VectorTileSource, bounds: Bounds, z: number, options: MvtViewOptions = {}): Promise<MvtViewResult> {
  const tiles = tilesInBounds(bounds, z), limit = options.maxTiles ?? 64
  if (tiles.length > limit) throw new RangeError(`View needs ${tiles.length} tiles at zoom ${z}, more than maxTiles ${limit}`)
  const decoded: (Record<string, MvtLayer> | null)[] = new Array(tiles.length)
  let next = 0
  const worker = async () => {
    while (next < tiles.length) {
      const index = next++, [tz, tx, ty] = tiles[index]
      options.signal?.throwIfAborted()
      decoded[index] = await readMvt(source, tz, tx, ty, options)
    }
  }
  await Promise.all(Array.from({length: Math.max(1, Math.min(options.concurrency ?? 6, tiles.length))}, worker))
  const layers: Record<string, MvtFeature[]> = {}, missing: [number, number, number][] = []
  decoded.forEach((tile, index) => {
    if (!tile) {missing.push(tiles[index]); return}
    for (const layer of Object.values(tile)) (layers[layer.name] ??= []).push(...layer.features)
  })
  return {tiles, missing, layers}
}
