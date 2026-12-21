// 3D finite-volume ideal GRMHD on fixed Kerr background (src/physics/relativity/kerrFluid*.ts).
import {expect, test} from 'bun:test'
import {
  boyerLindquistMetric,
  cartesianKerrSchildMetric,
  characteristicSpeeds3D,
  comovingRadiationForce,
  createKerrFluidMetricSample,
  custom3DMetric,
  derivedQuantities3D,
  evaluateKerrFluid,
  idealGasEos3D,
  KerrFluid3D,
  KerrFluidError,
  KerrFluidWork,
  minkowski3DMetric,
  momentumSource3D,
  primitiveToConserved3D,
  primitiveToFlux3D,
  recoverPrimitive3D,
  spatialInverse,
  sphericalKerrSchildMetric,
  sqrtGamma3D,
} from '../../src/physics/relativity'
import type {
  KerrFluid3DOptions,
  KerrFluidMetric,
  KerrFluidMetricSample,
  KerrFluidPrimitive,
  KerrFluidPrimitiveInput,
} from '../../src/physics/relativity'
import {lcg as rng} from '../fixtures/random'

const eos53 = idealGasEos3D(5 / 3)
const eos43 = idealGasEos3D(4 / 3)
const code = (fn: () => unknown) => {
  try { fn() } catch (e) { return e instanceof KerrFluidError ? e.code : String(e) }
  return 'none'
}

function l2(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2
  return Math.sqrt(s / a.length)
}
const orderRatio = (coarse: number, fine: number, ratio = 2) => Math.log(coarse / fine) / Math.log(ratio)

// ---------------------------------------------------------------------------------------------------------------------
// 1. 3D Kerr metrics: 4-metric inverses, determinants, coordinate invariance and analytical derivatives.

function checkFourMetricInverse(g: KerrFluidMetricSample): number {
  const ig = new Float64Array(6)
  expect(spatialInverse(g, ig)).toBe(true)
  const a2 = g.alpha * g.alpha
  const b = [g.beta1, g.beta2, g.beta3]
  const gam = [
    [g.g11, g.g12, g.g13],
    [g.g12, g.g22, g.g23],
    [g.g13, g.g23, g.g33],
  ]
  const igam = [
    [ig[0]!, ig[1]!, ig[2]!],
    [ig[1]!, ig[3]!, ig[4]!],
    [ig[2]!, ig[4]!, ig[5]!],
  ]
  const gCov = Array.from({length: 4}, () => new Float64Array(4))
  const gCon = Array.from({length: 4}, () => new Float64Array(4))
  let g00 = -a2
  for (let i = 0; i < 3; i++) {
    let bi = 0
    for (let j = 0; j < 3; j++) bi += gam[i]![j]! * b[j]!
    g00 += b[i]! * bi
    gCov[0]![i + 1] = bi
    gCov[i + 1]![0] = bi
    for (let j = 0; j < 3; j++) gCov[i + 1]![j + 1] = gam[i]![j]!
  }
  gCov[0]![0] = g00
  gCon[0]![0] = -1 / a2
  for (let i = 0; i < 3; i++) {
    gCon[0]![i + 1] = b[i]! / a2
    gCon[i + 1]![0] = b[i]! / a2
    for (let j = 0; j < 3; j++) gCon[i + 1]![j + 1] = igam[i]![j]! - b[i]! * b[j]! / a2
  }
  let maxErr = 0
  for (let m = 0; m < 4; m++) {
    for (let n = 0; n < 4; n++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += gCov[m]![k]! * gCon[k]![n]!
      maxErr = Math.max(maxErr, Math.abs(s - (m === n ? 1 : 0)))
    }
  }
  return maxErr
}

test('Kerr 3D metrics satisfy 4-metric inverse, determinant and analytical derivative checks', () => {
  const M = 1.5
  for (const spin of [0, 0.5, 0.95]) {
    const a = spin * M
    const cks = cartesianKerrSchildMetric(M, spin)
    const sks = sphericalKerrSchildMetric(M, spin)
    const bl = boyerLindquistMetric(M, spin)

    // Compare CKS and SKS at matching physical point (r=3.2, theta=1.1, phi=0.7).
    const r = 3.2, th = 1.1, ph = 0.7
    const sinTh = Math.sin(th), cosTh = Math.cos(th)
    const x = (r * Math.cos(ph) + a * Math.sin(ph)) * sinTh
    const y = (r * Math.sin(ph) - a * Math.cos(ph)) * sinTh
    const z = r * cosTh

    const gc = cks.sample(x, y, z, createKerrFluidMetricSample())
    const gs = sks.sample(r, th, ph, createKerrFluidMetricSample())
    const gb = bl.sample(r, th, ph, createKerrFluidMetricSample())

    expect(checkFourMetricInverse(gc)).toBeLessThan(1e-14)
    expect(checkFourMetricInverse(gs)).toBeLessThan(1e-14)
    expect(checkFourMetricInverse(gb)).toBeLessThan(1e-14)

    // √(-g) = α √γ: 1 for CKS, Σ sinθ for SKS and BL.
    const sigma = r * r + a * a * cosTh * cosTh
    expect(gc.alpha * sqrtGamma3D(gc)).toBeCloseTo(1, 14)
    expect(gs.alpha * sqrtGamma3D(gs)).toBeCloseTo(sigma * sinTh, 13)
    expect(gb.alpha * sqrtGamma3D(gb)).toBeCloseTo(sigma * sinTh, 13)

    // g_tt is invariant across CKS, SKS and BL (since ∂_t is the same Killing vector).
    const gttOf = (g: KerrFluidMetricSample) =>
      -g.alpha * g.alpha
      + g.g11 * g.beta1 * g.beta1 + g.g22 * g.beta2 * g.beta2 + g.g33 * g.beta3 * g.beta3
      + 2 * (g.g12 * g.beta1 * g.beta2 + g.g13 * g.beta1 * g.beta3 + g.g23 * g.beta2 * g.beta3)
    expect(gttOf(gc)).toBeCloseTo(gttOf(gs), 13)
    expect(gttOf(gs)).toBeCloseTo(gttOf(gb), 13)

    // Check all 30 analytical spatial derivatives against 5-point 4th-order finite differences.
    const h = 1e-4
    const checkDerivs = (m: KerrFluidMetric, p1: number, p2: number, p3: number) => {
      const ref = m.sample(p1, p2, p3, createKerrFluidMetricSample())
      const fd = custom3DMetric({
        alpha: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).alpha,
        beta1: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).beta1,
        beta2: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).beta2,
        beta3: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).beta3,
        g11: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g11,
        g12: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g12,
        g13: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g13,
        g22: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g22,
        g23: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g23,
        g33: (u, v, w) => m.sample(u, v, w, createKerrFluidMetricSample()).g33,
        step: h,
      }).sample(p1, p2, p3, createKerrFluidMetricSample())
      for (let i = 0; i < 3; i++) expect(Math.abs(ref.dAlpha[i]! - fd.dAlpha[i]!)).toBeLessThan(1e-10)
      for (let i = 0; i < 9; i++) expect(Math.abs(ref.dBeta[i]! - fd.dBeta[i]!)).toBeLessThan(1e-10)
      for (let i = 0; i < 18; i++) expect(Math.abs(ref.dGamma[i]! - fd.dGamma[i]!)).toBeLessThan(1e-10)
    }
    checkDerivs(cks, x, y, z)
    checkDerivs(sks, r, th, ph)
    checkDerivs(bl, r, th, ph)
  }

  // Horizon / singularity invalidation
  expect(Number.isNaN(boyerLindquistMetric(1, 0.9).sample(1.3, 1.0, 0, createKerrFluidMetricSample()).alpha)).toBe(true)
  expect(Number.isNaN(cartesianKerrSchildMetric(1, 0.8).sample(0.2, 0.1, 0, createKerrFluidMetricSample()).alpha)).toBe(true)
  expect(Number.isNaN(sphericalKerrSchildMetric(1, 0.8).sample(2, 0, 0, createKerrFluidMetricSample()).alpha)).toBe(true)
})

// ---------------------------------------------------------------------------------------------------------------------
// 2. 3D Pointwise physics, Valencia fluxes and Cholesky primitive recovery.

const metrics3D: [string, KerrFluidMetric, [number, number, number]][] = [
  ['minkowski', minkowski3DMetric(), [0.5, -0.3, 0.8]],
  ['cks-0.95', cartesianKerrSchildMetric(1, 0.95), [1.9, -1.2, 0.9]],
  ['sks-0.95', sphericalKerrSchildMetric(1, 0.95), [1.8, 1.1, 0.4]],
  ['bl-0.9', boyerLindquistMetric(1, 0.9), [2.7, 1.2, 1.7]],
  ['non-diagonal-custom', custom3DMetric({
    alpha: (x, y, z) => 0.9 + 0.1 * Math.sin(x + y - z),
    beta1: (x, y, z) => 0.2 * Math.cos(x - y),
    beta2: (x, y, z) => -0.15 * Math.sin(y + z),
    beta3: (x, y, z) => 0.18 * Math.cos(z - x),
    g11: (x, y) => 1.6 + 0.2 * Math.sin(x + y),
    g12: (x, y, z) => 0.35 * Math.cos(x + z),
    g13: (x, y, z) => -0.25 * Math.sin(y - z),
    g22: (x, y) => 1.8 + 0.2 * Math.cos(y),
    g23: (x, y, z) => 0.3 * Math.sin(x + y + z),
    g33: (x, y, z) => 1.5 + 0.15 * Math.cos(z),
  }), [0.4, 0.7, -0.5]],
]

test('3D primitive ↔ conserved round trip on non-diagonal Kerr and custom metrics, including W ≈ 20', () => {
  const next = rng(19)
  let worst = 0
  for (const [, metric, [p1, p2, p3]] of metrics3D) {
    const g = metric.sample(p1, p2, p3, createKerrFluidMetricSample())
    const ig = new Float64Array(6)
    expect(spatialInverse(g, ig)).toBe(true)
    for (let n = 0; n < 120; n++) {
      const targetSpeed = n % 4 === 0 ? 0.9985 : 0.8 * next()
      const raw = [next() - 0.5, next() - 0.5, next() - 0.5]
      const rawNorm = Math.sqrt(
        g.g11 * raw[0]! * raw[0]! + g.g22 * raw[1]! * raw[1]! + g.g33 * raw[2]! * raw[2]!
        + 2 * (g.g12 * raw[0]! * raw[1]! + g.g13 * raw[0]! * raw[2]! + g.g23 * raw[1]! * raw[2]!),
      )
      const scale = targetSpeed / rawNorm
      const prim: KerrFluidPrimitive = {
        rho: Math.exp(6 * next() - 3),
        p: Math.exp(6 * next() - 3),
        v1: raw[0]! * scale, v2: raw[1]! * scale, v3: raw[2]! * scale,
        b1: 2 * (next() - 0.5), b2: 2 * (next() - 0.5), b3: 2 * (next() - 0.5),
      }
      const r = recoverPrimitive3D(primitiveToConserved3D(prim, g, eos53), g, eos53)
      if (!r.ok) throw new Error(`3D recovery failed: ${r.detail}`)
      const q = r.primitive
      worst = Math.max(
        worst,
        Math.abs(q.rho - prim.rho) / prim.rho,
        Math.abs(q.p - prim.p) / prim.p,
        ...(['v1', 'v2', 'v3'] as const).map(k => Math.abs(q[k] - prim[k]) / (Math.abs(prim[k]) + 1e-3)),
      )
    }
  }
  expect(worst).toBeLessThan(3e-8)
  expect(code(() => primitiveToConserved3D({rho: 1, p: 1, v1: 1.1, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}, createKerrFluidMetricSample(), eos53))).toBe('invalid-state')
})

// Independent 3D Valencia (Antón et al. 2006) expressions for general (α, β^i, γ_ij).
function valencia3D(p: KerrFluidPrimitive, g: KerrFluidMetricSample, gamma: number, dir: 0 | 1 | 2) {
  const G = [
    [g.g11, g.g12, g.g13],
    [g.g12, g.g22, g.g23],
    [g.g13, g.g23, g.g33],
  ]
  const v = [p.v1, p.v2, p.v3]
  const B = [p.b1, p.b2, p.b3]
  const beta = [g.beta1, g.beta2, g.beta3]
  const vl = [0, 1, 2].map(i => G[i]![0]! * v[0]! + G[i]![1]! * v[1]! + G[i]![2]! * v[2]!)
  const Bl = [0, 1, 2].map(i => G[i]![0]! * B[0]! + G[i]![1]! * B[1]! + G[i]![2]! * B[2]!)
  const v2 = v[0]! * vl[0]! + v[1]! * vl[1]! + v[2]! * vl[2]!
  const B2 = B[0]! * Bl[0]! + B[1]! * Bl[1]! + B[2]! * Bl[2]!
  const vB = vl[0]! * B[0]! + vl[1]! * B[1]! + vl[2]! * B[2]!
  const W = 1 / Math.sqrt(1 - v2), a = g.alpha
  const b0 = W * vB / a
  const b2 = (B2 + a * a * b0 * b0) / (W * W)
  const bl = [0, 1, 2].map(j => Bl[j]! / W + a * b0 * vl[j]!)
  const rhoh = p.rho + gamma / (gamma - 1) * p.p
  const pStar = p.p + 0.5 * b2
  const D = p.rho * W
  const S = [0, 1, 2].map(j => (rhoh + b2) * W * W * vl[j]! - a * b0 * bl[j]!)
  const tau = (rhoh + b2) * W * W - pStar - a * a * b0 * b0 - D
  const e = a * (tau + D) - (beta[0]! * S[0]! + beta[1]! * S[1]! + beta[2]! * S[2]!) - D
  const vd = v[dir]!, trd = vd - beta[dir]! / a, Bd = B[dir]!
  const FD = D * trd
  const FS = [0, 1, 2].map(j => S[j]! * trd + (j === dir ? pStar : 0) - bl[j]! * Bd / W)
  const Ftau = tau * trd + pStar * vd - a * b0 * Bd / W
  const Fe = a * (a * (Ftau + FD) - (beta[0]! * FS[0]! + beta[1]! * FS[1]! + beta[2]! * FS[2]!)) - a * FD
  const fB = [0, 1, 2].map(k => k === dir ? 0 : a * (trd * B[k]! - (v[k]! - beta[k]! / a) * Bd))
  return {
    D, s1: S[0]!, s2: S[1]!, s3: S[2]!, e,
    fD: a * FD, fs1: a * FS[0]!, fs2: a * FS[1]!, fs3: a * FS[2]!, fe: Fe,
    fb1: fB[0]!, fb2: fB[1]!, fb3: fB[2]!,
  }
}

test('3D evolved variables, directional fluxes and 4D orthogonality agree with independent Valencia formulas', () => {
  const next = rng(23)
  const w = new KerrFluidWork()
  for (const [, metric, [p1, p2, p3]] of metrics3D) {
    const g = metric.sample(p1, p2, p3, createKerrFluidMetricSample())
    for (let n = 0; n < 20; n++) {
      const prim: KerrFluidPrimitive = {
        rho: 0.3 + next(), p: 0.1 + next(),
        v1: 0.2 * (next() - 0.5), v2: 0.2 * (next() - 0.5), v3: 0.2 * (next() - 0.5),
        b1: next() - 0.5, b2: next() - 0.5, b3: next() - 0.5,
      }
      expect(evaluateKerrFluid(prim, g, eos43, w)).toBe(true)
      const c = primitiveToConserved3D(prim, g, eos43)
      for (const dir of [0, 1, 2] as const) {
        const ref = valencia3D(prim, g, eos43.gamma, dir)
        const f = primitiveToFlux3D(prim, g, eos43, dir)
        const close = (x: number, y: number) => expect(Math.abs(x - y)).toBeLessThan(1e-12 * (1 + Math.abs(y)))
        close(c.D, ref.D); close(c.s1, ref.s1); close(c.s2, ref.s2); close(c.s3, ref.s3); close(c.e, ref.e)
        close(f.D, ref.fD); close(f.s1, ref.fs1); close(f.s2, ref.fs2); close(f.s3, ref.fs3); close(f.e, ref.fe)
        close(f.b1, ref.fb1); close(f.b2, ref.fb2); close(f.b3, ref.fb3)
      }
    }
  }

  // Check 4-velocity normalization, orthogonality u·b = 0 and B^i = α(b^i u^t − b^t u^i) on SKS(1, 0.95).
  const gs = sphericalKerrSchildMetric(1, 0.95).sample(1.9, 1.0, 0.3, createKerrFluidMetricSample())
  const p: KerrFluidPrimitive = {rho: 1.2, p: 0.4, v1: -0.15, v2: 0.08, v3: 0.12, b1: 0.5, b2: -0.3, b3: 0.2}
  expect(evaluateKerrFluid(p, gs, eos53, w)).toBe(true)
  const b = [gs.beta1, gs.beta2, gs.beta3]
  const gam = [[gs.g11, gs.g12, gs.g13], [gs.g12, gs.g22, gs.g23], [gs.g13, gs.g23, gs.g33]]
  const g0i = [0, 1, 2].map(i => gam[i]![0]! * b[0]! + gam[i]![1]! * b[1]! + gam[i]![2]! * b[2]!)
  const g00 = -gs.alpha * gs.alpha + b[0]! * g0i[0]! + b[1]! * g0i[1]! + b[2]! * g0i[2]!
  const dot4 = (x: Float64Array, y: Float64Array) => {
    let s = g00 * x[0]! * y[0]!
    for (let i = 0; i < 3; i++) {
      s += g0i[i]! * (x[0]! * y[i + 1]! + x[i + 1]! * y[0]!)
      for (let j = 0; j < 3; j++) s += gam[i]![j]! * x[i + 1]! * y[j + 1]!
    }
    return s
  }
  expect(dot4(w.u, w.u)).toBeCloseTo(-1, 13)
  expect(Math.abs(dot4(w.u, w.bc))).toBeLessThan(1e-13)
  expect(dot4(w.bc, w.bc)).toBeCloseTo(w.b2, 12)
  expect(gs.alpha * (w.bc[1]! * w.u[0]! - w.bc[0]! * w.u[1]!)).toBeCloseTo(p.b1, 13)
  expect(gs.alpha * (w.bc[2]! * w.u[0]! - w.bc[0]! * w.u[2]!)).toBeCloseTo(p.b2, 13)
  expect(gs.alpha * (w.bc[3]! * w.u[0]! - w.bc[0]! * w.u[3]!)).toBeCloseTo(p.b3, 13)

  // Wave speeds for static fluid on shifted non-diagonal Spherical KS: λ_± = −β^d ± α c √γ^{dd}.
  const ig = new Float64Array(6)
  spatialInverse(gs, ig)
  const rest: KerrFluidPrimitive = {rho: 1, p: 0.3, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  const cs = Math.sqrt(eos53.gamma * 0.3 / (1 + 2.5 * 0.3))
  const sp0 = characteristicSpeeds3D(rest, gs, eos53, 0)
  const sp2 = characteristicSpeeds3D(rest, gs, eos53, 2)
  expect(sp0.plus).toBeCloseTo(-gs.beta1 + gs.alpha * cs * Math.sqrt(ig[0]!), 13)
  expect(sp0.minus).toBeCloseTo(-gs.beta1 - gs.alpha * cs * Math.sqrt(ig[0]!), 13)
  expect(sp2.plus).toBeCloseTo(-gs.beta3 + gs.alpha * cs * Math.sqrt(ig[5]!), 13)
  expect(derivedQuantities3D({rho: 1, p: 0.3, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}, minkowski3DMetric().sample(0, 0, 0, createKerrFluidMetricSample()), eos53).plasmaBeta).toBe(Infinity)
  expect(recoverPrimitive3D({...primitiveToConserved3D(p, gs, eos53), D: -1}, gs, eos53).ok).toBe(false)
})

// ---------------------------------------------------------------------------------------------------------------------
// 3. 3D Divergence control (UCT & Flux-CT vs unconstrained) and 3D conservation budgets.

test('3D vector-potential initialization and UCT/Flux-CT preserve ∇·(√γ B) = 0 to roundoff on curved Kerr–Schild', () => {
  // Off-center 3D patch on spinning Cartesian Kerr–Schild (M=1, χ=0.9) so metric is strongly curved and non-diagonal.
  const metric = cartesianKerrSchildMetric(1, 0.9)
  const domain = {x1: [2.5, 4.5] as [number, number], x2: [-1, 1] as [number, number], x3: [-1, 1] as [number, number]}
  const periodic = {x1: {low: {kind: 'outflow' as const}, high: {kind: 'outflow' as const}},
    x2: {low: {kind: 'outflow' as const}, high: {kind: 'outflow' as const}},
    x3: {low: {kind: 'outflow' as const}, high: {kind: 'outflow' as const}}}

  const fluid = (x: number, y: number, z: number) => {
    const r2 = (x - 3.5) ** 2 + y * y + z * z
    return {rho: 1 + 0.5 * Math.exp(-6 * r2), p: 0.3 + 0.8 * Math.exp(-6 * r2), v1: -0.1, v2: 0.05 * z, v3: -0.05 * y}
  }
  const vecPot = (x: number, y: number, z: number): [number, number, number] => {
    const s = x - 3.5
    const env = Math.exp(-3 * (s * s + y * y + z * z))
    return [0.15 * y * env, -0.15 * s * env, 0.1 * (s - y) * env]
  }

  for (const dc of ['uct', 'flux-ct'] as const) {
    const sim = new KerrFluid3D({metric, eos: eos43, domain, cells: [10, 10, 10], boundary: periodic, divergenceControl: dc})
    sim.initializeWithVectorPotential(fluid, vecPot)
    expect(sim.diagnostics().maxDivergenceB).toBeLessThan(1e-13)
    sim.advanceTo(0.4)
    const d = sim.diagnostics()
    expect(d.maxDivergenceB).toBeLessThan(1e-13)
    expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
  }

  // Compare against divergenceControl: 'none' on a periodic 3D twisted blast to confirm div B actually grows without CT.
  const flat = minkowski3DMetric()
  const per3 = {
    x1: {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}},
    x2: {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}},
    x3: {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}},
  }
  const simNone = new KerrFluid3D({
    metric: flat, eos: eos53,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [10, 10, 10], boundary: per3, divergenceControl: 'none',
  })
  const simUct = new KerrFluid3D({
    metric: flat, eos: eos53,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [10, 10, 10], boundary: per3, divergenceControl: 'uct',
  })
  const twistedFluid = (x: number, y: number, z: number) => {
    const d2 = (x - 0.5) ** 2 + (y - 0.5) ** 2 + (z - 0.5) ** 2
    return {rho: 1, p: 0.2 + 2 * Math.exp(-30 * d2), v1: 0.1 * Math.sin(2 * Math.PI * y), v2: 0.1 * Math.sin(2 * Math.PI * z), v3: 0.1 * Math.sin(2 * Math.PI * x)}
  }
  const twistedA = (x: number, y: number, z: number): [number, number, number] => [
    0.05 * Math.sin(2 * Math.PI * y) * Math.cos(2 * Math.PI * z),
    0.05 * Math.sin(2 * Math.PI * z) * Math.cos(2 * Math.PI * x),
    0.05 * Math.sin(2 * Math.PI * x) * Math.cos(2 * Math.PI * y),
  ]
  simUct.initializeWithVectorPotential(twistedFluid, twistedA)
  // Initialize simNone with the exact same cell-centered B field.
  simNone.initialize((x, y, z) => {
    const k = 2 * Math.PI
    return {
      ...twistedFluid(x, y, z),
      b1: 0.05 * k * (Math.cos(k * x) * Math.cos(k * y) + Math.sin(k * y) * Math.sin(k * z)),
      b2: 0.05 * k * (Math.cos(k * y) * Math.cos(k * z) + Math.sin(k * z) * Math.sin(k * x)),
      b3: 0.05 * k * (Math.cos(k * z) * Math.cos(k * x) + Math.sin(k * x) * Math.sin(k * y)),
    }
  })
  simUct.advanceTo(0.25)
  simNone.advanceTo(0.25)
  expect(simUct.diagnostics().maxDivergenceB).toBeLessThan(1e-13)
  expect(simNone.diagnostics().maxDivergenceB).toBeGreaterThan(1e-3)
})

test('horizon-penetrating 3D Spherical Kerr–Schild (χ=0.9) closes Killing energy, angular momentum S_φ and B budget', () => {
  // r_+ = 1 + √(1 - 0.81) ≈ 1.4359, so rMin = 1.3 penetrates the event horizon!
  const metric = sphericalKerrSchildMetric(1, 0.9)
  const inflow = (r: number, th: number): KerrFluidPrimitiveInput => ({
    rho: 1 / (r * r),
    p: 0.05 / (r * r),
    v1: -0.25 / Math.sqrt(r),
    v2: 0.02 * Math.sin(2 * th),
    v3: 0.04 / r,
  })
  const sim = new KerrFluid3D({
    metric, eos: eos43,
    domain: {x1: [1.3, 4.5], x2: [0.35 * Math.PI, 0.65 * Math.PI], x3: [0, 2 * Math.PI]},
    cells: [12, 8, 12],
    boundary: {
      x1: {low: {kind: 'outflow'}, high: {kind: 'fixed', state: (r, th) => inflow(r, th)}},
      x2: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
    },
    integrator: 'rk2',
    reconstruction: 'minmod',
  })
  // Poloidal vector potential A_φ = −0.2 cos(θ) + azimuthal modulation A_r.
  sim.initializeWithVectorPotential(
    (r, th, ph) => {
      const base = inflow(r, th)
      return {...base, rho: base.rho * (1 + 0.1 * Math.sin(ph))}
    },
    (_r, th) => [0, 0, -0.2 * Math.cos(th)],
  )

  // Verify azimuthal momentum source s_{S_φ} ≡ 0 identically by Kerr axisymmetry (∂_φ g_μν = 0).
  const gs = sim.metricAt(4, 3, 5)
  expect(momentumSource3D(sim.primitive(4, 3, 5), gs, eos43)[2]).toBe(0)

  sim.advanceTo(0.8)
  const d = sim.diagnostics()
  expect(d.maxDivergenceB).toBeLessThan(1e-12)
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-11)).toBe(true)
  expect(d.steps).toBeGreaterThan(5)
})

// ---------------------------------------------------------------------------------------------------------------------
// 4. 3D Convergence tests: oblique 3D Alfvén wave, 3D non-diagonal curved advection, and 3D Michel accretion.

test('3D oblique Alfvén wave propagates at exact phase speed and converges at ~2nd order', () => {
  // Propagate along unit vector n = (1, 1, 1)/√3 in periodic 3D box [0, 1]³.
  const rho = 1, p = 1, bMag = 1, rhoh = rho + 2.5 * p
  const cA = bMag / Math.sqrt(rhoh + bMag * bMag), amp = 1e-3
  const inv3 = 1 / Math.sqrt(3)
  const n = [inv3, inv3, inv3]
  // Polarization vector e = (1, -1, 0)/√2 orthogonal to n.
  const e = [1 / Math.SQRT2, -1 / Math.SQRT2, 0]
  const k = 2 * Math.PI
  const errors: number[] = []
  const per = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}

  for (const N of [8, 12, 18]) {
    const sim = new KerrFluid3D({
      metric: minkowski3DMetric(), eos: eos53,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [N, N, N],
      boundary: {x1: per, x2: per, x3: per},
      cfl: 0.4,
    })
    // Wavelength along n is λ = 1/√3, so phase is 2π(x + y + z). Period T = λ / cA = 1 / (√3 cA).
    // Quarter period t = 0.25 / (√3 cA) shifts wave by 1/4 wavelength.
    const tEnd = 0.25 / (Math.sqrt(3) * cA)
    const coefB = -Math.sqrt(rhoh + bMag * bMag)
    const nxe = [n[1]! * e[2]! - n[2]! * e[1]!, n[2]! * e[0]! - n[0]! * e[2]!, n[0]! * e[1]! - n[1]! * e[0]!]
    const aAmp = coefB * amp / (k * Math.sqrt(3))
    sim.initializeWithVectorPotential(
      (x, y, z) => {
        const wv = amp * Math.sin(k * (x + y + z))
        return {rho, p, v1: wv * e[0]!, v2: wv * e[1]!, v3: wv * e[2]!}
      },
      (x, y, z) => {
        const c = aAmp * Math.cos(k * (x + y + z))
        return [
          -bMag * inv3 * y + c * nxe[0]!,
          -bMag * inv3 * z + c * nxe[1]!,
          -bMag * inv3 * x + c * nxe[2]!,
        ]
      },
    )
    sim.advanceTo(tEnd)

    const v1 = sim.field('v1'), exact = new Float64Array(v1.length)
    let pIdx = 0
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        for (let m = 0; m < N; m++) {
          const [x, y, z] = sim.coordinatesAt(i, j, m)
          exact[pIdx++] = amp * e[0]! * Math.sin(k * (x + y + z - 0.25))
        }
      }
    }
    errors.push(l2(v1, exact) / amp)
    const d = sim.diagnostics()
    expect(d.maxDivergenceB).toBeLessThan(1e-13)
    expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
  }
  expect(errors[2]!).toBeLessThan(0.12)
  expect(orderRatio(errors[0]!, errors[1]!, 1.5)).toBeGreaterThan(1.5)
  expect(orderRatio(errors[1]!, errors[2]!, 1.5)).toBeGreaterThan(1.6)
})

test('3D non-diagonal curved-coordinate contact advection converges at 2nd order (3D metric covariance)', () => {
  // Coordinate map (ξ1, ξ2, ξ3) → (X, Y, Z) = (ξ1 + a sin(2π ξ2)/(2π), ξ2 + b sin(2π ξ3)/(2π), ξ3).
  // Jacobian J has off-diagonal J_{12} and J_{23}, so γ = J^T J is fully non-diagonal and periodic on [0, 1]³!
  const a = 0.25, b = 0.25, k = 2 * Math.PI
  const d12 = (u2: number) => a * Math.cos(k * u2)
  const d23 = (u3: number) => b * Math.cos(k * u3)
  const dd12 = (u2: number) => -a * k * Math.sin(k * u2)
  const dd23 = (u3: number) => -b * k * Math.sin(k * u3)
  // J = [[1, d12, 0], [0, 1, d23], [0, 0, 1]] => γ = J^T J:
  // g11=1, g12=d12, g13=0, g22=1+d12², g23=d23, g33=1+d23².
  const metric = custom3DMetric({
    alpha: () => 1,
    g11: () => 1,
    g12: (_u1, u2) => d12(u2),
    g13: () => 0,
    g22: (_u1, u2) => 1 + d12(u2) ** 2,
    g23: (_u1, _u2, u3) => d23(u3),
    g33: (_u1, _u2, u3) => 1 + d23(u3) ** 2,
    derivatives: {
      alpha: () => [0, 0, 0],
      g11: () => [0, 0, 0],
      g12: (_u1, u2) => [0, dd12(u2), 0],
      g13: () => [0, 0, 0],
      g22: (_u1, u2) => [0, 2 * d12(u2) * dd12(u2), 0],
      g23: (_u1, _u2, u3) => [0, 0, dd23(u3)],
      g33: (_u1, _u2, u3) => [0, 0, 2 * d23(u3) * dd23(u3)],
    },
  })
  const vx = 0.3, vy = 0.2, vz = 0.15
  // Contravariant velocity v^i = J^{-1} V_cart = (vx - d12*(vy - d23*vz), vy - d23*vz, vz).
  const rhoAt = (X: number, Y: number, Z: number) => 1 + 0.25 * Math.sin(k * X) * Math.cos(k * Y) * Math.sin(k * Z)
  const phys = (u1: number, u2: number, u3: number) => [
    u1 + a * Math.sin(k * u2) / k,
    u2 + b * Math.sin(k * u3) / k,
    u3,
  ] as const

  const per = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const errors: number[] = []
  for (const N of [8, 12, 18]) {
    const sim = new KerrFluid3D({
      metric, eos: eos53,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [N, N, N],
      boundary: {x1: per, x2: per, x3: per},
      integrator: 'rk2',
    })
    sim.initialize((u1, u2, u3) => {
      const [X, Y, Z] = phys(u1, u2, u3)
      const v3 = vz, v2 = vy - d23(u3) * v3, v1 = vx - d12(u2) * v2
      // Uniform Cartesian B = (0.3, 0, 0) => contravariant B^ξ = (0.3, 0, 0).
      return {rho: rhoAt(X, Y, Z), p: 1, v1, v2, v3, b1: 0.3, b2: 0, b3: 0}
    })
    const tEnd = 0.25
    sim.advanceTo(tEnd)

    const rho = sim.field('rho'), exact = new Float64Array(rho.length)
    let idx = 0
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        for (let m = 0; m < N; m++) {
          const [u1, u2, u3] = sim.coordinatesAt(i, j, m)
          const [X, Y, Z] = phys(u1, u2, u3)
          exact[idx++] = rhoAt(X - vx * tEnd, Y - vy * tEnd, Z - vz * tEnd)
        }
      }
    }
    errors.push(l2(rho, exact))
    const d = sim.diagnostics()
    expect(d.maxDivergenceB).toBeLessThan(1e-13)
    expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
    expect(Math.max(...Array.from(sim.field('p'), v => Math.abs(v - 1)))).toBeLessThan(0.03)
  }
  expect(errors[2]!).toBeLessThan(0.04)
  expect(orderRatio(errors[0]!, errors[1]!, 1.5)).toBeGreaterThan(1.5)
  expect(orderRatio(errors[1]!, errors[2]!, 1.5)).toBeGreaterThan(1.6)
})

// Exact Michel steady spherical inflow (Michel 1972) for Spherical Kerr–Schild (M=1, spin=0).
function michel3D(M: number, gamma: number, K: number, r0: number, rho0: number, u0: number) {
  const h = (rho: number) => 1 + gamma / (gamma - 1) * K * rho ** (gamma - 1)
  const cs2 = (rho: number) => gamma * K * rho ** (gamma - 1) / h(rho)
  const q = rho0 * u0 * r0 * r0, E = h(rho0) * Math.sqrt(1 - 2 * M / r0 + u0 * u0)
  return (r: number) => {
    const f = 1 - 2 * M / r, F = (u: number) => h(q / (r * r * u)) * Math.sqrt(f + u * u)
    let lo = f > 0 ? 1e-9 : Math.sqrt(-f) + 1e-12, hi = 100
    if (f > 0) {
      for (let i = 0; i < 200; i++) {
        const m = 0.5 * (lo + hi)
        if (m * m - cs2(q / (r * r * m)) * (f + m * m) < 0) lo = m; else hi = m
      }
    }
    let a = lo, b = 2 * lo + 1
    while (F(b) < E) b *= 2
    for (let i = 0; i < 200; i++) {
      const m = 0.5 * (a + b)
      if (F(m) < E) a = m; else b = m
    }
    const u = 0.5 * (a + b), rho = q / (r * r * u), z = 2 * M / r
    const alpha = 1 / Math.sqrt(1 + z), beta = z / (1 + z)
    const W = alpha * ((1 + z) * u * u + 1) / (Math.sqrt(u * u + f) + z * u)
    return {rho, p: K * rho ** gamma, v1: -u / W + beta / alpha, v2: 0, v3: 0}
  }
}

test('3D Spherical Kerr–Schild reproduces exact steady Michel radial accretion with radial monopole to ~2nd order', () => {
  const gamma = 4 / 3, eos = idealGasEos3D(gamma)
  const exact = michel3D(1, gamma, 0.01, 8, 1, Math.sqrt(2 / 8))
  const metric = sphericalKerrSchildMetric(1, 0)
  const fluxPhi = 2.0
  const exactMonopole = (r: number): KerrFluidPrimitiveInput => ({
    ...exact(r),
    b1: fluxPhi / (Math.sqrt(1 + 2 / r) * r * r),
    b2: 0,
    b3: 0,
  })
  const errors: number[] = []

  for (const [nr, nt] of [[10, 5], [20, 10], [30, 15]] as const) {
    const sim = new KerrFluid3D({
      metric, eos,
      domain: {x1: [1.5, 6.0], x2: [0.35 * Math.PI, 0.65 * Math.PI], x3: [0, 2 * Math.PI]},
      cells: [nr, nt, 4],
      boundary: {
        x1: {low: {kind: 'outflow'}, high: {kind: 'fixed', state: r => exactMonopole(r)}},
        x2: {low: {kind: 'fixed', state: r => exactMonopole(r)}, high: {kind: 'fixed', state: r => exactMonopole(r)}},
        x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
      },
      integrator: 'rk2',
    })
    // A_φ = −Φ₀ cos(θ) gives √γ B^r = Φ₀ sin(θ), which is the exact radial monopole in 3D spherical coordinates.
    sim.initializeWithVectorPotential(
      r => {
        const s = exact(r), bump = 1 + 0.15 * Math.exp(-((r - 3.8) ** 2))
        return {...s, rho: s.rho * bump, p: s.p * bump ** gamma}
      },
      (_r, th) => [0, 0, -fluxPhi * Math.cos(th)],
    )
    sim.advanceTo(12)

    const num: number[] = [], ref: number[] = []
    for (let i = 0; i < nr; i++) {
      for (let j = 0; j < nt; j++) {
        const [r] = sim.coordinatesAt(i, j, 1)
        if (r < 2.3) continue
        num.push(sim.primitive(i, j, 1).rho)
        ref.push(exact(r).rho)
      }
    }
    errors.push(l2(num, ref) / l2(ref, ref.map(() => 0)))
    const d = sim.diagnostics()
    expect(d.maxDivergenceB).toBeLessThan(1e-12)
    expect(d.budgetResidual.every(r => Math.abs(r) < 1e-10)).toBe(true)
  }
  expect(errors[2]!).toBeLessThan(1.5e-3)
  expect(orderRatio(errors[0]!, errors[1]!, 2)).toBeGreaterThan(1.6)
  expect(orderRatio(errors[1]!, errors[2]!, 1.5)).toBeGreaterThan(1.6)
})

test('3D relativistic magnetized blast wave on spinning Cartesian Kerr–Schild stays positive, symmetric and div-free', () => {
  const sim = new KerrFluid3D({
    metric: cartesianKerrSchildMetric(1, 0.8),
    eos: eos43,
    domain: {x1: [2.8, 4.8], x2: [-1, 1], x3: [-1, 1]},
    cells: [10, 10, 10],
    boundary: {
      x1: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x2: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x3: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    },
  })
  sim.initializeWithVectorPotential(
    (x, y, z) => {
      const r2 = (x - 3.8) ** 2 + y * y + z * z
      const hot = r2 < 0.12
      return {rho: hot ? 1.5 : 0.2, p: hot ? 2.5 : 0.05, v1: 0, v2: 0, v3: 0}
    },
    (x, y) => [0, 0, 0.4 * (x - 3.8) - 0.3 * y],
  )
  sim.advanceTo(0.35)
  const d = sim.diagnostics()
  expect(d.minDensity).toBeGreaterThan(0.05)
  expect(d.minPressure).toBeGreaterThan(0.01)
  expect(d.maxLorentz).toBeGreaterThan(1.05)
  expect(d.maxDivergenceB).toBeLessThan(1e-13)
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
})

// ---------------------------------------------------------------------------------------------------------------------
// 5. External radiation energy/momentum source interface, floors and CFL guard.

test('comovingRadiationForce satisfies exact Lorentz invariance and G_μ = −Λ u_μ for isotropic cooling', () => {
  const g = sphericalKerrSchildMetric(1, 0.9).sample(2.2, 1.1, 0.4, createKerrFluidMetricSample())
  const p: KerrFluidPrimitive = {rho: 1, p: 0.4, v1: -0.2, v2: 0.1, v3: 0.15, b1: 0.1, b2: 0.2, b3: -0.1}
  const w = new KerrFluidWork()
  expect(evaluateKerrFluid(p, g, eos53, w)).toBe(true)

  const coolingRate = 0.75
  const f = comovingRadiationForce(-coolingRate, [0, 0, 0], p, g)

  // Compute covariant u_μ = g_{μν} u^ν directly from the 4-metric.
  const b = [g.beta1, g.beta2, g.beta3]
  const gam = [[g.g11, g.g12, g.g13], [g.g12, g.g22, g.g23], [g.g13, g.g23, g.g33]]
  const g0i = [0, 1, 2].map(i => gam[i]![0]! * b[0]! + gam[i]![1]! * b[1]! + gam[i]![2]! * b[2]!)
  const g00 = -g.alpha * g.alpha + b[0]! * g0i[0]! + b[1]! * g0i[1]! + b[2]! * g0i[2]!
  const uCov = [
    g00 * w.u[0]! + g0i[0]! * w.u[1]! + g0i[1]! * w.u[2]! + g0i[2]! * w.u[3]!,
    g0i[0]! * w.u[0]! + gam[0]![0]! * w.u[1]! + gam[0]![1]! * w.u[2]! + gam[0]![2]! * w.u[3]!,
    g0i[1]! * w.u[0]! + gam[1]![0]! * w.u[1]! + gam[1]![1]! * w.u[2]! + gam[1]![2]! * w.u[3]!,
    g0i[2]! * w.u[0]! + gam[2]![0]! * w.u[1]! + gam[2]![1]! * w.u[2]! + gam[2]![2]! * w.u[3]!,
  ]
  expect(f.gt).toBeCloseTo(-coolingRate * uCov[0]!, 13)
  expect(f.gx1).toBeCloseTo(-coolingRate * uCov[1]!, 13)
  expect(f.gx2).toBeCloseTo(-coolingRate * uCov[2]!, 13)
  expect(f.gx3).toBeCloseTo(-coolingRate * uCov[3]!, 13)

  // Check general boosted anisotropic comoving force satisfies G_μ u^μ = −q^0_co.
  const q0 = -0.3
  const fAniso = comovingRadiationForce(q0, [0.4, -0.2, 0.15], p, g)
  const gDotU = fAniso.gt * w.u[0]! + fAniso.gx1 * w.u[1]! + fAniso.gx2 * w.u[2]! + fAniso.gx3 * w.u[3]!
  expect(gDotU).toBeCloseTo(-q0, 13)
})

test('external local radiation source cools plasma and exerts drag on curved Kerr–Schild with exact budget closure', () => {
  const per = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const baseOpts: KerrFluid3DOptions = {
    metric: cartesianKerrSchildMetric(1, 0.8),
    eos: eos43,
    domain: {x1: [3, 4], x2: [-0.5, 0.5], x3: [-0.5, 0.5]},
    cells: [6, 6, 6],
    boundary: {
      x1: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x2: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x3: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    },
  }
  const init = (x: number): KerrFluidPrimitiveInput => ({rho: 1, p: 0.4 + 0.05 * Math.sin(x), v1: 0.2, v2: 0.15, v3: 0, b1: 0.1, b2: 0, b3: 0.1})
  const simNoRad = new KerrFluid3D(baseOpts)
  simNoRad.initialize(init)
  simNoRad.advanceTo(0.3)

  const sim = new KerrFluid3D({
    ...baseOpts,
    externalSource(ctx, out) {
      // Local optically thin cooling proportional to pressure + comoving radiative drag.
      const lambda = 0.25 * ctx.primitive.p
      comovingRadiationForce(-lambda, [0, 0, 0], ctx.primitive, ctx.metric, out)
    },
  })
  sim.initialize(init)
  sim.advanceTo(0.3)
  const d = sim.diagnostics()
  expect(d.radiationTotals.energy).toBeLessThan(-0.01)
  expect(d.radiationTotals.momentum1).toBeLessThan(0) // radiative drag opposes v1 > 0
  expect(d.radiationTotals.momentum2).toBeLessThan(0) // radiative drag opposes v2 > 0
  expect(d.totals.energy).toBeLessThan(simNoRad.diagnostics().totals.energy)
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)

  // Verify periodic Minkowski purely local cooling drops energy by exact radiationTotals.energy.
  const simPer = new KerrFluid3D({
    metric: minkowski3DMetric(),
    eos: eos43,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [6, 6, 6],
    boundary: {x1: per, x2: per, x3: per},
    externalSource(ctx, out) {
      comovingRadiationForce(-0.4 * ctx.primitive.p, [0, 0, 0], ctx.primitive, ctx.metric, out)
    },
  })
  simPer.initialize(() => ({rho: 1, p: 0.5, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}))
  const ep0 = simPer.diagnostics().totals.energy
  simPer.advanceTo(0.4)
  const dp = simPer.diagnostics()
  expect(dp.totals.energy - ep0).toBeCloseTo(dp.radiationTotals.energy, 13)
  expect(dp.budgetResidual.every(r => Math.abs(r) < 1e-13)).toBe(true)
})

test('3D floors, multi-dimensional CFL guard and input validation', () => {
  const per = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const tube = (floors?: {density: number, pressure: number}) => {
    const sim = new KerrFluid3D({
      metric: minkowski3DMetric(), eos: eos53,
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
      cells: [8, 6, 6],
      boundary: {x1: {low: {kind: 'outflow'}, high: {kind: 'outflow'}}, x2: per, x3: per},
      reconstruction: 'constant', integrator: 'euler', cfl: 0.3, floors,
    })
    sim.initialize(x => x < 0.5 ? {rho: 1, p: 1, v1: 0, v2: 0, v3: 0} : {rho: 1e-9, p: 1e-12, v1: 0, v2: 0, v3: 0})
    return sim
  }
  const simF = tube({density: 1e-8, pressure: 1e-11})
  simF.advanceTo(0.15)
  const df = simF.diagnostics()
  expect(df.floorCells).toBeGreaterThan(0)
  expect(df.minDensity).toBeGreaterThanOrEqual(1e-8)
  expect(df.minPressure).toBeGreaterThanOrEqual(1e-11)
  expect(df.maxDivergenceB).toBeLessThan(1e-13)
  expect(df.budgetResidual.every(r => Math.abs(r) < 1e-10)).toBe(true)

  // CFL guard
  const sim = new KerrFluid3D({
    metric: minkowski3DMetric(), eos: eos53,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [8, 8, 8],
    boundary: {x1: per, x2: per, x3: per},
  })
  sim.initialize((x, y, z) => ({rho: 1 + 0.2 * Math.sin(2 * Math.PI * (x + y + z)), p: 0.5, v1: 0.2, v2: 0.2, v3: 0.2, b1: 0.1, b2: 0.1, b3: -0.2}))
  const before = sim.conserved(3, 4, 2), t0 = sim.time
  const stable = sim.stableStep()
  expect(stable).toBeGreaterThan(0)
  expect(code(() => sim.step(10 * stable))).toBe('cfl-violation')
  expect(sim.time).toBe(t0)
  expect(sim.conserved(3, 4, 2)).toEqual(before)
  expect(sim.step()).toBeCloseTo(stable, 14)
  expect(sim.diagnostics().courant).toBeLessThan(0.5)

  // Input validation
  expect(code(() => idealGasEos3D(1))).toBe('invalid-input')
  expect(code(() => idealGasEos3D(2.1))).toBe('invalid-input')
  expect(code(() => new KerrFluid3D({
    metric: minkowski3DMetric(), eos: eos53,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [2, 8, 8],
  } as KerrFluid3DOptions))).toBe('invalid-input')
  expect(code(() => new KerrFluid3D({
    metric: boyerLindquistMetric(1, 0.9), eos: eos53,
    domain: {x1: [1.2, 4], x2: [1, 2], x3: [0, 1]},
    cells: [6, 6, 6],
  }))).toBe('invalid-metric')
  expect(code(() => new KerrFluid3D({
    metric: cartesianKerrSchildMetric(1, 0), eos: eos53,
    domain: {x1: [-1, 1], x2: [-1, 1], x3: [-1, 1]},
    cells: [5, 5, 5],
  }))).toBe('invalid-metric')
  expect(code(() => new KerrFluid3D({
    metric: minkowski3DMetric(), eos: eos53,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells: [6, 6, 6],
    boundary: {x1: {low: {kind: 'periodic'}}},
  }))).toBe('invalid-input')
})
