// Row inverses of the catalogue's cylindrical and pseudocylindrical maps for the fast pixel inverse of `/terrain`
// (0.49, `@dajiaohuang/orbcraft/projections/row-inverse`). `/terrain` has built-in row plans for a dozen maps; the others
// invert every pixel through `invertPoint` (d3's inverse, its Newton solve where it has one, and a forward round trip).
// On these maps the latitude depends on the row alone and the longitude is affine in x, so a row costs one solve:
//
// - `rows`: a map whose raw projection carries its arithmetic row by row (`RawRows`: the separable maps of
//   `./separable`, through the definition's frame) repeats d3-geo 3.1's inverse step for step: the raw inverse by the
//   row's φ and g, then `rotateRadians`' inverse (the turn about a horizontal axis where the camera has a latitude, the
//   turn about the axis), then degrees, so each pixel is the double `projection.invert` gives. Each row is checked
//   against `projection.invert` at its middle pixel first and left exact where they differ.
// - `affine`: any other map of this shape the camera does not tilt (camera `longitude`, or `rotate` at latitude 0):
//   the inverses of two pixels near the row's ends and the line between them, within 10⁻¹² ° of `projection.invert`.
//
// This module imports nothing of `/terrain`: a host passes `registerRowInverse` of `/terrain/fast-inverse`.
import type {GeoProjection} from 'd3-geo'
import {normalizeCamera, type RawRows} from '../core/projection'
import {registered} from '../core/projectionRegistry'
import type {Camera, ProjectionId, Viewport} from '../core/types'

const pi = Math.PI, halfPi = pi / 2, tau = 2 * pi, radians = pi / 180, degrees = 180 / pi
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)

/** A row's span and its run, as `CustomRowPlan.row` of `/terrain` returns it (structurally the same type). */
export interface RowSpan {
  readonly from: number
  readonly to: number
  readonly run: (first: number, count: number, width: number, columns: number, out: Float64Array) => void
}
/** What a row inverse factory returns (`CustomRowPlan` of `/terrain`). */
export interface RowSpanPlan {row(y: number): RowSpan | undefined}
/** `RowInverseFactory` of `/terrain/fast-inverse`, structurally. */
export type RowSpanFactory = (projection: GeoProjection, kind: ProjectionId, camera: Camera | undefined, viewport: Viewport) => RowSpanPlan | undefined
/** `registerRowInverse` of `/terrain/fast-inverse`, structurally: registers a factory for an id and returns its removal. */
export type RowInverseRegistrar = (kind: ProjectionId, factory: RowSpanFactory) => () => void

/**
 * The maps of the catalogue (0.49) whose row inverse this module gives: the separable pseudocylindrical maps (with
 * `rows`, Hatano's by `affine`), the named standard parallels of the equal-area cylinder, Braun and Gall's isographic.
 * Any other cylindrical or pseudocylindrical id may be passed to `registerCylinderRowInverses`; one whose latitude is not
 * a function of the row alone must not be.
 */
export const cylinderRowInverseIds: readonly ProjectionId[] = [
  'wagner-1', 'wagner-2', 'wagner-3', 'putnins-p2', 'putnins-p3', 'putnins-p3p', 'putnins-p4p', 'putnins-p5', 'putnins-p5p',
  'putnins-p6', 'putnins-p6p', 'werenskiold-1', 'kavrayskiy-5', 'quartic-authalic', 'mcbryde-thomas-sine', 'hatano', 'winkel-1',
  'hobo-dyer', 'trystan-edwards', 'smyth-equal-surface', 'balthasart', 'tobler-world-in-a-square', 'braun', 'gall-isographic',
]

/** The rows of a registered definition's raw projection, where its frame's raw projection carries them. */
function rowsOf(kind: ProjectionId): (() => RawRows) | undefined {
  const frame = registered.get(kind)?.frame
  return frame?.shape === 'pseudocylindrical' ? (frame.raw as {rows?: () => RawRows}).rows : undefined
}

/**
 * The row plan of a cylindrical or pseudocylindrical map made by `createProjection` (or undefined: no inverse, a turned
 * or mirrored image, or a tilted camera on a map without `rows`). Pass it to `registerRowInverse` for the map's id, or
 * call `registerCylinderRowInverses`.
 */
export const cylinderRowInverse: RowSpanFactory = (projection, kind, camera) => {
  if (!projection.invert || projection.angle() !== 0 || projection.reflectX() || projection.reflectY()) return undefined
  const make = rowsOf(kind), [, tilt, roll] = projection.rotate()
  if (roll !== 0) return undefined
  const [[cx0, cy0], [cx1, cy1]] = projection.clipExtent() ?? [[-Infinity, -Infinity], [Infinity, Infinity]]
  const invert = projection.invert.bind(projection)
  const [tx, ty] = projection.translate(), k = projection.scale(), center = projection.center()
  if (make && center[0] === 0 && center[1] === 0) {
    // createProjection's turn (camera `rotate`): rotate([−λc, −φc, 0]), as d3 stores it.
    const normal = camera && normalizeCamera(camera, kind)
    const r = projection.rotate()
    const dl = (normal ? -normal.longitude : r[0]) % 360 * radians % tau, dp = (normal ? -normal.latitude : r[1]) % 360 * radians
    const cosDP = Math.cos(dp), sinDP = Math.sin(dp), turnPhi = dp !== 0, ndl = -dl
    const rows = make(), probe: [number, number] = [0, 0]
    // d3's inverse of one raw x on the row set in `rows`, into probe (degrees).
    const one = (xr: number) => {
      let l = rows.lambda(xr), p = rows.phi
      if (turnPhi) {
        // rotationPhiGamma(dp, 0).invert, as d3-geo 3.1 writes it (γ = 0: cos γ = 1, sin γ = 0).
        const cosPhi = Math.cos(p), x = Math.cos(l) * cosPhi, y = Math.sin(l) * cosPhi, z = Math.sin(p), kk = z * 1 - y * 0
        l = Math.atan2(y * 1 + z * 0, x * cosDP + kk * sinDP); p = asin(kk * cosDP - x * sinDP)
      }
      if (ndl) { l += ndl; if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau } else if (!turnPhi && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
      probe[0] = l * degrees; probe[1] = p * degrees
    }
    return {row(y) {
      if (!(y > cy0 && y < cy1)) return undefined
      const yr = (ty - y) / k
      rows.row(yr)
      if (!(Math.abs(rows.phi) < halfPi)) return undefined
      // The row's half-width: π times the forward map's x per radian at its latitude.
      rows.at(rows.phi)
      const half = Math.abs(rows.x(pi)) * k, from = Math.max(cx0, tx - half + 1), to = Math.min(cx1, tx + half - 1)
      if (!(to > from)) return undefined
      // One pixel checked against d3 first: a projection changed after createProjection keeps the exact path.
      rows.row(yr)
      const mid = (from + to) / 2, exact = invert([mid, y])
      one((mid - tx) / k)
      if (!exact || exact[0] !== probe[0] || exact[1] !== probe[1]) return undefined
      return {from, to, run(first, count, width, columns, out) {
        rows.row(yr)
        for (let i = 0, j = 0; i < count; i++, j += 2) {
          one(((first + i + .5) * width / columns - tx) / k)
          out[j] = probe[0]; out[j + 1] = probe[1]
        }
      }}
    }}
  }
  // affine: the camera does not tilt the map. The middle column is the camera's meridian.
  if (tilt !== 0) return undefined
  const lon = -projection.rotate()[0]
  return {row(y) {
    if (!(y > cy0 && y < cy1)) return undefined
    const middle = invert([tx, y])
    if (!middle || !(Math.abs(middle[1]) < 89.99)) return undefined
    const west = projection([lon - 179.999999, middle[1]]), east = projection([lon + 179.999999, middle[1]])
    if (!west || !east) return undefined
    const from = Math.max(cx0, west[0] + 1), to = Math.min(cx1, east[0] - 1)
    if (!(to > from)) return undefined
    const a = invert([from, y]), b = invert([to, y])
    if (!a || !b) return undefined
    let span = b[0] - a[0]
    if (span < 0) span += 360
    const slope = span / (to - from), phi = middle[1], start = a[0]
    return {from, to, run(first, count, width, columns, out) {
      for (let i = 0, j = 0; i < count; i++, j += 2) {
        let l = start + ((first + i + .5) * width / columns - from) * slope
        if (l > 180) l -= 360
        else if (l < -180) l += 360
        out[j] = l; out[j + 1] = phi
      }
    }}
  }}
}

/**
 * Registers `cylinderRowInverse` for each id (default `cylinderRowInverseIds`) with a host's `registerRowInverse` of
 * `/terrain/fast-inverse`, and returns a function that removes them all:
 *
 * ```ts
 * import {fastInverse, registerRowInverse} from '@dajiaohuang/orbcraft/terrain/fast-inverse'
 * import {registerCylinderRowInverses} from '@dajiaohuang/orbcraft/projections/row-inverse'
 * registerCylinderRowInverses(registerRowInverse)
 * renderTerrain(grid, {...frame, projection: 'putnins-p2', inverse: fastInverse}, layers)
 * ```
 */
export function registerCylinderRowInverses(register: RowInverseRegistrar, ids: readonly ProjectionId[] = cylinderRowInverseIds): () => void {
  const removals = ids.map(id => register(id, cylinderRowInverse))
  return () => { for (const remove of removals) remove() }
}
