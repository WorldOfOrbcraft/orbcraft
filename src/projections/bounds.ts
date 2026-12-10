// Bounds of a projection measured through d3's clipping, for a definition made outside the catalogue. The catalogue's
// definitions (`by-id/<id>.ts`) carry theirs written out, measured by this (a unit test measures them again), so that an
// entry `/projections/<id>` shares no module with another and a page that loads one on demand loads one chunk.
import type {GeoProjection} from 'd3-geo'
import {visiblePointProjector, type UnitBounds} from '../core/projection'
import type {LonLat} from '../core/types'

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

