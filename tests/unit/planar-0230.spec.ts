import {describe, expect, test} from 'bun:test'
import type {Position} from 'geojson'
import {flatBox, flatRingsOf, innerPoint, pointInFlatRing, pointInFlatRings, pointInRing, pointInRings, poleOfInaccessibility, ringArea, ringArea2, ringArea2Local, segmentDistance2, signedDistance} from '../../src/geometry/planar.ts'
import {douglasPeucker, douglasPeuckerWeights, keepThirdCorner, keptPoints, maskOfWeights} from '../../src/geometry/simplify.ts'
import {linkDirectedEdges, nestRings} from '../../src/content/nestRings.ts'
import {linkEdges} from '../../src/content/repair.ts'
import {contourAreas} from '../../src/data/contours.ts'
import {readShapefile} from '../../src/data/shapefile.ts'
import {selfIntersection} from '../../src/editor/validate.ts'
import {segmentsMeet} from '../../src/editor/plane.ts'
import {arcsMeet} from '../../src/editor/sphere.ts'
import {insideRings} from '../../src/overlays/pickShape.ts'
import {simplifyCoast} from '../../src/geometry/coast.ts'
import {mapDisplayDetail} from '../../src/geometry/mapDisplayDetail.ts'

// 0.23.0 lib-planar (docs/planar-0230.md).
function random(seed: number) {
  let s = seed >>> 0
  return () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
}
/** A star-shaped ring round cx, cy (counter-clockwise), closed. */
function star(rand: () => number, n: number, cx = 0, cy = 0, r = 10): Position[] {
  const ring: Position[] = []
  for (let k = 0; k < n; k++) {const a = 2 * Math.PI * k / n, d = r * (0.4 + 0.6 * rand()); ring.push([cx + d * Math.cos(a), cy + d * Math.sin(a)])}
  ring.push([ring[0][0], ring[0][1]])
  return ring
}
const square = (c: number, half: number, ccw = true): Position[] => {
  const r: Position[] = [[c - half, c - half], [c + half, c - half], [c + half, c + half], [c - half, c + half]]
  if (!ccw) r.reverse()
  return [...r, r[0]]
}

describe('planar ring tools: one formula for every module', () => {
  test('areas match the shoelace sums the modules used, bit for bit', () => {
    const rand = random(1)
    for (let t = 0; t < 50; t++) {
      const ring = star(rand, 3 + Math.floor(rand() * 40), rand() * 1e3, rand() * 1e3)
      // content/kernel signedArea (closed ring) and editor/plane ringArea2 (wrap) summed in the same order.
      let kernel = 0
      for (let i = 0; i < ring.length - 1; i++) kernel += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
      let editor = 0
      for (let i = 0; i < ring.length; i++) {const a = ring[i], b = ring[(i + 1) % ring.length]; editor += a[0] * b[1] - b[0] * a[1]}
      expect(ringArea2(ring)).toBe(kernel)
      expect(ringArea2(ring)).toBe(editor)
      expect(ringArea(ring)).toBe(kernel / 2)
      expect(ringArea2(ring, ring.length - 1)).toBeCloseTo(kernel, 6)
      expect(ringArea2Local(ring)).toBeCloseTo(kernel, 6)
      expect(ringArea2(ring)).toBeGreaterThan(0)
      expect(ringArea2(ring.slice().reverse())).toBeLessThan(0)
    }
  })
  test('point tests agree between nested and flat rings and the old ray casts', () => {
    const rand = random(2)
    const outer = star(rand, 30), hole = star(rand, 12, 0, 0, 3).reverse(), flat = flatRingsOf([outer, hole])
    for (let t = 0; t < 2000; t++) {
      const x = rand() * 24 - 12, y = rand() * 24 - 12
      let old = false
      for (const ring of [outer, hole]) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j]
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) old = !old
      }
      expect(pointInRings([outer, hole], x, y)).toBe(old)
      expect(pointInRing(outer, x, y) !== pointInRing(hole, x, y)).toBe(old)
      const inFlat = pointInFlatRing(flat.xy, x, y, flat.start[0], flat.start[1]) !== pointInFlatRing(flat.xy, x, y, flat.start[1], flat.start[2])
      expect(inFlat).toBe(old)
      expect(insideRings([flat.xy.subarray(0, 2 * flat.start[1]), flat.xy.subarray(2 * flat.start[1])], x, y)).toBe(old)
      const d = signedDistance(flat, x, y)
      if (Math.abs(d) > 1e-9) expect(d > 0).toBe(old)
    }
  })
  test('pick and pickShape share one box per run', () => {
    const run = Float64Array.of(0, 0, 4, 0, 4, 3)
    const box = flatBox(run)
    expect(Array.from(box)).toEqual([0, 0, 4, 3])
    expect(flatBox(run)).toBe(box)
    expect(pointInFlatRings([run], 3, 1)).toBe(true)
  })
  test('segment distance: exact beside the segment, to the ends beyond them', () => {
    expect(segmentDistance2(1, 1, 0, 0, 2, 0)).toBe(1)
    expect(segmentDistance2(-3, 4, 0, 0, 2, 0)).toBe(25)
    expect(segmentDistance2(5, 4, 0, 0, 2, 0)).toBe(25)
    expect(segmentDistance2(1, 1, 0, 0, 0, 0)).toBe(2)
    // Near a long segment far from the origin the cross-product form keeps its digits.
    expect(segmentDistance2(5e7 + 0.5, 1e-3, 0, 0, 1e8, 0)).toBeCloseTo(1e-6, 15)
  })
  test('scanline inner point lies strictly inside, also in a crescent', () => {
    const crescent: Position[] = []
    for (let k = 0; k <= 40; k++) {const a = Math.PI * k / 40; crescent.push([10 * Math.cos(a), 10 * Math.sin(a)])}
    for (let k = 40; k >= 0; k--) {const a = Math.PI * k / 40; crescent.push([8 * Math.cos(a), 8 * Math.sin(a)])}
    crescent.push(crescent[0])
    const p = innerPoint(crescent)
    expect(pointInRing(crescent, p[0], p[1])).toBe(true)
  })
  test('pole of inaccessibility: within the precision of a brute-force search', () => {
    const rand = random(3)
    for (let t = 0; t < 5; t++) {
      const ring = star(rand, 24), flat = flatRingsOf([ring])
      const pole = poleOfInaccessibility(flat, 0.01)
      let best = -Infinity
      for (let x = -10; x <= 10; x += 0.05) for (let y = -10; y <= 10; y += 0.05) best = Math.max(best, signedDistance(flat, x, y))
      expect(pole.distance).toBeGreaterThan(best - 0.05)
      expect(pointInRing(ring, pole.x, pole.y)).toBe(true)
    }
  })
})

describe('ring assembly: holes at any depth', () => {
  // land ⊃ lake ⊃ island ⊃ pond ⊃ islet
  const depths = [10, 8, 6, 4, 2]
  test('nestRings: containment and orientation agree on nested squares', () => {
    const rings = depths.map((h, k) => square(0, h, k % 2 === 0))
    const byOrientation = nestRings(rings, {trust: 'orientation', order: 'input'})!
    const byContainment = nestRings(rings.map(r => r.slice().reverse()))!
    expect(byOrientation.type).toBe('MultiPolygon')
    const shape = (g: typeof byOrientation) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(p => p.map(r => Math.abs(ringArea(r))))
    expect(shape(byOrientation)).toEqual([[400, 256], [144, 64], [16]])
    expect(shape(byContainment)).toEqual([[400, 256], [144, 64], [16]])
  })
  test('orientation: an orphan hole is dropped or turned round and counted', () => {
    const orphans: unknown[] = []
    const stray = square(50, 1, false)
    expect(nestRings([square(0, 2), stray], {trust: 'orientation', onOrphan: r => orphans.push(r)})!.type).toBe('Polygon')
    const turned = nestRings([square(0, 2), stray], {trust: 'orientation', orphans: 'exterior', order: 'input'})!
    expect(turned.type === 'MultiPolygon' && ringArea2(turned.coordinates[1][0]) > 0).toBe(true)
    expect(orphans.length).toBe(1)
    // The orphan keeps its first vertex.
    expect(turned.type === 'MultiPolygon' && turned.coordinates[1][0][0]).toEqual(stray[0])
  })
  test('repair: directed edges of five nested outlines', () => {
    const edges: [Position, Position][] = []
    depths.forEach((h, k) => {const r = square(0, h, k % 2 === 0); for (let i = 0; i + 1 < r.length; i++) edges.push([r[i], r[i + 1]])})
    expect(linkDirectedEdges(edges, {closedOnly: true}).length).toBe(5)
    const g = linkEdges(edges)!
    expect(g.type).toBe('MultiPolygon')
    expect((g as GeoJSON.MultiPolygon).coordinates.map(p => p.length)).toEqual([2, 2, 1])
  })
  test('contours: concentric bands nest four deep', () => {
    const w = 301, values = new Float32Array(w * w)
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {const r = Math.hypot(i - 150, j - 150); values[j * w + i] = r < 145 ? Math.cos(r / 10) : -1}
    const [area] = contourAreas({width: w, height: w, values, bounds: [0, 0, w - 1, w - 1]}, [0])
    const polygons = area.geometry.coordinates
    // A disc and two bands round it, each band with one hole.
    expect(polygons.map(p => p.length).sort()).toEqual([1, 2, 2])
    for (const p of polygons) {
      expect(ringArea2(p[0])).toBeGreaterThan(0)
      for (const hole of p.slice(1)) {
        expect(ringArea2(hole)).toBeLessThan(0)
        const q = innerPoint(hole)
        expect(pointInRing(p[0], q[0], q[1])).toBe(true)
      }
    }
  })
  test('shapefile: five nested rings in one record', () => {
    const ring = (pts: Position[]) => pts.flatMap(([x, y]) => [x, y])
    // Shapefile exteriors turn clockwise.
    const rings = depths.map((h, k) => square(0, h, k % 2 === 1))
    const points = rings.flatMap(ring), parts = rings.map((_, k) => 5 * k)
    const body = new DataView(new ArrayBuffer(44 + 4 * parts.length + 8 * points.length))
    body.setInt32(0, 5, true); body.setInt32(36, parts.length, true); body.setInt32(40, points.length / 2, true)
    parts.forEach((p, k) => body.setInt32(44 + 4 * k, p, true))
    points.forEach((v, k) => body.setFloat64(44 + 4 * parts.length + 8 * k, v, true))
    const length = 100 + 8 + body.byteLength, shp = new DataView(new ArrayBuffer(length))
    shp.setInt32(0, 9994, false); shp.setInt32(24, length / 2, false); shp.setInt32(28, 1000, true); shp.setInt32(32, 5, true)
    shp.setInt32(100, 1, false); shp.setInt32(104, body.byteLength / 2, false)
    new Uint8Array(shp.buffer).set(new Uint8Array(body.buffer), 108)
    const file = readShapefile({shp: shp.buffer})
    const g = file.features[0].geometry as GeoJSON.MultiPolygon
    expect(g.type).toBe('MultiPolygon')
    expect(g.coordinates.map(p => p.map(r => Math.abs(ringArea(r))))).toEqual([[400, 256], [144, 64], [16]])
    expect(file.orphanHoles).toBe(0)
  })
})

describe('Douglas–Peucker: one implementation', () => {
  // The implementations 0.22.0 had (levels `thin` and coast's loop), as references.
  function oldThin(points: Position[], tolerance: number): Uint8Array {
    const keep = new Uint8Array(points.length), t2 = tolerance * tolerance
    keep[0] = keep[points.length - 1] = 1
    const stack = [0, points.length - 1]
    while (stack.length) {
      const b = stack.pop()!, a = stack.pop()!
      const ax = points[a][0], ay = points[a][1], dx = points[b][0] - ax, dy = points[b][1] - ay, len2 = dx * dx + dy * dy
      let far = -1, best = -1
      for (let k = a + 1; k < b; k++) {
        const px = points[k][0] - ax, py = points[k][1] - ay, along = px * dx + py * dy
        let d2: number
        if (len2 === 0 || along <= 0) d2 = px * px + py * py
        else if (along >= len2) {const qx = px - dx, qy = py - dy; d2 = qx * qx + qy * qy}
        else {const c = px * dy - py * dx; d2 = c * c / len2}
        if (d2 > far) {far = d2; best = k}
      }
      if (best < 0 || far <= t2) continue
      keep[best] = 1
      stack.push(a, best, best, b)
    }
    return keep
  }
  const walk = (rand: () => number, n: number): Position[] => {
    const out: Position[] = [[0, 0]]
    for (let k = 1; k < n; k++) out.push([out[k - 1][0] + rand(), out[k - 1][1] + rand() - 0.5])
    return out
  }
  test('lines: the same points as the levels implementation', () => {
    const rand = random(4)
    for (let t = 0; t < 30; t++) {
      const line = walk(rand, 50 + Math.floor(rand() * 400)), tol = 0.05 + rand()
      expect(Array.from(douglasPeucker(line, tol))).toEqual(Array.from(oldThin(line, tol)))
    }
  })
  test('weights threshold to the same mask at every tolerance', () => {
    const rand = random(5)
    for (let t = 0; t < 10; t++) {
      const line = walk(rand, 500), ring = [...star(rand, 300)]
      const wl = douglasPeuckerWeights(line), wr = douglasPeuckerWeights(ring, {ring: true, count: ring.length - 1})
      for (const tol of [0.01, 0.1, 0.3, 1, 3]) {
        expect(maskOfWeights(wl, tol)).toEqual(douglasPeucker(line, tol))
        expect(maskOfWeights(wr, tol)).toEqual(douglasPeucker(ring, tol, {ring: true, count: ring.length - 1}))
      }
    }
  })
  test('kept points stay and split the line; rings keep three corners', () => {
    const line: Position[] = [[0, 0], [1, 0.01], [2, 0], [3, 0.01], [4, 0]]
    expect(Array.from(douglasPeucker(line, 1))).toEqual([1, 0, 0, 0, 1])
    expect(Array.from(douglasPeucker(line, 1, {keep: i => i === 2}))).toEqual([1, 0, 1, 0, 1])
    const ring = star(random(6), 40)
    const mask = keepThirdCorner(ring, douglasPeucker(ring, 100, {ring: true, count: ring.length - 1}))
    expect(keptPoints(ring, mask).length).toBe(4)
  })
  test('coast and display detail keep their rules', () => {
    const line = walk(random(7), 300)
    const coast = simplifyCoast({type: 'MultiLineString', coordinates: [line]}, 0.5)
    expect(coast.coordinates[0]).toEqual(keptPoints(line, oldThin(line, 0.5)))
    // Seam vertices survive any zoom.
    const seam: Position[] = [[170, 0], [175, 0.001], [180, 0.002], [180, 1], [180, 2], [175, 2.001], [170, 2], [170, 0]]
    const out = mapDisplayDetail({type: 'Polygon', coordinates: [seam]}, 0) as GeoJSON.Polygon
    for (const p of seam) if (p[0] === 180) expect(out.coordinates[0]).toContainEqual(p)
  })
})

describe('editor self-intersection: box sweep, same answers as the full scan', () => {
  function brute(rings: Position[][], surface: 'plane' | 'sphere') {
    const meet = surface === 'plane' ? segmentsMeet : arcsMeet
    for (let r = 0; r < rings.length; r++) for (let s = r; s < rings.length; s++) {
      const a = rings[r], b = rings[s], n = a.length - 1, m = b.length - 1
      for (let i = 0; i < n; i++) for (let j = r === s ? i + 1 : 0; j < m; j++) {
        if (r === s && (j === i + 1 || (i === 0 && j === n - 1))) {
          const [p, q, t] = j === i + 1 ? [a[i], a[i + 1], a[j + 1]] : [a[j], a[0], a[1]]
          if (meet(p, p, q, t) || meet(t, t, p, q)) return [[r, i], [s, j]]
          continue
        }
        if (meet(a[i], a[i + 1], b[j], b[j + 1])) return [[r, i], [s, j]]
      }
    }
    return null
  }
  test('random rings, valid and tangled, on both surfaces', () => {
    const rand = random(8)
    let found = 0
    for (let t = 0; t < 300; t++) {
      const n = 4 + Math.floor(rand() * 30)
      const rings = [t % 3 === 0 ? (() => {const r: Position[] = []; for (let k = 0; k < n; k++) r.push([rand() * 40 - 20, rand() * 40 - 20]); r.push(r[0]); return r})() : star(rand, n, 0, 0, 20)]
      if (t % 4 === 0) rings.push(star(rand, 8, rand() * 10, rand() * 10, 4))
      for (const surface of ['plane', 'sphere'] as const) {
        const expected = brute(rings, surface)
        if (expected) found++
        expect(selfIntersection(rings, surface)).toEqual(expected as never)
      }
    }
    expect(found).toBeGreaterThan(50)
  })
  test('a touching vertex and an edge that doubles back are still found', () => {
    const bow: Position[] = [[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]
    expect(selfIntersection([bow], 'plane')).toEqual(brute([bow], 'plane') as never)
    const back: Position[] = [[0, 0], [4, 0], [2, 0], [2, 3], [0, 0]]
    expect(selfIntersection([back], 'plane')).toEqual(brute([back], 'plane') as never)
    expect(selfIntersection([back], 'sphere')).toEqual(brute([back], 'sphere') as never)
  })
})
