import {geoIdentity, geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import type {MultiPolygon, Polygon} from 'geojson'
import type {Region, RegionLayer, WorldFrame} from '../content/types'
import {timeSlicer, type SliceOptions} from '../data/slices'
import {regionColors, type MapThemeSlice} from './theme'
import {clearOfClip, clippedAway, labelSpot, placeBox, planeBoxOf, planeOf, trustOf, type Plane} from './plane'

// Drawing a region partition. What a projection of a sphere needs is passed in (`RegionSphere`): `drawRegions`
// (regions.ts) passes it, and `drawPlaneRegions` leaves it out, so that a page that draws only plane frames loads none
// of it.

export type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * A d3 projection for a plane frame: x east, y north, fitted to the frame extent. Sphere frames
 * keep using the map projections from the core; this one makes flat maps and galaxies drawable
 * with the same overlay functions.
 *
 * `{type: 'Sphere'}` is the whole frame: its stream draws the outline of the extent for it, so
 * `geoPath(projection)` draws, measures and bounds the Sphere as that rectangle (d3's
 * `geoIdentity` passes the Sphere on to a path, whose bounds and context have no `sphere` and
 * throw). The stream is the one d3 keeps per sink, with that `sphere` (0.15.6).
 */
export function planeFrameProjection(frame: Pick<WorldFrame, 'extent'>, size: [number, number], padding = 0): GeoProjection {
  const [w, s, e, n] = frame.extent ?? [0, 0, 1, 1]
  const outline = {type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]]} as GeoPermissibleObjects
  const projection = geoIdentity().reflectY(true).fitExtent([[padding, padding], [size[0] - padding, size[1] - padding]], outline) as unknown as GeoProjection
  const stream = projection.stream
  projection.stream = sink => {
    const made = stream.call(projection, sink)
    made.sphere = () => {
      made.polygonStart(); made.lineStart()
      made.point(w, s); made.point(e, s); made.point(e, n); made.point(w, n)
      made.lineEnd(); made.polygonEnd()
    }
    return made
  }
  return projection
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
   * A map theme or a part of one (0.27.0, `themeFor`): what the fields above leave out is read from `region` and
   * `label.region` of it (land, water, outline, selected and hovered rings, name font, colour and halo), and from
   * the library's default theme where it has nothing. A field given here wins.
   */
  theme?: MapThemeSlice
  /**
   * Build the path of every region, also of those that lie wholly outside the canvas. Under a
   * plane frame, and since 0.15.8 under a projection of a sphere without a clip rectangle,
   * `drawRegions` leaves those out; set this when the returned paths are meant for another
   * canvas than the one drawn on.
   */
  unculled?: boolean
  /**
   * Tells the steps of a ring that are no boundary, which are then left out of the outlines (fills are unchanged):
   * `isSeamStep` of `/content/antimeridian` for a layer cut there (`splitLayerAtAntimeridian`). `drawRegions` only:
   * `drawPlaneRegions` draws plane frames, which have no seams.
   */
  seams?: (ax: number, ay: number, bx: number, by: number) => boolean
  /**
   * How rings that wind round a pole are read under a projection of a sphere (0.18.0, `PolarRings` of `./overlays`):
   * default `nearer`, `d3` for caps larger than a hemisphere wound as d3 reads them, `north` or `south` for the cap
   * round that pole (0.19.0), a function to choose per geometry, false as before 0.18.0. `drawRegions` only.
   */
  polar?: import('./regions').PolarRings
}

const SETTINGS = ['scale', 'translate', 'rotate', 'center', 'angle', 'parallels', 'precision', 'clipAngle', 'clipExtent', 'reflectX', 'reflectY'] as const
/**
 * Identifies how a projection draws an area right now: its settings and where it puts some
 * points of the area. A projection that was moved, turned or zoomed gets another key; another
 * projection object that draws the same gets the same key, so a projection made anew for every
 * frame still finds its paths.
 */
export function projectionKey(projection: GeoProjection, box: readonly number[] | null): string {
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
export const isSpherical = (projection: GeoProjection): boolean => typeof (projection as unknown as {rotate?: unknown}).rotate === 'function'
/** The canvas rectangle in the context's current coordinates, or null when its transform cannot be inverted. */
export function viewOf(ctx: Painter): [number, number, number, number] | null {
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

/** Depth as `drawRegions` has always counted it: parent links followed at most 64 times, an unknown parent counted. */
export function parentDepths(regions: readonly Region[]): Int32Array {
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
export interface CanvasWindow {
  x0: number; y0: number; x1: number; y1: number
  lx0: number; ly0: number; lx1: number; ly1: number
  label: ((region: Region) => string | null) | undefined
  /** The context to measure labels with, when it can; and what its text measures by. */
  ctx: Painter | null
  fonts: string
}
/** The window of a context for a style, or null when it cannot be told what would reach the canvas. */
export function windowOf(ctx: Painter, style: RegionStyle): CanvasWindow | null {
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

/**
 * What `drawRegions` does for a projection of a sphere (regions.ts): what d3 is given of a
 * geometry under what can be seen (null for nothing; undefined, since 0.15.8, for a region that
 * d3 draws but that leaves no mark on the canvas being drawn on, #68), and what a label point
 * is worked out from.
 */
export interface RegionSphere {
  /** What d3 is given of region `i` under the cache's projection; it keeps what it needs in the cache (`view`, `given`). */
  given(cache: DrawnCache, i: number, geometry: Polygon | MultiPolygon, projection: GeoProjection): Polygon | MultiPolygon | null | undefined
  /** What the label point of region `i` is worked out from: what d3 was given of it, or the geometry wound for d3. */
  label(cache: DrawnCache, i: number, geometry: Polygon | MultiPolygon): Polygon | MultiPolygon
  /** Added to the key of the paths kept: draws that read rings otherwise keep theirs apart (0.18.0). */
  key?: string
}

export interface DrawnCache {
  key: string; box: number[] | null; geometry: unknown[]; paths: (Path2D | undefined)[]; centroids: ([number, number] | undefined)[]
  /** Under a projection of a sphere: what d3 was given of each region for its path, which is what its label point is worked out from. */
  given?: ((Polygon | MultiPolygon) | undefined)[]
  /** What can be seen under the projection of `key` (`sphereView`), undefined until asked. */
  view?: unknown
  /** The projection of `key` as a plane: null when it is none, undefined until asked. */
  plane?: Plane | null
}
const drawnCache = new WeakMap<RegionLayer, DrawnCache>()
/**
 * The key of a projection for a layer's paths. Under a projection of a sphere a draw without the
 * sphere's part makes other paths than one with it, and keeps them apart.
 */
function drawnKey(projection: GeoProjection, box: readonly number[] | null, sphere: RegionSphere | null): string {
  return projectionKey(projection, box) + (sphere ? sphere.key ?? '' : isSpherical(projection) ? '|plain' : '')
}
/** The paths kept for a layer under a projection: those of the last draw when the projection is as it was, else none yet. */
export function drawnFor(layer: RegionLayer, projection: GeoProjection, sphere: RegionSphere | null): DrawnCache {
  const count = layer.regions.length
  let cache = drawnCache.get(layer)
  if (!cache || cache.paths.length !== count) drawnCache.set(layer, cache = {key: '', box: layerBox(layer), geometry: new Array(count), paths: new Array(count), centroids: new Array(count)})
  const key = drawnKey(projection, cache.box, sphere)
  if (cache.key !== key) {cache.key = key; cache.paths = new Array(count); cache.centroids = new Array(count); cache.given = undefined; cache.view = undefined; cache.plane = undefined}
  return cache
}
/**
 * The path of a region under the cache's projection. A region that lies wholly outside what
 * the projection shows (the clip circle or clip rectangle of a projection of a sphere, the clip
 * rectangle of a plane frame) gets the empty path d3 would produce for it, without being
 * projected; of a region of a sphere that is partly in view, d3 is given what the view needs
 * (`RegionSphere.given`), which makes the same path. Under a plane frame, a region whose shape can leave no mark in `window`, and which
 * the clip rectangle does not cut, is not projected either and gets the `unseen` path, until a
 * call with another window, or none, finds it in view; its label point is ruled out only when
 * the label cannot reach the window, and is left for d3 to work out otherwise. Under a
 * projection of a sphere, a region that `RegionSphere.given` finds off the canvas gets the
 * `unseen` path the same way, and its label point is left for d3 (#68).
 */
function drawnPath(cache: DrawnCache, i: number, region: Region, projection: GeoProjection, sphere: RegionSphere | null, spherical: boolean, window: CanvasWindow | null): Path2D {
  let path = cache.paths[i]
  const same = cache.geometry[i] === region.geometry
  if (path && path !== unseen && same) return path
  // A label point that d3 worked out holds while the projection and the geometry do; one that was ruled out is judged again.
  if (!same || cache.centroids[i] === NOWHERE) cache.centroids[i] = undefined
  cache.geometry[i] = region.geometry
  let given: Polygon | MultiPolygon | null | undefined = region.geometry
  if (spherical) {
    // Without the sphere's part, d3 is given every region as it is.
    if (sphere) {
      given = sphere.given(cache, i, given, projection)
      if (given === undefined) return cache.paths[i] = unseen ??= new Path2D()
      if (!given) {
        cache.centroids[i] = NOWHERE
        return cache.paths[i] = nothing ??= new Path2D()
      }
    }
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
  geoPath(projection, path as unknown as CanvasRenderingContext2D)(given)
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

/** A region's name at a point, with its halo under it when the theme gives one (0.27.0). @internal */
export function nameText(ctx: Painter, text: string, x: number, y: number, colors: Pick<ReturnType<typeof regionColors>, 'halo' | 'haloWidth'>): void {
  if (colors.halo && colors.haloWidth > 0) {
    ctx.save(); ctx.lineWidth = colors.haloWidth; ctx.lineJoin = 'round'; ctx.strokeStyle = colors.halo; ctx.strokeText(text, x, y); ctx.restore()
  }
  ctx.fillText(text, x, y)
}

/** `drawRegions` and `drawPlaneRegions`: with the sphere's part, or without it. */
export function drawRegionsWith(sphere: RegionSphere | null, ctx: Painter, projection: GeoProjection, layer: RegionLayer, style: RegionStyle = {}): {region: Region; path: Path2D}[] {
  const regions = layer.regions, colors = regionColors(style.theme)
  const cache = drawnFor(layer, projection, sphere)
  const depths = style.depth === undefined ? null : parentDepths(regions)
  const spherical = isSpherical(projection)
  const drawn: {region: Region; path: Path2D}[] = []
  ctx.save()
  let window: CanvasWindow | null = null
  if (!spherical && !style.unculled) {
    // Labels are measured as they will be drawn.
    if (style.label) {ctx.font = style.font ?? colors.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'}
    window = windowOf(ctx, style)
  }
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i]
    if (depths && depths[i] !== style.depth) continue
    const path = drawnPath(cache, i, region, projection, sphere, spherical, window)
    drawn.push({region, path})
    if (path === nothing || path === unseen) continue
    const asked = style.fill ? style.fill(region) : undefined
    const fill = asked === undefined ? (region.kind === 'water' ? colors.water : colors.land) : asked
    if (fill) {ctx.globalAlpha = style.fillOpacity ?? colors.fillOpacity; ctx.fillStyle = fill; ctx.fill(path, 'evenodd')}
    const selected = region.id === style.selected, hovered = !selected && region.id === style.hovered
    const base = style.strokeWidth ?? colors.strokeWidth
    // A canvas ignores a line width of zero and keeps the one it had: no outline is drawn then.
    const width = selected ? colors.selectedWidth ?? base * 2.5 : hovered ? colors.hoveredWidth ?? base * 1.6 : base
    if (!(width > 0)) continue
    ctx.globalAlpha = 1; ctx.strokeStyle = selected ? colors.selected : hovered && colors.hovered && !style.stroke ? colors.hovered : style.stroke ?? colors.stroke
    ctx.lineWidth = width
    ctx.stroke(path)
  }
  if (style.label) {
    ctx.font = style.font ?? colors.font; ctx.fillStyle = style.labelColor ?? colors.labelColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const centroid = geoPath(projection).centroid
    for (let i = 0; i < regions.length; i++) {
      const region = regions[i]
      if (depths && depths[i] !== style.depth) continue
      const text = style.label(region)
      if (!text) continue
      // Of what d3 was given for the path: what it shows of the region is the same, and so is its label point.
      const [x, y] = cache.centroids[i] ??= centroid(sphere && spherical ? sphere.label(cache, i, region.geometry) : region.geometry)
      if (Number.isFinite(x) && Number.isFinite(y)) nameText(ctx, text, x, y, colors)
    }
  }
  ctx.restore()
  return drawn
}

/**
 * Topmost drawn region under a pixel. The pixel is in CSS pixels of the projection's output, measured from the top
 * left of the canvas (`event.offsetX`, `clientX - rect.left`): the units the paths of `drawRegions` are built in. The
 * context's transform is reset for the test, so a canvas scaled by its device pixel ratio answers the same; never pass
 * device pixels. `pathPicker` of `./overlays/pick` (0.17.0) does the same with lines and a tolerance.
 */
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
   * The rectangle the draw will show, `[x0, y0, x1, y1]` in the pixels of the projection's
   * output (for a canvas drawn on at its own size, `[0, 0, width, height]`), under a plane frame
   * and, since 0.15.8, under a projection of a sphere without a clip rectangle. Regions well
   * outside it are not prepared; the draw builds what it shows of them after all.
   */
  view?: readonly [number, number, number, number]
  /** As `RegionStyle.polar`, for `warmRegionPaths`: pass what the draw will. */
  polar?: RegionStyle['polar']
}
/** `warmRegionPaths` and `warmPlaneRegionPaths`: with the sphere's part, or without it. */
export async function warmRegionPathsWith(sphere: RegionSphere | null, projection: GeoProjection, layer: RegionLayer, options: WarmRegionOptions = {}): Promise<boolean> {
  const regions = layer.regions
  const cache = drawnFor(layer, projection, sphere)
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
    drawnPath(cache, i, region, projection, sphere, spherical, window)
    if (centroid && cache.paths[i] !== unseen) cache.centroids[i] ??= centroid(sphere && spherical ? sphere.label(cache, i, region.geometry) : region.geometry)
    const turn = pause()
    if (turn) {
      await turn
      // A draw under another projection, or the projection moved in place, started over meanwhile.
      if (drawnCache.get(layer) !== cache || cache.paths !== paths || drawnKey(projection, cache.box, sphere) !== key) return false
    }
  }
  return drawnCache.get(layer) === cache && cache.paths === paths
}

/**
 * `drawRegions` for pages that draw only plane frames (`planeFrameProjection`, or any projection
 * without `rotate`), without the part for projections of a sphere, which a bundler then leaves
 * out: as `planeGeometry` is to `viewGeometry`. Under a plane frame it draws, returns and keeps
 * exactly what `drawRegions` does, culling included, and the two share the paths they keep.
 * Under a projection of a sphere it gives d3 every region as it is: rings are not wound for the
 * sphere, so a ring that runs counter-clockwise is drawn as the rest of the globe, and nothing is
 * left out; use `drawRegions` there.
 */
export function drawPlaneRegions(ctx: Painter, projection: GeoProjection, layer: RegionLayer, style: RegionStyle = {}): {region: Region; path: Path2D}[] {
  return drawRegionsWith(null, ctx, projection, layer, style)
}

/** `warmRegionPaths` for `drawPlaneRegions`: the paths it needs, built in time slices. */
export function warmPlaneRegionPaths(projection: GeoProjection, layer: RegionLayer, options: WarmRegionOptions = {}): Promise<boolean> {
  return warmRegionPathsWith(null, projection, layer, options)
}
