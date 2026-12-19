import {expect, test} from 'bun:test'
import type {GeoProjection} from 'd3-geo'
import {geoMollweideRaw, geoSinusoidalRaw, geoBoggsRaw} from 'd3-geo-projection'
import {createProjection, invertPoint, registerProjection, visiblePointProjector} from '../../src/core/projection'
import {markBuiltInView} from '../../src/core/builtInViews'
import {RasterProjectionCache, visitProjectedPixels, visitProjectedRows} from '../../src/terrain/projectedPixels'
import {projectedRowPlan, projectedRows, REJECTED} from '../../src/terrain/projectedRows'
import {defineInterruptedProjection, type Lobes} from '../../src/projections/lobes'
import {boggsRaw, homolosineRaw, mollweideRaw, sinusoidalRaw} from '../../src/projections/raws'
import {register as registerSatellite} from '../../src/projections/by-id/satellite'
import {register as registerHomolosine} from '../../src/projections/by-id/interrupted-homolosine'
import {register as registerBoggs} from '../../src/projections/by-id/interrupted-boggs'
import {register as registerSinusoidal} from '../../src/projections/by-id/interrupted-sinusoidal'
import {register as registerMollweide} from '../../src/projections/by-id/interrupted-mollweide'
import type {Camera, LonLat, ProjectionId, Viewport} from '../../src/core/types'

// 0.33: the row-wise inverse of the satellite map and of every map cut into lobes by defineInterruptedProjection (the
// interrupted Goode homolosine, Boggs, sinusoidal and Mollweide maps, and a page's own layouts, with the library's raw
// projections, which carry rows, and with d3's, which are called per pixel). `ORBCRAFT_ROWS_REPORT=1` prints the
// comparison with the per-pixel inverse.
registerSatellite(); registerHomolosine(); registerBoggs(); registerSinusoidal(); registerMollweide()
const atlantic: Lobes = [[[[-180, 0], [-80, 90], [20, 0]], [[20, 0], [100, 90], [180, 0]]], [[[-180, 0], [-120, -90], [-60, 0]], [[-60, 0], [-10, -90], [40, 0]], [[40, 0], [110, -90], [180, 0]]]]
const custom = (id: ProjectionId, raw: Parameters<typeof defineInterruptedProjection>[0]['raw'], pseudocylindrical = true) =>
  registerProjection(defineInterruptedProjection({id, name: {en: id, zh: id}, raw, lobes: atlantic, properties: ['equal-area'], pseudocylindrical}))
custom('custom:rows-0330', mollweideRaw())
custom('custom:d3-mollweide-0330', geoMollweideRaw)
custom('custom:d3-sinusoidal-0330', geoSinusoidalRaw)
custom('custom:flat-0330', geoBoggsRaw, false)
const report = process.env.ORBCRAFT_ROWS_REPORT === '1'
let seed = 3301
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const planned: ProjectionId[] = ['satellite', 'interrupted-homolosine', 'interrupted-boggs', 'interrupted-sinusoidal', 'interrupted-mollweide',
  'custom:rows-0330', 'custom:d3-mollweide-0330', 'custom:d3-sinusoidal-0330']
// A layout not declared pseudocylindrical has a row inverter (the same doubles) but no plan.
const kinds: ProjectionId[] = [...planned, 'custom:flat-0330']
const lobed = (kind: ProjectionId) => kind !== 'satellite'
const cameras = (): Camera[] => [
  {longitude: 0, latitude: 0, zoom: 0.3}, {longitude: 180, latitude: 0, zoom: 1}, {longitude: -73.5, latitude: 41, zoom: 1.7},
  {longitude: 20, latitude: 89.5, zoom: 2.5}, {longitude: 543.25, latitude: -89, zoom: 3.2}, {longitude: -1e-9, latitude: 1e-9, zoom: 0},
  {longitude: 10, latitude: 0, zoom: -1.5}, {longitude: 100, latitude: -30, zoom: 6},
  ...Array.from({length: 12}, () => ({longitude: random() * 720 - 360, latitude: random() * 180 - 90, zoom: random() * 5 - .5})),
]
const viewport: Viewport = {width: 640, height: 360}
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

test('the library\'s raw projections give their own doubles row by row (0.33)', () => {
  for (const [name, raw] of [['sinusoidal', sinusoidalRaw()], ['mollweide', mollweideRaw()], ['homolosine', homolosineRaw()], ['boggs', boggsRaw()]] as const) {
    const rows = raw.rows()
    let mismatches = 0
    for (let y = -1.6; y <= 1.6; y += 0.0137) {
      rows.row(y)
      for (let x = -3.2; x <= 3.2; x += 0.31) {
        const p = raw.invert!(x, y)
        if (!Object.is(rows.lambda(x), p[0]) || !Object.is(rows.phi, p[1])) mismatches++
      }
    }
    for (let phi = -1.5707963267948966; phi <= 1.5707963267948966; phi += 0.0113) {
      rows.at(phi)
      for (let lambda = -6.3; lambda <= 6.3; lambda += 0.37) {
        const p = raw(lambda, phi)
        if (!Object.is(rows.x(lambda), p[0]) || !Object.is(rows.y, p[1])) mismatches++
      }
    }
    expect({name, mismatches}).toEqual({name, mismatches: 0})
  }
  // The copy of d3's Boggs is d3's, bit for bit.
  const ours = boggsRaw()
  for (let a = -3.1; a < 3.2; a += 0.173) for (let b = -1.55; b < 1.56; b += 0.0911) {
    expect(Object.is(ours(a, b)[0], geoBoggsRaw(a, b)[0]) && Object.is(ours(a, b)[1], geoBoggsRaw(a, b)[1])).toBe(true)
    const x = a * 0.9, y = b * 0.9
    expect(Object.is(ours.invert!(x, y)[0], geoBoggsRaw.invert!(x, y)[0]) && Object.is(ours.invert!(x, y)[1], geoBoggsRaw.invert!(x, y)[1])).toBe(true)
  }
})

test('every row inverter gives projection.invert\'s doubles, pixel by pixel (0.33)', () => {
  const stats: Record<string, {rows: number; finite: number; mismatches: number; maxError: number}> = {}
  for (const kind of kinds) {
    const s = stats[kind] = {rows: 0, finite: 0, mismatches: 0, maxError: 0}
    for (const camera of cameras()) {
      const projection = createProjection(kind, camera, viewport), rows = projectedRows(projection, kind, camera)
      expect({kind, defined: rows !== undefined}).toEqual({kind, defined: true})
      const point: LonLat = [0, 0]
      for (let y = 0.5; y < viewport.height; y += 3) {
        let row
        for (let probe = viewport.width / 2, step = 0; !row && step < 40; step++, probe = (step * 16.5) % viewport.width) {
          if (projection.invert!([probe, y])) row = rows!(y, probe)
        }
        if (!row) continue
        s.rows++
        for (let x = 0.5; x < viewport.width; x += 2) {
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
    expect(stats[kind].finite).toBeGreaterThan(30000)
  }
})

test('the satellite\'s mirrored pixels share their trigonometry with the same doubles (0.33)', () => {
  for (const camera of cameras()) {
    const projection = createProjection('satellite', camera, viewport), rows = projectedRows(projection, 'satellite', camera)!
    const a: LonLat = [0, 0], b: LonLat = [0, 0]
    const tx = projection.translate()[0]
    for (let y = 0.5; y < viewport.height; y += 7) {
      const row = rows(y, tx)
      if (!row) continue
      expect(row.paired).toBe(true)
      for (let d = 0.5; d < 200; d += 3) {
        if (!row.invertPair(tx - d, tx + d, a, b)) continue
        const left = projection.invert!([tx - d, y])!, right = projection.invert!([tx + d, y])!
        expect(Object.is(a[0], left[0]) && Object.is(a[1], left[1]) && Object.is(b[0], right[0]) && Object.is(b[1], right[1])).toBe(true)
      }
    }
  }
})

test('the fast scan visits the pixels of the general one with the same doubles (0.33)', () => {
  for (const kind of kinds) for (const [i, camera] of cameras().entries()) {
    const frame = {viewport, ...(i % 2 ? {width: 317, height: 211} : {width: 160, height: 90})}
    const reference = visits(general(createProjection(kind, camera, viewport)), kind, frame)
    for (const how of ['plain', 'cache', 'slices'] as const) {
      expect({kind, i, how, same: same(visits(createProjection(kind, camera, viewport), kind, frame, how), reference)}).toEqual({kind, i, how, same: true})
    }
  }
})

test('the plans skip only pixels the general path rejects; the fast spans hold only pixels it accepts (0.33)', () => {
  expect(projectedRowPlan(createProjection('custom:flat-0330', cameras()[0], viewport), 'custom:flat-0330', cameras()[0], viewport)).toBeUndefined()
  for (const kind of planned) {
    let fast = 0, skipped = 0, gaps = 0
    for (const camera of cameras()) {
      const projection = createProjection(kind, camera, viewport), plan = projectedRowPlan(projection, kind, camera, viewport)!
      expect({kind, plan: plan !== undefined}).toEqual({kind, plan: true})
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
            if (point[1] === REJECTED) { gaps++; expect({kind, camera, x, y, p: invertPoint(projection, kind, [x, y], visible)}).toEqual({kind, camera, x, y, p: null}); continue }
            if (!Number.isFinite(point[0]) || !(Math.abs(point[1]) < 89.99)) continue
            fast++
            const p = invertPoint(projection, kind, [x, y], visible)
            expect({kind, camera, x, y, accepted: p !== null}).toEqual({kind, camera, x, y, accepted: true})
          }
        }
      }
    }
    if (report) console.log(JSON.stringify({kind, fast, skipped, gaps}))
    if (lobed(kind)) expect(gaps).toBeGreaterThan(1000)
    expect(fast).toBeGreaterThan(20000)
    expect(skipped).toBeGreaterThan(1000)
  }
})

test('the scan inverts about once per row where it used to invert every pixel (0.33)', () => {
  for (const kind of planned) {
    const camera = {longitude: 31, latitude: 24, zoom: 1.4}, projection = createProjection(kind, camera, viewport), invert = projection.invert!
    let calls = 0, visited = 0
    projection.invert = (p: [number, number]) => { calls++; return invert(p) }
    markBuiltInView(projection, kind, camera, viewport)
    visitProjectedPixels(projection, kind, {viewport, width: 320, height: 180}, () => { visited++ })
    if (report) console.log(JSON.stringify({kind, visited, calls, share: calls / visited}))
    expect(visited).toBeGreaterThan(10000)
    expect({kind, share: calls / visited < (lobed(kind) ? 0.15 : 0.12)}).toEqual({kind, share: true})
  }
})

test('with the limb or a pole in view at a high zoom, the fast scan still matches the general one (0.33)', () => {
  for (const kind of planned) for (const zoom of [5, 9, 12]) for (const camera of [{longitude: 15, latitude: 0, zoom}, {longitude: -120, latitude: 50, zoom}]) {
    const frame = {viewport, width: 160, height: 90}
    const make = () => {
      const p = createProjection(kind, camera, viewport)
      if (lobed(kind)) {
        // The tip of the lobe that holds the camera's meridian.
        const [tx, ty] = p.translate(), tip = p([camera.longitude, 90])!
        p.translate([tx + viewport.width / 2 - tip[0], ty + viewport.height / 2 - 40 - tip[1]])
      } else p.translate([viewport.width / 2, viewport.height / 2 + p.scale() * Math.sin(Math.PI / 3) / (2 - Math.cos(Math.PI / 3)) - 40])
      p.clipExtent([[0, 0], [viewport.width, viewport.height]])
      markBuiltInView(p, kind, camera, viewport)
      return p
    }
    const reference = visits(general(make()), kind, frame)
    expect({kind, zoom, visited: reference.length > 0}).toEqual({kind, zoom, visited: true})
    for (const how of ['plain', 'slices'] as const) expect({kind, zoom, camera, how, same: same(visits(make(), kind, frame, how), reference)}).toEqual({kind, zoom, camera, how, same: true})
  }
})

test('a projection changed after createProjection keeps the general path (0.33)', () => {
  for (const kind of kinds) {
    const camera = {longitude: 12, latitude: -7, zoom: 1}, projection = createProjection(kind, camera, viewport)
    projection.angle(3)
    expect(projectedRows(projection, kind, camera)).toBeUndefined()
    const moved = createProjection(kind, camera, viewport).center([0, 5])
    const rows = projectedRows(moved, kind, camera)
    if (rows) for (let y = 10.5; y < 350; y += 20) expect(rows(y, 320)).toBeUndefined()
  }
  // The satellite at another distance or with a tilt is not the one the inverse repeats.
  const camera = {longitude: 12, latitude: -7, zoom: 1}
  const far = createProjection('satellite', camera, viewport) as GeoProjection & {distance(d: number): GeoProjection; tilt(t: number): GeoProjection}
  expect(projectedRows(far.distance(3), 'satellite', camera)).toBeUndefined()
  const tilted = createProjection('satellite', camera, viewport) as GeoProjection & {tilt(t: number): GeoProjection}
  expect(projectedRows(tilted.tilt(10), 'satellite', camera)).toBeUndefined()
})
