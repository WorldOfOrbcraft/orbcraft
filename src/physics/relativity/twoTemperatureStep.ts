// Capability 6: Conservative, stiff-safe implicit two-temperature thermal evolution step.
//
// Solves the coupled ion-electron internal-energy backward-Euler equations at fixed density ρ:
//   u_i(T_i^{n+1}) - u_i^n = Δt [ Q_i - Q_ie(T_i^{n+1}, T_e^{n+1}) - Λ_i ]
//   u_e(T_e^{n+1}) - u_e^n = Δt [ Q_e + Q_ie(T_i^{n+1}, T_e^{n+1}) - Λ_e(T_e^{n+1}) ]
//
// Exact energy-manifold reduction:
//   Summing both equations eliminates Q_ie identically:
//     u_i(T_i) = U_i(T_e) ≡ u_tot^n + Δt (Q_tot − Λ_i) − u_e(T_e) − Δt Λ_e(T_e).
//   Because u_e(T_e) + Δt Λ_e(T_e) → +∞ as T_e → ∞, U_i(T_e) > 0 defines a bounded open interval
//   T_e ∈ (0, T_{e,max}) on which T_i(T_e) = u_i⁻¹(U_i(T_e)) enforces exact total-energy conservation
//   by construction. On (0, T_{e,max}), the 1D electron residual
//     g(T_e) = u_e(T_e) − u_e^n − Δt [ Q_e(T_i(T_e), T_e) + Q_ie(T_i(T_e), T_e) − Λ_e(T_e) ]
//   is solved by Brent's method in ln(T_e) when a positive-temperature root can be bracketed.
//
// References:
//   • Ressler et al. (2015, MNRAS 454, 1848); Sądowski et al. (2017, MNRAS 466, 705);
//     Chael et al. (2018, MNRAS 478, 5209): operator-split implicit local thermal updates in 2T GRMHD.

import {twoTemperatureCoolingBudget} from './twoTemperatureCooling'
import type {CoolingBudget, CoolingBudgetOptions} from './twoTemperatureCooling'
import {coulombExchangeRate} from './twoTemperatureCoulomb'
import type {CoulombExchangeOptions} from './twoTemperatureCoulomb'
import {speciesThermodynamics, twoTemperatureStateFromTemperatures} from './twoTemperatureEos'
import {heatingPartitionFraction} from './twoTemperatureHeating'
import type {HeatingPrescription} from './twoTemperatureHeating'
import {recoverSpeciesTemperature} from './twoTemperatureRecovery'
import {
  assertNonNegativeFinite,
  SPEED_OF_LIGHT_MS,
  TwoTemperatureError,
  VACUUM_PERMEABILITY_HM,
} from './twoTemperatureTypes'
import type {TwoTemperatureState} from './twoTemperatureTypes'

export interface ThermalStepOptions {
  /** Proper time step Δt, s (≥ 0). */
  readonly dtS: number
  /** Total volumetric viscous/turbulent/shock heating rate Q_tot, W m⁻³ (≥ 0; used with `heatingPrescription`). */
  readonly totalHeatingWm3?: number
  /** Subgrid heating partition prescription for splitting `totalHeatingWm3` into (Q_i, Q_e). Default constant f_e = 0.5. */
  readonly heatingPrescription?: HeatingPrescription
  /** Optional explicit ion heating rate Q_i, W m⁻³ (≥ 0; overrides totalHeatingWm3 when either explicit rate is given). */
  readonly ionHeatingWm3?: number
  /** Optional explicit electron heating rate Q_e, W m⁻³ (≥ 0). */
  readonly electronHeatingWm3?: number
  /** Optional fixed ion cooling rate Λ_i, W m⁻³ (≥ 0; default 0). */
  readonly ionCoolingWm3?: number
  /** Enable Coulomb energy exchange (default true). */
  readonly includeCoulomb?: boolean
  /** Coulomb exchange model options. */
  readonly coulomb?: CoulombExchangeOptions
  /** Enable the built-in `twoTemperatureCoolingBudget` (defaults to true when `cooling` is supplied). */
  readonly includeCooling?: boolean
  /** Cooling budget options (B, u_rad, T_rad, scaleHeightM, etc.). */
  readonly cooling?: CoolingBudgetOptions
  /** Signed electron cooling rate Λ_e(state) [W m⁻³], added independently of built-in cooling. Ion-temperature dependence must permit fixed-point convergence. */
  readonly customElectronCoolingWm3?: (state: TwoTemperatureState) => number
  /** Relative residual tolerance on species energies (default 1e-13). */
  readonly tolerance?: number
  /** Maximum iterations for root finding (default 100). */
  readonly maxIterations?: number
}

export interface ThermalStepResult {
  readonly state: TwoTemperatureState
  /** Energy added to ions by external heating, Δt Q_i [J m⁻³]. */
  readonly heatingIonJm3: number
  /** Energy added to electrons by external heating, Δt Q_e [J m⁻³]. */
  readonly heatingElectronJm3: number
  /** Net energy transferred from ions to electrons by Coulomb collisions, Δt Q_ie [J m⁻³]. */
  readonly coulombTransferredJm3: number
  /** Net energy radiated by electrons, Δt Λ_e [J m⁻³]. */
  readonly coolingElectronJm3: number
  /** Net energy lost by ions directly, Δt Λ_i [J m⁻³]. */
  readonly coolingIonJm3: number
  /** Final electron heating fraction f_e used at the implicit state. */
  readonly electronHeatingFraction: number
  /** Final cooling budget (computed if built-in cooling was enabled). */
  readonly coolingBudget?: CoolingBudget
  /** Relative discrete energy conservation residual |Δ(u_i+u_e) - Δt(Q_tot - Λ_e - Λ_i)| / scale. */
  readonly energyConservationError: number
  readonly residual: number
  readonly iterations: number
}

/**
 * Advance a two-temperature plasma cell over proper time Δt using an energy-conserving
 * backward-Euler implicit solver. Throws when a physical root cannot be resolved.
 */
export function advanceTwoTemperatureThermal(
  state: TwoTemperatureState,
  options: ThermalStepOptions,
): ThermalStepResult {
  const dt = options.dtS
  assertNonNegativeFinite(dt, 'dtS')
  const explicitMode = options.ionHeatingWm3 !== undefined || options.electronHeatingWm3 !== undefined
  const qIonExplicit = options.ionHeatingWm3 ?? 0
  const qElecExplicit = options.electronHeatingWm3 ?? 0
  const qTotInput = options.totalHeatingWm3 ?? 0
  const lambdaI = options.ionCoolingWm3 ?? 0
  assertNonNegativeFinite(qIonExplicit, 'ionHeatingWm3')
  assertNonNegativeFinite(qElecExplicit, 'electronHeatingWm3')
  assertNonNegativeFinite(qTotInput, 'totalHeatingWm3')
  assertNonNegativeFinite(lambdaI, 'ionCoolingWm3')

  const includeCoulomb = options.includeCoulomb ?? true
  const includeBuiltInCooling = options.includeCooling ?? options.cooling !== undefined
  const tol = options.tolerance ?? 1e-13
  const maxIt = options.maxIterations ?? 100
  if (!(Number.isFinite(tol) && tol > 0 && Number.isInteger(maxIt) && maxIt >= 1)) {
    throw new TwoTemperatureError('invalid-input', 'Invalid tolerance or maxIterations for advanceTwoTemperatureThermal')
  }

  const prescription: HeatingPrescription = options.heatingPrescription ?? {kind: 'constant', electronFraction: 0.5}
  const B = options.cooling?.magneticFieldT ?? 0
  const uB = (B * B) / (2 * VACUUM_PERMEABILITY_HM)
  const c2 = SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const qTot = explicitMode ? qIonExplicit + qElecExplicit : qTotInput

  if (dt === 0) {
    const budget = includeBuiltInCooling ? twoTemperatureCoolingBudget(state, options.cooling) : undefined
    const fe0 = explicitMode
      ? qTot > 0
        ? qElecExplicit / qTot
        : 0.5
      : heatingPartitionFraction(
          {
            ionPlasmaBeta: uB > 0 ? state.ions.pressurePa / uB : Infinity,
            ionMagnetization: uB > 0 ? (2 * uB) / (state.ions.numberDensityM3 * state.ions.particleMassKg * c2) : 0,
            enthalpyMagnetization: uB > 0 ? (2 * uB) / state.totalEnthalpyDensityJm3 : 0,
            temperatureRatioTiOverTe: state.temperatureRatioTiOverTe,
          },
          prescription,
        ).electronFraction
    return {
      state,
      heatingIonJm3: 0,
      heatingElectronJm3: 0,
      coulombTransferredJm3: 0,
      coolingElectronJm3: 0,
      coolingIonJm3: 0,
      electronHeatingFraction: fe0,
      coolingBudget: budget,
      energyConservationError: 0,
      residual: 0,
      iterations: 0,
    }
  }

  const ui0 = state.ions.internalEnergyJm3
  const ue0 = state.electrons.internalEnergyJm3
  const uTot0 = ui0 + ue0
  const eBudget = uTot0 + dt * (qTot - lambdaI)
  if (!(eBudget > 0)) {
    throw new TwoTemperatureError(
      'unphysical-regime',
      `Fixed ion cooling drains more than total available energy over Δt (u_tot + Δt(Q_tot - Λ_i) = ${eBudget})`,
      {eBudget},
    )
  }

  const ne = state.electrons.numberDensityM3
  const ni = state.ions.numberDensityM3
  const ionRestDensity = ni * state.ions.particleMassKg * c2
  const refTiForCustom = state.ions.temperatureK

  // Compute electron energy + cooling demand D_e(T_e) = u_e(T_e) + Δt Λ_e(T_e)
  // Built-in cooling depends solely on (n_e, n_i, T_e), so D_e(T_e) is strictly independent of T_i.
  const electronDemand = (lnTe: number, tiHint = refTiForCustom): {
    readonly ue: number
    readonly lamE: number
    readonly demand: number
    readonly budget?: CoolingBudget
  } => {
    const Te = Math.exp(lnTe)
    let budget: CoolingBudget | undefined
    let lamE = 0
    if (includeBuiltInCooling || options.customElectronCoolingWm3) {
      const probe = twoTemperatureStateFromTemperatures(state.densityKgM3, tiHint, Te, {
        composition: state.composition,
        eos: state.eos,
      })
      if (includeBuiltInCooling) {
        budget = twoTemperatureCoolingBudget(probe, options.cooling)
        lamE += budget.totalElectronCoolingWm3
      }
      if (options.customElectronCoolingWm3) {
        const custom = options.customElectronCoolingWm3(probe)
        if (!Number.isFinite(custom)) {
          throw new TwoTemperatureError('invalid-state', 'customElectronCoolingWm3 returned non-finite value')
        }
        lamE += custom
      }
      return {ue: probe.electrons.internalEnergyJm3, lamE, demand: probe.electrons.internalEnergyJm3 + dt * lamE, budget}
    }
    const elec = speciesThermodynamics('electron', ne, Te, {composition: state.composition, eos: state.eos})
    return {ue: elec.internalEnergyJm3, lamE: 0, demand: elec.internalEnergyJm3}
  }

  // Locate the unique upper bound lnTeMax where U_i(T_e) = eBudget - D_e(T_e) = 0.
  let lnLoBound = Math.log(state.electrons.temperatureK)
  let lnHiBound = lnLoBound
  // Step down until U_i > 0
  for (let k = 0; k < 200 && electronDemand(lnLoBound).demand >= eBudget; k++) {
    lnHiBound = lnLoBound
    lnLoBound -= 2
  }
  if (electronDemand(lnLoBound).demand >= eBudget) {
    throw new TwoTemperatureError('unphysical-regime', 'Could not bracket positive ion energy on energy manifold')
  }
  // Step up until U_i <= 0
  for (let k = 0; k < 200 && electronDemand(lnHiBound).demand < eBudget; k++) {
    lnLoBound = lnHiBound
    lnHiBound += 2
  }
  if (electronDemand(lnHiBound).demand < eBudget) {
    throw new TwoTemperatureError('unphysical-regime', 'Could not bracket upper electron temperature bound T_{e,max}')
  }
  // Bisect tightly to find lnTeMax where eBudget - D_e(T_e) transitions from > 0 to <= 0
  let loM = lnLoBound
  let hiM = lnHiBound
  for (let k = 0; k < 64; k++) {
    const mid = 0.5 * (loM + hiM)
    if (electronDemand(mid).demand < eBudget) loM = mid
    else hiM = mid
    if (hiM - loM <= 1e-13 * Math.max(1, Math.abs(loM))) break
  }
  const lnTeMax = loM // Strictly satisfies U_i(exp(lnTeMax)) > 0

  interface ManifoldEval {
    readonly st: TwoTemperatureState
    readonly qi: number
    readonly qe: number
    readonly fe: number
    readonly qie: number
    readonly lamE: number
    readonly budget?: CoolingBudget
    readonly g: number
    readonly rTot: number
    readonly scaleTot: number
    readonly scaleE: number
  }

  const evalManifold = (lnTe: number): ManifoldEval => {
    const Te = Math.exp(lnTe)
    let dem = electronDemand(lnTe)
    let ui = eBudget - dem.demand
    if (!(ui > 0)) {
      ui = 1e-300 * eBudget
    }
    let Ti = recoverSpeciesTemperature('ion', ni, ui, {
      composition: state.composition,
      eos: state.eos,
      tolerance: 1e-14,
    }).temperatureK

    // When custom cooling depends on T_i, iterate the energy constraint before evaluating the electron equation.
    if (options.customElectronCoolingWm3) {
      for (let fp = 0; fp < maxIt; fp++) {
        const nextDem = electronDemand(lnTe, Ti)
        const nextUi = eBudget - nextDem.demand
        if (!(nextUi > 0)) break
        const nextTi = recoverSpeciesTemperature('ion', ni, nextUi, {
          composition: state.composition,
          eos: state.eos,
          tolerance: 1e-14,
        }).temperatureK
        const rel = Math.abs(nextTi - Ti) / Ti
        dem = nextDem
        Ti = nextTi
        if (rel < 1e-13) break
      }
    }

    const st = twoTemperatureStateFromTemperatures(state.densityKgM3, Ti, Te, {
      composition: state.composition,
      eos: state.eos,
    })

    let qi: number
    let qe: number
    let fe: number
    if (explicitMode) {
      qi = qIonExplicit
      qe = qElecExplicit
      fe = qTot > 0 ? qe / qTot : 0.5
    } else if (qTot === 0) {
      qi = 0
      qe = 0
      fe = 0.5
    } else {
      const part = heatingPartitionFraction(
        {
          ionPlasmaBeta: uB > 0 ? st.ions.pressurePa / uB : Infinity,
          ionMagnetization: uB > 0 ? (2 * uB) / ionRestDensity : 0,
          enthalpyMagnetization: uB > 0 ? (2 * uB) / st.totalEnthalpyDensityJm3 : 0,
          temperatureRatioTiOverTe: st.temperatureRatioTiOverTe,
        },
        prescription,
      )
      fe = part.electronFraction
      qe = fe * qTot
      qi = (1 - fe) * qTot
    }

    const coulombRes = includeCoulomb ? coulombExchangeRate(st, options.coulomb) : undefined
    const qie = coulombRes ? coulombRes.ionToElectronRateWm3 : 0
    // Evaluate the actual rate at the returned state so conservation cannot pass using a lagged callback value.
    if (options.customElectronCoolingWm3) dem = electronDemand(lnTe, Ti)
    const lamE = dem.lamE
    const g = st.electrons.internalEnergyJm3 - ue0 - dt * (qe + qie - lamE)
    const rTot = st.totalInternalEnergyJm3 - uTot0 - dt * (qi + qe - lamE - lambdaI)
    const scaleTot = Math.max(uTot0, st.totalInternalEnergyJm3, dt * (qTot + Math.abs(lamE) + lambdaI), 1e-300)
    const coulombStiffScale =
      coulombRes && Number.isFinite(coulombRes.equilibrationTimeS) && coulombRes.equilibrationTimeS > 0
        ? (dt / coulombRes.equilibrationTimeS) * coulombRes.effectiveHeatCapacityJm3K * st.electrons.temperatureK
        : 0
    const scaleE = Math.max(
      ue0,
      st.electrons.internalEnergyJm3,
      dt * (qe + Math.abs(qie) + Math.abs(lamE)),
      coulombStiffScale,
      scaleTot,
      1e-300,
    )
    return {st, qi, qe, fe, qie, lamE, budget: dem.budget, g, rTot, scaleTot, scaleE}
  }

  // Search for a sign change of g(lnTe) on the positive-energy manifold.
  // Start at the initial electron temperature, with the energy bound as the warm endpoint.
  let a = Math.min(Math.log(state.electrons.temperatureK), lnTeMax - 1e-6)
  let b = lnTeMax
  let evA = evalManifold(a)
  let evB = evalManifold(b)

  if (evA.g > 0) {
    // Initial guess is already above root; step downward until g <= 0
    b = a
    evB = evA
    for (let k = 0; k < 200 && evA.g > 0; k++) {
      a -= 2
      evA = evalManifold(a)
    }
  } else if (evB.g < 0) {
    // Very rare case where ion heating + u_i^0 <= dt * lambdaI near lnTeMax: scan close to lnTeMax
    const epsList = [1e-4, 1e-7, 1e-10, 1e-12]
    for (const eps of epsList) {
      const cand = lnTeMax - eps
      const evC = evalManifold(cand)
      if (evC.g >= 0) {
        b = cand
        evB = evC
        break
      }
    }
  }

  if (!((evA.g <= 0 && evB.g >= 0) || (evA.g >= 0 && evB.g <= 0))) {
    throw new TwoTemperatureError(
      'convergence-failed',
      `advanceTwoTemperatureThermal could not bracket electron root (g(a)=${evA.g}, g(b)=${evB.g})`,
      {ga: evA.g, gb: evB.g},
    )
  }

  // Brent's method in ln(T_e) on [a, b]
  let fa = evA.g
  let fb = evB.g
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
    const tol1 = 4e-16 * Math.abs(b) + 1e-15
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
    evB = evalManifold(b)
    fb = evB.g
    best = evB
    if (Math.abs(fb) / evB.scaleE <= tol && Math.abs(evB.rTot) / evB.scaleTot <= tol) break
  }

  const heatingIonJm3 = dt * best.qi
  const heatingElectronJm3 = dt * best.qe
  const coulombTransferredJm3 = dt * best.qie
  const coolingElectronJm3 = dt * best.lamE
  const coolingIonJm3 = dt * lambdaI
  const deltaTotal = best.st.totalInternalEnergyJm3 - uTot0
  const expectedDelta = heatingIonJm3 + heatingElectronJm3 - coolingElectronJm3 - coolingIonJm3
  const energyConservationError = Math.abs(deltaTotal - expectedDelta) / best.scaleTot
  const residual = Math.max(Math.abs(best.g) / best.scaleE, energyConservationError)

  if (!Number.isFinite(residual) || residual > Math.max(tol * 1000, 1e-8) || energyConservationError > tol) {
    throw new TwoTemperatureError(
      'convergence-failed',
      `advanceTwoTemperatureThermal did not converge to tolerance (residual = ${residual})`,
      {residual},
    )
  }

  return {
    state: best.st,
    heatingIonJm3,
    heatingElectronJm3,
    coulombTransferredJm3,
    coolingElectronJm3,
    coolingIonJm3,
    electronHeatingFraction: best.fe,
    coolingBudget: best.budget,
    energyConservationError,
    residual,
    iterations,
  }
}
