// The surface transport's hot path (src/simulation/transport/*): row rings against full second planes, the small-angle
// series against the library, grid sharing, interleaved engines of several bodies, and the memory an engine holds.
// docs/transport-hot.md has the design and the measurements.
import {expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createSurfaceTransport, SURFACE_TRANSPORT_TUNING} from '../../src/simulation/surfaceTransport'
import {advectSweep} from '../../src/simulation/transport/advect'
import {transportGrid} from '../../src/simulation/transport/grid'
import {smoothStrain} from '../../src/simulation/transport/mix'
import {asinSeries, atanSeries, cosSmall, floorInt, sinSmall} from '../../src/simulation/transport/series'
import {allocateTransport, createTransportState, markWindRows, scanWind, type TransportState} from '../../src/simulation/transport/state'

const R = 6371008.8
const calm2 = SURFACE_TRANSPORT_TUNING.calmWindMs ** 2

/** Wind of storms across the seam and next to both poles, from the planet forces. */
function stormWind(w: number, h: number, frames = 40) {
  const f = createPlanetForces({width: w, height: h})
  f.apply({kind: 'storm', lon: 179, lat: 80, radiusDeg: 14, strength: 1.5})
  f.apply({kind: 'storm', lon: -60, lat: -84, radiusDeg: 10, strength: 1.2})
  f.apply({kind: 'impact', lon: -179.5, lat: 3, radiusDeg: 9, strength: 1})
  for (let k = 0; k < frames; k++) f.step(1 / 30)
  return [f.windEast.slice(), f.windNorth.slice()] as const
}

/** A state with displaced offsets everywhere the wind blew (a few substeps already run). */
function displaced(w: number, h: number, u: Float32Array, v: Float32Array) {
  const s = createTransportState(transportGrid(w, h))
  allocateTransport(s)
  scanWind(s, u, v, calm2); markWindRows(s)
  for (let k = 0; k < 6; k++) advectSweep(s, u, v, 4000, R, calm2, h)
  return s
}
const clone = (s: TransportState) => {const c = {...s, ox: s.ox.slice(), oy: s.oy.slice(), oz: s.oz.slice()}; return c as TransportState}
const same = (a: TransportState, b: TransportState) => [a.ox, a.oy, a.oz].every((p, k) => Bun.hash(p) === Bun.hash([b.ox, b.oy, b.oz][k]))

test('the advection ring of reach + 1 rows gives bit for bit the result of a full second plane', () => {
  for (const [w, h] of [[64, 32], [256, 128]] as const) {
    const [u, v] = stormWind(w, h), base = displaced(w, h, u, v)
    for (const tau of [500, 3000]) {
      // the reach the engine computes (one substep's arc under the fastest interpolated wind, plus the stencil)
      let max = 0
      for (let i = 0; i < u.length; i++) max = Math.max(max, Math.hypot(u[i], v[i]))
      const reach = Math.ceil(Math.SQRT2 * max * tau / R / (Math.PI / h)) + 3
      const ring = clone(base), full = clone(base)
      advectSweep(ring, u, v, tau, R, calm2, reach)
      advectSweep(full, u, v, tau, R, calm2, h)
      expect(same(ring, full)).toBe(true)
      expect(same(ring, base)).toBe(false)
    }
  }
})

/** The mixing pass as it was with two full planes (weights for every cell from the old offsets, then smoothing). */
function strainReference(s: TransportState, dt: number, maxStrain: number, strainTimeS: number) {
  const g = s.grid, W = g.W, H = g.H, N = g.N, {ox, oy, oz, dLo, dHi} = s
  const mixW = new Float32Array(N), qx = ox.slice(), qy = oy.slice(), qz = oz.slice()
  for (let y = 0; y < H; y++) {
    if (dLo[y] > dHi[y]) continue
    const row = y * W, cp = g.cosLat[y], k = g.stride[y], rn = y > 0 ? row - W : row, rs = y < H - 1 ? row + W : row
    const yn = y > 0 ? y - 1 : y, ys = y < H - 1 ? y + 1 : y, dCos = g.cosLat[yn] - g.cosLat[ys], dSin = g.sinLat[yn] - g.sinLat[ys]
    for (let x = dLo[y]; x <= dHi[y]; x++) {
      const i = row + x
      if (ox[i] === 0 && oy[i] === 0 && oz[i] === 0) continue
      const e = (x + k) % W, w = (x - k + W) % W
      const ex = cp * (g.cosLon[e] - g.cosLon[w]) + ox[row + e] - ox[row + w], ey = cp * (g.sinLon[e] - g.sinLon[w]) + oy[row + e] - oy[row + w], ez = oz[row + e] - oz[row + w]
      const nx = dCos * g.cosLon[x] + ox[rn + x] - ox[rs + x], ny = dCos * g.sinLon[x] + oy[rn + x] - oy[rs + x], nz = dSin + oz[rn + x] - oz[rs + x]
      const jx = Math.sqrt(ex * ex + ey * ey + ez * ez) * g.invChordX[y], jy = Math.sqrt(nx * nx + ny * ny + nz * nz) * g.invChordY[y]
      const excess = (jx > jy ? jx : jy) - maxStrain
      if (excess > 0) {const wgt = 1 - Math.exp(-dt * excess / strainTimeS); mixW[i] = wgt > .5 ? .5 : wgt}
    }
  }
  for (let y = 0; y < H; y++) for (let x = dLo[y]; x <= dHi[y]; x++) {
    const row = y * W, i = row + x, wgt = mixW[i], k = g.stride[y], rn = y > 0 ? row - W : row, rs = y < H - 1 ? row + W : row
    if (wgt === 0) continue
    const e = (x + k) % W, w = (x - k + W) % W, m = wgt * .25, keep = 1 - wgt
    qx[i] = keep * ox[i] + m * (ox[row + e] + ox[row + w] + ox[rn + x] + ox[rs + x])
    qy[i] = keep * oy[i] + m * (oy[row + e] + oy[row + w] + oy[rn + x] + oy[rs + x])
    qz[i] = keep * oz[i] + m * (oz[row + e] + oz[row + w] + oz[rn + x] + oz[rs + x])
  }
  ox.set(qx); oy.set(qy); oz.set(qz)
}

test('the strain ring of two rows gives bit for bit the result of the two-plane pass, poles and seam included', () => {
  const w = 128, h = 64, [u, v] = stormWind(w, h), base = displaced(w, h, u, v)
  for (const maxStrain of [1.05, 1.5, 2]) {
    const ring = clone(base), reference = clone(base)
    smoothStrain(ring, .5, maxStrain, .3)
    strainReference(reference, .5, maxStrain, .3)
    expect(same(ring, reference)).toBe(true)
  }
  const strained = clone(base); smoothStrain(strained, .5, 1.05, .3)
  expect(same(strained, base)).toBe(false)
})

test('the small-angle series match the library within a few units in the last place over their ranges', () => {
  let worst = 0
  const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300)
  for (let k = -3000; k <= 3000; k++) {
    const t = k / 10000 * .2999 // |t| < 0.3
    if (t !== 0) worst = Math.max(worst, rel(sinSmall(t), Math.sin(t)))
    worst = Math.max(worst, Math.abs(cosSmall(t) - Math.cos(t)))
    const r = k / 3000 * .1, d = k / 3000 * .0499
    if (r !== 0) worst = Math.max(worst, rel(atanSeries(r), Math.atan(r)), rel(asinSeries(d), Math.asin(d)))
  }
  expect(worst).toBeLessThan(5e-16)
  // outside the series range the library functions answer
  expect(sinSmall(1)).toBe(Math.sin(1)); expect(cosSmall(-2)).toBe(Math.cos(-2))
  for (const v of [-3.5, -3, -1e-12, -0, 0, 1e-12, 2.999999, 3, 511.5, -(2 ** 30) - .5]) expect(floorInt(v)).toBe(Math.floor(v) || 0)
})

test('engines of one grid size share their tables; engines of several bodies interleave without interference', () => {
  expect(transportGrid(96, 48)).toBe(transportGrid(96, 48))
  expect(transportGrid(96, 48)).not.toBe(transportGrid(48, 24))
  // a 512-wide and a 128-wide body share the module's row rings and buffers; interleaving must change nothing
  const bodies = [[512, 256, 6371e3], [128, 64, 3389.5e3]] as const
  const winds = bodies.map(([w, h]) => stormWind(w, h, 25))
  const alone = bodies.map(([w, h, r], k) => {
    const e = createSurfaceTransport({width: w, height: h, radiusM: r})
    for (let f = 0; f < 12; f++) e.advance(winds[k][0], winds[k][1], 1 / 30)
    return [Bun.hash(e.east), Bun.hash(e.north), e.revision]
  })
  const engines = bodies.map(([w, h, r]) => createSurfaceTransport({width: w, height: h, radiusM: r}))
  for (let f = 0; f < 12; f++) engines.forEach((e, k) => e.advance(winds[k][0], winds[k][1], 1 / 30))
  expect(engines.map(e => [Bun.hash(e.east), Bun.hash(e.north), e.revision])).toEqual(alone)
})

test('an engine holds east, north and the spans until the first wind, then the offsets and candidates: 32 bytes a cell', () => {
  // counted from the state itself (the runtime's arrayBuffers figure is not reliable for typed arrays)
  const w = 512, h = 256, N = w * h, s = createTransportState(transportGrid(w, h))
  const bytes = () => Object.values(s).reduce((sum: number, v) => sum + (ArrayBuffer.isView(v) ? v.byteLength : 0), 0)
  const spans = 8 * 4 * h + h
  expect(bytes()).toBe(8 * N + spans)
  allocateTransport(s)
  expect(bytes()).toBe(8 * N + 32 * N + spans) // the two-plane engine held 68 bytes a cell (8.5 MiB here, now 5 MiB)
  // steady frames of a live engine allocate nothing (the shared rings and row buffers are already sized)
  const [u, v] = stormWind(w, h, 10), e = createSurfaceTransport({width: w, height: h})
  for (let f = 0; f < 3; f++) e.advance(u, v, 1 / 30)
  Bun.gc(true)
  const before = process.memoryUsage().arrayBuffers
  for (let f = 0; f < 30; f++) e.advance(u, v, 1 / 30)
  expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(64 * 1024)
})
