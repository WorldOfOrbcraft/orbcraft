// Offline BigInt fixed-point Kepler solver (src/simulation/kepler.ts) against the Float64 realtime eccentricAnomaly.
import {expect, test} from 'bun:test'
import {eccentricAnomaly, eccentricAnomalyPrecise, solveEccentricAnomalyPrecise} from '../../src/simulation/kepler'

const TAU = 2*Math.PI
const nearOne = 1-2**-53 // largest Float64 below 1

test('realtime default is untouched and the precise path agrees on ordinary orbits', () => {
  for (const e of [0, 0.0167, 0.2056, 0.5, 0.9, 0.99]) {
    for (let i=-8; i<=8; i++) {
      const M = i*0.37
      const fast = eccentricAnomaly(M,e)
      const slow = solveEccentricAnomalyPrecise(M,e)
      expect(Math.abs(slow.E-fast)).toBeLessThan(2e-15)
      expect(slow.residual).toBeLessThan(2**-120)
      expect(Math.abs(slow.lo)).toBeLessThanOrEqual(Math.abs(slow.E)*2**-52+1e-300)
    }
  }
})

test('e = 0 returns the wrapped mean anomaly', () => {
  expect(solveEccentricAnomalyPrecise(1.25,0).E).toBeCloseTo(1.25,14)
  expect(solveEccentricAnomalyPrecise(1.25+3*TAU,0).E).toBeCloseTo(1.25,12)
})

test('bits 128 and 256 agree, so the result is not limited by the fixed-point width', () => {
  for (const [M,e] of [[1e-9,1-1e-12],[0.3,0.97],[2.9,0.5],[-3,nearOne]] as const) {
    const a = solveEccentricAnomalyPrecise(M,e,{bits:128})
    const b = solveEccentricAnomalyPrecise(M,e,{bits:256})
    expect(a.E).toBe(b.E)
    expect(b.residual).toBeLessThan(2**-240)
  }
})

test('near-parabolic: tiny mean anomaly follows the cubic series where Float64 cancels', () => {
  const e = nearOne, eps = 1-e
  for (const M of [1e-6,1e-9,1e-12,1e-15]) {
    const r = solveEccentricAnomalyPrecise(M,e)
    // M = eps E + E^3/6 - E^5/120 + E^7/5040, solved in Float64 with no cancellation (all terms positive-dominant).
    let E = Math.cbrt(6*M)
    for (let k=0; k<60; k++) {
      const f = eps*E+E**3/6-E**5/120+E**7/5040-M
      E -= f/(eps+E*E/2-E**4/24+E**6/720)
    }
    expect(Math.abs(r.E-E)/E).toBeLessThan(1e-12)
    expect(r.residual).toBeLessThan(2**-120)
  }
})

test('near-parabolic, sign symmetry and the periapsis flat spot never leave [-π, π]', () => {
  for (const e of [1-1e-12, 1-1e-6, nearOne]) {
    for (const M of [1e-12,0.01,1,3.14159]) {
      const p = solveEccentricAnomalyPrecise(M,e).E, n = solveEccentricAnomalyPrecise(-M,e).E
      expect(p).toBe(-n)
      expect(p).toBeGreaterThan(0)
      expect(p).toBeLessThanOrEqual(Math.PI)
    }
  }
  expect(solveEccentricAnomalyPrecise(0,nearOne).E).toBe(0)
})

test('wrap: whole turns, the ±π seam and very large phases', () => {
  const e = 0.6
  const base = solveEccentricAnomalyPrecise(0.7,e)
  for (const k of [-3,1,2,1000]) {
    const r = solveEccentricAnomalyPrecise(0.7+k*TAU,e)
    // The Float64 phase 0.7+kτ is a slightly different number; the rounding of the sum bounds the difference.
    const half = Math.abs(0.7+k*TAU)*2**-52+1e-15 // Float64 rounding of the sum, then dE/dM <= 1/(1-e)
    expect(Math.abs(r.meanAnomaly-0.7)).toBeLessThan(half)
    expect(Math.abs(r.E-base.E)).toBeLessThan(half/(1-e))
  }
  const up = solveEccentricAnomalyPrecise(Math.PI-0.01,e).E, down = solveEccentricAnomalyPrecise(-Math.PI-0.01,e).E
  expect(up).toBeGreaterThan(2.5)
  expect(down).toBeGreaterThan(2.5) // -π-0.01 wraps to the +π side
  expect(solveEccentricAnomalyPrecise(2**60,e).E).toBeGreaterThanOrEqual(-Math.PI)
  expect(solveEccentricAnomalyPrecise(-(2**80),e).E).toBeLessThanOrEqual(Math.PI)
  expect(solveEccentricAnomalyPrecise(2**60,e).residual).toBeLessThan(2**-120)
})

test('the exact wrap uses a true 2π: 2^60 reduced against 75 decimal digits of π', () => {
  const S = 10n**75n
  const pi = 3141592653589793238462643383279502884197169399375105820974944592307816406286n // π * 1e75
  const twoPi = 2n*pi
  let m = ((1n<<60n)*S) % twoPi
  if (m>pi) m -= twoPi
  const expected = Number(m)/Number(S)
  const r = solveEccentricAnomalyPrecise(2**60,0)
  expect(Math.abs(r.meanAnomaly-expected)).toBeLessThan(1e-15)
  expect(r.E).toBe(r.meanAnomaly)
})

test('API guards and number-only helper', () => {
  expect(() => solveEccentricAnomalyPrecise(NaN,0.1)).toThrow(RangeError)
  expect(() => solveEccentricAnomalyPrecise(1,1)).toThrow(RangeError)
  expect(() => solveEccentricAnomalyPrecise(1,-0.1)).toThrow(RangeError)
  expect(() => solveEccentricAnomalyPrecise(1,0.1,{bits:32})).toThrow(RangeError)
  expect(eccentricAnomalyPrecise(1,0.3)).toBe(solveEccentricAnomalyPrecise(1,0.3).E)
})
