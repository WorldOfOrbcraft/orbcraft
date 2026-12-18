import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {defaultRasterCache, RasterProjectionCache, visitProjectedPixels, visitProjectedRows} from '../../src/terrain/projectedPixels'
import {projectedRows} from '../../src/terrain/projectedRows'
import type {ProjectionId} from '../../src/core/types'
import type {GeoProjection} from 'd3-geo'
import {mapCameras} from '../../src/view/mapCameras'
import {builtInViewCamera, markBuiltInView} from '../../src/projections/builtInViews'

// The row-wise inverse (0.28; Mercator and the orthographic globe since 0.29) must return the doubles that projection.invert returns, pixel for pixel.
const cameras = [
  {longitude: 20, latitude: 15, zoom: 1.2}, {longitude: 0, latitude: 0, zoom: 0.4}, {longitude: -179.99, latitude: -61, zoom: 2.3},
  {longitude: 543.25, latitude: 33.3, zoom: 0.9}, {longitude: 180, latitude: 0, zoom: 3}, {longitude: 0, latitude: 72, zoom: 1},
  {longitude: -73.5, latitude: -0.0001, zoom: 4.6}, {longitude: 77, latitude: -89, zoom: 0}, {longitude: -1e-9, latitude: 1e-9, zoom: 0.05},
]
const kinds: ProjectionId[] = ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic']

// 0.31: createProjection records what it makes (core/builtInViews), so a scan of its projection takes the row-wise
// inverse with or without a cache. A new invert function (the same arithmetic) makes it unknown: the general path.
function generalOf(projection: GeoProjection): GeoProjection {
  projection.invert = projection.invert!.bind(projection)
  return projection
}
function pixels(kind: ProjectionId, camera: typeof cameras[number], fast: boolean, size = {width: 160, height: 90}) {
  const viewport = {width: 640, height: 360}
  const frame = {camera, viewport, ...size}
  const projection = fast ? createProjection(kind, camera, viewport) : generalOf(createProjection(kind, camera, viewport))
  const out: number[] = []
  const cache = fast ? defaultRasterCache(kind) : undefined
  cache?.clear()
  visitProjectedPixels(projection, kind, frame, (offset, p) => { out.push(offset, p[0], p[1]) }, cache, fast ? 'k' + Math.random() : undefined)
  return out
}

test('the fast scan visits the pixels of the general one with the same doubles', () => {
  // Interior pixels take the row-wise inverse; pixels skipped outside the map's outline must be ones the general
  // path rejects. Odd sizes put pixel centres close to the outline.
  for (const size of [{width: 160, height: 90}, {width: 317, height: 211}]) for (const kind of kinds) for (const camera of cameras) {
    const general = pixels(kind, camera, false, size), fast = pixels(kind, camera, true, size)
    expect(fast.length).toBe(general.length)
    let differ = 0
    for (let i = 0; i < fast.length; i++) if (!Object.is(fast[i], general[i])) differ++
    expect({kind, camera, differ}).toEqual({kind, camera, differ: 0})
  }
})

test('every row on the map passes the probe on a projection made by createProjection', () => {
  for (const kind of kinds) for (const camera of cameras) {
    const viewport = {width: 640, height: 360}, projection = createProjection(kind, camera, viewport)
    const rows = projectedRows(projection, kind, camera)!
    // Rows past a pole (where d3's own Newton solve does not converge) never reach the fast path: the scan gives them no
    // interior. They may fail the probe and then keep the general path.
    let passed = 0, onMap = 0
    for (let y = 0.5; y < 360; y += 4) {
      const p = projection.invert!([321, y])
      if (!p || !(Math.abs(p[1]) < 89.99)) continue
      onMap++
      if (rows(y, 321)) passed++
    }
    expect(onMap).toBeGreaterThan(10)
    expect(passed).toBe(onMap)
  }
})

test('a projection changed after createProjection falls back row by row', () => {
  const camera = cameras[0], viewport = {width: 640, height: 360}
  const projection = createProjection('natural-earth', camera, viewport).rotate([-21, -15, 0])
  const rows = projectedRows(projection, 'natural-earth', camera)!
  expect(rows(180.5, 321)).toBeUndefined()
  // Mercator keeps its normal aspect: a latitude turned into the rotation instead of the centre misses the probe.
  const mercator = createProjection('mercator', camera, viewport)
  expect(projectedRows(mercator, 'mercator', camera)!(180.5, 321)).toBeDefined()
  expect(projectedRows(createProjection('mercator', camera, viewport).center([0, 14]), 'mercator', camera)).toBeUndefined()
  expect(projectedRows(createProjection('orthographic', camera, viewport).rotate([-20, -16, 0]), 'orthographic', camera)!(180.5, 321)).toBeUndefined()
  expect(projectedRows(createProjection('orthographic', camera, viewport).angle(10), 'orthographic', camera)).toBeUndefined()
  expect(projectedRows(createProjection('natural-earth', camera, viewport).reflectX(true), 'natural-earth', camera)).toBeUndefined()
})

test('a sweep of random cameras keeps the visits and doubles of the general scan', () => {
  let seed = 2805
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < 40; i++) {
    const camera = {longitude: random() * 720 - 360, latitude: random() * 170 - 85, zoom: random() * 5}
    const kind = kinds[i % kinds.length], size = {width: 97 + i, height: 61 + i}
    const general = pixels(kind, camera, false, size), fast = pixels(kind, camera, true, size)
    expect(fast.length).toBe(general.length)
    expect(fast.every((v, j) => Object.is(v, general[j]))).toBe(true)
  }
})

test('Mercator and the globe take the row-wise inverse inside their outline (0.29)', () => {
  // The general path calls projection.invert once per pixel; the fast path once per row (the probe) and at the edges.
  for (const [kind, camera] of [['mercator', {longitude: 30, latitude: 40, zoom: 2}], ['orthographic', {longitude: -60, latitude: 25, zoom: 1.5}],
    ['orthographic', {longitude: 0, latitude: 0, zoom: 1}], ['mercator', {longitude: 0, latitude: 0, zoom: 0.5}]] as const) {
    const viewport = {width: 640, height: 360}, frame = {camera, viewport, width: 320, height: 180}
    const projection = createProjection(kind, camera, viewport), invert = projection.invert!
    let calls = 0
    projection.invert = (p: [number, number]) => { calls++; return invert(p) }
    const cache = defaultRasterCache(kind)!
    cache.clear()
    let visited = 0
    visitProjectedPixels(projection, kind, frame, () => { visited++ }, cache, 'spy' + Math.random())
    expect(visited).toBeGreaterThan(5000)
    expect({kind, share: calls / visited < 0.12}).toEqual({kind, share: true})
  }
})

test('a pixel and its mirror image share the trigonometry and keep the doubles of invert (0.29)', () => {
  let seed = 2906, paired = 0, declined = 0
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const viewport = {width: 640, height: 360}
  for (let i = 0; i < 300; i++) {
    const kind = kinds[i % kinds.length]
    const camera = {longitude: random() * 720 - 360, latitude: (random() * 2 - 1) ** 3 * 89, zoom: random() * 4 + .2}
    const projection = createProjection(kind, camera, viewport), rows = projectedRows(projection, kind, camera)!
    const [tx] = projection.translate()
    for (let j = 0; j < 12; j++) {
      const row = rows(random() * 360, tx)
      if (!row) continue
      const x = tx - random() * 300, mirror = 2 * tx - x
      const a: [number, number] = [0, 0], b: [number, number] = [NaN, NaN], ea: [number, number] = [0, 0], eb: [number, number] = [0, 0]
      row.invert(x, ea); row.invert(mirror, eb)
      if (row.invertPair(x, mirror, a, b)) {
        paired++
        expect(Object.is(b[0], eb[0]) && Object.is(b[1], eb[1])).toBe(true)
      } else declined++
      expect(Object.is(a[0], ea[0]) && Object.is(a[1], ea[1])).toBe(true)
    }
  }
  expect(paired).toBeGreaterThan(1000)
  expect(declined).toBeLessThan(paired / 10)
})

test('rotated pseudocylinders and the globe pair most interior pixels in a scan (0.29)', () => {
  for (const kind of ['natural-earth', 'orthographic'] as ProjectionId[]) {
    const camera = {longitude: 31, latitude: 24, zoom: 1.4}, viewport = {width: 640, height: 360}
    const projection = createProjection(kind, camera, viewport)
    const cos = Math.cos, cache = defaultRasterCache(kind)!
    cache.clear()
    let trig = 0, visited = 0
    // d3 keeps its own reference to Math.cos; this counts the row-wise inverse alone.
    Math.cos = (v: number) => { trig++; return cos(v) }
    try {
      visitProjectedPixels(projection, kind, {camera, viewport, width: 320, height: 180}, () => { visited++ }, cache, 'pair' + kind)
    } finally { Math.cos = cos }
    expect(visited).toBeGreaterThan(10000)
    // Unpaired: one cosine per pixel on a turned pseudocylinder, three on the turned globe (c, φ, λ). Paired: half.
    expect(trig / visited).toBeGreaterThan(kind === 'orthographic' ? 1.3 : 0.4)
    expect(trig / visited).toBeLessThan(kind === 'orthographic' ? 1.7 : 0.6)
  }
})

// 0.30: a page that paints with its own RasterProjectionCache and no camera in the request (ochre's relief), on the
// projection its camera view made (mapCameras), takes the row-wise inverse too.
test('a projection recorded by mapCameras takes the fast scan with a page cache and no camera (0.30)', () => {
  let seed = 3001
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < 30; i++) {
    const kind = kinds[i % kinds.length], viewport = {width: 640, height: 360}, size = {width: 157 + i, height: 89 + i}
    const camera = {longitude: random() * 720 - 360, latitude: random() * 170 - 85, zoom: random() * 5}
    const general: number[] = [], fast: number[] = [], sliced: number[] = []
    visitProjectedPixels(generalOf(createProjection(kind, camera, viewport)), kind, {viewport, ...size}, (o, p) => { general.push(o, p[0], p[1]) })
    const projection = mapCameras(kind).project(camera, viewport), invert = projection.invert!
    expect(builtInViewCamera(projection, kind, viewport)).toEqual(camera)
    const page = new RasterProjectionCache()
    visitProjectedPixels(projection, kind, {viewport, ...size}, (o, p) => { fast.push(o, p[0], p[1]) }, page, 'view' + i)
    for (let y = 0; y < size.height; y += 3) visitProjectedRows(projection, kind, {viewport, ...size}, y, y + 3, (o, p) => { sliced.push(o, p[0], p[1]) })
    expect(fast.length).toBe(general.length)
    expect(sliced.length).toBe(general.length)
    expect({kind, camera, fast: fast.every((v, j) => Object.is(v, general[j])), sliced: sliced.every((v, j) => Object.is(v, general[j]))})
      .toEqual({kind, camera, fast: true, sliced: true})
    expect(projection.invert).toBe(invert)
  }
})

test('the fast scan of a recorded projection calls invert once per row, not per pixel (0.30)', () => {
  for (const kind of kinds) {
    const camera = {longitude: -60, latitude: 10, zoom: 1.6}, viewport = {width: 640, height: 360}
    // The spy goes on before the projection is recorded: a later change would make it unknown.
    const projection = createProjection(kind, camera, viewport), invert = projection.invert!
    let calls = 0
    projection.invert = (p: [number, number]) => { calls++; return invert(p) }
    markBuiltInView(projection, kind, camera, viewport)
    let visited = 0
    visitProjectedPixels(projection, kind, {viewport, width: 320, height: 180}, () => { visited++ }, new RasterProjectionCache(), 'spy')
    expect(visited).toBeGreaterThan(5000)
    expect({kind, share: calls / visited < 0.12}).toEqual({kind, share: true})
  }
})

test('a recorded projection changed afterwards, or asked for another kind or viewport, is not found (0.30)', () => {
  const camera = {longitude: 12, latitude: -30, zoom: 1.2}, viewport = {width: 640, height: 360}
  const made = () => mapCameras('orthographic').project(camera, viewport)
  expect(builtInViewCamera(made(), 'orthographic', viewport)).toEqual(camera)
  expect(builtInViewCamera(made(), 'equal-earth', viewport)).toBeUndefined()
  expect(builtInViewCamera(made(), 'orthographic', {width: 640, height: 361})).toBeUndefined()
  // 0.31: createProjection records its projection itself.
  expect(builtInViewCamera(createProjection('orthographic', camera, viewport), 'orthographic', viewport)).toEqual(camera)
  expect(builtInViewCamera(mapCameras('orthographic', {clipMargin: 8}).project(camera, viewport), 'orthographic', viewport)).toBeUndefined()
  const changes: ((p: GeoProjection) => unknown)[] = [
    p => p.angle(5), p => p.rotate([-12, 30, 1]), p => p.center([0, 1]), p => p.scale(p.scale() * 2), p => p.translate([1, 2]),
    p => p.clipExtent([[0, 0], [100, 100]]), p => p.clipAngle(80), p => p.reflectX(true), p => p.reflectY(true),
    p => p.preclip(p.preclip()), p => p.postclip(p.postclip()), p => { p.invert = p.invert!.bind(p) }, p => { p.stream = p.stream.bind(p) },
  ]
  for (const [i, change] of changes.entries()) {
    const p = made()
    change(p)
    expect({i, found: builtInViewCamera(p, 'orthographic', viewport)}).toEqual({i, found: undefined})
  }
})
