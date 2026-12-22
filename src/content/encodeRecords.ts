import type {LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon, Position} from '../core/geojson'
import type {RegionLayer} from './types'
import {exactDigits, LIMIT, Reader, Writer} from './encode'

/**
 * Compact binary form of records that are not a partition: features and regions that overlap, leave gaps or are
 * lines and points (lanes, routes, sites, special areas), each with an id and a few properties. `encodeRegionLayers`
 * stores a shared boundary once, which only a partition has; here every geometry keeps its own coordinates, written
 * as integer steps from the point before (across geometries too) in a variable number of bytes.
 *
 * The result is a `Uint8Array` that owns its whole `ArrayBuffer`, so a Worker hands it over without a copy:
 * `postMessage(bytes, [bytes.buffer])`; the other side calls `decodeRecords(data)` (or `decodeRecordLayers`) and
 * gives the records to `featurePaths`, `drawRegions` and the other drawing paths as they are: decoded geometry is
 * GeoJSON. A structured clone of the same records rebuilds every coordinate pair on the receiving thread.
 *
 * Layout: `ORBR`, a version byte, a flags byte, the JSON header (length first: the records with the index of their
 * geometry in place of it, and for layers the layer fields with the number of their records), then every distinct
 * geometry object once: its type and dimension, its counts, its coordinates.
 */
export const RECORD_ENCODING_FORMAT = 'orbcraft.records/v1'

/** Geometry types the form stores; a record's `geometry` may also be `null`. */
export type RecordGeometry = Point | MultiPoint | LineString | MultiLineString | Polygon | MultiPolygon
/** A record: any JSON object with a `geometry` (a GeoJSON Feature, a `Region`, a site's own row). */
export interface GeometryRecord {geometry: RecordGeometry | null}
export interface RecordEncodeOptions {
  /**
   * Decimal places to keep. Default: as many as it takes to reproduce every coordinate exactly (plain 64-bit numbers
   * when no number of places does). With fewer, every decoded coordinate is within half a unit of the last place kept
   * (0.5e-`digits`) of its input; no point is left out, so every geometry keeps its number of positions.
   */
  digits?: number
}

const MAGIC = [0x4f, 0x52, 0x42, 0x52]
const RAW = 1
const TYPES = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'] as const
/** How deep the positions of each type lie: 0 a position, 1 a list of them, 2 lists of lists, 3 three levels. */
const DEPTH = [0, 1, 1, 2, 2, 3]

interface Collected {
  geometries: RecordGeometry[]
  indexOf: Map<RecordGeometry, number>
  /** Every coordinate in order of writing; per geometry 2 or 3 numbers a position. */
  coords: number[]
}

function geometryIndex(geometry: RecordGeometry | null | undefined, into: Collected): number | null {
  if (geometry === null || geometry === undefined) return null
  let g = into.indexOf.get(geometry)
  if (g !== undefined) return g
  const type = TYPES.indexOf(geometry.type as typeof TYPES[number])
  if (type < 0) throw new RangeError(`records cannot hold a ${String(geometry.type)} geometry`)
  for (const key in geometry) if (key !== 'type' && key !== 'coordinates') throw new RangeError(`records keep a geometry's type and coordinates only, not "${key}"`)
  g = into.geometries.length
  into.geometries.push(geometry)
  into.indexOf.set(geometry, g)
  let dims = 0
  const walk = (value: unknown, depth: number) => {
    if (!Array.isArray(value)) throw new RangeError(`${geometry.type} coordinates are not arrays`)
    if (depth) {for (const item of value) walk(item, depth - 1); return}
    const n = value.length
    if (n !== 2 && n !== 3) throw new RangeError('a position has two or three numbers')
    if (dims && n !== dims) throw new RangeError('the positions of one geometry have the same number of numbers')
    dims = n
    for (let k = 0; k < n; k++) {
      if (typeof value[k] !== 'number') throw new RangeError('a position has two or three numbers')
      into.coords.push(value[k])
    }
  }
  walk(geometry.coordinates, DEPTH[type])
  return g
}

function writeRecords(groups: Record<string, unknown>[] | null, lists: readonly (readonly GeometryRecord[])[], options: RecordEncodeOptions): Uint8Array<ArrayBuffer> {
  let digits = options.digits
  if (digits !== undefined && (!Number.isInteger(digits) || digits < 0 || digits > 15)) throw new RangeError('digits must be an integer from 0 to 15')
  const collected: Collected = {geometries: [], indexOf: new Map(), coords: []}
  // The records as JSON with the index of their geometry where it was, so a decoded record keeps its key order.
  const records: string[] = []
  for (const list of lists) for (const record of list) {
    if (!record || typeof record !== 'object' || !('geometry' in record)) throw new RangeError('a record has a geometry (null for none)')
    const g = geometryIndex(record.geometry, collected)
    records.push(JSON.stringify({...record, geometry: g}))
  }
  const {geometries, coords} = collected
  const exact = digits === undefined
  if (digits === undefined) digits = exactDigits([coords])
  const scale = digits < 0 ? 0 : 10 ** digits
  if (scale) for (let k = 0; k < coords.length; k++) if (!(Math.abs(coords[k]) * scale < LIMIT)) throw new RangeError('coordinates are too large for this many digits')

  const head = JSON.stringify({
    format: RECORD_ENCODING_FORMAT, digits, exact, geometries: geometries.length,
    ...groups ? {layers: groups.map((group, l) => ({...group, regions: lists[l].length}))} : {},
  })
  const text = new TextEncoder().encode(`${head.slice(0, -1)},"records":[${records.join(',')}]}`)
  const out = new Writer()
  for (const byte of MAGIC) out.byte(byte)
  out.byte(1)
  out.byte(scale ? 0 : RAW)
  out.unsigned(text.length)
  out.raw(text)
  let at = 0, px = 0, py = 0, pz = 0
  const raw = scale ? undefined : new DataView(new ArrayBuffer(8))
  const number = (v: number) => {
    raw!.setFloat64(0, v, true)
    out.raw(new Uint8Array(raw!.buffer))
  }
  const position = (three: boolean) => {
    if (!scale) {number(coords[at++]); number(coords[at++]); if (three) number(coords[at++]); return}
    const x = Math.round(coords[at++] * scale), y = Math.round(coords[at++] * scale)
    out.signed(x - px); out.signed(y - py); px = x; py = y
    if (three) {const z = Math.round(coords[at++] * scale); out.signed(z - pz); pz = z}
  }
  const nested = (value: readonly unknown[], depth: number, three: boolean) => {
    out.unsigned(value.length)
    if (depth === 1) {out.reserve(value.length * (three ? 24 : 16)); for (let k = 0; k < value.length; k++) position(three)}
    else for (const item of value) nested(item as unknown[], depth - 1, three)
  }
  for (const geometry of geometries) {
    const type = TYPES.indexOf(geometry.type as typeof TYPES[number])
    // The number of numbers a position has, from its first position (every position has as many).
    let first: unknown = geometry.coordinates
    for (let d = DEPTH[type]; d > 0 && Array.isArray(first); d--) first = (first as unknown[])[0]
    const three = Array.isArray(first) && first.length === 3
    out.unsigned(type * 2 + (three ? 1 : 0))
    // A point is one position, so it needs no count.
    if (type === 0) position(three)
    else nested(geometry.coordinates as unknown[], DEPTH[type], three)
  }
  // `done` slices a fresh array, so the bytes own an ArrayBuffer of their own: typed so, for `decodeRecords(bytes.buffer)`.
  return out.done() as Uint8Array<ArrayBuffer>
}

/**
 * Encodes records whose geometries are points, lines or polygons that need not share boundaries. A geometry object
 * that several records hold is written once and decoded as one object. Records are written with `JSON.stringify`
 * (functions, `undefined` and class instances do not survive it); inputs are not changed.
 */
export function encodeRecords<R extends GeometryRecord>(records: readonly R[], options: RecordEncodeOptions = {}): Uint8Array<ArrayBuffer> {
  return writeRecords(null, [records], options)
}

/**
 * Encodes region layers whose regions may overlap or leave gaps (special areas, zones of influence), with every
 * field of a layer kept. For a partition `encodeRegionLayers` is smaller: it stores each shared edge once.
 */
export function encodeRecordLayers(layers: RegionLayer | readonly RegionLayer[], options: RecordEncodeOptions = {}): Uint8Array<ArrayBuffer> {
  const list: readonly RegionLayer[] = Array.isArray(layers) ? layers : [layers as RegionLayer]
  return writeRecords(list as unknown as Record<string, unknown>[], list.map(layer => layer.regions), options)
}

interface Header {
  format: string; digits: number; geometries: number
  layers?: (Omit<RegionLayer, 'regions'> & {regions: number})[]
  records: (Record<string, unknown> & {geometry: number | null})[]
}

function readRecords(input: ArrayBuffer | ArrayBufferView): {header: Header; records: GeometryRecord[]} {
  try {return readAll(input)} catch (error) {
    // The shared reader speaks of regions.
    if (error instanceof RangeError) error.message = error.message.replace('regions', 'records')
    throw error
  }
}
function readAll(input: ArrayBuffer | ArrayBufferView): {header: Header; records: GeometryRecord[]} {
  const bytes = input instanceof Uint8Array ? input
    : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input)
  const read = new Reader(bytes)
  for (const byte of MAGIC) if (read.byte() !== byte) throw new RangeError('not encoded records')
  const version = read.byte()
  if (version !== 1) throw new RangeError(`unsupported record encoding version ${version}`)
  const flags = read.byte()
  const header = JSON.parse(new TextDecoder().decode(read.take(read.unsigned()))) as Header
  if (header.format !== RECORD_ENCODING_FORMAT) throw new RangeError(`unsupported record encoding ${header.format}`)
  const count = header.geometries
  if (!Array.isArray(header.records) || !Number.isInteger(count) || count < 0 || count > bytes.length) throw new RangeError('encoded records are damaged')
  const scale = flags & RAW ? 0 : 10 ** header.digits
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let px = 0, py = 0, pz = 0
  const float = () => {
    const at = read.at
    if (at + 8 > bytes.length) throw new RangeError('encoded records are truncated')
    read.at = at + 8
    return view.getFloat64(at, true)
  }
  const position = (three: boolean): Position => {
    if (!scale) return three ? [float(), float(), float()] : [float(), float()]
    px += read.signed(); py += read.signed()
    if (!three) return [px / scale, py / scale]
    pz += read.signed()
    return [px / scale, py / scale, pz / scale]
  }
  const nested = (depth: number, three: boolean): unknown[] => {
    // Built by push: an array made with new Array(n) stays holey and slower in every later pass.
    const n = read.count(), list: unknown[] = []
    for (let k = 0; k < n; k++) list.push(depth === 1 ? position(three) : nested(depth - 1, three))
    return list
  }
  const geometries: RecordGeometry[] = []
  for (let g = 0; g < count; g++) {
    const head = read.unsigned(), type = head >> 1, three = (head & 1) === 1
    if (!(type < TYPES.length)) throw new RangeError('encoded records are damaged')
    geometries.push({type: TYPES[type], coordinates: type === 0 ? position(three) : nested(DEPTH[type], three)} as RecordGeometry)
  }
  const records = header.records.map(record => {
    const g = record.geometry
    if (g !== null && !(Number.isInteger(g) && g >= 0 && g < count)) throw new RangeError('encoded records are damaged')
    return {...record, geometry: g === null ? null : geometries[g]}
  })
  return {header, records}
}

/**
 * The records of `encodeRecords`, with GeoJSON geometry. Records written with one geometry object share the decoded
 * one: copy what you change. Takes the bytes or the `ArrayBuffer` a Worker transferred.
 */
export function decodeRecords<R extends GeometryRecord = GeometryRecord & Record<string, unknown>>(bytes: ArrayBuffer | ArrayBufferView): R[] {
  return readRecords(bytes).records as R[]
}

/** The layers of `encodeRecordLayers`, ready for `drawRegions`. Regions written with one geometry share it. */
export function decodeRecordLayers(bytes: ArrayBuffer | ArrayBufferView): RegionLayer[] {
  const {header, records} = readRecords(bytes)
  if (!header.layers) throw new RangeError('encoded records hold no layers: use decodeRecords')
  let at = 0
  return header.layers.map(layer => {
    const n = layer.regions
    if (!Number.isInteger(n) || n < 0 || at + n > records.length) throw new RangeError('encoded records are damaged')
    const regions = records.slice(at, at += n) as unknown as RegionLayer['regions']
    return {...layer, regions}
  })
}
