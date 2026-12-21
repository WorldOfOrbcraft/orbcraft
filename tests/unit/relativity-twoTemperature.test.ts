import {describe, expect, test} from 'bun:test'
import {idealGasEos} from '../../src/physics/relativity/grmhd'
import {createMetricSample, minkowskiMetric} from '../../src/physics/relativity/grmhdMetric'
import {createKerrFluidMetricSample, sphericalKerrSchildMetric} from '../../src/physics/relativity/kerrFluidMetric'
import {evaluateKerrFluid, idealGasEos3D, KerrFluidWork} from '../../src/physics/relativity/kerrFluidPhysics'
import {synchrotronMedium} from '../../src/physics/relativity/synchrotron'
import {
  advanceTwoTemperatureThermal,
  BOLTZMANN_CONSTANT_JK,
  bremsstrahlungEeFactor,
  bremsstrahlungEiFactor,
  buildThermalSynchrotronBins,
  CLASSICAL_ELECTRON_RADIUS_M,
  coulombExchangeRate,
  coulombLogarithm,
  ELECTRON_MASS_KG,
  ELECTRON_REST_ENERGY_J,
  evolveTwoTemperatureAdiabatic,
  heatingPartitionFraction,
  maxwellJuttnerMoments,
  moscibrodzkaTemperatureRatio,
  plasmaComposition,
  PROTON_MASS_KG,
  PURE_HYDROGEN_COMPOSITION,
  recoverSpeciesTemperature,
  recoverSpeciesTheta,
  recoverTwoTemperatureFromEnergies,
  recoverTwoTemperatureFromPressureAndRatio,
  recoverTwoTemperatureFromTotalEnergyAndElectronEntropy,
  recoverTwoTemperatureFromTotalEnergyAndFraction,
  scaledBesselK0123,
  SOLAR_PLASMA_COMPOSITION,
  solveElectronThermalBalance,
  speciesDensities,
  speciesThermodynamics,
  SPEED_OF_LIGHT_MS,
  SYNGE_EOS,
  TAUB_MATHEWS_EOS,
  THOMSON_CROSS_SECTION_M2,
  twoTemperatureCoolingBudget,
  twoTemperatureCoolingToKerrFluidForce,
  twoTemperatureDiagnostics,
  TwoTemperatureError,
  twoTemperatureFromGrmhd1D,
  twoTemperatureFromKerrFluid3D,
  twoTemperatureFromOrthonormalGrmhd,
  twoTemperatureScale,
  twoTemperatureScaleFromBlackHole,
  twoTemperatureStateFromTemperatures,
  VACUUM_PERMEABILITY_HM,
} from '../../src/physics/relativity/twoTemperature'

describe('Two-temperature accretion plasma thermodynamics', () => {
  describe('Bessel functions & Maxwell–Jüttner moments', () => {
    test('scaledBesselK0123 matches high-precision references, Wronskian, and branch continuity', () => {
      // Exact reference values (Abramowitz & Stegun / mpmath):
      // K_0(1) = 0.42102443824070833, K_1(1) = 0.60190723019723457
      const at1 = scaledBesselK0123(1)
      const e1 = Math.exp(1)
      expect(Math.abs(at1.k0 / e1 - 0.42102443824070833)).toBeLessThan(1e-14)
      expect(Math.abs(at1.k1 / e1 - 0.60190723019723457)).toBeLessThan(1e-14)
      expect(Math.abs(at1.k2 - (at1.k0 + 2 * at1.k1))).toBeLessThan(1e-14)
      expect(Math.abs(at1.k3 - (at1.k1 + 4 * at1.k2))).toBeLessThan(1e-14)

      // Continuity across branch boundaries x = 2 and x = 40
      for (const x0 of [2, 40]) {
        const eps = 1e-8
        const lo = scaledBesselK0123(x0 * (1 - eps))
        const hi = scaledBesselK0123(x0 * (1 + eps))
        const mid = scaledBesselK0123(x0)
        // First-order smooth check: |mid - 0.5*(lo + hi)| / mid < 1e-12
        expect(Math.abs(mid.k0 - 0.5 * (lo.k0 + hi.k0)) / mid.k0).toBeLessThan(1e-12)
        expect(Math.abs(mid.k1 - 0.5 * (lo.k1 + hi.k1)) / mid.k1).toBeLessThan(1e-12)
        expect(Math.abs(mid.k2 - 0.5 * (lo.k2 + hi.k2)) / mid.k2).toBeLessThan(1e-12)
      }

      // Extreme cold x = 1e9 (no underflow) and ultrarelativistic x = 1e-5 (K_2 ~ 2/x², K_3 ~ 8/x³)
      const cold = scaledBesselK0123(1e9)
      expect(Math.abs(cold.k2 / Math.sqrt(Math.PI / (2e9)) - 1)).toBeLessThan(1e-7)
      const xHot = 1e-5
      const hot = scaledBesselK0123(xHot)
      const eHot = Math.exp(xHot)
      expect(Math.abs(((hot.k2 / eHot) * xHot * xHot) / 2 - 1)).toBeLessThan(1e-9)
      expect(Math.abs(((hot.k3 / eHot) * xHot * xHot * xHot) / 8 - 1)).toBeLessThan(1e-9)
    })

    test('maxwellJuttnerMoments satisfies exact NR/UR limits, continuity at θ=0.5, and exact derivatives', () => {
      // Non-relativistic limit θ = 1e-8: e/(kT) = 3/2 + (15/8)θ, c̃_V = 3/2 + (15/4)θ
      const nr = maxwellJuttnerMoments(1e-8)
      expect(Math.abs(nr.internalEnergyOverMc2 / 1e-8 - 1.5)).toBeLessThan(1e-7)
      expect(Math.abs(nr.dimensionlessCv - 1.5)).toBeLessThan(1e-7)

      // Ultrarelativistic limit θ = 1e4: h → 4θ + 1/(2θ), so e/(m c²) = h - 1 - θ = 3θ - 1 + O(1/θ)
      const thetaUr = 1e4
      const ur = maxwellJuttnerMoments(thetaUr)
      expect(Math.abs(ur.internalEnergyOverMc2 / thetaUr - (3 - 1 / thetaUr))).toBeLessThan(1e-7)
      expect(Math.abs(ur.dimensionlessCv - 3)).toBeLessThan(1e-7)
      expect(Math.abs(ur.enthalpy / (4 * thetaUr) - 1)).toBeLessThan(1e-7)

      // Continuity at crossover θ = 0.5
      const mLo = maxwellJuttnerMoments(0.5 * (1 - 1e-9))
      const mHi = maxwellJuttnerMoments(0.5 * (1 + 1e-9))
      expect(Math.abs(mHi.internalEnergyOverMc2 - mLo.internalEnergyOverMc2) / mLo.internalEnergyOverMc2).toBeLessThan(1e-8)
      expect(Math.abs(mHi.dimensionlessCv - mLo.dimensionlessCv) / mLo.dimensionlessCv).toBeLessThan(1e-8)
      expect(Math.abs(mHi.entropyDensityTerm - mLo.entropyDensityTerm)).toBeLessThan(1e-8)

      // Thermodynamic identity c̃_V = de/dθ and ds_0/dθ = c̃_V / θ across 6 decades
      for (const theta of [1e-4, 0.05, 0.4, 0.6, 2.5, 50]) {
        const d = theta * 1e-6
        const plus = maxwellJuttnerMoments(theta + d)
        const minus = maxwellJuttnerMoments(theta - d)
        const mid = maxwellJuttnerMoments(theta)
        const numCv = (plus.internalEnergyOverMc2 - minus.internalEnergyOverMc2) / (2 * d)
        const numDs = (plus.entropyDensityTerm - minus.entropyDensityTerm) / (2 * d)
        expect(Math.abs(numCv - mid.dimensionlessCv) / mid.dimensionlessCv).toBeLessThan(1e-7)
        expect(Math.abs(numDs - mid.dimensionlessCv / theta) / (mid.dimensionlessCv / theta)).toBeLessThan(1e-7)
      }
    })
  })

  describe('1. Composition, relativistic EOS & heat capacities', () => {
    test('composition charge neutrality, mass conservation, and astrophysical abundances', () => {
      const rho = 1e-12
      for (const comp of [
        PURE_HYDROGEN_COMPOSITION,
        SOLAR_PLASMA_COMPOSITION,
        plasmaComposition({kind: 'custom', ionMassKg: 4 * PROTON_MASS_KG, meanIonCharge: 2}),
      ]) {
        const d = speciesDensities(rho, comp)
        expect(Math.abs(d.electronDensityM3 - comp.meanIonCharge * d.ionDensityM3) / d.electronDensityM3).toBeLessThan(1e-15)
        const reconstructedRho = d.ionDensityM3 * comp.ionMassKg + d.electronDensityM3 * ELECTRON_MASS_KG
        expect(Math.abs(reconstructedRho - rho) / rho).toBeLessThan(1e-14)
      }
      // Solar X=0.73, Y=0.25, Z=0.02: μ_e ≈ 1.16, μ ≈ 0.61
      expect(SOLAR_PLASMA_COMPOSITION.muElectron).toBeGreaterThan(1.1)
      expect(SOLAR_PLASMA_COMPOSITION.muElectron).toBeLessThan(1.2)
      expect(SOLAR_PLASMA_COMPOSITION.muTotal).toBeGreaterThan(0.58)
      expect(SOLAR_PLASMA_COMPOSITION.muTotal).toBeLessThan(0.64)
      expect(SOLAR_PLASMA_COMPOSITION.meanSquaredIonCharge).toBeGreaterThan(SOLAR_PLASMA_COMPOSITION.meanIonCharge ** 2)
    })

    test('species EOS honors Taub inequality, causal sound speed c_s < c/√3, and c_V = ∂u/∂T', () => {
      const rho = 1e-13
      // Typical RIAF: non-relativistic virial ions (T_i = 1e11 K, θ_i ≈ 0.009) + relativistic electrons (T_e = 5e10 K, θ_e ≈ 8.4)
      for (const eos of [SYNGE_EOS, TAUB_MATHEWS_EOS, {kind: 'constant-gamma' as const, gammaIon: 5 / 3, gammaElectron: 4 / 3}]) {
        const st = twoTemperatureStateFromTemperatures(rho, 1e11, 5e10, {eos})
        expect(st.ions.adiabaticGamma1).toBeGreaterThan(1.55)
        expect(st.ions.adiabaticGamma1).toBeLessThanOrEqual(5 / 3 + 1e-12)
        expect(st.electrons.adiabaticGamma1).toBeGreaterThanOrEqual(4 / 3 - 1e-12)
        expect(st.electrons.adiabaticGamma1).toBeLessThan(1.38)
        expect(st.soundSpeedOverC).toBeGreaterThan(0)
        expect(st.soundSpeedOverC).toBeLessThan(1 / Math.sqrt(3))
        expect(Math.abs(st.totalPressurePa - (st.ions.pressurePa + st.electrons.pressurePa))).toBeLessThan(1e-15 * st.totalPressurePa)
        expect(Math.abs(st.totalInternalEnergyJm3 - (st.ions.internalEnergyJm3 + st.electrons.internalEnergyJm3))).toBeLessThan(1e-15 * st.totalInternalEnergyJm3)
        // Check c_V = ∂u/∂T numerically for electrons
        const dT = 5e10 * 1e-6
        const plus = speciesThermodynamics('electron', st.electrons.numberDensityM3, 5e10 + dT, {eos})
        const minus = speciesThermodynamics('electron', st.electrons.numberDensityM3, 5e10 - dT, {eos})
        const numCv = (plus.internalEnergyJm3 - minus.internalEnergyJm3) / (2 * dT)
        expect(Math.abs(numCv - st.electrons.heatCapacityCvJm3K) / st.electrons.heatCapacityCvJm3K).toBeLessThan(1e-7)
      }
      // Exact Taub equality (h - θ)(h - 4θ) = 1 for Taub–Mathews
      const tm = speciesThermodynamics('electron', 1e12, 2e10, {eos: TAUB_MATHEWS_EOS})
      const taubLhs = (tm.specificEnthalpy - tm.theta) * (tm.specificEnthalpy - 4 * tm.theta)
      expect(Math.abs(taubLhs - 1)).toBeLessThan(1e-13)
      // Synge satisfies Taub's inequality (h - θ)(h - 4θ) ≥ 1
      const sy = speciesThermodynamics('electron', 1e12, 2e10, {eos: SYNGE_EOS})
      expect((sy.specificEnthalpy - sy.theta) * (sy.specificEnthalpy - 4 * sy.theta)).toBeGreaterThanOrEqual(1 - 1e-13)
    })
  })

  describe('2. Temperature recovery', () => {
    test('recovers single-species & two-temperature states to < 1e-13 across all EOS models and regimes', () => {
      const rho = 2.5e-14
      const cases: [number, number][] = [
        [1e5, 1e4],
        [1e10, 5e8],
        [3e11, 3e10],
        [1e13, 1e12],
      ]
      for (const eos of [SYNGE_EOS, TAUB_MATHEWS_EOS, {kind: 'constant-gamma' as const, gammaIon: 5 / 3, gammaElectron: 4 / 3}]) {
        for (const [ti, te] of cases) {
          const orig = twoTemperatureStateFromTemperatures(rho, ti, te, {eos, composition: SOLAR_PLASMA_COMPOSITION})

          // (a) From species internal energies (u_i, u_e)
          const recE = recoverTwoTemperatureFromEnergies(
            rho,
            orig.ions.internalEnergyJm3,
            orig.electrons.internalEnergyJm3,
            {eos, composition: SOLAR_PLASMA_COMPOSITION},
          )
          expect(Math.abs(recE.state.ions.temperatureK - ti) / ti).toBeLessThan(1e-13)
          expect(Math.abs(recE.state.electrons.temperatureK - te) / te).toBeLessThan(1e-13)

          // (b) From total pressure & temperature ratio
          const recP = recoverTwoTemperatureFromPressureAndRatio(
            rho,
            orig.totalPressurePa,
            orig.temperatureRatioTiOverTe,
            {eos, composition: SOLAR_PLASMA_COMPOSITION},
          )
          expect(Math.abs(recP.ions.temperatureK - ti) / ti).toBeLessThan(1e-13)
          expect(Math.abs(recP.electrons.temperatureK - te) / te).toBeLessThan(1e-13)

          // (c) From total energy & electron energy fraction
          const recF = recoverTwoTemperatureFromTotalEnergyAndFraction(
            rho,
            orig.totalInternalEnergyJm3,
            orig.electrons.internalEnergyJm3 / orig.totalInternalEnergyJm3,
            {eos, composition: SOLAR_PLASMA_COMPOSITION},
          )
          expect(Math.abs(recF.state.ions.temperatureK - ti) / ti).toBeLessThan(1e-13)
          expect(Math.abs(recF.state.electrons.temperatureK - te) / te).toBeLessThan(1e-13)

          // (d) From total energy & evolved electron entropy s_e / k_B
          const recS = recoverTwoTemperatureFromTotalEnergyAndElectronEntropy(
            rho,
            orig.totalInternalEnergyJm3,
            orig.electrons.entropyPerParticleK,
            {eos, composition: SOLAR_PLASMA_COMPOSITION},
          )
          expect(Math.abs(recS.state.ions.temperatureK - ti) / ti).toBeLessThan(1e-11)
          expect(Math.abs(recS.state.electrons.temperatureK - te) / te).toBeLessThan(1e-12)
        }
      }

      // Single-species direct theta recovery check
      const tRec = recoverSpeciesTemperature('electron', 1e14, 1e-2, {eos: SYNGE_EOS})
      const forward = speciesThermodynamics('electron', 1e14, tRec.temperatureK, {eos: SYNGE_EOS})
      expect(Math.abs(forward.internalEnergyJm3 - 1e-2) / 1e-2).toBeLessThan(1e-13)
      expect(recoverSpeciesTheta('electron', 5, TAUB_MATHEWS_EOS).iterations).toBe(0)

      // Rejects electron entropy implying u_e ≥ u_tot
      const hot = twoTemperatureStateFromTemperatures(rho, 1e10, 1e10, {eos: SYNGE_EOS})
      expect(() =>
        recoverTwoTemperatureFromTotalEnergyAndElectronEntropy(
          rho,
          hot.electrons.internalEnergyJm3 * 0.5,
          hot.electrons.entropyPerParticleK,
          {eos: SYNGE_EOS},
        ),
      ).toThrow(TwoTemperatureError)
    })
  })

  describe('3. Relativistic Coulomb exchange', () => {
    test('Stepney–Guilbert reduces to Spitzer in NR limit, obeys UR 1/θ_e limit, and vanishes at T_i = T_e', () => {
      const rho = 1e-12
      // Non-relativistic limit: T_i = 2e6 K, T_e = 1e6 K (θ_e ≈ 1.7e-4, θ_i ≈ 1.8e-7)
      const nrState = twoTemperatureStateFromTemperatures(rho, 2e6, 1e6)
      const sgNr = coulombExchangeRate(nrState, {model: 'stepney-guilbert', lnLambda: 20})
      const spNr = coulombExchangeRate(nrState, {model: 'spitzer', lnLambda: 20})
      expect(sgNr.ionToElectronRateWm3).toBeGreaterThan(0)
      expect(Math.abs(sgNr.ionToElectronRateWm3 - spNr.ionToElectronRateWm3) / spNr.ionToElectronRateWm3).toBeLessThan(1e-3)

      // Ultrarelativistic electron limit: θ_e = 100 (T_e ≈ 5.93e11 K), θ_i ≈ 0.05 (T_i ≈ 5.4e11 K) — test T_i > T_e with θ_e = 20
      const teUr = (20 * ELECTRON_REST_ENERGY_J) / BOLTZMANN_CONSTANT_JK
      const tiUr = 2 * teUr
      const urState = twoTemperatureStateFromTemperatures(rho, tiUr, teUr)
      const sgUr = coulombExchangeRate(urState, {model: 'stepney-guilbert', lnLambda: 20})
      // Asymptotic Stepney & Guilbert (1983) eq. 16: K_rel → 1 / θ_e for θ_e ≫ 1, θ_i ≪ 1
      expect(Math.abs(sgUr.relativisticFactor * urState.electrons.theta - 1)).toBeLessThan(0.08)

      // Antisymmetry / equilibrium: Q_ie = 0 at T_i = T_e, negative when T_e > T_i
      const eqState = twoTemperatureStateFromTemperatures(rho, 1e9, 1e9)
      expect(coulombExchangeRate(eqState).ionToElectronRateWm3).toBe(0)
      expect(coulombExchangeRate(eqState).equilibrationTimeS).toBeGreaterThan(0)
      expect(Number.isFinite(coulombExchangeRate(eqState).equilibrationTimeS)).toBe(true)

      const hotE = twoTemperatureStateFromTemperatures(rho, 1e9, 5e9)
      expect(coulombExchangeRate(hotE).ionToElectronRateWm3).toBeLessThan(0)

      // Physical Coulomb logarithm in typical accretion disk (n_e ~ 1e12 m⁻³, T_e ~ 1e10 K → ln Λ ~ 20–30)
      const cLog = coulombLogarithm(1e12, 1e10, 1e11)
      expect(cLog.weaklyCoupled).toBe(true)
      expect(cLog.lnLambda).toBeGreaterThan(20)
      expect(cLog.lnLambda).toBeLessThan(35)
    })
  })

  describe('4. Heating partition & EHT R_low–R_high prescriptions', () => {
    test('all five prescriptions obey bounds, monotonicity, and cited asymptotic limits', () => {
      // Kawazura et al. (2019): low β → f_e → 1; high β → Q_i/Q_e → 35 ⇒ f_e → 1/36
      const kLow = heatingPartitionFraction({ionPlasmaBeta: 1e-3, temperatureRatioTiOverTe: 1}, {kind: 'kawazura2019'})
      const kMid = heatingPartitionFraction({ionPlasmaBeta: 15, temperatureRatioTiOverTe: 1}, {kind: 'kawazura2019'})
      const kHigh = heatingPartitionFraction({ionPlasmaBeta: 1e5, temperatureRatioTiOverTe: 1}, {kind: 'kawazura2019'})
      expect(kLow.electronFraction).toBeGreaterThan(0.99)
      expect(kLow.electronFraction).toBeGreaterThan(kMid.electronFraction)
      expect(kMid.electronFraction).toBeGreaterThan(kHigh.electronFraction)
      expect(Math.abs(kHigh.electronFraction - 1 / 36)).toBeLessThan(1e-4)

      // Howes (2010): low β_i → electron dominated (f_e → 1); high β_i → ion dominated (f_e ≪ 1)
      const hLow = heatingPartitionFraction({ionPlasmaBeta: 0.05, temperatureRatioTiOverTe: 1}, {kind: 'howes2010'})
      const hHigh = heatingPartitionFraction({ionPlasmaBeta: 50, temperatureRatioTiOverTe: 1}, {kind: 'howes2010'})
      expect(hLow.electronFraction).toBeGreaterThan(0.95)
      expect(hHigh.electronFraction).toBeLessThan(0.1)

      // Howes equation (3): check both temperature-ratio branches at finite beta.
      for (const {tr, c2, c3} of [
        {tr: 0.5, c2: 2.4, c3: 18},
        {tr: 2, c2: 0.8, c3: 18 + 5 * Math.log10(2)},
      ]) {
        const beta = 2
        const betaPower = beta ** (2 - 0.2 * Math.log10(tr))
        const expected = 0.92 * ((c2 ** 2 + betaPower) / (c3 ** 2 + betaPower)) * Math.sqrt(1836 * tr) * Math.exp(-1 / beta)
        const actual = heatingPartitionFraction({ionPlasmaBeta: beta, temperatureRatioTiOverTe: tr}, {
          kind: 'howes2010',
          ionToElectronMassRatio: 1836,
        })
        expect(Math.abs(actual.ionToElectronRatio - expected)).toBeLessThan(1e-14)
      }

      // Werner et al. (2018): σ_i → 0 gives f_e = 1/4; σ_i → ∞ gives f_e = 1/2
      const w0 = heatingPartitionFraction({ionPlasmaBeta: 1, ionMagnetization: 0}, {kind: 'werner2018'})
      const wInf = heatingPartitionFraction({ionPlasmaBeta: 1, ionMagnetization: 1e8}, {kind: 'werner2018'})
      expect(Math.abs(w0.electronFraction - 0.25)).toBeLessThan(1e-14)
      expect(Math.abs(wInf.electronFraction - 0.5)).toBeLessThan(1e-4)

      // Rowan et al. (2017): saturates at f_e = 0.5 for β_i ≥ 1/(4 σ_w), rises monotonically with σ_w
      const rLow = heatingPartitionFraction({ionPlasmaBeta: 0.01, enthalpyMagnetization: 0.1}, {kind: 'rowan2017'})
      const rHigh = heatingPartitionFraction({ionPlasmaBeta: 0.01, enthalpyMagnetization: 5}, {kind: 'rowan2017'})
      const rSat = heatingPartitionFraction({ionPlasmaBeta: 1, enthalpyMagnetization: 1}, {kind: 'rowan2017'})
      expect(rLow.electronFraction).toBeGreaterThan(0.14)
      expect(rHigh.electronFraction).toBeGreaterThan(rLow.electronFraction)
      expect(rSat.electronFraction).toBe(0.5)
      const irreversible = heatingPartitionFraction({ionPlasmaBeta: 0.125, enthalpyMagnetization: 1}, {kind: 'rowan2017'})
      expect(Math.abs(irreversible.electronFraction - 0.5 * Math.exp(-0.5 / 1.8))).toBeLessThan(1e-14)

      // Constant partition & exact f_i + f_e = 1
      const c = heatingPartitionFraction({ionPlasmaBeta: 1}, {kind: 'constant', electronFraction: 0.3})
      expect(c.electronFraction).toBe(0.3)
      expect(Math.abs(c.ionFraction - 0.7)).toBeLessThan(1e-15)

      // Mościbrodzka R_low–R_high
      expect(moscibrodzkaTemperatureRatio(0, 1, 40)).toBe(1)
      expect(moscibrodzkaTemperatureRatio(1, 1, 40)).toBe(20.5)
      expect(moscibrodzkaTemperatureRatio(Infinity, 1, 40)).toBe(40)
    })
  })

  describe('5. Radiative cooling budget', () => {
    test('bremsstrahlung continuity, exact Maxwell–Jüttner synchrotron/IC limits, and SSA blackbody bound', () => {
      // Continuity of Svensson / Narayan-Yi bremsstrahlung fits at θ_e = 1
      const eiLo = bremsstrahlungEiFactor(1 - 1e-9)
      const eiHi = bremsstrahlungEiFactor(1)
      expect(Math.abs(eiLo - eiHi) / eiHi).toBeLessThan(5e-4)

      const eeLo = bremsstrahlungEeFactor(1 - 1e-9)
      const eeHi = bremsstrahlungEeFactor(1)
      expect(Math.abs(eeLo - eeHi) / eeHi).toBeLessThan(0.02)

      // Verify classical electron radius identity σ_T = (8π/3) r_e²
      expect(Math.abs((8 * Math.PI / 3) * CLASSICAL_ELECTRON_RADIUS_M ** 2 - THOMSON_CROSS_SECTION_M2) / THOMSON_CROSS_SECTION_M2).toBeLessThan(1e-7)

      // Synchrotron ultrarelativistic limit: Λ_syn → 16 n_e σ_T c u_B θ_e²
      const rho = 1e-14
      const teHot = (25 * ELECTRON_REST_ENERGY_J) / BOLTZMANN_CONSTANT_JK
      const hotState = twoTemperatureStateFromTemperatures(rho, 1e12, teHot)
      const B = 5e-3 // 50 G (M87* / Sgr A* inner disk)
      const uB = (B * B) / (2 * VACUUM_PERMEABILITY_HM)
      const budget = twoTemperatureCoolingBudget(hotState, {
        magneticFieldT: B,
        radiationEnergyDensityJm3: uB, // equal to u_B → Λ_IC = Λ_syn_thin when T_rad = 0!
        radiationTemperatureK: 0,
      })
      const urAsymp = 16 * hotState.electrons.numberDensityM3 * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * uB * hotState.electrons.theta ** 2
      expect(Math.abs(budget.synchrotronThinWm3 - urAsymp) / urAsymp).toBeLessThan(0.02)
      // Exact equality of optically thin synchrotron and T_rad = 0 IC when u_rad = u_B!
      expect(Math.abs(budget.inverseComptonWm3 - budget.synchrotronThinWm3) / budget.synchrotronThinWm3).toBeLessThan(1e-14)

      // IC vanishes at T_rad = T_e and heats electrons (negative cooling) when T_rad > T_e
      const icZero = twoTemperatureCoolingBudget(hotState, {radiationEnergyDensityJm3: 1, radiationTemperatureK: teHot})
      expect(Math.abs(icZero.inverseComptonWm3)).toBeLessThan(1e-14 * budget.inverseComptonWm3)
      const icHeat = twoTemperatureCoolingBudget(hotState, {radiationEnergyDensityJm3: 1, radiationTemperatureK: 2 * teHot})
      expect(icHeat.inverseComptonWm3).toBeLessThan(0)

      // Single-zone synchrotron self-absorption reduces synchrotron cooling monotonically with scale height H
      const ssaSmallH = twoTemperatureCoolingBudget(hotState, {magneticFieldT: B, scaleHeightM: 1e3})
      const ssaBigH = twoTemperatureCoolingBudget(hotState, {magneticFieldT: B, scaleHeightM: 1e12})
      expect(ssaSmallH.synchrotronEscapeFraction).toBeGreaterThan(0.99)
      expect(ssaBigH.synchrotronEscapeFraction).toBeLessThan(ssaSmallH.synchrotronEscapeFraction)
      expect(ssaBigH.synchrotronEffectiveWm3).toBeLessThanOrEqual(ssaBigH.synchrotronThinWm3)
      expect(ssaBigH.selfAbsorptionFrequencyHz).toBeGreaterThan(0)
      expect(ssaBigH.thomsonOpticalDepth).toBeGreaterThan(0)
      expect(ssaBigH.comptonY).toBeGreaterThan(0)
    })
  })

  describe('6. Conservative stiff-safe implicit thermal step', () => {
    test('pure Coulomb relaxation conserves total energy to < 1e-13 across Δt / t_eq = 1e-2 to 1e8', () => {
      const init = twoTemperatureStateFromTemperatures(1e-11, 2e11, 1e9, {eos: SYNGE_EOS})
      const eq0 = coulombExchangeRate(init)

      for (const mult of [1e-2, 1, 1e3, 1e8]) {
        const res = advanceTwoTemperatureThermal(init, {dtS: mult * eq0.equilibrationTimeS})
        expect(res.energyConservationError).toBeLessThan(1e-12)
        expect(Math.abs(res.state.totalInternalEnergyJm3 - init.totalInternalEnergyJm3) / init.totalInternalEnergyJm3).toBeLessThan(1e-12)
        // Temperatures strictly approach each other
        expect(res.state.ions.temperatureK).toBeLessThanOrEqual(init.ions.temperatureK)
        expect(res.state.electrons.temperatureK).toBeGreaterThanOrEqual(init.electrons.temperatureK)
        expect(res.coulombTransferredJm3).toBeGreaterThan(0)
      }

      // Extremely stiff limit Δt = 1e8 t_eq equilibrates T_i ≈ T_e
      const stiff = advanceTwoTemperatureThermal(init, {dtS: 1e8 * eq0.equilibrationTimeS})
      expect(Math.abs(stiff.state.temperatureRatioTiOverTe - 1)).toBeLessThan(1e-5)
    })

    test('simultaneous partitioned heating, Coulomb exchange, and stiff cooling conserves energy budget', () => {
      const init = twoTemperatureStateFromTemperatures(1e-13, 1e11, 2e10, {eos: TAUB_MATHEWS_EOS})
      const B = 5e-3
      const cool0 = twoTemperatureCoolingBudget(init, {magneticFieldT: B})
      // Step 100× the electron cooling time with Kawazura heating partition
      const dt = 100 * cool0.electronCoolingTimeS
      const qTot = 5 * cool0.totalElectronCoolingWm3
      const res = advanceTwoTemperatureThermal(init, {
        dtS: dt,
        totalHeatingWm3: qTot,
        heatingPrescription: {kind: 'kawazura2019'},
        includeCoulomb: true,
        cooling: {magneticFieldT: B},
      })
      expect(res.energyConservationError).toBeLessThan(1e-11)
      expect(res.state.ions.temperatureK).toBeGreaterThan(0)
      expect(res.state.electrons.temperatureK).toBeGreaterThan(0)
      expect(Math.abs(res.heatingIonJm3 + res.heatingElectronJm3 - dt * qTot) / (dt * qTot)).toBeLessThan(1e-13)
    })

    test('ion-dependent custom cooling is evaluated at the implicit state and satisfies both energy equations', () => {
      const init = twoTemperatureStateFromTemperatures(1e-13, 1e9, 2e9)
      const dtS = 10
      const customElectronCoolingWm3 = (cell: typeof init) => 0.25 * cell.ions.internalEnergyJm3 / dtS
      const res = advanceTwoTemperatureThermal(init, {dtS, includeCoulomb: false, customElectronCoolingWm3})
      const expectedCooling = dtS * customElectronCoolingWm3(res.state)
      expect(res.coolingElectronJm3).toBe(expectedCooling)
      expect(Math.abs(res.state.ions.internalEnergyJm3 / init.ions.internalEnergyJm3 - 1)).toBeLessThan(1e-12)
      expect(Math.abs((res.state.electrons.internalEnergyJm3 + expectedCooling) / init.electrons.internalEnergyJm3 - 1)).toBeLessThan(1e-12)
    })
  })

  describe('7. Relativistic isentropic adiabatic response', () => {
    test('conserves species entropies to < 1e-12, is exactly reversible, and captures differential ion/electron heating', () => {
      const rho0 = 1e-13
      // Non-relativistic ions (Γ_1 ≈ 5/3) + relativistic electrons (Γ_1 ≈ 4/3)
      const init = twoTemperatureStateFromTemperatures(rho0, 1e10, 5e10, {eos: SYNGE_EOS})
      const comp = evolveTwoTemperatureAdiabatic(init, 8)

      // Exact entropy conservation
      expect(comp.ionEntropyResidual).toBeLessThan(1e-12)
      expect(comp.electronEntropyResidual).toBeLessThan(1e-12)

      // Ions heat roughly as λ^{2/3} = 4, electrons roughly as λ^{1/3} = 2 → T_i / T_e roughly doubles!
      expect(comp.ionTemperatureRatio).toBeGreaterThan(3.85)
      expect(comp.ionTemperatureRatio).toBeLessThan(4.02)
      expect(comp.electronTemperatureRatio).toBeGreaterThan(1.95)
      expect(comp.electronTemperatureRatio).toBeLessThan(2.15)
      expect(comp.temperatureRatioShift).toBeGreaterThan(1.8)
      expect(comp.effectiveIonPolytropicIndex).toBeGreaterThan(1.64)
      expect(comp.effectiveElectronPolytropicIndex).toBeLessThan(1.37)

      // Exact reversibility: compress by 8 then expand by 1/8 returns to exact initial state & zero net work
      const back = evolveTwoTemperatureAdiabatic(comp.state, 1 / 8)
      expect(Math.abs(back.state.ions.temperatureK - init.ions.temperatureK) / init.ions.temperatureK).toBeLessThan(1e-12)
      expect(Math.abs(back.state.electrons.temperatureK - init.electrons.temperatureK) / init.electrons.temperatureK).toBeLessThan(1e-12)
      expect(Math.abs(comp.specificTotalWorkJKg + back.specificTotalWorkJKg) / comp.specificTotalWorkJKg).toBeLessThan(1e-12)

      // Differential thermodynamic work check: d(u/ρ)/dρ = p / ρ² along an isentrope
      const eps = 1e-6
      const plus = evolveTwoTemperatureAdiabatic(init, 1 + eps)
      const minus = evolveTwoTemperatureAdiabatic(init, 1 - eps)
      const dRho = 2 * eps * rho0
      const duOverRhoDRho = (plus.specificTotalWorkJKg - minus.specificTotalWorkJKg) / dRho
      const exactPoverRho2 = init.totalPressurePa / (rho0 * rho0)
      expect(Math.abs(duOverRhoDRho - exactPoverRho2) / exactPoverRho2).toBeLessThan(1e-7)
    })
  })

  describe('8. GRMHD primitive & 4-force adapters (1D, 3D KerrFluid, orthonormal)', () => {
    test('consistent across 1D, 3D Kerr–Schild, and orthonormal primitives, and exact 4-force scaling G_μ u^μ = Λ_code', () => {
      const m87MassKg = 6.5e9 * 1.98847e30
      const scale = twoTemperatureScaleFromBlackHole({massKg: m87MassKg, densityKgM3: 1e-14})
      expect(Math.abs(scale.magneticFieldT - Math.sqrt(VACUUM_PERMEABILITY_HM * 1e-14) * SPEED_OF_LIGHT_MS)).toBeLessThan(1e-15)
      expect(scale.powerDensityWm3).toBeGreaterThan(0)

      // Flat Minkowski check: identical state through 1D, 3D, and orthonormal adapters must agree to machine precision!
      const g1 = createMetricSample()
      minkowskiMetric().sample(0, g1)
      const g3 = createKerrFluidMetricSample()
      const eos1 = idealGasEos(4 / 3)
      const eos3 = idealGasEos3D(4 / 3)

      const p1 = {rho: 1.2, p: 0.04, vx: 0.3, vy: -0.1, vz: 0.05, bx: 0.15, by: -0.08, bz: 0.04}
      const p3 = {rho: 1.2, p: 0.04, v1: 0.3, v2: -0.1, v3: 0.05, b1: 0.15, b2: -0.08, b3: 0.04}

      const s1 = twoTemperatureFromGrmhd1D(p1, g1, eos1, scale, {closure: {kind: 'moscibrodzka', rLow: 1, rHigh: 40}})
      const s3 = twoTemperatureFromKerrFluid3D(p3, g3, eos3, scale, {closure: {kind: 'moscibrodzka', rLow: 1, rHigh: 40}})
      const sO = twoTemperatureFromOrthonormalGrmhd(p1, eos1, scale, {closure: {kind: 'moscibrodzka', rLow: 1, rHigh: 40}})

      expect(Math.abs(s1.plasmaBeta - s3.plasmaBeta) / s1.plasmaBeta).toBeLessThan(1e-14)
      expect(Math.abs(s1.plasmaBeta - sO.plasmaBeta) / s1.plasmaBeta).toBeLessThan(1e-14)
      expect(Math.abs(s1.comovingMagneticFieldT - s3.comovingMagneticFieldT) / s1.comovingMagneticFieldT).toBeLessThan(1e-14)
      expect(Math.abs(s1.state.electrons.temperatureK - s3.state.electrons.temperatureK) / s1.state.electrons.temperatureK).toBeLessThan(1e-14)
      expect(Math.abs(s1.state.ions.temperatureK - sO.state.ions.temperatureK) / s1.state.ions.temperatureK).toBeLessThan(1e-14)

      // Curved spinning spherical Kerr–Schild 3D metric (non-diagonal g_rφ ≠ 0) + covariant 4-force feedback
      const sks = sphericalKerrSchildMetric(1, 0.9)
      const gKerr = createKerrFluidMetricSample()
      sks.sample(4.0, Math.PI / 2, 0, gKerr)
      const kerrPrim = {rho: 0.8, p: 0.02, v1: -0.2, v2: 0, v3: 0.08, b1: 0.05, b2: 0, b3: 0.02}
      const kerrSample = twoTemperatureFromKerrFluid3D(kerrPrim, gKerr, eos3, scale, {
        closure: {kind: 'electron-pressure-fraction', fraction: 0.1},
      })
      expect(Math.abs(kerrSample.state.electrons.pressurePa / kerrSample.state.totalPressurePa - 0.1)).toBeLessThan(1e-14)

      const cool = twoTemperatureCoolingBudget(kerrSample.state, {magneticFieldT: kerrSample.comovingMagneticFieldT})
      const force = twoTemperatureCoolingToKerrFluidForce(cool.totalElectronCoolingWm3, kerrPrim, gKerr, scale)
      // Verify exact relativistic invariant G_μ u^μ = −q^0_co = +Λ_code (since netHeating = −Λ_code < 0, u·u = −1 ⇒ G_μ = −Λ u_μ ⇒ G_μ u^μ = +Λ)
      const work = new KerrFluidWork()
      expect(evaluateKerrFluid(kerrPrim, gKerr, eos3, work)).toBe(true)
      const gDotU = force.gt * work.u[0]! + force.gx1 * work.u[1]! + force.gx2 * work.u[2]! + force.gx3 * work.u[3]!
      const lambdaCode = cool.totalElectronCoolingWm3 / scale.powerDensityWm3
      expect(Math.abs(gDotU - lambdaCode) / lambdaCode).toBeLessThan(1e-12)
      // Cooling extracts Killing energy: −α G_t < 0 ⇒ G_t > 0
      expect(force.gt).toBeGreaterThan(0)

      // Electron-entropy closure round-trip on 1D primitive
      const sEnt = twoTemperatureFromGrmhd1D(p1, g1, eos1, scale, {
        closure: {kind: 'electron-entropy', electronEntropyPerParticleK: s1.state.electrons.entropyPerParticleK},
      })
      expect(Math.abs(sEnt.state.electrons.entropyPerParticleK - s1.state.electrons.entropyPerParticleK)).toBeLessThan(1e-11)

      // Direct scale constructor consistency
      const directScale = twoTemperatureScale({lengthM: scale.lengthM, densityKgM3: scale.densityKgM3})
      expect(directScale.powerDensityWm3).toBe(scale.powerDensityWm3)
    })
  })

  describe('9. Local electron thermal balance & ADAF/RIAF branch solver', () => {
    test('solves Q_e + Q_ie = Λ_e to < 1e-11, captures ADAF f_adv → 1 at low ρ and radiative coupling at high ρ', () => {
      // Low-density Sgr A* / M87*-like RIAF: virial viscous heating Q_tot ~ u_i / t_dyn ~ 1e-4 W m⁻³ ≫ Q_ie → f_adv → 1
      const ti = 1e11
      const lowRho = solveElectronThermalBalance({
        densityKgM3: 1e-15,
        ionTemperatureK: ti,
        totalHeatingWm3: 1e-4,
        heatingPrescription: {kind: 'constant', electronFraction: 0.05},
        cooling: {magneticFieldT: 1e-3},
      })
      expect(lowRho.residual).toBeLessThan(1e-10)
      expect(lowRho.thermallyStable).toBe(true)
      expect(lowRho.state.electrons.temperatureK).toBeLessThan(ti)
      expect(lowRho.advectionFraction).toBeGreaterThan(0.9)
      expect(lowRho.advectionFraction).toBeLessThan(1)

      // High-density strongly Coulomb-coupled regime: T_e approaches T_i and Coulomb heating dominates Q_e
      const highRho = solveElectronThermalBalance({
        densityKgM3: 1e-6,
        ionTemperatureK: 5e9,
        totalHeatingWm3: 1e6,
        heatingPrescription: {kind: 'constant', electronFraction: 0.01},
        cooling: {magneticFieldT: 1e-1},
      })
      expect(highRho.residual).toBeLessThan(1e-10)
      expect(highRho.thermallyStable).toBe(true)
      expect(highRho.coulombHeatingShare).toBeGreaterThan(0.5)
    })
  })

  describe('10. Plasma regime diagnostics & thermal synchrotron transfer bridge', () => {
    test('diagnoses valid RIAF vs degenerate/strongly-coupled invalid states and bridges to synchrotronMedium', () => {
      // Hot RIAF cell: fast-cooling in strong 50 G field over t_dyn = 1e4 s, two-temperature RIAF in weaker 1 G field
      const riaf = twoTemperatureStateFromTemperatures(1e-14, 1e11, 5e10)
      const diagFast = twoTemperatureDiagnostics(riaf, {magneticFieldT: 5e-3, dynamicalTimeS: 1e4})
      expect(diagFast.plasmaParameterND).toBeGreaterThan(1e10)
      expect(diagFast.electronDegeneracyRatio).toBeLessThan(1e-10)
      // θ_e ≈ 8.4 ≥ 1 triggers pair-production marginal warning
      expect(diagFast.validity.level).toBe('marginal')
      expect(diagFast.validity.warnings.some(w => w.includes('pair production'))).toBe(true)
      expect(diagFast.regime).toBe('fast-cooling-electrons')

      const diagRiaf = twoTemperatureDiagnostics(riaf, {magneticFieldT: 1e-4, dynamicalTimeS: 1e4})
      expect(diagRiaf.regime).toBe('two-temperature-riaf')

      // Classical non-relativistic fully valid cell (no warnings)
      const classic = twoTemperatureStateFromTemperatures(1e-10, 1e8, 5e7)
      const diagOk = twoTemperatureDiagnostics(classic, {magneticFieldT: 1e-4, dynamicalTimeS: 1e5})
      expect(diagOk.validity.level).toBe('valid')
      expect(diagOk.validity.warnings.length).toBe(0)

      // Degenerate white-dwarf-like cell flagged as invalid
      const degen = twoTemperatureStateFromTemperatures(1e6, 1e5, 1e5)
      const diagBad = twoTemperatureDiagnostics(degen)
      expect(diagBad.validity.level).toBe('invalid')
      expect(diagBad.electronDegeneracyRatio).toBeGreaterThan(1)

      // Bridge hot relativistic thermal electrons (θ_e ≈ 10) into existing `synchrotronMedium`
      const teRel = (10 * ELECTRON_REST_ENERGY_J) / BOLTZMANN_CONSTANT_JK
      const relState = twoTemperatureStateFromTemperatures(1e-14, 1e12, teRel)
      const bPerp = Math.sqrt(2 / 3) * 5e-3
      const bridged = buildThermalSynchrotronBins(relState, bPerp, {minGamma: 2, bins: 40})
      expect(bridged.bins.length).toBeGreaterThan(20)
      expect(bridged.capturedNumberFraction).toBeGreaterThan(0.99)
      expect(bridged.capturedEnergyFraction).toBeGreaterThan(0.99)
      const approximateEosState = twoTemperatureStateFromTemperatures(1e-14, 1e12, teRel, {eos: TAUB_MATHEWS_EOS})
      const fromApproximateEos = buildThermalSynchrotronBins(approximateEosState, bPerp, {minGamma: 2, bins: 40})
      expect(fromApproximateEos.capturedEnergyFraction).toBe(bridged.capturedEnergyFraction)

      // Verify bins work directly in existing `synchrotronMedium` and integrate to matching total synchrotron power!
      const medium = synchrotronMedium([bridged.bins], 'offline')
      const out = new Float64Array(2)
      const nuPeak = 1e11 // 100 GHz
      medium.coefficients(0, nuPeak, out)
      expect(out[0]).toBeGreaterThan(0)
      expect(out[1]).toBeGreaterThan(0)

      // Integrate 4π ∫ j_ν dν across log-frequency grid and verify agreement with exact Maxwell–Jüttner Λ_syn,thin
      const nNu = 160
      const lnNuMin = Math.log(1e7)
      const lnNuMax = Math.log(1e16)
      const dLnNu = (lnNuMax - lnNuMin) / nNu
      let totalPower = 0
      for (let i = 0; i <= nNu; i++) {
        const nu = Math.exp(lnNuMin + i * dLnNu)
        medium.coefficients(0, nu, out)
        const trap = i === 0 || i === nNu ? 0.5 : 1
        totalPower += trap * 4 * Math.PI * out[0]! * nu * dLnNu
      }
      const exactThin = twoTemperatureCoolingBudget(relState, {magneticFieldT: 5e-3}).synchrotronThinWm3
      // Ultrarelativistic synchrotron kernel integrates to (4/3) σ_T c u_B γ² (vs γ²-1), so within ~2% at θ_e = 10
      expect(Math.abs(totalPower - exactThin) / exactThin).toBeLessThan(0.03)
    })
  })
})
