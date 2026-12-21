// Capability 9: Local electron thermal balance & ADAF/RIAF radiative-efficiency solver.
//
// Solves the steady-state local electron energy equation at fixed (ρ, T_i, B, Q_tot):
//   Q_e(T_e) + Q_ie(T_i, T_e) = Λ_e(T_e)
// for the equilibrium electron temperature T_e^*, returning the local advection fraction
//   f_adv = 1 − Λ_e / Q_tot
// and thermal stability derivative d(Λ_e − Q_e − Q_ie) / d(ln T_e).
//
// References:
//   • Narayan & Yi (1995, ApJ 452, 710, §3): two-temperature ADAF electron thermal balance & f_adv.
//   • Esin, McClintock & Narayan (1997, ApJ 489, 865): RIAF radiative efficiency and Coulomb coupling transition.

import {twoTemperatureCoolingBudget} from './twoTemperatureCooling'
import type {CoolingBudget, CoolingBudgetOptions} from './twoTemperatureCooling'
import {coulombExchangeRate} from './twoTemperatureCoulomb'
import type {CoulombExchangeOptions, CoulombExchangeResult} from './twoTemperatureCoulomb'
import {PURE_HYDROGEN_COMPOSITION, twoTemperatureStateFromTemperatures} from './twoTemperatureEos'
import {heatingPartitionFraction} from './twoTemperatureHeating'
import type {HeatingPartitionResult, HeatingPrescription} from './twoTemperatureHeating'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  SPEED_OF_LIGHT_MS,
  SYNGE_EOS,
  TwoTemperatureError,
  VACUUM_PERMEABILITY_HM,
} from './twoTemperatureTypes'
import type {PlasmaComposition, TwoTemperatureEosModel, TwoTemperatureState} from './twoTemperatureTypes'

export interface ElectronThermalBalanceOptions {
  /** Rest-mass density ρ, kg m⁻³ (> 0). */
  readonly densityKgM3: number
  /** Fixed ion kinetic temperature T_i, K (> 0). */
  readonly ionTemperatureK: number
  /** Total volumetric turbulent/viscous heating rate Q_tot, W m⁻³ (≥ 0). */
  readonly totalHeatingWm3?: number
  /** Subgrid heating partition prescription for Q_e = f_e Q_tot (default constant f_e = 0.01). */
  readonly heatingPrescription?: HeatingPrescription
  /** Explicit electron heating rate Q_e, W m⁻³ (≥ 0; overrides totalHeatingWm3/heatingPrescription for Q_e). */
  readonly electronHeatingWm3?: number
  readonly composition?: PlasmaComposition
  readonly eos?: TwoTemperatureEosModel
  readonly coulomb?: CoulombExchangeOptions
  readonly cooling?: CoolingBudgetOptions
  /** Optional lower/upper search bounds for T_e [K] (defaults [1e2, 1e14]). */
  readonly minElectronTemperatureK?: number
  readonly maxElectronTemperatureK?: number
  /** Relative tolerance on T_e^* (default 1e-12). */
  readonly tolerance?: number
  readonly maxIterations?: number
}

export interface ElectronThermalBalanceResult {
  readonly state: TwoTemperatureState
  readonly cooling: CoolingBudget
  readonly coulomb: CoulombExchangeResult
  readonly heatingPartition: HeatingPartitionResult
  readonly ionHeatingWm3: number
  readonly electronHeatingWm3: number
  /** Fraction of total heating advected rather than radiated: f_adv = 1 − Λ_e / Q_tot (NaN when Q_tot = 0). */
  readonly advectionFraction: number
  /** Local radiative efficiency Λ_e / Q_tot = 1 − f_adv (NaN when Q_tot = 0). */
  readonly radiativeEfficiency: number
  /** Share of electron heating supplied by Coulomb collisions: Q_ie / (Q_e + Q_ie). */
  readonly coulombHeatingShare: number
  /** Thermal stability slope d(Λ_e − Q_e − Q_ie) / d(ln T_e) [W m⁻³]; > 0 indicates a thermally stable branch. */
  readonly stabilitySlopeWm3: number
  readonly thermallyStable: boolean
  /** Normalized balance residual |Q_e + Q_ie − Λ_e| / max(|Q_e|, |Q_ie|, |Λ_e|). */
  readonly residual: number
  readonly iterations: number
}

/**
 * Solve local steady-state electron thermal balance Q_e + Q_ie(T_i, T_e^*) = Λ_e(T_e^*)
 * for the equilibrium electron temperature T_e^* and ADAF/RIAF radiative-efficiency diagnostics.
 */
export function solveElectronThermalBalance(
  options: ElectronThermalBalanceOptions,
): ElectronThermalBalanceResult {
  assertPositiveFinite(options.densityKgM3, 'densityKgM3')
  assertPositiveFinite(options.ionTemperatureK, 'ionTemperatureK')
  const qTot = options.totalHeatingWm3 ?? 0
  assertNonNegativeFinite(qTot, 'totalHeatingWm3')
  if (options.electronHeatingWm3 !== undefined) {
    assertNonNegativeFinite(options.electronHeatingWm3, 'electronHeatingWm3')
  }

  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const prescription: HeatingPrescription = options.heatingPrescription ?? {kind: 'constant', electronFraction: 0.01}
  const tMin = options.minElectronTemperatureK ?? 1e2
  const tMax = options.maxElectronTemperatureK ?? 1e14
  assertPositiveFinite(tMin, 'minElectronTemperatureK')
  assertPositiveFinite(tMax, 'maxElectronTemperatureK')
  if (!(tMax > tMin)) {
    throw new TwoTemperatureError('invalid-input', 'maxElectronTemperatureK must exceed minElectronTemperatureK')
  }
  const tol = options.tolerance ?? 1e-12
  const maxIt = options.maxIterations ?? 100
  const B = options.cooling?.magneticFieldT ?? 0
  const uB = (B * B) / (2 * VACUUM_PERMEABILITY_HM)

  const evaluate = (lnTe: number) => {
    const Te = Math.exp(lnTe)
    const state = twoTemperatureStateFromTemperatures(options.densityKgM3, options.ionTemperatureK, Te, {
      composition,
      eos,
    })
    const ionRestDensity = state.ions.numberDensityM3 * state.ions.particleMassKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
    const heatingPartition = heatingPartitionFraction(
      {
        ionPlasmaBeta: uB > 0 ? state.ions.pressurePa / uB : Infinity,
        ionMagnetization: uB > 0 ? (2 * uB) / ionRestDensity : 0,
        enthalpyMagnetization: uB > 0 ? (2 * uB) / state.totalEnthalpyDensityJm3 : 0,
        temperatureRatioTiOverTe: state.temperatureRatioTiOverTe,
      },
      prescription,
    )
    const electronHeatingWm3 =
      options.electronHeatingWm3 !== undefined ? options.electronHeatingWm3 : heatingPartition.electronFraction * qTot
    const ionHeatingWm3 =
      options.electronHeatingWm3 !== undefined ? Math.max(0, qTot - electronHeatingWm3) : heatingPartition.ionFraction * qTot
    const coulomb = coulombExchangeRate(state, options.coulomb)
    const cooling = twoTemperatureCoolingBudget(state, options.cooling)
    // Net electron heating rate: positive at low T_e (heating > cooling), negative at high T_e (cooling > heating).
    const net = electronHeatingWm3 + coulomb.ionToElectronRateWm3 - cooling.totalElectronCoolingWm3
    const scale = Math.max(
      Math.abs(electronHeatingWm3),
      Math.abs(coulomb.ionToElectronRateWm3),
      Math.abs(cooling.totalElectronCoolingWm3),
      1e-300,
    )
    return {state, heatingPartition, ionHeatingWm3, electronHeatingWm3, coulomb, cooling, net, scale}
  }

  // Scan logarithmically across [tMin, tMax] to bracket a thermally stable root (net transitions + → −).
  const lnMin = Math.log(tMin)
  const lnMax = Math.log(tMax)
  const scanSteps = 60
  let a = lnMin
  let evA = evaluate(a)
  let bracketed = false
  let b = lnMax
  let evB = evA

  for (let i = 1; i <= scanSteps; i++) {
    const x = lnMin + ((lnMax - lnMin) * i) / scanSteps
    const evX = evaluate(x)
    if (evA.net >= 0 && evX.net <= 0) {
      b = x
      evB = evX
      bracketed = true
      break
    }
    if ((evA.net > 0 && evX.net < 0) || (evA.net < 0 && evX.net > 0)) {
      b = x
      evB = evX
      bracketed = true
      break
    }
    a = x
    evA = evX
  }

  if (!bracketed) {
    throw new TwoTemperatureError(
      'convergence-failed',
      `No electron thermal balance root found in [${tMin}, ${tMax}] K (net heating did not change sign)`,
      {tMin, tMax, netAtMin: evaluate(lnMin).net, netAtMax: evA.net},
    )
  }

  // Brent's method in ln(T_e) on [a, b]
  let fa = evA.net
  let fb = evB.net
  let c = a
  let fc = fa
  let d = b - a
  let e = d
  let best = Math.abs(fa) < Math.abs(fb) ? evA : evB
  let iterations = 0

  for (; iterations < maxIt; iterations++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) {
      c = a
      fc = fa
      d = b - a
      e = d
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b
      b = c
      c = a
      fa = fb
      fb = fc
      fc = fa
    }
    const tol1 = 4e-16 * Math.abs(b) + 0.5 * tol
    const xm = 0.5 * (c - b)
    if (Math.abs(xm) <= tol1 || fb === 0) break

    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa
      let p: number
      let q: number
      if (a === c) {
        p = 2 * xm * s
        q = 1 - s
      } else {
        const qq = fa / fc
        const r = fb / fc
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1))
        q = (qq - 1) * (r - 1) * (s - 1)
      }
      if (p > 0) q = -q
      p = Math.abs(p)
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d
        d = p / q
      } else {
        d = xm
        e = d
      }
    } else {
      d = xm
      e = d
    }
    a = b
    fa = fb
    b += Math.abs(d) > tol1 ? d : xm >= 0 ? tol1 : -tol1
    evB = evaluate(b)
    fb = evB.net
    best = evB
    if (Math.abs(fb) / evB.scale <= tol) break
  }

  // Numerical thermal stability derivative d(Λ_e − Q_e − Q_ie) / d(ln T_e) = -d(net)/d(ln T_e)
  const h = 1e-6
  const netPlus = evaluate(b + h).net
  const netMinus = evaluate(b - h).net
  const stabilitySlopeWm3 = -(netPlus - netMinus) / (2 * h)

  const effectiveTotalHeating = qTot > 0 ? qTot : best.ionHeatingWm3 + best.electronHeatingWm3
  const radiativeEfficiency =
    effectiveTotalHeating > 0 ? best.cooling.totalElectronCoolingWm3 / effectiveTotalHeating : Number.NaN
  const advectionFraction = effectiveTotalHeating > 0 ? 1 - radiativeEfficiency : Number.NaN
  const denomElec = best.electronHeatingWm3 + best.coulomb.ionToElectronRateWm3
  const coulombHeatingShare = denomElec !== 0 ? best.coulomb.ionToElectronRateWm3 / denomElec : 0

  return {
    state: best.state,
    cooling: best.cooling,
    coulomb: best.coulomb,
    heatingPartition: best.heatingPartition,
    ionHeatingWm3: best.ionHeatingWm3,
    electronHeatingWm3: best.electronHeatingWm3,
    advectionFraction,
    radiativeEfficiency,
    coulombHeatingShare,
    stabilitySlopeWm3,
    thermallyStable: stabilitySlopeWm3 > 0,
    residual: Math.abs(best.net) / best.scale,
    iterations,
  }
}
