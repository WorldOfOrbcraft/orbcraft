import {geoIdentity, geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import type {MultiPolygon, Polygon, Position} from 'geojson'
import type {Region, RegionLayer, WorldFrame} from '../content/types'
import {timeSlicer, type SliceOptions} from '../data/slices'
import {detailLevelFor, rankRegionTopology, type DetailLevels} from '../content/simplify'
import {regionIndexOf, regionLabelPoint} from '../content/spatial'
import {buildRegionTopology, regionDepths, topologyGeometry, type RegionInfo, type RegionTopology, type TopologyRegion} from '../content/topology'
import {capInView, capOfLine, capOfPolygons, sphereView, type Cap, type SphereView} from './caps'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Matrix = [number, number, number, number, number, number]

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
  fill?: (region: Region) => string | null
  stroke?: string
  strokeWidth?: number
  fillOpacity?: number
  selected?: string | null
  hovered?: string | null
  /** Draw only regions at this depth of the parent hierarchy (0 = top level). */
  depth?: number
  label?: (region: Region) => string | null
  font?: string
  labelColor?: string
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
/** The projection as a matrix when it maps the points of the box like a plane, else null. */
function affineOf(projection: GeoProjection, box: readonly number[]): Matrix | null {
  if (typeof projection !== 'function') return null
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0
  if (!(w > 0 && h > 0)) return null
  const o = projection([x0, y0]), u = projection([x1, y0]), v = projection([x0, y1])
  if (!o || !u || !v) return null
  const a = (u[0] - o[0]) / w, b = (u[1] - o[1]) / w, c = (v[0] - o[0]) / h, d = (v[1] - o[1]) / h
  const e = o[0] - a * x0 - c * y0, f = o[1] - b * x0 - d * y0
  if (!(Math.abs(a * d - b * c) > 0) || ![a, b, c, d, e, f].every(Number.isFinite)) return null
  for (const [sx, sy] of [[1, 1], [0.5, 0.5], [1 / 3, 0.8], [0.9, 0.15], [0.25, 0.25], [0.7, 0.6]]) {
    const x = x0 + w * sx, y = y0 + h * sy, pixel = projection([x, y])
    if (!pixel) return null
    const px = a * x + c * y + e, py = b * x + d * y + f
    if (Math.abs(pixel[0] - px) > 1e-6 * (1 + Math.abs(px)) || Math.abs(pixel[1] - py) > 1e-6 * (1 + Math.abs(py))) return null
  }
  return [a, b, c, d, e, f]
}
function clipExtentOf(projection: GeoProjection): [[number, number], [number, number]] | null {
  const get = (projection as unknown as {clipExtent?: () => [[number, number], [number, number]] | null}).clipExtent
  return typeof get === 'function' ? get.call(projection) ?? null : null
}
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
const sphereCaps = new WeakMap<Polygon | MultiPolygon, Cap | null>()
/** A cap of the sphere that holds a geometry as d3 draws it, or null when there is none to vouch for; kept per geometry object. */
function sphereCapOf(geometry: Polygon | MultiPolygon): Cap | null {
  let cap = sphereCaps.get(geometry)
  if (cap === undefined) {
    const wound = woundForSphere(geometry)
    sphereCaps.set(geometry, cap = capOfPolygons(wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates))
  }
  return cap
}
/** The path of every region that is out of view, and where its label goes. */
let nothing: Path2D | undefined
const NOWHERE: [number, number] = [NaN, NaN]

interface DrawnCache {
  key: string; box: number[] | null; geometry: unknown[]; paths: (Path2D | undefined)[]; centroids: ([number, number] | undefined)[]
  /** What can be seen under the projection of `key`: null when that cannot be told, undefined until asked. */
  view?: SphereView | null
}
const drawnCache = new WeakMap<RegionLayer, DrawnCache>()
/** The paths kept for a layer under a projection: those of the last draw when the projection is as it was, else none yet. */
function drawnFor(layer: RegionLayer, projection: GeoProjection): DrawnCache {
  const count = layer.regions.length
  let cache = drawnCache.get(layer)
  if (!cache || cache.paths.length !== count) drawnCache.set(layer, cache = {key: '', box: layerBox(layer), geometry: new Array(count), paths: new Array(count), centroids: new Array(count)})
  const key = projectionKey(projection, cache.box)
  if (cache.key !== key) {cache.key = key; cache.paths = new Array(count); cache.centroids = new Array(count); cache.view = undefined}
  return cache
}
/**
 * The path of a region under the cache's projection. Under a projection of a sphere, a region
 * that lies wholly outside what the projection shows gets the empty path d3 would produce for
 * it, without being projected.
 */
function drawnPath(cache: DrawnCache, i: number, region: Region, projection: GeoProjection, spherical: boolean): Path2D {
  let path = cache.paths[i]
  if (!path || cache.geometry[i] !== region.geometry) {
    cache.geometry[i] = region.geometry
    cache.centroids[i] = undefined
    if (spherical) {
      const view = cache.view === undefined ? cache.view = sphereView(projection) : cache.view
      const cap = view && sphereCapOf(region.geometry)
      if (view && cap && !capInView(view, cap)) {
        cache.centroids[i] = NOWHERE
        return cache.paths[i] = nothing ??= new Path2D()
      }
    }
    path = cache.paths[i] = new Path2D()
    geoPath(projection, path as unknown as CanvasRenderingContext2D)(spherical ? woundForSphere(region.geometry) : region.geometry)
  }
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
 * empty path, as it would come out of the clipping, so the picture is the same. For maps that
 * are panned and zoomed, `createRegionPainter` avoids rebuilding paths altogether.
 */
export function drawRegions(ctx: Painter, projection: GeoProjection, layer: RegionLayer, style: RegionStyle = {}): {region: Region; path: Path2D}[] {
  const regions = layer.regions
  const cache = drawnFor(layer, projection)
  const depths = style.depth === undefined ? null : parentDepths(regions)
  const spherical = isSpherical(projection)
  const drawn: {region: Region; path: Path2D}[] = []
  ctx.save()
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]
    if (depths && depths[i] !== style.depth) continue
    const path = drawnPath(cache, i, region, projection, spherical)
    drawn.push({region, path})
    if (path === nothing) continue
    const fill = style.fill?.(region) ?? (region.kind === 'water' ? '#28506e' : '#6f8f6a')
    if (fill) {ctx.globalAlpha = style.fillOpacity ?? 0.75; ctx.fillStyle = fill; ctx.fill(path, 'evenodd')}
    const emphasis = region.id === style.selected ? 2.5 : region.id === style.hovered ? 1.6 : 1
    ctx.globalAlpha = 1; ctx.strokeStyle = region.id === style.selected ? '#ffd166' : style.stroke ?? 'rgba(20,25,30,.75)'
    ctx.lineWidth = (style.strokeWidth ?? 0.8) * emphasis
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
      const [x, y] = cache.centroids[i] ??= centroid(spherical ? woundForSphere(region.geometry) : region.geometry)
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
}
/**
 * Builds, in time slices, the paths that `drawRegions` needs for a layer under a projection,
 * so that the draw which follows only fills and strokes: projecting a detailed layer is what
 * makes the first frame of a view and the frame after a gesture long, and this spreads it over
 * as many frames as it takes while the page keeps answering (show the earlier picture until
 * it resolves). The picture is the one `drawRegions` alone would draw.
 *
 * Resolves true when every path is there, and false when the layer was drawn or the projection
 * changed meanwhile, which discards the paths: prepare again for the new view. Rejects with the
 * signal's reason when aborted. Pass the layer object that will be drawn (paths are kept per
 * layer object) and a projection that maps as the one of the draw will.
 */
export async function warmRegionPaths(projection: GeoProjection, layer: RegionLayer, options: WarmRegionOptions = {}): Promise<boolean> {
  const regions = layer.regions
  const cache = drawnFor(layer, projection)
  const key = cache.key, paths = cache.paths
  const depths = options.depth === undefined ? null : parentDepths(regions)
  const spherical = isSpherical(projection)
  const centroid = options.labels ? geoPath(projection).centroid : null
  const pause = timeSlicer(options)
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]
    if (depths && depths[i] !== options.depth) continue
    if (paths[i] && cache.geometry[i] === region.geometry && (!centroid || cache.centroids[i])) continue
    drawnPath(cache, i, region, projection, spherical)
    if (centroid) cache.centroids[i] ??= centroid(spherical ? woundForSphere(region.geometry) : region.geometry)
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
  path(i: number): Path2D
  /** Border paths in view for the regions at a depth. */
  borders(depth: number | undefined): Path2D[]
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
 * rectangle (`clipExtent`) can show. Borders are drawn once each instead of once per region.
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
      // What can be seen, in the projection's output and then in frame coordinates.
      const extent = clipExtentOf(projection)
      let px0 = window ? window[0] : -Infinity, py0 = window ? window[1] : -Infinity, px1 = window ? window[2] : Infinity, py1 = window ? window[3] : Infinity
      if (extent) {px0 = Math.max(px0, extent[0][0]); py0 = Math.max(py0, extent[0][1]); px1 = Math.min(px1, extent[1][0]); py1 = Math.min(py1, extent[1][1])}
      let vx0 = -Infinity, vy0 = -Infinity, vx1 = Infinity, vy1 = Infinity
      if (Number.isFinite(px0) && Number.isFinite(py0) && Number.isFinite(px1) && Number.isFinite(py1)) {
        vx0 = vy0 = Infinity; vx1 = vy1 = -Infinity
        for (const [px, py] of [[px0, py0], [px1, py0], [px0, py1], [px1, py1]]) {
          const x = (d * (px - e) - c * (py - f)) / det, y = (a * (py - f) - b * (px - e)) / det
          if (x < vx0) vx0 = x
          if (x > vx1) vx1 = x
          if (y < vy0) vy0 = y
          if (y > vy1) vy1 = y
        }
      }
      const seesBox = (boxes: Float64Array, at: number) => boxes[at] <= vx1 && boxes[at + 2] >= vx0 && boxes[at + 1] <= vy1 && boxes[at + 3] >= vy0
      // A pen drawn through the transform keeps its width only when the transform scales both axes alike.
      const sizes = a * a + b * b + c * c + d * d
      const alike = Math.abs(a * a + b * b - c * c - d * d) <= 1e-9 * sizes && Math.abs(a * c + b * d) <= 1e-9 * sizes
      const pen = alike ? null : new DOMMatrix([a, b, c, d, e, f])
      return {
        level, transformed: true, pixelsPerUnit: scale, window, sees: i => seesBox(regionBox, i * 4),
        path: i => framePath(level, i),
        borders(depth) {
          const mesh = frameMesh(level, depth), out: Path2D[] = []
          for (let t = 0; t < mesh.paths.length; t++) if (seesBox(mesh.boxes, t * 4)) out.push(mesh.paths[t])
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
        if (!kept.seen[i]) {
          const cap = sphereCapOf(geometryAt(level, i))
          kept.seen[i] = !cap || capInView(shown, cap) ? 1 : -1
        }
        return kept.seen[i] > 0
      },
      path: i => kept.paths[i] ??= (() => {
        const path = new Path2D()
        geoPath(projection, path as unknown as CanvasRenderingContext2D)(geometryAt(level, i))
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
        for (const path of view.borders(depth)) view.stroke(path, width)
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
        if (i === undefined || !view.sees(i)) continue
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
