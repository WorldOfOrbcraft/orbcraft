// Kerr analytic diagnostics (src/physics/relativity/kerr.ts): known values, an independent metric-based derivation of
// E and L from Ω, the thermodynamic/circular-orbit relation dE = Ω dL, the ISCO as the minimum of L, and invalid domains.
import {expect, test} from 'bun:test'
import {GRAVITATIONAL_CONSTANT} from '../../src/core/physicalConstants'
import {
  SPEED_OF_LIGHT_M_S as C, kerrBlackHole, kerrCharacteristicOrbits, kerrCircularOrbit, kerrDomain, kerrIscoRadiusM,
  kerrMarginallyBoundRadiusM, kerrPhotonOrbitRadiusM, kerrScales, kerrStaticLimitRadiusM, type KerrSense
} from '../../src/physics/relativity/kerr'

const SOLAR_MASS = 1.98847e30
const M = 10 * SOLAR_MASS
const rg = (m: number) => GRAVITATIONAL_CONSTANT * m / (C * C)
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

test('scales use G and the exact c', () => {
  const s = kerrScales(M)
  expect(s.gravitationalRadiusM).toBeCloseTo(rg(M), 6)
  expect(s.timeS * C).toBeCloseTo(s.gravitationalRadiusM, 6)
})

test('Schwarzschild limits: horizon 2Rg, photon 3Rg, marginally bound 4Rg, ISCO 6Rg, either sense', () => {
  const R = rg(M), bh = kerrBlackHole(M, 0)
  expect(bh.domain).toBe('subextremal')
  expect(rel(bh.outerHorizonRadiusM, 2 * R)).toBeLessThan(1e-14)
  expect(bh.innerHorizonRadiusM).toBe(0)
  expect(bh.equatorialStaticLimitRadiusM).toBeCloseTo(2 * R, 6)
  expect(bh.horizonAngularVelocityRadS).toBe(0)
  expect(rel(bh.surfaceGravityMs2, C * C / (4 * R))).toBeLessThan(1e-14) // κ = c⁴/(4GM)
  expect(rel(bh.horizonAreaM2, 16 * Math.PI * R * R)).toBeLessThan(1e-14)
  expect(rel(bh.irreducibleMassKg, M)).toBeLessThan(1e-14)
  for (const sense of ['prograde', 'retrograde'] as KerrSense[]) {
    expect(rel(kerrPhotonOrbitRadiusM(M, 0, sense), 3 * R)).toBeLessThan(1e-14)
    expect(rel(kerrMarginallyBoundRadiusM(M, 0, sense), 4 * R)).toBeLessThan(1e-14)
    expect(rel(kerrIscoRadiusM(M, 0, sense), 6 * R)).toBeLessThan(1e-14)
  }
  const isco = kerrCharacteristicOrbits(M, 0).isco
  expect(rel(isco.specificEnergy, Math.sqrt(8 / 9))).toBeLessThan(1e-14)
  expect(rel(isco.specificAngularMomentumM2S, Math.sqrt(12) * R * C)).toBeLessThan(1e-14)
  expect(rel(isco.angularVelocityRadS, C / (R * 6 ** 1.5))).toBeLessThan(1e-14)
})

test('extremal hole: degenerate horizon, prograde radii at Rg, known retrograde values', () => {
  const R = rg(M), bh = kerrBlackHole(M, 1)
  expect(bh.domain).toBe('extremal')
  expect(bh.outerHorizonRadiusM).toBe(R)
  expect(bh.innerHorizonRadiusM).toBe(R)
  expect(bh.surfaceGravityMs2).toBe(0)
  expect(rel(bh.irreducibleMassKg, M / Math.SQRT2)).toBeLessThan(1e-14)
  expect(rel(bh.horizonAngularVelocityRadS, C / (2 * R))).toBeLessThan(1e-14)
  expect(rel(bh.angularMomentumKgM2S, GRAVITATIONAL_CONSTANT * M * M / C)).toBeLessThan(1e-14)
  expect(rel(kerrPhotonOrbitRadiusM(M, 1, 'prograde'), R)).toBeLessThan(1e-14)
  expect(rel(kerrMarginallyBoundRadiusM(M, 1, 'prograde'), R)).toBeLessThan(1e-14)
  expect(kerrIscoRadiusM(M, 1, 'prograde')).toBe(R)
  expect(rel(kerrPhotonOrbitRadiusM(M, 1, 'retrograde'), 4 * R)).toBeLessThan(1e-14)
  expect(rel(kerrMarginallyBoundRadiusM(M, 1, 'retrograde'), (3 + 2 * Math.SQRT2) * R)).toBeLessThan(1e-14)
  expect(rel(kerrIscoRadiusM(M, 1, 'retrograde'), 9 * R)).toBeLessThan(1e-14)
  const pro = kerrCharacteristicOrbits(M, 1, 'prograde')
  expect(rel(pro.isco.specificEnergy, 1 / Math.sqrt(3))).toBeLessThan(1e-14)
  expect(rel(pro.iscoBindingEnergyFraction, 1 - 1 / Math.sqrt(3))).toBeLessThan(1e-14)
  expect(rel(pro.isco.specificAngularMomentumM2S, 2 / Math.sqrt(3) * R * C)).toBeLessThan(1e-14)
  const retro = kerrCharacteristicOrbits(M, 1, 'retrograde')
  expect(rel(retro.isco.specificEnergy, 5 / (3 * Math.sqrt(3)))).toBeLessThan(1e-13)
  expect(rel(retro.isco.specificAngularMomentumM2S, -22 / (3 * Math.sqrt(3)) * R * C)).toBeLessThan(1e-13)
})

test('published ISCO radii and efficiencies (Bardeen et al. 1972; Thorne 1974)', () => {
  const R = rg(M)
  expect(kerrIscoRadiusM(M, .5, 'prograde') / R).toBeCloseTo(4.2330, 3)
  expect(kerrIscoRadiusM(M, .9, 'prograde') / R).toBeCloseTo(2.3209, 3)
  expect(kerrIscoRadiusM(M, .998, 'prograde') / R).toBeCloseTo(1.2369, 3)
  expect(kerrIscoRadiusM(M, .9, 'retrograde') / R).toBeCloseTo(8.7172, 3)
  expect(kerrCharacteristicOrbits(M, .998).iscoBindingEnergyFraction).toBeCloseTo(.3208, 3) // Thorne 1974 limit .321
  expect(kerrCharacteristicOrbits(M, 0).iscoBindingEnergyFraction).toBeCloseTo(1 - Math.sqrt(8 / 9), 14)
})

test('ISCO radius solves the marginal-stability polynomial; ordering r₊ < r_ph < r_mb < r_isco', () => {
  const R = rg(M)
  for (const chi of [0, .1, .3, .5, .8, .9, .99, .999999]) for (const sense of ['prograde', 'retrograde'] as KerrSense[]) {
    const s = sense === 'prograde' ? 1 : -1, r = kerrIscoRadiusM(M, chi, sense) / R
    const x = Math.sqrt(r)
    expect(Math.abs(x ** 4 - 6 * x * x + 8 * s * chi * x - 3 * chi * chi)).toBeLessThan(2e-9)
    const ph = kerrPhotonOrbitRadiusM(M, chi, sense), mb = kerrMarginallyBoundRadiusM(M, chi, sense), isco = kerrIscoRadiusM(M, chi, sense)
    expect(ph).toBeGreaterThanOrEqual(kerrBlackHole(M, chi).outerHorizonRadiusM * (1 - 1e-12))
    expect(ph).toBeLessThan(mb)
    expect(mb).toBeLessThan(isco)
  }
})

test('E and L equal the metric-derived values from Ω; E and L satisfy dE = Ω dL', () => {
  const R = rg(M)
  for (const chi of [0, .3, .7, .95, 1]) for (const sense of ['prograde', 'retrograde'] as KerrSense[]) {
    for (const rho of [1.5, 2.2, 3.7, 6.5, 12, 80]) {
      const o = kerrCircularOrbit(M, chi, rho * R, sense)
      if (!o) { expect(rho * R).toBeLessThanOrEqual(kerrPhotonOrbitRadiusM(M, chi, sense) * (1 + 1e-12)); continue }
      const omega = o.angularVelocityRadS * R / C // dimensionless dφ/dt
      // Equatorial Boyer–Lindquist metric, G = c = M = 1.
      const gtt = -(1 - 2 / rho), gtp = -2 * chi / rho, gpp = rho * rho + chi * chi + 2 * chi * chi / rho
      const ut = 1 / Math.sqrt(-(gtt + 2 * gtp * omega + gpp * omega * omega))
      expect(rel(o.specificEnergy, -(gtt + gtp * omega) * ut)).toBeLessThan(1e-12)
      expect(rel(o.specificAngularMomentumM2S / (R * C), (gtp + gpp * omega) * ut)).toBeLessThan(1e-12)
      // Orbital sense: signed L and Ω
      expect(Math.sign(o.specificAngularMomentumM2S)).toBe(sense === 'prograde' ? 1 : -1)
      expect(Math.sign(o.angularVelocityRadS)).toBe(sense === 'prograde' ? 1 : -1)
      // dE = Ω dL by a symmetric difference in r
      const h = 1e-5 * rho, a = kerrCircularOrbit(M, chi, (rho + h) * R, sense), b = kerrCircularOrbit(M, chi, (rho - h) * R, sense)
      if (a && b) {
        const dE = a.specificEnergy - b.specificEnergy, dL = (a.specificAngularMomentumM2S - b.specificAngularMomentumM2S) / (R * C)
        if (Math.abs(dL) > 1e-9) expect(Math.abs(dE / dL - omega)).toBeLessThan(2e-5 * Math.abs(omega) + 1e-9)
      }
    }
  }
})

test('stability: radial epicyclic frequency² changes sign at the ISCO and L has its minimum there', () => {
  const R = rg(M)
  for (const chi of [0, .5, .9]) for (const sense of ['prograde', 'retrograde'] as KerrSense[]) {
    const r = kerrIscoRadiusM(M, chi, sense)
    const inside = kerrCircularOrbit(M, chi, r * .97, sense)!, outside = kerrCircularOrbit(M, chi, r * 1.03, sense)!
    expect(inside.stability).toBe('unstable')
    expect(inside.radialEpicyclicFrequency2S2).toBeLessThan(0)
    expect(outside.stability).toBe('stable')
    expect(outside.radialEpicyclicFrequency2S2).toBeGreaterThan(0)
    const at = kerrCircularOrbit(M, chi, r, sense)!
    expect(Math.abs(at.radialEpicyclicFrequency2S2) * (R / C) ** 2).toBeLessThan(1e-9)
    const absL = (x: number) => Math.abs(kerrCircularOrbit(M, chi, x, sense)!.specificAngularMomentumM2S)
    expect(absL(r)).toBeLessThan(absL(r * 1.01))
    expect(absL(r)).toBeLessThan(absL(r * .99))
    // E reaches 1 at the marginally bound radius and the orbit is bound outside it
    const mb = kerrMarginallyBoundRadiusM(M, chi, sense)
    expect(kerrCircularOrbit(M, chi, mb * (1 + 1e-9), sense)!.bound).toBe(true)
    expect(kerrCircularOrbit(M, chi, mb * (1 - 1e-9), sense)!.bound).toBe(false)
    expect(Math.abs(kerrCircularOrbit(M, chi, mb, sense)!.specificEnergy - 1)).toBeLessThan(1e-12)
  }
})

test('circular orbits do not exist inside the photon orbit; the orbit period and Kepler limit at large r', () => {
  const R = rg(M)
  expect(kerrCircularOrbit(M, .5, kerrPhotonOrbitRadiusM(M, .5, 'prograde'), 'prograde')).toBeNull()
  expect(kerrCircularOrbit(M, .5, kerrBlackHole(M, .5).outerHorizonRadiusM, 'prograde')).toBeNull()
  expect(kerrCircularOrbit(M, .5, NaN)).toBeNull()
  const far = 1e4 * R, o = kerrCircularOrbit(M, .7, far)!
  expect(rel(o.angularVelocityRadS, Math.sqrt(GRAVITATIONAL_CONSTANT * M / far ** 3))).toBeLessThan(2e-4)
  expect(o.periodS * o.frequencyHz).toBeCloseTo(1, 12)
  expect(o.stability).toBe('stable')
  expect(o.specificEnergy).toBeLessThan(1)
})

test('static limit: 2Rg at the equator, touching the horizon at the poles', () => {
  const R = rg(M)
  expect(kerrStaticLimitRadiusM(M, .9)).toBeCloseTo(2 * R, 6)
  expect(rel(kerrStaticLimitRadiusM(M, .9, 0), kerrBlackHole(M, .9).outerHorizonRadiusM)).toBeLessThan(1e-14)
  expect(kerrStaticLimitRadiusM(M, .9, Math.PI / 2)).toBeGreaterThan(kerrBlackHole(M, .9).outerHorizonRadiusM)
})

test('spin and the extremal limit as spin → 1 are continuous', () => {
  const R = rg(M)
  for (const f of [kerrPhotonOrbitRadiusM, kerrMarginallyBoundRadiusM, kerrIscoRadiusM]) {
    expect(Math.abs(f(M, 1 - 1e-12, 'prograde') / R - 1)).toBeLessThan(1e-3)
    expect(Math.abs(f(M, 1 - 1e-12, 'retrograde') - f(M, 1, 'retrograde')) / R).toBeLessThan(1e-9)
  }
  const near = kerrCharacteristicOrbits(M, 1 - 1e-12)
  expect(Math.abs(near.isco.specificEnergy - 1 / Math.sqrt(3))).toBeLessThan(1e-3)
})

test('invalid and unphysical domains', () => {
  expect(kerrDomain(M, 0)).toBe('subextremal')
  expect(kerrDomain(M, .5)).toBe('subextremal')
  expect(kerrDomain(M, 1)).toBe('extremal')
  expect(kerrDomain(M, 1.0000001)).toBe('naked-singularity')
  expect(kerrDomain(M, -.1)).toBe('invalid')
  expect(kerrDomain(M, NaN)).toBe('invalid')
  expect(kerrDomain(M, Infinity)).toBe('invalid')
  expect(kerrDomain(0, .5)).toBe('invalid')
  expect(kerrDomain(-1, .5)).toBe('invalid')
  expect(kerrDomain(NaN, .5)).toBe('invalid')
  for (const bad of [[M, 1.5], [M, -.2], [M, NaN], [0, .5], [Infinity, .5]] as const) {
    expect(() => kerrBlackHole(bad[0], bad[1])).toThrow(RangeError)
    expect(() => kerrIscoRadiusM(bad[0], bad[1])).toThrow(RangeError)
    expect(() => kerrCircularOrbit(bad[0], bad[1], 1e5)).toThrow(RangeError)
    expect(() => kerrCharacteristicOrbits(bad[0], bad[1])).toThrow(RangeError)
  }
  expect(() => kerrStaticLimitRadiusM(M, .5, NaN)).toThrow(RangeError)
  expect(() => kerrScales(0)).toThrow(RangeError)
})

test('real black-hole masses scale linearly (Sgr A* 4.15e6 Msun, Schwarzschild ISCO 6GM/c²)', () => {
  const sgr = 4.15e6 * SOLAR_MASS
  expect(kerrIscoRadiusM(sgr, 0) / 1e9).toBeCloseTo(6 * rg(sgr) / 1e9, 6)
  expect(kerrBlackHole(sgr, 0).outerHorizonRadiusM / 1e9).toBeCloseTo(12.26, 1) // ~1.2e10 m
  expect(kerrBlackHole(2 * M, .5).outerHorizonRadiusM / kerrBlackHole(M, .5).outerHorizonRadiusM).toBeCloseTo(2, 12)
})
