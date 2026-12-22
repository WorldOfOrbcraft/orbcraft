import {geoPath, type GeoProjection} from 'd3-geo'
import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import type {Region, RegionLayer} from '../content/types'
import {detailLevelFor, rankTopologyWith, type DetailLevels} from '../content/detailRank'
import {arcSignificance} from '../content/significance'
import {regionIndexOf, regionLabelPoint} from '../content/spatial'
import {buildRegionTopology, regionDepths, topologyGeometry, type RegionInfo, type RegionTopology, type TopologyRegion} from '../content/topology'
import {capInView, capOfLine, capOfPolygons, capState, chordFree, lineChordFree, seamHeld, sphereView, thinFramed, thinPolygons, unitsOf, type Cap, type SphereView} from './caps'
import {affineOf, clipExtentOf, type Matrix} from './plane'
import {canvasView, warnUnculled} from './culling'
import {nodeEnvWritten} from './nodeEnv'
import {regionColors, type MapThemeSlice} from './theme'
import {SLIVER, sphericalTurn, windPolygonForD3, type PolarCap} from '../geodesy/sphereWinding'
import type {MapKeepOut} from './layout'
import {drawnFor, drawRegionsWith, nameText, isSpherical, projectionKey, viewOf, warmRegionPathsWith, windowOf, type Painter, type RegionSphere, type RegionStyle, type WarmRegionOptions} from './regionDraw'

export {pickRegion, planeFrameProjection} from './regionDraw'
export type {RegionStyle, WarmRegionOptions} from './regionDraw'

/**
 * Longitude the last ring given to `ringTurn` travelled, steps across ±180° taken the short way: ±360 once round a
 * pole. A step from -180° to 180° (or back) along a pole is taken as it is written: it is how `splitAtAntimeridian`
 * closes a cut cap, which is a figure of the plane.
 */
let travel = 0
/** Twice the planar area of a ring, closed or open: positive when it runs counter-clockwise with north up. */
function ringTurn(ring: readonly Position[]): number {
  let sum = 0
  travel = 0
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[i + 1 === n ? 0 : i + 1], d = q[0] - p[0]
    sum += p[0] * q[1] - q[0] * p[1]
    travel += d > 180 || d < -180 ? (d === 360 || d === -360) && (p[1] === 90 || p[1] === -90) && q[1] === p[1] ? d : d > 0 ? d - 360 : d + 360 : d
  }
  return sum
}
/**
 * A polygon with a ring round a pole wound for d3 by its figure on the sphere: `windPolygonForD3` of `/geodesy` (one
 * implementation since 0.23.0; this module had its own copy in fewer bytes). One such ring bounds the cap round the
 * nearer (or the named) pole, two bound the band between them; other rings are wound by their planar turn.
 */
const windPolar = (polygon: Position[][], pole: PolarCap = 'nearer'): Position[][] => windPolygonForD3(polygon, false, pole)
/**
 * How the painters read a ring that winds round the pole axis, which has no planar figure (0.18.0): `nearer` (default)
 * the cap round the nearer pole, or the band between two such rings of one polygon, whichever way they run, as
 * `rewindForD3` and `ringWinding` read them; `d3` as d3 reads it, the cap on its right (north when it runs west), so a
 * cap larger than a hemisphere stays one, as `splitAtAntimeridian(…, {caps: 'd3'})` reads it; `north` or `south`
 * (0.19.0, #125) the cap round that pole whichever is nearer and whichever way the ring runs (a polar sea reaching past
 * the equator, an ice cap drawn from the wrong side), bands of two rings read as by `nearer`; false by its planar
 * turn, as before 0.18.0 (which fills most such caps and bands wrongly). Rings that do not wind round a pole are read
 * by their planar turn in every case.
 */
export type PolarMode = 'nearer' | 'd3' | 'north' | 'south' | false
/**
 * A `PolarMode` for every geometry, or a function that chooses one per geometry (0.19.0, #125): `(geometry) =>
 * geometry === antarctica ? 'south' : 'nearer'`. The function must give one geometry the same answer every time (the
 * painters keep what they wound per geometry and function).
 */
export type PolarRings = PolarMode | ((geometry: Polygon | MultiPolygon) => PolarMode)
const polarIds = new WeakMap<object, number>()
let polarCount = 0
/** A text that tells one `PolarRings` from another, '' for the default. @internal */
export function polarKey(polar: PolarRings | undefined): string {
  if (polar === undefined || polar === 'nearer') return ''
  if (typeof polar !== 'function') return `|${polar}`
  let id = polarIds.get(polar)
  if (id === undefined) polarIds.set(polar, id = ++polarCount)
  return `|f${id}`
}
/**
 * The geometry wound the way d3 reads polygons on a sphere (outlines clockwise, holes
 * counter-clockwise), so that each polygon is the area inside its outline and not the rest of
 * the globe. Regions are areas of the frame's own plane, so the planar turn decides; a polygon
 * with a ring round a pole is read as `polar` says (since 0.18.0; default `nearer`). Returns
 * the input when it is wound that way already; the input is never changed.
 */
export function woundForSphere<G extends Polygon | MultiPolygon>(geometry: G, rings: PolarRings = 'nearer'): G {
  const polar = typeof rings === 'function' ? rings(geometry) : rings
  const wind = (polygon: Position[][]): Position[][] => {
    let out: Position[][] | null = null
    for (let h = 0; h < polygon.length; h++) {
      let turn = ringTurn(polygon[h])
      // A sliver the plane hardly sees is wound by the globe: its great-circle edges can turn it inside out (0.27.0).
      if (turn < SLIVER && turn > -SLIVER && travel < 180 && travel > -180 && polygon[h].length > 2) turn = sphericalTurn(polygon[h]) || turn
      // Once round a pole: the whole polygon is read by its figure on the sphere (`nearer`), or such rings as they run (`d3`).
      if (polar && (travel > 180 || travel < -180)) {
        if (polar !== 'd3') return windPolar(polygon, polar)
        continue
      }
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
const sphereShapes = new Map<PolarRings, WeakMap<Polygon | MultiPolygon, SphereShape>>()
/** The wound copy and the cap of a geometry, its rings round a pole read as `polar` says; kept per geometry object. */
function sphereShapeOf(geometry: Polygon | MultiPolygon, polar: PolarRings): SphereShape {
  let shapes = sphereShapes.get(polar)
  if (!shapes) sphereShapes.set(polar, shapes = new WeakMap())
  let shape = shapes.get(geometry)
  if (!shape) {
    const wound = woundForSphere(geometry, polar)
    const polygons = wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates
    let points = 0
    for (const polygon of polygons) for (const ring of polygon) points += ring.length
    shapes.set(geometry, shape = {wound, cap: capOfPolygons(polygons), points})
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
  if (state !== 0 && state !== 3) return true
  // Under a clip circle that is not half the globe, d3 may draw a chord of it for an edge along a meridian (`chordFree`).
  if (view.turn && !view.half && !chordFree(view, sphereUnits(shape))) return true
  return state === 3 ? !seamHeld(view, shape.cap, sphereUnits(shape)) : false
}
/** A geometry of fewer ring points is given to d3 as it is: there is too little to leave out. */
const THIN_FROM = 64
/**
 * What d3 is given of a geometry under a view of a sphere, for the picture d3 would draw of all
 * of it: null when nothing of it is drawn, and otherwise the geometry wound for d3, without the
 * runs of ring points that lie beyond one side of the view where the view allows that (see
 * `thinPolygons`). A view of null leaves nothing out.
 */
function sphereGeometry(geometry: Polygon | MultiPolygon, view: SphereView | null, polar: PolarRings): Polygon | MultiPolygon | null {
  const shape = sphereShapeOf(geometry, polar)
  if (!view || !shape.cap) return shape.wound
  const state = capState(view, shape.cap)
  // Under a clip circle that is not half the globe, d3 may draw a chord of it for an edge along a meridian, wherever
  // the edge lies (`chordFree`): the rings have to be looked at before anything of them is left out.
  const chords = view.turn !== null && !view.half
  if (state === 0 && !chords) return null
  if (state === 1 || (state === 2 || state === 4) && shape.points < THIN_FROM) return shape.wound
  if (chords && !chordFree(view, sphereUnits(shape))) return shape.wound
  if (state === 0) return null
  if (state === 3) return seamHeld(view, shape.cap, sphereUnits(shape)) ? null : shape.wound
  const wound = shape.wound, polygons = wound.type === 'Polygon' ? [wound.coordinates] : wound.coordinates
  const left = state === 4 ? thinFramed(polygons, sphereUnits(shape), view.frame!, view.outer !== null) : thinPolygons(polygons, sphereUnits(shape), view.sides!)
  if (left === polygons) return wound
  if (!left) return null
  // Thinning joins points that lay apart: d3 must not find a chord along the edges it makes either.
  if (chords && !chordFree(view, left.map(polygon => polygon.map(ring => unitsOf(ring, true))))) return wound
  return {type: 'MultiPolygon', coordinates: left as Position[][][]}
}
/**
 * `canvasView` of a canvas rectangle, or null for none. In a build for development, a projection of which nothing is
 * culled, neither by its own view (`sphereView`) nor by the canvas, says so once (`cullingState` with `canvas`,
 * docs/cull-dev-0156.md).
 * A build for production takes no view of its own here.
 */
const canvasOfSphere = (typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? (projection: GeoProjection, rect: readonly number[] | null): SphereView | null => {
  const canvas = rect ? canvasView(projection, rect) : null
  if (!canvas && !sphereView(projection)) warnUnculled(projection)
  return canvas
} : (projection: GeoProjection, rect: readonly number[] | null): SphereView | null => rect ? canvasView(projection, rect) : null
/**
 * What d3 is given of a region (`sphereGeometry`), kept in the layer's cache for its label point; undefined for one
 * that leaves no mark on `canvas`, when there is one (#68).
 */
const sphereGiven = (canvas: SphereView | null, polar: PolarRings): RegionSphere['given'] => (cache, i, geometry, projection) => {
  const given = sphereGeometry(geometry, (cache.view === undefined ? cache.view = sphereView(projection) : cache.view) as SphereView | null, polar)
  if (given) (cache.given ??= new Array(cache.paths.length))[i] = given
  return given && canvas && !sphereSeen(sphereShapeOf(geometry, polar), canvas) ? undefined : given
}
const sphereLabel = (polar: PolarRings): RegionSphere['label'] => (cache, i, geometry) => cache.given?.[i] ?? sphereShapeOf(geometry, polar).wound
/** The rings of `geometry` as lines broken at the steps `seams` tells. */
function sphereEdge(geometry: Polygon | MultiPolygon, projection: GeoProjection, seams: NonNullable<RegionStyle['seams']>): Path2D {
  const lines: Position[][] = [], edge = new Path2D()
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) for (const ring of polygon) {
    ring.forEach((q, k) => {if (k && !seams(ring[k - 1][0], ring[k - 1][1], q[0], q[1])) lines[lines.length - 1].push(q); else lines.push([q])})
  }
  geoPath(projection, edge as unknown as CanvasRenderingContext2D)({type: 'MultiLineString', coordinates: lines})
  return edge
}
/** The outline drawn for a region's path under `seams`: kept while the path is (a path is made for one projection). */
const sphereEdges = new WeakMap<Path2D, [NonNullable<RegionStyle['seams']>, Path2D]>()
/** The sphere's part without a canvas, by how rings round a pole are read; its `key` keeps the paths of each apart. */
const spheres = new Map<PolarRings, RegionSphere>()
const sphereOf = (polar: PolarRings): RegionSphere => {
  let sphere = spheres.get(polar)
  if (!sphere) spheres.set(polar, sphere = {given: sphereGiven(null, polar), label: sphereLabel(polar), key: polarKey(polar)})
  return sphere
}
/** What each layer's canvas was last made of, by the projection's settings and the rectangle, and what was seen of it. */
const canvases = new WeakMap<RegionLayer, {key: string; view: SphereView | null}>()
/**
 * The sphere's part of `drawRegions` for a draw on the canvas `rect` (null for none): `SPHERE`, and, when the canvas
 * tells something (`canvasView`), what d3 is given of a region that leaves no mark on it is undefined (#68).
 */
function sphereOn(projection: GeoProjection, layer: RegionLayer, rect: readonly number[] | null, polar: PolarRings = 'nearer'): RegionSphere {
  const sphere = sphereOf(polar)
  if (!isSpherical(projection)) return sphere
  const key = `${projectionKey(projection, null)}|${rect}`
  let kept = canvases.get(layer)
  if (kept?.key !== key) canvases.set(layer, kept = {key, view: canvasOfSphere(projection, rect)})
  return kept.view ? {given: sphereGiven(kept.view, polar), label: sphereLabel(polar), key: sphere.key} : sphere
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
  // What reaches the canvas, with the widest stroke (#68).
  const seen = style.unculled || !isSpherical(projection) ? null : windowOf(ctx, style)
  const sphere = sphereOn(projection, layer, seen && [seen.x0, seen.y0, seen.x1, seen.y1], style.polar), seams = style.seams
  if (seams) {
    // The outlines without seams are drawn in place of the paths' outlines: what draws the paths, shared with
    // drawPlaneRegions, is left as it was. The paths are stroked in the order of the regions.
    const given = ctx, paths = drawnFor(layer, projection, sphere).paths, regions = layer.regions
    let j = 0
    const stroke = (path: Path2D) => {
      let kept = sphereEdges.get(path)
      if (kept?.[0] !== seams) {
        for (let n = 0; n < paths.length && paths[j] !== path; n++) j = (j + 1) % paths.length
        sphereEdges.set(path, kept = [seams, paths[j] === path ? sphereEdge(regions[j].geometry, projection, seams) : path])
      }
      given.stroke(kept[1])
    }
    ctx = new Proxy(given as unknown as Record<PropertyKey, unknown>, {
      get: (painter, key) => key === 'stroke' ? stroke : typeof painter[key] === 'function' ? (painter[key] as Function).bind(painter) : painter[key],
      set: (painter, key, value) => (painter[key] = value, true),
    }) as unknown as Painter
  }
  return drawRegionsWith(sphere, ctx, projection, layer, style)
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
export function warmRegionPaths(projection: GeoProjection, layer: RegionLayer, options: WarmRegionOptions = {}): Promise<boolean> {
  // Room for strokes and labels that the draw will measure exactly, as under a plane frame.
  const view = options.view, room = 64
  return warmRegionPathsWith(view ? sphereOn(projection, layer, [view[0] - room, view[1] - room, view[2] + room, view[3] + room], options.polar) : sphereOf(options.polar ?? 'nearer'), projection, layer, options)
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
  /**
   * Tells the steps of a ring that are no boundary, which are then not stroked, neither as borders nor in the hovered,
   * selected and outlined regions (fills are unchanged): `isSeamStep` of `/content/antimeridian` for a layer cut there
   * (`splitLayerAtAntimeridian`), whose parts meet along the antimeridian and the poles.
   */
  seams?: (ax: number, ay: number, bx: number, by: number) => boolean
  /**
   * How rings that wind round a pole are read under projections of a sphere (0.18.0, `PolarRings`): default `nearer`,
   * `d3` for caps larger than a hemisphere wound as d3 reads them, false for the reading of 0.17.0.
   */
  polar?: PolarRings
}
export interface RegionPaintStyle extends Omit<RegionStyle, 'fill' | 'label'> {
  /** Fill colour of a region. Undefined uses the default for its kind; null leaves it unfilled. */
  fill?: (region: RegionInfo) => string | null | undefined
  /** Outline colour of the selected region. Default the theme's (`#ffd166` of the default theme). */
  selectedStroke?: string
  label?: (region: RegionInfo) => string | null | undefined
  /** A region is labelled when the widest circle that fits inside it is at least this many pixels across. Default 0. */
  labelMinSize?: number
  /**
   * Rectangles in the canvas's CSS pixels that no label may meet, such as the map's own
   * controls: a label whose box meets one is left out, as one that would cover a label placed
   * before it is.
   */
  labelKeepOut?: readonly MapKeepOut[]
  /**
   * An array the boxes of the labels placed are appended to, in the units of `labelKeepOut`, so that point labels
   * placed afterwards can keep clear of them (`placeMapLabels(points, w, h, {keepOut: boxes})`).
   */
  labelBoxes?: MapKeepOut[]
  /**
   * Borders stroked by class (0.17.0, #109): `borderClasses(classify, styles)` of `./overlays`, or one's own
   * `RegionBorderClasses`. Without it every border is stroked with `stroke` and `strokeWidth`, as before.
   */
  borderClasses?: RegionBorderClasses
  /**
   * Hands the labels to a layout instead of the painter's own (0.18.0): called once per draw with a request for each
   * label that has a place on the canvas (its box, `width` × `height` pixels, centred on the region's label point, the
   * one candidate; `priority` the room the region gives, in pixels; `data` the region and its text), `keepOut`
   * (`labelKeepOut`) and, when the canvas starts at 0, 0 in the projection's output, its `width` and `height`. The
   * painter draws the labels the layout returns that are its own requests, where the layout puts them, and appends
   * their boxes to `labelBoxes`. `layoutLabels` of `./labels` is one: `(requests, options) => layoutLabels([...requests,
   * ...pointRequests], {...options, order: REGIONS_FIRST})` places region and point labels in one collision set (the
   * page draws the point labels it gets back). Any function of this shape is another: give requests more candidates,
   * or place them with a solver of one's own. Without it the painter places labels itself, as before.
   */
  labelLayout?: (requests: RegionLabelRequest[], options: {keepOut: readonly MapKeepOut[]; width?: number; height?: number}) => Iterable<{request: unknown; x: number; y: number}>
  /**
   * Where a region's label may go (0.24.0), in place of the one candidate at its label point: `[x, y, cost, ...]` in
   * the projection's output for a box of `width` × `height` pixels (the text's width plus 4, and the line height),
   * empty or null for none. `project` puts a point of the layer's frame on the canvas as the painter does (null behind
   * the globe or off the clip rectangle). With the anchors the painter keeps (`labelAnchors`, 0.21.0) and the
   * generators of `./labels`, a region's name gets the candidates a page's own labels get:
   * `(r, {width, height}, project) => regionLabelCandidates(painter.labelAnchors(r.id, regionLabelAnchors), project,
   * width, height, {minSize: 46, around: 4, offsets: nudgeOffsets(width, height)})`. The painter's own placement takes
   * the cheapest free candidate; `labelLayout` gets them in each request, so one `layoutLabels` call ranks region
   * names among the page's point, line and graticule labels. Regions are still chosen and ranked by the room they
   * give (`labelMinSize`, priority).
   */
  labelCandidates?: (region: RegionInfo, size: {width: number; height: number}, project: (point: readonly [number, number]) => [number, number] | null) => ArrayLike<number> | null | undefined
}
/** A label the region painter hands to `labelLayout`: a `LabelRequest` of `./labels`. */
export interface RegionLabelRequest {
  kind: 'region'
  priority: number
  width: number
  height: number
  candidates: Float64Array
  data: {region: RegionInfo; text: string}
}
export interface RegionOutlineStyle {
  /** A map theme or a part of it (0.27.0): the outline's colour, when `stroke` gives none, is its selected ring. */
  theme?: MapThemeSlice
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
  /** Full-resolution label anchors by region id. Pass regionLabelAnchors from ./labels
   * or another stable generator. Results are shared and must be treated as read-only. */
  labelAnchors<T>(id: string, generate: (geometry: Polygon | MultiPolygon) => T[]): readonly T[]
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
  // 0.38: the TypeScript significance, the values of the regions kernel, so the painter does not load the kernel.
  if (!detail) known.set(key, detail = rankTopologyWith(topology, tolerances, arcSignificance))
  return detail
}

/** What one call needs to draw a view: the level of detail, the paths and how to stroke them. */
/**
 * The borders of one class: the arcs whose entry in `of` is `index`, stroked with `stroke` and `strokeWidth` (unset:
 * the style's). `key` names the group in the painter's caches: unique to the classes and the depth it was made for.
 */
export interface RegionBorderGroup {key: string; of: Int32Array; index: number; stroke?: string; strokeWidth?: number}
type BorderGroup = RegionBorderGroup
/**
 * Classes of borders (`RegionPaintStyle.borderClasses`): given the regions of a layer as arcs of its topology (the
 * arc indices of each ring, ~i for an arc run backwards), the number of arcs, the depth of each region and the depth
 * drawn, the groups to stroke, each with its pen. Called on every draw: keep the answer per regions array and depth.
 * `borderClasses` of `./overlays` makes one from a function of the two regions an edge parts; write one of your own to
 * class borders by anything else (the arcs' lengths, a table of disputed borders).
 */
export interface RegionBorderClasses {
  groups(regions: readonly TopologyRegion[], arcCount: number, depths: Int32Array, depth: number | undefined): readonly RegionBorderGroup[]
}

interface View {
  level: number
  transformed: boolean
  /** Pixels of the projection's output per frame unit. */
  pixelsPerUnit: number
  /** The canvas rectangle in the projection's output, or null. */
  window: readonly number[] | null
  /** Whether a region can be in view. */
  sees(i: number): boolean
  /** Whether a region, filled or outlined with a pen of this width, can reach the view. */
  reaches(i: number, width: number): boolean
  path(i: number): Path2D
  /** The outline of a region without its seams (`seams`). */
  edge(i: number): Path2D
  /** Border paths that a pen of this width brings into view, for the regions at a depth (of one class, with `group`). */
  borders(depth: number | undefined, width: number, group?: BorderGroup): Path2D[]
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
  const seams = options.seams, polar = options.polar ?? 'nearer'
  /** Calls `move` for the first point of a chain and after each seam (`seams`), and `line` for the other points. */
  const trace = (refs: readonly number[], level: number, move: (x: number, y: number) => void, line: (x: number, y: number) => void) => {
    let px = NaN, py = NaN
    walk(refs, level, (x, y, first) => {(first || seams && seams(px, py, x, y) ? move : line)(x, y); px = x; py = y})
  }
  /** A region's rings at a level as lines broken at its seams. */
  const pieces = (i: number, level: number): Position[][] => {
    const out: Position[][] = []
    for (const polygon of regions[i].arcs) for (const refs of polygon) trace(refs, level, (x, y) => {out.push([[x, y]])}, (x, y) => {out[out.length - 1].push([x, y])})
    return out
  }
  /** Arcs that bound the regions drawn at a depth (or all regions), each once; of one class with `group`. */
  const borderArcs = (depth: number | undefined, group?: BorderGroup): number[] => {
    const used = new Uint8Array(arcs.length)
    for (let i = 0; i < count; i++) if (depth === undefined || depths[i] === depth) {
      for (const polygon of regions[i].arcs) for (const refs of polygon) for (const ref of refs) used[ref < 0 ? ~ref : ref] = 1
    }
    const out: number[] = []
    for (let a = 0; a < used.length; a++) if (used[a] && (!group || group.of[a] === group.index)) out.push(a)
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
  const frameMesh = (level: number, depth: number | undefined, group?: BorderGroup): {paths: Path2D[]; boxes: Float64Array} => {
    const key = `${level}/${depth ?? '*'}${group ? '/' + group.key : ''}`
    let mesh = frameMeshes.get(key)
    if (!mesh) {
      const list = borderArcs(depth, group), box = bounds!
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
        trace([a], level, (x, y) => path.moveTo(x, y), (x, y) => path.lineTo(x, y))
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
    /**
     * Without a clip rectangle: what the canvas shows, grown by what a pen adds, by its rectangle (`canvasView`), and
     * per region whether it reaches it (1), leaves no mark on it (-1) or was not asked yet (0) (#68).
     */
    canvases: Map<string, {name: string; view: SphereView | null; seen: Int8Array}>
  }
  const nowhere = (): Projected => ({key: '', paths: [], meshes: new Map(), view: null, seen: new Int8Array(0), canvases: new Map()})
  let projected = nowhere()
  let geometries: ((Polygon | MultiPolygon) | undefined)[][] = []
  let meshLines = new Map<string, {arcs: number[]; lines: Position[][]}>()
  const geometryAt = (level: number, i: number): Polygon | MultiPolygon => {
    const list = geometries[level] ??= new Array(count)
    return list[i] ??= (() => {
      if (!level && plain) return woundForSphere(plain.regions[i].geometry, polar)
      const polygons = regions[i].arcs.map(polygon => polygon.map(refs => {
        const ring: Position[] = []
        walk(refs, level, (x, y) => {ring.push([x, y])})
        return ring
      }))
      return woundForSphere<Polygon | MultiPolygon>(regions[i].type === 'Polygon' ? {type: 'Polygon', coordinates: polygons[0] ?? []} : {type: 'MultiPolygon', coordinates: polygons}, polar)
    })()
  }
  const linesAt = (level: number, depth: number | undefined, group?: BorderGroup): {arcs: number[]; lines: Position[][]} => {
    const key = `${level}/${depth ?? '*'}${group ? '/' + group.key : ''}`
    let mesh = meshLines.get(key)
    if (!mesh) {
      const list = borderArcs(depth, group)
      // A line for each piece of an arc between its seams, with the arc beside it.
      const out: number[] = [], lines: Position[][] = []
      for (const arc of list) trace([arc], level, (x, y) => {out.push(arc); lines.push([[x, y]])}, (x, y) => {lines[lines.length - 1].push([x, y])})
      meshLines.set(key, mesh = {arcs: out, lines})
    }
    return mesh
  }

  // The source geometry, for picking and label points.
  let full: RegionLayer | null = plain
  const decoded: Region[] = []
  const sourceRegion = (i: number): Region => {
    if (full) return full.regions[i]
    if (decoded[i]) return decoded[i]
    const {type, arcs: refs, ...info} = regions[i]
    return decoded[i] = {...info, geometry: topologyGeometry(topology, {type, arcs: refs})}
  }
  const sourceLayer = (): RegionLayer => full ??= {...layer, regions: regions.map((_, i) => sourceRegion(i))}
  const generated = new WeakMap<object, (readonly unknown[] | undefined)[]>()
  const anchors: ({point: Position; distance: number} | null | undefined)[] = new Array(count)
  const anchorOf = (i: number) => anchors[i] === undefined ? anchors[i] = regionLabelPoint(sourceRegion(i)) : anchors[i]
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
        edge(i) {
          const path = new Path2D()
          for (const polygon of regions[i].arcs) for (const refs of polygon) trace(refs, level, (x, y) => path.moveTo(x, y), (x, y) => path.lineTo(x, y))
          return path
        },
        borders(depth, width, group) {
          const mesh = frameMesh(level, depth, group), out: Path2D[] = [], view = penned(width)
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
    const spherical = isSpherical(projection)
    if (projected.key !== key) projected = {key, paths: new Array(count), meshes: new Map(), view: spherical ? sphereView(projection) : null, seen: new Int8Array(count), canvases: new Map()}
    const kept = projected, shown = kept.view
    // Two device pixels for antialiasing, in the context's units.
    const least = Math.abs(base.a * base.d - base.b * base.c) / Math.sqrt(base.a * base.a + base.b * base.b + base.c * base.c + base.d * base.d)
    const soft = least > 0 ? 2 / Math.min(1, least) : Infinity
    /** What the canvas shows to a pen of this width, when the projection has no clip rectangle (#68). */
    const canvasFor = (width: number) => {
      const room = width / 2 + soft, rect = window && spherical && room - room === 0 ? [window[0] - room, window[1] - room, window[2] + room, window[3] + room] : null
      const name = rect ? rect.join(',') : ''
      let canvas = kept.canvases.get(name)
      if (!canvas) kept.canvases.set(name, canvas = {name, view: spherical ? canvasOfSphere(projection, rect) : null, seen: new Int8Array(count)})
      return canvas
    }
    // The first view of a projection of a sphere is judged, and says so in development when nothing is culled.
    if (spherical) canvasFor(0)
    const lineSeen = (view: SphereView, all: {arcs: number[]; lines: Position[][]}, k: number) => {
      const cap = arcCapOf(topology, all.arcs[k])
      // Under a clip circle that is not half the globe, d3 may draw a chord of it for an edge along a meridian (`chordFree`).
      return !cap || capInView(view, cap, false) || view.turn !== null && !view.half && !lineChordFree(view, unitsOf(all.lines[k]), 0, all.lines[k].length - 1)
    }
    return {
      level, transformed: false, pixelsPerUnit, window,
      // A region that lies wholly outside what the projection shows would come out of d3's clipping empty.
      sees(i) {
        if (!shown) return true
        if (!kept.seen[i]) kept.seen[i] = sphereSeen(sphereShapeOf(geometryAt(level, i), polar), shown) ? 1 : -1
        return kept.seen[i] > 0
      },
      // What d3 leaves of a region is all a pen can draw of it, and of that only what reaches the canvas leaves a mark.
      reaches(i, width) {
        if (!this.sees(i)) return false
        const canvas = canvasFor(width)
        if (!canvas.view) return true
        if (!canvas.seen[i]) canvas.seen[i] = sphereSeen(sphereShapeOf(geometryAt(level, i), polar), canvas.view) ? 1 : -1
        return canvas.seen[i] > 0
      },
      path: i => kept.paths[i] ??= (() => {
        const path = new Path2D()
        // Without the ring points beyond the view, where d3 draws the same of the region without them.
        const given = shown ? sphereGeometry(geometryAt(level, i), shown, polar) : geometryAt(level, i)
        if (given) geoPath(projection, path as unknown as CanvasRenderingContext2D)(given)
        return path
      })(),
      edge(i) {
        const path = new Path2D()
        geoPath(projection, path as unknown as CanvasRenderingContext2D)({type: 'MultiLineString', coordinates: pieces(i, level)})
        return path
      },
      borders(depth, width, group) {
        // On unclipped conic maps removing off-canvas subpaths changes the bounds of
        // the combined stroke and therefore its antialiasing at high zoom. Keep the
        // whole border mesh there. Fills and explicit projection clips stay independent.
        const seen = canvasFor(width), canvas = 'parallels' in projection ? null : seen.view
        const name = `${depth ?? '*'}${canvas ? `/${seen.name}` : ''}${group ? '/' + group.key : ''}`
        let mesh = kept.meshes.get(name)
        if (!mesh) {
          mesh = new Path2D()
          const all = linesAt(level, depth, group)
          let lines = all.lines
          // A border that d3 clips away or that leaves no mark on the canvas: each line of a MultiLineString is drawn by itself.
          if (shown || canvas) lines = lines.filter((_, k) => (!shown || lineSeen(shown, all, k)) && (!canvas || lineSeen(canvas, all, k)))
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

  const fillOf = (style: RegionPaintStyle, region: TopologyRegion, colors: ReturnType<typeof regionColors>): string | null => {
    const fill = style.fill ? style.fill(region) : undefined
    return fill === undefined ? region.kind === 'water' ? colors.water : colors.land : fill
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
    const colors = regionColors(style.theme)
    const font = style.font ?? colors.font
    ctx.font = font; ctx.fillStyle = style.labelColor ?? colors.labelColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const height = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 11) * 1.25
    if (widths.size > 20000) widths.clear()
    const window = view.window, placed: number[] = []
    const keepOut = style.labelKeepOut ?? []
    for (const [left, top, right, bottom] of keepOut) placed.push(left, top, right, bottom)
    const kept = placed.length, layout = style.labelLayout, requests: RegionLabelRequest[] = []
    const own = style.labelCandidates, project = (point: readonly [number, number]) => view.toPixel(point as unknown as Position) as [number, number] | null
    for (const {i, text, room} of wanted) {
      const name = `${font}\n${text}`
      let width = widths.get(name)
      let candidates: ArrayLike<number> | null | undefined
      if (own) {
        if (width === undefined) widths.set(name, width = ctx.measureText(text).width)
        candidates = own(regions[i], {width: width + 4, height}, project)
        if (!candidates || candidates.length < 3) continue
      } else {
        const pixel = view.toPixel(anchors[i]!.point)
        if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) continue
        if (width === undefined) widths.set(name, width = ctx.measureText(text).width)
        candidates = Float64Array.of(pixel[0], pixel[1], 0)
      }
      // Handed to the page's layout, with the room the region gives as its priority (#57, #76).
      if (layout) {requests.push({kind: 'region', priority: room * view.pixelsPerUnit, width: width + 4, height, candidates: candidates instanceof Float64Array ? candidates : Float64Array.from(candidates), data: {region: regions[i], text}}); continue}
      // The cheapest candidate that stays in the window and covers no label already placed; none leaves it out.
      let best = -1, bestCost = Infinity
      for (let c = 0; c + 2 < candidates.length; c += 3) {
        const x = candidates[c], y = candidates[c + 1], cost = candidates[c + 2]
        if (!(cost < bestCost) || !Number.isFinite(x) || !Number.isFinite(y)) continue
        const x0 = x - width / 2 - 2, y0 = y - height / 2, x1 = x + width / 2 + 2, y1 = y + height / 2
        if (window && (x1 < window[0] || y1 < window[1] || x0 > window[2] || y0 > window[3])) continue
        let free = true
        for (let k = 0; free && k < placed.length; k += 4) free = x0 >= placed[k + 2] || x1 <= placed[k] || y0 >= placed[k + 3] || y1 <= placed[k + 1]
        if (free) {best = c; bestCost = cost}
      }
      if (best < 0) continue
      const x = candidates[best], y = candidates[best + 1]
      const x0 = x - width / 2 - 2, y0 = y - height / 2, x1 = x + width / 2 + 2, y1 = y + height / 2
      placed.push(x0, y0, x1, y1)
      style.labelBoxes?.push([x0, y0, x1, y1])
      nameText(ctx, text, x, y, colors)
    }
    let count = (placed.length - kept) / 4
    if (layout && requests.length) {
      const window = view.window, mine = new Set(requests)
      for (const {request, x, y} of layout(requests, window && !window[0] && !window[1] ? {keepOut, width: window[2], height: window[3]} : {keepOut})) {
        const own = request as RegionLabelRequest
        if (!mine.has(own)) continue
        const w = own.width / 2, h = own.height / 2
        style.labelBoxes?.push([x - w, y - h, x + w, y + h])
        nameText(ctx, own.data.text, x, y, colors)
        count++
      }
    }
    ctx.restore()
    return count
  }

  return {
    labelAnchors<T>(id: string, generate: (geometry: Polygon | MultiPolygon) => T[]): readonly T[] {
      const i = byId.get(id)
      if (i === undefined) return []
      let cache = generated.get(generate)
      if (!cache) generated.set(generate, cache = [])
      return (cache[i] ??= generate(sourceRegion(i).geometry)) as readonly T[]
    },
    draw(ctx, projection, style = {}) {
      const view = viewFor(ctx, projection)
      if (!view) return {level: 0, regions: 0, labels: 0, transformed: false}
      const depth = style.depth, visible: number[] = [], colors = regionColors(style.theme)
      view.enter()
      ctx.globalAlpha = style.fillOpacity ?? colors.fillOpacity
      for (let i = 0; i < count; i++) {
        if (depth !== undefined && depths[i] !== depth) continue
        if (!view.sees(i)) continue
        visible.push(i)
        const fill = fillOf(style, regions[i], colors)
        if (!fill || !view.reaches(i, 0)) continue
        ctx.fillStyle = fill
        ctx.fill(view.path(i), 'evenodd')
      }
      ctx.globalAlpha = 1
      const width = style.strokeWidth ?? colors.strokeWidth
      if (width > 0) {
        const stroke = style.stroke ?? colors.stroke, classes = style.borderClasses
        ctx.strokeStyle = stroke
        if (!classes) for (const path of view.borders(depth, width)) view.stroke(path, width)
        // Each class of borders with its own pen.
        else for (const group of classes.groups(regions, arcs.length, depths, depth)) {
          const pen = group.strokeWidth ?? width
          if (!(pen > 0)) continue
          ctx.strokeStyle = group.stroke ?? stroke
          for (const path of view.borders(depth, pen, group)) view.stroke(path, pen)
        }
        // The hovered outline, then the selected one on top.
        // A theme's rings are widths of their own; without one they are 1.6 and 2.5 times the outline.
        const marks: [string | null | undefined, number, string][] = [
          [style.hovered, colors.hoveredWidth ?? width * 1.6, style.stroke ?? colors.hovered ?? stroke],
          [style.selected, colors.selectedWidth ?? width * 2.5, style.selectedStroke ?? colors.selected]]
        for (const [id, ring, colour] of marks) {
          const i = id === null || id === undefined ? undefined : byId.get(id)
          if (i === undefined || (depth !== undefined && depths[i] !== depth) || !view.reaches(i, ring)) continue
          ctx.strokeStyle = colour
          view.stroke(seams ? view.edge(i) : view.path(i), ring)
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
        if (width > 0) {ctx.globalAlpha = 1; ctx.strokeStyle = style.stroke ?? regionColors(style.theme).selected; view.stroke(seams ? view.edge(i) : view.path(i), width)}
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
