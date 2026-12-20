// CPU port of the atmosphere GLSL (`atmosphereScatteringGLSL`, 0.28–0.29) for the Canvas fallback and for tests (0.49,
// docs/guides/realism.md). Same model and the same arithmetic order: single Rayleigh and Mie scattering along the
// view ray, Chapman columns toward the sun, and with the 0.29 terms (ozone, multiple scattering) the same
// precomputed table read bilinearly. Planet radii, a unit reference sphere; any frame, as long as every vector is in it.
import {atmosphereNeedsTable, atmosphereTable, atmosphereUniforms, chapman, ATMOSPHERE_TABLE_SIZE, type AtmosphereScattering} from '../atmosphereScattering'

/** Parameters prepared for the CPU scatter, in planet radii. */
export interface CpuAir {
  readonly top: number
  readonly kR: number
  readonly kM: number
  readonly rayleigh: readonly [number, number, number]
  readonly mieS: number
  readonly mieE: number
  readonly g: number
  readonly ozone: readonly [number, number, number]
  readonly multiple: number
  readonly table?: Float32Array
}

const prepared = new WeakMap<AtmosphereScattering, Map<number, CpuAir>>()
/** Uniform values of `atmosphereUniforms` and, when the parameters need it, the 0.29 table (built once, cached). */
export function prepareCpuAir(air: AtmosphereScattering, radiusM: number): CpuAir {
  let byRadius = prepared.get(air)
  const hit = byRadius?.get(radiusM)
  if (hit) return hit
  const {shape: [top, kR, kM], rayleigh, mie: [mieS, mieE, g], ozone, layer} = atmosphereUniforms(air, radiusM)
  const result: CpuAir = {top, kR, kM, rayleigh, mieS, mieE, g, ozone, multiple: layer[1],
    table: atmosphereNeedsTable(air) ? atmosphereTable(air, radiusM).data : undefined}
  if (!byRadius) prepared.set(air, byRadius = new Map())
  byRadius.set(radiusM, result)
  return result
}

const [TW, TH] = ATMOSPHERE_TABLE_SIZE
/** Bilinear read of the table as `ocAirTableAt` (texel centres, clamped), into out[0..3]. */
function tableAt(a: CpuAir, height: number, mu: number, out: Float64Array) {
  const t = a.table!
  const u = .5 + .5 * Math.sign(mu) * Math.sqrt(Math.abs(mu)), v = Math.sqrt(Math.min(1, Math.max(0, height / (a.top - 1))))
  const x = Math.min(TW - 1, Math.max(0, u * (TW - 1))), y = Math.min(TH - 1, Math.max(0, v * (TH - 1)))
  const i = Math.min(TW - 2, Math.floor(x)), k = Math.min(TH - 2, Math.floor(y)), fx = x - i, fy = y - k
  for (let c = 0; c < 4; c++) {
    const at = (p: number, q: number) => t[(q * TW + p) * 4 + c]
    out[c] = (at(i, k) * (1 - fx) + at(i + 1, k) * fx) * (1 - fy) + (at(i, k + 1) * (1 - fx) + at(i + 1, k + 1) * fx) * fy
  }
  return out
}
const entry = new Float64Array(4)

/** The part [t0, t1] of the ray o + t·d, t in [0, tFar], inside the shell; undefined when it misses. */
export function cpuAirSegment(a: CpuAir, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tFar: number): [number, number] | undefined {
  const b = ox * dx + oy * dy + oz * dz, c = ox * ox + oy * oy + oz * oz - a.top * a.top
  const disc = b * b - c
  if (disc <= 0) return
  const root = Math.sqrt(disc), t0 = Math.max(0, -b - root), t1 = Math.min(tFar, -b + root)
  return t1 > t0 ? [t0, t1] : undefined
}

/** Transmittance from p toward the sun (unit vector s), red, green, blue, into out. */
export function cpuAirSunTransmittance(a: CpuAir, px: number, py: number, pz: number, sx: number, sy: number, sz: number, out: Float64Array) {
  const r = Math.sqrt(px * px + py * py + pz * pz), height = r - 1, mu = (px * sx + py * sy + pz * sz) / r
  const dR = chapman(a.kR, height * a.kR, mu) / a.kR, dM = chapman(a.kM, height * a.kM, mu) / a.kM
  const oz = a.table ? tableAt(a, height, mu, entry)[3] : 0
  for (let c = 0; c < 3; c++) out[c] = Math.exp(-(a.rayleigh[c] * dR + a.mieE * dM + a.ozone[c] * oz))
  return out
}

const sunDepth = new Float64Array(3)
/**
 * Radiance scattered toward o along o + t·d, t in [t0, t1], with `steps` midpoints (as `ocAirScatter`): out[0..2]
 * the in-scattered radiance (solar irradiance π, the display convention), out[3..5] the transmittance. `visible(p)`
 * is the unobscured share of the solar disc at p (default 1), for eclipses.
 */
export function cpuAirScatter(a: CpuAir, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t0: number, t1: number,
  steps: number, sx: number, sy: number, sz: number, out: Float64Array, visible?: (x: number, y: number, z: number) => number) {
  out[0] = out[1] = out[2] = 0; out[3] = out[4] = out[5] = 1
  if (!(t1 > t0)) return out
  const ds = (t1 - t0) / steps, mu = dx * sx + dy * sy + dz * sz, g = a.g, g2 = g * g
  const phaseR = .0596831 * (1 + mu * mu)
  const phaseM = .1193662 * (1 - g2) * (1 + mu * mu) / ((2 + g2) * Math.pow(Math.max(1e-4, 1 + g2 - 2 * g * mu), 1.5))
  const table = !!a.table
  const ozoneColumn = (px: number, py: number, pz: number, ux: number, uy: number, uz: number) => {
    const r = Math.sqrt(px * px + py * py + pz * pz)
    return tableAt(a, r - 1, (px * ux + py * uy + pz * uz) / r, entry)[3]
  }
  const entryOzone = table ? ozoneColumn(ox + dx * t0, oy + dy * t0, oz + dz * t0, -dx, -dy, -dz) : 0
  let s0 = 0, s1 = 0, s2 = 0, T0 = 1, T1 = 1, T2 = 1
  for (let i = 0; i < steps; i++) {
    const t = t0 + (i + .5) * ds
    const px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t
    const r = Math.sqrt(px * px + py * py + pz * pz), height = r - 1, muSun = (px * sx + py * sy + pz * sz) / r
    const sR = chapman(a.kR, height * a.kR, muSun) / a.kR, sM = chapman(a.kM, height * a.kM, muSun) / a.kM
    const h = Math.max(height, -.02), densR = Math.exp(-h * a.kR), densM = Math.exp(-h * a.kM)
    let mult0 = 0, mult1 = 0, mult2 = 0, ozSun = 0, view0 = T0, view1 = T1, view2 = T2
    if (table) {
      tableAt(a, height, muSun, entry)
      ozSun = entry[3]
      const m0 = entry[0], m1 = entry[1], m2 = entry[2]
      const ozView = Math.max(0, ozoneColumn(px, py, pz, -dx, -dy, -dz) - entryOzone)
      view0 *= Math.exp(-a.ozone[0] * ozView); view1 *= Math.exp(-a.ozone[1] * ozView); view2 *= Math.exp(-a.ozone[2] * ozView)
      const scat = (c: number) => a.rayleigh[c] * densR + a.mieS * densM
      mult0 = m0 * a.multiple * scat(0); mult1 = m1 * a.multiple * scat(1); mult2 = m2 * a.multiple * scat(2)
    }
    const v = visible ? visible(px, py, pz) : 1
    for (let c = 0; c < 3; c++) sunDepth[c] = Math.exp(-(a.rayleigh[c] * sR + a.mieE * sM + a.ozone[c] * ozSun))
    const step0 = (a.rayleigh[0] * densR + a.mieE * densM) * ds, step1 = (a.rayleigh[1] * densR + a.mieE * densM) * ds, step2 = (a.rayleigh[2] * densR + a.mieE * densM) * ds
    s0 += view0 * Math.exp(-.5 * step0) * v * (sunDepth[0] * (a.rayleigh[0] * densR * phaseR + a.mieS * densM * phaseM) + mult0) * ds
    s1 += view1 * Math.exp(-.5 * step1) * v * (sunDepth[1] * (a.rayleigh[1] * densR * phaseR + a.mieS * densM * phaseM) + mult1) * ds
    s2 += view2 * Math.exp(-.5 * step2) * v * (sunDepth[2] * (a.rayleigh[2] * densR * phaseR + a.mieS * densM * phaseM) + mult2) * ds
    T0 *= Math.exp(-step0); T1 *= Math.exp(-step1); T2 *= Math.exp(-step2)
  }
  if (table) {
    const ozEnd = Math.max(0, ozoneColumn(ox + dx * t1, oy + dy * t1, oz + dz * t1, -dx, -dy, -dz) - entryOzone)
    T0 *= Math.exp(-a.ozone[0] * ozEnd); T1 *= Math.exp(-a.ozone[1] * ozEnd); T2 *= Math.exp(-a.ozone[2] * ozEnd)
  }
  out[0] = Math.PI * s0; out[1] = Math.PI * s1; out[2] = Math.PI * s2
  out[3] = T0; out[4] = T1; out[5] = T2
  return out
}
