// Derived from Homo shared/map.ts and Evo src/utils/mapProjection.ts.
import {geoEqualEarth, geoMercator, geoOrthographic, geoEquirectangular, geoNaturalEarth1, type GeoProjection} from 'd3-geo'
import {coreProjectionIds} from './projectionIds'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type LonLat, type ProjectionId, type Viewport, type ZoomLimits} from './types'

export const projections: readonly ProjectionId[] = coreProjectionIds
export const MERCATOR_LATITUDE_LIMIT = 85.0511287798066
/** Wrap an angle into [start, start + period), e.g. `wrapAngle(-10)` is 350 and `wrapAngle(x, 2 * Math.PI)` wraps radians. */
export function wrapAngle(value: number, period = 360, start = 0): number {const r = (value - start) % period; const wrapped = (r < 0 ? r + period : r) + start; return wrapped >= start + period ? start : wrapped}
/** Wrap an angle into (-period / 2, period / 2], e.g. a signed anomaly or heading difference. */
export function wrapSigned(value: number, period = 360): number {const half = period / 2; const r = value % period; const wrapped = r > half ? r - period : r <= -half ? r + period : r; return wrapped === 0 ? 0 : wrapped}
export function wrapLongitude(value: number): number {return ((value + 180) % 360 + 360) % 360 - 180}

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
   * The world at scale 1, translate [0, 0], no rotation and centre [0, 0]; when given, the map is clipped to it as
   * well as to the viewport. `measureUnitBounds` of `./projections` measures it from the projection.
   */
  bounds?(): UnitBounds
  /** Sets the clip extent itself after the common settings (the Mercator band of 0.14). */
  finish?(projection: GeoProjection, camera: Camera, viewport: Viewport, worldWidth: number): void
}

const definitions = new Map<string, ProjectionDefinition>()
// The range of the last kind asked for: invertPoint runs once per raster pixel. An unregistered kind keeps the
// whole sphere, as any kind but Mercator did before the catalogue.
let rangeKind = '', rangeSouth = -90, rangeNorth = 90
/** Make a projection known to createProjection and the functions that take a ProjectionId. */
export function registerProjection(definition: ProjectionDefinition): void {
  const existing = definitions.get(definition.id)
  if (existing && existing !== definition) throw Error(`Projection ${definition.id} is already registered`)
  definitions.set(definition.id, definition)
  rangeKind = ''
}
export function projectionDefinition(id: ProjectionId): ProjectionDefinition | undefined {return definitions.get(id)}
/** The ids createProjection takes now: the core five and whatever has been registered since. */
export function registeredProjections(): ProjectionId[] {return [...definitions.keys()] as ProjectionId[]}
function definitionOf(id: ProjectionId): ProjectionDefinition {
  const definition = definitions.get(id)
  if (!definition) throw Error(`Unknown projection ${id}: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections`)
  return definition
}

function unitWidth(definition: ProjectionDefinition): number {
  if (definition.unitWidth !== undefined) return definition.unitWidth
  if (!definition.bounds) throw Error(`Projection ${definition.id} gives neither unitWidth nor bounds`)
  const [[x0], [x1]] = definition.bounds()
  return x1 - x0
}

function finishMercator(projection: GeoProjection, camera: Camera, viewport: Viewport, worldWidth: number) {
  const north = projection([camera.longitude, MERCATOR_LATITUDE_LIMIT])!, south = projection([camera.longitude, -MERCATOR_LATITUDE_LIMIT])!
  projection.clipExtent([[Math.max(0, viewport.width / 2 - worldWidth / 2), Math.max(0, north[1])], [Math.min(viewport.width, viewport.width / 2 + worldWidth / 2), Math.min(viewport.height, south[1])]])
}
const core = (id: ProjectionId, en: string, zh: string, family: ProjectionFamily, properties: ProjectionProperty[], create: () => GeoProjection, width: number, extra: Partial<ProjectionDefinition> = {}): ProjectionDefinition =>
  ({id, name: {en, zh}, family, properties, create, camera: 'rotate', unitWidth: width, ...extra})
/** The five projections of 0.14, with the scale divisors and clipping they had then. */
export const coreProjectionDefinitions: readonly ProjectionDefinition[] = [
  core('equal-earth', 'Equal Earth', '等积地球', 'pseudocylindrical', ['equal-area'], geoEqualEarth, 5.413259967393),
  core('mercator', 'Mercator', '墨卡托', 'cylindrical', ['conformal'], geoMercator, 2 * Math.PI,
    {camera: 'longitude', latitudeRange: [-MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT], finish: finishMercator}),
  core('orthographic', 'Orthographic', '正射', 'azimuthal', [], () => geoOrthographic().clipAngle(90), Math.PI),
  core('equirectangular', 'Equirectangular', '等距圆柱', 'cylindrical', ['equidistant'], geoEquirectangular, 2 * Math.PI),
  core('natural-earth', 'Natural Earth', '自然地球', 'pseudocylindrical', ['compromise'], geoNaturalEarth1, 5.471),
]
for (const definition of coreProjectionDefinitions) registerProjection(definition)

function latitudeRange(kind: ProjectionId) {
  if (kind !== rangeKind) {const range = definitions.get(kind)?.latitudeRange ?? [-90, 90]; rangeKind = kind; rangeSouth = range[0]; rangeNorth = range[1]}
}
export function normalizeCamera(camera: Camera, kind: ProjectionId, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  latitudeRange(kind)
  return {longitude: wrapLongitude(camera.longitude), latitude: Math.max(rangeSouth, Math.min(rangeNorth, camera.latitude)), zoom: Math.max(limits.min, Math.min(limits.max, camera.zoom))}
}
export function createProjection(kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  const definition = definitionOf(kind)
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
/** Share the projection clip stream with vector paths; direct calls do not clip. */
export function visiblePointProjector(projection: GeoProjection): (point: LonLat) => Pixel | null {
  let result: Pixel | null = null
  const stream = projection.stream({point(x, y) {result = [x, y]}, lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}})
  return point => {result = null; stream.point(point[0], point[1]); return result}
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
export function panCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, dx: number, dy: number, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  let next = camera
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 24))
  for (let i = 0; i < steps; i++) {
    const point = invertPoint(createProjection(kind, next, viewport), kind, [viewport.width / 2 - dx / steps, viewport.height / 2 - dy / steps])
    if (point) next = normalizeCamera({...next, longitude: point[0], latitude: point[1]}, kind, limits)
  }
  return next
}
export function zoomCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, zoom: number, anchor: Pixel, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const point = invertPoint(createProjection(kind, camera, viewport), kind, anchor)
  let next = normalizeCamera({...camera, zoom}, kind, limits)
  if (!point) return next
  for (let i = 0; i < 10; i++) {
    const pixel = createProjection(kind, next, viewport)(point)!
    const dx = anchor[0] - pixel[0], dy = anchor[1] - pixel[1]
    if (Math.hypot(dx, dy) < .05) break
    next = panCamera(next, kind, viewport, dx, dy, limits)
  }
  return next
}

/** `longitude` shifted by whole turns to lie within 180 degrees of `reference`
 * (a difference of exactly ±180 is kept), e.g. to unwrap points near a camera centre.
 */
export function nearestLongitude(longitude: number, reference: number): number {
  const difference = longitude - reference
  if (difference > 180) return longitude - 360 * Math.ceil((difference - 180) / 360)
  if (difference < -180) return longitude + 360 * Math.ceil((-180 - difference) / 360)
  return longitude
}

/** Degrees east of the antimeridian in [0, 360): `((longitude + 180) % 360 + 360) % 360`,
 * e.g. to index a global grid whose first column starts at -180.
 */
export function antimeridianOffset(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360
}
