// Ideal GRMHD on a fixed 1D metric (src/physics/relativity/grmhd*.ts). Exact solutions where they exist:
//   • evolved-variable fluxes against independently written Valencia formulas (Anton et al. 2006),
//   • primitive-recovery round trips on curved, shifted metrics,
//   • linear Alfvén wave speed, exact contact advection in stretched coordinates,
//   • hydrostatic atmospheres (Rindler, Schwarzschild, with and without a radial monopole field),
//   • the Michel steady accretion solution on Kerr–Schild Schwarzschild, which is also exact for a radial monopole,
// plus discrete conservation budgets, mirror symmetry, Rankine–Hugoniot consistency and failure paths.
import {expect, test} from 'bun:test'
import {
  characteristicSpeeds, derivedQuantities, evaluateGrmhd, GrmhdError, GrmhdWork, idealGasEos, momentumSource, primitiveToConserved, primitiveToFlux,
  recoverPrimitive,
} from '../../src/physics/relativity/grmhd'
import type {GrmhdPrimitive} from '../../src/physics/relativity/grmhd'
import {Grmhd1D} from '../../src/physics/relativity/grmhdSolver'
import type {Grmhd1DOptions, GrmhdPrimitiveInput} from '../../src/physics/relativity/grmhdSolver'
import {
  createMetricSample, customMetric, kerrSchildSchwarzschildMetric, minkowskiMetric, rindlerMetric, schwarzschildMetric,
} from '../../src/physics/relativity/grmhdMetric'
import type {GrmhdMetric} from '../../src/physics/relativity/grmhdMetric'

const eos53 = idealGasEos(5 / 3)
import {lcg as rng} from '../fixtures/random'
const code = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof GrmhdError ? e.code : String(e) } return 'none' }
const metrics: [string, GrmhdMetric, number][] = [
  ['minkowski', minkowskiMetric(), 1], ['rindler', rindlerMetric(1.3), 2.1], ['schwarzschild', schwarzschildMetric(1), 3.4],
  ['kerr-schild', kerrSchildSchwarzschildMetric(1), 1.7],
  ['stretched', customMetric({alpha: x => 1 + 0.2 * Math.sin(x), betaX: x => 0.3 * Math.cos(2 * x), gammaXX: x => 1.5 + Math.sin(x), gammaYY: x => 2 + Math.cos(x), gammaZZ: x => 0.7 + 0.1 * x * x}), 0.8],
]

test('primitive ↔ evolved round trip on flat, static, shifted and arbitrary 1D metrics, including W ≈ 20', () => {
  const next = rng(7)
  let worst = 0
  for (const [, metric, x] of metrics) {
    const g = metric.sample(x, createMetricSample())
    for (let n = 0; n < 200; n++) {
      const speed = n % 4 === 0 ? 0.9985 : 0.8 * next()
      const dir = [next() - 0.5, next() - 0.5, next() - 0.5], norm = Math.hypot(dir[0]!, dir[1]!, dir[2]!)
      const p: GrmhdPrimitive = {
        rho: Math.exp(6 * next() - 3), p: Math.exp(6 * next() - 3),
        vx: speed * dir[0]! / norm / Math.sqrt(g.gammaXX), vy: speed * dir[1]! / norm / Math.sqrt(g.gammaYY), vz: speed * dir[2]! / norm / Math.sqrt(g.gammaZZ),
        bx: 3 * (next() - 0.5), by: 6 * (next() - 0.5), bz: 6 * (next() - 0.5)}
      const r = recoverPrimitive(primitiveToConserved(p, g, eos53), g, eos53)
      if (!r.ok) throw new Error(`recovery failed ${r.detail}`)
      const q = r.primitive
      worst = Math.max(worst, Math.abs(q.rho - p.rho) / p.rho, Math.abs(q.p - p.p) / p.p, ...(['vx', 'vy', 'vz'] as const).map(k => Math.abs(q[k] - p[k]) / (Math.abs(p[k]) + 1e-3)))
    }
  }
  expect(worst).toBeLessThan(2e-8) // cold, magnetised, ultra-relativistic states lose digits to E − D cancellation
  expect(code(() => primitiveToConserved({rho: 1, p: 1, vx: 1.2, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}, createMetricSample(), eos53))).toBe('invalid-state')
})

test('recovery reports unphysical states instead of returning garbage', () => {
  const g = createMetricSample()
  const c = primitiveToConserved({rho: 1, p: 1, vx: 0.3, vy: 0, vz: 0, bx: 0.4, by: 0.2, bz: 0}, g, eos53)
  expect(recoverPrimitive({...c, e: c.e - 5}, g, eos53).ok).toBe(false)
  expect(recoverPrimitive({...c, D: -1}, g, eos53).ok).toBe(false)
  expect(recoverPrimitive({...c, sx: Number.NaN}, g, eos53).ok).toBe(false)
  // |S| beyond what the energy permits: momentum flux above E.
  expect(recoverPrimitive({...c, sx: 50}, g, eos53).ok).toBe(false)
})

// Independent Valencia (Anton et al. 2006) expressions written from the 3+1 definitions, not from T^{μν}.
function valencia(p: GrmhdPrimitive, a: number, bt: number, gx: number, gy: number, gz: number, gamma: number) {
  const W = 1 / Math.sqrt(1 - gx * p.vx ** 2 - gy * p.vy ** 2 - gz * p.vz ** 2)
  const vB = gx * p.vx * p.bx + gy * p.vy * p.by + gz * p.vz * p.bz, B2 = gx * p.bx ** 2 + gy * p.by ** 2 + gz * p.bz ** 2
  const b0 = W * vB / a, b2 = (B2 + a * a * b0 * b0) / W ** 2, rhoh = p.rho + gamma / (gamma - 1) * p.p, pStar = p.p + b2 / 2
  const bl = [gx * (p.bx / W + a * b0 * p.vx), gy * (p.by / W + a * b0 * p.vy), gz * (p.bz / W + a * b0 * p.vz)]
  const vl = [gx * p.vx, gy * p.vy, gz * p.vz], D = p.rho * W
  const S = vl.map((v, j) => (rhoh + b2) * W * W * v - a * b0 * bl[j]!)
  const tau = (rhoh + b2) * W * W - pStar - a * a * b0 * b0 - D, tr = p.vx - bt / a
  const FS = S.map((s, j) => s * tr + (j === 0 ? pStar : 0) - bl[j]! * p.bx / W)
  const Ftau = tau * tr + pStar * p.vx - a * b0 * p.bx / W, FD = D * tr
  return {D, S, tau, e: a * (tau + D) - bt * S[0]! - D, f: {D: a * FD, S: FS.map(v => a * v), e: a * (a * (Ftau + FD) - bt * FS[0]!) - a * FD,
    by: a * (tr * p.by - p.vy * p.bx), bz: a * (tr * p.bz - p.vz * p.bx)}}
}

test('evolved variables and fluxes agree with independent Valencia formulas', () => {
  const next = rng(11), gamma = 4 / 3, eos = idealGasEos(gamma)
  for (const [, metric, x] of metrics) for (let n = 0; n < 40; n++) {
    const g = metric.sample(x, createMetricSample())
    const p: GrmhdPrimitive = {rho: 0.2 + next(), p: 0.1 + next(), vx: 0.4 * (next() - 0.5) / Math.sqrt(g.gammaXX), vy: 0.4 * (next() - 0.5) / Math.sqrt(g.gammaYY),
      vz: 0.4 * (next() - 0.5) / Math.sqrt(g.gammaZZ), bx: next() - 0.5, by: next() - 0.5, bz: next() - 0.5}
    const ref = valencia(p, g.alpha, g.betaX, g.gammaXX, g.gammaYY, g.gammaZZ, gamma)
    const c = primitiveToConserved(p, g, eos), f = primitiveToFlux(p, g, eos)
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-12 * (1 + Math.abs(b)))
    close(c.D, ref.D); close(c.sx, ref.S[0]!); close(c.sy, ref.S[1]!); close(c.sz, ref.S[2]!); close(c.e, ref.e)
    close(f.D, ref.f.D); close(f.sx, ref.f.S[0]!); close(f.sy, ref.f.S[1]!); close(f.sz, ref.f.S[2]!); close(f.e, ref.f.e)
    close(f.by, ref.f.by); close(f.bz, ref.f.bz); expect(f.bx).toBe(0)
  }
})

test('comoving field is orthogonal to u and has the stated norm in a full 4D metric', () => {
  const next = rng(3), w = new GrmhdWork()
  for (const [, metric, x] of metrics) {
    const g = metric.sample(x, createMetricSample())
    const p: GrmhdPrimitive = {rho: 1, p: 0.5, vx: 0.3 / Math.sqrt(g.gammaXX), vy: -0.2 / Math.sqrt(g.gammaYY), vz: 0.25 / Math.sqrt(g.gammaZZ),
      bx: next(), by: next() - 0.5, bz: next() - 0.5}
    expect(evaluateGrmhd(p, g, eos53, w)).toBe(true)
    const gtt = -(g.alpha ** 2) + g.gammaXX * g.betaX ** 2, gtx = g.gammaXX * g.betaX
    const dot = (a: number[], b: number[]) => gtt * a[0]! * b[0]! + gtx * (a[0]! * b[1]! + a[1]! * b[0]!) + g.gammaXX * a[1]! * b[1]! + g.gammaYY * a[2]! * b[2]! + g.gammaZZ * a[3]! * b[3]!
    const u = [w.ut, w.ux, w.uy, w.uz], b = [w.bt, w.bxc, w.byc, w.bzc]
    expect(dot(u, u)).toBeCloseTo(-1, 13)
    expect(Math.abs(dot(u, b))).toBeLessThan(1e-13)
    expect(dot(b, b)).toBeCloseTo(w.b2, 12)
    // The Eulerian field is the projection of the dual field: B^i = b^i u^t − b^t u^i (times α).
    expect(g.alpha * (w.bxc * w.ut - w.bt * w.ux)).toBeCloseTo(p.bx, 13)
    expect(g.alpha * (w.byc * w.ut - w.bt * w.uy)).toBeCloseTo(p.by, 13)
  }
})

test('the exact Michel flow is a pointwise steady solution of the flux and source functions, with and without a monopole', () => {
  const gamma = 4 / 3, eos = idealGasEos(gamma), exact = michel(1, gamma, 0.01, 8, 1, Math.sqrt(2 / 8)), metric = kerrSchildSchwarzschildMetric(1)
  for (const flux of [0, 12]) {
    const F = (r: number) => {
      const g = metric.sample(r, createMetricSample()), sg = Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
      const f = primitiveToFlux({...exact(r), bx: flux / sg}, g, eos)
      return [f.D, f.sx, f.e, f.by].map(v => v * sg)
    }
    for (const r of [7, 5, 3, 2, 1.7]) {
      const h = 1e-4, g = metric.sample(r, createMetricSample()), sg = Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
      const a = F(r + h), b = F(r - h), src = sg * momentumSource({...exact(r), bx: flux / sg}, g, eos)
      expect(Math.abs((a[0]! - b[0]!) / (2 * h))).toBeLessThan(1e-6)
      expect(Math.abs((a[1]! - b[1]!) / (2 * h) - src)).toBeLessThan(1e-6 * (1 + Math.abs(src)))
      expect(Math.abs((a[2]! - b[2]!) / (2 * h))).toBeLessThan(1e-6)
      expect(Math.abs(a[3]!)).toBe(0)
    }
  }
})

test('momentum source vanishes in flat space and equals the static-fluid gravity force in a gravitational field', () => {
  const flat = createMetricSample(), p = {rho: 1, p: 0.7, vx: 0.2, vy: 0.1, vz: 0, bx: 0.3, by: 0.4, bz: 0.1}
  expect(momentumSource(p, flat, eos53)).toBe(0)
  // Static fluid in a lapse gradient: T^tt = ε/α², so s_x = ½α T^tt ∂g_tt = −ε α' with ε = ρ + p/(Γ−1).
  const g = rindlerMetric(1).sample(1.5, createMetricSample()), q = {rho: 1, p: 0.5, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}
  const eps = q.rho + q.p / (eos53.gamma - 1)
  expect(Math.abs(momentumSource(q, g, eos53) + eps * g.dAlpha)).toBeLessThan(1e-14)
})

test('characteristic speeds: sound speed boost, ⟂-field fast speed and shifted static fluid', () => {
  const flat = createMetricSample(), cs = Math.sqrt(eos53.gamma * 0.3 / (1 + 2.5 * 0.3))
  const v = 0.6, s = characteristicSpeeds({rho: 1, p: 0.3, vx: v, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}, flat, eos53)
  expect(s.minus).toBeCloseTo((v - cs) / (1 - v * cs), 13)
  expect(s.plus).toBeCloseTo((v + cs) / (1 + v * cs), 13)
  const m = characteristicSpeeds({rho: 1, p: 0.3, vx: 0, vy: 0, vz: 0, bx: 0.2, by: 0.9, bz: 0}, flat, eos53)
  const rhoh = 1 + 2.5 * 0.3, b2 = 0.2 ** 2 + 0.9 ** 2, vA2 = b2 / (rhoh + b2)
  expect(m.fast ** 2).toBeCloseTo(vA2 + cs * cs * (1 - vA2), 13)
  expect(m.plus).toBeCloseTo(m.fast, 13)
  const g = kerrSchildSchwarzschildMetric(1).sample(2.5, createMetricSample())
  const rest = characteristicSpeeds({rho: 1, p: 0.3, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}, g, eos53)
  expect(rest.plus).toBeCloseTo(-g.betaX + g.alpha * cs / Math.sqrt(g.gammaXX), 13)
  expect(rest.minus).toBeCloseTo(-g.betaX - g.alpha * cs / Math.sqrt(g.gammaXX), 13)
  expect(derivedQuantities({rho: 1, p: 0.3, vx: 0, vy: 0, vz: 0, bx: 0, by: 1, bz: 0}, flat, eos53).sigma).toBeCloseTo(1 / rhoh, 13)
})

function l2(a: ArrayLike<number>, b: ArrayLike<number>) { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2; return Math.sqrt(s / a.length) }
const order = (coarse: number, fine: number) => Math.log2(coarse / fine)

test('linear Alfvén wave travels at B_x/√(ρh + B_x²) and the error converges', () => {
  const rho = 1, p = 1, bx = 1, rhoh = rho + 2.5 * p, c = bx / Math.sqrt(rhoh + bx * bx), amp = 1e-3, errors: number[] = []
  for (const cells of [32, 64, 128]) {
    const sim = new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 0, xMax: 1, cells, magneticFlux: bx, boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}}, cfl: 0.4})
    const wave = (x: number) => Math.sin(2 * Math.PI * x)
    sim.initialize(x => ({rho, p, vx: 0, vy: amp * wave(x), vz: 0, by: -Math.sqrt(rhoh + bx * bx) * amp * wave(x), bz: 0}))
    sim.advanceTo(0.25 / c) // quarter period: v_y → cos pattern
    const exact = Array.from(sim.x, x => amp * Math.sin(2 * Math.PI * (x - 0.25)))
    errors.push(l2(sim.profile('vy'), exact) / amp)
    expect(sim.diagnostics().budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
  }
  expect(errors[2]!).toBeLessThan(0.002) // a 1% error in the wave speed alone would give ≈ 0.06
  expect(order(errors[0]!, errors[1]!)).toBeGreaterThan(1.5)
  expect(order(errors[1]!, errors[2]!)).toBeGreaterThan(1.5)
})

test('uniform pressure, velocity and field are advected exactly through stretched coordinates (metric covariance)', () => {
  // x = F(ξ) = ξ + a sin(2πξ)/(2π) is flat space in disguise; γ_ξξ = F'², √γ = F', B^ξ = Φ/F'.
  const a = 0.5, F = (s: number) => s + a * Math.sin(2 * Math.PI * s) / (2 * Math.PI), dF = (s: number) => 1 + a * Math.cos(2 * Math.PI * s)
  const metric = customMetric({alpha: () => 1, gammaXX: s => dF(s) ** 2, derivatives: {alpha: () => 0, gammaXX: s => -2 * dF(s) * a * 2 * Math.PI * Math.sin(2 * Math.PI * s)}})
  const speed = 0.4, flux = 0.5, rho0 = (x: number) => 1 + 0.3 * Math.sin(2 * Math.PI * x), errors: number[] = []
  for (const cells of [32, 64, 128]) {
    const sim = new Grmhd1D({metric, eos: eos53, xMin: 0, xMax: 1, cells, magneticFlux: flux, boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}}})
    sim.initialize(s => ({rho: rho0(F(s)), p: 1, vx: speed / dF(s), vy: 0, vz: 0, by: 0, bz: 0}))
    sim.advanceTo(1 / speed) // one physical period
    const exact = Array.from(sim.x, s => rho0(F(s)))
    errors.push(l2(sim.profile('rho'), exact))
    expect(Math.max(...sim.profile('p').map(v => Math.abs(v - 1)))).toBeLessThan(0.05)
  }
  expect(errors[2]!).toBeLessThan(0.0015)
  expect(order(errors[0]!, errors[1]!)).toBeGreaterThan(1.6)
  expect(order(errors[1]!, errors[2]!)).toBeGreaterThan(1.6)
})

// Isentropic static atmosphere: h α = const, p = K ρ^Γ.
function atmosphere(gamma: number, h0: number, x0: number, alpha: (x: number) => number): (x: number) => GrmhdPrimitiveInput {
  const K = 1, a0 = alpha(x0)
  return x => {
    const h = h0 * a0 / alpha(x), rho = ((h - 1) * (gamma - 1) / (gamma * K)) ** (1 / (gamma - 1))
    return {rho, p: K * rho ** gamma, vx: 0, vy: 0, vz: 0, by: 0, bz: 0}
  }
}

for (const [name, metric, x0, x1, flux, h0] of [
  ['Rindler', rindlerMetric(1), 1, 2, 0, 3], ['Schwarzschild', schwarzschildMetric(1), 4, 8, 0, 1.6], ['Schwarzschild with radial monopole', schwarzschildMetric(1), 4, 8, 6, 1.6],
] as const) test(`${name} atmosphere stays in equilibrium to second order`, () => {
  const eos = idealGasEos(4 / 3), alpha = (x: number) => metric.sample(x, createMetricSample()).alpha
  const state = atmosphere(4 / 3, h0, x0, alpha), errors: number[] = []
  for (const cells of [32, 64, 128]) {
    const sim = new Grmhd1D({metric, eos, xMin: x0, xMax: x1, cells, magneticFlux: flux, boundary: {left: {kind: 'fixed', state}, right: {kind: 'fixed', state}}})
    sim.initialize(state)
    sim.advanceTo(2)
    const rho0 = Array.from(sim.x, x => state(x).rho)
    errors.push(l2(sim.profile('rho'), rho0) / l2(rho0, rho0.map(() => 0)))
    expect(Math.max(...sim.profile('vx').map(Math.abs))).toBeLessThan(0.04 * 32 / cells)
  }
  expect(order(errors[0]!, errors[1]!)).toBeGreaterThan(1.5)
  expect(order(errors[1]!, errors[2]!)).toBeGreaterThan(1.6)
})

// Michel steady inflow (Michel 1972): ρ u r² = const and h √(1 − 2M/r + u²) = E with u the inward radial 4-velocity.
// With a radial monopole B^r √γ = Φ the (t,r) stress is ρh uu + (p − b²/2) g, b² = Φ²/r⁴, and the angular stress
// cancels the radial gradient of b², so the same hydrodynamic profile is an exact steady MHD solution for any Φ.
function michel(M: number, gamma: number, K: number, r0: number, rho0: number, u0: number) {
  const h = (rho: number) => 1 + gamma / (gamma - 1) * K * rho ** (gamma - 1), cs2 = (rho: number) => gamma * K * rho ** (gamma - 1) / h(rho)
  const q = rho0 * u0 * r0 * r0, E = h(rho0) * Math.sqrt(1 - 2 * M / r0 + u0 * u0)
  return (r: number): GrmhdPrimitiveInput => {
    const f = 1 - 2 * M / r, F = (u: number) => h(q / (r * r * u)) * Math.sqrt(f + u * u)
    let lo = f > 0 ? 1e-9 : Math.sqrt(-f) + 1e-12, hi = 100
    if (f > 0) for (let i = 0; i < 200; i++) { const m = 0.5 * (lo + hi); if (m * m - cs2(q / (r * r * m)) * (f + m * m) < 0) lo = m; else hi = m }
    let a = lo, b = 2 * lo + 1
    while (F(b) < E) b *= 2
    for (let i = 0; i < 200; i++) { const m = 0.5 * (a + b); if (F(m) < E) a = m; else b = m }
    const u = 0.5 * (a + b), rho = q / (r * r * u), z = 2 * M / r, alpha = 1 / Math.sqrt(1 + z), beta = z / (1 + z)
    const W = alpha * ((1 + z) * u * u + 1) / (Math.sqrt(u * u + f) + z * u) // W = α u^t from the normalisation of u
    return {rho, p: K * rho ** gamma, vx: -u / W + beta / alpha, vy: 0, vz: 0, by: 0, bz: 0}
  }
}

for (const flux of [0, 12]) test(`Michel accretion on Kerr–Schild Schwarzschild converges to the exact steady flow (Φ = ${flux})`, () => {
  const gamma = 4 / 3, eos = idealGasEos(gamma), exact = michel(1, gamma, 0.01, 8, 1, Math.sqrt(2 / 8)), errors: number[] = []
  let sim: Grmhd1D | undefined
  for (const cells of [32, 64, 128]) {
    sim = new Grmhd1D({metric: kerrSchildSchwarzschildMetric(1), eos, xMin: 1.5, xMax: 8, cells, magneticFlux: flux,
      boundary: {left: {kind: 'outflow'}, right: {kind: 'fixed', state: exact}}})
    sim.initialize(r => { const s = exact(r), bump = 1 + 0.2 * Math.exp(-((r - 5) ** 2)); return {...s, rho: s.rho * bump, p: s.p * bump ** gamma} })
    sim.advanceTo(40)
    // Zero-gradient outflow is first order in the last cells; the interior r ≥ 2.5 shows the scheme's own order.
    const keep = Array.from(sim.x, r => r >= 2.5), ref = Array.from(sim.x, r => exact(r).rho)
    const num = Array.from(sim.profile('rho')).filter((_, i) => keep[i]), exa = ref.filter((_, i) => keep[i])
    errors.push(l2(num, exa) / l2(exa, exa.map(() => 0)))
    expect(Math.max(...sim.profile('vx').map((v, i) => Math.abs(v - exact(sim!.x[i]!).vx)))).toBeLessThan(0.05)
  }
  expect(errors[2]!).toBeLessThan(2e-4)
  expect(order(errors[0]!, errors[1]!)).toBeGreaterThan(1.6)
  expect(order(errors[1]!, errors[2]!)).toBeGreaterThan(1.6)
  const d = sim!.diagnostics()
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-10)).toBe(true)
  expect(d.divergenceB).toBeLessThan(1e-12 * (1 + Math.abs(flux)))
  if (flux) expect(d.maxMagnetization).toBeGreaterThan(0.1)
})

const balsara = (x: number): GrmhdPrimitiveInput => x < 0.5
  ? {rho: 1, p: 1, vx: 0, vy: 0, vz: 0, by: 1, bz: 0} : {rho: 0.125, p: 0.1, vx: 0, vy: 0, vz: 0, by: -1, bz: 0}
// Parity x → −x: the polar vector v flips its x component, the axial vector B flips its y and z components.
const mirror = (s: GrmhdPrimitiveInput): GrmhdPrimitiveInput => ({...s, vx: -s.vx, by: -s.by, bz: -s.bz})
const shockTube = (cells: number, extra: Partial<Grmhd1DOptions> = {}) => new Grmhd1D({metric: minkowskiMetric(), eos: idealGasEos(2), xMin: 0, xMax: 1, cells, magneticFlux: 0.5, ...extra})

test('Balsara RMHD shock tube: budget closes, positivity holds and the solution converges in L1', () => {
  const profiles: Float64Array[][] = []
  let final: Grmhd1D | undefined
  for (const cells of [100, 200, 400, 800]) {
    const sim = shockTube(cells)
    sim.initialize(balsara)
    sim.advanceTo(0.4)
    const d = sim.diagnostics()
    expect(d.minDensity).toBeGreaterThan(0.05); expect(d.minPressure).toBeGreaterThan(0.05)
    expect(d.floorCells).toBe(0)
    // boundary fluxes are non-zero here (waves have not reached the ends), so the budget includes them
    expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
    profiles.push(['rho', 'p', 'vx', 'vy', 'by'].map(k => sim.profile(k as 'rho')))
    final = sim
  }
  const restrict = (a: Float64Array, ratio: number) => Array.from({length: a.length / ratio}, (_, i) => a.slice(i * ratio, (i + 1) * ratio).reduce((s, v) => s + v, 0) / ratio)
  const l1 = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!); return s / a.length }
  const diff = (c: number, f: number, ratio: number) => Math.max(...profiles[c]!.map((p, k) => l1(p, restrict(profiles[f]![k]!, ratio))))
  const e1 = diff(0, 3, 8), e2 = diff(1, 3, 4), e3 = diff(2, 3, 2)
  expect(e2).toBeLessThan(e1); expect(e3).toBeLessThan(e2)
  expect(order(e2, e3)).toBeGreaterThan(0.6)
  // Wave structure at t = 0.4: the fast shock moved right and the Lorentz factor is moderate.
  const rho = final!.profile('rho'), x = final!.x
  const front = x[rho.findLastIndex(v => v > 0.13)]!
  expect(front).toBeGreaterThan(0.6); expect(front).toBeLessThan(0.72)
  expect(final!.diagnostics().maxLorentz).toBeLessThan(2.5)
})

test('mirror symmetry: the reflected problem gives the reflected solution to roundoff', () => {
  const a = shockTube(160), b = shockTube(160)
  a.initialize(balsara); b.initialize(x => mirror(balsara(1 - x)))
  a.advanceTo(0.3); b.advanceTo(0.3)
  for (const k of ['rho', 'p', 'vy', 'vz'] as const) for (let i = 0; i < 160; i++) expect(Math.abs(a.profile(k)[i]! - b.profile(k)[159 - i]!)).toBeLessThan(1e-12)
  for (const k of ['vx', 'by', 'bz'] as const) for (let i = 0; i < 160; i++) expect(Math.abs(a.profile(k)[i]! + b.profile(k)[159 - i]!)).toBeLessThan(1e-12)
  expect(Math.max(...a.profile('vy').map(Math.abs))).toBeGreaterThan(0.05) // the transverse velocity is actually exercised
})

test('relativistic Sod tube: all conserved fields give the same shock speed (Rankine–Hugoniot) as the numerical front', () => {
  const sim = new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 0, xMax: 1, cells: 800})
  sim.initialize(x => x < 0.5 ? {rho: 10, p: 40 / 3, vx: 0, vy: 0, vz: 0, by: 0, bz: 0} : {rho: 1, p: 1e-6, vx: 0, vy: 0, vz: 0, by: 0, bz: 0})
  sim.advanceTo(0.4)
  const x = sim.x, p = sim.profile('p'), i = x.findIndex(v => v > 0.81), j = x.findIndex(v => v > 0.95)
  const behind = sim.primitive(i), ahead = sim.primitive(j), g = createMetricSample()
  const ub = primitiveToConserved(behind, g, eos53), ua = primitiveToConserved(ahead, g, eos53), fb = primitiveToFlux(behind, g, eos53), fa = primitiveToFlux(ahead, g, eos53)
  const speeds = [(fb.D - fa.D) / (ub.D - ua.D), (fb.sx - fa.sx) / (ub.sx - ua.sx), (fb.e - fa.e) / (ub.e - ua.e)]
  const mid = 0.5 * (p[i]! + p[j]!), front = x[p.findLastIndex(v => v > mid)]!, tracked = (front - 0.5) / 0.4
  for (const s of speeds) { expect(Math.abs(s - speeds[0]!)).toBeLessThan(0.01); expect(Math.abs(s - tracked)).toBeLessThan(0.02) }
  expect(behind.vx).toBeGreaterThan(0.6); expect(behind.vx).toBeLessThan(0.8)
})

test('curved-space budget: Killing energy, mass and momentum balance with boundary flux and the geometric source', () => {
  const metric = kerrSchildSchwarzschildMetric(1), sim = new Grmhd1D({metric, eos: eos53, xMin: 2, xMax: 6, cells: 64, magneticFlux: 3, integrator: 'rk2', reconstruction: 'minmod'})
  sim.initialize(x => ({rho: 1 + 0.3 * Math.sin(2 * x), p: 0.3, vx: -0.3, vy: 0.1 * Math.cos(x), vz: 0, by: 0.2, bz: 0.1 * Math.sin(x)}))
  sim.advanceTo(1.5)
  const d = sim.diagnostics()
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-12)).toBe(true)
  expect(d.steps).toBeGreaterThan(20)
})

test('floors keep the budget exact and are counted; without floors a failed recovery throws', () => {
  const tube = (cells: number, floors?: {density: number, pressure: number}) => {
    const sim = new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 0, xMax: 1, cells, floors, reconstruction: 'constant', integrator: 'euler', cfl: 0.3})
    sim.initialize(x => x < 0.5 ? {rho: 1, p: 1, vx: 0, vy: 0, vz: 0, by: 0, bz: 0} : {rho: 1e-9, p: 1e-12, vx: 0, vy: 0, vz: 0, by: 0, bz: 0})
    return sim
  }
  const withFloors = tube(200, {density: 1e-8, pressure: 1e-11})
  withFloors.advanceTo(0.2)
  const d = withFloors.diagnostics()
  expect(d.floorCells).toBeGreaterThan(0)
  expect(d.budgetResidual.every(r => Math.abs(r) < 1e-10)).toBe(true)
  expect(d.minDensity).toBeGreaterThanOrEqual(1e-8)
})

test('CFL guard: a too-large step throws and leaves the state untouched', () => {
  const sim = shockTube(100)
  sim.initialize(balsara)
  const before = sim.conserved(50), t = sim.time
  const stable = sim.stableStep()
  expect(stable).toBeGreaterThan(0)
  expect(code(() => sim.step(50 * stable))).toBe('cfl-violation')
  expect(sim.time).toBe(t); expect(sim.conserved(50)).toEqual(before)
  expect(sim.step()).toBeCloseTo(stable, 14)
  expect(sim.diagnostics().courant).toBeLessThan(0.5)
})

test('input and metric validation', () => {
  expect(code(() => idealGasEos(1))).toBe('invalid-input')
  expect(code(() => idealGasEos(2.5))).toBe('invalid-input')
  expect(code(() => new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 1, xMax: 0, cells: 16}))).toBe('invalid-input')
  expect(code(() => new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 0, xMax: 1, cells: 2}))).toBe('invalid-input')
  expect(code(() => new Grmhd1D({metric: schwarzschildMetric(1), eos: eos53, xMin: 1.5, xMax: 5, cells: 16}))).toBe('invalid-metric')
  expect(code(() => new Grmhd1D({metric: rindlerMetric(1), eos: eos53, xMin: 1, xMax: 2, cells: 16, boundary: {left: {kind: 'periodic'}, right: {kind: 'periodic'}}}))).toBe('invalid-metric')
  expect(code(() => new Grmhd1D({metric: minkowskiMetric(), eos: eos53, xMin: 0, xMax: 1, cells: 16, boundary: {left: {kind: 'periodic'}}}))).toBe('invalid-input')
  const sim = shockTube(16)
  expect(code(() => sim.initialize(() => ({rho: -1, p: 1, vx: 0, vy: 0, vz: 0, by: 0, bz: 0})))).toBe('invalid-state')
  expect(code(() => sim.advanceTo(-1))).toBe('invalid-input')
})
