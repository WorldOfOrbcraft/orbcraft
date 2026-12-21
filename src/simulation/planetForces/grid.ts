// Global equirectangular cell-centre grid shared by the planet-force solvers (docs/planet-forces.md).
//
// Column x lies at longitude -180 + (x + .5) * 360 / W, row y at latitude 90 - (y + .5) * 180 / H. East-west
// differences use a stride of k columns where cells narrow toward a pole, so that k * east spacing stays at least
// half the north-south spacing (a reduced grid). The time-step limit then does not shrink toward the poles.
// Faces: the east face of cell i joins i and i + k in the same row; the north face of cell i joins row y and row
// y - 1. No flux crosses the outer edge of a polar row because the face cosine there is zero.
import {globalCellIndex} from '../../core/globalCell'
import {RAD} from '../../core/angles'

export interface ForceGrid {
  readonly W: number
  readonly H: number
  readonly N: number
  /** Planet radius, metres. */
  readonly R: number
  readonly dLon: number
  readonly dLat: number
  readonly dLatR: number
  readonly sinLat: Float64Array
  readonly cosLat: Float64Array
  /** Band mean of cos(latitude) per row (finite at the polar rows); cell area = R^2 dLonR dLatR meanCos. */
  readonly meanCos: Float64Array
  /** East-west cell width at the band mean, metres. */
  readonly eastM: Float64Array
  readonly northM: number
  /** Column stride of east-west differences and its spacing stride * eastM, metres. */
  readonly stride: Int32Array
  readonly dxE: Float64Array
  /** cos and sin of the latitude of the north face of row y (index H is the south pole edge). */
  readonly faceCos: Float64Array
  readonly faceSin: Float64Array
  readonly sinLon: Float64Array
  readonly cosLon: Float64Array
  /** Smallest east-west difference spacing over all rows, metres. */
  readonly minDx: number
}

export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v
export const smoothstep = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)

export function createForceGrid(W: number, H: number, R: number): ForceGrid {
  const dLon = 360 / W, dLat = 180 / H, dLonR = dLon * RAD, dLatR = dLat * RAD
  const sinLat = new Float64Array(H), cosLat = new Float64Array(H), meanCos = new Float64Array(H), eastM = new Float64Array(H)
  for (let y = 0; y < H; y++) {
    const lat = (90 - (y + .5) * dLat) * RAD, top = (90 - y * dLat) * RAD, bottom = (90 - (y + 1) * dLat) * RAD
    sinLat[y] = Math.sin(lat); cosLat[y] = Math.cos(lat)
    meanCos[y] = (Math.sin(top) - Math.sin(bottom)) / dLatR
    eastM[y] = R * dLonR * meanCos[y]
  }
  const northM = R * dLatR
  const stride = new Int32Array(H), dxE = new Float64Array(H)
  let minDx = Infinity
  for (let y = 0; y < H; y++) {
    const k = clamp(Math.ceil(.5 * northM / eastM[y]), 1, W >> 1)
    stride[y] = k; dxE[y] = k * eastM[y]; minDx = Math.min(minDx, dxE[y])
  }
  const faceCos = new Float64Array(H + 1), faceSin = new Float64Array(H + 1)
  for (let y = 0; y <= H; y++) {
    const p = (90 - y * dLat) * RAD
    faceCos[y] = y === 0 || y === H ? 0 : Math.max(0, Math.cos(p)); faceSin[y] = Math.sin(p)
  }
  const sinLon = new Float64Array(W), cosLon = new Float64Array(W)
  for (let x = 0; x < W; x++) {const l = (-180 + (x + .5) * dLon) * RAD; sinLon[x] = Math.sin(l); cosLon[x] = Math.cos(l)}
  return {W, H, N: W * H, R, dLon, dLat, dLatR, sinLat, cosLat, meanCos, eastM, northM, stride, dxE, faceCos, faceSin, sinLon, cosLon, minDx}
}

export function cellIndex(g: ForceGrid, lon: number, lat: number) {
  return globalCellIndex(lon, clamp(lat, -90, 90), g.W, g.H)
}

export const unitAt = (lat: number, lon: number): [number, number, number] => {
  const p = lat * RAD, l = lon * RAD, c = Math.cos(p)
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)]
}

/** Angular distance in radians between unit vectors, accurate for short arcs (atan2 of cross and dot). */
export function arc(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx
  return Math.atan2(Math.sqrt(cx * cx + cy * cy + cz * cz), ax * bx + ay * by + az * bz)
}

/** Calls fn(y, x0, count) for the cells of each row that may lie within `r` radians of (lat0, lon0) degrees. */
export function capRows(g: ForceGrid, lat0: number, lon0: number, r: number, fn: (y: number, x0: number, count: number) => void) {
  const {W, H, dLat, dLon} = g
  const p0 = lat0 * RAD, s0 = Math.sin(p0), c0 = Math.cos(p0), cr = Math.cos(Math.min(r, Math.PI))
  const pad = g.dLatR * .75
  const yTop = clamp(Math.floor((90 - (lat0 + (r + pad) / RAD)) / dLat), 0, H - 1)
  const yBottom = clamp(Math.ceil((90 - (lat0 - (r + pad) / RAD)) / dLat), 0, H - 1)
  const polar = (p0 + r) >= Math.PI / 2 - 1e-9 || (p0 - r) <= -Math.PI / 2 + 1e-9
  for (let y = yTop; y <= yBottom; y++) {
    let half: number
    if (polar || c0 < 1e-9) half = Math.PI
    else {
      const top = (90 - y * dLat) * RAD, bottom = (90 - (y + 1) * dLat) * RAD
      half = 0
      for (const p of [top, bottom, clamp(p0, bottom, top)]) {
        const cp = Math.cos(p)
        if (cp < 1e-9) {half = Math.PI; break}
        const cd = (cr - Math.sin(p) * s0) / (cp * c0)
        half = Math.max(half, cd <= -1 ? Math.PI : cd >= 1 ? 0 : Math.acos(cd))
      }
    }
    if (half >= Math.PI - 1e-9) {fn(y, 0, W); continue}
    const span = half / RAD + dLon
    const x0 = Math.floor((lon0 - span + 180) / dLon - .5), x1 = Math.ceil((lon0 + span + 180) / dLon - .5)
    fn(y, ((x0 % W) + W) % W, Math.min(W, x1 - x0 + 1))
  }
}

export type CellVisit = (i: number, d: number, qx: number, qy: number, qz: number) => void
/** Visits each cell within `r` radians of the centre, with its angular distance d and unit position. */
export function forCap(g: ForceGrid, lat0: number, lon0: number, r: number, fn: CellVisit) {
  const [cx, cy, cz] = unitAt(lat0, lon0), cr = Math.cos(Math.min(r, Math.PI)), {W, sinLat, cosLat, sinLon, cosLon} = g
  capRows(g, lat0, lon0, r, (y, x0, count) => {
    const sp = sinLat[y], cp = cosLat[y], row = y * W
    for (let j = 0, x = x0; j < count; j++, x = x + 1 === W ? 0 : x + 1) {
      const qx = cp * cosLon[x], qy = cp * sinLon[x], qz = sp
      if (qx * cx + qy * cy + qz * cz < cr) continue
      fn(row + x, arc(qx, qy, qz, cx, cy, cz), qx, qy, qz)
    }
  })
}

/** Local east and north unit vectors at (lat, lon) degrees. */
export function frameAt(lat: number, lon: number) {
  const p = lat * RAD, l = lon * RAD
  return {e: [-Math.sin(l), Math.cos(l), 0], n: [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)]}
}

/**
 * Along-line and cross-line angles (radians) of the great circle through the centre at a bearing. `cross` is
 * positive to the left of the bearing. `pole` is the unit normal of the line's plane (on its left).
 */
export function lineFrame(lat0: number, lon0: number, bearingDeg: number) {
  const c = unitAt(lat0, lon0), {e, n} = frameAt(lat0, lon0), b = bearingDeg * RAD
  const d = [Math.cos(b) * n[0] + Math.sin(b) * e[0], Math.cos(b) * n[1] + Math.sin(b) * e[1], Math.cos(b) * n[2] + Math.sin(b) * e[2]]
  const p = [c[1] * d[2] - c[2] * d[1], c[2] * d[0] - c[0] * d[2], c[0] * d[1] - c[1] * d[0]]
  const at = (qx: number, qy: number, qz: number) => ({
    along: Math.atan2(qx * d[0] + qy * d[1] + qz * d[2], qx * c[0] + qy * c[1] + qz * c[2]),
    cross: Math.asin(clamp(qx * p[0] + qy * p[1] + qz * p[2], -1, 1)),
  })
  return Object.assign(at, {pole: p, direction: d, centre: c})
}

/** East and north components at cell (x, y) of a 3-D tangent vector t. */
export function tangentEN(g: ForceGrid, x: number, y: number, tx: number, ty: number, tz: number): [number, number] {
  const sp = g.sinLat[y], cp = g.cosLat[y], sl = g.sinLon[x], cl = g.cosLon[x]
  return [-sl * tx + cl * ty, -sp * cl * tx - sp * sl * ty + cp * tz]
}

/**
 * Light conservative smoothing along reduced-grid rows (stride > 1): the strided difference does not couple
 * neighbouring columns, so their 2-column checkerboard is damped by a symmetric exchange between each pair of
 * neighbours whose sum is zero. With `bed` and `depth`, the exchange levels the surface bed + depth, moves only
 * between cells deeper than `dry`, and never takes more than a quarter of a cell's depth; without, it smooths
 * `field` itself. `scale` (0..1) multiplies the exchange weight, for a caller that applies it every substep in
 * proportion to the substep.
 */
export function smoothReducedRows(g: ForceGrid, field: {[i: number]: number}, bed: ArrayLike<number> | null = null, dry = 0, scale = 1) {
  const {W, H, stride} = g
  for (let y = 0; y < H; y++) {
    const k = stride[y]
    if (k <= 1) continue
    const w = .125 * (1 - 1 / k) * scale, row = y * W, last = row + W - 1
    const flux = (a: number, b: number) => {
      if (!bed) return w * (field[a] - field[b])
      const ha = field[a], hb = field[b]
      if (ha <= dry || hb <= dry) return 0
      const f = w * (bed[a] + ha - bed[b] - hb)
      return f > 0 ? Math.min(f, .25 * ha) : Math.max(f, -.25 * hb)
    }
    const first = flux(last, row)
    let carry = first
    for (let i = row; i < last; i++) {
      const f = flux(i, i + 1)
      field[i] += carry - f
      carry = f
    }
    field[last] += carry - first
  }
}
