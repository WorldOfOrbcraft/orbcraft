import {geoConicConformal, geoEqualEarth, geoMercator, geoOrthographic, geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import {createViewRaster, featurePaths, planeFrameProjection, warmFeaturePaths} from '../../dist/overlays.js'

type Painter = CanvasRenderingContext2D
const W = 300, H = 200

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
const ring = (cx: number, cy: number, r: number, n: number, jitter: () => number, clockwise = true): [number, number][] => {
  const out: [number, number][] = []
  for (let k = 0; k < n; k++) {
    const a = (clockwise ? -1 : 1) * 2 * Math.PI * k / n, s = r * (0.7 + 0.3 * jitter())
    out.push([cx + s * Math.cos(a), Math.max(-89, Math.min(89, cy + s * Math.sin(a)))])
  }
  out.push(out[0])
  return out
}
/** Every geometry type, with lines across the antimeridian, a polygon round a pole, holes, features and collections. */
function geometries(): {name: string; object: GeoPermissibleObjects}[] {
  const r = rng(3)
  const line = (n: number, x0: number, y0: number, dx: number, dy: number) => Array.from({length: n}, (_, k) => [x0 + dx * k + r() * 2, y0 + dy * k + r() * 2] as [number, number])
  const polygon: GeoJSON.Polygon = {type: 'Polygon', coordinates: [ring(20, 30, 25, 40, r), ring(20, 30, 8, 12, r, false)]}
  const out: {name: string; object: GeoPermissibleObjects}[] = [
    {name: 'Point', object: {type: 'Point', coordinates: [10, 20]}},
    {name: 'MultiPoint', object: {type: 'MultiPoint', coordinates: Array.from({length: 40}, () => [r() * 360 - 180, r() * 160 - 80])}},
    {name: 'LineString', object: {type: 'LineString', coordinates: line(60, 150, -40, 1.5, 1.2)}},
    {name: 'MultiLineString', object: {type: 'MultiLineString', coordinates: [line(30, -60, 0, 3, 0.5), line(40, 100, 60, -4, -2), line(2, 0, 0, 0.001, 0.001)]}},
    {name: 'Polygon with a hole', object: polygon},
    {name: 'MultiPolygon', object: {type: 'MultiPolygon', coordinates: [[ring(-100, -20, 15, 30, r)], [ring(170, 10, 20, 30, r)], [ring(60, 50, 30, 50, r), ring(60, 50, 10, 20, r, false)]]}},
    {name: 'Polygon round a pole', object: {type: 'Polygon', coordinates: [Array.from({length: 73}, (_, k) => [180 - k * 5, 70 + 5 * Math.sin(k)] as [number, number])]}},
    {name: 'Feature', object: {type: 'Feature', properties: {}, geometry: polygon}},
    {name: 'FeatureCollection', object: {type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: {type: 'Point', coordinates: [-30, -10]}}, {type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: line(20, -120, -50, 5, 4)}}]}},
    {name: 'GeometryCollection', object: {type: 'GeometryCollection', geometries: [{type: 'Point', coordinates: [100, -30]}, polygon]}},
  ]
  // The last ring of the pole polygon closes it.
  const pole = out[6].object as GeoJSON.Polygon
  pole.coordinates[0][72] = pole.coordinates[0][0]
  return out as {name: string; object: GeoPermissibleObjects}[]
}
function projections(): {name: string; make: () => GeoProjection}[] {
  return [
    {name: 'orthographic', make: () => geoOrthographic().rotate([-20, -25]).scale(90).translate([W / 2, H / 2])},
    {name: 'mercator clipped', make: () => geoMercator().scale(40).translate([W / 2, H / 2]).clipExtent([[10, 10], [W - 10, H - 10]])},
    {name: 'Equal Earth', make: () => geoEqualEarth().scale(55).translate([W / 2, H / 2]).rotate([30, 0])},
    {name: 'conformal conic', make: () => geoConicConformal().parallels([30, 60]).scale(70).translate([W / 2, H * 0.7])},
    {name: 'plane frame', make: () => planeFrameProjection({extent: [-180, -90, 180, 90] as [number, number, number, number]}, [W, H], 6)},
  ]
}
function canvas(): Painter {
  const c = document.createElement('canvas')
  c.width = W * 2; c.height = H * 2
  return c.getContext('2d')!
}
const transforms: [string, (ctx: Painter) => void][] = [
  ['pixel ratio 2', ctx => ctx.setTransform(2, 0, 0, 2, 0, 0)],
  ['turned and moved', ctx => ctx.setTransform(1.7 * Math.cos(0.3), 1.7 * Math.sin(0.3), -1.7 * Math.sin(0.3), 1.7 * Math.cos(0.3), 60.25, -20.5)],
]
const same = (a: Painter, b: Painter) => {
  const x = a.getImageData(0, 0, W * 2, H * 2).data, y = b.getImageData(0, 0, W * 2, H * 2).data
  let differ = 0, inked = 0
  for (let i = 0; i < x.length; i += 4) {
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2] || x[i + 3] !== y[i + 3]) differ++
    if (x[i + 3]) inked++
  }
  return {differ, inked}
}

/** Every geometry under every projection and transform, filled, stroked and both: through d3 into the canvas, and as the kept Path2D. */
function pixels() {
  const rows: {projection: string; transform: string; geometry: string; mode: string; differ: number; inked: number}[] = []
  for (const {name: projectionName, make} of projections()) for (const [transformName, transform] of transforms) for (const {name, object} of geometries()) for (const mode of ['fill', 'stroke', 'both']) {
    for (const radius of mode === 'both' ? [4.5, 7] : [4.5]) {
      const direct = canvas(), kept = canvas()
      transform(direct); transform(kept)
      const projection = make()
      direct.beginPath()
      geoPath(projection, direct).pointRadius(radius)(object)
      if (mode !== 'stroke') {direct.fillStyle = 'rgba(40,120,200,.7)'; direct.fill()}
      if (mode !== 'fill') {direct.strokeStyle = '#d42'; direct.lineWidth = 1.3; direct.stroke()}
      // Another projection object with the same settings: the paths are found by what the projection draws.
      const path = featurePaths(make(), {pointRadius: radius})(object)
      if (mode !== 'stroke') {kept.fillStyle = 'rgba(40,120,200,.7)'; kept.fill(path)}
      if (mode !== 'fill') {kept.strokeStyle = '#d42'; kept.lineWidth = 1.3; kept.stroke(path)}
      rows.push({projection: projectionName, transform: transformName, geometry: name + (radius === 4.5 ? '' : ` r${radius}`), mode, ...same(direct, kept)})
    }
  }
  return rows
}

/** Paths are kept per object and projection, and warming builds them in slices. */
async function caching() {
  const objects = geometries().map(g => g.object)
  const projection = geoOrthographic().rotate([-20, -25]).scale(90).translate([W / 2, H / 2])
  const ready = await warmFeaturePaths(projection, objects, {budgetMs: 0})
  const first = featurePaths(projection), again = featurePaths(geoOrthographic().rotate([-20, -25]).scale(90).translate([W / 2, H / 2]))
  const keptAfterWarm = objects.every(o => first(o) === again(o))
  // Turned: new paths.
  projection.rotate([-21, -25])
  const turned = featurePaths(projection)
  const newAfterTurn = objects.every(o => turned(o) !== again(o))
  // Another point radius: new paths for points.
  const radius = featurePaths(projection, {pointRadius: 9})
  const newRadius = radius(objects[0]) !== turned(objects[0])
  // A projection changed while warming: false.
  const moving = geoMercator().scale(40).translate([W / 2, H / 2])
  const many = Array.from({length: 400}, (_, k) => ({type: 'LineString', coordinates: Array.from({length: 200}, (_, j) => [-180 + j * 1.8, -60 + k * 0.3])}) as GeoPermissibleObjects)
  const warming = warmFeaturePaths(moving, many, {budgetMs: 1})
  await new Promise(resolve => setTimeout(resolve, 0))
  moving.translate([W / 2 + 1, H / 2])
  const interrupted = await warming
  // Aborted: rejects.
  const abort = new AbortController()
  const aborting = warmFeaturePaths(geoMercator(), many, {budgetMs: 0, signal: abort.signal})
  abort.abort(new Error('stop'))
  const aborted = await aborting.then(() => 'resolved', (error: Error) => error.message)
  // Clipped away entirely: an empty path, which draws nothing.
  const far = featurePaths(geoOrthographic().rotate([0, 0]).scale(90).translate([W / 2, H / 2]))({type: 'Polygon', coordinates: [ring(180, 0, 10, 20, rng(1))]})
  const ctx = canvas(); ctx.fillStyle = '#000'; ctx.fill(far); ctx.stroke(far)
  const empty = same(ctx, canvas()).differ === 0
  return {ready, keptAfterWarm, newAfterTurn, newRadius, interrupted, aborted, empty}
}

/** `createViewRaster().prepare` paints the bitmap `draw` would, without a canvas; `draw` then puts it on unchanged. */
function prepare() {
  const projection = geoOrthographic().rotate([-20, -25]).scale(90).translate([W / 2, H / 2])
  const objects = geometries().map(g => g.object)
  let paints = 0
  const paint = (target: Painter | OffscreenCanvasRenderingContext2D) => {
    paints++
    const path = geoPath(projection, target as Painter)
    for (const object of objects) {target.beginPath(); path(object); target.fillStyle = 'rgba(40,120,200,.7)'; target.fill(); target.strokeStyle = '#d42'; target.stroke()}
  }
  const results: Record<string, unknown> = {}
  for (const [name, transform] of transforms) {
    const fresh = canvas(); transform(fresh)
    const plain = createViewRaster()
    plain.draw(fresh, projection, paint, {key: 'k'})
    const raster = createViewRaster(), m = (() => {const c = canvas(); transform(c); return c.getTransform()})()
    paints = 0
    const prepared = raster.prepare(projection, paint, {key: 'k', width: W * 2, height: H * 2, transform: m})
    const preparedAgain = raster.prepare(projection, paint, {key: 'k', width: W * 2, height: H * 2, transform: m})
    const paintsBefore = paints
    const shown = canvas(); transform(shown)
    const drawn = raster.draw(shown, projection, paint, {key: 'k'})
    // Another key or size paints again.
    const otherKey = raster.prepare(projection, paint, {key: 'other', width: W * 2, height: H * 2, transform: m})
    const otherSize = raster.prepare(projection, paint, {key: 'other', width: W, height: H, transform: m})
    results[name] = {prepared, preparedAgain, paintsBefore, drawn, paintsAfter: paints, otherKey, otherSize, ...same(fresh, shown)}
  }
  // No transform given: the identity.
  const raster = createViewRaster(), shown = canvas()
  raster.prepare(projection, paint, {key: 1, width: W * 2, height: H * 2})
  results.identity = raster.draw(shown, projection, paint, {key: 1})
  return results
}

declare global {interface Window {featurePathsFixture: {pixels: typeof pixels; caching: typeof caching; prepare: typeof prepare}}}
window.featurePathsFixture = {pixels, caching, prepare}
document.body.dataset.ready = 'true'
