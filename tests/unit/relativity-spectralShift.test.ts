import {describe, expect, test} from 'bun:test'
import {
  APERY_ZETA3,
  PLANCK_MEAN_ENERGY_KT,
  RADIATION_CONSTANT_JM3K4,
  SpectralShiftError,
  applyShiftChain,
  composeShiftChain,
  computeCosmologicalShift,
  computeDifferentialLapseShift,
  computeDopplerShift,
  computeLapseShift,
  computeRelativeDopplerShift,
  computeSpectralMoments,
  computeStationaryMetricShift,
  createSpectralGrid,
  estimateWindowTruncation,
  evaluateReconstruction,
  evolveCosmologicalSpectrum,
  evolveSpectralDrift,
  invertShiftChain,
  logFrequencyEdges,
  planckPhotonNumberFraction,
  projectPlanckSpectrum,
  reconstructSpectralProfile,
  remapDopplerSpectrum,
  remapGravitationalShift,
  remapMultigroupMoments,
  remapSpectralSpectrum,
  type SpectralShiftStage,
} from '../../src/physics/relativity/spectralShift'
import {relativisticDopplerFactor} from '../../src/physics/relativity/jetBeaming'
import {
  boyerLindquistMetric,
  createKerrFluidMetricSample,
  sphericalKerrSchildMetric,
} from '../../src/physics/relativity/kerrFluidMetric'
import {kerrRadiationConserved} from '../../src/physics/relativity/kerrRadiationFrame'
import {planckBandFraction, type RadiationBand} from '../../src/physics/relativity/radiationBands'
import {eulerianToComovingRadiation, m1PressureTensor} from '../../src/physics/relativity/radM1Closure'
import {constantOpacityModel} from '../../src/physics/relativity/radM1Source'
import type {RadM1Moments} from '../../src/physics/relativity/radM1Types'
import {schwarzschildField, schwarzschildScale} from '../../src/physics/relativity/schwarzschild'
import {createSpacetimeEvolution} from '../../src/physics/relativity/spacetime'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, redshiftFactor} from '../../src/physics/relativity/transfer'

// Independent high-order composite 8-point Gauss-Legendre quadrature for analytical reference integrals.
const GL8_X = [
  -0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498,
  0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363,
]
const GL8_W = [
  0.10122853629037626, 0.22238103445337447, 0.3137066458778873, 0.36268378337836198,
  0.36268378337836198, 0.3137066458778873, 0.22238103445337447, 0.10122853629037626,
]

function quadGL(fn: (x: number) => number, a: number, b: number, panels = 16): number {
  const h = (b - a) / panels
  let sum = 0
  for (let p = 0; p < panels; p++) {
    const mid = a + (p + 0.5) * h
    const half = 0.5 * h
    for (let q = 0; q < 8; q++) sum += GL8_W[q]! * fn(mid + half * GL8_X[q]!)
  }
  return 0.5 * h * sum
}

/** Build a smoothly non-uniform positive frequency grid on [minHz, maxHz]. */
function nonUniformEdges(minHz: number, maxHz: number, count: number): Float64Array {
  const uMin = Math.log(minHz)
  const uMax = Math.log(maxHz)
  const edges = new Float64Array(count + 1)
  for (let i = 0; i <= count; i++) {
    const t = i / count
    const warped = t + 0.12 * Math.sin(2 * Math.PI * t) / (2 * Math.PI)
    edges[i] = Math.exp(uMin + warped * (uMax - uMin))
  }
  edges[0] = minHz
  edges[count] = maxHz
  return edges
}

// ===========================================================================
// Capability 1: Conservative Log-Frequency Finite-Volume Remap
// ===========================================================================
describe('Capability 1: Conservative log-frequency finite-volume remap', () => {
  test('unresolved peaks at either edge retain the supplied moments across a grid split', () => {
    const sourceGrid = createSpectralGrid([1e12, 2e12])
    const targetGrid = createSpectralGrid([1e12, 1.5e12, 2e12])
    for (const nu of [1e12, 1.01e12, 1.99e12, 2e12]) {
      const energy = 3 * PLANCK_CONSTANT_JS * nu
      const result = remapSpectralSpectrum({
        sourceGrid, targetGrid, shiftFactor: 1, conserve: 'dual-moment',
        bandPhotonNumbers: new Float64Array([3]), bandEnergies: new Float64Array([energy]),
      })
      const index = nu < 1.5e12 ? 0 : 1
      expect(result.bandPhotonNumbers[index]).toBe(3)
      expect(result.bandEnergies[index]).toBe(energy)
      expect(result.bandPhotonNumbers[1 - index]).toBe(0)
      expect(result.budget.before.totalEnergy).toBe(energy)
    }
  })

  test('g = 1 identity, immutability, multi-bin Courant shifts, and cross-grid conservative regridding', () => {
    const grid = createSpectralGrid(nonUniformEdges(1e11, 1e17, 40))
    const u0 = Math.log(1e14)
    const sigma = 0.8
    const gauss = (u: number) => Math.exp(-0.5 * ((u - u0) / sigma) ** 2)

    const initialE = new Float64Array(grid.count)
    for (let i = 0; i < grid.count; i++) {
      initialE[i] = quadGL(gauss, grid.logEdges[i]!, grid.logEdges[i + 1]!, 8)
    }
    const snapshot = initialE.slice()

    // Exact g = 1 identity on non-uniform grid
    const id = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: 1,
      bandEnergies: initialE,
      reconstruction: 'ppm',
    })
    expect(initialE).toEqual(snapshot) // caller input preserved
    for (let i = 0; i < grid.count; i++) {
      expect(Math.abs(id.bandEnergies[i]! - initialE[i]!)).toBeLessThan(1e-14)
    }
    expect(id.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(id.budget.relativeNumberResidual).toBeLessThan(1e-14)

    // Large multi-bin blueshift (Courant ~ +7.3 bins) and redshift (Courant ~ -9.6 bins)
    for (const shiftFactor of [12.4, 0.041]) {
      const res = remapSpectralSpectrum({
        sourceGrid: grid,
        shiftFactor,
        bandEnergies: initialE,
        reconstruction: 'ppm',
      })
      const logG = Math.log(shiftFactor)
      let l1Err = 0
      let refL1 = 0
      for (let j = 0; j < grid.count; j++) {
        expect(res.bandEnergies[j]!).toBeGreaterThanOrEqual(0)
        expect(res.bandPhotonNumbers[j]!).toBeGreaterThanOrEqual(0)
        const exact = shiftFactor * quadGL((u) => gauss(u - logG), grid.logEdges[j]!, grid.logEdges[j + 1]!, 8)
        l1Err += Math.abs(res.bandEnergies[j]! - exact)
        refL1 += exact
      }
      expect(l1Err / refL1).toBeLessThan(3e-3)
      expect(res.budget.relativeEnergyResidual).toBeLessThan(1e-14)
      expect(res.budget.relativeNumberResidual).toBeLessThan(1e-14)
    }

    // Cross-grid regridding (13 non-uniform source bins -> 37 log-uniform target bins) with shift g = 1.73
    const coarse = createSpectralGrid(nonUniformEdges(1e11, 1e17, 13))
    const fine = createSpectralGrid(logFrequencyEdges(1e11, 1e17, 37))
    const coarseE = new Float64Array(coarse.count)
    for (let i = 0; i < coarse.count; i++) {
      coarseE[i] = quadGL(gauss, coarse.logEdges[i]!, coarse.logEdges[i + 1]!, 8)
    }
    const regrid = remapSpectralSpectrum({
      sourceGrid: coarse,
      targetGrid: fine,
      shiftFactor: 1.73,
      bandEnergies: coarseE,
      reconstruction: 'plm-mc',
    })
    expect(regrid.grid.count).toBe(37)
    expect(regrid.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(regrid.budget.relativeNumberResidual).toBeLessThan(1e-14)
    expect(regrid.budget.after.totalEnergy + regrid.budget.highEdge.escapedEnergy).toBeCloseTo(
      1.73 * regrid.budget.before.totalEnergy,
      12,
    )
  })

  test('photon-number mode and dual-moment mode conserve both N and E simultaneously to machine precision', () => {
    // Active Planck window [1e12, 3e15] Hz at T = 1e4 K (> 99.999% of bolometric energy, resolved bins)
    const grid = createSpectralGrid(logFrequencyEdges(1e12, 3e15, 48))
    const bb = projectPlanckSpectrum(grid, 1e4)

    // Photon-number primary mode
    const numMode = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: 0.65,
      conserve: 'photon-number',
      bandPhotonNumbers: bb.bandPhotonNumbers,
      reconstruction: 'ppm',
    })
    expect(numMode.budget.relativeNumberResidual).toBeLessThan(1e-14)
    expect(numMode.budget.relativeEnergyResidual).toBeLessThan(1e-14)

    // Dual-moment mode matches BOTH input bandPhotonNumbers and input bandEnergies simultaneously
    const dualId = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: 1,
      conserve: 'dual-moment',
      bandEnergies: bb.bandEnergies,
      bandPhotonNumbers: bb.bandPhotonNumbers,
    })
    for (let i = 0; i < grid.count; i++) {
      expect(Math.abs(dualId.bandEnergies[i]! - bb.bandEnergies[i]!) / Math.max(bb.bandEnergies[i]!, 1e-300)).toBeLessThan(1e-13)
      expect(
        Math.abs(dualId.bandPhotonNumbers[i]! - bb.bandPhotonNumbers[i]!) / Math.max(bb.bandPhotonNumbers[i]!, 1e-300),
      ).toBeLessThan(1e-13)
    }

    const dualShift = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: 1.4,
      conserve: 'dual-moment',
      bandEnergies: bb.bandEnergies,
      bandPhotonNumbers: bb.bandPhotonNumbers,
    })
    expect(dualShift.budget.relativeNumberResidual).toBeLessThan(1e-14)
    expect(dualShift.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(dualShift.budget.before.totalEnergy).toBeCloseTo(
      bb.bandEnergies.reduce((s, v) => s + v, 0),
      12,
    )

    // Reject physically impossible (N, E) outside [h nu_lo N, h nu_hi N]
    const badE = bb.bandEnergies.slice()
    badE[5] = bb.bandPhotonNumbers[5]! * PLANCK_CONSTANT_JS * grid.edgesHz[6]! * 2
    expect(() =>
      remapSpectralSpectrum({
        sourceGrid: grid,
        shiftFactor: 1.1,
        conserve: 'dual-moment',
        bandEnergies: badE,
        bandPhotonNumbers: bb.bandPhotonNumbers,
      }),
    ).toThrow(SpectralShiftError)
  })
})

// ===========================================================================
// Capability 2: High-Order Slope-Limited & Positivity-Preserving Reconstruction
// ===========================================================================
describe('Capability 2: High-order slope-limited & positivity-preserving reconstruction', () => {
  test('measured grid-refinement convergence orders: PCM ~ 1, PLM ~ 2, PPM ~ 3 on uniform and non-uniform grids', () => {
    const u0 = Math.log(1e14)
    const sigma = 1.1
    const profile = (u: number) => Math.exp(-0.5 * ((u - u0) / sigma) ** 2)

    const measureL1 = (
      method: 'pcm' | 'plm-minmod' | 'plm-mc' | 'ppm',
      count: number,
      nonUniform: boolean,
    ): number => {
      const edges = nonUniform ? nonUniformEdges(1e11, 1e17, count) : logFrequencyEdges(1e11, 1e17, count)
      const grid = createSpectralGrid(edges)
      const energies = new Float64Array(count)
      for (let i = 0; i < count; i++) energies[i] = quadGL(profile, grid.logEdges[i]!, grid.logEdges[i + 1]!, 8)
      // Fixed fractional shift (not aligned with any grid cell)
      const g = Math.exp(0.1137)
      const logG = Math.log(g)
      const res = remapSpectralSpectrum({
        sourceGrid: grid,
        shiftFactor: g,
        bandEnergies: energies,
        reconstruction: method,
      })
      let err = 0
      for (let j = 0; j < count; j++) {
        const exact = g * quadGL((u) => profile(u - logG), grid.logEdges[j]!, grid.logEdges[j + 1]!, 8)
        err += Math.abs(res.bandEnergies[j]! - exact)
      }
      return err
    }

    for (const nonUniform of [false, true]) {
      const pcm32 = measureL1('pcm', 32, nonUniform)
      const pcm64 = measureL1('pcm', 64, nonUniform)
      const plmMin32 = measureL1('plm-minmod', 32, nonUniform)
      const plmMin64 = measureL1('plm-minmod', 64, nonUniform)
      const plmMc32 = measureL1('plm-mc', 32, nonUniform)
      const plmMc64 = measureL1('plm-mc', 64, nonUniform)
      const ppm32 = measureL1('ppm', 32, nonUniform)
      const ppm64 = measureL1('ppm', 64, nonUniform)

      const orderPcm = Math.log2(pcm32 / pcm64)
      const orderMin = Math.log2(plmMin32 / plmMin64)
      const orderMc = Math.log2(plmMc32 / plmMc64)
      const orderPpm = Math.log2(ppm32 / ppm64)

      expect(orderPcm).toBeGreaterThan(0.85)
      expect(orderMin).toBeGreaterThan(1.75)
      expect(orderMc).toBeGreaterThan(1.85)
      expect(orderPpm).toBeGreaterThan(2.6)
      // Strict accuracy hierarchy at N = 64
      expect(ppm64).toBeLessThan(plmMc64)
      expect(plmMc64).toBeLessThan(plmMin64)
      expect(plmMin64).toBeLessThan(pcm64)
    }
  })

  test('non-oscillatory positivity preservation on a sharp discontinuous top-hat boxcar spectrum', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e10, 1e16, 48))
    const avg = new Float64Array(grid.count)
    for (let i = 16; i < 32; i++) avg[i] = 5.0
    const energies = Float64Array.from(avg, (v, i) => v * grid.logWidths[i]!)

    for (const method of ['pcm', 'plm-minmod', 'plm-mc', 'ppm'] as const) {
      const rec = reconstructSpectralProfile(grid, avg, method)
      for (let i = 0; i < grid.count; i++) {
        // Sample 5 sub-cell points
        for (const xi of [0, 0.25, 0.5, 0.75, 1]) {
          const nu = grid.edgesHz[i]! * Math.exp(xi * grid.logWidths[i]!)
          const val = evaluateReconstruction(rec, nu)
          expect(val).toBeGreaterThanOrEqual(0)
          expect(val).toBeLessThanOrEqual(5.0 + 1e-12)
        }
      }
      const shifted = remapSpectralSpectrum({
        sourceGrid: grid,
        shiftFactor: Math.exp(0.43 * grid.logWidths[0]!),
        bandEnergies: energies,
        reconstruction: method,
      })
      const g = shifted.budget.shiftFactor
      for (let j = 0; j < grid.count; j++) {
        const density = shifted.bandEnergies[j]! / grid.logWidths[j]!
        expect(density).toBeGreaterThanOrEqual(0)
        expect(density).toBeLessThanOrEqual(5.0 * g + 1e-12)
      }
    }
  })
})

// ===========================================================================
// Capability 3: Relativistic Doppler Shift & M1 Angular Broadening
// ===========================================================================
describe('Capability 3: Relativistic Doppler shift & Levermore M1 angular broadening', () => {
  test('beam Doppler shift matches jetBeaming and transfer.redshiftFactor up to ultra-relativistic W = 1000', () => {
    for (const lorentz of [1.25, 10, 1000]) {
      const beta = Math.sqrt((lorentz - 1) * (lorentz + 1)) / lorentz
      for (const theta of [0, 0.001, 0.5, Math.PI / 2, Math.PI]) {
        const ray = {nx: Math.cos(theta), ny: Math.sin(theta), nz: 0}
        const fwd = computeDopplerShift({vx: beta, vy: 0, vz: 0}, ray, 'eulerian-to-comoving')
        // Compare against jetBeaming's relativisticDopplerFactor using the same binary64 β input
        const deltaJet = relativisticDopplerFactor({beta}, theta)
        expect(Math.abs(fwd.shiftFactor * deltaJet - 1)).toBeLessThan(1e-12)

        // Compare against transfer.ts covariant redshiftFactor (direct dot product loses ~log10(W²) digits near θ=0):
        const wBeta = 1 / Math.sqrt((1 - beta) * (1 + beta))
        const gCov = redshiftFactor([-1, Math.cos(theta), Math.sin(theta), 0], [1, 0, 0, 0], [wBeta, wBeta * beta, 0, 0])
        expect(Math.abs(fwd.shiftFactor / gCov - 1)).toBeLessThan(lorentz > 100 ? 1e-10 : 1e-13)

        // Exact round-trip inverse using aberrated destinationDirection
        const inv = computeDopplerShift({vx: beta, vy: 0, vz: 0}, fwd.destinationDirection, 'comoving-to-eulerian')
        expect(Math.abs(fwd.shiftFactor * inv.shiftFactor - 1)).toBeLessThan(1e-12)
        expect(inv.destinationDirection.nx).toBeCloseTo(ray.nx, 9)
        expect(inv.destinationDirection.ny).toBeCloseTo(ray.ny, 9)
      }
    }

    // Collinear two-velocity relative Doppler shift matches Einstein velocity addition
    const v0 = 0.4
    const v1 = 0.8
    const vRel = (v1 - v0) / (1 - v0 * v1)
    const exactRel = Math.sqrt((1 - vRel) / (1 + vRel))
    const gRel = computeRelativeDopplerShift({vx: v0, vy: 0, vz: 0}, {vx: v1, vy: 0, vz: 0}, {nx: 1, ny: 0, nz: 0})
    expect(gRel).toBeCloseTo(exactRel, 14)
  })

  test('isotropic narrow line undergoes exact analytical relativistic Doppler broadening over [W(1-β), W(1+β)]', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e13, 1e16, 240))
    const lineBin = 120
    const nu0 = grid.logMeanHz[lineBin]!
    const energies = new Float64Array(grid.count)
    energies[lineBin] = 1.0

    const beta = 0.6
    const W = 1.25
    const res = remapDopplerSpectrum({
      sourceGrid: grid,
      velocity: {vx: beta, vy: 0, vz: 0},
      angularModel: 'm1-angle-averaged',
      polarNodes: 256,
      bandEnergies: energies,
      reconstruction: 'pcm',
    })

    // Exact covariant boosts for isotropic radiation: N'/N = W, E'/E = W²(1 + β²/3)
    expect(res.numberBoost).toBeCloseTo(W, 14)
    expect(res.energyBoost).toBeCloseTo(W * W * (1 + (beta * beta) / 3), 14)
    expect(res.budget.relativeNumberResidual).toBeLessThan(1e-14)
    expect(res.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(res.minShiftFactor).toBeGreaterThanOrEqual(W * (1 - beta))
    expect(res.maxShiftFactor).toBeLessThanOrEqual(W * (1 + beta))

    // Exact analytical Doppler-broadened energy spectrum of a narrow line at ν0:
    //   E'(ν') = (E0 / (2 W β ν0³)) · (ν')²   for ν' ∈ [W(1-β)ν0, W(1+β)ν0], 0 outside.
    const loCheck = 0.56 * nu0
    const hiCheck = 1.85 * nu0
    let l1Err = 0
    let l1Ref = 0
    for (let j = 0; j < grid.count; j++) {
      const a = grid.edgesHz[j]!
      const b = grid.edgesHz[j + 1]!
      if (a >= loCheck && b <= hiCheck) {
        const analyticBinE = ((b ** 3 - a ** 3) / 3) / (2 * W * beta * nu0 ** 3)
        l1Err += Math.abs(res.bandEnergies[j]! - analyticBinE)
        l1Ref += analyticBinE
      }
      // Outside [W(1-β)ν_lo, W(1+β)ν_hi] must be identically zero
      if (b < W * (1 - beta) * grid.edgesHz[lineBin]! || a > W * (1 + beta) * grid.edgesHz[lineBin + 1]!) {
        expect(res.bandEnergies[j]!).toBe(0)
      }
    }
    expect(l1Err / l1Ref).toBeLessThan(0.005)
  })

  test('anisotropic 3D Levermore M1 Doppler remap matches eulerianToComovingRadiation energy boost exactly', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e12, 1e17, 48))
    const bb = projectPlanckSpectrum(grid, 1e4)
    const rf = {fx: 0.45, fy: 0.25, fz: -0.15}
    const vel = {vx: 0.35, vy: -0.2, vz: 0.3}
    const exactBoost = eulerianToComovingRadiation({E: 1, fx: rf.fx, fy: rf.fy, fz: rf.fz}, vel, 'levermore')

    const res = remapDopplerSpectrum({
      sourceGrid: grid,
      velocity: vel,
      reducedFlux: rf,
      angularModel: 'm1-angle-averaged',
      polarNodes: 20,
      azimuthalNodes: 10,
      bandEnergies: bb.bandEnergies,
    })
    expect(res.energyBoost).toBeCloseTo(exactBoost.moments.E, 13)
    expect(res.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(res.budget.relativeNumberResidual).toBeLessThan(1e-14)
  })
})

// ===========================================================================
// Capability 4: Gravitational Lapse & Stationary-Metric Redshift
// ===========================================================================
describe('Capability 4: Gravitational lapse & stationary-metric (Kerr-Schild) redshift', () => {
  test('Schwarzschild lapse shift matches schwarzschildField and conserves Killing energy α E', () => {
    const massKg = 1.989e31
    const scale = schwarzschildScale(massKg)
    const f0 = schwarzschildField(massKg, 6 * scale.lengthM)
    const f1 = schwarzschildField(massKg, 20 * scale.lengthM)

    const lapseShift = computeLapseShift(f0.lapse, f1.lapse)
    const exactG = Math.sqrt((1 - 2 / 6) / (1 - 2 / 20))
    expect(lapseShift.shiftFactor).toBeCloseTo(exactG, 15)
    expect(lapseShift.gravitationalRedshift).toBeCloseTo(1 / exactG - 1, 15)

    // Differential lapse integration converges to exact finite lapse ratio as O(1/K²) with midpoint rule
    const integrateDiff = (steps: number): number => {
      const dr = (12 - 6) / steps
      let logG = 0
      for (let k = 0; k < steps; k++) {
        const r = 6 + (k + 0.5) * dr
        const alpha = Math.sqrt(1 - 2 / r)
        const dAlphaDr = 1 / (r * r * alpha)
        logG += Math.log(computeDifferentialLapseShift(alpha, [dAlphaDr, 0, 0], [dr, 0, 0]).shiftFactor)
      }
      return Math.exp(logG)
    }
    const exactClimb = Math.sqrt((1 - 2 / 6) / (1 - 2 / 12))
    const err8 = Math.abs(integrateDiff(8) - exactClimb)
    const err32 = Math.abs(integrateDiff(32) - exactClimb)
    expect(err32).toBeLessThan(3e-5)
    expect(err8 / err32).toBeGreaterThan(14) // midpoint rule is O(1/K²)

    // Remapping a Planck spectrum out of the potential well conserves Killing energy α E
    const grid = createSpectralGrid(logFrequencyEdges(1e11, 1e18, 80))
    const bb = projectPlanckSpectrum(grid, 2e4)
    const remapped = remapGravitationalShift({
      sourceGrid: grid,
      lapse: {sourceLapse: f0.lapse, destinationLapse: f1.lapse},
      bandEnergies: bb.bandEnergies,
      reconstruction: 'ppm',
    })
    expect(remapped.gravitationalWorkEnergy).toBeLessThan(0)
    expect(remapped.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    const killingBefore = f0.lapse * remapped.budget.before.totalEnergy
    const killingAfter =
      f1.lapse * (remapped.budget.after.totalEnergy + remapped.budget.lowEdge.escapedEnergy)
    expect(killingAfter).toBeCloseTo(killingBefore, 12)
  })

  test('stationary spinning Kerr-Schild metric shift matches kerrRadiationConserved Killing ratio & rejects ergosphere', () => {
    const kerr = sphericalKerrSchildMetric(1, 0.9)
    const mInner = createKerrFluidMetricSample()
    const mOuter = createKerrFluidMetricSample()
    kerr.sample(4, Math.PI / 2, 0, mInner)
    kerr.sample(40, Math.PI / 2, 0, mOuter)

    const radialOut = {nx: 1, ny: 0, nz: 0}
    const radialIn = {nx: -1, ny: 0, nz: 0}
    const prograde = {nx: 0, ny: 0, nz: 1}
    const retrograde = {nx: 0, ny: 0, nz: -1}

    const gRad = computeStationaryMetricShift(mInner, mOuter, radialOut)
    // Independent check via kerrRadiationConserved: eK / E = α − β̂ · n̂
    const cInner = kerrRadiationConserved({E: 1, fx: 1, fy: 0, fz: 0}, mInner)
    const cOuter = kerrRadiationConserved({E: 1, fx: 1, fy: 0, fz: 0}, mOuter)
    expect(gRad.shiftFactor).toBeCloseTo(cInner.eK / cOuter.eK, 14)

    // In spherical Kerr-Schild, radial shift β^r > 0 creates outward vs inward asymmetry:
    const gRadIn = computeStationaryMetricShift(mInner, mOuter, radialIn)
    expect(Math.abs(gRad.shiftFactor - gRadIn.shiftFactor)).toBeGreaterThan(0.1)

    // In Boyer-Lindquist coordinates, azimuthal frame-dragging β^φ ≠ 0 creates prograde vs retrograde asymmetry:
    const bl = boyerLindquistMetric(1, 0.9)
    const blInner = createKerrFluidMetricSample()
    const blOuter = createKerrFluidMetricSample()
    bl.sample(4, Math.PI / 2, 0, blInner)
    bl.sample(40, Math.PI / 2, 0, blOuter)
    const gPro = computeStationaryMetricShift(blInner, blOuter, prograde)
    const gRet = computeStationaryMetricShift(blInner, blOuter, retrograde)
    expect(Math.abs(gPro.shiftFactor - gRet.shiftFactor)).toBeGreaterThan(0.1)

    // Ergosphere test (r = 1.6M on equator for a = 0.9, where outer horizon r_+ ≈ 1.436M, ergosphere r_ergo = 2M):
    // A negative-Killing-energy trajectory has α − β̂ · n̂ ≤ 0 and must throw SpectralShiftError('ergosphere-sign-flip').
    const mErgo = createKerrFluidMetricSample()
    kerr.sample(1.6, Math.PI / 2, 0, mErgo)
    // Direction aligned with +β̂ maximizes β̂·n̂ > α inside ergosphere
    const [bx, by, bz] = [mErgo.beta1, mErgo.beta2, mErgo.beta3]
    const badDir = {nx: bx, ny: by, nz: bz}
    let caught: unknown
    try {
      computeStationaryMetricShift(mErgo, mOuter, badDir)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SpectralShiftError)
    expect((caught as SpectralShiftError).code).toBe('ergosphere-sign-flip')
  })
})

// ===========================================================================
// Capability 5: Cosmological FLRW Spectral Evolution
// ===========================================================================
describe('Capability 5: Cosmological FLRW spectral evolution', () => {
  test('Planck blackbody preserves thermal shape with T1 = (a0/a1) T0, N_phys ∝ a⁻³, E_phys ∝ a⁻⁴', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e10, 1e17, 120))
    const T0 = 3000
    const bb0 = projectPlanckSpectrum(grid, T0)

    const evo = evolveCosmologicalSpectrum({
      sourceGrid: grid,
      redshifts: [9, 0], // a0 = 0.1 -> a1 = 1.0, g = 0.1
      frame: 'physical',
      bandEnergies: bb0.bandEnergies,
      bandPhotonNumbers: bb0.bandPhotonNumbers,
      conserve: 'dual-moment',
      boundaries: {
        low: {kind: 'outflow'},
        high: {kind: 'extrapolate-tail', tail: {kind: 'planck', temperatureK: T0}},
      },
    })

    expect(evo.shift.shiftFactor).toBeCloseTo(0.1, 15)
    expect(evo.shift.physicalNumberFactor).toBeCloseTo(1e-3, 15)
    expect(evo.shift.physicalEnergyFactor).toBeCloseTo(1e-4, 15)
    expect(evo.budget.relativeNumberResidual).toBeLessThan(1e-14)
    expect(evo.budget.relativeEnergyResidual).toBeLessThan(1e-14)

    // Compare directly against exact analytic Planck blackbody at T1 = 300 K
    const bb1 = projectPlanckSpectrum(grid, 300)
    let l1Err = 0
    let l1Ref = 0
    for (let i = 0; i < grid.count; i++) {
      l1Err += Math.abs(evo.bandEnergies[i]! - bb1.bandEnergies[i]!)
      l1Ref += bb1.bandEnergies[i]!
    }
    expect(l1Err / l1Ref).toBeLessThan(5e-4)
    expect(evo.budget.after.effectiveTemperatureK).toBeCloseTo(300, 0)
    expect(evo.conformalEnergyAfter).toBeCloseTo(evo.conformalEnergyBefore, 3)
    expect(evo.comovingAdiabaticWork).toBeGreaterThan(0)
  })

  test('couples directly to Orbcraft BSSN flat-FLRW conformal factor W = 1/a in both physical and comoving frames', () => {
    const H0 = 0.1
    const density = (3 * H0 * H0) / (8 * Math.PI)
    const sim = createSpacetimeEvolution({
      grid: {nx: 8, halfExtent: 8},
      initialData: {kind: 'flat-flrw', dust: 0, radiation: density},
    })
    const wTrace: number[] = [sim.field('W')[0]!]
    for (let n = 0; n < 5; n++) {
      sim.step(0.2)
      wTrace.push(sim.field('W')[0]!)
    }
    const grid = createSpectralGrid(logFrequencyEdges(1e11, 3e15, 64))
    const bb = projectPlanckSpectrum(grid, 1e4)

    const phys = evolveCosmologicalSpectrum({
      sourceGrid: grid,
      conformalW: wTrace,
      frame: 'physical',
      conserve: 'dual-moment',
      bandEnergies: bb.bandEnergies,
      bandPhotonNumbers: bb.bandPhotonNumbers,
    })
    const comov = evolveCosmologicalSpectrum({
      sourceGrid: grid,
      conformalW: wTrace,
      frame: 'comoving',
      conserve: 'dual-moment',
      bandEnergies: bb.bandEnergies,
      bandPhotonNumbers: bb.bandPhotonNumbers,
    })

    const expectedG = wTrace[wTrace.length - 1]! / wTrace[0]! // (1/a1) / (1/a0) = a0/a1
    expect(phys.shift.shiftFactor).toBeCloseTo(expectedG, 14)
    expect(phys.stepBudgets.length).toBe(5)
    expect(phys.budget.relativeEnergyResidual).toBeLessThan(1e-13)
    expect(phys.budget.relativeNumberResidual).toBeLessThan(1e-13)
    expect(comov.budget.relativeEnergyResidual).toBeLessThan(1e-13)
    expect(comov.budget.relativeNumberResidual).toBeLessThan(1e-13)
    // Comoving frame equals physical frame * (a_final / a_0)^3 = physical / g^3
    expect(comov.budget.after.totalEnergy / phys.budget.after.totalEnergy).toBeCloseTo(expectedG ** -3, 12)
  })
})

// ===========================================================================
// Capability 6: Dual Photon-Number & Radiation-Energy Conservation Budgeting
// ===========================================================================
describe('Capability 6: Dual photon-number & radiation-energy conservation budgeting', () => {
  test('planckPhotonNumberFraction matches independent composite Gauss-Legendre quadrature to 1e-14', () => {
    const nuScale = BOLTZMANN_CONSTANT_JK / PLANCK_CONSTANT_JS // x = 1 at T = 1 K
    const boseN = (x: number) => (x === 0 ? 0 : (x * x) / Math.expm1(x))

    for (const [a, b] of [
      [0, 0.5],
      [0, 1],
      [0.5, 2.5],
      [1, 5],
      [5, 12],
      [2.0, 2.0004], // narrow band branch
    ] as const) {
      const ref = quadGL(boseN, a, b, 64) / (2 * APERY_ZETA3)
      const got = planckPhotonNumberFraction(a * nuScale, b * nuScale, 1)
      expect(Math.abs(got - ref)).toBeLessThan(1e-14)
    }
    expect(planckPhotonNumberFraction(0, Infinity, 5000)).toBe(1)
    expect(planckPhotonNumberFraction(0, 3 * nuScale, 1) + planckPhotonNumberFraction(3 * nuScale, Infinity, 1)).toBeCloseTo(
      1,
      14,
    )

    // Exact Planck mean photon energy ⟨hν⟩ = 2.7011780329... k_B T
    const wide = createSpectralGrid(logFrequencyEdges(1e10, 1e18, 96))
    const T = 5772
    const proj = projectPlanckSpectrum(wide, T)
    const summary = computeSpectralMoments(proj.bandEnergies, proj.bandPhotonNumbers)
    expect(summary.meanPhotonEnergy / (BOLTZMANN_CONSTANT_JK * T)).toBeCloseTo(PLANCK_MEAN_ENERGY_KT, 6)
    expect(summary.effectiveTemperatureK).toBeCloseTo(T, 3)
  })

  test('budget exactly decomposes energy change into shift work, volume dilation, and boundary fluxes', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e12, 1e16, 40))
    const bb = projectPlanckSpectrum(grid, 1e4)
    const g = 0.72
    const vN = 0.45
    const res = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: g,
      numberDilation: vN,
      bandEnergies: bb.bandEnergies,
      reconstruction: 'plm-mc',
    })
    const b = res.budget
    expect(b.energyDilation).toBeCloseTo(g * vN, 15)
    expect(b.dilationEnergy).toBeCloseTo((vN - 1) * b.before.totalEnergy, 15)
    expect(b.shiftWorkEnergy).toBeCloseTo((g - 1) * vN * b.before.totalEnergy, 15)
    // Exact closed energy identity: E_after + E_esc - E_in = E_before + dilation + shiftWork
    const lhs = b.after.totalEnergy + b.lowEdge.escapedEnergy + b.highEdge.escapedEnergy - b.lowEdge.inflowEnergy - b.highEdge.inflowEnergy
    const rhs = b.before.totalEnergy + b.dilationEnergy + b.shiftWorkEnergy
    expect(Math.abs(lhs - rhs) / rhs).toBeLessThan(1e-14)
    expect(b.relativeNumberResidual).toBeLessThan(1e-14)
    expect(b.relativeEnergyResidual).toBeLessThan(1e-14)
  })
})

// ===========================================================================
// Capability 7: Finite Frequency-Window Boundary Conditions & Leakage Accounting
// ===========================================================================
describe('Capability 7: Finite frequency-window boundary conditions & leakage accounting', () => {
  test('outflow, clamp, and analytic Planck/power-law tail inflow close budgets and match analytical truncation', () => {
    // Deliberately tight window around a 1e4 K Planck peak (~5.9e14 Hz) so strong shifts cross both edges
    const loHz = 1e14
    const hiHz = 2e15
    const T = 1e4
    const grid = createSpectralGrid(logFrequencyEdges(loHz, hiHz, 48))
    const bb = projectPlanckSpectrum(grid, T)

    // 1. Outflow under strong redshift g = 0.35: escapedLow matches analytical truncation difference
    const gRed = 0.35
    const trunc = estimateWindowTruncation(loHz, hiHz, T, gRed)
    const outflow = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: gRed,
      bandEnergies: bb.bandEnergies,
      reconstruction: 'ppm',
      boundaries: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    })
    // Analytic fraction of initial in-window photons that fall below loHz is [loHz, loHz/gRed]
    const exactEscapedFrac = planckBandFraction(loHz, loHz / gRed, T) / planckBandFraction(loHz, hiHz, T)
    const gotEscapedFrac = outflow.budget.lowEdge.escapedEnergy / (gRed * outflow.budget.before.totalEnergy)
    expect(Math.abs(gotEscapedFrac - exactEscapedFrac)).toBeLessThan(2e-4)
    expect(trunc.afterLowTailEnergyFraction).toBeGreaterThan(trunc.beforeLowTailEnergyFraction)
    expect(outflow.budget.relativeEnergyResidual).toBeLessThan(1e-14)

    // 2. Clamp boundary retains 100% of photons inside the window with explicit clampedLow tracking
    const clamped = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: gRed,
      bandEnergies: bb.bandEnergies,
      reconstruction: 'ppm',
      boundaries: {low: {kind: 'clamp'}, high: {kind: 'clamp'}},
    })
    expect(clamped.budget.lowEdge.escapedEnergy).toBe(0)
    expect(clamped.budget.lowEdge.clampedEnergy).toBeCloseTo(outflow.budget.lowEdge.escapedEnergy, 13)
    expect(clamped.budget.after.totalEnergy).toBeCloseTo(gRed * clamped.budget.before.totalEnergy, 13)
    expect(clamped.budget.relativeNumberResidual).toBeLessThan(1e-14)

    // 3. Analytic Planck tail inflow on upper edge eliminates high-frequency missing-tail truncation under redshift
    const withTail = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: gRed,
      bandEnergies: bb.bandEnergies,
      reconstruction: 'ppm',
      boundaries: {
        low: {kind: 'outflow'},
        high: {kind: 'extrapolate-tail', tail: {kind: 'planck', temperatureK: T}},
      },
    })
    expect(withTail.budget.highEdge.inflowEnergy).toBeGreaterThan(0)
    expect(withTail.budget.highEdge.inflowNumber).toBeGreaterThan(0)
    expect(withTail.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    expect(withTail.budget.relativeNumberResidual).toBeLessThan(1e-14)
    // Exact shifted Planck at T' = gRed * T under pure shift (numberDilation = 1, so E' = g E = g^-3 * a_R (gT)^4):
    const exactShifted = projectPlanckSpectrum(grid, T * gRed, RADIATION_CONSTANT_JM3K4 / gRed ** 3)
    const upperBin = grid.count - 1
    expect(outflow.bandEnergies[upperBin]!).toBe(0)
    expect(
      Math.abs(withTail.bandEnergies[upperBin]! - exactShifted.bandEnergies[upperBin]!) /
        exactShifted.bandEnergies[upperBin]!,
    ).toBeLessThan(1e-12)

    // 4. Power-law Rayleigh-Jeans tail (E_ν ∝ ν², spectralIndex = 2) under blueshift g = 3.0 reproduces exact power law!
    const plGrid = createSpectralGrid(logFrequencyEdges(1e10, 1e12, 32))
    const p = 2 // E_ν = ν^2 => Ẽ(u) = ν E_ν = ν^3 => ∫ E_ν dν = (ν_hi^3 - ν_lo^3) / 3
    const plE = new Float64Array(plGrid.count)
    for (let i = 0; i < plGrid.count; i++) {
      plE[i] = (plGrid.edgesHz[i + 1]! ** 3 - plGrid.edgesHz[i]! ** 3) / 3
    }
    const gBlue = 3.0
    const plRes = remapSpectralSpectrum({
      sourceGrid: plGrid,
      shiftFactor: gBlue,
      bandEnergies: plE,
      reconstruction: 'ppm',
      boundaries: {
        low: {kind: 'extrapolate-tail', tail: {kind: 'power-law', spectralIndex: p, edgeDensity: plGrid.edgesHz[0]! ** 3}},
        high: {kind: 'outflow'},
      },
    })
    // Under shift g, E'_ν'(ν') dν' = g E_ν(ν'/g) d(ν'/g) = g^(1 - (p + 1)) (ν')^p dν' = g^(-p) (ν')^p dν'
    const expectedFactor = gBlue ** -p
    for (let j = 0; j < 6; j++) {
      expect(plRes.bandEnergies[j]! / plE[j]!).toBeCloseTo(expectedFactor, 12)
    }
    expect(plRes.budget.relativeEnergyResidual).toBeLessThan(1e-14)
  })
})

// ===========================================================================
// Capability 8: Realizability-Preserving Multigroup M1 Moment Remap
// ===========================================================================
describe('Capability 8: Realizability-preserving multigroup M1 moment remap', () => {
  test('adversarial alternating near-luminal opposing beams remain strictly realizable across all schemes', () => {
    const grid = createSpectralGrid(nonUniformEdges(1e12, 1e16, 24))
    const moments: RadM1Moments[] = []
    for (let i = 0; i < grid.count; i++) {
      const E = 0.5 + 0.4 * Math.sin(i)
      const dir = i % 2 === 0 ? 1 : -1
      // Alternating free-streaming beams |F| = E along +x and -x!
      moments.push({E, fx: dir * E, fy: 0, fz: 0})
    }

    for (const reconstruction of ['pcm', 'plm-minmod', 'plm-mc', 'ppm'] as const) {
      const res = remapMultigroupMoments({
        sourceGrid: grid,
        moments,
        shiftFactor: 1.37,
        reconstruction,
      })
      expect(res.allRealizable).toBe(true)
      expect(res.maxFluxFactor).toBeLessThanOrEqual(1 + 1e-14)
      expect(res.energyConservationError).toBeLessThan(1e-14)
      expect(res.fluxConservationError).toBeLessThan(1e-14)
      expect(res.budget.relativeEnergyResidual).toBeLessThan(1e-14)
    }
  })

  test('Lorentz-boosted opposing beams in distinct bands shift in opposite directions and preserve grey 4-momentum', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e12, 1e16, 16))
    const moments: RadM1Moments[] = Array.from({length: grid.count}, (_, i) => {
      if (i === 5) return {E: 0.4, fx: -0.36, fy: 0, fz: 0} // moving -x (head-on to +v)
      if (i === 10) return {E: 0.4, fx: 0.36, fy: 0, fz: 0} // moving +x (receding from +v)
      return {E: 0, fx: 0, fy: 0, fz: 0}
    })
    const vel = {vx: 0.5, vy: 0, vz: 0}
    const res = remapMultigroupMoments({
      sourceGrid: grid,
      moments,
      boostVelocity: vel,
      boostDirection: 'eulerian-to-comoving',
      closure: 'levermore',
      reconstruction: 'plm-mc',
    })

    // Head-on band 5 blueshifts (g > 1); receding band 10 redshifts (g < 1)
    expect(res.groupShiftFactors[5]!).toBeGreaterThan(1.3)
    expect(res.groupShiftFactors[10]!).toBeLessThan(0.8)
    expect(res.allRealizable).toBe(true)
    expect(res.maxFluxFactor).toBeLessThanOrEqual(1)

    // Total grey boosted (E, F) matches independent sum of eulerianToComovingRadiation per band
    const b5 = eulerianToComovingRadiation(moments[5]!, vel, 'levermore').moments
    const b10 = eulerianToComovingRadiation(moments[10]!, vel, 'levermore').moments
    expect(res.totalBoosted.E).toBeCloseTo(b5.E + b10.E, 14)
    expect(res.totalBoosted.fx).toBeCloseTo(b5.fx + b10.fx, 14)
    expect(res.energyConservationError).toBeLessThan(1e-14)
    expect(res.fluxConservationError).toBeLessThan(1e-14)

    // Summed M1 longitudinal pressure P_xx across non-empty bands exceeds isotropic E/3
    let totalPxx = 0
    for (const m of res.moments) {
      if (m.E > 0) totalPxx += m1PressureTensor(m, 'levermore').pxx
    }
    expect(totalPxx).toBeGreaterThan(0.6 * res.totalAfter.E)

    // Reject non-realizable input group
    expect(() =>
      remapMultigroupMoments({
        sourceGrid: grid,
        moments: [{E: 1, fx: 1.05, fy: 0, fz: 0}, ...moments.slice(1)],
      }),
    ).toThrow(SpectralShiftError)
  })
})

// ===========================================================================
// Capability 9: Heterogeneous Shift Chain Composition, Inversion & Splitting Analysis
// ===========================================================================
describe('Capability 9: Heterogeneous shift chain composition, inversion & splitting analysis', () => {
  test('4-stage astrophysical chain composes in log-space and inverts to exact identity', () => {
    const kerr = sphericalKerrSchildMetric(1, 0.85)
    const mDisk = createKerrFluidMetricSample()
    const mFar = createKerrFluidMetricSample()
    kerr.sample(6, Math.PI / 2, 0, mDisk)
    kerr.sample(100, Math.PI / 2, 0, mFar)

    const stages: SpectralShiftStage[] = [
      {
        kind: 'doppler',
        label: 'disk-rotation',
        velocity: {vx: 0, vy: 0, vz: 0.45},
        direction: 'comoving-to-eulerian',
        rayDirection: {nx: 0.8, ny: 0, nz: 0.6},
        includeNumberBoost: true,
      },
      {
        kind: 'metric',
        label: 'kerr-escape',
        sourceMetric: mDisk,
        destinationMetric: mFar,
        sourceDirection: {nx: 1, ny: 0, nz: 0},
      },
      {
        kind: 'lapse',
        label: 'asymptotic-tail',
        sourceLapse: mFar.alpha,
        destinationLapse: 1,
      },
      {
        kind: 'cosmological',
        label: 'flrw-z2',
        sourceScaleFactor: 1 / 3,
        destinationScaleFactor: 1,
        frame: 'physical',
      },
    ]

    const composed = composeShiftChain(stages)
    const inverse = invertShiftChain(stages)
    const roundTrip = composeShiftChain([...stages, ...inverse])

    expect(composed.stages.length).toBe(4)
    expect(roundTrip.totalShiftFactor).toBeCloseTo(1, 14)
    expect(roundTrip.totalNumberDilation).toBeCloseTo(1, 14)
    expect(roundTrip.totalEnergyDilation).toBeCloseTo(1, 14)

    // Log-space stability: intermediate 1e200 * 1e200 would overflow naive multiplication,
    // while canceling stages 1e200 * 1e200 * 1e-200 * 1e-200 stay exact in log-space!
    const extreme = composeShiftChain([
      {kind: 'factor', shiftFactor: 1e200},
      {kind: 'factor', shiftFactor: 1e200},
      {kind: 'factor', shiftFactor: 1e-200},
      {kind: 'factor', shiftFactor: 1e-200},
    ])
    expect(extreme.totalShiftFactor).toBeCloseTo(1, 13)
  })

  test('compare mode quantifies operator-splitting diffusion and irreversible intermediate window clipping', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e13, 1e16, 48))
    const bb = projectPlanckSpectrum(grid, 1e4)
    // Excursion up by g = 15 (pushes high-frequency peak past 1e16 Hz) then back down by g = 1/15!
    const stages: SpectralShiftStage[] = [
      {kind: 'factor', label: 'excursion-up', shiftFactor: 15},
      {kind: 'factor', label: 'return-down', shiftFactor: 1 / 15},
    ]

    const cmp = applyShiftChain({
      sourceGrid: grid,
      stages,
      mode: 'compare',
      bandEnergies: bb.bandEnergies,
      reconstruction: 'ppm',
      boundaries: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    })

    // Composed single-pass has g_total = 1 => exact identity, zero window loss
    expect(cmp.result.budget.highEdge.escapedEnergy).toBe(0)
    for (let i = 0; i < grid.count; i++) {
      expect(cmp.result.bandEnergies[i]!).toBeCloseTo(bb.bandEnergies[i]!, 14)
    }
    // Sequential two-pass loses photons at the intermediate high edge and shows splitting discrepancy
    expect(cmp.stageBudgets!.length).toBe(2)
    expect(cmp.splittingComparison!.extraEscapedEnergy).toBeGreaterThan(0)
    expect(cmp.splittingComparison!.extraEscapedNumber).toBeGreaterThan(0)
    expect(cmp.splittingComparison!.relativeEnergyL1Difference).toBeGreaterThan(0.1)
    expect(cmp.sequentialResult!.budget.relativeEnergyResidual).toBeLessThan(1e-14)
  })
})

// ===========================================================================
// Capability 10: Strang-Split Continuous Frequency-Drift & Thermal Relaxation
// ===========================================================================
describe('Capability 10: Strang-split continuous frequency-drift & thermal relaxation evolution', () => {
  test('time-dependent radiation-dominated FLRW drift matches exact analytic a(t) = (1 + t/t0)^(1/2)', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e11, 1e18, 64))
    const bb = projectPlanckSpectrum(grid, 1e4)
    const t0 = 2.0
    const duration = 6.0
    const p = 0.5 // a(t) = (1 + t/t0)^0.5 => H(t) = p / (t + t0), du/dt = -H(t), dv/dt = -3 H(t)
    const res = evolveSpectralDrift({
      grid,
      initialEnergies: bb.bandEnergies,
      duration,
      steps: 20,
      driftRate: (t) => -p / (t + t0),
      numberDilationRate: (t) => (-3 * p) / (t + t0),
      splitting: 'strang',
      reconstruction: 'ppm',
    })

    const exactG = (1 + duration / t0) ** -p // 4^(-0.5) = 0.5
    expect(res.totalShiftFactor).toBeCloseTo(exactG, 9)
    expect(res.finalEnergy / res.initialEnergy).toBeCloseTo(exactG ** 4, 4)
    expect(res.relativeEnergyResidual).toBeLessThan(1e-13)
  })

  test('LTE fixed point, exact method-of-characteristics solution, and 2nd-order Strang vs 1st-order Lie convergence', () => {
    const grid = createSpectralGrid(logFrequencyEdges(1e12, 1e17, 48))
    const T = 1e4
    const aR = RADIATION_CONSTANT_JM3K4
    const bb = projectPlanckSpectrum(grid, T, aR)

    // 1. Exact LTE fixed point when driftRate = 0
    const uniformThermal = constantOpacityModel({kappaA: 5, kappaS: 0, radiationConstant: aR})
    const uniformBands: RadiationBand[] = Array.from({length: grid.count}, (_, i) => ({
      lowerHz: grid.edgesHz[i]!,
      upperHz: grid.edgesHz[i + 1]!,
      thermal: uniformThermal,
    }))
    const lte = evolveSpectralDrift({
      grid,
      initialEnergies: bb.bandEnergies,
      duration: 1.0,
      steps: 5,
      driftRate: 0,
      bands: uniformBands,
      matterDensity: 1,
      matterTemperatureK: T,
    })
    expect(Math.abs(lte.sourceEnergyAdded)).toBeLessThan(1e-15 * lte.initialEnergy)
    expect(lte.relativeEnergyResidual).toBeLessThan(1e-14)

    // 2. Non-commuting frequency-dependent opacity κ_a(ν) + continuous drift:
    //    Use a fine spectral grid (192 bins) so PPM remap error is negligible compared to temporal splitting error.
    //    Strang splitting converges at 2nd order (ratio ~ 4), Lie splitting at 1st order (ratio ~ 2)!
    const fineGrid = createSpectralGrid(logFrequencyEdges(1e12, 1e17, 192))
    const fineBb = projectPlanckSpectrum(fineGrid, T, aR)
    const nonCommutingBands: RadiationBand[] = Array.from({length: fineGrid.count}, (_, i) => {
      const kappaA = 3.0 * (fineGrid.geometricCentersHz[i]! / 1e14) ** -0.6
      return {
        lowerHz: fineGrid.edgesHz[i]!,
        upperHz: fineGrid.edgesHz[i + 1]!,
        thermal: constantOpacityModel({kappaA, kappaS: 0, radiationConstant: aR}),
      }
    })
    const initCold = Float64Array.from(fineBb.bandEnergies, (v) => 0.1 * v)
    const run = (steps: number, splitting: 'strang' | 'lie') =>
      evolveSpectralDrift({
        grid: fineGrid,
        initialEnergies: initCold,
        duration: 1.0,
        steps,
        driftRate: -0.8,
        bands: nonCommutingBands,
        matterDensity: 1,
        matterTemperatureK: T,
        splitting,
        reconstruction: 'ppm',
      })

    // High-resolution reference (64 Strang steps on 192 bins)
    const ref = run(64, 'strang')
    const l1AgainstRef = (r: ReturnType<typeof run>) => {
      let s = 0
      for (let i = 0; i < fineGrid.count; i++) s += Math.abs(r.bandEnergies[i]! - ref.bandEnergies[i]!)
      return s
    }

    const lie2 = run(2, 'lie')
    const lie4 = run(4, 'lie')
    const lie8 = run(8, 'lie')
    const str2 = run(2, 'strang')
    const str4 = run(4, 'strang')
    const str8 = run(8, 'strang')

    const lieOrder = Math.log2(l1AgainstRef(lie2) / l1AgainstRef(lie4))
    const lieOrder2 = Math.log2(l1AgainstRef(lie4) / l1AgainstRef(lie8))
    const strOrder = Math.log2(l1AgainstRef(str2) / l1AgainstRef(str4))
    const strOrder2 = Math.log2(l1AgainstRef(str4) / l1AgainstRef(str8))

    // Lie is 1st-order (~1.0); Strang is 2nd-order (~2.0) and dramatically more accurate!
    expect(lieOrder).toBeGreaterThan(0.85)
    expect(lieOrder2).toBeGreaterThan(0.9)
    expect(strOrder).toBeGreaterThan(1.7)
    expect(strOrder2).toBeGreaterThan(1.7)
    expect(l1AgainstRef(str4)).toBeLessThan(0.15 * l1AgainstRef(lie4))

    // Global energy conservation holds to machine precision on every run
    for (const r of [lie2, lie4, lie8, str2, str4, str8, ref]) {
      expect(r.relativeEnergyResidual).toBeLessThan(1e-13)
    }
  })
})
