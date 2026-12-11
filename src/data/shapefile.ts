import type {Feature, FeatureCollection, Geometry, Position} from 'geojson'

/**
 * Esri shapefile reader (#88, `/data/shapefile`): the shapes of a `.shp` file (points, multipoints,
 * polylines and polygons, with their Z and M variants) and the attributes of its `.dbf` table, as
 * GeoJSON features. No dependencies, no file system: pass the bytes, read them however the
 * application reads files.
 *
 * - Coordinates are returned exactly as stored, x then y (then z with `z: true`). Nothing is
 *   reprojected: the `.prj` text, when given, is only read and reported (`projection`), so an
 *   application sees whether the file is geographic (degrees) or projected (`kind: 'projected'`:
 *   the coordinates are not longitudes and latitudes).
 * - Polygon rings come out as GeoJSON wants them (RFC 7946): exteriors counter-clockwise, holes
 *   clockwise. The shapefile stores exteriors clockwise; each hole goes to the smallest exterior
 *   that contains it, and a "hole" that no exterior contains (a ring stored with the wrong
 *   turning) becomes an exterior of its own, counted in `orphanHoles`.
 * - Attributes are typed by the field type: `C` text (trimmed), `N`/`F` numbers (null when blank),
 *   `L` booleans (null when unknown), `D` dates as `YYYY-MM-DD` text, others as trimmed text.
 *   `values: 'text'` keeps every value as trimmed text.
 * - Records deleted in the table (`*`) are left out with their shapes and counted in `deleted`.
 * - The inputs are not modified.
 */
export interface ShapefileInput {
  /** The `.shp` bytes. */
  shp: ArrayBuffer | ArrayBufferView
  /** The `.dbf` bytes; without them every feature has empty properties. */
  dbf?: ArrayBuffer | ArrayBufferView
  /** The `.prj` text (or bytes). Read and reported, never applied. */
  prj?: string | ArrayBuffer | ArrayBufferView
  /** The `.cpg` text (or bytes): the character encoding of the table. */
  cpg?: string | ArrayBuffer | ArrayBufferView
}
export interface ShapefileOptions {
  /** Encoding of the table's text; default the `.cpg` (when given), else UTF-8. Any label `TextDecoder` knows. */
  encoding?: string
  /** Keep Z values as a third coordinate. Default false (x, y only). */
  z?: boolean
  /** `typed` (default) or `text` for attribute values. */
  values?: 'typed' | 'text'
}
export interface ShapefileField {name: string; type: string; length: number; decimals: number}
export interface ShapefileProjection {
  /** The text as given. */
  wkt: string
  /** `geographic` (GEOGCS: degrees), `projected` (PROJCS) or `unknown`. */
  kind: 'geographic' | 'projected' | 'unknown'
  /** Name of the outermost coordinate system. */
  name?: string
  datum?: string
  /** Semi-major axis (metres) and inverse flattening of the spheroid. */
  spheroid?: {name: string; semiMajorAxis: number; inverseFlattening: number}
  /** The projection of a projected system (`Transverse_Mercator`, ...). */
  projection?: string
  /** Name and factor of the unit of the coordinates (degrees in radians, or metres per unit). */
  unit?: {name: string; factor: number}
}
export type ShapefileValue = string | number | boolean | null
export interface Shapefile extends FeatureCollection<Geometry | null, Record<string, ShapefileValue>> {
  /** Shape type number of the file (1 point, 3 polyline, 5 polygon, 8 multipoint; +10 Z, +20 M). */
  shapeType: number
  /** Box of the file header: [xmin, ymin, xmax, ymax]. */
  bbox: [number, number, number, number]
  fields: ShapefileField[]
  /** What the `.prj` says, or undefined without one. Coordinates are as stored, whatever it says. */
  projection?: ShapefileProjection
  encoding: string
  /** Records left out because the table marks them deleted. */
  deleted: number
  /** Polygon rings stored as holes that no exterior contains, returned as exteriors. */
  orphanHoles: number
}

export class ShapefileError extends Error {override name = 'ShapefileError'}

const bytesOf = (input: ArrayBuffer | ArrayBufferView): Uint8Array =>
  input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
const textOf = (input: string | ArrayBuffer | ArrayBufferView): string => typeof input === 'string' ? input : new TextDecoder('utf-8').decode(bytesOf(input))

/** Twice the signed area (positive counter-clockwise, x right and y up). */
function area2(ring: Position[]): number {
  let s = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return s
}
function contains(ring: Position[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point strictly inside a ring: the middle of the widest span of a line between two vertex heights near its middle. */
function innerPoint(ring: Position[]): Position {
  let lo = Infinity, hi = -Infinity
  for (const p of ring) {if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]}
  const mid = (lo + hi) / 2
  let below = -Infinity, above = Infinity
  for (const p of ring) if (p[1] <= mid) {if (p[1] > below) below = p[1]} else if (p[1] < above) above = p[1]
  const y = (below + above) / 2
  const xs: number[] = []
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][1], yj = ring[j][1]
    if ((yi > y) !== (yj > y)) xs.push((ring[j][0] - ring[i][0]) * (y - yi) / (yj - yi) + ring[i][0])
  }
  xs.sort((a, b) => a - b)
  let best = -1, width = -1
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > width) {width = xs[k + 1] - xs[k]; best = k}
  return best < 0 ? ring[0] : [(xs[best] + xs[best + 1]) / 2, y]
}

interface Reader {view: DataView; z: boolean}
function points(r: Reader, at: number, count: number, zAt: number): Position[] {
  const out: Position[] = new Array(count)
  for (let i = 0; i < count; i++) {
    const x = r.view.getFloat64(at + i * 16, true), y = r.view.getFloat64(at + i * 16 + 8, true)
    out[i] = r.z && zAt >= 0 ? [x, y, r.view.getFloat64(zAt + i * 8, true)] : [x, y]
  }
  return out
}

function polygonOf(rings: Position[][], counter: {orphans: number}): Geometry | null {
  const outers: {rings: Position[][]; area: number}[] = [], holes: Position[][] = []
  for (const ring of rings) {
    if (ring.length < 4) continue
    const a = area2(ring)
    // Shapefile exteriors turn clockwise; reversed, they turn counter-clockwise as GeoJSON wants.
    if (a < 0) outers.push({rings: [ring.slice().reverse()], area: -a}); else holes.push(ring.slice().reverse())
  }
  for (const hole of holes) {
    let owner: (typeof outers)[number] | undefined
    // The smallest exterior larger than the hole that contains a point of it (an island inside the hole may hold that point too).
    const [x, y] = innerPoint(hole), size = Math.abs(area2(hole))
    for (const outer of outers) if (outer.area > size && (!owner || outer.area < owner.area) && contains(outer.rings[0], x, y)) owner = outer
    if (owner) owner.rings.push(hole)
    else {counter.orphans++; outers.push({rings: [hole.slice().reverse()], area: -area2(hole)})}
  }
  if (!outers.length) return null
  return outers.length === 1 ? {type: 'Polygon', coordinates: outers[0].rings} : {type: 'MultiPolygon', coordinates: outers.map(o => o.rings)}
}

function readShape(r: Reader, at: number, length: number, counter: {orphans: number}): Geometry | null {
  const view = r.view, type = view.getInt32(at, true)
  if (type === 0) return null
  const base = type % 10, kind = type > 20 ? 'm' : type > 10 ? 'z' : ''
  if (type === 31 || ![1, 3, 5, 8].includes(base) || (type > 28)) throw new ShapefileError(`shape type ${type} is not supported`)
  if (base === 1) {
    const x = view.getFloat64(at + 4, true), y = view.getFloat64(at + 12, true)
    return {type: 'Point', coordinates: r.z && kind === 'z' ? [x, y, view.getFloat64(at + 20, true)] : [x, y]}
  }
  if (base === 8) {
    const count = view.getInt32(at + 36, true), pointAt = at + 40
    const zAt = kind === 'z' ? pointAt + count * 16 + 16 : -1
    const list = points(r, pointAt, count, zAt)
    return list.length ? {type: 'MultiPoint', coordinates: list} : null
  }
  const parts = view.getInt32(at + 36, true), count = view.getInt32(at + 40, true)
  if (parts < 0 || count < 0 || 44 + parts * 4 + count * 16 > length) throw new ShapefileError(`record at byte ${at} is shorter than its ${parts} parts and ${count} points`)
  const indexAt = at + 44, pointAt = indexAt + parts * 4
  const zAt = kind === 'z' ? pointAt + count * 16 + 16 : -1
  const all = points(r, pointAt, count, zAt)
  const lists: Position[][] = []
  for (let p = 0; p < parts; p++) {
    const from = view.getInt32(indexAt + p * 4, true), to = p + 1 < parts ? view.getInt32(indexAt + (p + 1) * 4, true) : count
    lists.push(all.slice(from, to))
  }
  if (base === 3) {
    const lines = lists.filter(l => l.length > 0)
    if (!lines.length) return null
    return lines.length === 1 ? {type: 'LineString', coordinates: lines[0]} : {type: 'MultiLineString', coordinates: lines}
  }
  return polygonOf(lists, counter)
}

/** What a `.prj` (OGC or Esri WKT) says, without applying it. */
export function readProjection(wkt: string): ShapefileProjection {
  const text = wkt.trim()
  const head = /^\s*([A-Z_]+)\s*\[\s*"([^"]*)"/.exec(text)
  const kind = head?.[1] === 'GEOGCS' || head?.[1] === 'GEOGCRS' ? 'geographic' : head?.[1] === 'PROJCS' || head?.[1] === 'PROJCRS' ? 'projected' : 'unknown'
  const out: ShapefileProjection = {wkt, kind}
  if (head) out.name = head[2]
  const datum = /DATUM\s*\[\s*"([^"]*)"/.exec(text)
  if (datum) out.datum = datum[1]
  const spheroid = /(?:SPHEROID|ELLIPSOID)\s*\[\s*"([^"]*)"\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)/.exec(text)
  if (spheroid) out.spheroid = {name: spheroid[1], semiMajorAxis: Number(spheroid[2]), inverseFlattening: Number(spheroid[3])}
  const projection = /PROJECTION\s*\[\s*"([^"]*)"/.exec(text)
  if (projection) out.projection = projection[1]
  // The unit of the coordinates is the last UNIT at the outermost level: the one after the last closing of a nested node.
  let depth = 0, unit: RegExpExecArray | null = null
  const pattern = /\[|\]|UNIT\s*\[\s*"([^"]*)"\s*,\s*([-+0-9.eE]+)/g
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m[0] === '[') depth++
    else if (m[0] === ']') depth--
    else {if (depth === 1) unit = m; depth++}
  }
  if (unit) out.unit = {name: unit[1], factor: Number(unit[2])}
  return out
}

/** Field descriptors and rows of a dBASE table. */
export function readDbf(input: ArrayBuffer | ArrayBufferView, options: {encoding?: string; values?: 'typed' | 'text'} = {}): {fields: ShapefileField[]; rows: (Record<string, ShapefileValue> | null)[]} {
  const bytes = bytesOf(input)
  if (bytes.length < 32) throw new ShapefileError('dbf: shorter than its header')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(4, true), headerLength = view.getUint16(8, true), recordLength = view.getUint16(10, true)
  const decoder = new TextDecoder(options.encoding ?? 'utf-8')
  const ascii = new TextDecoder('latin1')
  const fields: ShapefileField[] = []
  for (let at = 32; at + 32 <= headerLength && bytes[at] !== 0x0d; at += 32) {
    let end = at
    while (end < at + 11 && bytes[end] !== 0) end++
    fields.push({name: decoder.decode(bytes.subarray(at, end)), type: String.fromCharCode(bytes[at + 11]), length: bytes[at + 16], decimals: bytes[at + 17]})
  }
  const typed = options.values !== 'text'
  const rows: (Record<string, ShapefileValue> | null)[] = []
  for (let r = 0; r < count; r++) {
    const start = headerLength + r * recordLength
    if (start + recordLength > bytes.length) throw new ShapefileError(`dbf: record ${r} lies past the end of the file`)
    if (bytes[start] === 0x2a) {rows.push(null); continue}
    let at = start + 1
    const row: Record<string, ShapefileValue> = {}
    for (const field of fields) {
      const slice = bytes.subarray(at, at + field.length)
      at += field.length
      const type = field.type
      if (!typed || type === 'C' || !'NFLD'.includes(type)) {row[field.name] = decoder.decode(slice).trim(); continue}
      const raw = ascii.decode(slice).trim()
      if (type === 'N' || type === 'F') {
        const value = raw === '' || /^\*+$/.test(raw) ? NaN : Number(raw)
        row[field.name] = Number.isFinite(value) ? value : null
      } else if (type === 'L') row[field.name] = /^[YyTt]$/.test(raw) ? true : /^[NnFf]$/.test(raw) ? false : null
      else row[field.name] = /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw === '' ? null : raw
    }
    rows.push(row)
  }
  return {fields, rows}
}

/** Reads a shapefile: shapes and attributes as GeoJSON features, plus what the file says about itself. */
export function readShapefile(input: ShapefileInput, options: ShapefileOptions = {}): Shapefile {
  const shp = bytesOf(input.shp)
  if (shp.length < 100) throw new ShapefileError('shp: shorter than its header')
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength)
  if (view.getInt32(0, false) !== 9994) throw new ShapefileError('shp: not a shapefile (file code is not 9994)')
  const end = Math.min(shp.length, view.getInt32(24, false) * 2)
  const shapeType = view.getInt32(32, true)
  const bbox: [number, number, number, number] = [view.getFloat64(36, true), view.getFloat64(44, true), view.getFloat64(52, true), view.getFloat64(60, true)]
  const reader: Reader = {view, z: options.z === true}
  const counter = {orphans: 0}
  const shapes: (Geometry | null)[] = []
  for (let at = 100; at + 8 <= end;) {
    const length = view.getInt32(at + 4, false) * 2
    if (length < 4 || at + 8 + length > shp.length) throw new ShapefileError(`shp: record at byte ${at} runs past the end of the file`)
    shapes.push(readShape(reader, at + 8, length, counter))
    at += 8 + length
  }
  const cpg = input.cpg === undefined ? undefined : textOf(input.cpg).trim()
  // A code page number (`1252`) is a Windows code page; anything else is a TextDecoder label.
  const encoding = options.encoding ?? (cpg ? /^\d+$/.test(cpg) ? `windows-${cpg}` : cpg : 'utf-8')
  let fields: ShapefileField[] = [], rows: (Record<string, ShapefileValue> | null)[] | undefined
  if (input.dbf) {
    ;({fields, rows} = readDbf(input.dbf, {encoding, values: options.values}))
    if (rows.length !== shapes.length) throw new ShapefileError(`${shapes.length} shapes but ${rows.length} table records`)
  }
  const features: Feature<Geometry | null, Record<string, ShapefileValue>>[] = []
  let deleted = 0
  for (let i = 0; i < shapes.length; i++) {
    const properties = rows ? rows[i] : {}
    if (properties === null) {deleted++; continue}
    features.push({type: 'Feature', geometry: shapes[i], properties})
  }
  const out: Shapefile = {type: 'FeatureCollection', features, shapeType, bbox, fields, encoding, deleted, orphanHoles: counter.orphans}
  if (input.prj !== undefined) out.projection = readProjection(textOf(input.prj))
  return out
}
