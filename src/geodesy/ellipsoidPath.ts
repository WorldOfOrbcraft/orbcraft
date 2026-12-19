import type {LonLat} from '../core/types'
import type {Ellipsoid} from './ellipsoid'

// 0.35.0 (homo `shared/measure.ts`): a path of several positions on an ellipsoid. `Ellipsoid.inverse` and `direct` are
// one leg each; the measuring tool, the lengths of migration routes and the drawing of a geodesic route on a map of a
// sphere each walked the legs themselves.

/** One leg of a path: the geodesic between two consecutive positions. Bearings are degrees clockwise from north in (-180, 180], as `Ellipsoid.inverse`. */
export interface GeodesicLeg {
  /** Length in metres. */
  distance: number
  initialBearing: number
  finalBearing: number
}
/** The legs of a path and the sum of their lengths (metres). */
export interface GeodesicPath {
  legs: GeodesicLeg[]
  total: number
}

function checked(points: readonly LonLat[]): void {
  for (let i = 0; i < points.length; i++) {
    const point = points[i]
    if (!(Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90)) throw new RangeError(`Position ${i} is not a finite [longitude, latitude] with a latitude within ±90°`)
  }
}

/**
 * The shortest geodesic of the ellipsoid between each pair of consecutive positions (`Ellipsoid.inverse`), and their
 * total length in metres. Fewer than two positions give no legs and a total of 0. A route that wants each leg to be a
 * great circle of a sphere uses `sphereDistance` instead.
 * @throws RangeError for a position that is not finite, or whose latitude is beyond ±90°
 */
export function geodesicPath(ellipsoid: Ellipsoid, points: readonly LonLat[]): GeodesicPath {
  checked(points)
  const legs: GeodesicLeg[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const {distance, initialBearing, finalBearing} = ellipsoid.inverse(points[i - 1], points[i])
    legs.push({distance, initialBearing, finalBearing})
    total += distance
  }
  return {legs, total}
}

/** The length in metres of the geodesics between consecutive positions: `geodesicPath(ellipsoid, points).total`. */
export function geodesicPathLength(ellipsoid: Ellipsoid, points: readonly LonLat[]): number {
  return geodesicPath(ellipsoid, points).total
}

/** How `geodesicLine` samples. */
export interface GeodesicLineOptions {
  /** The longest stretch in metres between samples of a leg. Default 50 000. */
  step?: number
  /** The most parts one leg is cut into (a leg of a million metres with a step of one metre stays bounded). Default 512. */
  maxParts?: number
}

/**
 * The geodesics between consecutive positions as one `LineString`, each leg cut into parts no longer than `step`
 * metres, so that a map of a sphere draws the ellipsoid's path and not its own great circle between the ends. The
 * input positions are kept as they are, the cut ones are in [-180, 180], so a leg over the antimeridian jumps from one
 * side to the other, which d3 draws as the short way round on a sphere; for a plane, cut it at the antimeridian (the
 * line is not split). A single position gives a line of one position.
 * @throws RangeError for a step or maxParts that is not a positive number, or for a position that is not valid
 */
export function geodesicLine(ellipsoid: Ellipsoid, points: readonly LonLat[], options: GeodesicLineOptions = {}): GeoJSON.LineString {
  const step = options.step ?? 50_000, maxParts = options.maxParts ?? 512
  if (!(step > 0 && Number.isFinite(step))) throw new RangeError('step must be a positive number of metres')
  if (!(maxParts >= 1 && Number.isFinite(maxParts))) throw new RangeError('maxParts must be a number of parts, 1 or more')
  checked(points)
  const coordinates: LonLat[] = points.length ? [points[0]] : []
  for (let i = 1; i < points.length; i++) {
    const {distance, initialBearing} = ellipsoid.inverse(points[i - 1], points[i])
    const parts = Math.min(Math.floor(maxParts), Math.max(1, Math.ceil(distance / step)))
    for (let k = 1; k < parts; k++) coordinates.push(ellipsoid.direct(points[i - 1], initialBearing, distance * k / parts).position)
    coordinates.push(points[i])
  }
  return {type: 'LineString', coordinates}
}
