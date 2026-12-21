// Covariant radiative transfer (src/physics/relativity/transfer*.ts): Planck limits, closed-form slabs, order/early-exit
// invariance, convergence on a varying medium, free-free coefficient, Page–Thorne flux against its closed form and the
// energy balance, circular-orbit redshift, and the bolometric g⁴ law through the full solver.
import {expect, test} from 'bun:test'
import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS as C} from '../../src/core/physicalConstants'
import {STEFAN_BOLTZMANN} from '../../src/physics/contract'
import {kerrCharacteristicOrbits, kerrCircularOrbit, kerrScales} from '../../src/physics/relativity/kerr'
import {
  BOLTZMANN_CONSTANT_JK as K, PLANCK_CONSTANT_JS as H, STEFAN_BOLTZMANN_WM2K4, WIEN_FREQUENCY_X,
  brightnessTemperatureK, comovingPathLengthM, integrateTransfer, observedFromInvariant, planckInvariantIntensity,
  planckSpecificIntensity, planckSpectrumInto, redshiftFactor, transferStepInvariant, type TransferRays
} from '../../src/physics/relativity/transfer'
import {
  circularFourVelocity, createNovikovThorneDisk, diskEmissionCosine, diskRedshift, diskSurfaceEmitter, diskSurfaceIntensity,
  limbDarkeningFactor, pageThorneClosedFormFlux
} from '../../src/physics/relativity/transferDisk'
import {
  FREE_FREE_COEFFICIENT_SI, freeFreeAbsorption, freeFreeMedium, functionMedium, powerLawMedium, thermalMedium
} from '../../src/physics/relativity/transferMedia'
import {gaussKronrod15, integrateAdaptive} from '../../src/physics/relativity/transferQuadrature'

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

function rays(paths: number[][], g: number[][]): TransferRays {
  const offsets = new Uint32Array(paths.length + 1)
  paths.forEach((p, i) => { offsets[i + 1] = offsets[i]! + p.length })
  return {rayOffsets: offsets, pathM: Float64Array.from(paths.flat()), redshift: Float64Array.from(g.flat())}
}

/** Observed intensity of one ray at one frequency. */
function solve(r: TransferRays, medium: Parameters<typeof integrateTransfer>[0]['medium'], nu: number, extra: Partial<Parameters<typeof integrateTransfer>[0]> = {}) {
  const out = new Float64Array(r.rayOffsets.length - 1)
  integrateTransfer({nuObsHz: Float64Array.of(nu), rays: r, medium, out, ...extra})
  return out
}

// ── quadrature ──

test('Gauss–Kronrod 15 integrates monomials to degree 22 exactly and the adaptive rule converges', () => {
  for (let k = 0; k <= 22; k++) {
    const r = gaussKronrod15(x => x ** k, -1, 2)
    expect(rel(r.value, (2 ** (k + 1) - (-1) ** (k + 1)) / (k + 1))).toBeLessThan(2e-14)
  }
  const sharp = integrateAdaptive(x => 1 / Math.sqrt(x), 0, 1, {relTol: 1e-5})
  expect(sharp.converged).toBe(true) // endpoint singularity handled by bisection
  expect(Math.abs(sharp.value - 2)).toBeLessThan(1e-4)
  expect(integrateAdaptive(Math.sin, Math.PI, 0).value).toBeCloseTo(-2, 14)
})

// ── Planck ──

test('Planck: exact constants, Wien peak, Rayleigh–Jeans and Wien limits, Stefan–Boltzmann law', () => {
  expect(rel(STEFAN_BOLTZMANN_WM2K4, 5.670374419e-8)).toBeLessThan(1e-9)
  expect(rel(STEFAN_BOLTZMANN_WM2K4, STEFAN_BOLTZMANN)).toBeLessThan(1e-9)
  expect(Math.abs(WIEN_FREQUENCY_X - 3 * (1 - Math.exp(-WIEN_FREQUENCY_X)))).toBeLessThan(1e-15)
  const T = 5772
  const nuPeak = WIEN_FREQUENCY_X * K * T / H
  const at = (f: number) => planckSpecificIntensity(nuPeak * f, T)
  expect(at(1)).toBeGreaterThan(at(1 + 1e-4))
  expect(at(1)).toBeGreaterThan(at(1 - 1e-4))
  // Rayleigh–Jeans: B → 2ν²kT/c²; Wien: B → (2hν³/c²) e^{−hν/kT}
  const nuLow = 1e-6 * K * T / H
  expect(rel(planckSpecificIntensity(nuLow, T), 2 * nuLow ** 2 * K * T / (C * C))).toBeLessThan(1e-6)
  const nuHigh = 40 * K * T / H
  expect(rel(planckSpecificIntensity(nuHigh, T), 2 * H * nuHigh ** 3 / (C * C) * Math.exp(-40))).toBeLessThan(1e-14)
  // π ∫ B_ν dν = σ T⁴ by quadrature on x = hν/kT
  const integral = integrateAdaptive(x => planckSpecificIntensity(x * K * T / H, T) * K * T / H, 1e-12, 60, {relTol: 1e-12}).value
  expect(rel(Math.PI * integral, STEFAN_BOLTZMANN_WM2K4 * T ** 4)).toBeLessThan(1e-9)
  expect(planckSpecificIntensity(1e15, 0)).toBe(0)
  expect(planckSpecificIntensity(1e300, 300)).toBe(0) // underflow, no NaN
  expect(brightnessTemperatureK(planckSpecificIntensity(3e14, T), 3e14)).toBeCloseTo(T, 6)
  const grid = Float64Array.of(1e13, 1e14, 1e15), out = new Float64Array(3)
  planckSpectrumInto(grid, T, out)
  expect(out[1]).toBe(planckSpecificIntensity(1e14, T))
  expect(() => planckSpecificIntensity(-1, 300)).toThrow(RangeError)
  expect(() => planckInvariantIntensity(0, 300)).toThrow(RangeError)
})

test('a redshifted blackbody is a blackbody at T_obs = g T_emit (I/ν³ invariance)', () => {
  const T = 6000, g = 0.37, nuObs = 2e14
  const invariant = planckInvariantIntensity(nuObs / g, T)
  const observed = observedFromInvariant(invariant, nuObs)
  expect(rel(observed, planckSpecificIntensity(nuObs, g * T))).toBeLessThan(1e-13)
  expect(rel(brightnessTemperatureK(observed, nuObs), g * T)).toBeLessThan(1e-12)
})

// ── formal solution and solver ──

test('uniform slab: closed form S(1 − e^{−τ}) + I₀e^{−τ}, thin limit g³ j ℓ, thick limit B', () => {
  const nu = 3e14, g = 0.8, T = 7000, alpha = 2e-3, len = 900
  const nuE = nu / g
  const j = alpha * planckSpecificIntensity(nuE, T)
  const tau = alpha * len
  const medium = thermalMedium({temperatureK: T, absorption: alpha})
  const got = solve(rays([[len]], [[g]]), medium, nu)[0]!
  const expected = g ** 3 * planckSpecificIntensity(nuE, T) * (1 - Math.exp(-tau))
  expect(rel(got, expected)).toBeLessThan(1e-14)
  // thin: j ℓ g³
  const thin = functionMedium((_, __, o) => { o[0] = j; o[1] = 0 })
  expect(rel(solve(rays([[len]], [[g]]), thin, nu)[0]!, g ** 3 * j * len)).toBeLessThan(1e-14)
  // τ → 0 with α > 0 matches the same limit through the series branch
  const tiny = functionMedium((_, __, o) => { o[0] = j; o[1] = 1e-14 })
  expect(rel(solve(rays([[len]], [[g]]), tiny, nu)[0]!, g ** 3 * j * len)).toBeLessThan(1e-10)
  // thick: I_obs = g³ B_ν(T) = B_ν(gT)·… equals the observed Planck function at gT
  const thick = thermalMedium({temperatureK: T, absorption: 1})
  expect(rel(solve(rays([[1e6]], [[g]]), thick, nu)[0]!, planckSpecificIntensity(nu, g * T))).toBeLessThan(1e-13)
  // transferStepInvariant agrees with the solver for the same segment
  const step = transferStepInvariant(0, j / nuE ** 3, alpha, len)
  expect(rel(observedFromInvariant(step, nu), got)).toBeLessThan(1e-14)
  expect(comovingPathLengthM(1000, 0.5)).toBe(2000)
})

test('background intensity is attenuated by e^{−τ}: surface term and a bright sky behind an absorber', () => {
  const nu = 1e14, g = 1, T = 4000, alpha = 1e-3, len = 1500, tau = alpha * len
  const medium = thermalMedium({temperatureK: 300, absorption: alpha})
  const sky = {specificIntensity: (_: number, nuE: number) => planckSpecificIntensity(nuE, T)}
  const got = solve(rays([[len]], [[g]]), medium, nu, {surface: {emitter: sky, redshift: Float64Array.of(1)}})[0]!
  const expected = planckSpecificIntensity(nu, T) * Math.exp(-tau) + planckSpecificIntensity(nu, 300) * (1 - Math.exp(-tau))
  expect(rel(got, expected)).toBeLessThan(1e-14)
  // no surface hit: NaN redshift
  const bare = solve(rays([[len]], [[g]]), medium, nu, {surface: {emitter: sky, redshift: Float64Array.of(NaN)}})[0]!
  expect(rel(bare, planckSpecificIntensity(nu, 300) * (1 - Math.exp(-tau)))).toBeLessThan(1e-14)
})

test('splitting a uniform segment and reversing the storage order do not change the result', () => {
  const nu = 5e13, g = 1.2
  const medium = thermalMedium({temperatureK: 1500, absorption: 3e-4})
  const whole = solve(rays([[1000]], [[g]]), medium, nu)[0]!
  const parts = solve(rays([[100, 250, 150, 500]], [[g, g, g, g]]), medium, nu)[0]!
  expect(rel(parts, whole)).toBeLessThan(1e-14)
  // different media per segment: forward order reversed with 'toward-observer'
  const temps = Float64Array.of(800, 3000, 1200, 5000), alphas = Float64Array.of(2e-4, 1e-3, 5e-4, 4e-3)
  const m = thermalMedium({temperatureK: temps, absorption: alphas})
  const lens = [300, 120, 700, 90], gs = [1.1, 0.9, 1.3, 0.7]
  const fromObs = solve(rays([lens], [gs]), m, nu)[0]!
  // same geometry stored in the opposite order needs the medium arrays reversed too
  const mRev = thermalMedium({temperatureK: Float64Array.from(temps).reverse(), absorption: Float64Array.from(alphas).reverse()})
  const reversed = solve(rays([[...lens].reverse()], [[...gs].reverse()]), mRev, nu, {order: 'toward-observer'})[0]!
  expect(rel(reversed, fromObs)).toBeLessThan(1e-14)
})

test('early exit on an opaque layer equals the full integration to the cutoff', () => {
  const nu = 2e14
  const m = thermalMedium({temperatureK: Float64Array.of(2000, 9000, 100000), absorption: Float64Array.of(1e-6, 5e-2, 1)})
  const r = rays([[1, 1000, 1000]], [[1, 1, 1]])
  const exact = solve(r, m, nu, {transmittanceCutoff: 0})[0]!
  const out = new Float64Array(1), summary = integrateTransfer({nuObsHz: Float64Array.of(nu), rays: r, medium: m, out})
  expect(summary.truncated).toBe(1)
  expect(rel(out[0]!, exact)).toBeLessThan(1e-14)
  expect(rel(exact, planckSpecificIntensity(nu, 9000))).toBeLessThan(3e-6) // the opaque layer sets the intensity
})

test('midpoint segments converge at second order to the analytic solution of a linear source in a uniform absorber', () => {
  // α constant, S(s) = S0 + S1 s ⇒ I(L) = S0(1 − e^{−τ}) + S1 [L − (1 − e^{−τ})/α]
  const alpha = 0.01, L = 400, S0 = 2e-9, S1 = 5e-12, nu = 1e14, g = 1
  const analytic = S0 * (1 - Math.exp(-alpha * L)) + S1 * (L - (1 - Math.exp(-alpha * L)) / alpha)
  const errors = [8, 16, 32].map(n => {
    const ds = L / n
    const sOf = (k: number) => S0 + S1 * (L - (k + 0.5) * ds) // segment k is k steps from the observer; s runs from the far end
    const medium = functionMedium((k, _nu, o) => { o[1] = alpha; o[0] = alpha * sOf(k) })
    const out = solve(rays([new Array(n).fill(ds)], [new Array(n).fill(g)]), medium, nu)[0]!
    return Math.abs(out - analytic) / analytic
  })
  expect(errors[0]! / errors[1]!).toBeGreaterThan(3.8)
  expect(errors[1]! / errors[2]!).toBeGreaterThan(3.8)
  expect(errors[2]!).toBeLessThan(3e-4)
})

test('multi-frequency batch over several rays equals one-at-a-time solves', () => {
  const nuObs = Float64Array.from({length: 7}, (_, i) => 1e13 * 10 ** (i / 2))
  const medium = freeFreeMedium({temperatureK: Float64Array.of(1e7, 2e7, 5e6, 8e6, 3e7), electronDensityM3: Float64Array.of(1e17, 3e17, 2e16, 5e17, 1e17), gauntFactor: 1.3})
  const r = rays([[1e9, 2e9], [], [5e8, 5e8, 1e9]], [[1, 0.9], [], [1.1, 1, 0.95]])
  const out = new Float64Array(3 * nuObs.length), depth = new Float64Array(3 * nuObs.length)
  const summary = integrateTransfer({nuObsHz: nuObs, rays: r, medium, out, opticalDepth: depth})
  expect(summary).toEqual({rays: 3, frequencies: 7, truncated: 0})
  for (let f = 0; f < nuObs.length; f++) {
    expect(out[nuObs.length + f]).toBe(0) // empty ray has no emitter
    for (const ray of [0, 2]) {
      const single: TransferRays = {
        rayOffsets: Uint32Array.of(0, r.rayOffsets[ray + 1]! - r.rayOffsets[ray]!),
        pathM: r.pathM.slice(r.rayOffsets[ray], r.rayOffsets[ray + 1]), redshift: r.redshift.slice(r.rayOffsets[ray], r.rayOffsets[ray + 1])
      }
      // single-ray medium arrays must start at the ray's first global segment
      const shifted = functionMedium((s, nu, o) => medium.coefficients(s + r.rayOffsets[ray]!, nu, o))
      expect(solve(single, shifted, nuObs[f]!)[0]).toBe(out[ray * nuObs.length + f]!)
    }
  }
  expect(depth[0]).toBeGreaterThan(depth[6]!) // free–free opacity falls with frequency
})

test('input validation rejects inconsistent rays, frequencies and medium output', () => {
  const m = thermalMedium({temperatureK: 100, absorption: 1})
  const ok = rays([[1]], [[1]])
  const out = new Float64Array(1)
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(0), rays: ok, medium: m, out})).toThrow(RangeError)
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(1e14), rays: rays([[-1]], [[1]]), medium: m, out})).toThrow(RangeError)
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(1e14), rays: rays([[1]], [[0]]), medium: m, out})).toThrow(RangeError)
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(1e14), rays: {...ok, rayOffsets: Uint32Array.of(1, 1)}, medium: m, out})).toThrow(RangeError)
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(1e14), rays: ok, medium: m, out: new Float64Array(0)})).toThrow(RangeError)
  const bad = functionMedium((_, __, o) => { o[0] = -1; o[1] = 0 })
  expect(() => integrateTransfer({nuObsHz: Float64Array.of(1e14), rays: ok, medium: bad, out})).toThrow(RangeError)
  expect(() => comovingPathLengthM(1, 0)).toThrow(RangeError)
})

// ── redshift ──

test('redshiftFactor: static emitter in Schwarzschild gives √(1 − 2/x); invariant to the scale of k', () => {
  const x = 5, E = 2.5
  const k = [-E, 0.3, 0.1, 0.7], u = [1 / Math.sqrt(1 - 2 / x), 0, 0, 0]
  expect(rel(redshiftFactor(k, u), Math.sqrt(1 - 2 / x))).toBeLessThan(1e-15)
  expect(redshiftFactor(k.map(v => 9 * v), u)).toBe(redshiftFactor(k, u))
  expect(redshiftFactor(k, [1, 0, 0, 0], [1, 0, 0, 0])).toBe(1)
  expect(() => redshiftFactor([1, 0, 0, 0], [1, 0, 0, 0])).toThrow(RangeError)
})

test('circular-orbit four-velocity reproduces kerr.ts E, and the zero-b redshift is the Schwarzschild transverse value', () => {
  const R = kerrScales(1).gravitationalRadiusM
  for (const [chi, x, sense] of [[0, 8, 'prograde'], [0.9, 4, 'prograde'], [0.9, 6, 'retrograde'], [0.998, 3, 'prograde']] as const) {
    const u = circularFourVelocity(chi, x, sense)
    const s = sense === 'prograde' ? 1 : -1
    const e = u.ut * (1 - 2 / x + 2 * chi * u.omega / x) // E = −u_t = −(g_tt u^t + g_tφ u^φ)
    const orbit = kerrCircularOrbit(1, chi, x * R, sense)!
    expect(rel(e, orbit.specificEnergy)).toBeLessThan(1e-12)
    expect(rel(u.omega * C / R, orbit.angularVelocityRadS)).toBeLessThan(1e-12)
    expect(Math.sign(u.omega)).toBe(s)
  }
  for (const x of [6, 10, 50]) {
    expect(rel(diskRedshift(0, x, 'prograde', 0), Math.sqrt(1 - 3 / x))).toBeLessThan(1e-14)
    // face-on-like: the disk's transverse Doppler + gravitational shift = √(1−2/x)√(1−v²), v² = 1/(x−2)
    expect(rel(Math.sqrt(1 - 2 / x) * Math.sqrt(1 - 1 / (x - 2)), Math.sqrt(1 - 3 / x))).toBeLessThan(1e-14)
  }
  // b > 0: the photon leaves along the gas motion (gas moving toward the observer), so it is blueshifted relative to b < 0
  const approach = diskRedshift(0, 10, 'prograde', 6), recede = diskRedshift(0, 10, 'prograde', -6)
  expect(approach).toBeGreaterThan(recede)
  expect(approach * recede).toBeCloseTo((1 - 3 / 10) / (1 - 36 / 1000), 12) // g₊g₋ = (1−3/x)/(1−Ω²b²)
  expect(() => circularFourVelocity(0, 2.5, 'prograde')).toThrow(RangeError)
  expect(() => diskRedshift(0, 10, 'prograde', 1e3)).toThrow(RangeError)
})

test('emission cosine is dimensionally consistent and rejects impossible inputs', () => {
  expect(diskEmissionCosine(0, -1, 10, 1)).toBe(0)
  expect(diskEmissionCosine(5, -1, 10, 0.2)).toBeCloseTo(0.1, 15)
  expect(() => diskEmissionCosine(50, -1, 10, 1)).toThrow(RangeError)
})

// ── free–free ──

test('free–free coefficient follows from CGS constants; Rayleigh–Jeans scaling and Kirchhoff slab', () => {
  // (4 e⁶ / 3 m h c)(2π / 3 k m)^{1/2} in CGS, R&L eq. 5.18
  const e = 4.80320471e-10, m = 9.1093837e-28, h = 6.62607015e-27, c = 2.99792458e10, k = 1.380649e-16
  const coefficient = 4 * e ** 6 / (3 * m * h * c) * Math.sqrt(2 * Math.PI / (3 * k * m))
  expect(rel(coefficient, 3.692e8)).toBeLessThan(5e-4)
  expect(rel(FREE_FREE_COEFFICIENT_SI, coefficient * 1e-12 * 100)).toBeLessThan(5e-4)
  expect(rel(FREE_FREE_COEFFICIENT_SI, 3.7e-2)).toBeLessThan(1e-2) // consistent with the printed 3.7e8
  // RJ: (1 − e^{−x}) → x ⇒ α ∝ T^{−3/2} ν^{−2}
  const a1 = freeFreeAbsorption(1e6, 1e7, 1e16, 1e16), a2 = freeFreeAbsorption(2e6, 1e7, 1e16, 1e16), a3 = freeFreeAbsorption(1e6, 4e7, 1e16, 1e16)
  expect(rel(a1 / a2, 4)).toBeLessThan(1e-5)
  expect(rel(a1 / a3, 8)).toBeLessThan(1e-5)
  expect(rel(freeFreeAbsorption(1e6, 1e7, 2e16, 2e16, 1, 1), 4 * a1)).toBeLessThan(1e-14) // ∝ n_e n_i
  expect(rel(freeFreeAbsorption(1e6, 1e7, 1e16, 1e16, 2, 1), 4 * a1)).toBeLessThan(1e-14) // ∝ Z²
  expect(freeFreeAbsorption(1e6, 1e7, 0, 1e16)).toBe(0)
  // an optically thick free–free slab reproduces the Planck spectrum, a thin one the j·ℓ integral
  const T = 1e7, nu = 1e9
  const thick = freeFreeMedium({temperatureK: T, electronDensityM3: 1e22})
  expect(rel(solve(rays([[1e9]], [[1]]), thick, nu)[0]!, planckSpecificIntensity(nu, T))).toBeLessThan(1e-12)
  const thin = freeFreeMedium({temperatureK: T, electronDensityM3: 1e12})
  const a = freeFreeAbsorption(nu, T, 1e12, 1e12)
  const j = a * planckSpecificIntensity(nu, T)
  expect(rel(solve(rays([[1e5]], [[1]]), thin, nu)[0]!, j * 1e5 * (1 - a * 1e5 / 2))).toBeLessThan(1e-8)
  expect(() => freeFreeAbsorption(0, T, 1, 1)).toThrow(RangeError)
})

test('power-law medium is a pure transfer-law check: j ∝ ν^{−p} with no absorption integrates to g^{3+p} j₀ ℓ', () => {
  const nu0 = 1e11, g = 0.6, nu = 5e10, p = 0.7
  const medium = powerLawMedium({emissivity: 3e-30, referenceHz: nu0, emissivityIndex: p})
  const got = solve(rays([[2e6]], [[g]]), medium, nu)[0]!
  expect(rel(got, g ** 3 * 3e-30 * ((nu / g) / nu0) ** -p * 2e6)).toBeLessThan(1e-14)
})

// ── accretion disk ──

const SOLAR = 1.98847e30

test('Schwarzschild disk: efficiency, zero flux at the ISCO, Newtonian far limit and the Page–Thorne closed form', () => {
  const disk = createNovikovThorneDisk({massKg: 10 * SOLAR, spin: 0, accretionRateKgS: 1e15})
  const rg = disk.gravitationalRadiusM
  expect(rel(disk.iscoRadiusM, 6 * rg)).toBeLessThan(1e-14)
  expect(rel(disk.radiativeEfficiency, 1 - Math.sqrt(8 / 9))).toBeLessThan(1e-14)
  expect(disk.fluxWm2(disk.iscoRadiusM)).toBe(0)
  expect(disk.fluxWm2(3 * rg)).toBe(0)
  // x → ∞: F → 3 G M Ṁ / (8π r³) [1 − √(r_isco/r)]
  const x = 1e8, r = x * rg
  const newton = 3 * GRAVITATIONAL_CONSTANT * 10 * SOLAR * 1e15 / (8 * Math.PI * r ** 3) * (1 - Math.sqrt(6 / x))
  expect(rel(disk.fluxWm2(r), newton)).toBeLessThan(1e-3) // corrections are O(x^{-1/2}) ≈ 1e-4
  // Schwarzschild closed form (Page–Thorne √r form, spin → 0): x₁ = √3, x₂ → 0, x₃ = −√3
  for (const xx of [6.5, 8, 12, 30, 200]) {
    const s3 = Math.sqrt(3), sx = Math.sqrt(xx), s6 = Math.sqrt(6)
    const bracket = sx - s6 + (s3 / 2) * Math.log(((sx + s3) * (s6 - s3)) / ((sx - s3) * (s6 + s3)))
    const closed = 1.5 * bracket / (xx ** 2.5 * (xx - 3))
    expect(rel(disk.dimensionlessFlux(xx), closed)).toBeLessThan(1e-9)
  }
})

test('Kerr flux integral equals the Page–Thorne closed form for several spins', () => {
  for (const chi of [0.1, 0.5, 0.9, 0.998]) {
    const disk = createNovikovThorneDisk({massKg: SOLAR, spin: chi, accretionRateKgS: 1e14})
    const xin = disk.iscoRadiusM / disk.gravitationalRadiusM
    for (const f of [1.001, 1.5, 3, 10, 100]) {
      const x = xin * f
      expect(rel(disk.dimensionlessFlux(x), pageThorneClosedFormFlux(chi, x))).toBeLessThan(2e-7)
    }
  }
})

test('energy balance: L_∞ = Ṁ c² (1 − E_isco) for prograde and retrograde disks; efficiencies match kerr.ts values', () => {
  for (const [chi, sense, eff] of [[0, 'prograde', 0.0572], [0.5, 'prograde', 0.0821], [0.9, 'prograde', 0.1558], [0.998, 'prograde', 0.3210], [0.9, 'retrograde', 0.0390], [1, 'retrograde', 0.0377]] as const) {
    const mdot = 2e15
    const disk = createNovikovThorneDisk({massKg: 5 * SOLAR, spin: chi, sense, accretionRateKgS: mdot})
    expect(Math.abs(disk.radiativeEfficiency - eff)).toBeLessThan(1e-4) // published four-digit values
    expect(rel(disk.radiativeEfficiency, kerrCharacteristicOrbits(5 * SOLAR, chi, sense).iscoBindingEnergyFraction)).toBeLessThan(1e-14)
    expect(rel(disk.luminosityW(), mdot * C * C * disk.radiativeEfficiency)).toBeLessThan(1e-8)
  }
  const disk = createNovikovThorneDisk({massKg: SOLAR, spin: 0.7, accretionRateKgS: 1e15})
  // a finite outer edge captures less, monotonically
  const half = disk.luminosityW(40 * disk.iscoRadiusM), full = disk.luminosityW()
  expect(half).toBeLessThan(full)
  expect(half).toBeGreaterThan(0.7 * full)
})

test('batch flux equals the scalar evaluation for unordered radii; temperature follows σ T⁴ = F', () => {
  const disk = createNovikovThorneDisk({massKg: 8 * SOLAR, spin: 0.6, accretionRateKgS: 3e15})
  const rg = disk.gravitationalRadiusM
  const radii = Float64Array.of(40 * rg, 3 * rg, disk.iscoRadiusM * 1.2, 9 * rg, 1e3 * rg, disk.iscoRadiusM * 1.0000001)
  const out = new Float64Array(radii.length)
  const before = radii.slice()
  disk.fluxInto(radii, out)
  expect(radii).toEqual(before) // source data not mutated or reordered
  radii.forEach((r, i) => expect(rel(out[i]! + 1e-300, disk.fluxWm2(r) + 1e-300)).toBeLessThan(1e-9))
  expect(out[1]).toBe(0)
  const r = 12 * rg
  expect(rel(STEFAN_BOLTZMANN_WM2K4 * disk.effectiveTemperatureK(r) ** 4, disk.fluxWm2(r))).toBeLessThan(1e-14)
  expect(() => createNovikovThorneDisk({massKg: SOLAR, spin: 1, accretionRateKgS: 1})).toThrow(RangeError)
  expect(() => createNovikovThorneDisk({massKg: SOLAR, spin: 0.5, accretionRateKgS: 0})).toThrow(RangeError)
  expect(() => disk.fluxWm2(-1)).toThrow(RangeError)
})

test('surface intensity: flux normalisation for any colour correction and limb law, g⁴ bolometric law through the solver', () => {
  const T = 3e6
  for (const f of [1, 1.7]) {
    // ∫ f⁻⁴ B_ν(fT) dν over the spectrum, then the hemispheric weight ∫ a(μ) 2π μ dμ = π for either law
    const spectral = integrateAdaptive(x => diskSurfaceIntensity(T, x * K * T * f / H, 1, {colorCorrection: f}) * K * T * f / H, 1e-9, 60, {relTol: 1e-12}).value
    for (const law of ['isotropic', 'electron-scattering'] as const) {
      const weight = integrateAdaptive(mu => 2 * Math.PI * mu * limbDarkeningFactor(law, mu), 0, 1).value
      expect(rel(weight, Math.PI)).toBeLessThan(1e-13)
      expect(rel(weight * spectral, STEFAN_BOLTZMANN_WM2K4 * T ** 4)).toBeLessThan(1e-8)
    }
  }
  expect(limbDarkeningFactor('electron-scattering', 1) / limbDarkeningFactor('electron-scattering', 0)).toBeCloseTo(3.06, 12)
  expect(() => limbDarkeningFactor('isotropic', 1.01)).toThrow(RangeError)
  // observed bolometric intensity from a surface seen with redshift g: ∫ I_obs dν_obs = g⁴ ∫ I_e dν_e
  const g = 0.55
  const emitter = diskSurfaceEmitter({effectiveTemperatureK: Float64Array.of(T), cosEmission: Float64Array.of(0.4), limbDarkening: 'electron-scattering', colorCorrection: 1.4})
  const nu = Float64Array.from({length: 4000}, (_, i) => (g * K * T / H) * 10 ** (-3 + 5 * (i + 0.5) / 4000))
  const out = new Float64Array(nu.length)
  integrateTransfer({nuObsHz: nu, rays: {rayOffsets: Uint32Array.of(0, 0), pathM: new Float64Array(0), redshift: new Float64Array(0)}, medium: thermalMedium({temperatureK: 0, absorption: 0}), surface: {emitter, redshift: Float64Array.of(g)}, out})
  let observed = 0, emitted = 0
  for (let i = 0; i < nu.length; i++) {
    const dlog = Math.LN10 * 5 / 4000
    observed += out[i]! * nu[i]! * dlog
    emitted += emitter.specificIntensity(0, nu[i]! / g) * (nu[i]! / g) * dlog
  }
  expect(rel(observed, g ** 4 * emitted)).toBeLessThan(1e-12)
  expect(diskSurfaceIntensity(0, 1e14, 0.5)).toBe(0)
})

test('disk surface seen through an absorbing atmosphere: end-to-end g, τ and surface term', () => {
  // Schwarzschild, observer edge-on-like b = 5 Rg, emitter at 10 Rg, thin hot atmosphere in front of the disk
  const chi = 0, x = 10, b = 5
  const g = diskRedshift(chi, x, 'prograde', b)
  const disk = createNovikovThorneDisk({massKg: SOLAR, spin: chi, accretionRateKgS: 1e15})
  const teff = disk.effectiveTemperatureK(x * disk.gravitationalRadiusM)
  const nu = 1e16
  const alpha = 2e-9, len = 1e5
  const tau = alpha * len
  const medium = thermalMedium({temperatureK: 2 * teff, absorption: alpha})
  const emitter = diskSurfaceEmitter({effectiveTemperatureK: Float64Array.of(teff), cosEmission: Float64Array.of(1)})
  const got = solve(rays([[len]], [[g]]), medium, nu, {surface: {emitter, redshift: Float64Array.of(g)}})[0]!
  const nuE = nu / g
  const expected = g ** 3 * (planckSpecificIntensity(nuE, teff) * Math.exp(-tau) + planckSpecificIntensity(nuE, 2 * teff) * (1 - Math.exp(-tau)))
  expect(rel(got, expected)).toBeLessThan(1e-14)
})
