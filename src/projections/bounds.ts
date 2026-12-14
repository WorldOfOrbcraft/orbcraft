// Bounds of a projection measured through d3's clipping, for a definition made outside the catalogue. The catalogue's
// definitions (`by-id/<id>.ts`) carry theirs written out, measured by this (a unit test measures them again), so that an
// entry `/projections/<id>` shares no module with another and a page that loads one on demand loads one chunk.
import type {GeoProjection} from 'd3-geo'
import {visiblePointProjector, type UnitBounds} from '../core/projection'
import type {LonLat} from '../core/types'
import {RAD} from '../core/angles'
import {destinationByAngle} from '../core/sphereMath'

const ORIGIN: LonLat = [0, 0]
/** The point `distance` degrees from [0, 0] at the azimuth (core/sphereMath). */
const destination = (distance: number, azimuth: number): LonLat => destinationByAngle(ORIGIN, azimuth, distance * RAD)
// The eight directions of a step on the grid of longitude and latitude.
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
/**
 * The bounds of the world a projection draws at scale 1, translate [0, 0], no rotation and centre [0, 0], measured
 * through d3's clipping: every whole degree of the latitude range (and the edge of its clip circle) is projected, and
 * from the point that lies farthest out on each side, and from the next three that lie more than 2° from those taken,
 * the measure climbs between the degrees (a search by steps from half a degree down to 10⁻⁹°, within the longitudes
 * ±180° and the latitude range), so that an extremum that falls between whole degrees is not missed. Since 0.15.6;
 * before, the whole degrees alone fell short by up to 3.7 · 10⁻⁵ of the extent (Bonne's southern edge).
 */
export function measureUnitBounds(create: () => GeoProjection, latitudeRange: readonly [number, number] = [-90, 90]): UnitBounds {
  const projection = create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0]).clipExtent(null)
  const visible = visiblePointProjector(projection), angle = projection.clipAngle()
  const [south, north] = latitudeRange
  // A point by longitude and latitude, or (`polar`) by its distance from the centre and azimuth, which is how the edge
  // of a clip circle is followed.
  const at = (u: number, v: number, polar?: boolean) => {
    const pixel = visible(polar ? destination(u, v) : [u, v])
    return pixel && Number.isFinite(pixel[0]) && Number.isFinite(pixel[1]) ? pixel : null
  }
  // Every point drawn, as u, v, x, y, polar.
  const points: [number, number, number, number, boolean][] = []
  const add = (u: number, v: number, polar = false) => {
    const pixel = at(u, v, polar)
    if (pixel) points.push([u, v, pixel[0], pixel[1], polar])
  }
  for (let lon = -180; lon <= 180; lon++) {
    for (let lat = Math.ceil(south); lat <= north; lat++) add(lon, lat)
    add(lon, south); add(lon, north)
  }
  if (angle) for (let azimuth = 0; azimuth < 360; azimuth += .25) add(angle - 1e-6, azimuth, true)
  // Each side as the largest of a signed coordinate: −x, −y, x, y.
  const bounds = [-1, -1, 1, 1].map((sign, side) => {
    const axis = (2 + (side & 1)) as 2 | 3, value = (u: number, v: number, polar: boolean) => {
      const pixel = at(u, v, polar)
      return pixel ? sign * pixel[axis - 2] : -Infinity
    }
    // The farthest point, then the farthest of those more than 0.03 (about 2° of the sphere) from every one taken.
    const starts: typeof points = []
    for (let k = 0; k < 4; k++) {
      let start: typeof points[number] | undefined
      for (const point of points) if ((!start || sign * point[axis] > sign * start[axis]) && starts.every(taken => Math.abs(taken[2] - point[2]) + Math.abs(taken[3] - point[3]) > .03)) start = point
      if (start) starts.push(start)
    }
    let best = -Infinity
    for (let [u, v, , , polar] of starts) {
      let most = value(u, v, polar)
      for (let step = .5; step > 1e-9;) {
        let moved = false
        for (const [du, dv] of STEPS) {
          const a = polar ? Math.min(angle! - 1e-9, u + du * step) : Math.max(-180, Math.min(180, u + du * step))
          const b = polar ? v + dv * step : Math.max(south, Math.min(north, v + dv * step)), w = value(a, b, polar)
          if (w > most) {most = w; u = a; v = b; moved = true}
        }
        if (!moved) step /= 2
      }
      if (most > best) best = most
    }
    return sign * best
  })
  const [x0, y0, x1, y1] = bounds
  if (!(x1 > x0 && y1 > y0)) throw Error('The projection draws no measurable world')
  return [[x0, y0], [x1, y1]]
}
/** Bounds measured once, when first asked for. */
export function measuredBounds(create: () => GeoProjection, latitudeRange?: readonly [number, number]): () => UnitBounds {
  let bounds: UnitBounds | undefined
  return () => bounds ??= measureUnitBounds(create, latitudeRange)
}
