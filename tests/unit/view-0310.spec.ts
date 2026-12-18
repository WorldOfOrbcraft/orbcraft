import {expect, test} from 'bun:test'
import {geoPath, type GeoProjection} from 'd3-geo'
import {createProjection, invertPoint, visiblePointProjector} from '../../src/core/projection'
import {builtInViewCamera, markBuiltInView} from '../../src/core/builtInViews'
import {builtInViewCamera as fromProjections} from '../../src/projections/builtInViews'
import {RasterProjectionCache, visitProjectedPixels, visitProjectedRows} from '../../src/terrain/projectedPixels'
import {projectedRowPlan, projectedRows} from '../../src/terrain/projectedRows'
import {register as registerMollweide} from '../../src/projections/by-id/mollweide'
import {mapCameras} from '../../src/view/mapCameras'
import type {Camera, ProjectionId, Viewport} from '../../src/core/types'

registerMollweide()
let seed = 3101
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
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

// 1. The precision sets how finely d3 resamples lines; the raster inverse never meets it.
test('a precision set after createProjection keeps the projection known and the raster to the bit (0.31)', () => {
  const kinds: ProjectionId[] = ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic', 'mollweide']
  for (let i = 0; i < 24; i++) {
    const kind = kinds[i % kinds.length], viewport = {width: 640, height: 360}, frame = {viewport, width: 131 + i, height: 77 + i}
    const camera = {longitude: random() * 720 - 360, latitude: random() * 170 - 85, zoom: random() * 4}
    const precision = [0.7, 0, 3, 0.05][i % 4]
    // Evo's view: `.precision(0.7)` on the projection the camera made.
    const evo = createProjection(kind, camera, viewport).precision(precision)
    expect(builtInViewCamera(evo, kind, viewport)).toEqual(camera)
    const reference = visits(general(createProjection(kind, camera, viewport)), kind, frame)
    // The general path itself does not depend on the precision either.
    expect(same(visits(general(createProjection(kind, camera, viewport).precision(precision)), kind, frame), reference)).toBe(true)
    for (const how of ['plain', 'cache', 'slices'] as const) expect({kind, how, same: same(visits(evo, kind, frame, how), reference)}).toEqual({kind, how, same: true})
  }
})

test('the precision is the only setting left out: it still changes vector paths, and every other change is refused (0.31)', () => {
  const camera = {longitude: 40, latitude: 20, zoom: 1}, viewport = {width: 640, height: 360}
  // Counterexample to "the precision changes nothing": a long line resamples differently.
  const line = {type: 'LineString' as const, coordinates: [[-170, 10], [170, 60]]}
  const fine = geoPath(createProjection('natural-earth', camera, viewport).precision(0.1))(line)!
  const coarse = geoPath(createProjection('natural-earth', camera, viewport).precision(5))(line)!
  expect(fine).not.toBe(coarse)
  // A precision on top of any other change is still refused.
  const changes: ((p: GeoProjection) => unknown)[] = [
    p => p.angle(5), p => p.rotate([-40, -21, 0]), p => p.center([0, 1]), p => p.scale(p.scale() * 2), p => p.translate([1, 2]),
    p => p.clipExtent([[0, 0], [100, 100]]), p => p.clipAngle(80), p => p.reflectX(true), p => p.reflectY(true),
    p => p.preclip(p.preclip()), p => p.postclip(p.postclip()), p => { p.invert = p.invert!.bind(p) }, p => { p.stream = p.stream.bind(p) },
  ]
  for (const [i, change] of changes.entries()) {
    const p = createProjection('natural-earth', camera, viewport).precision(0.7)
    change(p)
    expect({i, found: builtInViewCamera(p, 'natural-earth', viewport)}).toEqual({i, found: undefined})
  }
  // The 0.30 path still exports the record.
  expect(fromProjections(createProjection('mercator', camera, viewport).precision(0.7), 'mercator', viewport)).toEqual(camera)
})

// 2. createProjection records what it makes, so PlanetCanvas and agent/map (which call it directly) find their camera.
test('createProjection records its projection; a widened clip and a composite are not recorded (0.31)', () => {
  const camera = {longitude: -120, latitude: 33, zoom: 2.2, bearing: 15} as Camera, viewport = {width: 800, height: 500}
  for (const kind of ['equal-earth', 'mercator', 'orthographic', 'mollweide'] as ProjectionId[]) {
    const projection = createProjection(kind, camera, viewport)
    expect(builtInViewCamera(projection, kind, viewport)).toEqual({longitude: -120, latitude: 33, zoom: 2.2})
    // A direct caller with no camera in the request and no cache takes the row-wise inverse: invert once per row.
    const spied = createProjection(kind, camera, viewport), invert = spied.invert!
    let calls = 0
    spied.invert = (p: [number, number]) => { calls++; return invert(p) }
    markBuiltInView(spied, kind, camera, viewport)
    let visited = 0
    visitProjectedPixels(spied, kind, {viewport, width: 400, height: 250}, () => { visited++ })
    expect(visited).toBeGreaterThan(5000)
    expect({kind, share: calls / visited < 0.12}).toEqual({kind, share: true})
  }
  expect(builtInViewCamera(mapCameras('mercator', {clipMargin: 4}).project(camera, viewport), 'mercator', viewport)).toBeUndefined()
  // An object without d3's getters (a composite of several projections) is left alone.
  const composite = Object.assign(((p: [number, number]) => p) as unknown as GeoProjection, {translate: () => [0, 0]})
  expect(() => markBuiltInView(composite, 'mercator', camera, viewport)).not.toThrow()
  expect(builtInViewCamera(composite, 'mercator', viewport)).toBeUndefined()
})

// 3. Mollweide's row-wise inverse.
const mollweideCameras = (): Camera[] => [
  {longitude: 0, latitude: 0, zoom: 0.3}, {longitude: 180, latitude: 0, zoom: 1}, {longitude: -73.5, latitude: 41, zoom: 1.7},
  {longitude: 20, latitude: 89.5, zoom: 2.5}, {longitude: 543.25, latitude: -89, zoom: 3.2}, {longitude: -1e-9, latitude: 1e-9, zoom: 0},
  // Near a pole of the unrotated map at a high zoom, where d3's forward Newton solve is no longer exact.
  {longitude: 10, latitude: 0, zoom: 9}, {longitude: 0, latitude: 0, zoom: 12}, {longitude: 0, latitude: 0, zoom: -1.5},
  ...Array.from({length: 30}, () => ({longitude: random() * 720 - 360, latitude: random() * 180 - 90, zoom: random() * 6 - .5})),
]
test('Mollweide: the fast scan visits the pixels of the general one with the same doubles (0.31)', () => {
  for (const [i, camera] of mollweideCameras().entries()) for (const size of [{width: 160, height: 90}, {width: 317, height: 211}]) {
    const viewport = {width: 640, height: 360}, frame = {viewport, ...size}
    // A pole of the unrotated map in view at a high zoom: move the view onto it.
    const p0 = createProjection('mollweide', camera, viewport)
    if (i === 6 || i === 7) p0.translate([viewport.width / 2, viewport.height / 2 + p0.scale() * Math.SQRT2 - (i === 6 ? 40 : 200)])
    const make = () => {
      const p = createProjection('mollweide', camera, viewport)
      if (i === 6 || i === 7) { p.translate(p0.translate()); markBuiltInView(p, 'mollweide', camera, viewport) }
      return p
    }
    const reference = visits(general(make()), 'mollweide', frame)
    for (const how of ['plain', 'cache', 'slices'] as const) expect({i, camera, how, same: same(visits(make(), 'mollweide', frame, how), reference)}).toEqual({i, camera, how, same: true})
  }
})

test('Mollweide: the plan skips only pixels the general path rejects and keeps the caps general (0.31)', () => {
  let rows = 0, capRows = 0, skipped = 0
  for (const camera of mollweideCameras()) {
    const viewport = {width: 640, height: 360}, projection = createProjection('mollweide', camera, viewport)
    const plan = projectedRowPlan(projection, 'mollweide', camera, viewport)!
    expect(plan).toBeDefined()
    const visible = visiblePointProjector(projection), k = projection.scale(), ty = projection.translate()[1]
    for (let y = 0.25; y < 360; y += 0.5) {
      if (y < plan.top || y > plan.bottom) {
        for (let x = 0.5; x < 640; x += 7) expect(invertPoint(projection, 'mollweide', [x, y], visible)).toBeNull()
        continue
      }
      const span = plan.row(y)
      const theta = Math.asin(Math.max(-1, Math.min(1, (ty - y) / k / Math.SQRT2)))
      if (!span) { if (Math.cos(theta) < 0.08) capRows++; continue }
      rows++
      expect(Math.cos(theta)).toBeGreaterThanOrEqual(0.08)
      for (let x = 0.5; x < 640; x += 3) {
        if (x < span.skipLo || x > span.skipHi) { skipped++; expect(invertPoint(projection, 'mollweide', [x, y], visible)).toBeNull() }
        else if (x > span.fastLo && x < span.fastHi) {
          const p = invertPoint(projection, 'mollweide', [x, y], visible), q = projection.invert!([x, y])!
          if (Math.abs(q[1]) < 89.99) expect(p).not.toBeNull()
        }
      }
    }
  }
  expect(rows).toBeGreaterThan(5000)
  expect(capRows).toBeGreaterThan(10)
  expect(skipped).toBeGreaterThan(10000)
})

test('Mollweide: every row on the map passes the probe, and the scan inverts once per row (0.31)', () => {
  const viewport = {width: 640, height: 360}
  for (const camera of mollweideCameras().slice(0, 12)) {
    const projection = createProjection('mollweide', camera, viewport), rows = projectedRows(projection, 'mollweide', camera)!
    const plan = projectedRowPlan(projection, 'mollweide', camera, viewport)!
    for (let y = 0.5; y < 360; y += 4) if (plan.row(y)) expect(rows(y, projection.translate()[0])).toBeDefined()
  }
  const camera = {longitude: 31, latitude: 24, zoom: 1.4}, projection = createProjection('mollweide', camera, viewport), invert = projection.invert!
  let calls = 0, visited = 0
  projection.invert = (p: [number, number]) => { calls++; return invert(p) }
  markBuiltInView(projection, 'mollweide', camera, viewport)
  visitProjectedPixels(projection, 'mollweide', {viewport, width: 320, height: 180}, () => { visited++ })
  expect(visited).toBeGreaterThan(20000)
  expect(calls / visited).toBeLessThan(0.12)
})
