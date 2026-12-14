import {describe, expect, test} from 'bun:test'
import {refineRegionLayer} from '../../src/content/refine.ts'
import {
  createRegionIndex, regionArea, regionAt, regionBounds, regionIndexOf, regionLabelPoint, regionLayerBounds, regionLayerStats, regionSphericalArea,
} from '../../src/content/spatial.ts'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const poly = (...rings: number[][][]) => ({type: 'Polygon' as const, coordinates: rings})
const close = (ring: number[][]) => [...ring, ring[0]]
const rect = (x0: number, y0: number, x1: number, y1: number) => close([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
const region = (id: string, geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon, parent?: string) => ({id, name: {en: id}, geometry, ...(parent ? {parent} : {})})
const layerOf = (regions: import('../../src/content/types').Region[], id = 'l') => ({id, title: {en: id}, claims: [], regions})

/**
 * A jittered n×n quad grid (n even) with a world region, 2×2 blocks, cells, islands in holes
 * of some cells and multipart island pairs: four hierarchy levels.
 */
function jitteredGrid(n: number, seed: number) {
  const rand = rng(seed), size = 10
  const V = Array.from({length: n + 1}, (_, i) => Array.from({length: n + 1}, (_, j) => [
    i * size + (i > 0 && i < n ? Math.round((rand() - 0.5) * 6 * 1000) / 1000 : 0),
    j * size + (j > 0 && j < n ? Math.round((rand() - 0.5) * 6 * 1000) / 1000 : 0)]))
  const outline = (i0: number, j0: number, i1: number, j1: number) => {
    const ring = []
    for (let i = i0; i < i1; i++) ring.push(V[i][j0])
    for (let j = j0; j < j1; j++) ring.push(V[i1][j])
    for (let i = i1; i > i0; i--) ring.push(V[i][j1])
    for (let j = j1; j > j0; j--) ring.push(V[i0][j])
    return close(ring)
  }
  const regions = [region('world', poly(outline(0, 0, n, n)))]
  for (let bi = 0; bi < n / 2; bi++) for (let bj = 0; bj < n / 2; bj++) regions.push(region(`b${bi}_${bj}`, poly(outline(2 * bi, 2 * bj, 2 * bi + 2, 2 * bj + 2)), 'world'))
  const islands = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const parent = `b${i >> 1}_${j >> 1}`, ring = outline(i, j, i + 1, j + 1)
    if ((i + 2 * j) % 5 === 0) {
      const cx = i * size + 5, cy = j * size + 5
      const hole = rect(cx - 1.5, cy - 1.5, cx + 1.5, cy + 1.5)
      regions.push(region(`c${i}_${j}`, poly(ring, hole.slice().reverse()), parent))
      islands.push({cell: `c${i}_${j}`, ring: hole})
    } else regions.push(region(`c${i}_${j}`, poly(ring), parent))
  }
  for (let k = 0; k < islands.length; k += 2) {
    const parts = islands.slice(k, k + 2)
    regions.push(region(`i${k}`, parts.length === 2 ? {type: 'MultiPolygon', coordinates: parts.map(p => [p.ring])} : poly(parts[0].ring), parts[0].cell))
  }
  return layerOf(regions, `grid${n}`)
}

// Naive references.
const polygons = (r: import('../../src/content/types').Region) => r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates
function naiveContains(r: import('../../src/content/types').Region, [x, y]: [number, number]) {
  return polygons(r).some(polygon => {
    let inside = false
    for (const ring of polygon) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j]
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
    }
    return inside
  })
}
function naiveDepths(regions: import('../../src/content/types').Region[]) {
  const byId = new Map(regions.map((r, i: number) => [r.id, i]))
  return regions.map(r => {let d = 0, at = r; while (at.parent !== undefined && byId.has(at.parent)) {d++; at = regions[byId.get(at.parent)!]} return d})
}
function naiveBounds(r: import('../../src/content/types').Region): [number, number, number, number] | null {
  const pts = polygons(r).flat(2)
  if (!pts.length) return null
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]
}
/** The region `at` should pick from the ascending indices of the regions that contain the point. */
function naiveAt(layer: import('../../src/content/types').RegionLayer, depths: number[], containing: number[], depth?: number) {
  let best = -1
  for (const g of containing) if (depth !== undefined ? depths[g] === depth : best < 0 || depths[g] >= depths[best]) best = g
  return best < 0 ? undefined : layer.regions[best]
}

describe('region index', () => {
  const base = jitteredGrid(12, 7)
  const refined = refineRegionLayer(base, {maxSegment: 0.4, roughness: 0.3, seed: 'spatial'}).layer

  for (const [name, layer] of [['jittered grid', base], ['refined jittered grid', refined]] as const) {
    test(`${name}: allAt, at and inBox agree with naive scans`, () => {
      const before = JSON.stringify(layer)
      const index = createRegionIndex(layer)
      const depths = naiveDepths(layer.regions)
      const bounds = layer.regions.map(naiveBounds)
      expect(index.bounds).toEqual(regionLayerBounds(layer))
      for (let g = 0; g < layer.regions.length; g++) expect(index.boundsOf(g)).toEqual(bounds[g])
      const rand = rng(99)
      const vertices = layer.regions.flatMap(r => polygons(r).flat(2))
      // A naive scan visits every vertex of the layer, so the refined layer gets fewer points.
      const points = layer === refined ? 1500 : 10000
      let hits = 0, deep = 0
      for (let k = 0; k < points; k++) {
        // Random points over and around the layer, and some exact vertices (boundary cases).
        const p: [number, number] = k % 10 === 9 ? vertices[Math.floor(rand() * vertices.length)] as [number, number] : [rand() * 130 - 5, rand() * 130 - 5]
        const expected = layer.regions.map((r, g: number) => naiveContains(r, p) ? g : -1).filter(g => g >= 0)
        expect(index.allAt(p)).toEqual(expected)
        expect(index.at(p)).toBe(naiveAt(layer, depths, expected))
        const d = k % 4
        expect(index.at(p, {depth: d})).toBe(naiveAt(layer, depths, expected, d))
        if (expected.length) hits++
        if (expected.length >= 3 && depths[expected.at(-1)!] === 3) deep++
      }
      expect(hits).toBeGreaterThan(points / 2)
      expect(deep).toBeGreaterThan(points / 200)
      for (let k = 0; k < 10000; k++) {
        const x = rand() * 140 - 10, y = rand() * 140 - 10, w = rand() * (k % 3 ? 8 : 60), h = rand() * (k % 3 ? 8 : 60)
        const box: [number, number, number, number] = [x, y, x + w, y + h]
        const expected = bounds.map((b, g: number) => b && b[0] <= box[2] && b[2] >= box[0] && b[1] <= box[3] && b[3] >= box[1] ? g : -1).filter(g => g >= 0)
        expect(index.inBox(box)).toEqual(expected)
      }
      expect(index.inBox([5, 5, 1, 1])).toEqual([])
      expect(JSON.stringify(layer)).toBe(before)
    }, 120000)
  }

  test('deepest region wins, ties go to the last region, depth filters a level', () => {
    const layer = layerOf([
      region('a', poly(rect(0, 0, 10, 10))),
      region('b', poly(rect(0, 0, 10, 10))),
      region('a1', poly(rect(0, 0, 5, 5)), 'a'),
      region('h', poly(rect(0, 0, 10, 10), rect(2, 2, 8, 8))),
    ])
    const index = createRegionIndex(layer)
    expect(index.allAt([1, 1])).toEqual([0, 1, 2, 3])
    expect(index.at([1, 1])!.id).toBe('a1')
    expect(index.at([7, 7])!.id).toBe('b')
    expect(index.at([9, 9])!.id).toBe('h')
    expect(index.at([1, 1], {depth: 0})!.id).toBe('h')
    expect(index.at([5.5, 5.5], {depth: 0})!.id).toBe('b')
    expect(index.at([1, 1], {depth: 1})!.id).toBe('a1')
    expect(index.at([7, 7], {depth: 1})).toBeUndefined()
    expect(index.at([20, 20])).toBeUndefined()
    expect(index.allAt([20, 20])).toEqual([])
  })

  test('empty layers, regions without coordinates and degenerate extents', () => {
    const empty = createRegionIndex(layerOf([]))
    expect(empty.bounds).toBeNull()
    expect(empty.allAt([0, 0])).toEqual([])
    expect(empty.inBox([0, 0, 1, 1])).toEqual([])
    const layer = layerOf([region('none', {type: 'MultiPolygon', coordinates: []}), region('sq', poly(rect(0, 0, 1, 1)))])
    const index = createRegionIndex(layer)
    expect(index.boundsOf(0)).toBeNull()
    expect(index.boundsOf(5)).toBeNull()
    expect(index.boundsOf(1)).toEqual([0, 0, 1, 1])
    expect(index.inBox([-1, -1, 2, 2])).toEqual([1])
    expect(index.at([0.5, 0.5])!.id).toBe('sq')
    expect(regionBounds(layer.regions[0])).toBeNull()
    // A flat layer (all regions on one line) still answers.
    const line = createRegionIndex(layerOf([region('flat', poly([[0, 0], [5, 0], [10, 0], [0, 0]]))]))
    expect(line.inBox([4, -1, 6, 1])).toEqual([0])
    expect(line.allAt([5, 0])).toEqual([])
  })

  test('regionIndexOf caches per layer object; regionAt uses it', () => {
    const layer = jitteredGrid(4, 3)
    const index = regionIndexOf(layer)
    expect(regionIndexOf(layer)).toBe(index)
    expect(regionIndexOf({...layer})).not.toBe(index)
    expect(regionAt(layer, [5, 5])).toBe(index.at([5, 5]))
    expect(regionAt(layer, [5, 5], {depth: 1})!.id).toBe('b0_0')
  })

  test('results are deterministic across fresh indices', () => {
    const run = () => {
      const index = createRegionIndex(refined), rand = rng(5), out = []
      for (let k = 0; k < 2000; k++) {const p = [rand() * 120, rand() * 120]; out.push(index.allAt(p), index.at(p)?.id)}
      return JSON.stringify(out)
    }
    expect(run()).toBe(run())
  })
})

describe('areas', () => {
  test('planar area: squares, holes, parts, any orientation', () => {
    expect(regionArea(region('a', poly(rect(0, 0, 10, 10))))).toBe(100)
    expect(regionArea(region('a', poly(rect(0, 0, 10, 10).reverse())))).toBe(100)
    expect(regionArea(region('a', poly(rect(0, 0, 10, 10), rect(2, 2, 4, 4))))).toBe(96)
    expect(regionArea(region('a', {type: 'MultiPolygon', coordinates: [[rect(0, 0, 10, 10), rect(2, 2, 4, 4)], [rect(20, 20, 23, 22)]]}))).toBe(102)
    // An open ring (no closing duplicate) gives the same area; a hole larger than the exterior gives zero.
    expect(regionArea(region('a', poly([[0, 0], [10, 0], [10, 10], [0, 10]])))).toBe(100)
    expect(regionArea(region('a', poly(rect(0, 0, 1, 1), rect(-5, -5, 5, 5))))).toBe(0)
    expect(regionArea(region('a', {type: 'MultiPolygon', coordinates: []}))).toBe(0)
  })

  test('spherical area: an octant is a eighth of the sphere; small cells match the planar approximation', () => {
    const R = 6371008.8
    const octant = region('o', poly(close([[0, 0], [90, 0], [90, 90], [0, 90]])))
    expect(regionSphericalArea(octant, R)).toBeCloseTo(4 * Math.PI * R * R / 8, -2)
    expect(regionSphericalArea(region('o', poly(close([[0, 0], [90, 0], [90, 90], [0, 90]]).reverse())), R)).toBeCloseTo(4 * Math.PI * R * R / 8, -2)
    // A lon/lat rectangle: R² Δλ (sin φ1 − sin φ0).
    const cell = region('c', poly(rect(10, 45, 10.01, 45.01)))
    const rad = Math.PI / 180, expected = R * R * 0.01 * rad * (Math.sin(45.01 * rad) - Math.sin(45 * rad))
    expect(Math.abs(regionSphericalArea(cell, R) / expected - 1)).toBeLessThan(1e-9)
    const planar = R * R * 0.01 * rad * 0.01 * rad * Math.cos(45.005 * rad)
    expect(Math.abs(regionSphericalArea(cell, R) / planar - 1)).toBeLessThan(1e-6)
    // Holes and parts.
    const holed = region('h', poly(rect(0, 0, 10, 10), rect(2, 2, 4, 4)))
    const whole = regionSphericalArea(region('w', poly(rect(0, 0, 10, 10))), R), hole = regionSphericalArea(region('x', poly(rect(2, 2, 4, 4))), R)
    expect(regionSphericalArea(holed, R)).toBeCloseTo(whole - hole, -1)
    expect(regionSphericalArea(region('m', {type: 'MultiPolygon', coordinates: [[rect(0, 0, 10, 10)], [rect(2, 2, 4, 4)]]}), R)).toBeCloseTo(whole + hole, -1)
  })
})

describe('label points', () => {
  test('a rectangle gets its centre', () => {
    const label = regionLabelPoint(region('r', poly(rect(0, 0, 20, 10))))
    expect(label!.point[0]).toBeCloseTo(10, 0)
    expect(label!.point[1]).toBeCloseTo(5, 0)
    expect(Math.abs(label!.distance - 5)).toBeLessThanOrEqual(0.1)
  })

  test('an L lands in the thick arm; a large hole is avoided; the largest part is used', () => {
    const L = region('L', poly(close([[0, 0], [40, 0], [40, 4], [10, 4], [10, 40], [0, 40]])))
    const l = regionLabelPoint(L)
    expect(l!.point[0]).toBeGreaterThan(0)
    expect(l!.point[0]).toBeLessThan(10)
    expect(l!.point[1]).toBeGreaterThan(4)
    expect(l!.distance).toBeGreaterThan(4.5)
    const ring = region('o', poly(rect(0, 0, 100, 100), rect(20, 20, 80, 80)))
    const o = regionLabelPoint(ring)
    expect(naiveContains(ring, o!.point as [number, number])).toBe(true)
    // The pole sits in a corner, equally far from both outer sides and the hole's corner: 20√2 / (1 + √2).
    expect(Math.abs(o!.distance - 20 * Math.SQRT2 / (1 + Math.SQRT2))).toBeLessThan(0.1)
    const multi = region('m', {type: 'MultiPolygon', coordinates: [[rect(0, 0, 2, 2)], [rect(10, 10, 30, 30)]]})
    const m = regionLabelPoint(multi)
    expect(m!.point[0]).toBeGreaterThan(10)
    expect(regionLabelPoint(region('e', {type: 'MultiPolygon', coordinates: []}))).toBeNull()
    expect(regionLabelPoint(region('d', poly([[1, 1], [3, 1], [1, 1]])))).toEqual({point: [2, 1] as [number, number], distance: 0})
  })

  test('a 100000-vertex refined coastline finishes quickly with an interior point', () => {
    const n = 100000, coast = []
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI, r = 30 + 4 * Math.sin(a * 37) + 2 * Math.sin(a * 211) + 0.3 * Math.sin(a * 4999)
      coast.push([r * Math.cos(a), r * Math.sin(a) * 0.8])
    }
    // A wiggly lake near the middle, also with many vertices.
    const lake = []
    for (let i = 0; i < 5000; i++) {const a = -i / 5000 * 2 * Math.PI, r = 8 + Math.sin(a * 97); lake.push([r * Math.cos(a) - 3, r * Math.sin(a)])}
    const r = region('coast', poly(close(coast), close(lake)))
    const before = JSON.stringify(r)
    const start = performance.now()
    const label = regionLabelPoint(r)
    expect(performance.now() - start).toBeLessThan(3000)
    expect(naiveContains(r, label!.point as [number, number])).toBe(true)
    expect(label!.distance).toBeGreaterThan(3)
    expect(JSON.stringify(regionLabelPoint(r))).toBe(JSON.stringify(label))
    expect(JSON.stringify(r)).toBe(before)
  })

  test('the result is checked against the original polygon', () => {
    // A thin many-vertex hole that simplification removes: the label must not land in it.
    const hole = []
    for (let i = 0; i <= 600; i++) hole.push([40 + i / 600 * 20, 49.95])
    for (let i = 600; i >= 0; i--) hole.push([40 + i / 600 * 20, 50.05])
    const r = region('slot', poly(rect(0, 0, 100, 100), close(hole)))
    const label = regionLabelPoint(r, {precision: 1})
    expect(naiveContains(r, label!.point as [number, number])).toBe(true)
    expect(label!.distance).toBeGreaterThan(0)
  })
})

describe('layer statistics', () => {
  function plainGrid(n: number) {
    const regions = []
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regions.push(region(`r${i}_${j}`, poly(rect(i, j, i + 1, j + 1))))
    return layerOf(regions)
  }
  test('counts of a plain grid', () => {
    const layer = plainGrid(5), before = JSON.stringify(layer)
    expect(regionLayerStats(layer)).toEqual({
      regions: 25, polygons: 25, rings: 25, vertices: 100, distinctVertices: 36, distinctEdges: 60, sharedEdges: 40, bounds: [0, 0, 5, 5] as [number, number, number, number], depths: [25],
    })
    expect(JSON.stringify(layer)).toBe(before)
  })
  test('hierarchy, holes and parts', () => {
    const layer = jitteredGrid(4, 11)
    const stats = regionLayerStats(layer)
    // Three cells have holes filled by islands (one two-part region, one single).
    expect(stats.regions).toBe(1 + 4 + 16 + 2)
    expect(stats.polygons).toBe(1 + 4 + 16 + 3)
    expect(stats.rings).toBe(1 + 4 + 16 + 3 + 3)
    expect(stats.depths).toEqual([1, 4, 16, 2])
    expect(stats.distinctVertices).toBe(25 + 12)
    expect(stats.distinctEdges).toBe(40 + 12)
    // Every grid edge is in a cell and in a block or the world, or between two cells; hole edges in a cell and an island.
    expect(stats.sharedEdges).toBe(52)
    expect(stats.bounds).toEqual([0, 0, 40, 40])
    expect(JSON.stringify(regionLayerStats(layer))).toBe(JSON.stringify(stats))
    // Snapping tolerance merges near vertices.
    const near = layerOf([region('a', poly(rect(0, 0, 1, 1))), region('b', poly(rect(1 + 1e-7, 0, 2, 1)))])
    expect(regionLayerStats(near).sharedEdges).toBe(0)
    expect(regionLayerStats(near, {tolerance: 1e-6}).sharedEdges).toBe(1)
  })
})
