// What the definitions of the catalogue share: measured bounds and the shape of a definition. Each definition lives in
// a module of its own (`by-id/<id>.ts`, the entry `/projections/<id>`), so a page can load one without the rest.
import type {GeoProjection} from 'd3-geo'
import {visiblePointProjector, type ProjectionDefinition, type ProjectionFamily, type ProjectionProperty, type UnitBounds} from '../core/projection'
import type {ExtendedProjectionId, LonLat} from '../core/types'

function destination(distance: number, azimuth: number): LonLat {
  const r = distance * Math.PI / 180, a = azimuth * Math.PI / 180
  return [Math.atan2(Math.sin(a) * Math.sin(r), Math.cos(r)) * 180 / Math.PI, Math.asin(Math.sin(r) * Math.cos(a)) * 180 / Math.PI]
}
/**
 * The bounds of the world a projection draws at scale 1, translate [0, 0], no rotation and centre [0, 0], measured
 * by projecting every whole degree of the latitude range (and the edge of its clip circle) through d3's clipping.
 */
export function measureUnitBounds(create: () => GeoProjection, latitudeRange: readonly [number, number] = [-90, 90]): UnitBounds {
  const projection = create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0]).clipExtent(null)
  const visible = visiblePointProjector(projection)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = (point: LonLat) => {
    const pixel = visible(point)
    if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) return
    if (pixel[0] < x0) x0 = pixel[0]
    if (pixel[0] > x1) x1 = pixel[0]
    if (pixel[1] < y0) y0 = pixel[1]
    if (pixel[1] > y1) y1 = pixel[1]
  }
  const [south, north] = latitudeRange
  for (let lon = -180; lon <= 180; lon++) {
    for (let lat = Math.ceil(south); lat <= north; lat++) add([lon, lat])
    add([lon, south]); add([lon, north])
  }
  const angle = projection.clipAngle()
  if (angle) for (let azimuth = 0; azimuth < 360; azimuth += .25) add(destination(angle - 1e-6, azimuth))
  if (!(x1 > x0 && y1 > y0)) throw Error('The projection draws no measurable world')
  return [[x0, y0], [x1, y1]]
}
/** Bounds measured once, when first asked for. */
export function measuredBounds(create: () => GeoProjection, latitudeRange?: readonly [number, number]): () => UnitBounds {
  let bounds: UnitBounds | undefined
  return () => bounds ??= measureUnitBounds(create, latitudeRange)
}

type Options = Partial<Pick<ProjectionDefinition, 'camera' | 'latitudeRange' | 'frame'>> & {window?: UnitBounds}
export const define = (id: ExtendedProjectionId, en: string, zh: string, family: ProjectionFamily, properties: ProjectionProperty[], create: () => GeoProjection, {window, ...options}: Options = {}): ProjectionDefinition =>
  ({id, name: {en, zh}, family, properties, create, camera: 'rotate', ...options, bounds: window ? () => window : measuredBounds(create, options.latitudeRange)})
export const normal = {camera: 'longitude'} as const
// π written out: Bun keeps `-Math.PI` in a bundle as if it could run code, and the call around it.
export const PI = 3.141592653589793
