import {geoIdentity, geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import type {MultiPolygon, Polygon, Position} from 'geojson'
import type {Region, RegionLayer, WorldFrame} from '../content/types'
import {timeSlicer, type SliceOptions} from '../data/slices'
import {detailLevelFor, rankRegionTopology, type DetailLevels} from '../content/simplify'
import {regionIndexOf, regionLabelPoint} from '../content/spatial'
import {buildRegionTopology, regionDepths, topologyGeometry, type RegionInfo, type RegionTopology, type TopologyRegion} from '../content/topology'
import {capInView, capOfLine, capOfPolygons, capState, seamHeld, sphereView, thinFramed, thinPolygons, unitsOf, type Cap, type SphereView} from './caps'
import {affineOf, clearOfClip, clipExtentOf, clippedAway, labelSpot, placeBox, planeBoxOf, planeOf, trustOf, type Matrix, type Plane} from './plane'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * A d3 projection for a plane frame: x east, y north, fitted to the frame extent. Sphere frames
 * keep using the map projections from the core; this one makes flat maps and galaxies drawable
 * with the same overlay functions.
 */
export function planeFrameProjection(frame: Pick<WorldFrame, 'extent'>, size: [number, number], padding = 0): GeoProjection {
  const [w, s, e, n] = frame.extent ?? [0, 0, 1, 1]
  const outline = {type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]]} as GeoPermissibleObjects
  return geoIdentity().reflectY(true).fitExtent([[padding, padding], [size[0] - padding, size[1] - padding]], outline) as unknown as GeoProjection
}

export interface RegionStyle {
  /** Fill colour of a region. Undefined uses the default for its kind; null leaves it unfilled. */
  fill?: (region: Region) => string | null | undefined
  stroke?: string
  /** Width of the outlines. Default 0.8; zero draws none. */
  strokeWidth?: number
  fillOpacity?: number
  selected?: string | null
  hovered?: string | null
  /** Draw only regions at this depth of the parent hierarchy (0 = top level). */
  depth?: number
  label?: (region: Region) => string | null
  font?: string
  labelColor?: string
  /**
   * Build the path of every region, also of those that lie wholly outside the canvas. Under a
   * plane frame `drawRegions` leaves those out; set this when the returned paths are meant for
   * another canvas than the one drawn on.
   */
  unculled?: boolean
}

const SETTINGS = ['scale', 'translate', 'rotate', 'center', 'angle', 'parallels', 'precision', 'clipAngle', 'clipExtent', 'reflectX', 'reflectY'] as const
/**
 * Identifies how a projection draws an area right now: its settings and where it puts some
 * points of the area. A projection that was moved, turned or zoomed gets another key; another
 * projection object that draws the same gets the same key, so a projection made anew for every
 * frame still finds its paths.
 */
function projectionKey(projection: GeoProjection, box: readonly number[] | null): string {
  let key = ''
  const settings = projection as unknown as Record<string, unknown>
  for (const name of SETTINGS) {
    const get = settings[name]
    if (typeof get === 'function') key += `|${JSON.stringify((get as () => unknown).call(projection))}`
  }
  if (box && typeof projection === 'function') {
    const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0
    for (const point of [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [x0 + w / 2, y0 + h / 2], [x0 + w / 3, y0 + h * 0.8], [x0 + w * 0.9, y0 + h * 0.15]] as [number, number][]) {
      const pixel = projection(point)
      key += pixel ? `|${pixel[0]},${pixel[1]}` : '|-'
    }
  }
  return key
}
/** True for projections of a sphere: d3 draws their edges as great-circle arcs and reads polygons by their winding. */
const isSpherical = (projection: GeoProjection): boolean => typeof (projection as unknown as {rotate?: unknown}).rotate === 'function'
/** The canvas rectangle in the context's current coordinates, or null when its transform cannot be inverted. */
function viewOf(ctx: Painter): [number, number, number, number] | null {
  const m = ctx.getTransform(), det = m.a * m.d - m.b * m.c
  if (!det || !Number.isFinite(det)) return null
  const {width, height} = ctx.canvas
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [px, py] of [[0, 0], [width, 0], [0, height], [width, height]]) {
    const x = (m.d * (px - m.e) - m.c * (py - m.f)) / det, y = (m.a * (py - m.f) - m.b * (px - m.e)) / det
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}

/** Twice the planar area of a ring, closed or open: positive when it runs counter-clockwise with north up. */
function ringTurn(ring: readonly Position[]): number {
  let sum = 0
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[i + 1 === n ? 0 : i + 1]
    sum += p[0] * q[1] - q[0] * p[1]
  }
  return sum
}
/**
 * The geometry wound the way d3 reads polygons on a sphere (outlines clockwise, holes
 * counter-clockwise), so that each polygon is the area inside its outline and not the rest of
 * the globe. Regions are areas of the frame's own plane, so the planar turn decides. Returns
 * the input when it is wound that way already; the input is never changed.
 */
function woundForSphere<G extends Polygon | MultiPolygon>(geometry: G): G {
  const wind = (polygon: Position[][]): Position[][] => {
    let out: Position[][] | null = null
    for (let h = 0; h < polygon.length; h++) {
      const turn = ringTurn(polygon[h])
      if (h === 0 ? turn > 0 : turn < 0) (out ??= polygon.slice())[h] = polygon[h].slice().reverse()
    }
    return out ?? polygon
  }
  if (geometry.type === 'Polygon') {
    const rings = wind(geometry.coordinates)
    return rings === geometry.coordinates ? geometry : {...geometry, coordinates: rings}
  }
  let changed = false
  const polygons = (geometry as MultiPolygon).coordinates.map(polygon => {
    const rings = wind(polygon)
    if (rings !== polygon) changed = true
    return rings
  })
  return changed ? {...geometry, coordinates: polygons} : geometry
}

/** Depth as `drawRegions` has always counted it: parent links followed at most 64 times, an unknown parent counted. */
function parentDepths(regions: readonly Region[]): Int32Array {
  const byId = new Map<string, number>()
  for (let i = 0; i < regions.length; i++) if (!byId.has(regions[i].id)) byId.set(regions[i].id, i)
  const out = new Int32Array(regions.length)
  for (let i = 0; i < regions.length; i++) {
    let d = 0
    for (let at: Region | undefined = regions[i]; at?.parent && d < 64; d++) {
      const parent = byId.get(at.parent)
      at = parent === undefined ? undefined : regions[parent]
    }
    out[i] = d
  }
  return out
}
/** What is kept of a geometry for drawing it on a sphere. */
interface SphereShape {
  /** The geometry wound as d3 reads polygons on a sphere. */
  wound: Polygon | MultiPolygon
  /** A cap of the sphere that holds it as d3 draws it, or null when there is none to vouch for. */
  cap: Cap | null
  /** The number of its ring points. */
  points: number
  /** Its ring points as unit vectors, from the first view that has to look at them. */
  units?: Float64Array[][]
}
const sphereShapes = new WeakMap<Polygon | MultiPolygon, SphereShape>()
/** The wound copy and the cap of a geometry; kept per geometry object. */
function sphereShapeOf(geometry: Polygon | MultiPolygon): SphereShape {
  let shape = sphereShapes.get(geometry)
  if (!shape) {
    const wound = woundForSphere(geometry)
    const polygons = wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates
    let points = 0
    for (const polygon of polygons) for (const ring of polygon) points += ring.length
    sphereShapes.set(geometry, shape = {wound, cap: capOfPolygons(polygons), points})
  }
  return shape
}
/** The ring points of a shape as unit vectors, as d3 reads rings: without the point that closes each. */
function sphereUnits(shape: SphereShape): Float64Array[][] {
  const wound = shape.wound
  return shape.units ??= (wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates).map(polygon => polygon.map(ring => unitsOf(ring, true)))
}
/** False when nothing of a shape is drawn under a view of a sphere, as far as its cap and its rings at the cut of the map tell. */
function sphereSeen(shape: SphereShape, view: SphereView): boolean {
  if (!shape.cap) return true
  const state = capState(view, shape.cap)
  return state === 3 ? !seamHeld(view, shape.cap, sphereUnits(shape)) : state !== 0
}
/** A geometry of fewer ring points is given to d3 as it is: there is too little to leave out. */
const THIN_FROM = 64
/**
 * What d3 is given of a geometry under a view of a sphere, for the picture d3 would draw of all
 * of it: null when nothing of it is drawn, and otherwise the geometry wound for d3, without the
 * runs of ring points that lie beyond one side of the view where the view allows that (see
 * `thinPolygons`). A view of null leaves nothing out.
 */
function sphereGeometry(geometry: Polygon | MultiPolygon, view: SphereView | null): Polygon | MultiPolygon | null {
  const shape = sphereShapeOf(geometry)
  if (!view || !shape.cap) return shape.wound
  const state = capState(view, shape.cap)
  if (state === 0) return null
  if (state === 3) return seamHeld(view, shape.cap, sphereUnits(shape)) ? null : shape.wound
  if (state === 1 || shape.points < THIN_FROM) return shape.wound
  const wound = shape.wound, polygons = wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates
  const left = state === 4 ? thinFramed(polygons, sphereUnits(shape), view.frame!) : thinPolygons(polygons, sphereUnits(shape), view.sides!)
  return left === polygons ? wound : left ? {type: 'MultiPolygon', coordinates: left as Position[][][]} : null
}
/** The path of every region that the projection itself cuts away, and where its label goes. */
let nothing: Path2D | undefined
const NOWHERE: [number, number] = [NaN, NaN]
/**
 * The path of a region that lies outside the canvas being drawn under a plane frame. Unlike
 * `nothing` it is not what the projection would produce, so a region that has it is judged
 * again by every draw and gets its path once a canvas shows it.
 */
let unseen: Path2D | undefined

/** Compositing that paints all of the canvas outside a shape too: leaving a shape out would show. */
const PAINTS_OUTSIDE = new Set(['copy', 'source-in', 'source-out', 'destination-in', 'destination-atop'])

let fontLoads = 0, fontsWatched = false
/** Changes whenever text may have come to measure differently: a font face was added, removed or loaded. */
function fontsNow(): string {
  const scope = globalThis as unknown as {document?: {fonts?: FontFaceSet}; fonts?: FontFaceSet}
  const fonts = scope.document?.fonts ?? scope.fonts
  if (!fonts || typeof fonts.forEach !== 'function') return ''
  if (!fontsWatched) {
    fontsWatched = true
    fonts.addEventListener?.('loadingdone', () => {fontLoads++})
  }
  let loaded = 0
  fonts.forEach(face => {if (face.status === 'loaded') loaded++})
  return `${fonts.size},${loaded},${fontLoads}`
}
/**
 * The canvas as a plane frame's regions meet it: the rectangle a shape must reach to leave a
 * mark (the canvas grown by what a stroke adds), and the one a label must reach.
 */
interface CanvasWindow {
  x0: number; y0: number; x1: number; y1: number
  lx0: number; ly0: number; lx1: number; ly1: number
  label: ((region: Region) => string | null) | undefined
  /** The context to measure labels with, when it can; and what its text measures by. */
  ctx: Painter | null
  fonts: string
}
/** The window of a context for a style, or null when it cannot be told what would reach the canvas. */
function windowOf(ctx: Painter, style: RegionStyle): CanvasWindow | null {
  if (typeof ctx.getTransform !== 'function' || !ctx.canvas) return null
  // Shadows and filters paint beyond the shapes, by amounts that are not worked out here.
  if (ctx.shadowBlur || ctx.shadowOffsetX || ctx.shadowOffsetY) return null
  const filter = (ctx as {filter?: string}).filter
  if (filter !== undefined && filter !== 'none') return null
  if (PAINTS_OUTSIDE.has(ctx.globalCompositeOperation)) return null
  const view = viewOf(ctx)
  if (!view) return null
  const m = ctx.getTransform()
  // Two device pixels for antialiasing, in the context's units: a transform shrinks a length
  // by no more than its area factor over the most it stretches one.
  const least = Math.abs(m.a * m.d - m.b * m.c) / Math.sqrt(m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d)
  const soft = least > 0 ? 2 / Math.min(1, least) : Infinity
  // Half the widest pen (the selected region's), as far as a mitre or a square cap carries it.
  const pen = (style.strokeWidth ?? 0.8) * 2.5 / 2 * (ctx.lineJoin === 'miter' ? Math.max(1.5, ctx.miterLimit) : 1.5)
  const reach = soft + (pen > 0 ? pen : 0)
  if (!(reach - reach === 0)) return null
  const measures = style.label && typeof ctx.measureText === 'function'
  const text = ctx as unknown as Record<string, unknown>
  return {
    x0: view[0] - reach, y0: view[1] - reach, x1: view[2] + reach, y1: view[3] + reach,
    lx0: view[0] - soft, ly0: view[1] - soft, lx1: view[2] + soft, ly1: view[3] + soft,
    label: style.label, ctx: measures ? ctx : null,
    fonts: measures ? `${ctx.font}|${text.letterSpacing}|${text.wordSpacing}|${text.fontKerning}|${text.fontStretch}|${text.fontVariantCaps}|${text.textRendering}|${text.direction}|${text.lang}|${fontsNow()}` : '',
  }
}
const labelReaches = new Map<string, readonly [number, number]>()
/** How far a label reaches from its point to either side and up or down, as the window's context draws it now. */
function labelReach(ctx: Painter, fonts: string, text: string): readonly [number, number] {
  const key = `${fonts}\n${text}`
  let reach = labelReaches.get(key)
  if (!reach) {
    const metrics = ctx.measureText(text)
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1]) || 32
    const side = Math.max(metrics.width / 2, metrics.actualBoundingBoxLeft ?? 0, metrics.actualBoundingBoxRight ?? 0)
    const rise = Math.max(size, metrics.actualBoundingBoxAscent ?? 0, metrics.actualBoundingBoxDescent ?? 0)
    if (labelReaches.size > 20000) labelReaches.clear()
    labelReaches.set(key, reach = [side + 1, rise + 1])
  }
  return reach
}
/** True when the shape in a placed box, with the widest stroke, can leave no mark in the window. */
function outOfWindow(window: CanvasWindow, at: Float64Array): boolean {
  const slack = trustOf(at)
  return at[2] < window.x0 - slack || at[0] > window.x1 + slack || at[3] < window.y0 - slack || at[1] > window.y1 + slack
}
/**
 * True when the label of a region whose shape is out of the window cannot reach it either: the
 * region has no label, or the point d3 would put it at can be told without projecting the
 * region and the text, as the context measures it, stays clear of the canvas from there.
 */
function labelOutOfWindow(window: CanvasWindow, plane: Plane, at: Float64Array, region: Region): boolean {
  if (!window.label) return true
  const text = window.label(region)
  if (!text) return true
  if (!window.ctx) return false
  const point = labelSpot(plane, at, region.geometry)
  if (!point) return false
  const x = point[0], y = point[1], off = point[2]
  const [side, rise] = labelReach(window.ctx, window.fonts, text)
  return x + side + off < window.lx0 || x - side - off > window.lx1 || y + rise + off < window.ly0 || y - rise - off > window.ly1
}

interface DrawnCache {
  key: string; box: number[] | null; geometry: unknown[]; paths: (Path2D | undefined)[]; centroids: ([number, number] | undefined)[]
  /** Under a projection of a sphere: what d3 was given of each region for its path, which is what its label point is worked out from. */
  given?: ((Polygon | MultiPolygon) | undefined)[]
  /** What can be seen under the projection of `key`: null when that cannot be told, undefined until asked. */
  view?: SphereView | null
  /** The projection of `key` as a plane: null when it is none, undefined until asked. */
  plane?: Plane | null
}
const drawnCache = new WeakMap<RegionLayer, DrawnCache>()
/** The paths kept for a layer under a projection: those of the last draw when the projection is as it was, else none yet. */
function drawnFor(layer: RegionLayer, projection: GeoProjection): DrawnCache {
  const count = layer.regions.length
  let cache = drawnCache.get(layer)
  if (!cache || cache.paths.length !== count) drawnCache.set(layer, cache = {key: '', box: layerBox(layer), geometry: new Array(count), paths: new Array(count), centroids: new Array(count)})
  const key = projectionKey(projection, cache.box)
  if (cache.key !== key) {cache.key = key; cache.paths = new Array(count); cache.centroids = new Array(count); cache.given = undefined; cache.view = undefined; cache.plane = undefined}
  return cache
}
/**
 * The path of a region under the cache's projection. A region that lies wholly outside what
 * the projection shows (the clip circle or clip rectangle of a projection of a sphere, the clip
 * rectangle of a plane frame) gets the empty path d3 would produce for it, without being
 * projected; of a region of a sphere that is partly in view, d3 is given what the view needs
 * (`sphereGeometry`), which makes the same path. Under a plane frame, a region whose shape can leave no mark in `window`, and which
 * the clip rectangle does not cut, is not projected either and gets the `unseen` path, until a
 * call with another window, or none, finds it in view; its label point is ruled out only when
 * the label cannot reach the window, and is left for d3 to work out otherwise.
 */
function drawnPath(cache: DrawnCache, i: number, region: Region, projection: GeoProjection, spherical: boolean, window: CanvasWindow | null): Path2D {
  let path = cache.paths[i]
  const same = cache.geometry[i] === region.geometry
  if (path && path !== unseen && same) return path
  // A label point that d3 worked out holds while the projection and the geometry do; one that was ruled out is judged again.
  if (!same || cache.centroids[i] === NOWHERE) cache.centroids[i] = undefined
  cache.geometry[i] = region.geometry
  if (spherical) {
    const view = cache.view === undefined ? cache.view = sphereView(projection) : cache.view
    const given = sphereGeometry(region.geometry, view)
    if (!given) {
      cache.centroids[i] = NOWHERE
      return cache.paths[i] = nothing ??= new Path2D()
    }
    (cache.given ??= new Array(cache.paths.length))[i] = given
    path = cache.paths[i] = new Path2D()
    geoPath(projection, path as unknown as CanvasRenderingContext2D)(given)
    return path
  } else {
    const plane = cache.plane === undefined ? cache.plane = planeOf(projection, cache.box) : cache.plane
    if (plane && (plane.clip || window)) {
      const at = placeBox(plane.matrix, planeBoxOf(region.geometry))
      if (plane.clip && clippedAway(at, plane.clip)) {
        cache.centroids[i] = NOWHERE
        return cache.paths[i] = nothing ??= new Path2D()
      }
      // What the clip rectangle cuts is d3's to decide: of a ring without area that crosses its
      // edge, d3 can make the whole rectangle.
      if (window && (!plane.clip || clearOfClip(at, plane.clip)) && outOfWindow(window, at)) {
        if (!cache.centroids[i] && labelOutOfWindow(window, plane, at, region)) cache.centroids[i] = NOWHERE
        return cache.paths[i] = unseen ??= new Path2D()
      }
    }
  }
  path = cache.paths[i] = new Path2D()
  geoPath(projection, path as unknown as CanvasRenderingContext2D)(region.geometry)
  return path
}
function layerBox(layer: RegionLayer): number[] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const region of layer.regions) {
    const polygons = region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
    for (const polygon of polygons) for (const point of polygon[0] ?? []) {
      if (point[0] < x0) x0 = point[0]
      if (point[0] > x1) x1 = point[0]
      if (point[1] < y0) y0 = point[1]
      if (point[1] > y1) y1 = point[1]
    }
  }
  return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null
}

/**
 * Fills and outlines a region partition; the selected and hovered regions are emphasised. Returns the drawn paths for picking.
 *
 * Paths are kept per layer object and geometry object while the projection stays as it is, so
 * redrawing for a hover or a selection costs no projection work. Replace a region's geometry
 * object to change its shape; coordinates edited in place are not noticed. Under projections
 * of a sphere, rings are wound for d3 on a copy, so a region is the area inside its outline
 * whichever way its rings run; and a region that lies wholly outside the projection's clip
 * rectangle (`clipExtent`) or clip circle is not projected at all: it is returned with an
 * empty path, as it would come out of the clipping, so the picture is the same. Of a region of
 * 64 ring points or more that is partly in view, d3 is given the points in and near the view:
 * a run of points that lie beyond one side of the view goes but for its two ends, in arcs short
 * enough for d3 to draw them where they lie, which leaves the path and the label point as they
 * were. Under a plane frame, a region is not projected either when its shape with the widest
 * stroke cannot reach the canvas being drawn on (as the context's transform places it), or
 * when it lies outside the projection's `clipExtent`; a region that the clip rectangle cuts is
 * always projected. The picture is the same again, labels included, and the region is returned
 * with an empty path until a draw shows it, so picking finds what is on the canvas. `unculled`
 * builds every path.
 * For maps that are panned and zoomed, `createRegionPainter` avoids rebuilding paths altogether.
 */
export function drawRegions(ctx: Painter, projection: GeoProjection, layer: RegionLayer, style: RegionStyle = {}): {region: Region; path: Path2D}[] {
  const regions = layer.regions
  const cache = drawnFor(layer, projection)
  const depths = style.depth === undefined ? null : parentDepths(regions)
  const spherical = isSpherical(projection)
  const drawn: {region: Region; path: Path2D}[] = []
  ctx.save()
  let window: CanvasWindow | null = null
  if (!spherical && !style.unculled) {
    // Labels are measured as they will be drawn.
    if (style.label) {ctx.font = style.font ?? '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'}
    window = windowOf(ctx, style)
  }
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]
    if (depths && depths[i] !== style.depth) continue
    const path = drawnPath(cache, i, region, projection, spherical, window)
    drawn.push({region, path})
    if (path === nothing || path === unseen) continue
    const asked = style.fill ? style.fill(region) : undefined
    const fill = asked === undefined ? (region.kind === 'water' ? '#28506e' : '#6f8f6a') : asked
    if (fill) {ctx.globalAlpha = style.fillOpacity ?? 0.75; ctx.fillStyle = fill; ctx.fill(path, 'evenodd')}
    const emphasis = region.id === style.selected ? 2.5 : region.id === style.hovered ? 1.6 : 1
    // A canvas ignores a line width of zero and keeps the one it had: no outline is drawn then.
    const width = (style.strokeWidth ?? 0.8) * emphasis
    if (!(width > 0)) continue
    ctx.globalAlpha = 1; ctx.strokeStyle = region.id === style.selected ? '#ffd166' : style.stroke ?? 'rgba(20,25,30,.75)'
    ctx.lineWidth = width
    ctx.stroke(path)
  }
  if (style.label) {
    ctx.font = style.font ?? '11px system-ui'; ctx.fillStyle = style.labelColor ?? '#f4f1e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const centroid = geoPath(projection).centroid
    for (let i = 0; i < regions.length; i++) {
      const region = regions[i]
      if (depths && depths[i] !== style.depth) continue
      const text = style.label(region)
      if (!text) continue
      // Of what d3 was given for the path: what it shows of the region is the same, and so is its label point.
      const [x, y] = cache.centroids[i] ??= centroid(spherical ? cache.given?.[i] ?? sphereShapeOf(region.geometry).wound : region.geometry)
      if (Number.isFinite(x) && Number.isFinite(y)) ctx.fillText(text, x, y)
    }
  }
  ctx.restore()
  return drawn
}

/** Topmost drawn region under a pixel. */
export function pickRegion(ctx: Painter, drawn: readonly {region: Region; path: Path2D}[], [x, y]: [number, number]): Region | null {
  ctx.save(); ctx.resetTransform()
  try {
    for (let i = drawn.length - 1; i >= 0; i--) if (ctx.isPointInPath(drawn[i].path, x, y, 'evenodd')) return drawn[i].region
    return null
  } finally {ctx.restore()}
}

export interface WarmRegionOptions extends SliceOptions {
  /** Prepare only the regions at this depth, as `drawRegions` with the same `depth` draws them. */
  depth?: number
  /** Prepare the label points too, for a draw with `label`. */
  labels?: boolean
  /**
   * Under a plane frame: the rectangle the draw will show, `[x0, y0, x1, y1]` in the pixels of
   * the projection's output (for a canvas drawn on at its own size, `[0, 0, width, height]`).
   * Regions well outside it are not prepared; the draw builds what it shows of them after all.
   */
  view?: readonly [number, number, number, number]
}
/**
 * Builds, in time slices, the paths that `drawRegions` needs for a layer under a projection,
 * so that the draw which follows only fills and strokes: projecting a detailed layer is what
 * makes the first frame of a view and the frame after a gesture long, and this spreads it over
 * as many frames as it takes while the page keeps answering (show the earlier picture until
 * it resolves). The picture is the one `drawRegions` alone would draw.
 *
 * Resolves true when every path is there (with `view`, every path the view needs), and false
 * when the layer was drawn or the projection changed meanwhile, which discards the paths:
 * prepare again for the new view. Rejects with the signal's reason when aborted. Pass the layer
 * object that will be drawn (paths are kept per layer object) and a projection that maps as the
 * one of the draw will.
 */
export async function warmRegionPaths(projection: GeoProjection, layer: RegionLayer, options: WarmRegionOptions = {}): Promise<boolean> {
  const regions = layer.regions
  const cache = drawnFor(layer, projection)
  const key = cache.key, paths = cache.paths
  const depths = options.depth === undefined ? null : parentDepths(regions)
  const spherical = isSpherical(projection)
  const centroid = options.labels ? geoPath(projection).centroid : null
  // Room for strokes and labels that the draw will measure exactly.
  const view = spherical ? undefined : options.view, room = 64
  const window: CanvasWindow | null = view && view.every(Number.isFinite)
    ? {x0: view[0] - room, y0: view[1] - room, x1: view[2] + room, y1: view[3] + room, lx0: 0, ly0: 0, lx1: 0, ly1: 0, label: undefined, ctx: null, fonts: ''}
    : null
  const pause = timeSlicer(options)
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]
    if (depths && depths[i] !== options.depth) continue
    if (paths[i] && paths[i] !== unseen && cache.geometry[i] === region.geometry && (!centroid || cache.centroids[i])) continue
    drawnPath(cache, i, region, projection, spherical, window)
    if (centroid && cache.paths[i] !== unseen) cache.centroids[i] ??= centroid(spherical ? cache.given?.[i] ?? sphereShapeOf(region.geometry).wound : region.geometry)
    const turn = pause()
    if (turn) {
      await turn
      // A draw under another projection, or the projection moved in place, started over meanwhile.
      if (drawnCache.get(layer) !== cache || cache.paths !== paths || projectionKey(projection, cache.box) !== key) return false
    }
  }
  return drawnCache.get(layer) === cache && cache.paths === paths
}

export interface RegionPainterOptions {
  /** Which layer of a topology to draw. Default 0. */
  layer?: number
  /**
   * Levels of detail: the ranks of `rankRegionTopology` for this topology (computed when the map
   * is built and shipped with it), or tolerances in frame units to rank on first use. Without
   * it the source geometry is drawn at every zoom.
   */
  detail?: DetailLevels | readonly number[]
  /** Largest error in device pixels a level of detail may add. Default 0.5. */
  pixelTolerance?: number
  /**
   * Projections of a sphere draw edges as great-circle arcs and cut them at the antimeridian, so
   * their paths are projected by d3 even where the projection maps points like a plane (an
   * unrotated plate carrée). True treats edges as straight lines in frame coordinates there
   * too, which is what closely spaced vertices amount to, and lets such maps pan and zoom
   * without projecting again. Plane frames never need it.
   */
  straightEdges?: boolean
}
export interface RegionPaintStyle extends Omit<RegionStyle, 'fill' | 'label'> {
  /** Fill colour of a region. Undefined uses the default for its kind; null leaves it unfilled. */
  fill?: (region: RegionInfo) => string | null | undefined
  /** Outline colour of the selected region. Default #ffd166. */
  selectedStroke?: string
  label?: (region: RegionInfo) => string | null | undefined
  /** A region is labelled when the widest circle that fits inside it is at least this many pixels across. Default 0. */
  labelMinSize?: number
}
export interface RegionOutlineStyle {
  stroke?: string
  strokeWidth?: number
  /** Fill colour, for a tint over the regions. Default none. */
  fill?: string | null
  fillOpacity?: number
}
export interface RegionPaintResult {
  /** Level of detail that was drawn (0 = source). */
  level: number
  /** Regions that were drawn: those at the requested depth that are in view. */
  regions: number
  /** Labels that were placed. */
  labels: number
  /** True when cached paths were drawn through a canvas transform, false when they were projected. */
  transformed: boolean
}
export interface RegionPainter {
  /**
   * Draws the partition: fills, then every border once, then the hovered and selected outlines
   * and the labels that fit, the regions with the most room first. Draws in the coordinates of
   * the projection's output, on top of the context's current transform.
   */
  draw(ctx: Painter, projection: GeoProjection, style?: RegionPaintStyle): RegionPaintResult
  /**
   * Outlines (and optionally tints) some regions by id, at the level of detail `draw` uses. For
   * a hover or a selection drawn on top of a map that is kept as a bitmap (`createViewRaster`),
   * so that moving the pointer does not paint the map again.
   */
  outline(ctx: Painter, projection: GeoProjection, ids: readonly (string | null | undefined)[], style?: RegionOutlineStyle): void
  /** The region under a point of the projection's output: the deepest one, or the one at `depth`. Needs no canvas. */
  pick(projection: GeoProjection, pixel: [number, number], options?: {depth?: number}): Region | null
  /** Forgets cached paths, for example to free memory while the map is hidden. */
  clear(): void
}

const arcBoxes = new WeakMap<RegionTopology, Float64Array>()
/** minX, minY, maxX, maxY of every arc; shared by the painters of a topology's layers. */
function arcBoxesOf(topology: RegionTopology): Float64Array {
  let boxes = arcBoxes.get(topology)
  if (!boxes) {
    const arcs = topology.arcs
    boxes = new Float64Array(arcs.length * 4)
    for (let a = 0; a < arcs.length; a++) {
      const xy = arcs[a]
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let k = 0; k < xy.length; k += 2) {
        if (xy[k] < x0) x0 = xy[k]
        if (xy[k] > x1) x1 = xy[k]
        if (xy[k + 1] < y0) y0 = xy[k + 1]
        if (xy[k + 1] > y1) y1 = xy[k + 1]
      }
      boxes[a * 4] = x0; boxes[a * 4 + 1] = y0; boxes[a * 4 + 2] = x1; boxes[a * 4 + 3] = y1
    }
    arcBoxes.set(topology, boxes)
  }
  return boxes
}
const arcCaps = new WeakMap<RegionTopology, (Cap | null | undefined)[]>()
/** A cap of the sphere that holds an arc at every level of detail, or null when its points are too far apart; shared like the boxes. */
function arcCapOf(topology: RegionTopology, arc: number): Cap | null {
  let caps = arcCaps.get(topology)
  if (!caps) arcCaps.set(topology, caps = new Array(topology.arcs.length))
  const cap = caps[arc]
  return cap === undefined ? caps[arc] = capOfLine(topology.arcs[arc]) : cap
}
const rankings = new WeakMap<RegionTopology, Map<string, DetailLevels>>()
function rankingOf(topology: RegionTopology, tolerances: readonly number[]): DetailLevels {
  let known = rankings.get(topology)
  if (!known) rankings.set(topology, known = new Map())
  const key = tolerances.join(',')
  let detail = known.get(key)
  if (!detail) known.set(key, detail = rankRegionTopology(topology, tolerances))
  return detail
}

/** What one call needs to draw a view: the level of detail, the paths and how to stroke them. */
interface View {
  level: number
  transformed: boolean
  /** Pixels of the projection's output per frame unit. */
  pixelsPerUnit: number
  /** The canvas rectangle in the projection's output, or null. */
  window: readonly number[] | null
  /** Whether a region can be in view. */
  sees(i: number): boolean
  /** Whether the outline of a region, drawn with a pen of this width, can reach the view. */
  reaches(i: number, width: number): boolean
  path(i: number): Path2D
  /** Border paths that a pen of this width brings into view, for the regions at a depth. */
  borders(depth: number | undefined, width: number): Path2D[]
  enter(): void
  stroke(path: Path2D, width: number): void
  leave(): void
  toPixel(point: Position): [number, number] | null
}

/**
 * A painter that keeps what it has built. For plane frames, paths are built once in frame
 * coordinates and panning or zooming only changes the canvas transform; regions outside the
 * view are skipped and the level of detail follows the zoom. Projections of a sphere are
 * projected again only when they change, with rings wound for d3 whichever way they run in the
 * source, and only the regions and borders that the projection's clip circle and clip
 * rectangle (`clipExtent`) can show; of a region that is partly in view, the ring points in and
 * near the view, as under `drawRegions`. Borders are drawn once each instead of once per region.
 * Picking uses the spatial index of the source geometry, so it needs no canvas and does not
 * depend on what was drawn. The source must not change afterwards.
 */
export function createRegionPainter(source: RegionLayer | RegionTopology, options: RegionPainterOptions = {}): RegionPainter {
  const plain = 'regions' in source ? source : null
  const topology = plain ? buildRegionTopology(plain, {ringStarts: false}) : source as RegionTopology
  const layer = topology.layers[plain ? 0 : options.layer ?? 0]
  if (!layer) throw new RangeError('the topology has no such layer')
  const arcs = topology.arcs, regions = layer.regions, count = regions.length
  const pixelTolerance = options.pixelTolerance ?? 0.5
  if (!(pixelTolerance >= 0)) throw new RangeError('pixelTolerance must not be negative')
  let detail: DetailLevels | null = null
  let pending: readonly number[] | null = null
  if (options.detail && 'ranks' in options.detail) {
    detail = options.detail
    if (detail.ranks.length !== arcs.length || detail.ranks.some((rank, a) => rank.length !== arcs[a].length >> 1)) throw new RangeError('the detail levels belong to another topology')
  } else if (options.detail?.length) pending = options.detail
  const depths = regionDepths(regions)

  // Bounding boxes of the regions and of the layer, from the source points.
  const arcBox = arcBoxesOf(topology)
  const regionBox = new Float64Array(count * 4)
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity
  for (let i = 0; i < count; i++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const polygon of regions[i].arcs) for (const refs of polygon) for (const ref of refs) {
      const at = (ref < 0 ? ~ref : ref) * 4
      if (arcBox[at] < x0) x0 = arcBox[at]
      if (arcBox[at + 1] < y0) y0 = arcBox[at + 1]
      if (arcBox[at + 2] > x1) x1 = arcBox[at + 2]
      if (arcBox[at + 3] > y1) y1 = arcBox[at + 3]
    }
    regionBox[i * 4] = x0; regionBox[i * 4 + 1] = y0; regionBox[i * 4 + 2] = x1; regionBox[i * 4 + 3] = y1
    if (x0 < bx0) bx0 = x0
    if (y0 < by0) by0 = y0
    if (x1 > bx1) bx1 = x1
    if (y1 > by1) by1 = y1
  }
  const bounds = bx0 <= bx1 && by0 <= by1 ? [bx0, by0, bx1, by1] : null
  const byId = new Map<string, number>()
  for (let i = 0; i < count; i++) if (!byId.has(regions[i].id)) byId.set(regions[i].id, i)

  const levelFor = (tolerance: number): number => {
    if (!detail && pending) detail = rankingOf(topology, pending)
    return detail ? detailLevelFor(detail, tolerance) : 0
  }
  /** Calls `visit` for the points of a chain of arcs at a level; a point where two arcs join is visited once. */
  const walk = (refs: readonly number[], level: number, visit: (x: number, y: number, first: boolean) => void) => {
    let started = false
    for (const ref of refs) {
      const a = ref < 0 ? ~ref : ref, xy = arcs[a], rank = level && detail ? detail.ranks[a] : null, n = xy.length >> 1
      if (ref >= 0) {
        for (let k = started ? 1 : 0; k < n; k++) if (!rank || rank[k] >= level) {visit(xy[k * 2], xy[k * 2 + 1], !started); started = true}
      } else {
        for (let k = started ? n - 2 : n - 1; k >= 0; k--) if (!rank || rank[k] >= level) {visit(xy[k * 2], xy[k * 2 + 1], !started); started = true}
      }
    }
  }
  /** Arcs that bound the regions drawn at a depth (or all regions), each once. */
  const borderArcs = (depth: number | undefined): number[] => {
    const used = new Uint8Array(arcs.length)
    for (let i = 0; i < count; i++) if (depth === undefined || depths[i] === depth) {
      for (const polygon of regions[i].arcs) for (const refs of polygon) for (const ref of refs) used[ref < 0 ? ~ref : ref] = 1
    }
    const out: number[] = []
    for (let a = 0; a < used.length; a++) if (used[a]) out.push(a)
    return out
  }

  // Paths in frame coordinates, per level: one per region, and the borders in tiles.
  let framePaths: (Path2D | undefined)[][] = []
  let frameMeshes = new Map<string, {paths: Path2D[]; boxes: Float64Array}>()
  const framePath = (level: number, i: number): Path2D => {
    const list = framePaths[level] ??= new Array(count)
    let path = list[i]
    if (!path) {
      const made = path = list[i] = new Path2D()
      for (const polygon of regions[i].arcs) for (const refs of polygon) {
        walk(refs, level, (x, y, first) => first ? made.moveTo(x, y) : made.lineTo(x, y))
        made.closePath()
      }
    }
    return path
  }
  const frameMesh = (level: number, depth: number | undefined): {paths: Path2D[]; boxes: Float64Array} => {
    const key = `${level}/${depth ?? '*'}`
    let mesh = frameMeshes.get(key)
    if (!mesh) {
      const list = borderArcs(depth), box = bounds!
      // Tiles let a zoomed-in view stroke only the borders near it.
      const side = Math.max(1, Math.min(24, Math.round(Math.sqrt(list.length / 48))))
      const paths: Path2D[] = [], boxes = new Float64Array(side * side * 4), slot = new Int32Array(side * side).fill(-1)
      const w = box[2] - box[0] || 1, h = box[3] - box[1] || 1
      for (const a of list) {
        const cx = (arcBox[a * 4] + arcBox[a * 4 + 2]) / 2, cy = (arcBox[a * 4 + 1] + arcBox[a * 4 + 3]) / 2
        const tile = Math.min(side - 1, Math.floor((cx - box[0]) / w * side)) * side + Math.min(side - 1, Math.floor((cy - box[1]) / h * side))
        let at = slot[tile]
        if (at < 0) {
          at = slot[tile] = paths.length
          paths.push(new Path2D())
          boxes[at * 4] = boxes[at * 4 + 1] = Infinity; boxes[at * 4 + 2] = boxes[at * 4 + 3] = -Infinity
        }
        const path = paths[at]
        walk([a], level, (x, y, first) => first ? path.moveTo(x, y) : path.lineTo(x, y))
        if (arcBox[a * 4] < boxes[at * 4]) boxes[at * 4] = arcBox[a * 4]
        if (arcBox[a * 4 + 1] < boxes[at * 4 + 1]) boxes[at * 4 + 1] = arcBox[a * 4 + 1]
        if (arcBox[a * 4 + 2] > boxes[at * 4 + 2]) boxes[at * 4 + 2] = arcBox[a * 4 + 2]
        if (arcBox[a * 4 + 3] > boxes[at * 4 + 3]) boxes[at * 4 + 3] = arcBox[a * 4 + 3]
      }
      frameMeshes.set(key, mesh = {paths, boxes: boxes.slice(0, paths.length * 4)})
    }
    return mesh
  }

  // For projections that are not planes: geometry per level, and paths in pixels kept while the projection stays as it is.
  interface Projected {
    key: string; paths: (Path2D | undefined)[]; meshes: Map<string, Path2D>
    /** What the projection can show, and per region whether it was found in view (1), out of view (-1) or not asked yet (0). */
    view: SphereView | null; seen: Int8Array
  }
  const nowhere = (): Projected => ({key: '', paths: [], meshes: new Map(), view: null, seen: new Int8Array(0)})
  let projected = nowhere()
  let geometries: ((Polygon | MultiPolygon) | undefined)[][] = []
  let meshLines = new Map<string, {arcs: number[]; lines: Position[][]}>()
  const geometryAt = (level: number, i: number): Polygon | MultiPolygon => {
    const list = geometries[level] ??= new Array(count)
    return list[i] ??= (() => {
      if (!level && plain) return woundForSphere(plain.regions[i].geometry)
      const polygons = regions[i].arcs.map(polygon => polygon.map(refs => {
        const ring: Position[] = []
        walk(refs, level, (x, y) => {ring.push([x, y])})
        return ring
      }))
      return woundForSphere<Polygon | MultiPolygon>(regions[i].type === 'Polygon' ? {type: 'Polygon', coordinates: polygons[0] ?? []} : {type: 'MultiPolygon', coordinates: polygons})
    })()
  }
  const linesAt = (level: number, depth: number | undefined): {arcs: number[]; lines: Position[][]} => {
    const key = `${level}/${depth ?? '*'}`
    let mesh = meshLines.get(key)
    if (!mesh) {
      const list = borderArcs(depth)
      meshLines.set(key, mesh = {arcs: list, lines: list.map(arc => {
        const line: Position[] = []
        walk([arc], level, (x, y) => {line.push([x, y])})
        return line
      })})
    }
    return mesh
  }

  // The source geometry, for picking and label points.
  let full: RegionLayer | null = plain
  const sourceLayer = (): RegionLayer => full ??= {...layer, regions: regions.map(region => {
    const {type, arcs: refs, ...info} = region
    return {...info, geometry: topologyGeometry(topology, {type, arcs: refs})}
  })}
  const anchors: ({point: Position; distance: number} | null | undefined)[] = new Array(count)
  const anchorOf = (i: number) => anchors[i] === undefined ? anchors[i] = regionLabelPoint(sourceLayer().regions[i]) : anchors[i]
  const widths = new Map<string, number>()

  const viewFor = (ctx: Painter, projection: GeoProjection): View | null => {
    if (!bounds) return null
    const base = ctx.getTransform()
    const deviceScale = Math.sqrt(Math.abs(base.a * base.d - base.b * base.c)) || 1
    const window = viewOf(ctx)
    const matrix = options.straightEdges || !isSpherical(projection) ? affineOf(projection, bounds) : null
    if (matrix) {
      const [a, b, c, d, e, f] = matrix, det = a * d - b * c, scale = Math.sqrt(Math.abs(det))
      const level = levelFor(pixelTolerance / (scale * deviceScale))
      // What can be seen, in the projection's output and then in frame coordinates: the canvas,
      // grown by `room` for what a pen adds, within the clip rectangle.
      const extent = clipExtentOf(projection)
      const seen = (room: number): readonly number[] => {
        let px0 = window ? window[0] - room : -Infinity, py0 = window ? window[1] - room : -Infinity, px1 = window ? window[2] + room : Infinity, py1 = window ? window[3] + room : Infinity
        if (extent) {px0 = Math.max(px0, extent[0][0]); py0 = Math.max(py0, extent[0][1]); px1 = Math.min(px1, extent[1][0]); py1 = Math.min(py1, extent[1][1])}
        if (!(Number.isFinite(px0) && Number.isFinite(py0) && Number.isFinite(px1) && Number.isFinite(py1))) return [-Infinity, -Infinity, Infinity, Infinity]
        let vx0 = Infinity, vy0 = Infinity, vx1 = -Infinity, vy1 = -Infinity
        for (const [px, py] of [[px0, py0], [px1, py0], [px0, py1], [px1, py1]]) {
          const x = (d * (px - e) - c * (py - f)) / det, y = (a * (py - f) - b * (px - e)) / det
          if (x < vx0) vx0 = x
          if (x > vx1) vx1 = x
          if (y < vy0) vy0 = y
          if (y > vy1) vy1 = y
        }
        return [vx0, vy0, vx1, vy1]
      }
      const strict = seen(0)
      const within = (view: readonly number[], boxes: Float64Array, at: number) => boxes[at] <= view[2] && boxes[at + 2] >= view[0] && boxes[at + 1] <= view[3] && boxes[at + 3] >= view[1]
      // A stroke reaches half its width beyond its path, and two device pixels are allowed for antialiasing.
      const least = Math.abs(base.a * base.d - base.b * base.c) / Math.sqrt(base.a * base.a + base.b * base.b + base.c * base.c + base.d * base.d)
      const soft = least > 0 ? 2 / Math.min(1, least) : 0
      let pennedWidth = NaN, pennedView = strict
      const penned = (width: number) => width === pennedWidth ? pennedView : pennedView = seen((pennedWidth = width) / 2 + soft)
      // A pen drawn through the transform keeps its width only when the transform scales both axes alike.
      const sizes = a * a + b * b + c * c + d * d
      const alike = Math.abs(a * a + b * b - c * c - d * d) <= 1e-9 * sizes && Math.abs(a * c + b * d) <= 1e-9 * sizes
      const pen = alike ? null : new DOMMatrix([a, b, c, d, e, f])
      return {
        level, transformed: true, pixelsPerUnit: scale, window, sees: i => within(strict, regionBox, i * 4),
        reaches: (i, width) => within(penned(width), regionBox, i * 4),
        path: i => framePath(level, i),
        borders(depth, width) {
          const mesh = frameMesh(level, depth), out: Path2D[] = [], view = penned(width)
          for (let t = 0; t < mesh.paths.length; t++) if (within(view, mesh.boxes, t * 4)) out.push(mesh.paths[t])
          return out
        },
        enter() {
          ctx.save()
          if (extent) {ctx.beginPath(); ctx.rect(extent[0][0], extent[0][1], extent[1][0] - extent[0][0], extent[1][1] - extent[0][1]); ctx.clip()}
          ctx.transform(a, b, c, d, e, f)
          ctx.lineJoin = 'round'
        },
        stroke(path, width) {
          if (!pen) {ctx.lineWidth = width / scale; ctx.stroke(path); return}
          const moved = new Path2D()
          moved.addPath(path, pen)
          ctx.save(); ctx.setTransform(base); ctx.lineWidth = width; ctx.stroke(moved); ctx.restore()
        },
        leave() {ctx.restore()},
        toPixel: point => [a * point[0] + c * point[1] + e, b * point[0] + d * point[1] + f],
      }
    }
    // Projected: d3 clips and resamples, so paths are rebuilt whenever the projection changes.
    const radians = (projection as unknown as {scale?: () => number}).scale
    const pixelsPerUnit = typeof radians === 'function' ? Math.abs(radians.call(projection)) * Math.PI / 180 || 1 : 1
    const level = levelFor(pixelTolerance / (pixelsPerUnit * deviceScale))
    const key = `${projectionKey(projection, bounds)}/${level}`
    if (projected.key !== key) projected = {key, paths: new Array(count), meshes: new Map(), view: isSpherical(projection) ? sphereView(projection) : null, seen: new Int8Array(count)}
    const kept = projected, shown = kept.view
    return {
      level, transformed: false, pixelsPerUnit, window,
      // A region that lies wholly outside what the projection shows would come out of d3's clipping empty.
      sees(i) {
        if (!shown) return true
        if (!kept.seen[i]) kept.seen[i] = sphereSeen(sphereShapeOf(geometryAt(level, i)), shown) ? 1 : -1
        return kept.seen[i] > 0
      },
      // What d3 leaves of a region is all a pen can draw of it.
      reaches(i) {return this.sees(i)},
      path: i => kept.paths[i] ??= (() => {
        const path = new Path2D()
        // Without the ring points beyond the view, where d3 draws the same of the region without them.
        const given = shown ? sphereGeometry(geometryAt(level, i), shown) : geometryAt(level, i)
        if (given) geoPath(projection, path as unknown as CanvasRenderingContext2D)(given)
        return path
      })(),
      borders(depth) {
        const name = `${depth ?? '*'}`
        let mesh = kept.meshes.get(name)
        if (!mesh) {
          mesh = new Path2D()
          const all = linesAt(level, depth)
          let lines = all.lines
          if (shown) lines = lines.filter((_, k) => {
            const cap = arcCapOf(topology, all.arcs[k])
            return !cap || capInView(shown, cap, false)
          })
          geoPath(projection, mesh as unknown as CanvasRenderingContext2D)({type: 'MultiLineString', coordinates: lines})
          kept.meshes.set(name, mesh)
        }
        return [mesh]
      },
      enter() {ctx.save(); ctx.lineJoin = 'round'},
      stroke(path, width) {ctx.lineWidth = width; ctx.stroke(path)},
      leave() {ctx.restore()},
      toPixel: typeof projection !== 'function' ? () => null : point => {
        // A label point behind the globe or off the clip rectangle has no place in the picture.
        if (shown) {
          const lon = point[0] * Math.PI / 180, lat = point[1] * Math.PI / 180, c = Math.cos(lat)
          if (!capInView(shown, Float64Array.of(c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat), 0, 1, 0), false)) return null
        }
        return projection(point as [number, number])
      },
    }
  }

  const fillOf = (style: RegionPaintStyle, region: TopologyRegion): string | null => {
    const fill = style.fill ? style.fill(region) : undefined
    return fill === undefined ? region.kind === 'water' ? '#28506e' : '#6f8f6a' : fill
  }
  /** Places labels at the regions' label points, the regions with the most room first. */
  const labels = (ctx: Painter, style: RegionPaintStyle, visible: readonly number[], view: View): number => {
    const label = style.label
    if (!label) return 0
    const minRoom = (style.labelMinSize ?? 0) / 2 / view.pixelsPerUnit
    const wanted: {i: number; text: string; room: number}[] = []
    for (const i of visible) {
      // No circle inside a region is wider than its box: such regions need no label point.
      if (minRoom > 0 && Math.min(regionBox[i * 4 + 2] - regionBox[i * 4], regionBox[i * 4 + 3] - regionBox[i * 4 + 1]) * (0.5 + 1e-9) < minRoom) continue
      const text = label(regions[i])
      if (!text) continue
      const anchor = anchorOf(i)
      if (anchor && anchor.distance >= minRoom) wanted.push({i, text, room: anchor.distance})
    }
    if (!wanted.length) return 0
    wanted.sort((p, q) => q.room - p.room || p.i - q.i)
    ctx.save()
    const font = style.font ?? '11px system-ui'
    ctx.font = font; ctx.fillStyle = style.labelColor ?? '#f4f1e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const height = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 11) * 1.25
    if (widths.size > 20000) widths.clear()
    const window = view.window, placed: number[] = []
    for (const {i, text} of wanted) {
      const pixel = view.toPixel(anchors[i]!.point)
      if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) continue
      const name = `${font}\n${text}`
      let width = widths.get(name)
      if (width === undefined) widths.set(name, width = ctx.measureText(text).width)
      const x0 = pixel[0] - width / 2 - 2, y0 = pixel[1] - height / 2, x1 = pixel[0] + width / 2 + 2, y1 = pixel[1] + height / 2
      if (window && (x1 < window[0] || y1 < window[1] || x0 > window[2] || y0 > window[3])) continue
      // A label that would cover one already placed is left out.
      let free = true
      for (let k = 0; free && k < placed.length; k += 4) free = x0 >= placed[k + 2] || x1 <= placed[k] || y0 >= placed[k + 3] || y1 <= placed[k + 1]
      if (!free) continue
      placed.push(x0, y0, x1, y1)
      ctx.fillText(text, pixel[0], pixel[1])
    }
    ctx.restore()
    return placed.length / 4
  }

  return {
    draw(ctx, projection, style = {}) {
      const view = viewFor(ctx, projection)
      if (!view) return {level: 0, regions: 0, labels: 0, transformed: false}
      const depth = style.depth, visible: number[] = []
      view.enter()
      ctx.globalAlpha = style.fillOpacity ?? 0.75
      for (let i = 0; i < count; i++) {
        if (depth !== undefined && depths[i] !== depth) continue
        if (!view.sees(i)) continue
        visible.push(i)
        const fill = fillOf(style, regions[i])
        if (!fill) continue
        ctx.fillStyle = fill
        ctx.fill(view.path(i), 'evenodd')
      }
      ctx.globalAlpha = 1
      const width = style.strokeWidth ?? 0.8
      if (width > 0) {
        ctx.strokeStyle = style.stroke ?? 'rgba(20,25,30,.75)'
        for (const path of view.borders(depth, width)) view.stroke(path, width)
        // The hovered outline, then the selected one on top.
        const marks: [string | null | undefined, number, string][] = [[style.hovered, 1.6, style.stroke ?? 'rgba(20,25,30,.75)'], [style.selected, 2.5, style.selectedStroke ?? '#ffd166']]
        for (const [id, factor, colour] of marks) {
          const i = id === null || id === undefined ? undefined : byId.get(id)
          if (i === undefined || (depth !== undefined && depths[i] !== depth)) continue
          ctx.strokeStyle = colour
          view.stroke(view.path(i), width * factor)
        }
      }
      view.leave()
      return {level: view.level, regions: visible.length, labels: labels(ctx, style, visible, view), transformed: view.transformed}
    },
    outline(ctx, projection, ids, style = {}) {
      const view = viewFor(ctx, projection)
      if (!view) return
      view.enter()
      const width = style.strokeWidth ?? 2
      for (const id of ids) {
        const i = id === null || id === undefined ? undefined : byId.get(id)
        if (i === undefined || !view.reaches(i, width)) continue
        if (style.fill) {ctx.globalAlpha = style.fillOpacity ?? 0.25; ctx.fillStyle = style.fill; ctx.fill(view.path(i), 'evenodd')}
        if (width > 0) {ctx.globalAlpha = 1; ctx.strokeStyle = style.stroke ?? '#ffd166'; view.stroke(view.path(i), width)}
      }
      view.leave()
    },
    pick(projection, pixel, pickOptions) {
      const point = typeof projection.invert === 'function' ? projection.invert(pixel) : null
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null
      return regionIndexOf(sourceLayer()).at(point, pickOptions) ?? null
    },
    clear() {
      framePaths = []; frameMeshes = new Map(); geometries = []; meshLines = new Map()
      projected = nowhere()
    },
  }
}
