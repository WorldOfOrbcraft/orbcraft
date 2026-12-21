// Peters (1964) orbit-averaged radiation reaction: closed forms, the track a(e), merger-time quadrature, adaptive evolution.
import {expect, test} from 'bun:test'
import {
  binaryAngularMomentum, binaryCircularMergerTime, binaryOrbitalEnergy, binaryOrbitalPeriod, binaryPetersMergerTime, binaryRadiationRates,
  binaryTimeToCutoff, binaryTrackSemiMajorAxis, binaryValidity, evolveBinary, GRAVITATIONAL_CONSTANT_SI as G, SPEED_OF_LIGHT_SI as C,
} from '../../src/physics/relativity/binary'

const MSUN = 1.98847e30
const ns = {m1Kg: 1.4 * MSUN, m2Kg: 1.4 * MSUN}
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

// Naive Math.pow transcription of Peters (1964) eqs. 5.6-5.7 and Peters & Mathews (1963) eq. 16, 20.
function naive(m1: number, m2: number, a: number, e: number) {
  const M = m1 + m2, k = G ** 3 * m1 * m2 * M / C ** 5
  return {
    dadt: -64 / 5 * k / a ** 3 * (1 + 73 / 24 * e ** 2 + 37 / 96 * e ** 4) / (1 - e ** 2) ** 3.5,
    dedt: -304 / 15 * e * k / a ** 4 * (1 + 121 / 304 * e ** 2) / (1 - e ** 2) ** 2.5,
    power: 32 / 5 * G ** 4 * m1 ** 2 * m2 ** 2 * M / C ** 5 / a ** 5 * (1 + 73 / 24 * e ** 2 + 37 / 96 * e ** 4) / (1 - e ** 2) ** 3.5,
  }
}

test('optimised rates agree with the naive Math.pow transcription (lossless) and are self-consistent', () => {
  for (const e of [0, .01, .3, .6171, .9, .999]) {
    const a = 3e9, r = binaryRadiationRates({...ns, semiMajorAxisM: a, eccentricity: e}), n = naive(ns.m1Kg, ns.m2Kg, a, e)
    expect(rel(r.dadt, n.dadt)).toBeLessThan(1e-13)
    if (e > 0) expect(rel(r.dedt, n.dedt)).toBeLessThan(1e-13)
    expect(rel(r.powerW, n.power)).toBeLessThan(1e-13)
    // energy balance: d(-G m1 m2 / 2a)/dt = -P
    expect(rel(G * ns.m1Kg * ns.m2Kg / (2 * a * a) * r.dadt, -r.powerW)).toBeLessThan(1e-13)
    // angular momentum: independent closed form vs the chain rule on L(a, e)
    const L = binaryAngularMomentum({...ns, semiMajorAxisM: a, eccentricity: e})
    const dL = L / 2 * (r.dadt / a - 2 * e * r.dedt / (1 - e * e))
    expect(rel(r.dLdt, dL)).toBeLessThan(1e-9) // chain rule cancels near e -> 1
  }
  expect(binaryRadiationRates({...ns, semiMajorAxisM: 1e9, eccentricity: 0}).dedt).toBe(0)
})

test('circular merger time reference and the Peters limits', () => {
  const o = {...ns, semiMajorAxisM: 1e9, eccentricity: 0}
  const tc = binaryCircularMergerTime(o)
  expect(rel(tc, 5 / 256 * C ** 5 * 1e36 / (G ** 3 * ns.m1Kg * ns.m2Kg * (ns.m1Kg + ns.m2Kg)))).toBeLessThan(1e-14)
  expect(binaryPetersMergerTime(o).timeS).toBe(tc)
  expect(rel(binaryCircularMergerTime({...o, semiMajorAxisM: 2e9}), 16 * tc)).toBeLessThan(1e-14)
  // Peters eq. 5.14: T -> (768/425) T_c (1 - e^2)^(7/2) as e -> 1
  const e = 1 - 1e-8, r = binaryPetersMergerTime({...o, eccentricity: e})
  expect(rel(r.ratio / (1 - e * e) ** 3.5, 768 / 425)).toBeLessThan(1e-3)
  // small e: T/T_c -> 1 - e^2-order (decays faster than circular when e > 0 at fixed a)
  expect(binaryPetersMergerTime({...o, eccentricity: .01}).ratio).toBeLessThan(1)
  expect(binaryPetersMergerTime({...o, eccentricity: .01}).ratio).toBeGreaterThan(.998)
})

test('adaptive evolution follows the analytic track, matches the quadrature time and conserves energy bookkeeping', () => {
  const o = {...ns, semiMajorAxisM: 1e9, eccentricity: .5}
  const ref = binaryTimeToCutoff(o), ev = evolveBinary(o, {record: true})
  expect(ev.reason).toBe('cutoff')
  expect(rel(ev.timeS, ref.timeS)).toBeLessThan(1e-7)
  expect(rel(ev.eccentricity, ref.finalEccentricity)).toBeLessThan(1e-7)
  expect(rel(ev.semiMajorAxisM, ref.finalSemiMajorAxisM)).toBeLessThan(1e-7)
  const rg = G * (ns.m1Kg + ns.m2Kg) / C ** 2
  expect(rel(ev.semiMajorAxisM * (1 - ev.eccentricity ** 2), (6 + 2 * ev.eccentricity) * rg)).toBeLessThan(1e-10) // lands on the separatrix
  for (const s of ev.samples!) expect(rel(s.semiMajorAxisM, binaryTrackSemiMajorAxis(o, s.eccentricity))).toBeLessThan(1e-7)
  expect(ev.energyClosureError).toBeLessThan(1e-8)
  expect(rel(ev.radiatedEnergyJ, binaryOrbitalEnergy(o) - binaryOrbitalEnergy({...o, semiMajorAxisM: ev.semiMajorAxisM}))).toBeLessThan(1e-14)
  expect(ev.angularMomentumLostKgM2S).toBeGreaterThan(0)
  expect(ev.samples!.every((s, i, all) => i === 0 || (s.timeS >= all[i - 1].timeS && s.semiMajorAxisM < all[i - 1].semiMajorAxisM && s.eccentricity <= all[i - 1].eccentricity))).toBe(true)
  expect(ev.endValidity.level).toBe('invalid') // landed on the separatrix
  expect(ev.startValidity.level).not.toBe('invalid')
})

test('circular evolution ends on a = 6 GM/c^2 at T_c(a0) - T_c(a_cut); eccentricity stays zero', () => {
  const o = {...ns, semiMajorAxisM: 5e8, eccentricity: 0}
  const rg = G * (ns.m1Kg + ns.m2Kg) / C ** 2, ev = evolveBinary(o), ref = binaryTimeToCutoff(o)
  expect(ev.eccentricity).toBe(0)
  expect(rel(ev.semiMajorAxisM, 6 * rg)).toBeLessThan(1e-9)
  expect(rel(ev.timeS, binaryCircularMergerTime(o) - binaryCircularMergerTime({...o, semiMajorAxisM: 6 * rg}))).toBeLessThan(1e-8)
  expect(rel(ref.timeS, ev.timeS)).toBeLessThan(1e-8)
})

test('stop conditions: duration, contact, initial cutoff, step budget; inputs are not mutated and bad input throws', () => {
  const o = Object.freeze({...ns, semiMajorAxisM: 1e9, eccentricity: .3})
  const d = evolveBinary(o, {durationS: 1e12})
  expect(d.reason).toBe('duration'); expect(d.timeS).toBe(1e12)
  const c = evolveBinary(o, {bodyRadiiM: [2e4, 2e4]})
  expect(c.reason).toBe('contact')
  expect(rel(c.semiMajorAxisM * (1 - c.eccentricity), 4e4)).toBeLessThan(1e-9)
  const near = evolveBinary({...ns, semiMajorAxisM: 2e4, eccentricity: 0})
  expect(near.reason).toBe('initial-beyond-cutoff'); expect(near.steps).toBe(0); expect(near.timeS).toBe(0)
  expect(evolveBinary(o, {maxSteps: 3}).reason).toBe('max-steps')
  expect(binaryTimeToCutoff({...ns, semiMajorAxisM: 2e4, eccentricity: 0}).reason).toBe('initial-beyond-cutoff')
  expect(() => evolveBinary({...ns, semiMajorAxisM: 1e9, eccentricity: 1})).toThrow(RangeError)
  expect(() => binaryRadiationRates({...ns, semiMajorAxisM: -1, eccentricity: 0})).toThrow(RangeError)
  expect(() => binaryRadiationRates({m1Kg: 0, m2Kg: 1, semiMajorAxisM: 1, eccentricity: 0})).toThrow(RangeError)
  expect(() => evolveBinary(o, {rtol: 1e-20})).toThrow(RangeError)
  expect(o.semiMajorAxisM).toBe(1e9)
})

test('validity cutoffs: PN scale, separatrix, contact, input', () => {
  const rg = G * (ns.m1Kg + ns.m2Kg) / C ** 2
  expect(binaryValidity({...ns, semiMajorAxisM: 1e4 * rg, eccentricity: .5}).level).toBe('valid')
  const m = binaryValidity({...ns, semiMajorAxisM: 50 * rg, eccentricity: 0})
  expect(m.level).toBe('marginal'); expect(m.reasons).toContain('post-newtonian'); expect(rel(m.pnParameter, 1 / 50)).toBeLessThan(1e-12)
  const s = binaryValidity({...ns, semiMajorAxisM: 6.5 * rg, eccentricity: 0})
  expect(s.level).toBe('marginal') // above the separatrix, below the PN comfort zone
  expect(binaryValidity({...ns, semiMajorAxisM: 5.9 * rg, eccentricity: 0}).reasons).toContain('beyond-separatrix')
  expect(binaryValidity({...ns, semiMajorAxisM: 30 * rg, eccentricity: .9}).reasons).toContain('beyond-separatrix') // p = 5.7 rg < 7.8 rg
  expect(binaryValidity({...ns, semiMajorAxisM: 1e9, eccentricity: .1}, {bodyRadiiM: [6e8, 6e8]}).reasons).toContain('contact')
  expect(binaryValidity({m1Kg: -1, m2Kg: 1, semiMajorAxisM: 1, eccentricity: 0}).reasons).toEqual(['invalid-input'])
})

test('Hulse-Taylor PSR B1913+16: Pdot and merger time are of the published size', () => {
  // Weisberg & Huang (2016): Pb = 0.322997448911 d, e = 0.6171340, m1 = 1.4398, m2 = 1.3886 Msun (G Msun = 1.32712440018e20).
  const GMsun = 1.32712440018e20, m1 = 1.4398 * GMsun / G, m2 = 1.3886 * GMsun / G, Pb = .322997448911 * 86400
  const a = Math.cbrt(G * (m1 + m2) * Pb * Pb / (4 * Math.PI ** 2)), o = {m1Kg: m1, m2Kg: m2, semiMajorAxisM: a, eccentricity: .617134}
  expect(rel(binaryOrbitalPeriod(o), Pb)).toBeLessThan(1e-12)
  const pdot = 1.5 * Pb * binaryRadiationRates(o).dadt / a
  expect(rel(pdot, -2.4026e-12)).toBeLessThan(.01) // GR prediction ~ -2.403e-12 s/s
  const myr = binaryTimeToCutoff(o).timeS / (365.25 * 86400) / 1e6
  expect(myr).toBeGreaterThan(280); expect(myr).toBeLessThan(330) // ~ 300 Myr
})
