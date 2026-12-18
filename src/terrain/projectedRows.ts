import type {GeoProjection} from 'd3-geo'
import {normalizeCamera} from '../core/projection'
import type {Camera, LonLat, ProjectionId} from '../core/types'

// Row-wise inverse of the built-in pseudocylindrical maps (0.28). On these maps the unrotated latitude depends only
// on the pixel row and the unrotated longitude is linear in x, so the Newton solve that d3 runs for every pixel runs
// once per row. Every remaining operation repeats d3-geo 3.1.2 step for step (`scaleTranslate`, the raw inverse,
// `rotateRadians`, degrees), so the result is the same double, bit for bit. Each row is checked against
// `projection.invert` at one pixel first; a row that differs (another d3 version, a projection changed after
// `createProjection`) keeps the general path.

const pi = Math.PI, halfPi = pi / 2, tau = pi * 2, degrees = 180 / pi, radians = pi / 180
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2

/** Per row: the unrotated latitude and what turns x into the unrotated longitude. */
interface RawRow {phi: number; a: number; b: number}

function naturalEarthRow(y: number, row: RawRow) {
  let phi = y, i = 25, delta, phi2
  do {
    phi2 = phi * phi
    const phi4 = phi2 * phi2
    phi -= delta = (phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4))) - y) /
        (1.007226 + phi2 * (0.015085 * 3 + phi4 * (-0.044475 * 7 + 0.028874 * 9 * phi2 - 0.005916 * 11 * phi4)))
  } while (Math.abs(delta) > 1e-6 && --i > 0)
  // λ = x / D
  row.a = 0.8707 + (phi2 = phi * phi) * (-0.131979 + phi2 * (-0.013791 + phi2 * phi2 * phi2 * (0.003971 - 0.001529 * phi2)))
  row.phi = phi
}
function equalEarthRow(y: number, row: RawRow) {
  let l = y, l2 = l * l, l6 = l2 * l2 * l2
  for (let i = 0, delta, fy, fpy; i < 12; ++i) {
    fy = l * (A1 + A2 * l2 + l6 * (A3 + A4 * l2)) - y
    fpy = A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)
    l -= delta = fy / fpy, l2 = l * l, l6 = l2 * l2 * l2
    if (Math.abs(delta) < 1e-12) break
  }
  // λ = M · x · P / cos(l)
  row.a = A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)
  row.b = Math.cos(l)
  row.phi = asin(Math.sin(l) / M)
}
function equirectangularRow(y: number, row: RawRow) {row.phi = y}

const rawRows: Partial<Record<ProjectionId, {row: (y: number, row: RawRow) => void, lambda: 0 | 1 | 2}>> = {
  'natural-earth': {row: naturalEarthRow, lambda: 0},
  'equal-earth': {row: equalEarthRow, lambda: 1},
  equirectangular: {row: equirectangularRow, lambda: 2},
}

export interface ProjectedRow {
  /** Writes the inverse of pixel x of this row (degrees, not wrapped) into `out`. */
  invert(x: number, out: LonLat): void
}

/** A row inverter for a projection made by `createProjection(kind, camera, …)`, or undefined when `kind` has none or
 * the projection carries settings the fast path does not repeat. */
export function projectedRows(projection: GeoProjection, kind: ProjectionId, camera: Camera): ((y: number, probeX: number) => ProjectedRow | undefined) | undefined {
  const raw = rawRows[kind]
  if (!raw || !projection.invert) return undefined
  const center = projection.center(), [tx, ty] = projection.translate(), k = projection.scale()
  if (center[0] !== 0 || center[1] !== 0 || projection.angle() !== 0 || projection.reflectX() || projection.reflectY()) return undefined
  // rotate([-longitude, -latitude, 0]) as createProjection sets it, then rotateRadians.
  const {longitude, latitude} = normalizeCamera(camera, kind)
  const dl = -longitude % 360 * radians % tau, dp = -latitude % 360 * radians, dg = 0
  const cosDP = Math.cos(dp), sinDP = Math.sin(dp), cosDG = Math.cos(dg), sinDG = Math.sin(dg)
  const phiGamma = dp !== 0 || dg !== 0, ndl = -dl
  const state: RawRow = {phi: 0, a: 0, b: 0}
  let yr = 0, cosPhi = 0, z = 0
  const lambda = raw.lambda
  const out: ProjectedRow = {
    invert(x, point) {
      const xr = (x - tx) / k
      let l = lambda === 0 ? xr / state.a : lambda === 1 ? M * xr * state.a / state.b : xr
      let p = state.phi
      if (phiGamma) {
        const cx = Math.cos(l) * cosPhi, cy = Math.sin(l) * cosPhi, kk = z * cosDG - cy * sinDG
        l = Math.atan2(cy * cosDG + z * sinDG, cx * cosDP + kk * sinDP)
        p = asin(kk * cosDP - cx * sinDP)
      }
      if (dl) {
        l += ndl
        if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
      }
      point[0] = l * degrees; point[1] = p * degrees
    },
  }
  const probe: LonLat = [0, 0]
  return (y, probeX) => {
    yr = (ty - y) / k
    raw.row(yr, state)
    cosPhi = Math.cos(state.phi); z = Math.sin(state.phi)
    const expected = projection.invert!([probeX, y])
    out.invert(probeX, probe)
    return expected && expected[0] === probe[0] && expected[1] === probe[1] ? out : undefined
  }
}
