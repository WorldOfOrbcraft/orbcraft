import {geoIdentity, geoMercator, geoOrthographic, geoPath, geoStereographic, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import {viewGeometry} from '../../dist/overlays.js'
import {mercatorFrame, orthographicFrame, registerProjectionFrame} from '../../dist/orbcraft.js'
import {stereographicFrame} from '../../dist/projections.js'

// The maps here are made with d3 itself, not with createProjection: the culling knows them by the frames registered.
registerProjectionFrame(mercatorFrame, orthographicFrame, stereographicFrame)

type Position = [number, number]
type Shape = GeoPermissibleObjects
const W = 800, H = 500, RAD = Math.PI / 180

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

/** The point at a distance and bearing from another, all in degrees. */
function offset(centre: Position, bearing: number, distance: number): Position {
  const lat = centre[1] * RAD, b = bearing * RAD, d = distance * RAD
  const to = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(b))
  const lon = centre[0] * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(to))
  return [((lon / RAD + 540) % 360) - 180, to / RAD]
}

/** A coast round the globe: a line of 120,001 points that wanders between 50° south and 50° north. */
function coast(): Shape {
  const count = 120000, line: Position[] = [], r = rng(11)
  for (let i = 0; i <= count; i++) {
    const t = i / count
    line.push([-179.5 + 359 * t, 34 * Math.sin(t * 2 * Math.PI * 9) + 9 * Math.sin(t * 2 * Math.PI * 83) + 2 * Math.sin(t * 2 * Math.PI * 1201) + (r() - 0.5) * 0.004])
  }
  return {type: 'LineString', coordinates: line}
}

/** Parallels and meridians five degrees apart, with a point every tenth of a degree. */
function graticule(): Shape {
  const lines: Position[][] = []
  for (let lat = -80; lat <= 80; lat += 5) {
    const line: Position[] = []
    for (let i = 0; i <= 3590; i++) line.push([-179.5 + i / 10, lat])
    lines.push(line)
  }
  for (let lon = -180; lon < 180; lon += 5) {
    const line: Position[] = []
    for (let i = 0; i <= 1600; i++) line.push([lon, -80 + i / 10])
    lines.push(line)
  }
  return {type: 'MultiLineString', coordinates: lines}
}

/** Forty lands of 721 ring points each, wound as d3 reads an outline. */
function lands(): Shape {
  const r = rng(23), features = []
  for (let i = 0; i < 40; i++) {
    const centre: Position = [r() * 340 - 170, r() * 120 - 60], ring: Position[] = [], radius = 2 + r() * 6
    for (let k = 0; k < 720; k++) ring.push(offset(centre, k / 2, radius * (1 + 0.2 * Math.sin(k / 720 * 2 * Math.PI * 7))))
    ring.push(ring[0])
    features.push({type: 'Feature' as const, properties: {name: `land ${i}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {type: 'FeatureCollection', features}
}

function pointsOf(shape: unknown): number {
  const object = shape as {type: string; coordinates?: unknown; geometry?: unknown; geometries?: unknown[]; features?: unknown[]} | null
  if (!object) return 0
  switch (object.type) {
    case 'Feature': return pointsOf(object.geometry)
    case 'FeatureCollection': return object.features!.reduce((sum: number, feature) => sum + pointsOf(feature), 0)
    case 'GeometryCollection': return object.geometries!.reduce((sum: number, member) => sum + pointsOf(member), 0)
    case 'Point': return 1
    case 'MultiPoint': case 'LineString': return (object.coordinates as unknown[]).length
    case 'MultiLineString': case 'Polygon': return (object.coordinates as unknown[][]).reduce((sum, line) => sum + line.length, 0)
    case 'MultiPolygon': return (object.coordinates as unknown[][][]).reduce((sum, polygon) => sum + polygon.reduce((inner, ring) => inner + ring.length, 0), 0)
    default: return 0
  }
}

function surface(): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  document.body.append(canvas)
  return canvas.getContext('2d', {willReadFrequently: true})!
}
const first = surface(), second = surface()

interface Layer {shape: Shape; paint(context: CanvasRenderingContext2D): void}
type Pick = (shape: Shape) => Shape | null

/** Draws the layers as `pick` gives them and returns the number of positions d3 was given. */
function draw(context: CanvasRenderingContext2D, projection: GeoProjection, layers: Layer[], pick: Pick): number {
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.fillStyle = '#fff'
  context.fillRect(0, 0, W, H)
  const path = geoPath(projection, context)
  let points = 0
  for (const layer of layers) {
    const shape = pick(layer.shape)
    if (!shape) continue
    points += pointsOf(shape)
    context.beginPath()
    path(shape)
    layer.paint(context)
  }
  return points
}

/**
 * The pixels in which two canvases differ, those of the first that are not paper, and the most
 * that any channel of a pixel differs by, of 255.
 */
function compare(): {different: number; ink: number; most: number} {
  const a = first.getImageData(0, 0, W, H).data, b = second.getImageData(0, 0, W, H).data
  let different = 0, ink = 0, most = 0
  for (let i = 0; i < a.length; i += 4) {
    const by = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]))
    if (by) different++
    if (by > most) most = by
    if (a[i] !== 255 || a[i + 1] !== 255 || a[i + 2] !== 255) ink++
  }
  return {different, ink, most}
}

const median = (values: number[]) => values.slice().sort((a, b) => a - b)[values.length >> 1]
function time(run: () => void, times = 7): number {
  const taken: number[] = []
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    run()
    taken.push(performance.now() - start)
  }
  return median(taken)
}

const dashed = (width: number, colour: string, dash: number[]) => (context: CanvasRenderingContext2D) => {
  context.setLineDash(dash)
  context.lineWidth = width
  context.strokeStyle = colour
  context.lineJoin = 'round'
  context.stroke()
}
const filled = (colour: string) => (context: CanvasRenderingContext2D) => {
  context.setLineDash([])
  context.fillStyle = colour
  context.fill()
  context.lineWidth = 1
  context.strokeStyle = '#263'
  context.stroke()
}

const mercator = (lon: number, lat: number, zoom: number) =>
  geoMercator().rotate([-lon, 0]).center([0, lat]).scale(256 * 2 ** zoom / (2 * Math.PI)).translate([W / 2, H / 2]).clipExtent([[0, 0], [W, H]])
const globe = (lon: number, lat: number, scale: number, x = W / 2, y = H / 2) =>
  geoOrthographic().clipAngle(90).rotate([-lon, -lat]).scale(scale).translate([x, y]).clipExtent([[0, 0], [W, H]])

/**
 * A coast, a graticule and lands under views of a sphere: drawn whole on one canvas and as
 * viewGeometry gives them on another, with the pixels that differ, the positions d3 was given
 * and the time either takes.
 */
function sphere() {
  const layers: Layer[] = [
    {shape: lands(), paint: filled('#cfe3c4')},
    {shape: graticule(), paint: dashed(0.75, '#8aa', [])},
    {shape: coast(), paint: dashed(1.5, '#135', [7, 5])},
  ]
  const views: [string, GeoProjection][] = [
    ['map, close', mercator(20, 30, 6)],
    ['map, closer', mercator(-70.3, -12.2, 9)],
    ['map, far', mercator(20, 30, 2)],
    ['globe, close', globe(20, 30, 4000)],
    ['globe, whole', globe(20, 30, 240)],
    ['globe, its edge', globe(20, 30, 1500, W / 2 - 1400, H / 2)],
    ['stereographic', geoStereographic().clipAngle(120).rotate([-20, -30]).scale(2000).translate([W / 2, H / 2]).clipExtent([[0, 0], [W, H]])],
    ['globe without a clip rectangle', geoOrthographic().clipAngle(90).rotate([-20, -30]).scale(240).translate([W / 2, H / 2])],
  ]
  const whole: Pick = shape => shape
  const total = layers.reduce((sum, layer) => sum + pointsOf(layer.shape), 0)
  const out: Record<string, {given: number; different: number; most: number; ink: number; cold: number; wholeMs: number; givenMs: number}> = {}
  for (const [name, projection] of views) {
    const start = performance.now()
    const given = draw(second, projection, layers, viewGeometry(projection) as Pick)
    const cold = performance.now() - start
    draw(first, projection, layers, whole)
    const {different, ink, most} = compare()
    const wholeMs = time(() => draw(first, projection, layers, whole), 5)
    // A view is made for every frame, as a host does when its projection has moved.
    const givenMs = time(() => draw(second, projection, layers, viewGeometry(projection) as Pick))
    out[name] = {given, different, most, ink, cold, wholeMs, givenMs}
  }
  // Nothing was changed in what was given.
  const again = layers.reduce((sum, layer) => sum + pointsOf(layer.shape), 0)
  return {total, again, views: out}
}

/**
 * Borders and lanes of a flat map under a frame that shows a hundredth of it: with a clip
 * rectangle, with a view told instead, and with leave to cut long lines at that view.
 */
function plane() {
  const r = rng(5), borders: Position[][] = [], lanes: Position[][] = []
  for (let i = 0; i < 300; i++) {
    let x = r() * 20000, y = r() * 20000, heading = r() * 2 * Math.PI
    const line: Position[] = []
    for (let k = 0; k < 400; k++) {
      line.push([x, y])
      heading += (r() - 0.5) * 0.6
      x += Math.cos(heading) * 12
      y += Math.sin(heading) * 12
    }
    borders.push(line)
  }
  for (let i = 0; i < 6000; i++) {
    const x = r() * 20000, y = r() * 20000
    lanes.push([[x, y], [x + (r() - 0.5) * 600, y + (r() - 0.5) * 600]])
  }
  const shapes = {borders: {type: 'MultiLineString', coordinates: borders} as Shape, lanes: {type: 'MultiLineString', coordinates: lanes} as Shape}
  const total = pointsOf(shapes.borders) + pointsOf(shapes.lanes)
  const layersOf = (dash: number[]): Layer[] => [
    {shape: shapes.lanes, paint: dashed(1, '#779', [])},
    {shape: shapes.borders, paint: dashed(3, '#b42', dash)},
  ]
  const frame = (scale: number, x: number, y: number) => geoIdentity().reflectY(true).scale(scale).translate([x, y])
  const whole: Pick = shape => shape
  const out: Record<string, {given: number; different: number; most: number; ink: number; wholeMs: number; givenMs: number}> = {}
  const run = (name: string, projection: GeoProjection, layers: Layer[], options?: {view?: [number, number, number, number]; cut?: boolean}) => {
    const given = draw(second, projection, layers, viewGeometry(projection, options) as Pick)
    draw(first, projection, layers, whole)
    const {different, ink, most} = compare()
    const wholeMs = time(() => draw(first, projection, layers, whole), 5)
    const givenMs = time(() => draw(second, projection, layers, viewGeometry(projection, options) as Pick))
    out[name] = {given, different, most, ink, wholeMs, givenMs}
  }
  const view: [number, number, number, number] = [0, 0, W, H]
  for (const [place, x, y] of [['near', -9000, 10500], ['corner', -300, 19800]] as const) {
    // A clip rectangle: d3 ends a subpath at it anyway, so a dashed line keeps its dashes.
    run(`${place}, clip rectangle`, (frame(1, x, y).clipExtent([[0, 0], [W, H]]) as import('d3-geo').GeoProjection), layersOf([9, 6]))
    // No clip rectangle, a view: whole lines go, and those that stay keep their dashes.
    run(`${place}, view`, (frame(1, x, y) as import('d3-geo').GeoProjection), layersOf([9, 6]), {view})
    // Leave to cut long lines at the view: for a stroke without dashes.
    run(`${place}, view and cut`, (frame(1, x, y) as import('d3-geo').GeoProjection), layersOf([]), {view, cut: true})
    // Without either nothing can be left out.
    run(`${place}, neither`, (frame(1, x, y) as import('d3-geo').GeoProjection), layersOf([9, 6]))
  }
  // The whole map in the frame, with what wanders off it: all of it is drawn, and all of it is given.
  run('all of it, clip rectangle', (frame(0.015, 100, 400).clipExtent([[0, 0], [W, H]]) as import('d3-geo').GeoProjection), layersOf([9, 6]))
  return {total, views: out}
}

Object.assign(window, {viewGeometryFixture: {sphere, plane}})
document.body.dataset.ready = 'true'

declare global {interface Window {viewGeometryFixture: {sphere: typeof sphere; plane: typeof plane}}}
