import type {Position} from 'geojson'
import type {Region, RegionLayer} from './types'
import {regionIndexOf, type Box} from './spatial'
import {regionDepths} from './topology'

/**
 * The region nearest a point within a distance (#80): a place on a coast that a generalised
 * coastline leaves in the sea still finds its country. Uses the layer's spatial index
 * (`regionIndexOf`): the region that contains the point when there is one (distance 0, as
 * `regionAt` finds it), else the regions whose bounding boxes meet the search box, each measured
 * to its edges.
 *
 * `sphere`: the point and the regions are longitude and latitude in degrees, the distance is
 * along great circles on a sphere of `radiusM` metres, in metres, and edges are great-circle
 * arcs (as d3 draws them). Regions may meet the antimeridian (cut there, as every partition of
 * the library); the search box wraps across it and covers every longitude near a pole.
 * `plane`: frame units and straight edges.
 */
export interface NearestRegionOptions {
  surface: 'sphere' | 'plane'
  /** Largest distance: metres on the sphere, frame units on the plane. */
  maxDistance: number
  /** Sphere radius in metres; needed for `sphere`. */
  radiusM?: number
  /** Only regions at this depth of the parent hierarchy. Default: every region (the deepest wins a tie, as in `regionAt`). */
  depth?: number
}
export interface NearestRegion {
  region: Region
  /** Distance to the region: metres on the sphere, frame units on the plane; 0 inside it. */
  distance: number
}

const RAD = Math.PI / 180
const unit = (p: Position) => {
  const l = p[0] * RAD, f = p[1] * RAD, c = Math.cos(f)
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(f)]
}
const crossOf = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dotOf = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const angle = (a: number[], b: number[]) => {const c = crossOf(a, b); return Math.atan2(Math.hypot(c[0], c[1], c[2]), dotOf(a, b))}
/** Angle in radians from the unit vector p to the shorter great-circle arc from a to b. */
function arcDistance(p: number[], a: number[], b: number[]): number {
  const n = crossOf(a, b), size = Math.hypot(n[0], n[1], n[2])
  if (size > 1e-15) {
    // Where p meets the arc's plane at a right angle lies between a and b when it is on the inner side of both ends.
    const s = dotOf(p, n) / size
    const q = [p[0] - s * n[0] / size, p[1] - s * n[1] / size, p[2] - s * n[2] / size]
    if (dotOf(crossOf(a, q), n) >= 0 && dotOf(crossOf(q, b), n) >= 0 && dotOf(q, q) > 0) return Math.asin(Math.min(1, Math.abs(s)))
  }
  return Math.min(angle(p, a), angle(p, b))
}
function segmentDistance(px: number, py: number, a: Position, b: Position): number {
  const ex = b[0] - a[0], ey = b[1] - a[1], square = ex * ex + ey * ey
  const t = square > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * ex + (py - a[1]) * ey) / square)) : 0
  return Math.hypot(px - a[0] - t * ex, py - a[1] - t * ey)
}

/** The region nearest `point` within `maxDistance`, or null when there is none. */
export function nearestRegion(layer: RegionLayer, point: Position, options: NearestRegionOptions): NearestRegion | null {
  const sphere = options.surface === 'sphere', max = options.maxDistance, radius = options.radiusM ?? NaN
  if (!sphere && options.surface !== 'plane') throw new RangeError(`nearestRegion: surface must be 'sphere' or 'plane'`)
  if (!(max >= 0)) throw new RangeError('nearestRegion: maxDistance must not be negative')
  if (sphere && !(radius > 0)) throw new RangeError('nearestRegion: the sphere needs radiusM')
  const index = regionIndexOf(layer), depth = options.depth
  const inside = index.at(point, depth === undefined ? {} : {depth})
  if (inside) return {region: inside, distance: 0}
  const boxes: Box[] = []
  if (sphere) {
    const reach = max / radius / RAD, lat = point[1]
    const south = Math.max(-90, lat - reach), north = Math.min(90, lat + reach)
    // Every longitude within the reach of a pole; otherwise the widest longitude difference at that distance.
    const spread = north === 90 || south === -90 || reach >= 90 ? 180 : Math.asin(Math.min(1, Math.sin(reach * RAD) / Math.cos(lat * RAD))) / RAD
    if (spread >= 180) boxes.push([-180, south, 180, north])
    else {
      const west = point[0] - spread, east = point[0] + spread
      boxes.push([Math.max(-180, west), south, Math.min(180, east), north])
      if (west < -180) boxes.push([west + 360, south, 180, north])
      if (east > 180) boxes.push([-180, south, east - 360, north])
    }
  } else boxes.push([point[0] - max, point[1] - max, point[0] + max, point[1] + max])
  const candidates = new Set<number>()
  for (const box of boxes) for (const i of index.inBox(box)) candidates.add(i)
  const regions = layer.regions, depths = regionDepths(regions)
  const p = sphere ? unit(point) : null
  let best = -1, bestDistance = Infinity
  for (const i of [...candidates].sort((a, b) => a - b)) {
    if (depth !== undefined && depths[i] !== depth) continue
    const geometry = regions[i].geometry
    let least = Infinity
    for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) for (const ring of polygon) {
      let previous = sphere ? unit(ring[0]) : null
      for (let k = 1; k < ring.length; k++) {
        if (sphere) {
          const next = unit(ring[k])
          const d = arcDistance(p!, previous!, next) * radius
          if (d < least) least = d
          previous = next
        } else {
          const d = segmentDistance(point[0], point[1], ring[k - 1], ring[k])
          if (d < least) least = d
        }
      }
    }
    // Ties: the deeper region, then the later one, as `regionAt` picks.
    if (least <= max && (least < bestDistance || least === bestDistance && depths[i] >= depths[best])) {best = i; bestDistance = least}
  }
  return best < 0 ? null : {region: regions[best], distance: bestDistance}
}
