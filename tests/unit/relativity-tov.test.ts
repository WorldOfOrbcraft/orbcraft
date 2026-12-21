// TOV stars (src/physics/relativity/tov.ts): exact constant-density reference, Newtonian polytrope limit, causal
// polytrope sequence, convergence and explicit failures.
import {expect, test} from 'bun:test'
import {GRAVITATIONAL_CONSTANT as G, SPEED_OF_LIGHT_MS as c} from '../../src/core/physicalConstants'
import {constantDensityStar, logSpacedPressures, polytropicEos, solveTov, tovSequence, TovError} from '../../src/physics/relativity/tov'

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
const SOLAR_MASS = 1.3271244e20 / G // IAU 2015 nominal GM_sun / G, kg
const constantEos = (eps: number) => ({energyDensity: (P: number) => (P >= 0 ? eps : NaN)})
const code = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof TovError ? e.code : String(e) } return 'none' }

test('exact constant-density star is self-consistent and bounded by Buchdahl', () => {
  const eps = 1e18 * c * c
  const star = constantDensityStar({energyDensityJm3: eps, radiusM: 10e3})
  expect(rel(star.massKg, 4 * Math.PI * eps * 10e3 ** 3 / (3 * c * c))).toBeLessThan(1e-14)
  expect(star.pressureAt(star.radiusM)).toBeCloseTo(0, 6)
  expect(rel(star.pressureAt(0), star.centralPressurePa)).toBeLessThan(1e-14)
  expect(rel(constantDensityStar({energyDensityJm3: eps, centralPressurePa: star.centralPressurePa}).radiusM, 10e3)).toBeLessThan(1e-12)
  expect(rel(Math.exp(star.metricPotentialAt(10e3)), Math.sqrt(1 - star.schwarzschildRatio))).toBeLessThan(1e-14)
  // P_c grows without bound as 2GM/(Rc²) → 8/9 (R → 9GM/(4c²)).
  const compact = constantDensityStar({energyDensityJm3: eps, centralPressurePa: 1e6 * eps})
  expect(compact.schwarzschildRatio).toBeLessThan(8 / 9)
  expect(compact.schwarzschildRatio).toBeGreaterThan(.888)
  expect(code(() => constantDensityStar({energyDensityJm3: eps, radiusM: 1e6}))).toBe('invalid-input')
})

for (const ratio of [.01, .1, 1]) test(`TOV integration reproduces the exact constant-density star at P_c/ε = ${ratio}`, () => {
  const eps = 6e17 * c * c
  const exact = constantDensityStar({energyDensityJm3: eps, centralPressurePa: ratio * eps})
  const solved = solveTov(constantEos(eps), ratio * eps)
  expect(rel(solved.radiusM, exact.radiusM)).toBeLessThan(1e-8)
  expect(rel(solved.massKg, exact.massKg)).toBeLessThan(1e-8)
  expect(rel(solved.schwarzschildRatio, exact.schwarzschildRatio)).toBeLessThan(1e-8)
  const p = solved.profile
  expect(p.radiusM.length).toBeGreaterThan(10)
  for (let i = 0; i < p.radiusM.length; i += 3) {
    expect(Math.abs(p.pressurePa[i] - exact.pressureAt(p.radiusM[i]))).toBeLessThan(1e-7 * ratio * eps)
    expect(rel(p.enclosedMassKg[i], exact.enclosedMassAt(p.radiusM[i]))).toBeLessThan(1e-7)
    expect(Math.abs(p.metricPotential[i] - exact.metricPotentialAt(p.radiusM[i]))).toBeLessThan(1e-7)
  }
  // Incompressible matter is acausal, and the solver says so rather than hiding it.
  expect(solved.maxSoundSpeedRatio).toBe(Infinity)
  expect(solved.causal).toBe(false)
  expect(solved.limits.some((l) => l.includes('acausal'))).toBe(true)
  expect(solved.buchdahlMargin).toBeGreaterThan(0)
})

test('weak-field Γ = 2 polytrope matches the Newtonian n = 1 Lane–Emden star', () => {
  const K = 1e5, rhoC = 1e3
  const eos = polytropicEos({K, gamma: 2})
  const solved = solveTov(eos, K * rhoC * rhoC, {relativeTolerance: 1e-11})
  const newtonR = Math.sqrt(Math.PI * K / (2 * G))
  const newtonM = 4 * rhoC * newtonR ** 3 / Math.PI
  expect(rel(solved.radiusM, newtonR)).toBeLessThan(1e-5)
  expect(rel(solved.massKg, newtonM)).toBeLessThan(1e-5)
  expect(solved.compactness).toBeLessThan(1e-8)
  expect(solved.causal).toBe(true)
})

test('causal Γ = 2 polytrope sequence has a stability turning point at a plausible compact-star mass', () => {
  const K = 100 * c * c / (c ** 6 / (G ** 3 * SOLAR_MASS ** 2)) // K = 100 in G = c = M_sun = 1 units
  const eos = polytropicEos({K, gamma: 2})
  const sequence = tovSequence(eos, logSpacedPressures(1e33, 1e36, 40), {relativeTolerance: 1e-9})
  expect(sequence.points.every((p) => p.solution)).toBe(true)
  expect(sequence.bracketed).toBe(true)
  const top = sequence.points[sequence.maximumMassIndex].solution!
  expect(top.massKg / SOLAR_MASS).toBeGreaterThan(1.5)
  expect(top.massKg / SOLAR_MASS).toBeLessThan(1.8)
  expect(top.radiusM).toBeGreaterThan(8e3)
  expect(top.radiusM).toBeLessThan(14e3)
  expect(sequence.points.every((p) => p.solution!.causal && p.solution!.buchdahlMargin > 0)).toBe(true)
  expect(Math.abs(sequence.turningPointIndex - sequence.maximumMassIndex)).toBeLessThanOrEqual(1)
})

test('profiles are monotone, the lapse matches Schwarzschild at the surface and the binding is positive', () => {
  const eos = polytropicEos({K: 100 * c * c / (c ** 6 / (G ** 3 * SOLAR_MASS ** 2)), gamma: 2})
  const s = solveTov(eos, 1e35)
  const p = s.profile, n = p.radiusM.length
  for (let i = 1; i < n; i++) {
    expect(p.pressurePa[i]).toBeLessThanOrEqual(p.pressurePa[i - 1])
    expect(p.enclosedMassKg[i]).toBeGreaterThan(p.enclosedMassKg[i - 1])
    expect(p.metricPotential[i]).toBeGreaterThan(p.metricPotential[i - 1])
    expect(p.properMassKg[i]).toBeGreaterThan(p.properMassKg[i - 1])
  }
  expect(rel(p.radiusM[n - 1], s.radiusM)).toBeLessThan(1e-15)
  expect(rel(p.enclosedMassKg[n - 1], s.massKg)).toBeLessThan(1e-15)
  expect(p.metricPotential[n - 1]).toBeCloseTo(.5 * Math.log(1 - s.schwarzschildRatio), 14)
  expect(s.properMassExcessKg).toBeGreaterThan(0)
  expect(s.surfaceRedshift).toBeGreaterThan(0)
  expect(s.maxPressureOverEnergy).toBeLessThan(1) // dominant energy condition
  expect(s.maxSoundSpeedRatio).toBeLessThan(1)
  // The finite-difference sound speed agrees with the analytic one.
  const {soundSpeedRatio, ...noAnalytic} = eos
  const estimated = solveTov(noAnalytic, 1e35)
  expect(rel(estimated.maxSoundSpeedRatio, s.maxSoundSpeedRatio)).toBeLessThan(1e-6)
  void soundSpeedRatio
})

test('tightening the tolerance converges, and display-style record:false changes nothing', () => {
  const eos = polytropicEos({K: 0.0146, gamma: 2})
  const loose = solveTov(eos, 1e35, {relativeTolerance: 1e-6})
  const mid = solveTov(eos, 1e35, {relativeTolerance: 1e-9})
  const tight = solveTov(eos, 1e35, {relativeTolerance: 1e-12, record: false})
  expect(rel(mid.radiusM, tight.radiusM)).toBeLessThan(rel(loose.radiusM, tight.radiusM) + 1e-14)
  expect(rel(mid.massKg, tight.massKg)).toBeLessThan(1e-8)
  expect(tight.profile.radiusM.length).toBe(0)
  expect(tight.massKg).toBe(solveTov(eos, 1e35, {relativeTolerance: 1e-12}).massKg)
})

test('failures are explicit', () => {
  const eos = polytropicEos({K: 0.0146, gamma: 2})
  expect(code(() => solveTov(eos, -1))).toBe('invalid-input')
  expect(code(() => solveTov(eos, NaN))).toBe('invalid-input')
  expect(code(() => solveTov(eos, 1e35, {relativeTolerance: 1}))).toBe('invalid-input')
  expect(code(() => solveTov({energyDensity: () => NaN}, 1e35))).toBe('eos')
  expect(code(() => solveTov({energyDensity: (P) => (P > 1e34 ? 1e44 : -1)}, 1e35))).toBe('eos')
  expect(code(() => solveTov({energyDensity: () => { throw new Error('table missing') }}, 1e35))).toBe('eos')
  expect(code(() => solveTov(eos, 1e35, {maxSteps: 3}))).toBe('step-limit')
  expect(code(() => solveTov(eos, 1e35, {maxRadiusM: 5e3}))).toBe('no-surface')
  expect(code(() => polytropicEos({K: 1, gamma: 1}))).toBe('invalid-input')
  // Γ = 3 turns acausal at high pressure; `requireCausal` turns the report into an error.
  const stiff = polytropicEos({K: 1e-9, gamma: 3})
  expect(solveTov(stiff, 1e36).causal).toBe(false)
  expect(code(() => solveTov(stiff, 1e36, {requireCausal: true}))).toBe('acausal')
  const sequence = tovSequence(eos, [1e35, -1, 2e35])
  expect(sequence.points[1].error?.code).toBe('invalid-input')
  expect(sequence.points[0].solution && sequence.points[2].solution).toBeTruthy()
  expect(code(() => logSpacedPressures(0, 1, 4))).toBe('invalid-input')
})
