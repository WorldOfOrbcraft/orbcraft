// Plane arithmetic for the editor: positions are [x, y] in units the host chooses (metres of a plan, pixels of a
// schematic image, the degrees of a flat chart read as plain numbers), edges are straight segments between them.
import type {Position} from 'geojson'
import type {LonLat} from '../core/types'

/** What the editor works on: the sphere (longitude and latitude in degrees, great-circle edges) or a plane ([x, y]
 * in the host's units, straight edges, no range). */
export type EditSurface = 'sphere' | 'plane'

/** The point a fraction `t` of the way along the straight segment from `a` to `b`. */
export const lerp = (a: Position, b: Position, t: number): LonLat => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** Twice the signed area of a ring (the shoelace sum): negative when it turns clockwise with y pointing up. */
export function ringArea2(ring: readonly Position[]): number {
  let sum = 0
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n]
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return sum
}

const cross = (o: Position, a: Position, b: Position) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
const within = (p: Position, a: Position, b: Position) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
/** Whether the segments a-b and c-d share a point, ends included (exact for the numbers given). */
export function segmentsMeet(a: Position, b: Position, c: Position, d: Position): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  return (d1 === 0 && within(a, c, d)) || (d2 === 0 && within(b, c, d)) || (d3 === 0 && within(c, a, b)) || (d4 === 0 && within(d, a, b))
}

/** Whether a point lies inside a polygon's rings by the even-odd rule (holes excluded), on the plane. */
export function ringsContain(rings: readonly Position[][], p: Position): boolean {
  let inside = false
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}
