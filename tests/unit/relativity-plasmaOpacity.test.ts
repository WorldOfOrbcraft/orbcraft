// Focused unit & integration tests for all 10 capabilities of src/physics/relativity/plasmaOpacity.ts.
import {expect, test} from 'bun:test'
import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS as C} from '../../src/core/physicalConstants'
import {
  BOLTZMANN_CONSTANT_JK as K,
  PLANCK_CONSTANT_JS as H,
  integrateTransfer,
  planckSpecificIntensity,
  type TransferRays,
} from '../../src/physics/relativity/transfer'
import {FREE_FREE_COEFFICIENT_SI, freeFreeAbsorption} from '../../src/physics/relativity/transferMedia'
import {integrateAdaptive} from '../../src/physics/relativity/transferQuadrature'
import {bandThermalModel, planckBandFraction} from '../../src/physics/relativity/radiationBands'
import {KerrFluid3D} from '../../src/physics/relativity/kerrFluidSolver'
import {minkowski3DMetric} from '../../src/physics/relativity/kerrFluidMetric'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'
import {idealGasEos} from '../../src/physics/relativity/grmhd'
import {solveImplicitCoupledSource} from '../../src/physics/relativity/radM1Source'
import {MultigroupKerrRadiation3D} from '../../src/physics/relativity/kerrRadiation'
import {
  ATOMIC_MASS_UNIT_KG,
  CLASSICAL_ELECTRON_RADIUS_M,
  plasmaOpacity,
  EULER_MASCHERONI,
  HELIUM_I_IONIZATION_ENERGY_J,
  HELIUM_II_IONIZATION_ENERGY_J,
  HYDROGEN_IONIZATION_ENERGY_J,
  PURE_HYDROGEN_COMPOSITION,
  RYDBERG_ENERGY_J,
  SOLAR_COMPOSITION,
  assessPlasmaOpacityValidity,
  blackHoleUnitScale,
  bolometricMeanOpacities,
  boundFreeThermal,
  boundFreeThresholdsHz,
  createAccretionUnitScale,
  createGreyPlasmaThermalModel,
  createPlasmaRadiationBands,
  diagnosePlasmaOpacityRegime,
  electronScatteringOpacity,
  findScatteringAbsorptionCrossoverHz,
  freeFreeBolometricCoolingWm3,
  freeFreeGauntFactor,
  freeFreeThermal,
  groupMeanOpacities,
  hydrogenicPhotoionizationCrossSectionM2,
  hydrogenicThresholdHz,
  integratePlasmaOpticalDepth,
  integratePlasmaOpticalDepthProfile,
  kleinNishinaCrossSectionM2,
  kleinNishinaDifferentialM2Sr,
  kleinNishinaFactor,
  kleinNishinaTransportCrossSectionM2,
  locatePhotosphereSpectrum,
  locatePlasmaPhotosphere,
  locateRosselandPhotosphere,
  modifiedBlackbodyFluxWm2Hz,
  modifiedBlackbodyIntensity,
  plasmaOpacityAt,
  plasmaOpacitySpectrumInto,
  plasmaState,
  plasmaTransferMedium,
  rosselandBandFraction,
  sahaHydrogenHelium,
  scaledBesselK0,
  thermalRosselandScatteringFactor,
  thomsonCrossSectionM2,
} from '../../src/physics/relativity'
const {ELECTRON_MASS_KG,ELECTRON_REST_ENERGY_J,RADIATION_CONSTANT_JM3K4,THOMSON_CROSS_SECTION_M2}=plasmaOpacity

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
const SOLAR_MASS_KG = 1.98847e30

// ───────────────────────── Capability 1: Plasma composition & Saha H/He ionization ─────────────────────────

test('Cap 1: fully ionized and coupled Saha H/He states satisfy exact conservation, charge neutrality, and Saha ratios', () => {
  const pureH = plasmaState({rhoKgM3: 1e-2, temperatureK: 1e7, composition: PURE_HYDROGEN_COMPOSITION})
  expect(rel(pureH.meanMolecularWeight, 0.5039)).toBeLessThan(1e-3)
  expect(rel(pureH.meanMolecularWeightPerElectron, 1.0078)).toBeLessThan(1e-3)
  expect(rel(pureH.electronDensityM3, pureH.hydrogenIonM3)).toBeLessThan(1e-14)
  expect(pureH.hydrogenNeutralM3).toBe(0)

  const solar = plasmaState({rhoKgM3: 1e-3, temperatureK: 1e7, composition: SOLAR_COMPOSITION})
  const chargeSum = solar.chargedIons.reduce((s, ion) => s + ion.charge * ion.densityM3, 0)
  expect(rel(solar.electronDensityM3, chargeSum)).toBeLessThan(1e-14)
  expect(solar.meanMolecularWeight).toBeGreaterThan(0.6)
  expect(solar.meanMolecularWeight).toBeLessThan(0.63)

  // Coupled Saha equilibrium across partial-ionization temperatures
  const rho = 1e-5
  for (const T of [6000, 12000, 25000, 50000]) {
    const s = sahaHydrogenHelium(rho, T, SOLAR_COMPOSITION)
    const st = plasmaState({rhoKgM3: rho, temperatureK: T, composition: SOLAR_COMPOSITION, ionization: 'saha'})
    expect(rel(s.hydrogenNeutralM3 + s.hydrogenIonM3, st.hydrogenTotalM3)).toBeLessThan(1e-14)
    expect(rel(s.heliumNeutralM3 + s.heliumSingleIonM3 + s.heliumDoubleIonM3, st.heliumTotalM3)).toBeLessThan(1e-14)
    const neCheck = s.hydrogenIonM3 + s.heliumSingleIonM3 + 2 * s.heliumDoubleIonM3
    expect(rel(s.electronDensityM3, neCheck)).toBeLessThan(1e-13)

    const q = ((2 * Math.PI * ELECTRON_MASS_KG * K * T) / (H * H)) ** 1.5
    const kH = q * Math.exp(-HYDROGEN_IONIZATION_ENERGY_J / (K * T))
    const kHe1 = 4 * q * Math.exp(-HELIUM_I_IONIZATION_ENERGY_J / (K * T))
    const kHe2 = q * Math.exp(-HELIUM_II_IONIZATION_ENERGY_J / (K * T))
    if (s.hydrogenNeutralM3 > 0 && s.hydrogenIonM3 > 0) {
      expect(rel((s.hydrogenIonM3 * s.electronDensityM3) / s.hydrogenNeutralM3, kH)).toBeLessThan(1e-12)
    }
    if (s.heliumNeutralM3 > 0 && s.heliumSingleIonM3 > 0) {
      expect(rel((s.heliumSingleIonM3 * s.electronDensityM3) / s.heliumNeutralM3, kHe1)).toBeLessThan(1e-12)
    }
    if (s.heliumSingleIonM3 > 0 && s.heliumDoubleIonM3 > 0) {
      expect(rel((s.heliumDoubleIonM3 * s.electronDensityM3) / s.heliumSingleIonM3, kHe2)).toBeLessThan(1e-12)
    }
  }

  // Physical progression: neutral at 3000 K, ionized H at 20000 K, fully stripped at 1e6 K
  expect(sahaHydrogenHelium(1e-5, 3000, SOLAR_COMPOSITION).hydrogenIonizedFraction).toBeLessThan(1e-3)
  expect(sahaHydrogenHelium(1e-5, 20000, SOLAR_COMPOSITION).hydrogenIonizedFraction).toBeGreaterThan(0.99)
  expect(sahaHydrogenHelium(1e-5, 1e6, SOLAR_COMPOSITION).heliumDoubleIonFraction).toBeGreaterThan(0.9999)

  // Validation and immutability
  const comp = {hydrogenMassFraction: 0.7, heliumMassFraction: 0.3}
  const snap = {...comp}
  plasmaState({rhoKgM3: 1e-3, temperatureK: 1e6, composition: comp})
  expect(comp).toEqual(snap)
  expect(() => plasmaState({rhoKgM3: 0, temperatureK: 1e6})).toThrow(RangeError)
  expect(() => plasmaState({rhoKgM3: 1, temperatureK: -5})).toThrow(RangeError)
  expect(() => plasmaState({rhoKgM3: 1, temperatureK: 1e6, composition: {hydrogenMassFraction: 0.8, heliumMassFraction: 0.5}})).toThrow(RangeError)
})

// ───────────────────────── Capability 2: Thermal free-free Gaunt, opacity, emission, cooling ─────────────────────────

test('Cap 2: scaledBesselK0, free-free Gaunt regimes, Kirchhoff law, and bolometric bremsstrahlung cooling', () => {
  // Continuity of scaledBesselK0 across x = 2 seam and asymptotics
  expect(rel(scaledBesselK0(2 - 1e-9), scaledBesselK0(2 + 1e-9))).toBeLessThan(1e-8)
  expect(rel(scaledBesselK0(1e-6), -Math.log(0.5e-6) - EULER_MASCHERONI)).toBeLessThan(1e-5)
  expect(rel(scaledBesselK0(1e4), Math.sqrt(Math.PI / 2e4))).toBeLessThan(1e-4)

  // Born Gaunt factor asymptotics: low u -> (√3/π)(ln(4/u) - γ_E), high u -> √(3/(π u))
  const T = 1e8
  const kToH = (K * T) / H
  const uLow = 1e-4
  expect(
    rel(freeFreeGauntFactor(uLow * kToH, T, 1, 'born'), (Math.sqrt(3) / Math.PI) * (Math.log(4 / uLow) - EULER_MASCHERONI)),
  ).toBeLessThan(5e-4)
  const uHigh = 500
  expect(rel(freeFreeGauntFactor(uHigh * kToH, T, 1, 'born'), Math.sqrt(3 / (Math.PI * uHigh)))).toBeLessThan(5e-3)

  // Elwert-Born matches Born when γ² = Z² Ry / kT ≪ 1, and enhances toward Kramers ~ 1 when γ² ≫ 1
  expect(rel(freeFreeGauntFactor(2 * kToH, 1e9, 1, 'elwert-born'), freeFreeGauntFactor(2 * kToH, 1e9, 1, 'born'))).toBeLessThan(2e-2)
  const gCoolElwert = freeFreeGauntFactor(5 * ((K * 5000) / H), 5000, 1, 'elwert-born')
  expect(gCoolElwert).toBeGreaterThan(0.95)
  expect(gCoolElwert).toBeLessThan(1.25)

  // Classical-radio matches Oster low-u classical formula at high γ
  const tCool = 1e4
  const nuRadio = 1e9
  const uRadio = (H * nuRadio) / (K * tCool)
  const gammaCool = Math.sqrt(RYDBERG_ENERGY_J / (K * tCool))
  const osterExpected = (Math.sqrt(3) / Math.PI) * (Math.log(4 / (uRadio * gammaCool)) - 2.5 * EULER_MASCHERONI)
  expect(rel(freeFreeGauntFactor(nuRadio, tCool, 1, 'classical-radio'), osterExpected)).toBeLessThan(5e-3)

  // Reuse / exact identity with transferMedia.freeFreeAbsorption and Kirchhoff's law j = α B_ν
  const stH = plasmaState({rhoKgM3: 1e-3, temperatureK: 1e7, composition: PURE_HYDROGEN_COMPOSITION})
  for (const u of [1e-3, 0.5, 3, 25]) {
    const nu = (u * K * stH.temperatureK) / H
    const ff = freeFreeThermal(nu, stH, 'born')
    const g = freeFreeGauntFactor(nu, stH.temperatureK, 1, 'born')
    const alphaRef = freeFreeAbsorption(nu, stH.temperatureK, stH.electronDensityM3, stH.hydrogenIonM3, 1, g)
    expect(rel(ff.absorptionM1, alphaRef)).toBeLessThan(1e-14)
    expect(rel(ff.emissivityWm3HzSr, ff.absorptionM1 * planckSpecificIntensity(nu, stH.temperatureK))).toBeLessThan(1e-14)
  }
  // Extreme Wien tail stays finite and non-NaN
  const ffWien = freeFreeThermal((900 * K * stH.temperatureK) / H, stH, 'born')
  expect(Number.isFinite(ffWien.absorptionM1)).toBe(true)
  expect(ffWien.emissivityWm3HzSr).toBe(0)

  // Bolometric cooling ε_ff = 4π ∫_0^∞ j_{ν,ff} dν verified by direct numerical integration
  const stMix = plasmaState({rhoKgM3: 1e-4, temperatureK: 3e7, composition: SOLAR_COMPOSITION})
  for (const model of ['kramers', 'born'] as const) {
    const bol = freeFreeBolometricCoolingWm3(stMix, model)
    const nuScale = (K * stMix.temperatureK) / H
    const integral =
      integrateAdaptive(u => freeFreeThermal(u * nuScale, stMix, model).emissivityWm3HzSr, 0, 1, {relTol: 1e-10}).value +
      integrateAdaptive(u => freeFreeThermal(u * nuScale, stMix, model).emissivityWm3HzSr, 1, 12, {relTol: 1e-10}).value +
      integrateAdaptive(u => freeFreeThermal(u * nuScale, stMix, model).emissivityWm3HzSr, 12, 45, {relTol: 1e-10}).value
    const numericCooling = 4 * Math.PI * nuScale * integral
    expect(rel(bol.coolingRateWm3, numericCooling)).toBeLessThan(1e-9)
  }
  // Check R&L eq. 5.15b prefactor (~1.425e-40 W m³ K^{-1/2})
  const rlPrefactor =
    ((8 * Math.PI * K) / (C * C)) * FREE_FREE_COEFFICIENT_SI
  expect(rel(rlPrefactor, 1.425e-40)).toBeLessThan(1e-3)
})

// ───────────────────────── Capability 3: Defensible bound-free photoionization ─────────────────────────

test('Cap 3: exact Stobbe 1s & Kramers bound-free cross-sections, edges, Kirchhoff, and Milne recombination relation', () => {
  const nuLyman = hydrogenicThresholdHz(1, 1)
  const nuBalmer = hydrogenicThresholdHz(1, 2)
  const nuHeII = hydrogenicThresholdHz(2, 1)
  expect(rel(C / nuLyman, 91.175e-9)).toBeLessThan(1e-3)
  expect(rel(nuLyman / nuBalmer, 4)).toBeLessThan(1e-14)
  expect(rel(nuHeII / nuLyman, 4.00177)).toBeLessThan(1e-3) // exact NIST He II / H I reduced-mass ratio

  // Strictly zero below threshold; exact 6.304 Mb / Z² at 1s threshold
  expect(hydrogenicPhotoionizationCrossSectionM2(1, 1, nuLyman * 0.999999)).toBe(0)
  const sigH1 = hydrogenicPhotoionizationCrossSectionM2(1, 1, nuLyman, true)
  const sigH1Kramers = hydrogenicPhotoionizationCrossSectionM2(1, 1, nuLyman, false)
  expect(rel(sigH1, 6.3043e-22)).toBeLessThan(1e-4)
  expect(rel(sigH1 / sigH1Kramers, 8 * Math.PI * Math.sqrt(3) * Math.exp(-4))).toBeLessThan(1e-14)
  // Smooth limit right above threshold
  expect(rel(hydrogenicPhotoionizationCrossSectionM2(1, 1, nuLyman * (1 + 1e-10), true), sigH1)).toBeLessThan(1e-8)
  // High-energy Stobbe Born scaling σ_{1s} ∝ ν^{-7/2} vs Kramers ν^{-3}
  const sA = hydrogenicPhotoionizationCrossSectionM2(1, 1, 1e4 * nuLyman, true)
  const sB = hydrogenicPhotoionizationCrossSectionM2(1, 1, 4e4 * nuLyman, true)
  expect(rel(sA / sB, 4 ** 3.5)).toBeLessThan(5e-2)
  // Z^{-2} scaling at each ion's own threshold
  expect(rel(hydrogenicPhotoionizationCrossSectionM2(2, 1, nuHeII, true), sigH1 / 4)).toBeLessThan(1e-14)

  // Bound-free jumps across Balmer & Lyman edges in Saha plasma + exact Milne detailed-balance check
  const st = plasmaState({rhoKgM3: 1e-6, temperatureK: 12000, composition: PURE_HYDROGEN_COMPOSITION, ionization: 'saha'})
  const belowBalmer = boundFreeThermal(nuBalmer * 0.999, st)
  const aboveBalmer = boundFreeThermal(nuBalmer * 1.001, st)
  expect(aboveBalmer.absorptionM1).toBeGreaterThan(belowBalmer.absorptionM1 * 2)
  const belowLyman = boundFreeThermal(nuLyman * 0.999, st)
  const aboveLyman = boundFreeThermal(nuLyman * 1.001, st)
  expect(aboveLyman.absorptionM1).toBeGreaterThan(belowLyman.absorptionM1 * 100)
  expect(rel(aboveLyman.emissivityWm3HzSr, aboveLyman.absorptionM1 * planckSpecificIntensity(nuLyman * 1.001, st.temperatureK))).toBeLessThan(1e-14)

  // Milne relation for n = 1 only (partition function U = g_1 = 2):
  // j_{ν,fb}^{(1)} = (h ν / 4π) n_e n_p (h² / (2π m_e k T))^{3/2} (g_1 / g_p) (2 ν² / c²) σ_1(ν) exp(-(hν - I_H)/kT)
  const nuTest = 1.8 * nuLyman
  const bf1 = boundFreeThermal(nuTest, st, {maxPrincipalQuantumNumber: 1, exactGroundStateStobbe: true})
  const sigma1 = hydrogenicPhotoionizationCrossSectionM2(1, 1, nuTest, true)
  const sahaFactor = ((H * H) / (2 * Math.PI * ELECTRON_MASS_KG * K * st.temperatureK)) ** 1.5
  const milneJ =
    ((2 * H * nuTest ** 3) / (C * C)) *
    st.electronDensityM3 *
    st.hydrogenIonM3 *
    sahaFactor *
    sigma1 *
    Math.exp(-(H * nuTest - HYDROGEN_IONIZATION_ENERGY_J) / (K * st.temperatureK))
  expect(rel(bf1.emissivityWm3HzSr, milneJ)).toBeLessThan(1e-12)

  // Hydrogen-like Fe XXVI K-edge in hot corona + threshold collector
  const hotCorona = plasmaState({rhoKgM3: 1e-8, temperatureK: 5e7, composition: SOLAR_COMPOSITION, ionization: 'fully-ionized'})
  const bfOpts = {hydrogenicMetals: [{label: 'Fe XXVI', atomicNumber: 26, abundanceByNumber: 3e-5}]}
  const nuFeK = hydrogenicThresholdHz(26, 1)
  expect(boundFreeThresholdsHz(hotCorona, bfOpts)).toContain(nuFeK)
  expect(boundFreeThermal(nuFeK * 0.99, hotCorona, bfOpts).absorptionM1).toBeLessThan(
    boundFreeThermal(nuFeK * 1.01, hotCorona, bfOpts).absorptionM1,
  )
})

// ───────────────────────── Capability 4: Thomson & Klein-Nishina electron scattering ─────────────────────────

test('Cap 4: Thomson, Klein-Nishina total/differential/transport cross-sections and thermal Rosseland factor', () => {
  expect(rel(thomsonCrossSectionM2(), 6.6524587051e-29)).toBeLessThan(1e-9)
  expect(kleinNishinaFactor(0)).toBe(1)

  // Continuity across the x = 0.05 series/closed-form transition
  expect(rel(kleinNishinaFactor(0.05 - 1e-12), kleinNishinaFactor(0.05 + 1e-12))).toBeLessThan(1e-10)

  // Small-x Taylor expansion: 1 - 2x + (26/5)x² - (133/10)x³
  for (const x of [1e-6, 1e-3, 0.02]) {
    const poly = 1 - 2 * x + (26 / 5) * x * x - (133 / 10) * x ** 3 + (1144 / 35) * x ** 4
    expect(Math.abs(kleinNishinaFactor(x) - poly)).toBeLessThan(100 * x ** 5 + 1e-15)
  }

  // Ultra-relativistic limit: (3 / 8x)(ln(2x) + 1/2)
  const xBig = 1e4
  expect(rel(kleinNishinaFactor(xBig), (3 / (8 * xBig)) * (Math.log(2 * xBig) + 0.5))).toBeLessThan(5e-4)

  // Differential cross-section: Thomson symmetry + exact angular integral = σ_KN(ν)
  expect(rel(kleinNishinaDifferentialM2Sr(0, 1), CLASSICAL_ELECTRON_RADIUS_M ** 2)).toBeLessThan(1e-14)
  expect(rel(kleinNishinaDifferentialM2Sr(0, 0), 0.5 * CLASSICAL_ELECTRON_RADIUS_M ** 2)).toBeLessThan(1e-14)
  for (const x of [0, 0.1, 1, 10]) {
    const nu = (x * ELECTRON_REST_ENERGY_J) / H
    const integrated = 2 * Math.PI * integrateAdaptive(mu => kleinNishinaDifferentialM2Sr(nu, mu), -1, 1, {relTol: 1e-12}).value
    expect(rel(integrated, kleinNishinaCrossSectionM2(nu))).toBeLessThan(1e-11)
  }

  // Transport cross-section: σ_tr(0) = σ_T, small-x = 1 - (14/5)x, strictly below σ_KN for x > 0
  expect(rel(kleinNishinaTransportCrossSectionM2(0), THOMSON_CROSS_SECTION_M2)).toBeLessThan(1e-14)
  const xSmall = 1e-3
  const nuSmall = (xSmall * ELECTRON_REST_ENERGY_J) / H
  expect(rel(kleinNishinaTransportCrossSectionM2(nuSmall) / THOMSON_CROSS_SECTION_M2, 1 - (14 / 5) * xSmall)).toBeLessThan(2e-5)
  for (const x of [0.05, 0.5, 5, 100]) {
    const nu = (x * ELECTRON_REST_ENERGY_J) / H
    expect(kleinNishinaTransportCrossSectionM2(nu)).toBeLessThan(kleinNishinaCrossSectionM2(nu))
  }

  // Electron scattering mass opacity for fully ionized solar plasma (~0.02(1+X) = 0.034 m²/kg)
  const st = plasmaState({rhoKgM3: 1e-2, temperatureK: 1e7, composition: SOLAR_COMPOSITION})
  const sc = electronScatteringOpacity(1e15, st, 'thomson')
  expect(rel(sc.massOpacityM2Kg, 0.02 * (1 + SOLAR_COMPOSITION.hydrogenMassFraction))).toBeLessThan(2e-2)

  // Paczyński (1983) relativistic thermal Rosseland scattering factor
  expect(thermalRosselandScatteringFactor(1e6)).toBeGreaterThan(0.99)
  expect(thermalRosselandScatteringFactor(4.5e8)).toBeCloseTo(0.5, 14)
  expect(thermalRosselandScatteringFactor(3e9)).toBeLessThan(0.2)
})

// ───────────────────────── Capability 5: Mixture model & TransferMedium adapter ─────────────────────────

test('Cap 5: mixture identities, batch spectrum immutability, and integration with integrateTransfer', () => {
  const st = plasmaState({rhoKgM3: 1e-4, temperatureK: 1.5e4, composition: SOLAR_COMPOSITION, ionization: 'saha'})
  const freqs = Float64Array.of(1e12, 1e14, 1e15, 5e15, 1e17)
  const freqsBefore = freqs.slice()
  const out = {
    absorptionM1: new Float64Array(freqs.length),
    scatteringM1: new Float64Array(freqs.length),
    effectiveAbsorptionM1: new Float64Array(freqs.length),
    thermalEmissivityWm3HzSr: new Float64Array(freqs.length),
  }
  plasmaOpacitySpectrumInto(freqs, st, out)
  expect(freqs).toEqual(freqsBefore)

  for (let i = 0; i < freqs.length; i++) {
    const pt = plasmaOpacityAt(freqs[i]!, st)
    expect(out.absorptionM1[i]).toBe(pt.absorptionM1)
    expect(out.scatteringM1[i]).toBe(pt.scatteringM1)
    expect(rel(pt.absorptionM1 + pt.scatteringM1, pt.extinctionM1)).toBeLessThan(1e-14)
    expect(Math.abs(pt.singleScatteringAlbedo + pt.destructionProbability - 1)).toBeLessThan(1e-14)
    expect(rel(pt.effectiveAbsorptionM1, Math.sqrt(pt.absorptionM1 * pt.extinctionM1))).toBeLessThan(1e-14)
    expect(rel(pt.thermalEmissivityWm3HzSr, pt.absorptionM1 * planckSpecificIntensity(freqs[i]!, st.temperatureK))).toBeLessThan(1e-14)
  }

  // End-to-end integration with transfer.ts integrateTransfer
  const T = 5e6
  const rho = 1e-2
  const g = 0.72
  const nuObs = Float64Array.of(1e12, 1e15)
  const mediumAbs = plasmaTransferMedium({rhoKgM3: rho, temperatureK: T, composition: PURE_HYDROGEN_COMPOSITION})
  const thickRays: TransferRays = {
    rayOffsets: Uint32Array.of(0, 1),
    pathM: Float64Array.of(1e14),
    redshift: Float64Array.of(g),
  }
  const intensityThick = new Float64Array(2)
  integrateTransfer({nuObsHz: nuObs, rays: thickRays, medium: mediumAbs, out: intensityThick})
  // Optically thick LTE plasma reproduces redshifted blackbody B_ν(g T)
  expect(rel(intensityThick[0]!, planckSpecificIntensity(nuObs[0]!, g * T))).toBeLessThan(1e-12)

  // Extinction-attenuation mode attenuates background sky by exp(-(α_a + α_s) L)
  const mediumExt = plasmaTransferMedium({
    rhoKgM3: rho,
    temperatureK: T,
    composition: PURE_HYDROGEN_COMPOSITION,
    transferMode: 'extinction-attenuation',
  })
  const nuXray = Float64Array.of(1e18)
  const len = 1e4
  const skyIntensity = 1e-3
  const sky = {specificIntensity: () => skyIntensity}
  const outAtten = new Float64Array(1)
  const depthOut = new Float64Array(1)
  integrateTransfer({
    nuObsHz: nuXray,
    rays: {rayOffsets: Uint32Array.of(0, 1), pathM: Float64Array.of(len), redshift: Float64Array.of(1)},
    medium: mediumExt,
    surface: {emitter: sky, redshift: Float64Array.of(1)},
    out: outAtten,
    opticalDepth: depthOut,
  })
  const ptX = plasmaOpacityAt(1e18, plasmaState({rhoKgM3: rho, temperatureK: T, composition: PURE_HYDROGEN_COMPOSITION}))
  expect(rel(depthOut[0]!, ptX.extinctionM1 * len)).toBeLessThan(1e-13)
  expect(rel(outAtten[0]!, skyIntensity * Math.exp(-ptX.extinctionM1 * len) + ptX.thermalEmissivityWm3HzSr * len * (-Math.expm1(-ptX.extinctionM1 * len) / (ptX.extinctionM1 * len)))).toBeLessThan(1e-12)
})

// ───────────────────────── Capability 6: Optical depths & modified blackbody ─────────────────────────

test('Cap 6: continuous/discrete optical depths on stratified atmospheres and modified blackbody limits', () => {
  // Exponential vertical atmosphere ρ(z) = ρ_0 exp(-z / H), isothermal T
  const rho0 = 1e-3
  const Hscale = 1e6
  const L = 4 * Hscale
  const T = 1e7
  const nu = 1e16
  const baseState = plasmaState({rhoKgM3: rho0, temperatureK: T, composition: PURE_HYDROGEN_COMPOSITION})
  const basePt = plasmaOpacityAt(nu, baseState, {freeFreeGaunt: 'kramers', scatteringModel: 'thomson'})

  const cont = integratePlasmaOpticalDepth({
    frequencyHz: nu,
    startM: 0,
    endM: L,
    profile: z => ({rhoKgM3: rho0 * Math.exp(-z / Hscale), temperatureK: T}),
    model: {composition: PURE_HYDROGEN_COMPOSITION, freeFreeGaunt: 'kramers', scatteringModel: 'thomson'},
  })
  // Exact analytic integrals: α_s ∝ ρ => H(1 - e^{-L/H}); α_ff ∝ ρ² => (H/2)(1 - e^{-2L/H})
  const exactTauS = basePt.scatteringM1 * Hscale * (1 - Math.exp(-L / Hscale))
  const exactTauA = basePt.absorptionM1 * (Hscale / 2) * (1 - Math.exp(-2 * L / Hscale))
  expect(rel(cont.scatteringDepth, exactTauS)).toBeLessThan(1e-10)
  expect(rel(cont.absorptionDepth, exactTauA)).toBeLessThan(1e-10)
  expect(rel(cont.extinctionDepth, exactTauS + exactTauA)).toBeLessThan(1e-10)
  expect(cont.effectiveDepth).toBeGreaterThan(cont.absorptionDepth)
  expect(cont.effectiveDepth).toBeLessThan(cont.extinctionDepth)

  // Discrete trapezoidal profile converges to continuous integral and does not mutate input
  const samples = Array.from({length: 401}, (_, i) => {
    const z = (L * i) / 400
    return {positionM: z, rhoKgM3: rho0 * Math.exp(-z / Hscale), temperatureK: T}
  })
  const snapshot = samples.map(s => ({...s}))
  const disc = integratePlasmaOpticalDepthProfile(nu, samples, {
    composition: PURE_HYDROGEN_COMPOSITION,
    freeFreeGaunt: 'kramers',
    scatteringModel: 'thomson',
  })
  expect(samples).toEqual(snapshot)
  expect(rel(disc.scatteringDepth, exactTauS)).toBeLessThan(2e-4)
  expect(rel(disc.absorptionDepth, exactTauA)).toBeLessThan(5e-4)

  // Modified blackbody emergence: pure absorption -> π B_ν(T); scattering-dominated -> 2√ε/(1+√ε) π B_ν(T)
  const modPureAbs = modifiedBlackbodyFluxWm2Hz(1e15, baseState, {includeScattering: false})
  expect(rel(modPureAbs.emergentFluxWm2Hz, modPureAbs.blackbodyFluxWm2Hz)).toBeLessThan(1e-14)
  expect(modPureAbs.suppressionFactor).toBe(1)

  const modScatt = modifiedBlackbodyFluxWm2Hz(1e17, baseState)
  expect(modScatt.destructionProbability).toBeLessThan(1e-3)
  expect(modScatt.suppressionFactor).toBeLessThan(0.1)
  const expectedFactor = (2 * Math.sqrt(modScatt.destructionProbability)) / (1 + Math.sqrt(modScatt.destructionProbability))
  expect(rel(modScatt.suppressionFactor, expectedFactor)).toBeLessThan(1e-14)
  expect(rel(modifiedBlackbodyIntensity(1e17, baseState), modScatt.emergentIntensityWm2HzSr)).toBeLessThan(1e-14)

  // Finite slab increases monotonically with halfThicknessM toward the semi-infinite limit
  const thinSlab = modifiedBlackbodyFluxWm2Hz(1e17, baseState, {halfThicknessM: 1e4})
  const midSlab = modifiedBlackbodyFluxWm2Hz(1e17, baseState, {halfThicknessM: 1e7})
  expect(thinSlab.emergentFluxWm2Hz).toBeLessThan(midSlab.emergentFluxWm2Hz)
  expect(midSlab.emergentFluxWm2Hz).toBeLessThanOrEqual(modScatt.emergentFluxWm2Hz)
})

// ───────────────────────── Capability 7: Photosphere & thermalization surface locator ─────────────────────────

test('Cap 7: monochromatic extinction/thermalization and Rosseland photosphere locators', () => {
  // Inward-increasing exponential atmosphere ρ(s) = ρ_surf exp(s / H), T(s) = T_surf (1 + s / H)
  const rhoSurf = 1e-6
  const tSurf = 5e5
  const Hscale = 1e6
  const depthM = 12 * Hscale
  const model = {composition: PURE_HYDROGEN_COMPOSITION, scatteringModel: 'thomson' as const}

  // Exact analytic Thomson photosphere: ∫_0^s α_0 e^{u/H} du = α_0 H (e^{s/H} - 1) = 2/3
  const alpha0S = electronScatteringOpacity(
    1e16,
    plasmaState({rhoKgM3: rhoSurf, temperatureK: tSurf, composition: PURE_HYDROGEN_COMPOSITION}),
    'thomson',
  ).scatteringM1
  const exactSPh = Hscale * Math.log(1 + (2 / 3) / (alpha0S * Hscale))
  const foundScatt = locatePlasmaPhotosphere({
    frequencyHz: 1e16,
    criterion: 'scattering',
    targetOpticalDepth: 2 / 3,
    startM: 0,
    endM: depthM,
    profile: s => ({rhoKgM3: rhoSurf * Math.exp(s / Hscale), temperatureK: tSurf * (1 + s / Hscale)}),
    model,
  })
  expect(foundScatt.reached).toBe(true)
  expect(rel(foundScatt.positionM!, exactSPh)).toBeLessThan(1e-8)

  // Scattering-dominated atmosphere: thermalization (effective) photosphere lies DEEPER (hotter) than last-scattering surface
  const phExt = locatePlasmaPhotosphere({
    frequencyHz: 1e17,
    criterion: 'extinction',
    targetOpticalDepth: 2 / 3,
    startM: 0,
    endM: depthM,
    profile: s => ({rhoKgM3: rhoSurf * Math.exp(s / Hscale), temperatureK: tSurf * (1 + s / Hscale)}),
    model,
  })
  const phEff = locatePlasmaPhotosphere({
    frequencyHz: 1e17,
    criterion: 'effective',
    targetOpticalDepth: 2 / 3,
    startM: 0,
    endM: depthM,
    profile: s => ({rhoKgM3: rhoSurf * Math.exp(s / Hscale), temperatureK: tSurf * (1 + s / Hscale)}),
    model,
  })
  expect(phExt.reached && phEff.reached).toBe(true)
  expect(phEff.positionM!).toBeGreaterThan(phExt.positionM!)
  expect(phEff.temperatureK!).toBeGreaterThan(phExt.temperatureK!)

  // Frequency-dependent spectrum: low-frequency free-free photosphere is shallower than high-frequency X-ray photosphere
  const spec = locatePhotosphereSpectrum([1e12, 1e15, 1e17], {
    criterion: 'effective',
    startM: 0,
    endM: depthM,
    profile: s => ({rhoKgM3: rhoSurf * Math.exp(s / Hscale), temperatureK: tSurf * (1 + s / Hscale)}),
    model,
  })
  expect(spec[0]!.positionM!).toBeLessThan(spec[1]!.positionM!)
  expect(spec[1]!.positionM!).toBeLessThan(spec[2]!.positionM!)

  // Discrete profile + Rosseland photosphere + optically thin unreached check
  const discSamples = Array.from({length: 121}, (_, i) => {
    const s = (depthM * i) / 120
    return {positionM: s, rhoKgM3: rhoSurf * Math.exp(s / Hscale), temperatureK: tSurf * (1 + s / Hscale)}
  })
  const discPh = locatePlasmaPhotosphere({frequencyHz: 1e16, criterion: 'scattering', samples: discSamples, model})
  expect(discPh.reached).toBe(true)
  expect(rel(discPh.positionM!, exactSPh)).toBeLessThan(2e-3)

  const rossPh = locateRosselandPhotosphere({samples: discSamples, model})
  expect(rossPh.reached).toBe(true)
  expect(rossPh.positionM!).toBeGreaterThan(0)
  expect(rossPh.positionM!).toBeLessThan(depthM)

  const thinPh = locatePlasmaPhotosphere({
    frequencyHz: 1e17,
    criterion: 'extinction',
    startM: 0,
    endM: 1e3,
    profile: () => ({rhoKgM3: 1e-12, temperatureK: 1e6}),
  })
  expect(thinPh.reached).toBe(false)
  expect(thinPh.positionM).toBeNull()
  expect(thinPh.totalOpticalDepth).toBeLessThan(2 / 3)
})

// ───────────────────────── Capability 8: Rosseland & Planck group-mean opacities ─────────────────────────

test('Cap 8: Rosseland band fractions, exact analytic free-free Planck/Rosseland ratio (30.262), edge splitting, and band additivity', () => {
  // Rosseland band fraction vs direct quadrature and additivity
  const T = 2e6
  const nu1 = (1.5 * K * T) / H
  const nu2 = (6.0 * K * T) / H
  expect(rosselandBandFraction(0, Infinity, T)).toBe(1)
  const f1 = rosselandBandFraction(0, nu1, T)
  const f2 = rosselandBandFraction(nu1, nu2, T)
  const f3 = rosselandBandFraction(nu2, Infinity, T)
  expect(Math.abs(f1 + f2 + f3 - 1)).toBeLessThan(1e-14)
  const directF2 =
    (15 / (4 * Math.PI ** 4)) *
    integrateAdaptive(x => (x ** 4 * Math.exp(x)) / Math.expm1(x) ** 2, 1.5, 6.0, {relTol: 1e-13}).value
  expect(rel(f2, directF2)).toBeLessThan(1e-12)

  // Exact analytic free-free benchmark (Kramers Gaunt = 1, no scattering, no bound-free):
  //   α_P = (15/π⁴) C_ff n_e n_i T^{-1/2} (h/(kT))³
  //   α_P / α_R = 225 * 630 * (ζ(6) + ζ(7)) / π⁸ ≈ 30.2619945...
  const rho = 1e-2
  const stH = plasmaState({rhoKgM3: rho, temperatureK: T, composition: PURE_HYDROGEN_COMPOSITION})
  const ffMeans = bolometricMeanOpacities({
    rhoKgM3: rho,
    temperatureK: T,
    composition: PURE_HYDROGEN_COMPOSITION,
    freeFreeGaunt: 'kramers',
    includeScattering: false,
    boundFree: {enabled: false},
    relTol: 1e-11,
  })
  const exactAlphaP =
    (15 / Math.PI ** 4) *
    FREE_FREE_COEFFICIENT_SI *
    stH.electronDensityM3 *
    stH.hydrogenIonM3 *
    (H / (K * T)) ** 3 /
    Math.sqrt(T)
  // ζ(6) = π⁶ / 945; ζ(7) ≈ 1.0083492773819228
  const zeta6 = Math.PI ** 6 / 945
  let zeta7 = 0
  for (let n = 1; n <= 400; n++) zeta7 += 1 / n ** 7
  const exactRatio = (225 * 630 * (zeta6 + zeta7)) / Math.PI ** 8
  expect(ffMeans.converged).toBe(true)
  expect(rel(ffMeans.planckAbsorptionM1, exactAlphaP)).toBeLessThan(1e-9)
  expect(rel(ffMeans.planckAbsorptionM1 / ffMeans.rosselandAbsorptionM1, exactRatio)).toBeLessThan(1e-9)

  // Pure Thomson: Planck and Rosseland means equal exact n_e σ_T on any band
  const thomsonBand = groupMeanOpacities({
    lowerHz: nu1,
    upperHz: nu2,
    rhoKgM3: rho,
    temperatureK: T,
    composition: PURE_HYDROGEN_COMPOSITION,
    includeFreeFree: false,
    boundFree: {enabled: false},
    scatteringModel: 'thomson',
  })
  const exactThomson = stH.electronDensityM3 * THOMSON_CROSS_SECTION_M2
  expect(rel(thomsonBand.planckScatteringM1, exactThomson)).toBeLessThan(1e-13)
  expect(rel(thomsonBand.rosselandScatteringM1, exactThomson)).toBeLessThan(1e-13)
  expect(rel(thomsonBand.rosselandExtinctionM1, exactThomson)).toBeLessThan(1e-13)

  // Klein-Nishina reduces Rosseland scattering opacity below Thomson at T = 10⁹ K
  const hotKn = bolometricMeanOpacities({
    rhoKgM3: 1e-4,
    temperatureK: 1e9,
    composition: PURE_HYDROGEN_COMPOSITION,
    includeFreeFree: false,
    boundFree: {enabled: false},
    scatteringModel: 'klein-nishina',
  })
  const hotSt = plasmaState({rhoKgM3: 1e-4, temperatureK: 1e9, composition: PURE_HYDROGEN_COMPOSITION})
  expect(hotKn.rosselandScatteringM1).toBeLessThan(0.75 * hotSt.electronDensityM3 * THOMSON_CROSS_SECTION_M2)

  // Exact band-sum additivity with discontinuous bound-free edges inside bands
  const tSaha = 1.5e4
  const rhoSaha = 1e-5
  const edges = [0, 5e14, 2e15, 6e15, Infinity]
  const common = {
    rhoKgM3: rhoSaha,
    temperatureK: tSaha,
    composition: SOLAR_COMPOSITION,
    ionization: 'saha' as const,
    relTol: 1e-10,
  }
  const bol = bolometricMeanOpacities(common)
  expect(bol.boundFreeEdgesInBand).toBeGreaterThan(5)
  expect(bol.converged).toBe(true)

  let sumPlanckA = 0
  let sumInvRoss = 0
  for (let i = 0; i < edges.length - 1; i++) {
    const g = groupMeanOpacities({...common, lowerHz: edges[i]!, upperHz: edges[i + 1]!})
    expect(g.converged).toBe(true)
    sumPlanckA += g.planckBandFraction * g.planckAbsorptionM1
    sumInvRoss += g.rosselandBandFraction / g.rosselandExtinctionM1
  }
  expect(rel(sumPlanckA, bol.planckAbsorptionM1)).toBeLessThan(1e-8)
  expect(rel(1 / sumInvRoss, bol.rosselandExtinctionM1)).toBeLessThan(1e-8)

  // Deep Wien tail (x_min = 1000) returns finite positive means without 0/0 NaN
  const wienNu = (1000 * K * T) / H
  const wienBand = groupMeanOpacities({
    lowerHz: wienNu,
    upperHz: Infinity,
    rhoKgM3: rho,
    temperatureK: T,
    composition: PURE_HYDROGEN_COMPOSITION,
  })
  expect(Number.isFinite(wienBand.planckAbsorptionM1) && wienBand.planckAbsorptionM1 > 0).toBe(true)
  expect(Number.isFinite(wienBand.rosselandExtinctionM1) && wienBand.rosselandExtinctionM1 > 0).toBe(true)
})

// ───────────────────────── Capability 9: Unit-scale bridge & real multigroup adapter ─────────────────────────

test('Cap 9: SI<->geometric unit scale, grey RadM1 coupling, and live MultigroupKerrRadiation3D integration', () => {
  const massKg = 10 * SOLAR_MASS_KG
  const rho0 = 1e-1
  const scale = blackHoleUnitScale({massKg, densityUnitKgM3: rho0, composition: SOLAR_COMPOSITION})
  const expectedRg = (GRAVITATIONAL_CONSTANT * massKg) / (C * C)
  expect(rel(scale.lengthUnitM, expectedRg)).toBeLessThan(1e-14)
  expect(rel(scale.radiationConstant * scale.energyDensityUnitJm3, RADIATION_CONSTANT_JM3K4)).toBeLessThan(1e-14)
  expect(
    rel(scale.temperatureScale, (scale.meanMolecularWeight * ATOMIC_MASS_UNIT_KG * C * C) / K),
  ).toBeLessThan(1e-14)

  // Single-group grey plasma thermal model coupled through solveImplicitCoupledSource
  const greyThermal = createGreyPlasmaThermalModel({
    unitScale: scale,
    composition: SOLAR_COMPOSITION,
    closureMode: 'rosseland-matched',
  })
  const tInit = 2e7
  const pInit = tInit / scale.temperatureScale // rhoCode = 1
  const eEqInit = scale.radiationConstant * tInit ** 4
  const coupled = solveImplicitCoupledSource(
    {rho: 1, p: pInit, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0},
    {E: 2 * eEqInit, fx: 0, fy: 0, fz: 0},
    idealGasEos(5 / 3),
    greyThermal,
    0.1,
  )
  expect(coupled.energyConservationError).toBeLessThan(1e-12)
  expect(coupled.temperature).toBeGreaterThan(tInit) // hot radiation heats the gas

  // Verify closureMode='rosseland-matched' preserves exact Rosseland total extinction
  const opMatched = greyThermal.opacity(1, tInit)
  const refBol = bolometricMeanOpacities({rhoKgM3: rho0, temperatureK: tInit, composition: SOLAR_COMPOSITION})
  expect(rel(opMatched.kappaA + opMatched.kappaS, refBol.rosselandExtinctionM1 * scale.lengthUnitM)).toBeLessThan(1e-9)

  // Real 3-band integration into MultigroupKerrRadiation3D!
  const edges = [0, 5e16, 4e17, Infinity]
  const bands = createPlasmaRadiationBands({
    frequencyEdgesHz: edges,
    unitScale: scale,
    composition: SOLAR_COMPOSITION,
    closureMode: 'planck-absorption',
  })
  expect(bands).toHaveLength(3)
  // Verify bandThermalModel wraps each band cleanly
  for (const b of bands) {
    const wrapped = bandThermalModel(b)
    const op = wrapped.opacity(1, tInit)
    expect(op.kappaA).toBeGreaterThan(0)
    expect(op.kappaS).toBeGreaterThan(0)
    expect(op.extraEmissivity!).toBeGreaterThan(0)
  }

  const makeFluid = () => {
    const f = new KerrFluid3D({
      metric: minkowski3DMetric(),
      eos: idealGasEos3D(5 / 3),
      cells: [4, 4, 4],
      domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    })
    f.initialize(() => ({rho: 1, p: pInit, v1: 0, v2: 0, v3: 0}))
    return f
  }

  // 1) Exact LTE state stays invariant across all 3 physical plasma bands
  const lteFluid = makeFluid()
  const lteSim = new MultigroupKerrRadiation3D(
    lteFluid,
    bands,
    (_x, _y, _z, b) => ({
      E: eEqInit * planckBandFraction(edges[b]!, edges[b + 1]!, tInit),
      fx: 0,
      fy: 0,
      fz: 0,
    }),
    [true, true, true],
  )
  lteSim.step()
  // At p/ρ ≈ 3e-6, binary64 recovery of τ = e - D has a ~5e-11 rounding floor (radM1.md).
  expect(rel(lteFluid.primitive(0, 0, 0).p, pInit)).toBeLessThan(1e-10)
  for (const budget of lteSim.energyBudgets()) {
    expect(Math.abs(budget.toMatter)).toBeLessThan(1e-12 * eEqInit)
    expect(Math.abs(budget.residual)).toBeLessThan(1e-12 * eEqInit)
  }

  // Verify all three closure modes produce non-negative finite opacities, with rosseland modes matching α_{R,ext}
  for (const closureMode of ['planck-absorption', 'rosseland-matched', 'rosseland-extinction'] as const) {
    const modeBands = createPlasmaRadiationBands({
      frequencyEdgesHz: edges,
      unitScale: scale,
      composition: SOLAR_COMPOSITION,
      closureMode,
    })
    for (let i = 0; i < modeBands.length; i++) {
      const op = modeBands[i]!.thermal.opacity(1, tInit)
      expect(op.kappaA).toBeGreaterThanOrEqual(0)
      expect(op.kappaS).toBeGreaterThanOrEqual(0)
      if (closureMode !== 'planck-absorption') {
        const ref = groupMeanOpacities({
          lowerHz: edges[i]!,
          upperHz: edges[i + 1]!,
          rhoKgM3: rho0,
          temperatureK: tInit,
          composition: SOLAR_COMPOSITION,
        })
        expect(rel(op.kappaA + op.kappaS, ref.rosselandExtinctionM1 * scale.lengthUnitM)).toBeLessThan(1e-9)
      }
    }
  }

  // 2) Out-of-equilibrium radiation: low-frequency free-free-opaque band exchanges faster than high-frequency band
  const nonEqFluid = makeFluid()
  const nonEqSim = new MultigroupKerrRadiation3D(
    nonEqFluid,
    bands,
    (_x, _y, _z, b) => ({
      E: 0.25 * eEqInit * planckBandFraction(edges[b]!, edges[b + 1]!, tInit),
      fx: 0,
      fy: 0,
      fz: 0,
    }),
    [true, true, true],
  )
  nonEqSim.step()
  const budgets = nonEqSim.energyBudgets()
  // Gas emits into under-populated radiation bands (toMatter < 0), and total energy conservation closes
  const totalToMatter = budgets.reduce((s, b) => s + b.toMatter, 0)
  expect(totalToMatter).toBeLessThan(0)
  expect(rel(totalToMatter, nonEqFluid.diagnostics().radiationTotals.energy)).toBeLessThan(1e-11)
  for (const b of budgets) {
    expect(Math.abs(b.residual)).toBeLessThan(1e-11 * Math.max(b.initial, b.energy))
  }
  // Low-frequency band has higher Planck absorption opacity than high-frequency band
  expect(bands[0]!.thermal.opacity(1, tInit).kappaA).toBeGreaterThan(bands[2]!.thermal.opacity(1, tInit).kappaA)

  // Validation on bad band edges / unit scale
  expect(() => createPlasmaRadiationBands({frequencyEdgesHz: [1e15, 1e14], unitScale: scale})).toThrow(RangeError)
  expect(() => createAccretionUnitScale({lengthUnitM: -1, densityUnitKgM3: 1})).toThrow(RangeError)
})

// ───────────────────────── Capability 10: Accretion regime diagnostics & validity envelope ─────────────────────────

test('Cap 10: accretion regime dominance, crossover frequency, Eddington ratio, and validity guardrails', () => {
  // 1) Hot inner accretion disk: valid, electron-scattering dominated, exact crossover α_a(ν_eq) = α_s(ν_eq)
  const innerDisk = diagnosePlasmaOpacityRegime({
    rhoKgM3: 1e-2,
    temperatureK: 1e7,
    composition: SOLAR_COMPOSITION,
    characteristicLengthM: 1e5,
  })
  expect(innerDisk.validity.level).toBe('valid')
  expect(innerDisk.dominantChannelAtThermalPeak).toBe('electron-scattering')
  expect(innerDisk.scatteringDominatedRosseland).toBe(true)
  expect(innerDisk.scatteringAbsorptionCrossoverHz).not.toBeNull()
  const nuEq = innerDisk.scatteringAbsorptionCrossoverHz!
  const atEq = plasmaOpacityAt(nuEq, innerDisk.state, {composition: SOLAR_COMPOSITION})
  expect(rel(atEq.absorptionM1, atEq.scatteringM1)).toBeLessThan(1e-10)
  expect(innerDisk.characteristicDepths!.rosselandExtinctionDepth).toBeGreaterThan(1)

  // 2) Cool partially-ionized outer disk: bound-free / absorption dominated, effective Eddington limit < Thomson
  const outerDisk = diagnosePlasmaOpacityRegime({
    rhoKgM3: 1e-3,
    temperatureK: 1.5e4,
    composition: SOLAR_COMPOSITION,
    ionization: 'saha',
  })
  expect(outerDisk.scatteringDominatedRosseland).toBe(false)
  expect(outerDisk.eddingtonRatioToThomson).toBeLessThan(1)

  // 3) Ultra-hot relativistic corona: out-of-regime warning + Klein-Nishina raises Eddington ratio > 1
  const corona = diagnosePlasmaOpacityRegime({
    rhoKgM3: 1e-7,
    temperatureK: 5e9,
    composition: PURE_HYDROGEN_COMPOSITION,
  })
  expect(corona.validity.level).toBe('out-of-regime')
  expect(corona.validity.warnings.some(w => w.includes('Relativistic'))).toBe(true)
  expect(corona.eddingtonRatioToThomson).toBeGreaterThan(1.5)

  // 4) Degenerate & strongly coupled plasma: out-of-regime warnings
  const degenerate = plasmaState({rhoKgM3: 1e7, temperatureK: 1e5, composition: PURE_HYDROGEN_COMPOSITION})
  const degReport = assessPlasmaOpacityValidity(degenerate)
  expect(degReport.level).toBe('out-of-regime')
  expect(degReport.warnings.some(w => w.includes('Degenerate'))).toBe(true)
  expect(degReport.warnings.some(w => w.includes('Strongly coupled'))).toBe(true)

  // 5) No scattering -> crossover is null
  expect(findScatteringAbsorptionCrossoverHz(innerDisk.state, {includeScattering: false})).toBeNull()
})

test('Cap 3/5/8 edge cases: custom bound-free edges, extra absorption, narrow Rosseland bands, and validation errors', () => {
  // Custom He I-like edge + extra absorption channel
  const st = plasmaState({
    rhoKgM3: 1e-5,
    temperatureK: 1.8e4,
    composition: SOLAR_COMPOSITION,
    ionization: 'saha',
    sahaMetalIonization: 'fully-ionized',
  })
  expect(st.metalIonM3).toBeGreaterThan(0)
  const heIEdgeHz = HELIUM_I_IONIZATION_ENERGY_J / H
  const customEdge = {
    label: 'He I custom',
    thresholdHz: heIEdgeHz,
    thresholdCrossSectionM2: 7.42e-22,
    powerLawIndex: 2.05,
    absorberDensityM3: st.heliumNeutralM3,
  }
  const below = boundFreeThermal(heIEdgeHz * 0.999, st, {customEdges: [customEdge]})
  const above = boundFreeThermal(heIEdgeHz * 1.001, st, {customEdges: [customEdge]})
  expect(above.absorptionM1).toBeGreaterThan(below.absorptionM1)

  const withExtra = plasmaOpacityAt(1e15, st, {extraAbsorptionM1: () => 0.25})
  expect(withExtra.extraAbsorptionM1).toBe(0.25)
  expect(withExtra.absorptionM1).toBeGreaterThanOrEqual(0.25)

  // Narrow-band & high-frequency tail Rosseland band fractions
  const T = 1e6
  const nuPeak = (3.83 * K * T) / H
  expect(rosselandBandFraction(nuPeak, nuPeak * 1.0001, T)).toBeGreaterThan(0)
  expect(rosselandBandFraction((800 * K * T) / H, Infinity, T)).toBe(0)
  expect(() => rosselandBandFraction(1e15, 1e14, T)).toThrow(RangeError)

  // Validation guards
  expect(() => freeFreeGauntFactor(0, 1e6)).toThrow(RangeError)
  expect(() => hydrogenicPhotoionizationCrossSectionM2(0, 1, 1e15)).toThrow(RangeError)
  expect(() => kleinNishinaFactor(-0.1)).toThrow(RangeError)
  expect(() => kleinNishinaDifferentialM2Sr(1e15, 1.5)).toThrow(RangeError)
  expect(() => thermalRosselandScatteringFactor(0)).toThrow(RangeError)
  expect(() => locatePlasmaPhotosphere({frequencyHz: 1e15, samples: [{positionM: 0, rhoKgM3: 1, temperatureK: 1e6}]})).toThrow(RangeError)
  expect(() => groupMeanOpacities({lowerHz: 1e15, upperHz: 1e15, rhoKgM3: 1e-3, temperatureK: 1e6})).toThrow(RangeError)
})
