import {coordinatesOf} from './geometry-fixture'
import {expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {readDbf, readProjection, readShapefile, ShapefileError} from '../../src/data/shapefile.ts'

// #88 (docs/data-0160.md): public samples in tests/fixtures/shapefile (licences in its README).
const F = new URL('../fixtures/shapefile/', import.meta.url)
const sample = (name: string) => ({
  shp: gunzipSync(readFileSync(new URL(`${name}.shp.gz`, F))), dbf: gunzipSync(readFileSync(new URL(`${name}.dbf.gz`, F))),
  prj: readFileSync(new URL(`${name}.prj`, F), 'utf8'), cpg: readFileSync(new URL(`${name}.cpg`, F), 'utf8'),
})
const twice = (ring: number[][]) => {let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]); return s}
function positions(geometry: GeoJSON.Geometry | null): number[][] {
  if (!geometry) return []
  if (geometry.type === 'Point') return [geometry.coordinates]
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(positions)
  return geometry.coordinates.flat(geometry.type === 'MultiPolygon' ? 2 : geometry.type === 'Polygon' || geometry.type === 'MultiLineString' ? 1 : 0) as number[][]
}
/** Every coordinate inside the header box, and the box tight: what the file says of itself. */
function expectBox(file: import('../../src/data/shapefile').Shapefile) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const f of file.features) for (const [x, y] of positions(f.geometry)) {x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)}
  expect([x0, y0, x1, y1]).toEqual(file.bbox)
}
/** Record offsets of the .shx index against the record count. */
const recordsOf = (shp: NonSharedBuffer) => {let n = 0; const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength); for (let at = 100; at < shp.length; at += 8 + view.getInt32(at + 4, false) * 2) n++; return n}

test('polygons: Rhode Island county subdivisions', () => {
  const input = sample('cb_2024_44_cousub_500k'), file = readShapefile(input)
  expect(file.shapeType).toBe(5)
  expect(file.features.length).toBe(39)
  expect(recordsOf(input.shp)).toBe(39)
  expect(file.encoding).toBe('UTF-8')
  expect(file.projection).toMatchObject({kind: 'geographic' as const, name: 'GCS_North_American_1983', datum: 'D_North_American_1983', spheroid: {name: 'GRS_1980', semiMajorAxis: 6378137, inverseFlattening: 298.257222101}, unit: {name: 'Degree'}})
  expectBox(file)
  const geoids = file.features.map(f => f.properties.GEOID)
  expect(new Set(geoids).size).toBe(39)
  expect(geoids.every(id => /^44\d{8}$/.test(String(id)))).toBe(true)
  // ALAND and AWATER are numbers; the codes stay text with their leading zeros.
  expect(typeof file.features[0].properties.ALAND).toBe('number')
  expect(file.features[0].properties.STATEFP).toBe('44')
  for (const f of file.features) for (const polygon of f.geometry!.type === 'Polygon' ? [f.geometry!.coordinates] : coordinatesOf(f.geometry!, 'MultiPolygon')) {
    polygon.forEach((ring: number[][], k: number) => {
      expect(ring[0]).toEqual(ring[ring.length - 1])
      expect(Math.sign(twice(ring))).toBe(k === 0 ? 1 : -1) // RFC 7946: exteriors counter-clockwise
    })
  }
  expect(file.orphanHoles).toBe(0)
  // Values as text: what lovecraft-atlas's reader gives.
  const text = readShapefile(input, {values: 'text'})
  expect(text.features[0].properties.ALAND).toBe(String(file.features[0].properties.ALAND))
  expect(text.features.map(f => f.geometry)).toEqual(file.features.map(f => f.geometry))
})

test('polylines and points: Natural Earth', () => {
  const rivers = readShapefile(sample('ne_110m_rivers_lake_centerlines'))
  expect(rivers.shapeType).toBe(3)
  expect(rivers.features.length).toBe(13)
  expectBox(rivers)
  expect(rivers.features.every(f => f.geometry!.type === 'LineString' || f.geometry!.type === 'MultiLineString')).toBe(true)
  expect(rivers.features.map(f => f.properties.name)).toContain('Brahmaputra')
  const points = readShapefile(sample('ne_110m_geography_regions_points'))
  expect(points.shapeType).toBe(1)
  expectBox(points)
  expect(points.features.map(f => f.properties.name)).toEqual(['Niagara Falls', 'Salto Angel', 'Iguazu Falls'])
  // The table states each point's position again (lat_y, long_x): within 0.001°.
  for (const f of points.features) {
    expect(Math.abs(coordinatesOf(f.geometry!, 'Point')[0] - Number(f.properties.long_x))).toBeLessThan(1e-3)
    expect(Math.abs(coordinatesOf(f.geometry!, 'Point')[1] - Number(f.properties.lat_y))).toBeLessThan(1e-3)
  }
  // UTF-8 names in other scripts.
  expect(points.features[0].properties.name_de).toBe('Niagarafälle')
})

test('inputs are not modified; ArrayBuffer and views both read', () => {
  const input = sample('ne_110m_rivers_lake_centerlines'), copy = Uint8Array.from(input.shp)
  const a = readShapefile(input), b = readShapefile({...input, shp: copy.buffer.slice(0)})
  expect(Buffer.compare(input.shp, copy)).toBe(0)
  expect(b.features).toEqual(a.features)
  expect(readShapefile({shp: input.shp}).features[0].properties).toEqual({})
})

// Hand-built files: Z, M, multipoints, a deleted record, a hole that no exterior contains, null shapes.
function shapefile(type: number, records: ArrayBuffer[]) {
  const bodies = records.map(r => r)
  const length = 100 + bodies.reduce((s: number, b) => s + 8 + b.byteLength, 0)
  const out = new DataView(new ArrayBuffer(length))
  out.setInt32(0, 9994, false); out.setInt32(24, length / 2, false); out.setInt32(28, 1000, true); out.setInt32(32, type, true)
  let at = 100
  bodies.forEach((body, i: number) => {
    out.setInt32(at, i + 1, false); out.setInt32(at + 4, body.byteLength / 2, false)
    new Uint8Array(out.buffer).set(new Uint8Array(body), at + 8)
    at += 8 + body.byteLength
  })
  return out.buffer
}
function body(values: (string | number)[][]) {
  // [['i', n] | ['d', x]] little-endian
  const size = values.reduce((s, [k]) => s + (k === 'i' ? 4 : 8), 0), view = new DataView(new ArrayBuffer(size))
  let at = 0
  for (const [k, v] of values) {if (k === 'i') {view.setInt32(at, Number(v), true); at += 4} else {view.setFloat64(at, Number(v), true); at += 8}}
  return view.buffer
}
const box = [['d', 0], ['d', 0], ['d', 0], ['d', 0]]
function dbf(rows: (string | number)[][], deleted: number[] = []) {
  const fields: [string, string, number][] = [['NAME', 'C', 8], ['N', 'N', 6], ['OK', 'L', 1], ['DAY', 'D', 8]]
  const header = 32 + fields.length * 32 + 1, record = 1 + fields.reduce((s, f) => s + f[2], 0)
  const bytes = new Uint8Array(header + rows.length * record + 1), view = new DataView(bytes.buffer)
  bytes[0] = 3; view.setUint32(4, rows.length, true); view.setUint16(8, header, true); view.setUint16(10, record, true)
  fields.forEach(([name, type, length], i) => {const at = 32 + i * 32; bytes.set(new TextEncoder().encode(name), at); bytes[at + 11] = type.charCodeAt(0); bytes[at + 16] = length})
  bytes[header - 1] = 0x0d
  rows.forEach((row, r: number) => {
    let at = header + r * record
    bytes[at++] = deleted.includes(r) ? 0x2a : 0x20
    fields.forEach(([, , length], i) => {const cell = new TextEncoder().encode(String(row[i]).padEnd(length).slice(0, length)); bytes.set(cell, at); at += length})
  })
  bytes[bytes.length - 1] = 0x1a
  return bytes
}

test('Z, M, multipoints, deleted records, stray holes, null shapes', () => {
  const pointZ = shapefile(11, [body([['i', 11], ['d', 10], ['d', 20], ['d', 300], ['d', 0]])])
  expect(readShapefile({shp: pointZ}).features[0].geometry).toEqual({type: 'Point', coordinates: [10, 20]})
  expect(readShapefile({shp: pointZ}, {z: true}).features[0].geometry).toEqual({type: 'Point', coordinates: [10, 20, 300]})
  const multiZ = shapefile(18, [body([['i', 18], ...box, ['i', 2], ['d', 1], ['d', 2], ['d', 3], ['d', 4], ['d', 0], ['d', 0], ['d', 7], ['d', 8]])])
  expect(readShapefile({shp: multiZ}, {z: true}).features[0].geometry).toEqual({type: 'MultiPoint', coordinates: [[1, 2, 7], [3, 4, 8]]})
  const lineM = shapefile(23, [body([['i', 23], ...box, ['i', 1], ['i', 2], ['i', 0], ['d', 0], ['d', 0], ['d', 5], ['d', 5], ['d', 0], ['d', 1], ['d', 0], ['d', 1]])])
  expect(readShapefile({shp: lineM}, {z: true}).features[0].geometry).toEqual({type: 'LineString', coordinates: [[0, 0], [5, 5]]})
  // A clockwise exterior, its counter-clockwise hole, and a counter-clockwise ring far away that no exterior holds.
  const ring = (pts: number[][]) => pts.flatMap(([x, y]) => [['d', x], ['d', y]])
  const outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]], stray = [[20, 20], [22, 20], [22, 22], [20, 22], [20, 20]]
  const polygon = shapefile(5, [
    body([['i', 5], ...box, ['i', 3], ['i', 15], ['i', 0], ['i', 5], ['i', 10], ...ring(outer), ...ring(hole), ...ring(stray)]),
    body([['i', 0]]),
    body([['i', 5], ...box, ['i', 1], ['i', 5], ['i', 0], ...ring(outer)]),
  ])
  const table = dbf([['a', 1.5, 'T', '20261211'], ['b', '', '?', ''], ['c', 3, 'F', '19991231']], [2])
  const file = readShapefile({shp: polygon, dbf: table})
  expect(file.deleted).toBe(1)
  expect(file.orphanHoles).toBe(1)
  expect(file.features.length).toBe(2)
  expect(file.features[0].geometry).toEqual({type: 'MultiPolygon', coordinates: [
    [outer.slice().reverse(), hole.slice().reverse()],
    [stray],
  ]})
  expect(file.features[0].properties).toEqual({NAME: 'a', N: 1.5, OK: true, DAY: '2026-12-11'})
  expect(file.features[1]).toEqual({type: 'Feature', geometry: null, properties: {NAME: 'b', N: null, OK: null, DAY: null}})
  expect(readDbf(table, {values: 'text'}).rows[0]).toEqual({NAME: 'a', N: '1.5', OK: 'T', DAY: '20261211'})
  expect(() => readShapefile({shp: polygon, dbf: dbf([['a', 1, 'T', '']])})).toThrow(ShapefileError)
  expect(() => readShapefile({shp: new Uint8Array(100)})).toThrow(/9994/)
  expect(() => readShapefile({shp: shapefile(31, [body([['i', 31]])])})).toThrow(/31/)
})

test('a projected .prj is reported, never applied', () => {
  const p = readProjection('PROJCS["NAD83 / UTM zone 19N",GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["central_meridian",-69],UNIT["metre",1]]')
  expect(p).toMatchObject({kind: 'projected' as const, name: 'NAD83 / UTM zone 19N', datum: 'North_American_Datum_1983', projection: 'Transverse_Mercator' as const, unit: {name: 'metre', factor: 1}})
  expect(readProjection('nonsense').kind).toBe('unknown')
})

// The reader lovecraft-atlas used before this one, on the files it read (only where that checkout exists).
const LOVECRAFT = 'D:/repo/lovecraft-atlas'
test.skipIf(!existsSync(`${LOVECRAFT}/scripts/lib/shp.ts`) || !existsSync(`${LOVECRAFT}/data/raw/census`))('the same coordinates and attributes as lovecraft-atlas scripts/lib/shp.ts', async () => {
  const {readShapefile: theirs} = await import(`${LOVECRAFT}/scripts/lib/shp.ts`)
  let features = 0
  for (const name of ['09', '23', '25', '33', '44', '50'].map(f => `cb_2024_${f}_cousub_500k`).concat(['cb_2024_us_county_500k', 'cb_2024_us_state_500k'])) {
    const base = `${LOVECRAFT}/data/raw/census/${name}`
    if (!existsSync(`${base}.shp`)) continue
    const a = await theirs(base)
    const b = readShapefile({shp: readFileSync(`${base}.shp`), dbf: readFileSync(`${base}.dbf`)}, {values: 'text'})
    expect(b.features.length).toBe(a.length)
    for (let i = 0; i < a.length; i++) {
      expect(b.features[i].geometry).toEqual(a[i].geometry)
      expect(b.features[i].properties).toEqual(a[i].properties)
    }
    features += a.length
  }
  expect(features).toBeGreaterThan(0)
}, 120000)
