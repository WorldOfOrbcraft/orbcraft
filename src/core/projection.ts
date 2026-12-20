// Derived from Homo shared/map.ts and Evo src/utils/mapProjection.ts.
import {geoEqualEarth, geoMercator, geoOrthographic, geoEquirectangular, geoNaturalEarth1, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {RAD, wrapLongitude} from './angles'
import {streamPointProbe} from './streamProbe'
import {markBuiltInView} from './builtInViews'
import {equalEarthFrame, equirectangularFrame, mercatorFrame, naturalEarthFrame, orthographicFrame, registerProjectionFrame, type ProjectionFrame} from './frames'
import {coreProjectionIds} from './projectionIds'
import {latitudeRange, markCore, MERCATOR_LATITUDE_LIMIT, mercatorRange, rangeNorth, rangeSouth, nodeEnvWritten, registered} from './projectionRegistry'
declare const process: import('./projectionRegistry').BuildProcess
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type LonLat, type ProjectionId, type Viewport, type ZoomLimits} from './types'

export const projections: readonly ProjectionId[] = coreProjectionIds
// The registry lives in ./projectionRegistry since 0.15.5; it stays exported from here.
export {registerProjection, registeredProjections, MERCATOR_LATITUDE_LIMIT} from './projectionRegistry'
// The angle functions lived here until 0.15.1; they stay exported from here for the paths that imported them.
export {wrapAngle, wrapSigned, wrapLongitude, nearestLongitude, antimeridianOffset, shorterTurn, skyLongitude, fromSkyLongitude, wrapLongitudeTo, RAD, DEG, type LongitudeSeam, type LongitudeRange} from './angles'
// The stream probe and the unit-sphere arithmetic (0.23.0) live in their own modules and are exported from here.
export {streamProbe, streamPointProbe, type StreamProbe, type StreamProbeOptions, type ProbeProjection, type ProbeSink} from './streamProbe'
export {toUnitVector, fromUnitVector, fromUnitVectorTo, cross3, dot3, length3, vectorAngle, centralAngle, initialBearing, destinationByAngle, greatCircleInterpolator, interpolateGreatCircle, arcAngle, arcAngleOfVectors, type Vec3} from './sphereMath'

export type ProjectionFamily = 'cylindrical' | 'pseudocylindrical' | 'azimuthal' | 'conic' | 'pseudoconic' | 'polyconic' | 'miscellaneous'
/** Only the properties that hold for the whole map and are commonly stated for it. */
export type ProjectionProperty = 'equal-area' | 'conformal' | 'equidistant' | 'compromise'
/** Unit-scale bounds of a projected world: [[x0, y0], [x1, y1]] in d3 units (y down) for scale 1, centre [0, 0]. */
export type UnitBounds = [[number, number], [number, number]]
export interface ProjectionDefinition {
  id: ProjectionId
  name: {en: string; zh: string}
  family: ProjectionFamily
  properties: readonly ProjectionProperty[]
  /** A fresh d3 projection; createProjection sets rotate, centre, scale, translate, precision and clip extent. */
  create(): GeoProjection
  /**
   * How a camera turns the map: `rotate` turns the sphere so that the camera point lies at the centre of the
   * projection (an oblique aspect for a cylindrical map); `longitude` turns it only about the axis and moves the
   * centre along the central meridian, keeping the normal aspect (the parallels of a cylinder or a cone).
   */
  camera: 'rotate' | 'longitude'
  /** Southmost and northmost camera latitude, and the latitudes invertPoint returns. Default [-90, 90]. */
  latitudeRange?: readonly [number, number]
  /** Width of the world at scale 1; the width of `bounds` when absent. */
  unitWidth?: number
  /**
   * The scale of the map at the point a camera puts in the middle of the viewport, in units of the projection (at
   * scale 1) per radian of the sphere, as the root of the product of the two principal scales there: 1 where the map
   * is equal-area, the scale itself where it is conformal. A number where the camera turns the sphere (`camera:
   * 'rotate'`: the scale at [0, 0]); for a map that keeps the normal aspect, a function of the camera's latitude in
   * degrees (within `latitudeRange` and ±89.99°). `matchZoom` reads it; `measureCentreScale` of `./projections`
   * measures it for a definition made elsewhere. Added in 0.15.6.
   */
  centreScale?: number | ((latitude: number) => number)
  /**
   * The world at scale 1, translate [0, 0], no rotation and centre [0, 0]; when given, the map is clipped to it as
   * well as to the viewport. `measureUnitBounds` of `./projections` measures it from the projection.
   */
  bounds?(): UnitBounds
  /** Sets the clip extent itself after the common settings (the Mercator band of 0.14). */
  finish?(projection: GeoProjection, camera: Camera, viewport: Viewport, worldWidth: number): void
  /**
   * The formula by which the view culling of `/overlays` knows this map (`ProjectionFrame`), when it has the shape
   * the culling asks for. `registerProjection` and `createProjection` register it (`registerProjectionFrame`).
   */
  frame?: ProjectionFrame
  /**
   * 0.33: what a map cut into lobes is made of (`defineInterruptedProjection` of `./projections` sets it), so that the
   * row-wise inverse of `/terrain` can repeat d3-geo-projection's `interrupt` for it.
   */
  interrupted?: InterruptedLayout
}

/** What `ProjectionDefinition.interrupted` holds (0.33). */
export interface InterruptedLayout {
  /** The raw projection, d3's units, y up. */
  raw: GeoRawProjection
  /** The lobes of the northern and the southern hemisphere, west to east, each [[west, tip], [centre, pole], [east,
   * tip]] in radians, as d3-geo-projection's `interrupt` takes them. */
  lobes: readonly (readonly (readonly (readonly [number, number])[])[])[]
  /** Whether the raw projection is declared pseudocylindrical (`InterruptedOptions.pseudocylindrical`). */
  pseudocylindrical: boolean
  /** The raw projection's arithmetic row by row, bit for bit, where the library has it (`RawRows`). */
  rows?: () => RawRows
}

/**
 * A pseudocylindrical raw projection row by row (0.33), each value the same double as the raw projection's own calls.
 * Fields are written by `row` and `at`, so that the per-pixel calls take one division or product.
 */
export interface RawRows {
  /** Takes raw y for the inverse; `phi` becomes `raw.invert(x, y)[1]`, the same for every x. */
  row(y: number): void
  phi: number
  /** `raw.invert(x, y)[0]` for the y given to `row`. */
  lambda(x: number): number
  /** Takes the latitude φ for the forward map; `y` becomes `raw(λ, φ)[1]`, the same for every λ. */
  at(phi: number): void
  y: number
  /** `raw(λ, φ)[0]` for the φ given to `at`. */
  x(lambda: number): number
}

// The core five are looked up in coreProjectionDefinitions on first use, and only what is registered beyond them is
// kept by the registry (`./projectionRegistry`): a bundle of normalizeCamera, invertPoint, registerProjection or
// registeredProjections carries no d3 projection.
let core: Map<string, ProjectionDefinition> | undefined
function coreDefinition(id: string): ProjectionDefinition | undefined {
  core ??= new Map(coreProjectionDefinitions.map(definition => [definition.id, definition]))
  return core.get(id)
}
export function projectionDefinition(id: ProjectionId): ProjectionDefinition | undefined {return coreDefinition(id) ?? registered.get(id)}
// The message of an unknown projection is written once (`registeredOf`), so that a bundle of createProjection and
// matchZoom or fitZoom carries it once.
const definitionOf = (id: ProjectionId): ProjectionDefinition => coreDefinition(id) ?? registeredOf(id)

function unitWidth(definition: ProjectionDefinition): number {
  if (definition.unitWidth !== undefined) return definition.unitWidth
  if (!definition.bounds) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Projection ${definition.id} gives neither unitWidth nor bounds` : definition.id)
  const [[x0], [x1]] = definition.bounds()
  return x1 - x0
}

function finishMercator(projection: GeoProjection, camera: Camera, viewport: Viewport, worldWidth: number) {
  const north = projection([camera.longitude, MERCATOR_LATITUDE_LIMIT])!, south = projection([camera.longitude, -MERCATOR_LATITUDE_LIMIT])!
  projection.clipExtent([[Math.max(0, viewport.width / 2 - worldWidth / 2), Math.max(0, north[1])], [Math.min(viewport.width, viewport.width / 2 + worldWidth / 2), Math.min(viewport.height, south[1])]])
}
// 2π written out: Bun keeps `2 * Math.PI` in a bundle as if it could run code, and the array with it.
const TAU = 6.283185307179586
// Plain literals in a pure call (marking them as the core's for registerProjection), so that a bundler leaves them out
// where nothing reads them.
/** The five projections of 0.14, with the scale divisors and clipping they had then. */
export const coreProjectionDefinitions: readonly ProjectionDefinition[] = /*#__PURE__*/ markCore([
  {id: 'equal-earth', name: {en: 'Equal Earth', zh: '等积地球'}, family: 'pseudocylindrical', properties: ['equal-area'], create: geoEqualEarth, camera: 'rotate', unitWidth: 5.413259967393, frame: equalEarthFrame},
  {id: 'mercator', name: {en: 'Mercator', zh: '墨卡托'}, family: 'cylindrical', properties: ['conformal'], create: geoMercator, camera: 'longitude', unitWidth: TAU,
    latitudeRange: mercatorRange, finish: finishMercator, frame: mercatorFrame},
  {id: 'orthographic', name: {en: 'Orthographic', zh: '正射'}, family: 'azimuthal', properties: [], create: () => geoOrthographic().clipAngle(90), camera: 'rotate', unitWidth: Math.PI, frame: orthographicFrame},
  {id: 'equirectangular', name: {en: 'Equirectangular', zh: '等距圆柱'}, family: 'cylindrical', properties: ['equidistant'], create: geoEquirectangular, camera: 'rotate', unitWidth: TAU, frame: equirectangularFrame},
  {id: 'natural-earth', name: {en: 'Natural Earth', zh: '自然地球'}, family: 'pseudocylindrical', properties: ['compromise'], create: geoNaturalEarth1, camera: 'rotate', unitWidth: 5.471, frame: naturalEarthFrame},
])

export function normalizeCamera(camera: Camera, kind: ProjectionId, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  latitudeRange(kind)
  return {longitude: wrapLongitude(camera.longitude), latitude: Math.max(rangeSouth, Math.min(rangeNorth, camera.latitude)), zoom: Math.max(limits.min, Math.min(limits.max, camera.zoom))}
}
export function createProjection(kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  // 0.31: recorded as built in (./builtInViews), so that a raster painter given only this projection finds its camera
  // and takes the row-wise inverse of terrain/projectedRows; any later change to it makes it unknown again.
  return markBuiltInView(buildProjection(kind, camera, viewport), kind, camera, viewport)
}
/** createProjection without the record as a built-in view (0.45), for projections that never leave this module. */
function buildProjection(kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  const definition = definitionOf(kind)
  // The view culling knows a map that has been made here by its formula.
  if (definition.frame) registerProjectionFrame(definition.frame)
  const normal = normalizeCamera(camera, kind), {longitude, latitude, zoom} = normal
  const worldWidth = 256 * 2 ** zoom
  const projection = definition.create()
  const along = definition.camera === 'longitude', scale = worldWidth / unitWidth(definition)
  projection.rotate(along ? [-longitude, 0, 0] : [-longitude, -latitude, 0])
    .center(along ? [0, latitude] : [0, 0])
    .scale(scale).translate([viewport.width / 2, viewport.height / 2]).precision(.5)
    .clipExtent([[0, 0], [viewport.width, viewport.height]])
  if (definition.finish) definition.finish(projection, normal, viewport, worldWidth)
  else if (definition.bounds) {
    const [[x0, y0], [x1, y1]] = definition.bounds()
    // The centre moves the map by its own unit position, as d3 does.
    const origin = along ? definition.create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0])([0, latitude])! : [0, 0]
    const tx = viewport.width / 2 - scale * origin[0], ty = viewport.height / 2 - scale * origin[1]
    const left = Math.max(0, tx + scale * x0), top = Math.max(0, ty + scale * y0)
    projection.clipExtent([[left, top], [Math.max(left, Math.min(viewport.width, tx + scale * x1)), Math.max(top, Math.min(viewport.height, ty + scale * y1))]])
  }
  return projection
}
/** Share the projection clip stream with vector paths; direct calls do not clip. `streamPointProbe(projection).project`. */
export function visiblePointProjector(projection: GeoProjection): (point: LonLat) => Pixel | null {
  return streamPointProbe(projection).project
}
export function invertPoint(projection: GeoProjection, kind: ProjectionId, pixel: Pixel, projectVisible = visiblePointProjector(projection)): LonLat | null {
  // Runs once per raster pixel: no closures or extra arrays on this path.
  if (!projection.invert) return null
  latitudeRange(kind)
  const point = projection.invert(pixel)
  if (!point) return null
  const longitude = point[0], latitude = point[1]
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || (point.length > 2 && !point.every(Number.isFinite))) return null
  if (latitude < rangeSouth || latitude > rangeNorth) return null
  const visible = projectVisible(point)
  if (!visible) return null
  // The root of the squares rather than Math.hypot, which takes ten times as long.
  const dx = visible[0] - pixel[0], dy = visible[1] - pixel[1]
  if (Math.sqrt(dx * dx + dy * dy) > .1) return null
  // d3 returns a fresh array; reuse it for the wrapped result.
  point[0] = wrapLongitude(longitude)
  return point as LonLat
}
// The world each of the core five draws at scale 1 and centre [0, 0], as [[x0, y0], [x1, y1]]: d3's outline of the
// sphere (Mercator's clipped to its square band), written out so that fitZoom brings no projection to a bundle. A
// unit test holds these to the closed forms (Equal Earth 2π / (√3 A1) by the height at l = π/3, Natural Earth
// π · 0.8707 by its polynomial at φ = π/2, Mercator π, the orthographic disc 1, equirectangular π by π/2).
const coreWorlds: Readonly<Record<string, UnitBounds>> = {
  'equal-earth': [[-2.7066299836960748, -1.3173627591574133], [2.7066299836960748, 1.3173627591574133]],
  mercator: [[-3.141592653589793, -3.141592653589793], [3.141592653589793, 3.141592653589793]],
  orthographic: [[-1, -1], [1, 1]],
  equirectangular: [[-3.141592653589793, -1.5707963267948966], [3.141592653589793, 1.5707963267948966]],
  'natural-earth': [[-2.735384723480633, -1.422390506730596], [2.735384723480633, 1.422390506730596]],
}
const coreUnitWidths: Readonly<Record<string, number>> = {'equal-earth': 5.413259967393, mercator: TAU, orthographic: Math.PI, equirectangular: TAU, 'natural-earth': 5.471}
/**
 * The zoom at which the whole world of a projection fits the viewport, `margin` CSS pixels clear of every edge, with
 * the camera at longitude 0, latitude 0 (the centre of the viewport is the projection of [0, 0]). A world that does
 * not lie evenly about that point (the conics, Bonne) is fitted by its farther side, so it fits but may not fill the
 * viewport. The world is what createProjection draws: d3's outline of the sphere for the core five (Mercator its
 * square), `bounds()` for the rest; at zoom z it is 256 · 2^z pixels wide when `bounds` sets the width. Not clamped to
 * any zoom limits: normalizeCamera does that.
 */
export function fitZoom(kind: ProjectionId, viewport: Viewport, margin = 0): number {
  let world = coreWorlds[kind], width = coreUnitWidths[kind]
  if (!world) {
    const definition = registeredOf(kind)
    if (!definition.bounds) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Projection ${kind} gives no bounds to fit` : kind)
    world = definition.bounds()
    width = unitWidth(definition)
  }
  const [[x0, y0], [x1, y1]] = world
  const halfWidth = viewport.width / 2 - margin, halfHeight = viewport.height / 2 - margin
  if (!(halfWidth > 0 && halfHeight > 0)) throw RangeError('The margin leaves no room in the viewport')
  // At zoom z a unit of the projection is 256 · 2^z / width pixels.
  const fit = Math.min(halfWidth / Math.max(-x0, x1), halfHeight / Math.max(-y0, y1)) * width / 256
  return Math.log2(fit)
}
/** A definition registered beyond the core five, or the error of an unknown projection. */
function registeredOf(kind: ProjectionId): ProjectionDefinition {
  const definition = registered.get(kind)
  if (!definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Unknown projection ${kind}: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections` : kind)
  return definition
}

// The scale at the middle of the map in units of the projection per radian (`centreScale`) over the width of the world
// at scale 1 (`unitWidth`), of the core five but Mercator and of the four azimuthal maps of the catalogue whose scale
// there has a closed form, so that matchZoom knows these without their definitions: a site may match the zoom of an
// azimuthal map before its module `/projections/<id>` has come. Equal Earth is equal-area, the orthographic and
// equirectangular maps keep the scale at their middle, and Natural Earth's is the root of the product of the first
// terms of its polynomials, 0.8707 along the equator and 1.007226 along the meridian. Of the azimuthal maps (the
// radius at the angle c from the centre: 2 sin(c/2), c, tan(c/2), tan c) the equal-area, equidistant and gnomonic
// maps keep the scale at their middle and the stereographic map halves it; their discs are clipped at 180° (4 and 2π
// wide), 142° (2 tan 71°) and 60° (2√3). Each number is the quotient as JavaScript computes it (since 0.15.9 written
// as one number, #59: 1 / 5.413259967393, 1 / π, 1 / 2π, 0.936478338350653 / 5.471, 1 / 4, 1 / 2π, 0.5 / 5.808421755351644,
// 1 / 2√3); a unit test holds these to the quotients, the definitions and the measured scales.
const zoomScales: Readonly<Record<string, number>> = {
  'equal-earth': 0.18473156767336912, orthographic: 0.3183098861837907, equirectangular: 0.15915494309189535, 'natural-earth': 0.17117132852324127,
  'azimuthal-equal-area': 0.25, 'azimuthal-equidistant': 0.15915494309189535, stereographic: 0.08608190332241633, gnomonic: 0.2886751345948129,
  // 0.25.0 (arda): the equal-area interrupted and star maps, 1 over the width of their bounds (one scale everywhere), so
  // that a site matches the zoom of one before its module has come; a unit test holds these to the definitions.
  'interrupted-homolosine': 0.15915494309137826, 'interrupted-mollweide': 0.17677669529327375, 'interrupted-sinusoidal': 0.15915494309137826,
  'gringorten-quincuncial': 0.2820946530743011,
}
/** 0.26.0: what `matchZoom` takes in place of a definition: a map's id and its scale as one number (`ProjectionChoice` of `./projections/catalog`). */
export interface ZoomScaled {
  id: ProjectionId
  zoomScale?: number
}
/**
 * The zoom at which a camera on the projection `to` shows the point in the middle of the viewport at the scale that
 * the camera shows it at on `from`, so that a site that changes the map keeps the scale of what the reader looks at.
 * The scale is that of an area (`ProjectionDefinition.centreScale`): where a map is not conformal it is not the same in
 * every direction, and the root of the product of the two is what matches. At zoom z a unit of a projection is 256 · 2^z / width
 * pixels (`unitWidth`), so the zoom changes by the log2 of the ratio of the widths over the ratio of the scales: from
 * an equirectangular map to the Lambert azimuthal equal-area map, which is 4 units wide and keeps the scale at its
 * middle, by log2(4 / 2π), a zoom out of log2(π / 2). The latitude is taken as `normalizeCamera` takes it on each
 * map; the zoom is `camera.zoom` as given, and what is returned is not clamped to any zoom limits. The viewport
 * changes nothing: createProjection scales a map by the zoom alone.
 *
 * Either map is an id, a definition, or (0.26.0) a choice of `./projections/catalog` that carries its `zoomScale`. An id must be registered, except those of the core five, of the azimuthal
 * equal-area, azimuthal equidistant, stereographic and gnomonic maps, and (0.25.0) of the interrupted homolosine,
 * Mollweide and sinusoidal maps and Gringorten's quincuncial map, which are known without their definitions (a
 * site may match the zoom of one before `/projections/<id>` has loaded); a definition (`definition` of
 * `/projections/<id>`, or one made by the site) need not be registered, and its latitude range is its own. Every
 * other map gives its scale as `centreScale` (since 0.15.6: the catalogue's carry it, the scales 0.15.5 measured on the
 * d3 projection at each call, and a definition made by a site without it is refused; `measureCentreScale` of
 * `/projections` measures it as 0.15.5 did).
 */
export function matchZoom(from: ProjectionId | ProjectionDefinition | ZoomScaled, to: ProjectionId | ProjectionDefinition | ZoomScaled, camera: Camera): number {
  const scale = (map: ProjectionId | ProjectionDefinition | ZoomScaled) => {
    const kind = typeof map === 'string' ? map : map.id, known = (typeof map === 'object' && (map as ZoomScaled).zoomScale) || zoomScales[kind]
    // sec φ, φ within Mercator's band as normalizeCamera takes it.
    if (kind === 'mercator') return 1 / Math.cos(Math.min(MERCATOR_LATITUDE_LIMIT, Math.abs(camera.latitude)) * RAD) / TAU
    if (known) return known
    const given = typeof map === 'string' ? registeredOf(map) : map as ProjectionDefinition, definition = given.centreScale === undefined ? registered.get(kind) ?? given : given, centre = definition.centreScale, [south, north] = definition.latitudeRange ?? [-90, 90]
    if (centre === undefined) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? `Projection ${kind} gives no centreScale` : kind)
    return (typeof centre === 'number' ? centre : centre(Math.max(south, -89.99, Math.min(north, 89.99, camera.latitude)))) / unitWidth(definition)
  }
  return camera.zoom + Math.log2(scale(from) / scale(to))
}
export function panCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, dx: number, dy: number, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  return panFrom(camera, kind, viewport, dx, dy, limits, undefined)
}
// 0.45: the camera functions make their projections with `buildProjection` (createProjection without its record as a
// built-in view: these never leave the function), and zoomCamera hands the projection it has just made at `next` to
// the first step of its pan, which made the same one again. Every projection is the one createProjection makes for
// that camera, so the cameras are those of 0.44 to the bit.
function panFrom(camera: Camera, kind: ProjectionId, viewport: Viewport, dx: number, dy: number, limits: ZoomLimits, first: GeoProjection | undefined): Camera {
  let next = camera
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 24))
  for (let i = 0; i < steps; i++) {
    const projection = i === 0 && first ? first : buildProjection(kind, next, viewport)
    const point = invertPoint(projection, kind, [viewport.width / 2 - dx / steps, viewport.height / 2 - dy / steps])
    if (point) next = normalizeCamera({...next, longitude: point[0], latitude: point[1]}, kind, limits)
  }
  return next
}
export function zoomCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, zoom: number, anchor: Pixel, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const point = invertPoint(buildProjection(kind, camera, viewport), kind, anchor)
  let next = normalizeCamera({...camera, zoom}, kind, limits)
  if (!point) return next
  for (let i = 0; i < 10; i++) {
    const projection = buildProjection(kind, next, viewport), pixel = projection(point)!
    const dx = anchor[0] - pixel[0], dy = anchor[1] - pixel[1]
    if (Math.hypot(dx, dy) < .05) break
    next = panFrom(next, kind, viewport, dx, dy, limits, projection)
  }
  return next
}

