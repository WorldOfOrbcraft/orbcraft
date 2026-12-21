import {describe, expect, test} from 'bun:test'
import {sphericalKerrSchildMetric, sqrtGamma3D} from '../../src/physics/relativity/kerrFluidMetric'
import {idealGasEos3D, KerrFluidError} from '../../src/physics/relativity/kerrFluidPhysics'
import {KerrFluid3D} from '../../src/physics/relativity/kerrFluidSolver'
import {
  createKerrTorus,
  initializeKerrTorus,
  measureKerrTorusHorizonFlux,
} from '../../src/physics/relativity/kerrTorus'
import {
  analyzeSustainedOutflow,
  auditAccretionConservation,
  BZ_SPLIT_MONOPOLE_KAPPA,
  captureAccretionTimeSample,
  captureConservationSnapshot,
  MAD_FLUX_THRESHOLD_GAUSSIAN,
  MAD_FLUX_THRESHOLD_HL,
  measureAccretionAsymmetries,
  measureAccretionEfficiency,
  measureAngularShellProfile,
  measureMadState,
  measureMagnetizationProfile,
  measureMriQualityFactors,
  measurePlasmaBetaProfile,
  measureUnboundOutflow,
  validateSphericalAccretionGrid,
  weightedQuantile,
} from '../../src/physics/relativity'
import type {AccretionTimeSample} from '../../src/physics/relativity'

function makeSphericalSolver(options: {
  mass?: number
  spin?: number
  gamma?: number
  r?: [number, number]
  theta?: [number, number]
  phi?: [number, number]
  cells?: [number, number, number]
  floors?: {density: number, pressure: number}
  divergenceControl?: 'uct' | 'flux-ct' | 'none'
  integrator?: 'euler' | 'rk2' | 'rk3'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  cfl?: number
} = {}) {
  const mass = options.mass ?? 1
  const spin = options.spin ?? 0.9
  const gamma = options.gamma ?? 4 / 3
  return new KerrFluid3D({
    metric: sphericalKerrSchildMetric(mass, spin),
    eos: idealGasEos3D(gamma),
    domain: {
      x1: options.r ?? [1.5, 18.5],
      x2: options.theta ?? [0.4, Math.PI - 0.4],
      x3: options.phi ?? [0, 2 * Math.PI],
    },
    cells: options.cells ?? [20, 12, 8],
    boundary: {
      x1: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x2: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
      x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
    },
    floors: options.floors,
    divergenceControl: options.divergenceControl ?? 'uct',
    integrator: options.integrator ?? 'rk2',
    reconstruction: options.reconstruction ?? 'minmod',
    cfl: options.cfl ?? 0.25,
  })
}

describe('Accretion diagnostics — Capability 1: MRI quality factors', () => {
  test('matches analytic comoving Alfvén MRI wavelength ratios and scales linearly with resolution', () => {
    const build = (nTheta: number, nPhi: number) => {
      const s = makeSphericalSolver({
        mass: 1, spin: 0, r: [8, 12], theta: [Math.PI / 2 - 0.3, Math.PI / 2 + 0.3],
        cells: [4, nTheta, nPhi], divergenceControl: 'none',
      })
      s.initialize((r, th) => {
        const z = 2 / r
        const alpha = 1 / Math.sqrt(1 + z)
        const betaR = z / (1 + z)
        const omega = 1 / (r * Math.sqrt(r))
        return {
          rho: 1,
          p: 0.01,
          v1: betaR / alpha, // ensures u^r = 0
          v2: 0,
          v3: omega / alpha, // ensures u^phi / u^t = omega
          b1: 0,
          b2: 0.04 / r,
          b3: 0.08 / (r * Math.sin(th)),
        }
      })
      return s
    }

    const coarse = build(8, 8)
    const fine = build(16, 16)
    const qCoarse = measureMriQualityFactors(coarse, {diskHalfAngle: Math.PI / 2, minDensity: 0.5})
    const qFine = measureMriQualityFactors(fine, {diskHalfAngle: Math.PI / 2, minDensity: 0.5})

    expect(qCoarse.diskCellCount).toBe(4 * 8 * 8)
    expect(qCoarse.lowOmegaCells).toBe(0)
    expect(qCoarse.massWeightedQTheta).toBeGreaterThan(0)
    expect(qCoarse.massWeightedQPhi).toBeGreaterThan(0)
    // Doubling nTheta and nPhi halves Δθ and Δφ, doubling Q_θ and Q_φ.
    expect(qFine.massWeightedQTheta / qCoarse.massWeightedQTheta).toBeCloseTo(2, 2)
    expect(qFine.massWeightedQPhi / qCoarse.massWeightedQPhi).toBeCloseTo(2, 2)
    expect(qCoarse.qThetaQuantiles.p10).toBeLessThanOrEqual(qCoarse.qThetaQuantiles.p50)
    expect(qCoarse.qThetaQuantiles.p50).toBeLessThanOrEqual(qCoarse.qThetaQuantiles.p90)
    expect(qCoarse.radialProfile.length).toBe(4)

    const lowTarget = measureMriQualityFactors(fine, {
      diskHalfAngle: Math.PI / 2, minDensity: 0.5, targetQTheta: 0.1, targetQPhi: 0.1,
    })
    expect(lowTarget.isMriResolved).toBe(true)
    expect(lowTarget.massFractionResolvedBoth).toBeCloseTo(1, 12)
  })

  test('counts zero-rotation cells in lowOmegaCells and reports zero Q for unmagnetized flow', () => {
    const s = makeSphericalSolver({
      mass: 1, spin: 0, r: [6, 10], theta: [0.6, Math.PI - 0.6], cells: [4, 6, 4], divergenceControl: 'none',
    })
    s.initialize(() => ({rho: 1, p: 0.05, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0.02, b3: 0}))
    const noRot = measureMriQualityFactors(s, {diskHalfAngle: Math.PI / 2, minDensity: 0.5})
    expect(noRot.diskCellCount).toBe(0)
    expect(noRot.lowOmegaCells).toBe(4 * 6 * 4)
    expect(noRot.isMriResolved).toBe(false)

    s.initialize((r) => ({rho: 1, p: 0.05, v1: 0, v2: 0, v3: 0.02 / r, b1: 0, b2: 0, b3: 0}))
    const unmag = measureMriQualityFactors(s, {diskHalfAngle: Math.PI / 2, minDensity: 0.5})
    expect(unmag.diskCellCount).toBe(4 * 6 * 4)
    expect(unmag.massWeightedQTheta).toBe(0)
    expect(unmag.massWeightedQPhi).toBe(0)
    expect(unmag.isMriResolved).toBe(false)
  })
})

describe('Accretion diagnostics — Capability 2: Magnetization structure & regimes', () => {
  test('partitions funnel/sheath/disk exactly, relates σ_cold and σ_hot by h, and separates near-floor spikes', () => {
    const s = makeSphericalSolver({
      mass: 1, spin: 0, r: [4, 12], theta: [0.35, Math.PI - 0.35], cells: [6, 12, 4],
      floors: {density: 1e-4, pressure: 1e-6}, divergenceControl: 'none',
    })
    s.initialize((_r, th) => {
      const polarDist = Math.min(th, Math.PI - th)
      if (polarDist < 0.6) {
        return {rho: 1.5e-4, p: 1.5e-6, v1: 0, v2: 0, v3: 0, b1: 0.05, b2: 0, b3: 0}
      }
      if (polarDist < 1.0) {
        return {rho: 0.1, p: 0.01, v1: 0, v2: 0, v3: 0, b1: 0.2, b2: 0, b3: 0}
      }
      return {rho: 1.0, p: 0.05, v1: 0, v2: 0, v3: 0, b1: 0.05, b2: 0, b3: 0}
    })

    const rep = measureMagnetizationProfile(s, {
      funnelSigmaThreshold: 1, sheathSigmaThreshold: 0.1, polarHalfAngle: 0.6, floorExclusionFactor: 2,
    })

    expect(rep.regimes.funnel.volumeFraction + rep.regimes.sheath.volumeFraction + rep.regimes.disk.volumeFraction).toBeCloseTo(1, 13)
    expect(rep.regimes.funnel.massFraction + rep.regimes.sheath.massFraction + rep.regimes.disk.massFraction).toBeCloseTo(1, 13)
    expect(rep.regimes.funnel.cellCount).toBeGreaterThan(0)
    expect(rep.regimes.sheath.cellCount).toBeGreaterThan(0)
    expect(rep.regimes.disk.cellCount).toBeGreaterThan(0)
    expect(rep.cold.max).toBeGreaterThan(rep.hot.max)
    expect(rep.cold.max).toBeGreaterThan(rep.cold.floorExcludedMax)
    expect(rep.cold.floorExcludedMax).toBeLessThan(1.0)
    expect(rep.polarToEquatorialContrast).toBeGreaterThan(10)
    expect(rep.radialProfile.length).toBe(6)
  })
})

describe('Accretion diagnostics — Capability 3: Plasma beta & magnetic energy partition', () => {
  test('satisfies exact β/β⁻¹ reciprocal and comoving poloidal+toroidal = total on spinning Kerr–Schild', () => {
    const s = makeSphericalSolver({
      mass: 1, spin: 0.9, r: [3, 12], theta: [0.5, Math.PI - 0.5], cells: [6, 8, 4], divergenceControl: 'none',
    })
    s.initialize((r, th) => ({
      rho: 1, p: 0.2, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0.3 / (r * Math.sin(th)),
    }))
    const tor = measurePlasmaBetaProfile(s)
    expect(tor.integratedBeta * tor.integratedBetaInverse).toBeCloseTo(1, 13)
    expect(Math.abs(tor.magneticEnergy.poloidal + tor.magneticEnergy.toroidal - tor.magneticEnergy.total) / tor.magneticEnergy.total).toBeLessThan(1e-14)
    expect(Math.abs(tor.magneticEnergy.total - tor.totalMagneticPressureIntegral) / tor.totalMagneticPressureIntegral).toBeLessThan(1e-14)

    // Purely poloidal coordinate field (B^phi = 0) at rest in Eulerian frame: exact zero toroidal fraction.
    s.initialize((r) => ({
      rho: 1, p: 0.05, v1: 0, v2: 0, v3: 0, b1: 0.5 / (r * r), b2: 0.2 / r, b3: 0,
    }))
    const pol = measurePlasmaBetaProfile(s)
    expect(Math.abs(pol.magneticEnergy.poloidal + pol.magneticEnergy.toroidal - pol.magneticEnergy.total) / pol.magneticEnergy.total).toBeLessThan(1e-14)
    expect(pol.magneticEnergy.toroidalFraction).toBeCloseTo(0, 14)
    expect(pol.magnetizedVolumeFraction).toBeCloseTo(1, 14)
    expect(pol.betaQuantiles.p10).toBeLessThanOrEqual(pol.betaQuantiles.p50)
    expect(pol.betaQuantiles.p50).toBeLessThanOrEqual(pol.betaQuantiles.p90)
  })
})

describe('Accretion diagnostics — Capability 4: Unbound outflow & Bernoulli / Lorentz', () => {
  test('distinguishes bound equilibrium torus, hydrodynamically unbound wind, MHD-only unbound jet and floored cells', () => {
    // 1. Bound equilibrium torus has zero hydrodynamically unbound outflow.
    const torus = createKerrTorus({mass: 1, spin: 0.8, innerRadius: 8, pressureMaximumRadius: 12, gamma: 4 / 3})
    const boundSolver = makeSphericalSolver({
      mass: 1, spin: 0.8, gamma: 4 / 3, r: [4, 24], theta: [0.45, Math.PI - 0.45], cells: [14, 10, 4],
      floors: {density: 1e-5, pressure: 1e-7},
    })
    initializeKerrTorus(boundSolver, torus)
    const boundReport = measureUnboundOutflow(boundSolver)
    expect(boundReport.hydrodynamic.cellCount).toBe(0)
    expect(boundReport.geodesic.cellCount).toBe(0)

    // 2. Relativistic hot radial outflow (u^r > 0, -h u_t > 1) on Schwarzschild with floored polar zone.
    const windSolver = makeSphericalSolver({
      mass: 1, spin: 0, r: [6, 16], theta: [0.6, Math.PI - 0.6], cells: [6, 6, 4],
      floors: {density: 1e-4, pressure: 1e-6}, divergenceControl: 'none',
    })
    windSolver.initialize((r, th) => {
      if (th < 0.9) {
        return {rho: 1.5e-4, p: 1e-4, v1: 0.75, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
      }
      return {rho: 0.5, p: 0.4, v1: 0.65, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0.2 / r}
    })

    const windClean = measureUnboundOutflow(windSolver, {excludeNearFloor: true, floorExclusionFactor: 2})
    expect(windClean.nearFloorUnboundCells).toBeGreaterThan(0)
    expect(windClean.hydrodynamic.cellCount).toBeGreaterThan(0)
    expect(windClean.mhd.cellCount).toBeGreaterThanOrEqual(windClean.hydrodynamic.cellCount)
    expect(windClean.geodesic.cellCount).toBeGreaterThan(0)
    expect(windClean.hydrodynamic.maxLorentz).toBeGreaterThan(1.2)
    expect(windClean.extractionShell.unboundMhdMassOutflow).toBeGreaterThan(0)
    expect(windClean.extractionShell.fluxWeightedAsymptoticLorentz).toBeGreaterThan(1)

    const windAll = measureUnboundOutflow(windSolver, {excludeNearFloor: false})
    expect(windAll.mhd.cellCount).toBe(windClean.mhd.cellCount + windClean.nearFloorUnboundCells)

    // 3. Cold, slow, Poynting-dominated outflow: hydrodynamically bound (-h u_t < 1), yet MHD-unbound (μ > 1).
    const poyntingSolver = makeSphericalSolver({
      mass: 1, spin: 0, r: [6, 14], theta: [0.6, Math.PI - 0.6], cells: [6, 6, 4], divergenceControl: 'none',
    })
    poyntingSolver.initialize((r, th) => {
      const z = 2 / r
      const alpha = 1 / Math.sqrt(1 + z)
      const betaR = z / (1 + z)
      return {
        rho: 0.05, p: 1e-4,
        v1: betaR / alpha + 0.12, // slightly outward (u^r > 0) while sub-escape (-h u_t < 1)
        v2: 0, v3: 0,
        b1: 0, b2: 0, b3: 0.6 / (r * Math.sin(th)), // strong transverse B carries Poynting flux
      }
    })
    const poynting = measureUnboundOutflow(poyntingSolver)
    expect(poynting.hydrodynamic.cellCount).toBe(0)
    expect(poynting.mhd.cellCount).toBe(6 * 6 * 4)
    expect(poynting.extractionShell.unboundEmPower).toBeGreaterThan(poynting.extractionShell.unboundMatterPower)
  })
})

describe('Accretion diagnostics — Capability 5: Accretion efficiencies & spin-up', () => {
  test('matches exact η_tot = η_EM + η_HD = 1 − Ė/Ṁ and measureKerrTorusHorizonFlux on spinning Kerr', () => {
    const torus = createKerrTorus({
      mass: 1, spin: 0.8, innerRadius: 8, pressureMaximumRadius: 12, gamma: 4 / 3,
      magneticAmplitude: 0.08, atmosphere: {density: 1e-4, pressure: 1e-6},
    })
    const solver = makeSphericalSolver({
      mass: 1, spin: 0.8, gamma: 4 / 3, r: [1.5, 25.5], theta: [0.4, Math.PI - 0.4],
      cells: [26, 12, 4], floors: {density: 1e-5, pressure: 1e-7},
    })
    initializeKerrTorus(solver, torus)
    const eff = measureAccretionEfficiency(solver, {mass: 1, spin: 0.8})
    const ref = measureKerrTorusHorizonFlux(solver, torus)

    expect(eff.horizonShellRadius).toBeCloseTo(ref.radius, 13)
    expect(eff.horizon.massInflow).toBeCloseTo(ref.massInflow, 13)
    expect(eff.horizon.matterPower).toBeCloseTo(ref.matterPower, 13)
    expect(eff.horizon.electromagneticPower).toBeCloseTo(ref.electromagneticPower, 13)
    expect(eff.horizon.netPowerWithoutRestMass).toBeCloseTo(ref.powerWithoutRestMass, 13)
    expect(eff.validAccretion).toBe(true)
    expect(eff.etaTotal).toBeCloseTo(eff.etaEm + eff.etaHd, 13)
    expect(eff.etaTotal).toBeCloseTo(1 - eff.horizon.inwardTotalEnergyFlux / eff.horizon.netAccretionRate, 13)
    const expectedSpinUp = eff.specificAngularMomentumInflow / 1 - 2 * 0.8 * (1 - eff.etaTotal)
    expect(eff.spinUpParameter).toBeCloseTo(expectedSpinUp, 13)

    // Outward-only flow on an exterior extraction shell yields validAccretion = false and NaN efficiencies.
    const outSolver = makeSphericalSolver({
      mass: 1, spin: 0, r: [4.0, 12.0], theta: [0.55, Math.PI - 0.55], cells: [10, 8, 4], divergenceControl: 'none',
    })
    outSolver.initialize((r) => {
      const z = 2 / r
      const alpha = 1 / Math.sqrt(1 + z)
      const betaR = z / (1 + z)
      return {rho: 1, p: 0.1, v1: betaR / alpha + 0.25, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
    })
    const noAcc = measureAccretionEfficiency(outSolver, {mass: 1, spin: 0, horizonRadialCell: 0})
    expect(noAcc.validAccretion).toBe(false)
    expect(Number.isNaN(noAcc.etaTotal)).toBe(true)
  })
})

describe('Accretion diagnostics — Capability 6: Angular shells & collimation', () => {
  test('conserves shell totals across jet+wind+disk exactly and ranks narrow vs wide EM collimation', () => {
    const buildWithProfile = (emFocus: 'polar' | 'equatorial') => {
      const s = makeSphericalSolver({
        mass: 1, spin: 0.9, r: [1.5, 16.5], theta: [0.3, Math.PI - 0.3], cells: [18, 16, 4], divergenceControl: 'none',
      })
      s.initialize((r, th) => {
        const sTh = Math.sin(th)
        const polarWeight = Math.cos(th) ** 6
        const eqWeight = sTh ** 6
        const bScale = emFocus === 'polar' ? (0.05 + 0.6 * polarWeight) : (0.05 + 0.6 * eqWeight)
        return {
          rho: 0.2, p: 0.05, v1: 0.4, v2: 0, v3: 0.05 / r,
          b1: 0, b2: 0, b3: bScale / (r * sTh),
        }
      })
      return s
    }

    const polarRep = measureAngularShellProfile(buildWithProfile('polar'), {
      radialCells: [4, 17], jetHalfAngle: Math.PI / 6, windHalfAngle: Math.PI / 3,
    })
    const eqRep = measureAngularShellProfile(buildWithProfile('equatorial'), {
      radialCells: [4, 17], jetHalfAngle: Math.PI / 6, windHalfAngle: Math.PI / 3,
    })

    for (const sh of polarRep.shells) {
      const {jet, wind, disk} = sh.zones
      expect(jet.solidAngle + wind.solidAngle + disk.solidAngle).toBeCloseTo(sh.totals.solidAngle, 12)
      expect(jet.massFlux + wind.massFlux + disk.massFlux).toBeCloseTo(sh.totals.massFlux, 12)
      expect(jet.matterPower + wind.matterPower + disk.matterPower).toBeCloseTo(sh.totals.matterPower, 12)
      expect(jet.electromagneticPower + wind.electromagneticPower + disk.electromagneticPower).toBeCloseTo(sh.totals.electromagneticPower, 12)
      expect(jet.netPowerWithoutRestMass + wind.netPowerWithoutRestMass + disk.netPowerWithoutRestMass).toBeCloseTo(sh.totals.netPowerWithoutRestMass, 12)
      expect(jet.unsignedMagneticFlux + wind.unsignedMagneticFlux + disk.unsignedMagneticFlux).toBeCloseTo(sh.totals.unsignedMagneticFlux, 12)
      expect(jet.outwardEmPowerFraction + wind.outwardEmPowerFraction + disk.outwardEmPowerFraction).toBeCloseTo(1, 12)
      expect(sh.collimation.emPowerHalfAngle50).toBeLessThanOrEqual(sh.collimation.emPowerHalfAngle90)
    }

    const polarOuter = polarRep.shells[1]!
    const eqOuter = eqRep.shells[1]!
    expect(polarOuter.collimation.emPowerHalfAngle50).toBeLessThan(eqOuter.collimation.emPowerHalfAngle50)
    expect(polarOuter.zones.jet.outwardEmPowerFraction).toBeGreaterThan(eqOuter.zones.jet.outwardEmPowerFraction)
  })
})

describe('Accretion diagnostics — Capability 7: Hemispherical & azimuthal asymmetries', () => {
  test('recovers exact m=1/m=2 amplitudes, phases, Parseval power fraction and N/S asymmetry index', () => {
    const a1 = 0.3, psi1 = 0.7
    const a2 = 0.15, psi2 = -1.1
    const s = makeSphericalSolver({
      mass: 1, spin: 0.5, r: [4, 12], theta: [0.45, Math.PI - 0.45], cells: [6, 10, 16], divergenceControl: 'none',
    })
    s.initialize((_r, th, phi) => {
      const nsFactor = th < Math.PI / 2 ? 1.5 : 0.5
      const mod = 1 + a1 * Math.cos(phi - psi1) + a2 * Math.cos(2 * phi - psi2)
      return {rho: nsFactor * mod, p: 0.05, v1: -0.1, v2: 0, v3: 0, b1: 0.1, b2: 0, b3: 0}
    })

    const rep = measureAccretionAsymmetries(s, {radialCell: 3, maxAzimuthalMode: 4})
    expect(rep.coarseAzimuthalWarning).toBe(false)
    expect(rep.hemispherical.volumeRestMass.asymmetryIndex).toBeCloseTo(0.5, 12)
    expect(rep.hemispherical.massInflow.asymmetryIndex).toBeCloseTo(0.5, 12)

    const spec = rep.azimuthalModes.shellDensity
    const m1 = spec.modes.find(m => m.m === 1)!
    const m2 = spec.modes.find(m => m.m === 2)!
    const m3 = spec.modes.find(m => m.m === 3)!
    expect(m1.relativeAmplitude).toBeCloseTo(a1, 12)
    expect(m1.phaseRad).toBeCloseTo(psi1, 12)
    expect(m2.relativeAmplitude).toBeCloseTo(a2, 12)
    expect(m2.phaseRad).toBeCloseTo(psi2, 12)
    expect(m3.relativeAmplitude).toBeCloseTo(0, 12)

    const expectedNonAxi = (0.5 * a1 * a1 + 0.5 * a2 * a2) / (1 + 0.5 * a1 * a1 + 0.5 * a2 * a2)
    expect(spec.nonAxisymmetricPowerFraction).toBeCloseTo(expectedNonAxi, 12)
  })

  test('reports exact zero asymmetry for reflection-symmetric axisymmetric state', () => {
    const s = makeSphericalSolver({
      mass: 1, spin: 0.8, r: [4, 12], theta: [0.45, Math.PI - 0.45], cells: [6, 10, 4], divergenceControl: 'none',
    })
    s.initialize((r, th) => ({
      rho: Math.sin(th) ** 2 / r, p: 0.05 / r, v1: -0.05, v2: 0, v3: 0, b1: 0.05 * Math.cos(th), b2: 0, b3: 0,
    }))
    const rep = measureAccretionAsymmetries(s)
    expect(rep.coarseAzimuthalWarning).toBe(true)
    expect(rep.hemispherical.volumeRestMass.asymmetryIndex).toBeCloseTo(0, 13)
    expect(rep.hemispherical.unsignedMagneticFlux.asymmetryIndex).toBeCloseTo(0, 13)
    expect(Math.abs(rep.hemispherical.signedMagneticFlux.asymmetryIndex)).toBeCloseTo(1, 13)
    expect(rep.azimuthalModes.shellDensity.nonAxisymmetricPowerFraction).toBeCloseTo(0, 13)
  })
})

describe('Accretion diagnostics — Capability 8: Sustained outflow vs. startup transient', () => {
  const makeSeries = (
    times: number[],
    outerEm: (t: number) => number,
    opts: {outerNet?: (t: number) => number, horizonEm?: (t: number) => number, rIn?: number, rOut?: number} = {},
  ): AccretionTimeSample[] =>
    times.map(t => ({
      time: t,
      horizonShellRadius: opts.rIn ?? 2,
      outerShellRadius: opts.rOut ?? 22,
      horizonMassInflow: 1,
      horizonNetAccretionRate: 1,
      horizonEmPower: opts.horizonEm ? opts.horizonEm(t) : 0.5,
      horizonNetPower: 0.5,
      outerPolarEmPower: outerEm(t),
      outerPolarNetPower: opts.outerNet ? opts.outerNet(t) : outerEm(t),
      outerPolarUnboundMassOutflow: outerEm(t) > 0 ? 0.02 : 0,
    }))

  test('classifies sustained, transient-decaying, intermittent, no-outflow and insufficient-duration series accurately', () => {
    const longTimes = Array.from({length: 21}, (_, i) => i * 5) // t = 0..100 (causal crossing = 20)

    const sustained = analyzeSustainedOutflow(makeSeries(longTimes, t => 0.12 + 0.01 * Math.sin(0.2 * t)))
    expect(sustained.classification).toBe('sustained')
    expect(sustained.exceedsCausalCrossingTime).toBe(true)
    expect(sustained.dutyCycleEm).toBeCloseTo(1, 12)
    expect(sustained.radialPropagationRatio).toBeGreaterThan(0.2)

    const decaying = analyzeSustainedOutflow(makeSeries(longTimes, t => 1.0 * Math.exp(-t / 12)))
    expect(decaying.classification).toBe('transient-decaying')
    expect(decaying.lateToPeakRatio).toBeLessThan(0.15)

    const intermittent = analyzeSustainedOutflow(makeSeries(longTimes, t => (Math.floor(t / 10) % 2 === 0 ? 0.1 : -0.02)))
    expect(intermittent.classification).toBe('intermittent')
    expect(intermittent.dutyCycleEm).toBeLessThan(0.75)

    const none = analyzeSustainedOutflow(makeSeries(longTimes, () => 0))
    expect(none.classification).toBe('no-outflow')

    const tooShort = analyzeSustainedOutflow(makeSeries([0, 2, 4, 6, 8, 10], () => 0.2))
    expect(tooShort.classification).toBe('insufficient-duration')
    expect(tooShort.exceedsCausalCrossingTime).toBe(false)
  })
})

describe('Accretion diagnostics — Capability 9: MAD magnetic flux saturation & BZ benchmark', () => {
  test('verifies exact HL/Gaussian φ_BH conversion, azimuthal-wedge invariance, SANE→MAD regimes and TNM10 BZ power', () => {
    const makeSplitMonopole = (b0: number, rho = 1, phiSpan = 2 * Math.PI, spin = 0.9) => {
      const s = makeSphericalSolver({
        mass: 1, spin, r: [1.3, 8.5], theta: [0.35, Math.PI - 0.35], phi: [0, phiSpan],
        cells: [12, 12, 8], divergenceControl: 'none',
      })
      s.initialize((r, th) => {
        const g = sphericalKerrSchildMetric(1, spin)
        const sample = g.sample(r, th, 0, {
          alpha: 1, beta1: 0, beta2: 0, beta3: 0, g11: 1, g12: 0, g13: 0, g22: 1, g23: 0, g33: 1,
          dAlpha: new Float64Array(3), dBeta: new Float64Array(9), dGamma: new Float64Array(18),
        })
        const sg = sqrtGamma3D(sample)
        const sign = th < Math.PI / 2 ? 1 : -1
        return {rho, p: 0.05 * rho, v1: -0.25, v2: 0, v3: 0, b1: (sign * b0) / sg, b2: 0, b3: 0}
      })
      return s
    }

    const sane = measureMadState(makeSplitMonopole(0.2, 1), {mass: 1, spin: 0.9})
    expect(sane.regime).toBe('sane')
    expect(sane.monopoleLeakage).toBeCloseTo(0, 12)
    expect(sane.phiBhGaussian).toBeCloseTo(Math.sqrt(4 * Math.PI) * sane.phiBhHl, 12)
    expect(sane.madThresholdGaussian).toBe(MAD_FLUX_THRESHOLD_GAUSSIAN)
    expect(sane.madThresholdHl).toBeCloseTo(MAD_FLUX_THRESHOLD_HL, 12)
    expect(sane.azimuthalFluxContrast).toBeCloseTo(1, 12)

    // Verify exact TNM10 BZ reference formula: P_BZ = κ Ω_H² Φ_HL² (1 + 1.38 ω_H² − 9.2 ω_H⁴).
    const rPlus = 1 + Math.sqrt(1 - 0.81)
    const omegaH = 0.9 / (2 * rPlus)
    const fSpin = 1 + 1.38 * omegaH ** 2 - 9.2 * omegaH ** 4
    expect(sane.bzReferencePowerHl).toBeCloseTo(BZ_SPLIT_MONOPOLE_KAPPA * omegaH ** 2 * sane.oneHemisphereFluxHl ** 2 * fSpin, 13)

    // Intermediate regime (15 <= φ_BH,G < 40).
    const mid = measureMadState(makeSplitMonopole(2.0, 0.15), {mass: 1, spin: 0.9})
    expect(mid.regime).toBe('intermediate')
    expect(mid.phiBhGaussian).toBeGreaterThanOrEqual(15)
    expect(mid.phiBhGaussian).toBeLessThan(40)

    // High horizon flux triggers MAD regime (φ_BH,G >= 40) and elevated equatorial magnetic barrier ratio.
    const mad = measureMadState(makeSplitMonopole(3.0, 0.05), {mass: 1, spin: 0.9})
    expect(mad.regime).toBe('mad')
    expect(mad.phiBhGaussian).toBeGreaterThanOrEqual(40)
    expect(mad.equatorialMagneticBarrierRatio).toBeGreaterThan(sane.equatorialMagneticBarrierRatio)

    // Azimuthal wedge invariance: half-azimuth Δφ = π gives identical fullAzimuthPhiBhGaussian to Δφ = 2π.
    const full = measureMadState(makeSplitMonopole(0.5, 1, 2 * Math.PI), {mass: 1, spin: 0.9})
    const half = measureMadState(makeSplitMonopole(0.5, 1, Math.PI), {mass: 1, spin: 0.9})
    expect(half.azimuthalCoverage).toBeCloseTo(0.5, 13)
    expect(half.fullAzimuthPhiBhGaussian).toBeCloseTo(full.phiBhGaussian, 12)

    // Non-spinning black hole has exact zero BZ reference power.
    const schw = measureMadState(makeSplitMonopole(0.5, 1, 2 * Math.PI, 0), {mass: 1, spin: 0})
    expect(schw.bzReferencePowerHl).toBe(0)
    expect(Number.isNaN(schw.emToBzPowerRatio)).toBe(true)
  })
})

describe('Accretion diagnostics — Capability 10: Mass, energy & floor conservation audit', () => {
  test('audits UCT residuals, normalized divergence, floor contamination and multi-snapshot interval closure', () => {
    const s = makeSphericalSolver({
      mass: 1, spin: 0.8, r: [1.5, 14.5], theta: [0.45, Math.PI - 0.45], cells: [16, 10, 4],
      floors: {density: 1e-5, pressure: 1e-7}, divergenceControl: 'uct',
    })
    s.initializeWithVectorPotential(
      (r) => ({rho: 1 / (r * r), p: 0.05 / (r * r), v1: -0.2 / Math.sqrt(r), v2: 0, v3: 0.05 / r}),
      (_r, th) => [0, 0, -0.05 * Math.cos(th)],
    )

    const snaps = [captureConservationSnapshot(s)]
    for (let step = 0; step < 5; step++) {
      s.step()
      snaps.push(captureConservationSnapshot(s))
    }

    const audit = auditAccretionConservation(s, {snapshots: snaps})
    expect(audit.solverResiduals.massAndEnergyPass).toBe(true)
    expect(Math.abs(audit.solverResiduals.mass)).toBeLessThan(1e-11)
    expect(Math.abs(audit.solverResiduals.energy)).toBeLessThan(1e-11)
    expect(audit.magneticDivergence.pass).toBe(true)
    expect(audit.magneticDivergence.normalizedMaxDivB).toBeLessThan(1e-12)
    expect(audit.floorAudit.nearFloorCellCount).toBe(0)
    expect(audit.status).toBe('pass')
    expect(audit.intervalAudit).toBeDefined()
    expect(audit.intervalAudit!.relativeMassClosureMismatch).toBeLessThan(0.05)
    expect(audit.intervalAudit!.relativeEnergyClosureMismatch).toBeLessThan(0.05)

    // Without constrained transport, audit warns explicitly.
    const noCt = makeSphericalSolver({
      mass: 1, spin: 0, r: [4, 12], theta: [0.6, Math.PI - 0.6], cells: [8, 6, 4], divergenceControl: 'none',
    })
    noCt.initialize((r, th) => ({rho: 1, p: 0.05, v1: -0.05, v2: 0, v3: 0, b1: 0.1 / r, b2: 0.05 * Math.sin(th), b3: 0}))
    const noCtAudit = auditAccretionConservation(noCt)
    expect(noCtAudit.warnings.some(w => w.includes('without constrained transport'))).toBe(true)
  })
})

describe('End-to-end magnetized Kerr torus evolution tests (all 10 diagnostics)', () => {
  test('evolves a 3D magnetized spinning Kerr torus with azimuthal perturbation and validates all 10 diagnostics honestly', () => {
    const mass = 1
    const spin = 0.9
    const torus = createKerrTorus({
      mass,
      spin,
      innerRadius: 8,
      pressureMaximumRadius: 12,
      gamma: 4 / 3,
      magneticAmplitude: 0.12,
      atmosphere: {density: 1e-4, pressure: 1e-6},
    })
    const solver = makeSphericalSolver({
      mass,
      spin,
      gamma: torus.gamma,
      r: [1.3, 25.3],
      theta: [0.4, Math.PI - 0.4],
      phi: [0, 2 * Math.PI],
      cells: [28, 12, 8],
      floors: {density: 1e-5, pressure: 1e-7},
      divergenceControl: 'uct',
      integrator: 'rk2',
      reconstruction: 'minmod',
      cfl: 0.25,
    })

    // Initialize equilibrium magnetized torus with a deterministic 1% m=1 azimuthal pressure perturbation
    // so non-axisymmetric 3D diagnostics are genuinely exercised while preserving exact ∇·(√γ B) = 0.
    solver.initializeWithVectorPotential(
      (r, th, phi) => {
        const base = torus.fluid(r, th)
        const perturbedP = base.rho > 2e-4 ? base.p * (1 + 0.01 * Math.cos(phi)) : base.p
        return {...base, p: perturbedP}
      },
      (r, th) => torus.vectorPotential(r, th),
    )

    const t0Beta = measurePlasmaBetaProfile(solver)
    const t0Asym = measureAccretionAsymmetries(solver, {radialCell: 12})
    const timeSamples: AccretionTimeSample[] = [
      captureAccretionTimeSample(solver, {mass, spin, polarHalfAngle: Math.PI / 4}),
    ]
    const conservationSnapshots = [captureConservationSnapshot(solver)]

    // Evolve for 24 real GRMHD RK2 steps on the 3D magnetized Kerr torus.
    const totalSteps = 24
    for (let step = 1; step <= totalSteps; step++) {
      solver.step()
      if (step % 4 === 0) {
        timeSamples.push(captureAccretionTimeSample(solver, {mass, spin, polarHalfAngle: Math.PI / 4}))
        conservationSnapshots.push(captureConservationSnapshot(solver))
      }
    }

    expect(solver.steps).toBe(totalSteps)
    expect(solver.time).toBeGreaterThan(2)

    // 1. MRI quality factors
    const mri = measureMriQualityFactors(solver)
    expect(mri.diskCellCount).toBeGreaterThan(0)
    expect(mri.massWeightedQTheta).toBeGreaterThan(0)
    expect(Number.isFinite(mri.massWeightedQPhi)).toBe(true)

    // 2. Magnetization structure
    const mag = measureMagnetizationProfile(solver)
    expect(mag.cold.max).toBeGreaterThan(0)
    expect(mag.hot.max).toBeGreaterThan(0)
    expect(mag.cold.max).toBeGreaterThanOrEqual(mag.hot.max)
    expect(mag.regimes.funnel.volumeFraction + mag.regimes.sheath.volumeFraction + mag.regimes.disk.volumeFraction).toBeCloseTo(1, 13)

    // 3. Plasma beta & differential-rotation toroidal winding (toroidal magnetic energy grows from initial poloidal seed)
    const beta = measurePlasmaBetaProfile(solver)
    expect(beta.integratedBeta).toBeGreaterThan(0)
    expect(Math.abs(beta.magneticEnergy.poloidal + beta.magneticEnergy.toroidal - beta.magneticEnergy.total) / beta.magneticEnergy.total).toBeLessThan(1e-13)
    expect(beta.magneticEnergy.toroidal).toBeGreaterThan(t0Beta.magneticEnergy.toroidal)

    // 4. Unbound outflow
    const unbound = measureUnboundOutflow(solver, {polarHalfAngle: Math.PI / 4})
    expect(Number.isFinite(unbound.extractionShell.massOutflowTotal)).toBe(true)
    expect(unbound.hydrodynamic.volumeFraction).toBeGreaterThanOrEqual(0)
    expect(unbound.mhd.volumeFraction).toBeGreaterThanOrEqual(0)

    // 5. Accretion efficiencies
    const eff = measureAccretionEfficiency(solver, {mass, spin, polarHalfAngle: Math.PI / 4})
    expect(eff.validAccretion).toBe(true)
    expect(eff.horizon.netAccretionRate).toBeGreaterThan(0)
    expect(eff.etaTotal).toBeCloseTo(eff.etaEm + eff.etaHd, 12)

    // 6. Angular shells
    const shells = measureAngularShellProfile(solver, {radialCells: [eff.horizonRadialCell, 12, solver.cells[0] - 1]})
    expect(shells.shells.length).toBe(3)
    expect(shells.domainCoverage.hasPolarCutout).toBe(true)
    for (const sh of shells.shells) {
      const {jet, wind, disk} = sh.zones
      expect(jet.electromagneticPower + wind.electromagneticPower + disk.electromagneticPower).toBeCloseTo(sh.totals.electromagneticPower, 12)
    }

    // 7. Hemispherical & azimuthal asymmetries
    const asym = measureAccretionAsymmetries(solver, {radialCell: 12, maxAzimuthalMode: 3})
    expect(asym.coarseAzimuthalWarning).toBe(false)
    expect(asym.azimuthalModes.shellDensity.modes.length).toBe(4) // m = 0, 1, 2, 3
    expect(asym.azimuthalModes.shellDensity.nonAxisymmetricPowerFraction).toBeGreaterThan(t0Asym.azimuthalModes.shellDensity.nonAxisymmetricPowerFraction)

    // 8. Sustained outflow vs transient: this short run is shorter than the causal crossing time (r_out − r_H ≈ 23 M),
    // so it must NOT make an unsupported claim of 'sustained' jet formation!
    const sustained = analyzeSustainedOutflow(timeSamples)
    expect(sustained.sampleCount).toBe(7)
    expect(sustained.classification).toBe('insufficient-duration')

    // 9. MAD magnetic flux saturation
    const mad = measureMadState(solver, {mass, spin})
    expect(mad.horizonRadialCell).toBe(eff.horizonRadialCell)
    expect(mad.oneHemisphereFluxHl).toBeGreaterThanOrEqual(0)
    expect(mad.regime).toBe('sane')
    expect(mad.phiBhGaussian).toBeLessThan(MAD_FLUX_THRESHOLD_GAUSSIAN)

    // 10. Mass, energy & floor conservation audit
    const audit = auditAccretionConservation(solver, {snapshots: conservationSnapshots})
    expect(audit.solverResiduals.massAndEnergyPass).toBe(true)
    expect(Math.abs(audit.solverResiduals.mass)).toBeLessThan(1e-11)
    expect(Math.abs(audit.solverResiduals.energy)).toBeLessThan(1e-11)
    expect(audit.magneticDivergence.pass).toBe(true)
    expect(audit.magneticDivergence.normalizedMaxDivB).toBeLessThan(1e-12)
    expect(audit.floorAudit.cumulativeRecoveryFailures).toBe(0)
    expect(audit.intervalAudit).toBeDefined()
    expect(audit.status).not.toBe('fail')
  })

  test('evolves a magnetized Kerr torus past the causal light-crossing time (t ≥ 25 M) and audits horizon flux and outflow persistence', () => {
    const mass = 1
    const spin = 0.9
    const torus = createKerrTorus({
      mass,
      spin,
      innerRadius: 7.5,
      pressureMaximumRadius: 11.5,
      gamma: 4 / 3,
      magneticAmplitude: 0.1,
      atmosphere: {density: 1e-4, pressure: 1e-6},
    })
    const solver = makeSphericalSolver({
      mass,
      spin,
      gamma: torus.gamma,
      r: [1.3, 21.3],
      theta: [0.4, Math.PI - 0.4],
      phi: [0, 2 * Math.PI],
      cells: [24, 12, 4],
      floors: {density: 1e-5, pressure: 1e-7},
      divergenceControl: 'uct',
      integrator: 'rk2',
      reconstruction: 'minmod',
      cfl: 0.25,
    })
    initializeKerrTorus(solver, torus)

    const samples: AccretionTimeSample[] = [
      captureAccretionTimeSample(solver, {mass, spin, polarHalfAngle: Math.PI / 4}),
    ]
    const conservation = [captureConservationSnapshot(solver)]
    for (let k = 1; k <= 10; k++) {
      solver.advanceTo(k * 2.5, {maxSteps: 500})
      samples.push(captureAccretionTimeSample(solver, {mass, spin, polarHalfAngle: Math.PI / 4}))
      conservation.push(captureConservationSnapshot(solver))
    }

    expect(solver.time).toBeCloseTo(25, 10)
    const persistence = analyzeSustainedOutflow(samples)
    expect(persistence.exceedsCausalCrossingTime).toBe(true)
    expect(persistence.postTransientSampleCount).toBeGreaterThanOrEqual(4)
    expect(persistence.classification).toBe('no-outflow')

    const audit = auditAccretionConservation(solver, {snapshots: conservation})
    expect(audit.solverResiduals.massAndEnergyPass).toBe(true)
    expect(audit.magneticDivergence.pass).toBe(true)
    expect(audit.magneticDivergence.normalizedMaxDivB).toBeLessThan(1e-12)
    expect(audit.status).not.toBe('fail')

    // Axisymmetric torus with poloidal loop preserves exact axisymmetry and N/S symmetry through t = 25 M.
    const asym = measureAccretionAsymmetries(solver, {radialCell: 10})
    expect(asym.coarseAzimuthalWarning).toBe(true)
    expect(asym.azimuthalModes.shellDensity.nonAxisymmetricPowerFraction).toBeLessThan(1e-12)
    expect(Math.abs(asym.hemispherical.volumeRestMass.asymmetryIndex)).toBeLessThan(1e-12)
  })
})

describe('Accretion diagnostics — input validation & utilities', () => {
  test('rejects invalid spherical domains, bad indices, invalid thresholds and non-monotonic time series', () => {
    const badPhi = new KerrFluid3D({
      metric: sphericalKerrSchildMetric(1, 0),
      eos: idealGasEos3D(4 / 3),
      domain: {x1: [4, 10], x2: [0.8, Math.PI - 0.8], x3: [0, 3 * Math.PI]},
      cells: [4, 4, 4],
    })
    expect(() => validateSphericalAccretionGrid(badPhi)).toThrow(KerrFluidError)

    const valid = makeSphericalSolver({r: [4, 10], theta: [0.8, Math.PI - 0.8], cells: [4, 4, 4], divergenceControl: 'none'})
    valid.initialize(() => ({rho: 1, p: 0.1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}))
    expect(() => measureAccretionAsymmetries(valid, {radialCell: 99})).toThrow(KerrFluidError)
    expect(() => measureAngularShellProfile(valid, {jetHalfAngle: 1.0, windHalfAngle: 0.5})).toThrow(KerrFluidError)
    expect(() => measureMadState(valid, {mass: 1, spin: 0.9})).toThrow(KerrFluidError) // horizon 1.436 < rMin = 4
    expect(() => analyzeSustainedOutflow([])).toThrow(KerrFluidError)
    expect(() => analyzeSustainedOutflow([
      {
        time: 5, horizonMassInflow: 1, horizonNetAccretionRate: 1, horizonEmPower: 0, horizonNetPower: 0,
        outerPolarEmPower: 0, outerPolarNetPower: 0, outerPolarUnboundMassOutflow: 0,
      },
      {
        time: 5, horizonMassInflow: 1, horizonNetAccretionRate: 1, horizonEmPower: 0, horizonNetPower: 0,
        outerPolarEmPower: 0, outerPolarNetPower: 0, outerPolarUnboundMassOutflow: 0,
      },
    ])).toThrow(KerrFluidError)

    expect(weightedQuantile([{value: 10, weight: 1}, {value: 20, weight: 1}], 0.5)).toBeCloseTo(15, 13)
    expect(Number.isNaN(weightedQuantile([], 0.5))).toBe(true)
  })
})
