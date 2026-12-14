import {describe, expect, test} from 'bun:test'
import {geoIdentity, geoPath, geoTransform} from 'd3-geo'
import {clearOfClip, clippedAway, labelSpot, placeBox, planeBoxOf, planeOf} from '../../src/overlays/plane.ts'

/** A small generator, so that every run sees the same shapes and views. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
/** A closed ring round a point whose distance from it wanders between 0.4 and 1 of the radius. */
const blob = (r: () => number, x: number, y: number, radius: number, steps: number, clockwise = false) => {
  const ring = []
  for (let k = 0; k < steps; k++) {
    const a = (clockwise ? -1 : 1) * k / steps * 2 * Math.PI, d = radius * (0.4 + 0.6 * r())
    ring.push([x + d * Math.cos(a), y + d * Math.sin(a)])
  }
  ring.push(ring[0])
  return ring
}
const polygon = (...rings: number[][][]) => ({type: 'Polygon' as const, coordinates: rings})
const parts = (...polygons: number[][][][]) => ({type: 'MultiPolygon' as const, coordinates: polygons})
/** Shapes by how d3 comes to read them; `wild` ones have a label point that need not lie among their positions. */
const shapes = {
  tame: (r: () => number) => polygon(blob(r, r() * 800 - 400, r() * 800 - 400, 5 + r() * 120, 3 + Math.floor(r() * 180), r() < 0.5)),
  holed: (r: () => number) => {
    const x = r() * 800 - 400, y = r() * 800 - 400, radius = 20 + r() * 100, clockwise = r() < 0.5
    return polygon(blob(r, x, y, radius, 40, clockwise), blob(r, x, y, radius * 0.3, 12, !clockwise))
  },
  parts: (r: () => number) => {
    const clockwise = r() < 0.5
    return parts(...Array.from({length: 2 + Math.floor(r() * 3)}, () => [blob(r, r() * 1600 - 800, r() * 1600 - 800, 5 + r() * 60, 8 + Math.floor(r() * 40), clockwise)]))
  },
  // Two parts that run opposite ways: d3 takes one from the other, and the point lands beyond the larger.
  woundApart: (r: () => number) => {
    const x = r() * 400 - 200, y = r() * 400 - 200, size = 20 + r() * 40
    return parts([blob(r, x, y, size, 24, false)], [blob(r, x + 150 + r() * 100, y + r() * 60, size * (0.2 + r() * 0.75), 24, true)])
  },
  // One ring that crosses itself: two lobes that run opposite ways.
  eight: (r: () => number) => {
    const x = r() * 400 - 200, y = r() * 400 - 200, large = 30 + r() * 30, small = large * (0.2 + r() * 0.7), ring = []
    for (let k = 0; k <= 24; k++) ring.push([x - large + large * Math.cos(k / 24 * 2 * Math.PI), y + large * Math.sin(k / 24 * 2 * Math.PI)])
    for (let k = 1; k < 24; k++) ring.push([x + small - small * Math.cos(k / 24 * 2 * Math.PI), y + small * Math.sin(k / 24 * 2 * Math.PI)])
    ring.push(ring[0])
    return polygon(ring)
  },
  sliver: (r: () => number) => {
    const x = r() * 400 - 200, y = r() * 400 - 200, length = 50 + r() * 200
    return polygon([[x, y], [x + length, y + length * 0.3], [x + length / 2, y + length * 0.15 + length * 10 ** -(1 + r() * 9)], [x, y]])
  },
  tiny: (r: () => number) => polygon(blob(r, r() * 800 - 400, r() * 800 - 400, 10 ** -(1 + r() * 6), 3 + Math.floor(r() * 12))),
  unclosed: (r: () => number) => {
    const ring = blob(r, r() * 400 - 200, r() * 400 - 200, 30 + r() * 30, 9)
    ring[ring.length - 1] = [ring[0][0] + 500, ring[0][1] - 300]
    return polygon(ring)
  },
  // Coordinates far from the origin of the plane, as projected metres are.
  farOff: (r: () => number) => polygon(blob(r, 4.2e6 + r() * 1e4, -7.9e6 + r() * 1e4, 50 + r() * 500, 6 + Math.floor(r() * 60), r() < 0.5)),
  // Nothing to tell the point by: the areas cancel, or there is none.
  cancelling: (r: () => number) => {
    const ring = blob(r, 100, 100, 40, 18)
    return parts([ring], [ring.map(([x, y]) => [x + 256, y]).reverse()])
  },
  collinear: (r: () => number) => {
    const x = Math.round(r() * 400 - 200), y = Math.round(r() * 400 - 200)
    return polygon([[x, y], [x + 50, y], [x + 120, y], [x, y]])
  },
}
const wild = new Set(['woundApart', 'eight'])
const padded = (box: Float64Array<ArrayBufferLike>, by = 25) => [box[0] - by, box[1] - by, box[2] + by, box[3] + by]
/** A plane frame as hosts make them: scaled, moved, mirrored, now and then turned. */
const view = (r: () => number, geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon, reach: number) => {
  const box = planeBoxOf(geometry)
  const scale = 10 ** (r() * 6 - 2)
  const projection = geoIdentity().reflectY(r() < 0.7).scale(scale)
  if (r() < 0.15) projection.reflectX(true)
  if (r() < 0.3) projection.angle(r() * 360)
  // The middle of the shape comes to lie up to `reach` pixels from the origin.
  const middle = projection.translate([0, 0])([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])
  const far = 10 ** (r() * Math.log10(reach)), turn = r() * 2 * Math.PI
  projection.translate([far * Math.cos(turn) - middle![0], far * Math.sin(turn) - middle![1]])
  return projection
}

describe('a plane projection read off as a matrix', () => {
  test('carries every position where d3 does', () => {
    const r = rng(1)
    for (let k = 0; k < 400; k++) {
      const geometry = shapes[k % 2 ? 'tame' : 'parts'](r), projection = view(r, geometry, 1e6)
      const box = planeBoxOf(geometry), plane = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
      expect(plane).not.toBeNull()
      const at = placeBox(plane!.matrix, box)
      const [[x0, y0], [x1, y1]] = geoPath(projection).bounds(geometry)
      const slack = 1e-9 * (1 + Math.abs(x0) + Math.abs(y0) + Math.abs(x1) + Math.abs(y1))
      expect(at[0]).toBeLessThanOrEqual(x0 + slack)
      expect(at[1]).toBeLessThanOrEqual(y0 + slack)
      expect(at[2]).toBeGreaterThanOrEqual(x1 - slack)
      expect(at[3]).toBeGreaterThanOrEqual(y1 - slack)
      // And no wider than that, when the frame is not turned.
      if (!projection.angle()) expect(Math.abs(at[0] - x0) + Math.abs(at[1] - y0) + Math.abs(at[2] - x1) + Math.abs(at[3] - y1)).toBeLessThanOrEqual(4 * slack)
    }
  })

  test('says nothing of a projection that is no plane, or that clips in a way of its own', () => {
    const box = [0, 0, 100, 50]
    expect(planeOf((geoIdentity().scale(3) as import('d3-geo').GeoProjection), box)).not.toBeNull()
    expect(planeOf((geoIdentity().scale(3) as import('d3-geo').GeoProjection), null)).toBeNull()
    expect(planeOf((geoIdentity().scale(3) as import('d3-geo').GeoProjection), [0, 0, 100, 0])).toBeNull()
    // Not callable: nothing to read a matrix off.
    expect(planeOf(geoTransform({point(x, y) {this.stream.point(x * 2, y * 2)}}) as import('d3-geo').GeoProjection, box)).toBeNull()
    expect(planeOf({stream: sink => geoIdentity().stream(sink)} as import('d3-geo').GeoProjection, box)).toBeNull()
    // A clip rectangle is read; one that is inside out, or a clipping set by hand, is not trusted.
    expect(planeOf((geoIdentity().clipExtent([[10, 10], [90, 40]]) as import('d3-geo').GeoProjection), box)!.clip).toEqual([10, 10, 90, 40])
    expect(planeOf((geoIdentity().clipExtent([[90, 10], [10, 40]]) as import('d3-geo').GeoProjection), box)).toBeNull()
    expect(planeOf((geoIdentity().clipExtent([[10, 10], [Infinity, 40]]) as import('d3-geo').GeoProjection), box)).toBeNull()
    expect(planeOf((geoIdentity().postclip(stream => ({...stream, point(x, y) {stream.point(x + 400, y)}})) as import('d3-geo').GeoProjection), box)).toBeNull()
    expect(planeOf((geoIdentity().clipExtent([[10, 10], [90, 40]]).clipExtent(null) as import('d3-geo').GeoProjection), box)!.clip).toBeNull()
    // A map that bends: no plane.
    const bent = Object.assign((point: [number, number]): [number, number] => [point[0] * 2, point[1] * 2 + point[0] * point[0] * 1e-3], {stream: (sink: import('d3-geo').GeoStream) => sink})
    expect(planeOf(bent as import('d3-geo').GeoProjection, box)).toBeNull()
  })

  test('a geometry with a position that is no number is never placed', () => {
    for (const bad of [NaN, Infinity, -Infinity, undefined]) {
      const geometry = polygon([[0, 0], [10, 0], [bad!, 10], [0, 0]])
      const box = planeBoxOf(geometry)
      expect([...box].every(Number.isNaN)).toBe(true)
      const plane = planeOf((geoIdentity().clipExtent([[500, 500], [600, 600]]) as import('d3-geo').GeoProjection), [0, 0, 10, 10])
      const at = placeBox(plane!.matrix, box)
      expect(clippedAway(at, plane!.clip!)).toBe(false)
      expect(clearOfClip(at, plane!.clip!)).toBe(false)
      expect(labelSpot(plane!, at, geometry)).toBeNull()
    }
    // Nothing at all: nothing concluded either.
    for (const empty of [polygon(), parts(), parts([])]) {
      const plane = planeOf((geoIdentity().clipExtent([[500, 500], [600, 600]]) as import('d3-geo').GeoProjection), [0, 0, 10, 10])
      expect(clippedAway(placeBox(plane!.matrix, planeBoxOf(empty)), plane!.clip!)).toBe(false)
      expect(labelSpot(plane!, placeBox(plane!.matrix, planeBoxOf(empty)), empty)).toBeNull()
    }
  })
})

describe('what d3 clips away under a plane frame', () => {
  test('a box clear of the clip rectangle: d3 produces nothing, whatever the rings do', () => {
    const r = rng(2), kinds = Object.keys(shapes)
    let away = 0, kept = 0, inside = 0, unread = 0
    for (let k = 0; k < 6000; k++) {
      const name = kinds[k % kinds.length], geometry = shapes[name as keyof typeof shapes](r), projection = view(r, geometry, 3000)
      const box = planeBoxOf(geometry), free = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
      // Far from the plane's origin and enlarged a great deal, a projection no longer reads as a plane to a millionth.
      if (!free) {unread++; continue}
      // A clip rectangle somewhere near where the shape lands: beside it, across it, round it.
      const at = Array.from(placeBox(free.matrix, box)), w = at[2] - at[0] + 1, h = at[3] - at[1] + 1
      const x0 = at[0] + (r() * 6 - 3) * w, y0 = at[1] + (r() * 6 - 3) * h
      const extent = [[x0, y0], [x0 + (0.05 + r() * 4) * w, y0 + (0.05 + r() * 4) * h]]
      projection.clipExtent((extent as [[number, number], [number, number]]))
      const plane = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
      expect(plane!.clip!).toEqual([extent[0][0], extent[0][1], extent[1][0], extent[1][1]])
      const placed = placeBox(plane!.matrix, box), path = geoPath(projection)
      if (clippedAway(placed, plane!.clip!)) {
        away++
        expect(path(geometry)).toBeNull()
        expect(path.centroid(geometry).every(Number.isNaN)).toBe(true)
        expect(path.area(geometry)).toBe(0)
      } else {
        kept++
        if (clearOfClip(placed, plane!.clip!)) {
          inside++
          // Passed on as it is: the same path as without the rectangle.
          expect(path(geometry)).toBe(geoPath(projection.clipExtent(null))(geometry))
        }
      }
    }
    expect(away).toBeGreaterThan(1500)
    expect(kept).toBeGreaterThan(1000)
    expect(inside).toBeGreaterThan(100)
    expect(unread).toBeLessThan(60)
  })
})

describe('what a clip rectangle cuts under a plane frame', () => {
  test('is left to d3, which can make the whole rectangle of a ring without area', () => {
    const r = rng(6)
    const flat = {
      // A ring of two positions, and a square with a spur that runs out and back on itself.
      twoPoints: polygon([[400, 60], [430, 70], [400, 60]]),
      spur: polygon([[100, 100], [140, 100], [140, 140], [200, 140], [140, 140], [100, 140], [100, 100]]),
    }
    const extent = [[-213, -140], [427, 280]]
    for (const [name, geometry] of Object.entries(flat)) {
      let cut = 0, beyond = 0
      for (let k = 0; k < 40000; k++) {
        const projection = geoIdentity().reflectY(r() < 0.7).scale(10 ** (r() * 2 - 0.5)).translate([r() * 3000 - 1500, r() * 3000 - 1500]).clipExtent((extent as [[number, number], [number, number]]))
        const plane = planeOf((projection as import('d3-geo').GeoProjection), [0, 0, 600, 400]), box = planeBoxOf(geometry)
        const at = placeBox(plane!.matrix, box).slice()
        const [[x0, y0], [x1, y1]] = geoPath(projection).bounds(geometry)
        const outside = x0 < at[0] - 1e-6 || y0 < at[1] - 1e-6 || x1 > at[2] + 1e-6 || y1 > at[3] + 1e-6
        if (clippedAway(at, plane!.clip!) || clearOfClip(at, plane!.clip!)) {
          // Clear of the rectangle's edge, d3 draws nothing beyond the positions.
          expect(outside, name).toBe(false)
          continue
        }
        cut++
        if (!outside) continue
        beyond++
        // What comes out then is the rectangle itself.
        expect(Math.abs(x0 - extent[0][0]) + Math.abs(y0 - extent[0][1]) + Math.abs(x1 - extent[1][0]) + Math.abs(y1 - extent[1][1])).toBeLessThan(1e-6)
      }
      expect(cut, name).toBeGreaterThan(100)
      expect(beyond, name).toBeGreaterThan(0)
    }
  })
})

describe('the label point of a geometry under a plane frame, without projecting it', () => {
  const run = (seed: number, count: number, reach: number, names = Object.keys(shapes)) => {
    const r = rng(seed), stats: Record<string,{views: number; told: number; near: number; close: number; worst: number; failures: unknown[]}> = {}
    for (const name of names) stats[name] = {views: 0, told: 0, near: 0, close: 0, worst: 0, failures: []}
    for (let k = 0; k < count; k++) {
      const name = names[k % names.length], geometry = shapes[name as keyof typeof shapes](r), projection = view(r, geometry, reach), stat = stats[name]
      const box = planeBoxOf(geometry), plane = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
      if (!plane) continue
      stat.views++
      const at = placeBox(plane.matrix, box)
      // Where maps are drawn: everything within 30,000 pixels of the origin.
      const near = Math.max(Math.abs(at[0]), Math.abs(at[1]), Math.abs(at[2]), Math.abs(at[3])) < 3e4
      if (near) stat.near++
      const spot = labelSpot(plane, at, geometry)
      if (!spot) continue
      stat.told++
      const [x, y, off] = spot, [cx, cy] = geoPath(projection).centroid(geometry)
      const error = Math.max(Math.abs(cx - x), Math.abs(cy - y))
      // Close enough to be of use: a label reaches much farther than this.
      if (near && off < 2) stat.close++
      if (error / off > stat.worst) stat.worst = error / off
      if (!(error <= off) && stat.failures.length < 3) stat.failures.push({k, x, y, off, cx, cy, scale: projection.scale(), translate: projection.translate()})
    }
    return stats
  }

  test('lies where d3 puts it, within the stated bound, for every kind of ring', () => {
    const stats = run(3, 22000, 1e5)
    console.log('label point, views within 1e5 px of the origin:', JSON.stringify(Object.fromEntries(Object.entries(stats).map(([name, s]) => [name, [s.views, s.told, s.near, s.close, Number(s.worst.toPrecision(2))]]))))
    for (const [name, stat] of Object.entries(stats)) expect(stat.failures, name).toEqual([])
    // Ordinary regions are told, and closely; what cancels is never told.
    for (const name of ['tame', 'holed', 'parts', 'unclosed']) {
      expect(stats[name].told, name).toBeGreaterThan(stats[name].views * 0.97)
      expect(stats[name].near, name).toBeGreaterThan(stats[name].views * 0.5)
      expect(stats[name].close, name).toBeGreaterThan(stats[name].near * 0.97)
    }
    for (const name of wild) expect(stats[name].told, name).toBeGreaterThan(stats[name].views * 0.9)
    expect(stats.cancelling.told).toBe(0)
    expect(stats.collinear.told).toBe(0)
  })

  test('holds as far from the origin as a deep zoom goes, where the sums get rough', () => {
    const stats = run(4, 22000, 1e9)
    console.log('label point, views within 1e9 px of the origin:', JSON.stringify(Object.fromEntries(Object.entries(stats).map(([name, s]) => [name, [s.views, s.told, s.near, s.close, Number(s.worst.toPrecision(2))]]))))
    for (const [name, stat] of Object.entries(stats)) expect(stat.failures, name).toEqual([])
  })

  test('a point that does not lie among the positions is told as such', () => {
    // Twice the area on the left, once on the right, wound opposite ways: the point is the left centre mirrored out of the right one.
    const square = (x: number, y: number, half: number, clockwise: boolean) => {
      const ring = [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half], [x - half, y - half]]
      return clockwise ? ring.reverse() : ring
    }
    const geometry = parts([square(200, 200, 10 * Math.SQRT2, false)], [square(260, 200, 10, true)])
    const projection = geoIdentity().reflectY(true).scale(2).translate([30, 700])
    const box = planeBoxOf(geometry), plane = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
    const spot = labelSpot(plane!, placeBox(plane!.matrix, box), geometry)
    const [cx, cy] = geoPath(projection).centroid(geometry)
    expect(cx).toBeCloseTo(2 * 140 + 30, 6)
    expect(cy).toBeCloseTo(-2 * 200 + 700, 6)
    expect(spot![0]).toBeCloseTo(cx, 6)
    expect(spot![1]).toBeCloseTo(cy, 6)
    expect(spot![2]).toBeLessThan(0.01)
    // Left of everything the shape has.
    expect(spot![0]).toBeLessThan(placeBox(plane!.matrix, box)[0] - 50)
  })

  test('is not told for what a clip rectangle cuts, and is the same inside one', () => {
    const r = rng(5)
    let cut = 0, whole = 0
    for (let k = 0; k < 3000; k++) {
      const geometry = shapes[k % 3 ? 'tame' : 'woundApart'](r), projection = view(r, geometry, 3000)
      const box = planeBoxOf(geometry), free = planeOf((projection as import('d3-geo').GeoProjection), padded(box))
      expect(free).not.toBeNull()
      const at = Array.from(placeBox(free!.matrix, box)), w = at[2] - at[0] + 1, h = at[3] - at[1] + 1
      const round = k % 2 === 0
      const extent = round ? [[at[0] - (0.01 + r()) * w, at[1] - (0.01 + r()) * h], [at[2] + (0.01 + r()) * w, at[3] + (0.01 + r()) * h]]
        : [[at[0] + r() * w, at[1] - h], [at[2] + w, at[3] + h]]
      projection.clipExtent((extent as [[number, number], [number, number]]))
      const plane = planeOf((projection as import('d3-geo').GeoProjection), padded(box)), placed = placeBox(plane!.matrix, box)
      const spot = labelSpot(plane!, placed, geometry)
      if (!round) {
        cut++
        expect(spot).toBeNull()
        continue
      }
      if (!spot) continue
      whole++
      const [x, y, off] = spot, [cx, cy] = geoPath(projection).centroid(geometry)
      expect(Math.max(Math.abs(cx - x), Math.abs(cy - y))).toBeLessThanOrEqual(off)
    }
    expect(cut).toBe(1500)
    expect(whole).toBeGreaterThan(1300)
  })
})
