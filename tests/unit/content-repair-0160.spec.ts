import {expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {readShapefile} from '../../src/data/shapefile.ts'
import {checkRegionTopology} from '../../src/content/regions.ts'
import {repairRegionLayer} from '../../src/content/repair.ts'
import {unionRegionGroups, unionRegions} from '../../src/content/union.ts'
import {dissolveRegions} from '../../src/content/topology.ts'

// #94 repairRegionLayer and #98 unionRegions (docs/data-0160.md).
const layerOf = (regions: import('../../src/content/types').Region[]) => ({id: 'l', title: {en: 'l'}, regions, claims: []})
const square = (id: string, x: number, y: number, s = 1) => ({id, name: {en: id}, geometry: {type: 'Polygon' as const, coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]}})
function inside(geometry: import('../../src/content/types').Region['geometry'], x: number, y: number) {
  let ins = false
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) for (const ring of polygon) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins
  }
  return ins
}
/** Sample points covered by two regions or more, and points covered at all. */
function coverage(regions: import('../../src/content/types').Region[], n = 300) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of regions) for (const polygon of r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates) for (const [x, y] of polygon[0] ?? []) {x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)}
  let multi = 0, covered = 0
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = x0 + (i + 0.5) / n * (x1 - x0), y = y0 + (j + 0.5) / n * (y1 - y0)
    let c = 0
    for (const r of regions) if (inside(r.geometry, x, y)) c++
    if (c) covered++
    if (c > 1) multi++
  }
  return {multi, covered}
}
const twice = (ring: number[][]) => {let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; return s}
function area(geometry: import('../../src/content/types').Region['geometry']) {
  let s = 0
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) polygon.forEach((ring: number[][], k: number) => {s += (k ? -1 : 1) * Math.abs(twice(ring)) / 2})
  return s
}

test('crossing neighbours: noded, and the smaller gives up the common ground by default', () => {
  const a = square('a', 0, 0)
  const b = {id: 'b', name: {en: 'b'}, geometry: {type: 'Polygon' as const, coordinates: [[[1, 0], [3, 0], [3, 1], [1, 1], [1.05, 0.7], [0.95, 0.3], [1, 0]]]}}
  const input = layerOf([a, b]), frozen = JSON.stringify(input)
  expect(checkRegionTopology(input).map(p => p.kind)).toContain('overlap')
  const {layer, report} = repairRegionLayer(input)
  expect(JSON.stringify(input)).toBe(frozen)
  expect(report.remaining).toEqual([])
  expect(report.before.length).toBeGreaterThan(0)
  expect(report.actions.filter(x => x.kind === 'crossing').map(x => x.region).sort()).toEqual(['a', 'b'])
  const given = report.actions.find(x => x.kind === 'overlap')
  // `larger` (the default): b keeps it.
  expect(given).toMatchObject({region: 'a', other: 'b'})
  expect(given!.area).toBeCloseTo(0.0125, 12)
  expect(coverage(layer.regions).multi).toBe(0)
  expect(inside(layer.regions[0].geometry, 0.98, 0.2)).toBe(false)
  expect(inside(layer.regions[1].geometry, 0.98, 0.2)).toBe(true)
  expect(area(layer.regions[0].geometry)).toBeCloseTo(1 - 0.0125, 12)
  // The other policies.
  expect(repairRegionLayer(input, {overlap: 'smaller'}).report.actions.find(x => x.kind === 'overlap')).toMatchObject({region: 'b', other: 'a'})
  expect(repairRegionLayer(input, {overlap: (p, q) => q.id}).report.actions.find(x => x.kind === 'overlap')).toMatchObject({region: 'a', other: 'b'})
  expect(repairRegionLayer(input, {overlap: 'first'}).report.actions.find(x => x.kind === 'overlap')).toMatchObject({region: 'b', other: 'a'})
})

test('a figure eight loses its twist; a clean layer is left alone', () => {
  const bow = {id: 'c', name: {en: 'c'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [4, 4], [4, 0], [0, 2], [0, 0]]]}}
  const {layer, report} = repairRegionLayer(layerOf([bow]))
  expect(report.before.map(p => p.kind)).toEqual(['self-intersection'])
  expect(report.remaining).toEqual([])
  const twist = report.actions.find(x => x.kind === 'twist')
  expect(twist!.area).toBeCloseTo(4 / 3, 12)
  expect(area(layer.regions[0].geometry)).toBeCloseTo(0.5 * 4 * (4 - 4 / 3), 12)
  expect(twice((layer.regions[0].geometry as GeoJSON.Polygon).coordinates[0])).toBeGreaterThan(0)
  const clean = layerOf([square('a', 0, 0), square('b', 1, 0)])
  const out = repairRegionLayer(clean)
  expect(out.report).toMatchObject({before: [], remaining: [], actions: [], changed: [], passes: 0, addedVertices: 0})
  expect(out.layer.regions).toEqual(clean.regions)
})

const RI = new URL('../fixtures/shapefile/cb_2024_44_cousub_500k', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
function riLayer() {
  const file = readShapefile({shp: gunzipSync(readFileSync(`${RI}.shp.gz`)), dbf: gunzipSync(readFileSync(`${RI}.dbf.gz`))})
  return layerOf(file.features.filter(f => f.geometry && f.properties.COUSUBFP !== '00000' && Number(f.properties.ALAND) > 0).map(f => ({id: String(f.properties.GEOID), name: {en: String(f.properties.NAME)}, geometry: f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon})))
}

test('Rhode Island rounded to 4, 3 and 2 digits: repaired, on the grid, the same ground', () => {
  const layer = riLayer()
  expect(checkRegionTopology(layer)).toEqual([])
  expect(repairRegionLayer(layer, {digits: 5}).report.before).toEqual([])
  for (const digits of [4, 3, 2]) {
    const {layer: out, report} = repairRegionLayer(layer, {digits})
    expect(report.before.length).toBeGreaterThan(0)
    expect(report.remaining).toEqual([])
    expect(checkRegionTopology(out, {tolerance: 1e-7})).toEqual([])
    const k = 10 ** digits
    for (const r of out.regions) for (const v of JSON.stringify(r.geometry.coordinates).match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []) expect(Math.round(Number(v) * k) / k).toBe(Number(v))
    // Regions the repair did not touch keep the rounded geometry; ids, names and order are kept.
    const rounded = repairRegionLayer(layer, {digits, passes: 0}).layer
    for (let i = 0; i < out.regions.length; i++) {
      expect(out.regions[i].id).toBe(layer.regions[i].id)
      if (!report.changed.includes(out.regions[i].id)) expect(out.regions[i].geometry).toEqual(rounded.regions[i].geometry)
    }
    // Sampled: nothing covered twice, and the same ground covered as the rounded input (within the slivers moved).
    const before = coverage(rounded.regions, 200), after = coverage(out.regions, 200)
    expect(after.multi).toBe(0)
    expect(Math.abs(after.covered - before.covered)).toBeLessThanOrEqual(digits === 2 ? 40 : 2)
  }
}, 60000)

// New England towns as lovecraft-atlas builds them (rounded to 5 digits), where that checkout exists.
const CENSUS = 'D:/repo/lovecraft-atlas/data/raw/census'
test.skipIf(!existsSync(CENSUS))('New England towns at 5, 4 and 3 digits: nothing left', () => {
  const regions = []
  for (const fips of ['09', '23', '25', '33', '44', '50']) {
    const base = `${CENSUS}/cb_2024_${fips}_cousub_500k`
    for (const f of readShapefile({shp: readFileSync(`${base}.shp`), dbf: readFileSync(`${base}.dbf`)}).features) {
      if (f.geometry && f.properties.COUSUBFP !== '00000' && Number(f.properties.ALAND) > 0) regions.push({id: `t${f.properties.GEOID}`, name: {en: String(f.properties.NAME)}, geometry: f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon})
    }
  }
  for (const digits of [5, 4, 3]) {
    const {report} = repairRegionLayer(layerOf(regions), {digits})
    expect(report.before.length).toBeGreaterThan(0)
    expect(report.remaining).toEqual([])
  }
}, 120000)

test('unions of overlapping groups from one partition', () => {
  const cells: { id: string; name: { en: string; }; geometry: { type: "Polygon"; coordinates: number[][][]; }; }[] = []
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) cells.push(square(`c${i}${j}`, i, j))
  const layer = layerOf(cells), frozen = JSON.stringify(layer)
  const ring = ['c00', 'c10', 'c20', 'c01', 'c21', 'c02', 'c12', 'c22']
  const groups = {ring, west: ['c00', 'c01', 'c02', 'c03'], apart: ['c00', 'c33'], corner: ['c00', 'c11']}
  const unions = unionRegionGroups(layer, groups)
  expect(JSON.stringify(layer)).toBe(frozen)
  expect([...unions.keys()]).toEqual(['ring', 'west', 'apart', 'corner'])
  // The ring of eight cells round c11: one polygon with a hole.
  const r = unions.get('ring')
  expect(r!.type).toBe('Polygon')
  expect(r!.coordinates.length).toBe(2)
  expect(area(r!)).toBeCloseTo(8, 12)
  expect(unions.get('apart')!.type).toBe('MultiPolygon')
  // Touching at a corner only: two polygons.
  expect(unions.get('corner')!.type).toBe('MultiPolygon')
  // Every sample point is in a union exactly when it is in one of its members.
  for (const [name, ids] of Object.entries(groups)) {
    const g = unions.get(name)
    for (let x = 0.05; x < 4; x += 0.1) for (let y = 0.05; y < 4; y += 0.1) expect(inside(g!, x, y)).toBe(ids.some(id => inside(cells.find(c => c.id === id)!.geometry, x, y)))
  }
  // Disjoint groups: the same geometry as dissolveRegions.
  const dissolved = dissolveRegions(layer, {group: region => region.id.startsWith('c0') ? 'west' : null})
  expect(unionRegions(layer, groups.west)).toEqual(dissolved.regions[0].geometry)
  expect(unionRegions(layer, [])).toBe(null)
  expect(() => unionRegions(layer, ['nope'])).toThrow(/nope/)
})

test('union of the Rhode Island towns of a county after repair', () => {
  const {layer} = repairRegionLayer(riLayer(), {digits: 4})
  const file = readShapefile({shp: gunzipSync(readFileSync(`${RI}.shp.gz`)), dbf: gunzipSync(readFileSync(`${RI}.dbf.gz`))})
  const county = new Map(file.features.map(f => [f.properties.GEOID, f.properties.COUNTYFP]))
  const ids = layer.regions.filter(r => county.get(r.id) === '009').map(r => r.id)
  const union = unionRegions(layer, ids)
  const sum = ids.reduce((s, id) => s + area(layer.regions.find(r => r.id === id)!.geometry), 0)
  expect(area(union!)).toBeCloseTo(sum, 10)
  const dissolved = dissolveRegions(layer, {group: r => county.get(r.id) === '009' ? 'washington' : null})
  expect(union).toEqual(dissolved.regions[0].geometry)
})
