import type {Position} from '../core/geojson'
import {displace} from './kernel'
import {acos, atan2, cos, hypot2, sin, tan} from './portableMath'
import type {RefineSurface} from './refine'
import {RAD} from '../core/angles'

/**
 * Refinement on the sphere (#111, `/content/sphere-surface`): `refineRegionLayer(layer, {surface: sphereSurface, …})`
 * with positions [lon, lat] in degrees. Each edge is subdivided along its great circle and displaced at right angles
 * to it on the sphere, in the gnomonic plane about the edge's middle (where great circles are straight lines and a
 * unit is a degree of arc at the middle); `maxSegment`, `maxDeviation` and `EdgeInfo.length` are degrees of arc.
 * Detail therefore has the same size on the ground at every latitude, where the plane of longitude and latitude
 * squeezes it east–west towards the poles. Longitudes are kept continuous from an edge's first end (an edge that ends
 * on ±180 may get points just past it, as in the plane: lock the seams). An edge whose ends are one point on the
 * sphere (along a pole) or opposite points gets no detail. Since 0.18.0 its trigonometry is `portableMath` (exactly
 * rounded operations only, as the plane's), so a recipe replays to the same bits on every engine (Bun and Node
 * checked); its points differ from 0.17.0's in the last bits. Replay a recipe made with it by
 * `createEdgeRefiner(recipe, {surface: sphereSurface})`.
 */
export const sphereSurface: RefineSurface = {name: 'sphere', length: arcDegrees, displace: displaceOnSphere}


/** Degrees of great-circle arc between two lon/lat positions. */
function arcDegrees(a: Position, b: Position): number {
  const p1 = a[1] * RAD, p2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD
  const s1 = sin(p1), c1 = cos(p1), s2 = sin(p2), c2 = cos(p2), sl = sin(dl), cl = cos(dl)
  return atan2(hypot2(c2 * sl, c1 * s2 - s1 * c2 * cl), s1 * s2 + c1 * c2 * cl) / RAD
}

function displaceOnSphere(a: Position, b: Position, maxSegment: number, roughness: number, hash: number, limit: number, cap: number): Float64Array {
  const la = a[0] * RAD, pa = a[1] * RAD, lb = b[0] * RAD, pb = b[1] * RAD
  const ax = cos(pa) * cos(la), ay = cos(pa) * sin(la), az = sin(pa)
  const bx = cos(pb) * cos(lb), by = cos(pb) * sin(lb), bz = sin(pb)
  let cx = ax + bx, cy = ay + by, cz = az + bz, ux = bx - ax, uy = by - ay, uz = bz - az
  const cn = Math.sqrt(cx * cx + cy * cy + cz * cz), un = Math.sqrt(ux * ux + uy * uy + uz * uz)
  if (!(un > 1e-12) || !(cn > 1e-9)) return new Float64Array(0)
  cx /= cn; cy /= cn; cz /= cn; ux /= un; uy /= un; uz /= un
  // b - a is at right angles to a + b on the unit sphere, so (c, u, c × u) is a frame.
  const vx = cy * uz - cz * uy, vy = cz * ux - cx * uz, vz = cx * uy - cy * ux
  const half = tan(acos(Math.min(1, cn / 2))) / RAD
  const xy = displace(-half, 0, half, 0, maxSegment, roughness, hash, limit, cap)
  const out = new Float64Array(xy.length)
  for (let k = 0; k < xy.length; k += 2) {
    const s = xy[k] * RAD, t = xy[k + 1] * RAD
    const px = cx + s * ux + t * vx, py = cy + s * uy + t * vy, pz = cz + s * uz + t * vz
    let lon = atan2(py, px) / RAD
    const d = lon - a[0]
    if (d > 180) lon -= 360; else if (d < -180) lon += 360
    out[k] = lon
    out[k + 1] = atan2(pz, Math.sqrt(px * px + py * py)) / RAD
  }
  return out
}
