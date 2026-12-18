import {expect, test} from 'bun:test'
import type {GeoProjection} from 'd3-geo'
import {createProjection, invertPoint, visiblePointProjector} from '../../src/core/projection'
import {markBuiltInView} from '../../src/core/builtInViews'
import {RasterProjectionCache, visitProjectedPixels, visitProjectedRows} from '../../src/terrain/projectedPixels'
import {projectedRowPlan, projectedRows} from '../../src/terrain/projectedRows'
import {register as registerEquidistant} from '../../src/projections/by-id/azimuthal-equidistant'
import {register as registerEqualArea} from '../../src/projections/by-id/azimuthal-equal-area'
import {register as registerStereographic} from '../../src/projections/by-id/stereographic'
import {register as registerGnomonic} from '../../src/projections/by-id/gnomonic'
import {register as registerInterrupted} from '../../src/projections/by-id/interrupted-mollweide'
import type {Camera, LonLat, ProjectionId, Viewport} from '../../src/core/types'

// 0.32: the row-wise inverse of the azimuthal maps of /projections (beside the orthographic globe) and of the
// interrupted Mollweide. `ORBCRAFT_ROWS_REPORT=1` prints the comparison with the per-pixel inverse.
registerEquidistant(); registerEqualArea(); registerStereographic(); registerGnomonic(); registerInterrupted()
const report = process.env.ORBCRAFT_ROWS_REPORT === '1'
let seed = 3201
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const kinds: ProjectionId[] = ['azimuthal-equidistant', 'azimuthal-equal-area', 'stereographic', 'gnomonic', 'orthographic', 'interrupted-mollweide']
const cameras = (): Camera[] => [
  {longitude: 0, latitude: 0, zoom: 0.3}, {longitude: 180, latitude: 0, zoom: 1}, {longitude: -73.5, latitude: 41, zoom: 1.7},
  {longitude: 20, latitude: 89.5, zoom: 2.5}, {longitude: 543.25, latitude: -89, zoom: 3.2}, {longitude: -1e-9, latitude: 1e-9, zoom: 0},
  {longitude: 10, latitude: 0, zoom: -1.5}, {longitude: 100, latitude: -30, zoom: 6},
  ...Array.from({length: 16}, () => ({longitude: random() * 720 - 360, latitude: random() * 180 - 90, zoom: random() * 5 - .5})),
]
const viewport: Viewport = {width: 640, height: 360}
// A new invert function (the same arithmetic) makes a projection unknown to core/builtInViews: the general path.
const general = (projection: GeoProjection) => { projection.invert = projection.invert!.bind(projection); return projection }
type Frame = {viewport: Viewport; width: number; height: number}
function visits(projection: GeoProjection, kind: ProjectionId, frame: Frame, how: 'plain' | 'cache' | 'slices' = 'plain') {
  const out: number[] = [], push = (o: number, p: ArrayLike<number>) => { out.push(o, p[0], p[1]) }
  if (how === 'cache') visitProjectedPixels(projection, kind, frame, push, new RasterProjectionCache(), 'k')
  else if (how === 'slices') for (let y = 0; y < frame.height; y += 4) visitProjectedRows(projection, kind, frame, y, y + 4, push)
  else visitProjectedPixels(projection, kind, frame, push)
  return out
}
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

test('every row inverter gives projection.invert\'s doubles, pixel by pixel (0.32)', () => {
  const stats: Record<string, {rows: number; pixels: number; finite: number; mismatches: number; maxError: number}> = {}
  for (const kind of kinds) {
    const s = stats[kind] = {rows: 0, pixels: 0, finite: 0, mismatches: 0, maxError: 0}
    for (const camera of cameras()) {
      const projection = createProjection(kind, camera, viewport), rows = projectedRows(projection, kind, camera)
      expect(rows).toBeDefined()
      const point: LonLat = [0, 0]
      for (let y = 0.5; y < viewport.height; y += 3) {
        // A probe the per-pixel inverse answers (the interrupted map has gaps between its lobes).
        let row
        for (let probe = viewport.width / 2, step = 0; !row && step < 40; step++, probe = (step * 16.5) % viewport.width) {
          if (projection.invert!([probe, y])) row = rows!(y, probe)
        }
        if (!row) continue
        s.rows++
        for (let x = 0.5; x < viewport.width; x += 2) {
          s.pixels++
          row.invert(x, point)
          const expected = projection.invert!([x, y])
          if (!expected) { if (Number.isFinite(point[0])) s.mismatches++; continue }
          if (!Number.isFinite(expected[0])) continue
          s.finite++
          if (!Object.is(point[0], expected[0]) || !Object.is(point[1], expected[1])) s.mismatches++
          s.maxError = Math.max(s.maxError, Math.abs(point[0] - expected[0]), Math.abs(point[1] - expected[1]))
        }
      }
    }
  }
  if (report) console.log(JSON.stringify(stats))
  for (const kind of kinds) {
    expect({kind, mismatches: stats[kind].mismatches, maxError: stats[kind].maxError}).toEqual({kind, mismatches: 0, maxError: 0})
    expect(stats[kind].finite).toBeGreaterThan(50000)
  }
})

test('the fast scan visits the pixels of the general one with the same doubles (0.32)', () => {
  for (const kind of kinds) for (const [i, camera] of cameras().entries()) {
    const frame = {viewport, ...(i % 2 ? {width: 317, height: 211} : {width: 160, height: 90})}
    const reference = visits(general(createProjection(kind, camera, viewport)), kind, frame)
    for (const how of ['plain', 'cache', 'slices'] as const) {
      expect({kind, i, how, same: same(visits(createProjection(kind, camera, viewport), kind, frame, how), reference)}).toEqual({kind, i, how, same: true})
    }
  }
})

test('the plans skip only pixels the general path rejects; the fast spans hold only pixels it accepts (0.32)', () => {
  for (const kind of kinds) {
    let fast = 0, skipped = 0
    for (const camera of cameras()) {
      const projection = createProjection(kind, camera, viewport), plan = projectedRowPlan(projection, kind, camera, viewport)!
      expect(plan).toBeDefined()
      const visible = visiblePointProjector(projection), point: LonLat = [0, 0]
      for (let y = 0.25; y < viewport.height; y += 1.5) {
        if (y < plan.top || y > plan.bottom) {
          for (let x = 0.5; x < viewport.width; x += 9) expect(invertPoint(projection, kind, [x, y], visible)).toBeNull()
          continue
        }
        const span = plan.row(y)
        if (!span) continue
        for (let x = 0.5; x < viewport.width; x += 3) {
          if (x < span.skipLo || x > span.skipHi) { skipped++; expect({kind, camera, x, y, p: invertPoint(projection, kind, [x, y], visible)}).toEqual({kind, camera, x, y, p: null}) }
          else if (x > span.fastLo && x < span.fastHi && span.invert) {
            span.invert(x, point)
            if (!Number.isFinite(point[0]) || !(Math.abs(point[1]) < 89.99)) continue
            fast++
            const p = invertPoint(projection, kind, [x, y], visible)
            expect({kind, camera, x, y, accepted: p !== null}).toEqual({kind, camera, x, y, accepted: true})
          }
        }
      }
    }
    if (report) console.log(JSON.stringify({kind, fast, skipped}))
    expect(fast).toBeGreaterThan(20000)
    expect(skipped).toBeGreaterThan(kind === 'interrupted-mollweide' || kind === 'gnomonic' ? 1000 : 10000)
  }
})

test('the scan inverts about once per row where it used to invert every pixel (0.32)', () => {
  for (const kind of kinds) {
    const camera = {longitude: 31, latitude: 24, zoom: kind === 'gnomonic' ? 2.4 : 1.4}, projection = createProjection(kind, camera, viewport), invert = projection.invert!
    let calls = 0, visited = 0
    projection.invert = (p: [number, number]) => { calls++; return invert(p) }
    markBuiltInView(projection, kind, camera, viewport)
    visitProjectedPixels(projection, kind, {viewport, width: 320, height: 180}, () => { visited++ })
    if (report) console.log(JSON.stringify({kind, visited, calls, share: calls / visited}))
    expect(visited).toBeGreaterThan(10000)
    // The interrupted map still inverts the pixels in the gaps between its lobes and beside its seams one by one.
    expect({kind, share: calls / visited < (kind === 'interrupted-mollweide' ? 0.2 : 0.12)}).toEqual({kind, share: true})
  }
})

test('with the limb or a pole in view at a high zoom, the fast scan still matches the general one (0.32)', () => {
  // The view moved so that the edge of the disc (the antipode's circle on the equidistant and equal-area maps) or the
  // north pole of the interrupted map lies 40 px above the middle, at zooms where d3's Newton solves lose pixels.
  const reach: Record<string, number> = {'azimuthal-equidistant': Math.PI - 1e-3 * Math.PI / 180, 'azimuthal-equal-area': 2 * Math.sin((Math.PI - 1e-3 * Math.PI / 180) / 2),
    stereographic: Math.tan(71 * Math.PI / 180), gnomonic: Math.tan(Math.PI / 3), orthographic: 1}
  for (const kind of kinds) for (const zoom of [5, 9, 12]) for (const camera of [{longitude: 15, latitude: 0, zoom}, {longitude: -120, latitude: 50, zoom}]) {
    const frame = {viewport, width: 160, height: 90}
    const make = () => {
      const p = createProjection(kind, camera, viewport)
      if (kind === 'interrupted-mollweide') {
        // The tip of the lobe that holds the camera's meridian.
        const [tx, ty] = p.translate(), tip = p([camera.longitude, 90])!
        p.translate([tx + viewport.width / 2 - tip[0], ty + viewport.height / 2 - 40 - tip[1]])
      } else p.translate([viewport.width / 2, viewport.height / 2 + p.scale() * reach[kind] - 40])
      // createProjection's clip rectangle is the world's bounds at the old translate: the viewport's instead.
      if (kind !== 'orthographic') p.clipExtent([[0, 0], [viewport.width, viewport.height]])
      markBuiltInView(p, kind, camera, viewport)
      return p
    }
    const reference = visits(general(make()), kind, frame)
    expect({kind, zoom, visited: reference.length > 0}).toEqual({kind, zoom, visited: true})
    for (const how of ['plain', 'slices'] as const) expect({kind, zoom, camera, how, same: same(visits(make(), kind, frame, how), reference)}).toEqual({kind, zoom, camera, how, same: true})
  }
})

test('a projection changed after createProjection keeps the general path (0.32)', () => {
  for (const kind of kinds) {
    const camera = {longitude: 12, latitude: -7, zoom: 1}, projection = createProjection(kind, camera, viewport)
    projection.angle(3)
    expect(projectedRows(projection, kind, camera)).toBeUndefined()
    const moved = createProjection(kind, camera, viewport).center([0, 5])
    const rows = projectedRows(moved, kind, camera)
    // The centre is part of what the inverse repeats: a moved centre is refused outright or fails every probe.
    if (rows) for (let y = 10.5; y < 350; y += 20) expect(rows(y, 320)).toBeUndefined()
  }
})
