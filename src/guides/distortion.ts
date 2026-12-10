import type {GeoProjection} from 'd3-geo'
import type {LonLat} from '../core/types'

// Local scale and distortion of a d3 projection, from its partial derivatives taken numerically (central
// differences) at one position. Scales are relative to the projection's nominal scale, projection.scale() pixels
// per unit of a unit sphere, so h = k = 1 where the map is true to its nominal scale. The derivatives are those of
// the full projection (its rotation, centre and translation included): rotating a map moves its distortion with it.

const rad = Math.PI / 180

/** Tissot's indicatrix at one position (Snyder, Map Projections: A Working Manual, USGS PP 1395, 1987, pp. 20-26). */
export interface Distortion {
  /** Scale along the meridian and along the parallel. */
  h:number; k:number
  /** Greatest and least scale at the point: the semi-axes of the indicatrix. */
  a:number; b:number
  /** Areal scale a·b (1 for an equal-area projection). */
  areaScale:number
  /** Greatest angular distortion 2ω in degrees: 2·asin((a − b)/(a + b)); 0 for a conformal projection. */
  angularDistortion:number
  /** The indicatrix of a unit circle as drawn: semi-axes in pixels per radian of arc and the angle in degrees of the major axis, clockwise from the screen's +x (screen y grows down). */
  ellipse:{major:number; minor:number; rotation:number}
}
/**
 * The pixel images of a step east and a step north along the surface, in pixels per radian of arc, or null where
 * the projection does not show the position and its neighbours (clipped, or at a pole where east is undefined).
 */
export function localFrame(projection:GeoProjection, at:LonLat, step = 1e-5):{east:[number, number]; north:[number, number]}|null {
  const [lon, lat] = at, cos = Math.cos(lat * rad), d = step / rad
  if (Math.abs(lat) + d >= 90 || cos < 1e-9) return null
  // Through the projection's stream, which clips: projection(point) answers for the far side of a globe too.
  let out:[number, number]|null = null
  const stream = projection.stream({point(x, y) {out = [x, y]}, lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}})
  const project = (x:number, y:number):[number, number]|null => {out = null; stream.point(x, y); return out}
  const e1 = project(lon + d, lat), e0 = project(lon - d, lat)
  const n1 = project(lon, lat + d), n0 = project(lon, lat - d)
  if (!e1 || !e0 || !n1 || !n0) return null
  const east:[number, number] = [(e1[0] - e0[0]) / (2 * step * cos), (e1[1] - e0[1]) / (2 * step * cos)]
  const north:[number, number] = [(n1[0] - n0[0]) / (2 * step), (n1[1] - n0[1]) / (2 * step)]
  if (![...east, ...north].every(Number.isFinite)) return null
  // A pair of points on either side of a cut (an interrupted or a cut world map) is not a derivative.
  const span = Math.hypot(...east) + Math.hypot(...north)
  if (span > 1e3 * projection.scale()) return null
  return {east, north}
}
/** Scale and distortion of the projection at the position, or null where the projection does not show it. */
export function distortion(projection:GeoProjection, at:LonLat):Distortion|null {
  const frame = localFrame(projection, at)
  if (!frame) return null
  const s = projection.scale(), [ex, ey] = frame.east, [nx, ny] = frame.north
  const h = Math.hypot(nx, ny) / s, k = Math.hypot(ex, ey) / s
  // Singular values of the 2×2 map [east north] (pixels per radian of arc): the axes of the drawn indicatrix.
  const E = (ex + ny) / 2, F = (ex - ny) / 2, G = (ey + nx) / 2, H = (ey - nx) / 2
  const Q = Math.hypot(E, H), R = Math.hypot(F, G)
  const major = Q + R, minor = Math.abs(Q - R)
  const rotation = (Math.atan2(G, F) + Math.atan2(H, E)) / 2 / rad
  const a = major / s, b = minor / s
  return {h, k, a, b, areaScale: a * b, angularDistortion: 2 * Math.asin((a - b) / (a + b)) / rad, ellipse: {major, minor, rotation}}
}
