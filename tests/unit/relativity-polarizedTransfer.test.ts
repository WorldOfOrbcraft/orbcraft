import {expect, test} from 'bun:test'
import {
  applyPolarizedOperator, composePolarizedOperators, polarizedPropagationMatrix, polarizedSlabOperator,
  propagatePolarizedRay, rotateStokesBasis, stokesDiagnostics, type Stokes
} from '../../src/physics/relativity/polarizedTransfer'
import {redshiftFactor, transferStepInvariant} from '../../src/physics/relativity/transfer'

const vacuum = {alphaI: 0}
const zero: Stokes = [0, 0, 0, 0]

function close(actual: Stokes, expected: Stokes, tolerance = 1e-12): void {
  for (const i of [0, 1, 2, 3] as const) expect(Math.abs(actual[i] - expected[i])).toBeLessThan(tolerance)
}

test('1. Passive screen rotation follows the spin-2 law and is reversible', () => {
  const input: Stokes = [2, 1, 0, -0.3]
  const rotated = rotateStokesBasis(input, Math.PI / 4)
  close(rotated, [2, 0, -1, -0.3])
  close(rotateStokesBasis(rotated, -Math.PI / 4), input)
  close(rotateStokesBasis(input, Math.PI), input)
})

test('2. Mixed Mueller evolution matches an independent RK4 solution of the Stokes ODE', () => {
  const initial: Stokes = [1, 0.3, -0.1, 0.2]
  const j: Stokes = [0.9, -0.2, 0.1, 0.4]
  const propagation = {alphaI: 1, dichroism: [0.3, -0.4, 0.1], faraday: [0.2, -0.7, 0.4]} as const
  const k = polarizedPropagationMatrix(propagation)
  expect(k[1][3]).toBe(0.7)
  expect(k[3][1]).toBe(-0.7)
  const rhs = ([i, q, u, v]: Stokes): Stokes => [
    j[0] - i - 0.3 * q + 0.4 * u - 0.1 * v,
    j[1] - q - 0.3 * i - 0.4 * u - 0.7 * v,
    j[2] - u + 0.4 * i + 0.4 * q - 0.2 * v,
    j[3] - v - 0.1 * i + 0.7 * q + 0.2 * u
  ]
  const axes = [0, 1, 2, 3] as const
  const add = (a: Stokes, b: Stokes, h: number) => axes.map(i => a[i] + h * b[i]) as unknown as Stokes
  let reference = initial
  const h = 2 / 1024
  for (let n = 0; n < 1024; n++) {
    const a = rhs(reference), b = rhs(add(reference, a, h / 2))
    const c = rhs(add(reference, b, h / 2)), d = rhs(add(reference, c, h))
    reference = axes.map(i => reference[i] + h * (a[i] + 2 * b[i] + 2 * c[i] + d[i]) / 6) as unknown as Stokes
  }
  close(applyPolarizedOperator(polarizedSlabOperator(propagation, j, 2), initial), reference, 3e-12)
})

test('3. Isotropic absorption matches the scalar invariant transfer for every Stokes component', () => {
  const input: Stokes = [3, -0.5, 1, -0.25], j: Stokes = [2, 1, -0.1, 0.5]
  for (const length of [0, 1e-12, 0.5, 4, 1e5]) {
    const out = applyPolarizedOperator(polarizedSlabOperator({alphaI: 0.7}, j, length), input)
    for (const i of [0, 1, 2, 3] as const)
      expect(out[i]).toBeCloseTo(transferStepInvariant(input[i], j[i], 0.7, length), 13)
  }
})

test('4. Dichroism attenuates I ± Q at the normal-mode rates and polarizes unpolarized light', () => {
  const propagation = {alphaI: 1, dichroism: [0.3, 0, 0]} as const
  const out = applyPolarizedOperator(polarizedSlabOperator(propagation, zero, 2), [2, 0, 0.2, 0.1])
  expect(out[0] + out[1]).toBeCloseTo(2 * Math.exp(-2.6), 14)
  expect(out[0] - out[1]).toBeCloseTo(2 * Math.exp(-1.4), 14)
  expect(out[2]).toBeCloseTo(0.2 * Math.exp(-2), 14)
  expect(out[1]).toBeLessThan(0)
  expect(() => polarizedPropagationMatrix({alphaI: 0.1, dichroism: [0, 0.2, 0]})).toThrow(RangeError)
})

test('5. Faraday rotation obeys the λ² EVPA law for a cold-plasma coefficient', () => {
  const incident: Stokes = [1, 1, 0, 0]
  for (const frequency of [1e9, 2e9]) {
    const wavelength = 299792458 / frequency, rm = 2
    const result = propagatePolarizedRay(frequency, [{
      affineStepM: 1, redshift: 1, coefficients: nu => ({
        alphaI: 0, emissivity: zero, faraday: [0, 0, 2 * rm * (299792458 / nu) ** 2]
      })
    }], incident)
    close(result, [1, Math.cos(2 * rm * wavelength ** 2), Math.sin(2 * rm * wavelength ** 2), 0])
    expect(stokesDiagnostics(result).evpaRad).toBeCloseTo(rm * wavelength ** 2, 14)
  }
})

test('6. Faraday conversion preserves polarized intensity and follows the ipole Rotativity benchmark', () => {
  const pure = polarizedSlabOperator({alphaI: 0, faraday: [1, 0, 0]}, zero, Math.PI / 2)
  close(applyPolarizedOperator(pure, [2, 0, 1, 0]), [2, 0, 0, 1])
  const pureU = polarizedSlabOperator({alphaI: 0, faraday: [0, 1, 0]}, zero, Math.PI / 2)
  close(applyPolarizedOperator(pureU, [2, 1, 0, 0]), [2, 0, 0, -1])
  // Mościbrodzka & Gammie §4.2: exact integral of Rodrigues rotation about (10, 0, −4).
  const omega = Math.hypot(10, 4), x = 10 / omega, z = -4 / omega
  const projection = 0.1 * (x + z), parallelQ = x * projection, parallelV = z * projection
  for (const length of [0.005, 0.2, 1, 10]) {
    const sineIntegral = Math.sin(omega * length) / omega
    const cosineDeficit = (1 - Math.cos(omega * length)) / omega
    const j: Stokes = [0, 0.1, 0.1, 0.1]
    const expected: Stokes = [
      0,
      length * parallelQ + sineIntegral * (0.1 - parallelQ) - 0.1 * z * cosineDeficit,
      0.1 * sineIntegral + 0.1 * (z - x) * cosineDeficit,
      length * parallelV + sineIntegral * (0.1 - parallelV) + 0.1 * x * cosineDeficit
    ]
    close(polarizedSlabOperator({alphaI: 0, faraday: [10, 0, -4]}, j, length).emission, expected)
  }
})

test('7. Relativistic frame samples at the Doppler-shifted frequency and weights by g³ times comoving length', () => {
  const g = redshiftFactor([-1, 1, 0, 0], [1.25, 0.75, 0, 0])
  expect(g).toBe(2) // β = 0.6 along the photon direction
  const output = propagatePolarizedRay(20, [{
    affineStepM: 6, redshift: g, coefficients: nu => {
      expect(nu).toBe(10)
      return {alphaI: 0, emissivity: [nu, -nu / 2, 1, -2]}
    }
  }], [2, 0, 3, -1])
  close(output, [242, -120, 27, -49])
})

test('8. Thin, thick and singular source integrals match emission and equilibrium limits', () => {
  const input: Stokes = [2, 0.2, 0, -0.1], j: Stokes = [3, 0.5, 0.1, 0.1]
  const mixed = {alphaI: 2, dichroism: [0.2, 0, 0], faraday: [0, 0.3, 0.4]} as const
  const thin = polarizedSlabOperator(mixed, j, 1e-16)
  close(thin.emission, [3e-16, 0.5e-16, 0.1e-16, 0.1e-16], 1e-30)
  const equilibrium: Stokes = [2, 0.5, 0.2, -0.1]
  // Analytically take j = K S_eq for the stated mixed coefficients.
  const thick = polarizedSlabOperator(mixed, [4.1, 1.51, 0.2, -0.05], 1e6)
  close(applyPolarizedOperator(thick, input), equilibrium)
  close(polarizedSlabOperator({alphaI: 1, dichroism: [1, 0, 0]}, [1, -1, 0, 0], 1e6).emission,
    [1e6, -1e6, 0, 0])
  expect(polarizedSlabOperator({alphaI: 10}, [20, 0, 0, 0], 1e308).emission[0]).toBe(2)
  close(polarizedSlabOperator(vacuum, j, 0).emission, zero)
})

test('9. Ordered path and affine composition respect noncommuting screens and local bases', () => {
  const quarter = Math.PI / 2
  const rot = {alphaI: 0, faraday: [0, 0, 1]} as const
  const conv = {alphaI: 0, faraday: [1, 0, 0]} as const
  const incident: Stokes = [2, 1, 0, 0]
  const a = polarizedSlabOperator(rot, zero, quarter), b = polarizedSlabOperator(conv, [1, 0, 0, 0], quarter)
  close(applyPolarizedOperator(composePolarizedOperators(a, b), incident), [2 + quarter, 0, 0, 1])
  close(applyPolarizedOperator(composePolarizedOperators(b, a), incident), [2 + quarter, 0, 1, 0])
  const rotation = {affineStepM: quarter, redshift: 1, coefficients: () => ({...rot, emissivity: zero})}
  const conversion = {affineStepM: quarter, redshift: 1, basisAngleRad: -Math.PI / 4,
    coefficients: () => ({...conv, emissivity: [1, 0, 0, 0] as const})}
  close(propagatePolarizedRay(10, [conversion, rotation], incident), [2 + quarter, 0, 0, 1])
})

test('10. Diagnostics recover signed fractions, EVPA and the physical Stokes cone', () => {
  const result = stokesDiagnostics([13, 3, 4, -12])
  expect(result.physical).toBe(true)
  expect(result.totalFraction).toBeCloseTo(1, 14)
  expect(result.linearFraction).toBeCloseTo(5 / 13, 14)
  expect(result.circularFraction).toBeCloseTo(-12 / 13, 14)
  expect(result.evpaRad).toBeCloseTo(Math.atan2(4, 3) / 2, 14)
  expect(stokesDiagnostics([1, 1, 0, 0.1]).physical).toBe(false)
  expect(stokesDiagnostics(zero)).toEqual({
    physical: true, totalFraction: null, linearFraction: null, circularFraction: null, evpaRad: null
  })
  const mixed = polarizedSlabOperator({alphaI: 1, dichroism: [0.4, 0.1, 0.3], faraday: [1, 0.5, 1]}, zero, 2)
  expect(stokesDiagnostics(applyPolarizedOperator(mixed, [1, 0.6, 0, 0.8])).physical).toBe(true)
})
