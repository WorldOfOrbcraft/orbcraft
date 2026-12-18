// Semi-Lagrangian advection of the origin offsets: the TypeScript reference of the transport's hot loop.
//
// For each windy cell: a midpoint (second order) back-trajectory along great circles, the wind interpolated bilinearly at
// the midpoint, then the offsets interpolated by Catmull-Rom (4 x 4 cells) at the foot, renormalised onto the sphere.
// Points past the first or last row centre read the mirrored row, 180 degrees of longitude away; a field of east/north
// components changes sign there, a field of 3D vectors (the offsets) does not. Unconditionally stable.
//
// Speed. One cell is a single chain of dependent operations several hundred cycles long (square roots, divisions, two
// sine/cosine pairs, the foot's coordinates, 48 multiply-adds), so a loop that does a whole cell per iteration runs at the
// latency of that chain whatever compiles it: the JIT and an optimised WASM build of the same loop measured the same.
// Each row therefore runs in three passes (midpoints, feet, interpolation) whose iterations are independent and short,
// so the processor overlaps neighbouring cells; the passes hand over through small row buffers shared by all engines.
// The small-angle series replace the library atan2, asin, sin and cos wherever the angle is a few cells
// (docs/transport-hot.md has the measurements).
import {asinSeries, atanSeries, cosSmall, floorInt, sinSmall} from './series'
import {HUGE_WIND2, RowRing, type TransportState} from './state'

// Row buffers handed between the passes, shared by every engine (passes never interleave) and grown to the widest grid.
let cap = 0
let bufMx = new Float64Array(0), bufMy = bufMx, bufMz = bufMx, bufFx = bufMx, bufFy = bufMx
let bufEx = bufMx, bufEy = bufMx, bufEz = bufMx, bufGx = bufMx, bufGy = bufMx
let bufOn = new Uint8Array(0)
function rowBuffers(W: number) {
  if (W <= cap) return
  cap = W
  bufMx = new Float64Array(W); bufMy = new Float64Array(W); bufMz = new Float64Array(W); bufFx = new Float64Array(W); bufFy = new Float64Array(W)
  bufEx = new Float64Array(W); bufEy = new Float64Array(W); bufEz = new Float64Array(W); bufGx = new Float64Array(W); bufGy = new Float64Array(W)
  bufOn = new Uint8Array(W)
}

const ring = new RowRing()

/**
 * One substep over the wind spans: each windy cell's offsets become those found at the foot of its back-trajectory, all
 * read from the offsets before the substep. `reach` bounds how many rows a foot's 4 x 4 stencil can lie from its cell
 * (at least 3); the new rows wait in a ring of reach + 1 rows instead of a second full plane.
 */
export function advectSweep(s: TransportState, wE: ArrayLike<number>, wN: ArrayLike<number>, tauS: number, radiusM: number, calm2: number, reach: number): void {
  const g = s.grid, W = g.W, H = g.H
  rowBuffers(W)
  ring.open(W, Math.min(H, Math.max(3, reach) + 1))
  const wLo = s.wLo, wHi = s.wHi
  const k = tauS / radiusM
  for (let y = 0; y < H; y++) {
    const xLo = wLo[y], xHi = wHi[y]
    if (xLo > xHi) continue
    midpoints(s, wE, wN, y, xLo, xHi, k, calm2)
    feet(s, wE, wN, y, xLo, xHi, k)
    interpolate(s, y, xLo, xHi, ring.take(s, y, xLo, xHi) - y * W)
  }
  ring.flush(s)
}

/** Pass 1: the midpoint of each windy cell's back-trajectory and its grid coordinates. */
function midpoints(s: TransportState, wE: ArrayLike<number>, wN: ArrayLike<number>, y: number, xLo: number, xHi: number, k: number, calm2: number) {
  const g = s.grid, row = y * g.W, sp = g.sinLat[y], cp = g.cosLat[y], sinLon = g.sinLon, cosLon = g.cosLon
  const PI = Math.PI, HALF_PI = Math.PI / 2, iLon = .5 * k / (cp * g.dLonR), iLat = .5 * k / g.dLatR, dLonR = g.dLonR, dLatR = g.dLatR
  const on = bufOn, Mx = bufMx, My = bufMy, Mz = bufMz, Fx = bufFx, Fy = bufFy
  const fast = cp > .25
  for (let x = xLo; x <= xHi; x++) {
    const i = row + x, u = +wE[i], v = +wN[i], s2 = u * u + v * v
    if (!(s2 > calm2) || !(s2 < HUGE_WIND2)) {on[x] = 0; continue}
    on[x] = 1
    const cl = cosLon[x], sl = sinLon[x]
    const sv = Math.sqrt(s2), th = sv * k, inv = 1 / sv
    const tx = (-u * sl - v * sp * cl) * inv, ty = (u * cl - v * sp * sl) * inv, tz = v * cp * inv
    const hs = sinSmall(th * .5), hc = cosSmall(th * .5)
    const mx = cp * cl * hc - tx * hs, my = cp * sl * hc - ty * hs, mz = sp * hc - tz * hs
    Mx[x] = mx; My[x] = my; Mz[x] = mz
    // away from the poles the midpoint is a fraction of a cell away, so first order is enough
    if (fast && th < .1) {Fx[x] = x - u * iLon; Fy[x] = y + v * iLat}
    else {Fx[x] = (Math.atan2(my, mx) + PI) / dLonR - .5; Fy[x] = (HALF_PI - Math.asin(mz > 1 ? 1 : mz < -1 ? -1 : mz)) / dLatR - .5}
  }
}

/** Pass 2: the wind at each midpoint (bilinear), the foot of the back-trajectory and its grid coordinates. */
function feet(s: TransportState, wE: ArrayLike<number>, wN: ArrayLike<number>, y: number, xLo: number, xHi: number, k: number) {
  const g = s.grid, W = g.W, H = g.H, half = g.half, row = y * W, sp = g.sinLat[y], cp = g.cosLat[y], sinLon = g.sinLon, cosLon = g.cosLon
  const PI = Math.PI, HALF_PI = Math.PI / 2, iLonR = 1 / g.dLonR, iLatR = 1 / g.dLatR
  const on = bufOn, Mx = bufMx, My = bufMy, Mz = bufMz, Fx = bufFx, Fy = bufFy, Ex = bufEx, Ey = bufEy, Ez = bufEz, Gx = bufGx, Gy = bufGy
  for (let x = xLo; x <= xHi; x++) {
    if (on[x] === 0) continue
    const fx = Fx[x], fy = Fy[x]
    // bilinear stencil at (fx, fy); fy lies within half a row of the first and last row
    const xf = floorInt(fx), yf = floorInt(fy), bx = fx - xf, by = fy - yf
    const xa = xf < 0 ? (xf % W + W) % W : xf >= W ? xf % W : xf, xb = xa + 1 === W ? 0 : xa + 1
    let rowA = yf, rowB = yf + 1, xaA = xa, xbA = xb, xaB = xa, xbB = xb, sTop = 1, sBot = 1
    if (rowA < 0) {rowA = 0; sTop = -1; xaA = xa + half >= W ? xa + half - W : xa + half; xbA = xb + half >= W ? xb + half - W : xb + half}
    if (rowB >= H) {rowB = H - 1; sBot = -1; xaB = xa + half >= W ? xa + half - W : xa + half; xbB = xb + half >= W ? xb + half - W : xb + half}
    if (rowA >= H) rowA = H - 1
    if (rowB < 0) rowB = 0
    const i00 = rowA * W + xaA, i10 = rowA * W + xbA, i01 = rowB * W + xaB, i11 = rowB * W + xbB
    const w00 = (1 - bx) * (1 - by), w10 = bx * (1 - by), w01 = (1 - bx) * by, w11 = bx * by
    let um = sTop * (w00 * +wE[i00] + w10 * +wE[i10]) + sBot * (w01 * +wE[i01] + w11 * +wE[i11])
    let vm = sTop * (w00 * +wN[i00] + w10 * +wN[i10]) + sBot * (w01 * +wN[i01] + w11 * +wN[i11])
    const cl = cosLon[x], sl = sinLon[x], px = cp * cl, py = cp * sl, pz = sp
    const mx = Mx[x], my = My[x], mz = Mz[x], rho = Math.sqrt(mx * mx + my * my)
    let vx: number, vy: number, vz: number
    if (!(Math.abs(um) < 1e6 && Math.abs(vm) < 1e6) || rho < 1e-9) {
      const i = row + x, u = +wE[i], v = +wN[i]
      um = u; vm = v
      vx = -u * sl - v * sp * cl; vy = u * cl - v * sp * sl; vz = v * cp
    } else {
      const ir = 1 / rho
      vx = (-um * my - vm * mz * mx) * ir; vy = (um * mx - vm * mz * my) * ir; vz = vm * rho
    }
    // the midpoint velocity, laid into the tangent plane at the start point
    const along = vx * px + vy * py + vz * pz
    vx -= along * px; vy -= along * py; vz -= along * pz
    const vl = Math.sqrt(vx * vx + vy * vy + vz * vz)
    if (!(vl > 1e-12)) {on[x] = 0; continue}
    const arc = Math.sqrt(um * um + vm * vm) * k
    const c2 = cosSmall(arc), s2n = sinSmall(arc) / vl
    let ex = px * c2 - vx * s2n, ey = py * c2 - vy * s2n, ez = pz * c2 - vz * s2n
    const fl = 1 / Math.sqrt(ex * ex + ey * ey + ez * ez)
    ex *= fl; ey *= fl; ez *= fl
    Ex[x] = ex; Ey[x] = ey; Ez[x] = ez
    // grid coordinates of the foot, relative to the cell by small-angle series when it lies within a few cells
    const ec = ex * cl + ey * sl, ee = ey * cl - ex * sl
    if (ec > 0 && ee < .1 * ec && ee > -.1 * ec) {
      Gx[x] = x + atanSeries(ee / ec) * iLonR
    } else Gx[x] = (Math.atan2(ey, ex) + PI) * iLonR - .5
    const d = ez * cp - Math.sqrt(ex * ex + ey * ey) * sp
    if (d < .05 && d > -.05) {
      Gy[x] = y - asinSeries(d) * iLatR
    } else Gy[x] = (HALF_PI - Math.asin(ez > 1 ? 1 : ez < -1 ? -1 : ez)) * iLatR - .5
  }
}

/** Pass 3: Catmull-Rom lookup of the offsets at each foot (4 x 4 cells, skipped when the four rows read are untouched),
 * renormalised; cells without a trajectory keep their offsets. Results go to the ring, cell i at index i + at. */
function interpolate(s: TransportState, y: number, xLo: number, xHi: number, at: number) {
  const g = s.grid, W = g.W, H = g.H, half = g.half, row = y * W, sp = g.sinLat[y], cp = g.cosLat[y], sinLon = g.sinLon, cosLon = g.cosLon
  const ox = s.ox, oy = s.oy, oz = s.oz, qx = ring.x, qy = ring.y, qz = ring.z, rowDirty = s.rowDirty
  const on = bufOn, Ex = bufEx, Ey = bufEy, Ez = bufEz, Gx = bufGx, Gy = bufGy
  for (let x = xLo; x <= xHi; x++) {
    const i = row + x
    if (on[x] === 0) {qx[i + at] = ox[i]; qy[i + at] = oy[i]; qz[i + at] = oz[i]; continue}
    let a = Ex[x], b = Ey[x], c = Ez[x]
    const gx = Gx[x], gy = Gy[x], xf = floorInt(gx), yf = floorInt(gy)
    const r0 = yf - 1, r1 = yf, r2 = yf + 1, r3 = yf + 2
    const m0 = r0 < 0 ? -r0 - 1 : r0 >= H ? 2 * H - 1 - r0 : r0, m1 = r1 < 0 ? -r1 - 1 : r1 >= H ? 2 * H - 1 - r1 : r1
    const m2 = r2 < 0 ? -r2 - 1 : r2 >= H ? 2 * H - 1 - r2 : r2, m3 = r3 < 0 ? -r3 - 1 : r3 >= H ? 2 * H - 1 - r3 : r3
    if (rowDirty[m0] | rowDirty[m1] | rowDirty[m2] | rowDirty[m3]) {
      let t = gx - xf, t2 = t * t, t3 = t2 * t
      const w0 = (-t3 + 2 * t2 - t) * .5, w1 = (3 * t3 - 5 * t2 + 2) * .5, w2 = (-3 * t3 + 4 * t2 + t) * .5, w3 = (t3 - t2) * .5
      t = gy - yf; t2 = t * t; t3 = t2 * t
      const v0 = (-t3 + 2 * t2 - t) * .5, v1 = (3 * t3 - 5 * t2 + 2) * .5, v2 = (-3 * t3 + 4 * t2 + t) * .5, v3 = (t3 - t2) * .5
      if (xf >= 1 && xf + 2 < W && yf >= 1 && yf + 2 < H) {
        // the common case: four rows in the grid, four columns without the seam
        const q0 = (yf - 1) * W + xf - 1, q1 = q0 + W, q2 = q1 + W, q3 = q2 + W
        a += v0 * (w0 * ox[q0] + w1 * ox[q0 + 1] + w2 * ox[q0 + 2] + w3 * ox[q0 + 3]) + v1 * (w0 * ox[q1] + w1 * ox[q1 + 1] + w2 * ox[q1 + 2] + w3 * ox[q1 + 3])
          + v2 * (w0 * ox[q2] + w1 * ox[q2 + 1] + w2 * ox[q2 + 2] + w3 * ox[q2 + 3]) + v3 * (w0 * ox[q3] + w1 * ox[q3 + 1] + w2 * ox[q3 + 2] + w3 * ox[q3 + 3])
        b += v0 * (w0 * oy[q0] + w1 * oy[q0 + 1] + w2 * oy[q0 + 2] + w3 * oy[q0 + 3]) + v1 * (w0 * oy[q1] + w1 * oy[q1 + 1] + w2 * oy[q1 + 2] + w3 * oy[q1 + 3])
          + v2 * (w0 * oy[q2] + w1 * oy[q2 + 1] + w2 * oy[q2 + 2] + w3 * oy[q2 + 3]) + v3 * (w0 * oy[q3] + w1 * oy[q3 + 1] + w2 * oy[q3 + 2] + w3 * oy[q3 + 3])
        c += v0 * (w0 * oz[q0] + w1 * oz[q0 + 1] + w2 * oz[q0 + 2] + w3 * oz[q0 + 3]) + v1 * (w0 * oz[q1] + w1 * oz[q1 + 1] + w2 * oz[q1 + 2] + w3 * oz[q1 + 3])
          + v2 * (w0 * oz[q2] + w1 * oz[q2 + 1] + w2 * oz[q2 + 2] + w3 * oz[q2 + 3]) + v3 * (w0 * oz[q3] + w1 * oz[q3 + 1] + w2 * oz[q3 + 2] + w3 * oz[q3 + 3])
      } else {
        // the seam or a pole: wrap the columns, mirror the rows across the pole (half a turn of longitude)
        let sa = 0, sb = 0, sc = 0
        for (let j = 0; j < 4; j++) {
          let r = yf - 1 + j, shift = 0
          if (r < 0) {r = -r - 1; shift = half} else if (r >= H) {r = 2 * H - 1 - r; shift = half}
          if (r < 0) r = 0; else if (r >= H) r = H - 1
          const base = r * W, wy = j === 0 ? v0 : j === 1 ? v1 : j === 2 ? v2 : v3
          let c0 = (xf - 1 + shift) % W; if (c0 < 0) c0 += W
          let c1 = c0 + 1 === W ? 0 : c0 + 1, c2 = c1 + 1 === W ? 0 : c1 + 1, c3 = c2 + 1 === W ? 0 : c2 + 1
          c0 += base; c1 += base; c2 += base; c3 += base
          sa += wy * (w0 * ox[c0] + w1 * ox[c1] + w2 * ox[c2] + w3 * ox[c3])
          sb += wy * (w0 * oy[c0] + w1 * oy[c1] + w2 * oy[c2] + w3 * oy[c3])
          sc += wy * (w0 * oz[c0] + w1 * oz[c1] + w2 * oz[c2] + w3 * oz[c3])
        }
        a += sa; b += sb; c += sc
      }
    }
    const cl = cosLon[x], sl = sinLon[x], l = 1 / Math.sqrt(a * a + b * b + c * c)
    qx[i + at] = a * l - cp * cl; qy[i + at] = b * l - cp * sl; qz[i + at] = c * l - sp
  }
}
