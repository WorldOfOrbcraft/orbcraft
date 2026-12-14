import {expect, test} from 'bun:test'
import {geoDistance, geoInterpolate} from 'd3-geo'
import {densifyEdge, densifyGeometry, transformRegionLayer} from '../../src/content/transform.ts'
import {frameToParent} from '../../src/content/frames.ts'
import {seedPartition} from '../../src/content/seeds.ts'
import {buildRegionTopology, checkRegionTopology, dissolveRegions, regionArea, regionSphericalArea} from '../../src/content/index.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #82): a plane partition moved onto its globe (or into another plane)
// with every edge densified first, the same points on both sides of a shared edge. Proof: shared edges are densified
// point for point alike in both directions; the Continent-like map (a neat-line box cut into seed cells) moved onto
// a sphere through a local-plane frame link passes the audit, its edges drawn within metres of the plane's lines where
// the bare move strays by 7 km;
// areas add up to the dissolved whole to 1e-9 on the sphere and to the affine determinant's on a plane.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const R = 6371008.8

test('a shared edge gets the same points from either end', () => {
  const random = generator(82)
  for (let k = 0; k < 2000; k++) {
    const a = [random() * 100 - 50, random() * 100 - 50], b = k % 3 ? [random() * 100 - 50, random() * 100 - 50] : [a[0], random() * 100]
    const step = 0.1 + random() * 3
    const forward = densifyEdge(a, b, step), back = densifyEdge(b, a, step)
    expect(back.reverse()).toEqual(forward)
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)
    expect(forward.length).toBe(Math.max(0, n - 1))
  }
  const ring = {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 1], [0, 0]]]}
  const dense = densifyGeometry(ring, 1)
  expect(dense.coordinates[0].length).toBe(4 + 9 + 0 + 10)
  expect(ring.coordinates[0].length).toBe(4)
})

function continent() {
  const random = generator(820)
  const box = [[0, 0], [36, 0], [36, 28], [0, 28], [0, 0]]
  const coast = Array.from({length: 60}, (_, k) => {const a = k / 60 * 2 * Math.PI, r = 9 + 2 * Math.sin(4 * a) + random(); return [18 + r * Math.cos(a), 14 + r * Math.sin(a)]})
  coast.push(coast[0])
  const land = {type: 'Polygon' as const, coordinates: [coast]}, sea = {type: 'Polygon' as const, coordinates: [box, [...coast].reverse()]}
  const seeds = [
    ...Array.from({length: 18}, (_, i) => {const a = random() * 2 * Math.PI, r = random() * 7; return {id: `l${i}`, point: [18 + r * Math.cos(a), 14 + r * Math.sin(a)], mask: 'land'}}),
    ...Array.from({length: 6}, (_, i) => ({id: `w${i}`, point: [[3, 3], [33, 3], [33, 25], [3, 25], [18, 1.5], [18, 26.5]][i], mask: 'sea'})),
  ]
  return seedPartition({surface: 'plane', seeds, masks: [{id: 'land', geometry: land, kind: 'land'}, {id: 'sea', geometry: sea, kind: 'water'}], layer: {id: 'plane', title: {en: 'Plane'}, frame: 'map', claims: []}}).layer
}

test('a neat-line map onto its globe: clean, seamless, edges where the plane draws them', () => {
  const plane = continent()
  expect(checkRegionTopology(plane)).toEqual([])
  const globe = {id: 'globe', label: {en: 'Globe'}, shape: 'sphere' as const, radiusM: R, nature: 'editorial' as const}
  // A plane 36 × 28 units of 100 km, its middle at 20°E 50°N: the box spans about 32° by 25°.
  const map = {id: 'map', label: {en: 'Map'}, shape: 'plane' as const, unit: '100 km' as const, nature: 'editorial' as const, extent: [0, 0, 36, 28] as [number, number, number, number],
    parent: {frame: 'globe' as const, position: [20, 50] as [number, number], link: {kind: 'local-plane' as const, projection: 'azimuthal-equidistant' as const, center: [20, 50] as [number, number], origin: [18, 14] as [number, number], metresPerUnit: 100000}}}
  const move = (p: import('../../src/core/types').LonLat) => frameToParent(map, globe, p)
  const moved = transformRegionLayer(plane, p => move(p as [number,number])!, {maxSegment: 0.25, layer: {frame: 'globe'}})
  expect(moved.frame).toBe('globe')
  expect(moved.regions.map(r => r.id)).toEqual(plane.regions.map(r => r.id))
  expect(checkRegionTopology(moved, {tolerance: 1e-9})).toEqual([])
  // Shared edges are one arc of the topology: the vertices of both sides are the same numbers.
  const topology = buildRegionTopology(moved)
  const uses = new Map()
  for (const region of topology.layers[0].regions) for (const polygon of region.arcs) for (const refs of polygon) for (const ref of refs) uses.set(ref < 0 ? ~ref : ref, (uses.get(ref < 0 ? ~ref : ref) ?? 0) + 1)
  expect([...uses.values()].filter(n => n === 2).length).toBeGreaterThan(20)
  // How far the drawn edge (a great-circle arc between moved vertices) lies from where the plane's straight edge goes:
  // 7 km for the bare move's long neat-line edges, metres once densified.
  const strayOf = (layer: import('../../src/content/types').RegionLayer, step: number) => {
    let most = 0
    for (const region of layer.regions) for (const polygon of region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates) for (const ring of polygon) {
      const dense = step ? densifyGeometry({type: 'Polygon', coordinates: [ring]}, step).coordinates[0] : ring
      for (let k = 1; k < dense.length; k++) {
        const mid = move([(dense[k - 1][0] + dense[k][0]) / 2, (dense[k - 1][1] + dense[k][1]) / 2])
        most = Math.max(most, geoDistance(mid!, geoInterpolate(move(dense[k - 1] as [number, number])!, move(dense[k] as [number, number])!)(0.5)) * R)
      }
    }
    return most
  }
  expect(strayOf(plane, 0)).toBeGreaterThan(5000)
  const dense = strayOf(plane, 0.25)
  expect(dense).toBeLessThan(50)
  // No gap, no overlap: the regions' spherical areas add up to the whole dissolved from them.
  const whole = dissolveRegions(moved, {group: () => 'all'}).regions[0]
  const sum = moved.regions.reduce((s, r) => s + regionSphericalArea(r, R), 0), total = regionSphericalArea(whole, R)
  expect(Math.abs(sum - total) / total).toBeLessThan(1e-9)
  // The input is not changed.
  expect(checkRegionTopology(plane)).toEqual([])
  expect(plane.frame).toBe('map')
})

test('into another plane: areas scale by the determinant', () => {
  const plane = continent()
  const [a, b, c, d, e, f] = [1.7, 0.4, -0.3, 1.2, 100, -50], det = a * d - b * c
  const moved = transformRegionLayer(plane, ([x, y]) => [a * x + c * y + e, b * x + d * y + f], {maxSegment: 0.5})
  expect(checkRegionTopology(moved, {tolerance: 1e-9})).toEqual([])
  const before = plane.regions.reduce((s, r) => s + regionArea(r), 0), after = moved.regions.reduce((s, r) => s + regionArea(r), 0)
  expect(Math.abs(after - before * det) / (before * det)).toBeLessThan(1e-9)
  expect(Math.abs(before - 36 * 28) / (36 * 28)).toBeLessThan(1e-9)
  expect(() => transformRegionLayer(plane, () => null, {maxSegment: 1})).toThrow(/no place/)
  expect(() => transformRegionLayer(plane, p => p, {maxSegment: 0})).toThrow(RangeError)
})
