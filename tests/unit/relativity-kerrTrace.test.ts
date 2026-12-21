// Kerr geodesic integrator (src/physics/relativity/kerrTrace.ts). Every reference value below is derived independently of the
// integrator: closed-form circular orbits (Bardeen, Press & Teukolsky 1972 through kerr.ts), the Schwarzschild periastron
// quadrature of Cutler, Kennefick & Poisson (1994), the Schwarzschild null-deflection integral, the spherical photon orbit
// constants of Bardeen (1973) / Teo (2003), and a Carter-constant, metric-norm and Mino-period check for a generic Kerr orbit.
import {expect, test} from 'bun:test'
import {SPEED_OF_LIGHT_M_S as C, kerrCircularOrbit, kerrScales} from '../../src/physics/relativity/kerr'
import {
  kerrPolarPotential, kerrRadialPotential, kerrSphericalPhotonConstants, traceKerr, type KerrTraceInput, type KerrTraceSample
} from '../../src/physics/relativity/kerrTrace'

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), Number.MIN_VALUE)

function simpson(f: (x: number) => number, a: number, b: number, n = 2000): number {
  const h = (b - a) / n
  let s = f(a) + f(b)
  for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2)
  return s * h / 3
}

// ---- Schwarzschild circular orbits, equatorial and inclined ---------------------------------------------------------

function schwarzschildCircular(r: number) {
  return {energy: (1 - 2 / r) / Math.sqrt(1 - 3 / r), totalL: Math.sqrt(r * r / (r - 3))}
}

test('Schwarzschild limit: equatorial circular orbit keeps r, Ω = r^(-3/2), τ = t √(1 − 3/r), invariants stay tiny', () => {
  const r = 10, {energy, totalL} = schwarzschildCircular(r), period = 2 * Math.PI * r ** 1.5
  const res = traceKerr({
    spin: 0, radius: r, thetaRad: Math.PI / 2, energy, angularMomentum: totalL, carter: 0, kind: 'timelike', interval: {time: 5 * period}
  })
  expect(res.stop).toBe('interval')
  expect(Math.abs(res.final.r - r)).toBeLessThan(1e-9)
  expect(Math.abs(res.final.theta - Math.PI / 2)).toBeLessThan(1e-12)
  expect(rel(res.final.time, 5 * period)).toBeLessThan(1e-12)
  expect(rel(res.final.phi, 5 * period * r ** -1.5)).toBeLessThan(1e-9)
  expect(rel(res.final.affine, 5 * period * Math.sqrt(1 - 3 / r))).toBeLessThan(1e-9)
  expect(res.maxInvariants.max).toBeLessThan(1e-9)
  expect(res.equatorCrossings).toBe(0)
})

test('Schwarzschild limit: inclined circular orbit stays in its plane, θ spans π/2 ± i, equator crossings are half-periods apart', () => {
  const r = 10, inc = 0.6, {energy, totalL} = schwarzschildCircular(r), period = 2 * Math.PI * r ** 1.5
  const input: KerrTraceInput = {
    spin: 0, radius: r, thetaRad: Math.PI / 2, energy, angularMomentum: totalL * Math.cos(inc), carter: (totalL * Math.sin(inc)) ** 2,
    kind: 'timelike', interval: {time: 4 * period}, record: true, maxStep: 0.01
  }
  const res = traceKerr(input)
  expect(res.stop).toBe('interval')
  // Orbit normal from the first non-collinear samples; every later point must lie in that plane.
  const s = res.samples!
  const p0 = s[1]!.position, p1 = s[Math.floor(s.length / 40)]!.position
  const n = [p0[1] * p1[2] - p0[2] * p1[1], p0[2] * p1[0] - p0[0] * p1[2], p0[0] * p1[1] - p0[1] * p1[0]]
  const nn = Math.hypot(n[0]!, n[1]!, n[2]!)
  let planar = 0, rDrift = 0, thMin = Infinity, thMax = -Infinity
  for (const q of s) {
    planar = Math.max(planar, Math.abs(q.position[0] * n[0]! + q.position[1] * n[1]! + q.position[2] * n[2]!) / (nn * q.r))
    rDrift = Math.max(rDrift, Math.abs(q.r - r))
    thMin = Math.min(thMin, q.theta)
    thMax = Math.max(thMax, q.theta)
  }
  expect(planar).toBeLessThan(1e-9)
  expect(rDrift).toBeLessThan(1e-9)
  expect(Math.abs(thMin - (Math.PI / 2 - inc))).toBeLessThan(1e-4) // sampled extremum: error ~ (θ̈ h²/8)
  expect(Math.abs(thMax - (Math.PI / 2 + inc))).toBeLessThan(1e-4)
  const eq = s.filter(q => q.event === 'equator')
  expect(eq.length).toBeGreaterThanOrEqual(7) // 4 periods = 8 crossings; the last one lies at the very end of the interval
  expect(eq.length).toBeLessThanOrEqual(8)
  for (const q of eq) expect(Math.abs(q.theta - Math.PI / 2)).toBeLessThan(1e-11)
  for (let i = 1; i < eq.length; i++) expect(rel(eq[i]!.time - eq[i - 1]!.time, period / 2)).toBeLessThan(1e-9)
  expect(res.maxInvariants.max).toBeLessThan(1e-9)
})

// ---- Schwarzschild periastron advance --------------------------------------------------------------------------------

test('Schwarzschild eccentric orbit: φ(r) matches the Cutler–Kennefick–Poisson quadrature along the first radial half-period', () => {
  const p = 10, ecc = 0.3, rp = p / (1 + ecc)
  const denom = p - 3 - ecc * ecc
  const energy = Math.sqrt(((p - 2) ** 2 - 4 * ecc * ecc) / (p * denom)), totalL = p / Math.sqrt(denom)
  const res = traceKerr({
    spin: 0, radius: rp, thetaRad: Math.PI / 2, energy, angularMomentum: totalL, carter: 0, kind: 'timelike',
    interval: 120, record: true, maxStep: 0.02, onSample: q => (q.event === 'step' && q.dr < 0 ? false : undefined)
  })
  expect(res.stop).toBe('callback') // stopped after apoapsis
  const out = res.samples!.filter(q => q.dr > 0 || q.event === 'start')
  expect(out.length).toBeGreaterThan(20)
  const phiExact = (chi: number) => simpson(x => 1 / Math.sqrt(1 - (6 + 2 * ecc * Math.cos(x)) / p), 0, chi, 400)
  for (const q of out) {
    const chi = Math.acos(Math.max(-1, Math.min(1, (p / q.r - 1) / ecc)))
    expect(Math.abs(q.phi - phiExact(chi))).toBeLessThan(1e-8)
  }
  // The last outbound sample is close to apoapsis, where φ approaches the half-period advance φ(π) > π (periastron advance).
  expect(phiExact(Math.PI)).toBeGreaterThan(Math.PI)
  expect(out[out.length - 1]!.r).toBeGreaterThan(0.99 * p / (1 - ecc))
})

// ---- Kerr: circular equatorial orbits from kerr.ts -------------------------------------------------------------------

for (const [spin, sense, radius] of [[0.9, 'prograde', 8], [0.9, 'retrograde', 12], [0.5, 'prograde', 6]] as const) {
  test(`Kerr a=${spin} ${sense} circular orbit at r=${radius}: r constant, dφ/dt = Ω from the closed form`, () => {
    const mass = 1.5e31, {gravitationalRadiusM: rg, timeS} = kerrScales(mass)
    const orb = kerrCircularOrbit(mass, spin, radius * rg, sense)!
    const energy = orb.specificEnergy, l = orb.specificAngularMomentumM2S / (rg * C)
    const omega = orb.angularVelocityRadS * timeS // dimensionless dφ/dt
    const tEnd = 2 * Math.PI / Math.abs(omega) * 3
    const res = traceKerr({spin, radius, thetaRad: Math.PI / 2, energy, angularMomentum: l, carter: 0, kind: 'timelike', interval: {time: tEnd}})
    expect(res.stop).toBe('interval')
    expect(Math.abs(res.final.r - radius)).toBeLessThan(1e-8)
    expect(rel(res.final.phi, omega * tEnd)).toBeLessThan(1e-8)
    expect(res.maxInvariants.max).toBeLessThan(1e-8)
  })
}

// ---- Kerr: spherical photon orbits --------------------------------------------------------------------------------------

test('spherical photon orbit constants satisfy R = R′ = 0 and Θ ≥ 0 between the equatorial photon orbits', () => {
  for (const a of [0.3, 0.7, 0.95]) {
    for (const r of [2.2, 2.5, 3, 3.5]) {
      const {xi, eta} = kerrSphericalPhotonConstants(a, r)
      if (eta < 0) continue
      const f = (x: number) => kerrRadialPotential(a, x, 1, xi, eta, 'null')
      const h = 1e-5
      expect(Math.abs(f(r))).toBeLessThan(1e-9 * (1 + r ** 4))
      expect(Math.abs(f(r + h) - f(r - h)) / (2 * h)).toBeLessThan(1e-6 * (1 + r ** 3))
      expect(kerrPolarPotential(a, Math.PI / 2, 1, xi, eta, 'null')).toBeGreaterThanOrEqual(0)
    }
  }
  expect(() => kerrSphericalPhotonConstants(0, 3)).toThrow(RangeError)
})

test('inclined spherical photon orbit: r stays put, θ oscillates between the Θ roots, equator crossings are 2·I apart in Mino time', () => {
  const a = 0.7, r = 2.5, theta0 = Math.PI / 3
  const {xi, eta} = kerrSphericalPhotonConstants(a, r)
  expect(eta).toBeGreaterThan(0)
  const res = traceKerr({
    spin: a, radius: r, thetaRad: theta0, energy: 1, angularMomentum: xi, carter: eta, kind: 'null', interval: 6, record: true,
    maxStep: 0.02, invariantTolerance: 1e-8
  })
  expect(res.stop).toBe('interval')
  let rDrift = 0, thMin = Infinity, thMax = -Infinity
  for (const q of res.samples!) {
    rDrift = Math.max(rDrift, Math.abs(q.r - r))
    thMin = Math.min(thMin, q.theta); thMax = Math.max(thMax, q.theta)
  }
  expect(rDrift).toBeLessThan(1e-8)
  // Θ(u) = 0 with u = cos²θ: a² u² + (η + ξ² − a²) u − η = 0, positive root u₊, negative root u₋.
  const b = eta + xi * xi - a * a, disc = Math.sqrt(b * b + 4 * a * a * eta)
  const uPlus = (-b + disc) / (2 * a * a), uMinus = (-b - disc) / (2 * a * a)
  const thetaTurn = Math.acos(Math.sqrt(uPlus))
  expect(Math.abs(thMin - thetaTurn)).toBeLessThan(2e-3)
  expect(Math.abs(thMax - (Math.PI - thetaTurn))).toBeLessThan(2e-3)
  // Mino time between consecutive equator crossings: 2 ∫₀^{z₊} dz / √[a² (z₊² − z²)(z² + |u₋|)] = (2/a) ∫₀^{π/2} dψ / √(z₊² sin²ψ + |u₋|).
  const crossing = (2 / a) * simpson(psi => 1 / Math.sqrt(uPlus * Math.sin(psi) ** 2 - uMinus), 0, Math.PI / 2, 400)
  const eq = res.samples!.filter(q => q.event === 'equator')
  expect(eq.length).toBeGreaterThanOrEqual(4)
  for (let i = 1; i < eq.length; i++) expect(rel(eq[i]!.mino - eq[i - 1]!.mino, crossing)).toBeLessThan(1e-8)
  for (const q of eq) expect(Math.abs(q.theta - Math.PI / 2)).toBeLessThan(1e-11)
})

// ---- Kerr: generic inclined orbit, invariants recomputed independently in the test ---------------------------------------

/** Independent metric evaluation of a sample: returns norm, p_t, p_φ and the Carter K from (θ, p_θ). */
function kerrChecks(a: number, mu2: number, q: Readonly<KerrTraceSample>) {
  const r = q.r, th = q.theta, s2 = Math.sin(th) ** 2, c2 = Math.cos(th) ** 2
  const sigma = r * r + a * a * c2, delta = r * r - 2 * r + a * a
  const gtt = -(1 - 2 * r / sigma), gtp = -2 * a * r * s2 / sigma, gpp = (r * r + a * a + 2 * a * a * r * s2 / sigma) * s2
  // Per proper time: u = (dx/dλ)/Σ.
  const ut = q.dt / sigma, ur = q.dr / sigma, uth = q.dtheta / sigma, uph = q.dphi / sigma
  const norm = gtt * ut * ut + 2 * gtp * ut * uph + gpp * uph * uph + sigma / delta * ur * ur + sigma * uth * uth
  const pt = gtt * ut + gtp * uph, pph = gtp * ut + gpp * uph
  const pth = sigma * uth
  return {norm: norm + mu2, pt, pph, carterK: pth * pth + (a * Math.sqrt(s2) * -pt - pph / Math.sqrt(s2)) ** 2 + mu2 * a * a * c2}
}

test('generic inclined Kerr timelike orbit: E, L, Carter K and the norm are conserved against an independent metric evaluation', () => {
  const a = 0.9, E = 0.96, L = 2.5, Q = 6, r0 = 10
  expect(kerrRadialPotential(a, r0, E, L, Q, 'timelike')).toBeGreaterThan(0)
  const res = traceKerr({
    spin: a, radius: r0, thetaRad: 1.0, energy: E, angularMomentum: L, carter: Q, kind: 'timelike', interval: 150, record: true,
    maxStep: 0.05, radialDirection: 1
  })
  expect(res.stop).toBe('interval')
  let rMin = Infinity, rMax = -Infinity
  const K = Q + (L - a * E) ** 2
  for (const q of res.samples!) {
    const chk = kerrChecks(a, 1, q)
    expect(Math.abs(chk.norm)).toBeLessThan(1e-8)
    expect(Math.abs(chk.pt + E)).toBeLessThan(1e-8)
    expect(Math.abs(chk.pph - L)).toBeLessThan(1e-8)
    expect(Math.abs(chk.carterK - K) / K).toBeLessThan(1e-8)
    rMin = Math.min(rMin, q.r); rMax = Math.max(rMax, q.r)
  }
  // The orbit sweeps its whole allowed band (R > 0 on roughly 6.75 … 17.25) and θ passes the equator many times.
  expect(rMin).toBeLessThan(7.2)
  expect(rMax).toBeGreaterThan(16.8)
  expect(res.equatorCrossings).toBeGreaterThan(20)
  expect(res.maxInvariants.max).toBeLessThan(1e-8)
})

test('tighter tolerance reduces the invariant drift', () => {
  const base = {
    spin: 0.9, radius: 10, thetaRad: 1.0, energy: 0.96, angularMomentum: 2.5, carter: 6, kind: 'timelike', interval: 100,
    invariantTolerance: Infinity
  } as const
  const loose = traceKerr({...base, tolerance: {relative: 1e-6, absolute: 1e-8}})
  const tight = traceKerr({...base, tolerance: {relative: 1e-12, absolute: 1e-14}})
  expect(tight.maxInvariants.max).toBeLessThan(loose.maxInvariants.max / 100)
  expect(tight.steps).toBeGreaterThan(loose.steps)
})

// ---- Schwarzschild null deflection ---------------------------------------------------------------------------------------

test('Schwarzschild photon scattering: Δφ between r = 200 in and out equals the exact turning-point quadrature', () => {
  const b = 30, r0 = 200
  const res = traceKerr({
    spin: 0, radius: r0, thetaRad: Math.PI / 2, energy: 1, angularMomentum: b, carter: 0, kind: 'null', interval: 1e6,
    escapeRadius: r0, invariantTolerance: 1e-8
  })
  expect(res.stop).toBe('escape')
  expect(Math.abs(res.final.r - r0)).toBeLessThan(1e-9)
  // φ(u) = ∫ du / √(1/b² − u² + 2u³) from u₀ = 1/r₀ to the turning point u_m (smaller root of P(u) = 1/b² − u² + 2u³ above … found by bisection).
  const P = (u: number) => 1 / (b * b) - u * u + 2 * u ** 3
  let lo = 1 / r0, hi = 1 / 3 // P(1/r₀) > 0, P(1/3) = 1/b² − 1/27 < 0 for b > 3√3
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (P(mid) > 0) lo = mid; else hi = mid }
  const um = (lo + hi) / 2, u0 = 1 / r0
  // P(u) = (um − u) Q(u) with Q a quadratic: 2u³ − u² + 1/b² divided by (u − um): 2u² + (2um − 1) u + (2um² − um) up to sign.
  const Q = (u: number) => -(2 * u * u + (2 * um - 1) * u + (2 * um * um - um))
  // u = um − w²: du = −2w dw; φ_half = ∫₀^{√(um−u0)} 2 dw / √Q(um − w²).
  const half = simpson(w => 2 / Math.sqrt(Q(um - w * w)), 0, Math.sqrt(um - u0), 4000)
  expect(rel(res.final.phi, 2 * half)).toBeLessThan(1e-8) // default tolerance: the global error is ~100× the local one
  const tight = traceKerr({
    spin: 0, radius: r0, thetaRad: Math.PI / 2, energy: 1, angularMomentum: b, carter: 0, kind: 'null', interval: 1e6,
    escapeRadius: r0, tolerance: {relative: 1e-13, absolute: 1e-15}
  })
  expect(rel(tight.final.phi, 2 * half)).toBeLessThan(2e-10) // converges toward the independent quadrature
  expect(res.final.phi).toBeGreaterThan(Math.PI - 2 * Math.asin(b / r0)) // light bending adds to the flat-space sweep
})

// ---- Stopping, callbacks, validation ----------------------------------------------------------------------------------------

test('radial infall stops at the horizon margin with t and φ finite; escape and axis stops', () => {
  const inward = traceKerr({spin: 0, radius: 6, thetaRad: Math.PI / 2, energy: 1, angularMomentum: 0, carter: 0, kind: 'timelike', interval: 100})
  expect(inward.stop).toBe('horizon')
  expect(Math.abs(inward.final.r - (2 + 1e-6))).toBeLessThan(1e-9)
  expect(Number.isFinite(inward.final.time) && inward.final.time > 0).toBe(true)
  // Proper time of radial free fall from 6 to 2 for E = 1 (parabolic): Δτ = (2/3)(6^{3/2} − 2^{3/2})/√2.
  expect(rel(inward.final.affine, (2 / 3) * (6 ** 1.5 - 2 ** 1.5) / Math.SQRT2)).toBeLessThan(1e-5)

  const out = traceKerr({spin: 0.5, radius: 20, thetaRad: 1.2, energy: 1, angularMomentum: 3, carter: 4, kind: 'null', interval: 1e6, radialDirection: 1})
  expect(out.stop).toBe('escape')
  expect(Math.abs(out.final.r - 1e4)).toBeLessThan(1e-6)

  const axis = traceKerr({spin: 0.5, radius: 10, thetaRad: 0.5, energy: 1, angularMomentum: 0, carter: 20, kind: 'null', interval: 10, polarDirection: -1})
  expect(axis.stop).toBe('axis')
  expect(Math.abs(Math.sin(axis.final.theta) - 1e-6)).toBeLessThan(1e-10)
})

test('affine and time limits land exactly; callback can stop; equator-crossing count stops; maxSteps stops', () => {
  const r = 10, {energy, totalL} = schwarzschildCircular(r)
  const base = {spin: 0, radius: r, thetaRad: Math.PI / 2, energy, angularMomentum: totalL * Math.cos(0.5), carter: (totalL * Math.sin(0.5)) ** 2, kind: 'timelike'} as const
  const aff = traceKerr({...base, interval: {affine: 123.456}})
  expect(aff.stop).toBe('interval')
  expect(Math.abs(aff.final.affine - 123.456)).toBeLessThan(1e-10)
  const tim = traceKerr({...base, interval: {time: 321}})
  expect(Math.abs(tim.final.time - 321)).toBeLessThan(1e-9)

  const cross = traceKerr({...base, interval: 1e6, stopAfterEquatorCrossings: 3})
  expect(cross.stop).toBe('equator-crossings')
  expect(cross.equatorCrossings).toBe(3)
  expect(Math.abs(cross.final.theta - Math.PI / 2)).toBeLessThan(1e-11)

  let calls = 0
  const cb = traceKerr({...base, interval: 1e6, onSample: () => (++calls >= 5 ? false : undefined)})
  expect(cb.stop).toBe('callback')
  expect(calls).toBe(5)

  const capped = traceKerr({...base, interval: 1e6, maxSteps: 7})
  expect(capped.stop).toBe('max-steps')
  expect(capped.steps).toBe(7)
})

test('callback samples are consistent and the result is reproducible without mutating the input', () => {
  const input = Object.freeze({
    spin: 0.6, radius: 12, thetaRad: 1.1, energy: 1, angularMomentum: 2, carter: 5, kind: 'null', interval: Object.freeze({mino: 3}), record: true
  }) as KerrTraceInput
  const seen: number[] = []
  const a = traceKerr({...input, onSample: q => { seen.push(q.mino); expect(q.momentum[0]).toBe(-1); expect(q.momentum[3]).toBe(2) }})
  const b = traceKerr(input)
  expect(seen[0]).toBe(0)
  expect(seen.every((m, i) => i === 0 || m > seen[i - 1]!)).toBe(true)
  expect(a.final.r).toBe(b.final.r)
  expect(a.final.phi).toBe(b.final.phi)
  expect(a.samples!.length).toBe(seen.length)
  const q = a.final
  expect(Math.hypot(q.position[0], q.position[1])).toBeCloseTo(Math.sqrt(q.r * q.r + 0.36) * Math.sin(q.theta), 12)
  expect(q.position[2]).toBeCloseTo(q.r * Math.cos(q.theta), 12)
})

test('invalid or forbidden initial data throws RangeError', () => {
  const ok: KerrTraceInput = {spin: 0.5, radius: 10, thetaRad: 1, energy: 1, angularMomentum: 2, carter: 5, kind: 'null', interval: 1}
  expect(() => traceKerr({...ok, spin: 1.5})).toThrow(RangeError)
  expect(() => traceKerr({...ok, spin: -0.1})).toThrow(RangeError)
  expect(() => traceKerr({...ok, radius: 1.5})).toThrow(RangeError) // inside the horizon margin
  expect(() => traceKerr({...ok, thetaRad: 0})).toThrow(RangeError)
  expect(() => traceKerr({...ok, thetaRad: Math.PI})).toThrow(RangeError)
  expect(() => traceKerr({...ok, energy: Number.NaN})).toThrow(RangeError)
  expect(() => traceKerr({...ok, kind: 'photon' as 'null'})).toThrow(RangeError)
  expect(() => traceKerr({...ok, interval: 0})).toThrow(RangeError)
  expect(() => traceKerr({...ok, interval: {}})).toThrow(RangeError)
  expect(() => traceKerr({...ok, angularMomentum: 100})).toThrow(RangeError) // R(r) < 0: radial motion forbidden
  expect(() => traceKerr({...ok, angularMomentum: 0, carter: -1})).toThrow(RangeError) // Θ(θ) < 0: polar motion forbidden
  expect(() => traceKerr({...ok, energy: -1})).toThrow(RangeError) // dt/dλ < 0 outside the ergosphere
})
