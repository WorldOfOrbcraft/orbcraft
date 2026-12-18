// Mixing, limits and publication of the transported displacement (the passes after advection).
import type {SurfaceTransportTuning} from '../surfaceTransport'
import {atanSeries} from './series'
import {RowRing, type TransportState} from './state'

// Two rows of new offsets (row y reads rows y - 1 to y + 1) and the mixing weights of one row, shared by every engine.
const ring = new RowRing()
// Float32 like the published planes: a weight is rounded to single precision before it is applied.
let rowWeights = new Float32Array(0)

/** Shear-enhanced mixing. Where the origin map minifies the texture by more than `maxStrain` (filaments finer than the
 * grid can carry), the offsets are smoothed toward their neighbours' mean, with a weight that follows the excess strain
 * and is at most one half. Smoothing, not resetting: the large-scale displacement stays and the map stays continuous in
 * time, so a sheared flow settles into a steady boundary layer instead of flickering back to the reference texture.
 * Weights and smoothed values are all computed from the offsets before the pass. */
export function smoothStrain(s: TransportState, dt: number, maxStrain: number, strainTimeS: number): void {
  const g = s.grid, W = g.W, H = g.H, cosLat = g.cosLat, sinLat = g.sinLat, cosLon = g.cosLon, sinLon = g.sinLon
  const stride = g.stride, invChordX = g.invChordX, invChordY = g.invChordY
  const ox = s.ox, oy = s.oy, oz = s.oz, dLo = s.dLo, dHi = s.dHi
  if (rowWeights.length < W) rowWeights = new Float32Array(W)
  const mixW = rowWeights
  ring.open(W, Math.min(H, 2))
  for (let y = 0; y < H; y++) {
    const xLo = dLo[y], xHi = dHi[y]
    if (xLo > xHi) continue
    const row = y * W, cp = cosLat[y], k = stride[y], icx = invChordX[y], icy = invChordY[y]
    const rn = y > 0 ? row - W : row, rs = y < H - 1 ? row + W : row
    const yn = y > 0 ? y - 1 : y, ys = y < H - 1 ? y + 1 : y, dCos = cosLat[yn] - cosLat[ys], dSin = sinLat[yn] - sinLat[ys]
    let any = false
    for (let x = xLo; x <= xHi; x++) {
      const i = row + x
      mixW[x] = 0
      if (ox[i] === 0 && oy[i] === 0 && oz[i] === 0) continue
      let e = x + k; if (e >= W) e -= W
      let w = x - k; if (w < 0) w += W
      // chord of the origin map across the stencil: the chord of the positions plus the chord of the offsets
      const ex = cp * (cosLon[e] - cosLon[w]) + ox[row + e] - ox[row + w], ey = cp * (sinLon[e] - sinLon[w]) + oy[row + e] - oy[row + w], ez = oz[row + e] - oz[row + w]
      const nx = dCos * cosLon[x] + ox[rn + x] - ox[rs + x]
      const ny = dCos * sinLon[x] + oy[rn + x] - oy[rs + x]
      const nz = dSin + oz[rn + x] - oz[rs + x]
      const jx = Math.sqrt(ex * ex + ey * ey + ez * ez) * icx, jy = Math.sqrt(nx * nx + ny * ny + nz * nz) * icy
      const excess = (jx > jy ? jx : jy) - maxStrain
      if (excess > 0) {const wgt = 1 - Math.exp(-dt * excess / strainTimeS); mixW[x] = wgt > .5 ? .5 : wgt; any = true}
    }
    if (!any) continue
    // the row's smoothed offsets wait in the ring until row y + 2 (which no longer reads row y) takes their slot
    const at = ring.take(s, y, xLo, xHi) - row, qx = ring.x, qy = ring.y, qz = ring.z
    for (let x = xLo; x <= xHi; x++) {
      const i = row + x, wgt = mixW[x]
      if (wgt === 0) {qx[i + at] = ox[i]; qy[i + at] = oy[i]; qz[i + at] = oz[i]; continue}
      let e = x + k; if (e >= W) e -= W
      let w = x - k; if (w < 0) w += W
      const m = wgt * .25, keep = 1 - wgt
      qx[i + at] = keep * ox[i] + m * (ox[row + e] + ox[row + w] + ox[rn + x] + ox[rs + x])
      qy[i + at] = keep * oy[i] + m * (oy[row + e] + oy[row + w] + oy[rn + x] + oy[rs + x])
      qz[i + at] = keep * oz[i] + m * (oz[row + e] + oz[row + w] + oz[rn + x] + oz[rs + x])
    }
  }
  ring.flush(s)
}

/** Relaxes, snaps and limits the origins over the work spans and encodes the candidate displacements. Returns the
 * largest change against what is published; updates the displaced spans, `rowDirty` and `dirtyRows`. */
export function relaxAndEncode(s: TransportState, dt: number, bgRate: number, calm2: number, T: Readonly<SurfaceTransportTuning>,
  wE: ArrayLike<number>, wN: ArrayLike<number>): number {
  const g = s.grid, W = g.W, H = g.H, sinLat = g.sinLat, cosLat = g.cosLat, sinLon = g.sinLon, cosLon = g.cosLon
  const ox = s.ox, oy = s.oy, oz = s.oz, candE = s.candE, candN = s.candN, east = s.east, north = s.north
  const dLo = s.dLo, dHi = s.dHi, pLo = s.pLo, pHi = s.pHi, kLo = s.kLo, kHi = s.kHi, wLo = s.wLo, wHi = s.wHi, rowDirty = s.rowDirty
  const wBg = bgRate > 0 ? 1 - Math.exp(-dt * bgRate) : 0
  let maxDelta = 0, dirtyCount = 0
  const snap = T.settleRad, cap = T.maxDisplacementRad, sinCap = Math.sin(cap), cosCap = Math.cos(cap)
  for (let y = 0; y < H; y++) {
    const xLo = Math.min(dLo[y], pLo[y]), xHi = Math.max(dHi[y], pHi[y])
    kLo[y] = xLo; kHi[y] = xHi
    if (xLo > xHi) continue
    const row = y * W, sp = sinLat[y], cp = cosLat[y]
    let lo = W, hi = -1
    const windy = wLo[y] <= wHi[y]
    for (let x = xLo; x <= xHi; x++) {
      const i = row + x
      let a = ox[i], b = oy[i], c = oz[i]
      let de = 0, dn = 0
      if (a !== 0 || b !== 0 || c !== 0) {
        const cl = cosLon[x], sl = sinLon[x], px = cp * cl, py = cp * sl, pz = sp
        if (wBg > 0) {
          // blend the origin toward the cell: origin = normalize(position + (1 - w) * offset)
          const m = 1 - wBg, vx = px + m * a, vy = py + m * b, vz = pz + m * c
          const l = 1 / Math.sqrt(vx * vx + vy * vy + vz * vz)
          if (Number.isFinite(l)) {a = vx * l - px; b = vy * l - py; c = vz * l - pz} else {a = 0; b = 0; c = 0}
        }
        // components of the origin in the cell's frame: along east, along north, along the radius
        const ae = -a * sl + b * cl, an = -a * sp * cl - b * sp * sl + c * cp, ar = 1 + a * px + b * py + c * pz
        const sn = Math.sqrt(ae * ae + an * an)
        let d = sn > 1e-300 ? ar > 0 && sn < .1 * ar ? atanSeries(sn / ar) : Math.atan2(sn, ar) : 0
        // a displacement below the dead band snaps to exactly zero, unless wind is still feeding the cell
        const calm = !windy || !(+wE[i] * +wE[i] + +wN[i] * +wN[i] > calm2)
        if (sn <= 1e-300 || (d < snap && calm)) {a = 0; b = 0; c = 0; d = 0}
        else {
          if (d > cap) {
            const sc = sinCap / sn, cc = cosCap
            a = px * (cc - 1) + (ae * -sl + an * -sp * cl) * sc; b = py * (cc - 1) + (ae * cl + an * -sp * sl) * sc; c = pz * (cc - 1) + an * cp * sc
            d = cap
          }
          de = ae / sn * d; dn = an / sn * d
        }
        ox[i] = a; oy[i] = b; oz[i] = c
        if (d > 0) {if (x < lo) lo = x; hi = x}
      }
      candE[i] = de; candN[i] = dn
      const delta = Math.max(Math.abs(de - east[i]), Math.abs(dn - north[i]))
      if (delta > maxDelta) maxDelta = delta
    }
    dLo[y] = lo; dHi[y] = hi; rowDirty[y] = lo <= hi ? 1 : 0
    if (lo <= hi) dirtyCount++
  }
  s.dirtyRows = dirtyCount
  return maxDelta
}

/** Copies the candidates into `east` / `north` over the work spans, recomputes the published spans, bumps `revision`. */
export function publish(s: TransportState): void {
  const {W, H} = s.grid, {east, north, candE, candN, kLo, kHi, pLo, pHi} = s
  for (let y = 0; y < H; y++) {
    const xLo = kLo[y], xHi = kHi[y]
    if (xLo > xHi) continue
    const a = y * W + xLo, b = y * W + xHi + 1
    east.set(candE.subarray(a, b), a); north.set(candN.subarray(a, b), a)
    let lo = W, hi = -1
    for (let x = xLo; x <= xHi; x++) if (east[y * W + x] !== 0 || north[y * W + x] !== 0) {if (x < lo) lo = x; hi = x}
    pLo[y] = lo; pHi[y] = hi
  }
  let published = 0
  for (let y = 0; y < H; y++) if (pLo[y] <= pHi[y]) published++
  s.publishedRows = published
  s.revision++
}
