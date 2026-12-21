// Capability 4: Subgrid turbulent & magnetic-reconnection heating partition prescriptions
// and EHT post-processing temperature-ratio closures.
//
// References:
//   • Howes (2010, MNRAS 409, L104, eq. 3):
//     gyrokinetic Alfvénic turbulent cascade damping partition Q_i / Q_e(β_i, T_i/T_e).
//   • Kawazura, Barnes & Schekochihin (2019, PNAS 116, 771, eq. 2):
//     hybrid-gyrokinetic turbulence heating partition Q_i / Q_e(β_i, T_i/T_e).
//   • Werner, Uzdensky, Begelman, Cerutti & Nalewajko (2018, MNRAS 473, 4840, eq. 3);
//     Chael et al. (2018, MNRAS 478, 5209): relativistic magnetic reconnection electron heating f_e(σ_i).
//   • Chael et al. (2018, MNRAS 478, 5209, eq. 13):
//     fit to irreversible heating from Rowan, Sironi & Narayan (2017, ApJ 850, 29).
//   • Mościbrodzka, Falcke & Shiokawa (2016, A&A 586, A38, eq. 1):
//     EHT R_low–R_high algebraic post-processing T_i / T_e(β) closure.

import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  ELECTRON_MASS_KG,
  PROTON_MASS_KG,
  TwoTemperatureError,
} from './twoTemperatureTypes'

export type HeatingPrescription =
  | { readonly kind: 'howes2010', readonly ionToElectronMassRatio?: number }
  | { readonly kind: 'kawazura2019' }
  | { readonly kind: 'werner2018' }
  | { readonly kind: 'rowan2017' }
  | { readonly kind: 'constant', readonly electronFraction: number }

export interface HeatingPartitionInput {
  /** Ion plasma beta β_i = 2 μ₀ p_i / B² (must be > 0; Infinity for unmagnetized limit). */
  readonly ionPlasmaBeta: number
  /** Ion magnetization σ_i = B² / (μ₀ n_i m_i c²) (≥ 0; used by reconnection prescriptions). */
  readonly ionMagnetization?: number
  /** Enthalpy magnetization σ_w = B² / (μ₀ w_tot) (≥ 0; used by Rowan et al. 2017, defaults to ionMagnetization). */
  readonly enthalpyMagnetization?: number
  /** Temperature ratio T_i / T_e (> 0; used by gyrokinetic turbulence prescriptions). */
  readonly temperatureRatioTiOverTe?: number
}

export interface HeatingPartitionResult {
  readonly prescription: HeatingPrescription['kind']
  /** Electron heating fraction f_e = Q_e / Q_tot ∈ [0, 1]. */
  readonly electronFraction: number
  /** Ion heating fraction f_i = 1 - f_e = Q_i / Q_tot ∈ [0, 1]. */
  readonly ionFraction: number
  /** Ion-to-electron heating ratio Q_i / Q_e = f_i / f_e (Infinity when f_e = 0). */
  readonly ionToElectronRatio: number
  /** Regime applicability warnings (empty when inside the cited calibration domain). */
  readonly warnings: readonly string[]
}

/**
 * Compute the subgrid electron heating fraction f_e = Q_e / (Q_i + Q_e) and ion fraction f_i = 1 - f_e
 * for turbulent cascade damping or magnetic reconnection dissipation.
 */
export function heatingPartitionFraction(
  input: HeatingPartitionInput,
  prescription: HeatingPrescription,
): HeatingPartitionResult {
  const warnings: string[] = []

  if (prescription.kind === 'constant') {
    const fe = prescription.electronFraction
    if (!(Number.isFinite(fe) && fe >= 0 && fe <= 1)) {
      throw new TwoTemperatureError('invalid-input', `constant electronFraction must be in [0, 1] (got ${fe})`, {fe})
    }
    const fi = 1 - fe
    return {
      prescription: 'constant',
      electronFraction: fe,
      ionFraction: fi,
      ionToElectronRatio: fe > 0 ? fi / fe : Infinity,
      warnings,
    }
  }

  const betaI = input.ionPlasmaBeta
  if (!(betaI > 0 && (Number.isFinite(betaI) || betaI === Infinity))) {
    throw new TwoTemperatureError('invalid-input', `ionPlasmaBeta must be > 0 (got ${betaI})`, {betaI})
  }

  if (prescription.kind === 'howes2010') {
    const tr = input.temperatureRatioTiOverTe ?? 1
    assertPositiveFinite(tr, 'temperatureRatioTiOverTe')
    const massRatio = prescription.ionToElectronMassRatio ?? PROTON_MASS_KG / ELECTRON_MASS_KG
    assertPositiveFinite(massRatio, 'ionToElectronMassRatio')

    // Howes (2010, eq. 3), with the alternate coefficients recommended for T_i/T_e < 1.
    const logTr = Math.log10(tr)
    const c1 = 0.92
    const c2 = (tr < 1 ? 1.2 : 1.6) / tr
    const c3 = tr < 1 ? 18 : 18 + 5 * logTr
    const pExp = 2 - 0.2 * logTr
    if (betaI < 1e-2 || betaI > 1e2) {
      warnings.push('Howes (2010) gyrokinetic fit was calibrated primarily for 0.01 ≤ β_i ≤ 100 and non-relativistic ions')
    }
    if (tr < 0.01 || tr > 100) {
      warnings.push('Howes (2010) fit was calibrated for 0.01 ≤ T_i / T_e ≤ 100')
    }
    let qiOverQe: number
    if (betaI === Infinity) {
      qiOverQe = c1 * Math.sqrt(massRatio * tr)
    } else {
      const betaP = Math.pow(betaI, pExp)
      const ratioTerm = Number.isFinite(betaP) ? (c2 * c2 + betaP) / (c3 * c3 + betaP) : 1
      qiOverQe = c1 * ratioTerm * Math.sqrt(massRatio * tr) * Math.exp(-1 / betaI)
    }
    const fe = 1 / (1 + qiOverQe)
    return {
      prescription: 'howes2010',
      electronFraction: fe,
      ionFraction: 1 - fe,
      ionToElectronRatio: qiOverQe,
      warnings,
    }
  }

  if (prescription.kind === 'kawazura2019') {
    const tr = input.temperatureRatioTiOverTe ?? 1
    assertPositiveFinite(tr, 'temperatureRatioTiOverTe')
    // Kawazura, Barnes & Schekochihin (2019, PNAS 116, 771, eq. 2):
    //   Q_i / Q_e = 35 / (1 + (β_i / 15)^{-1.4} exp(-0.1 T_e / T_i))
    if (betaI < 0.1 || betaI > 100) {
      warnings.push('Kawazura et al. (2019) hybrid-gyrokinetic fit was calibrated for 0.1 ≤ β_i ≤ 100')
    }
    const qiOverQe =
      betaI === Infinity
        ? 35
        : 35 / (1 + Math.exp(-1.4 * (Math.log(betaI) - Math.log(15)) - 0.1 / tr))
    const fe = 1 / (1 + qiOverQe)
    return {
      prescription: 'kawazura2019',
      electronFraction: fe,
      ionFraction: 1 - fe,
      ionToElectronRatio: qiOverQe,
      warnings,
    }
  }

  if (prescription.kind === 'werner2018') {
    const sigmaI = input.ionMagnetization
    if (sigmaI === undefined) {
      throw new TwoTemperatureError('invalid-input', 'werner2018 heating prescription requires ionMagnetization σ_i')
    }
    assertNonNegativeFinite(sigmaI, 'ionMagnetization')
    // Werner et al. (2018, MNRAS 473, 4840, eq. 3): f_e = (1/4) (1 + √((σ_i / 5) / (2 + σ_i / 5)))
    const s = sigmaI / 5
    const fe = 0.25 * (1 + Math.sqrt(s / (2 + s)))
    if (sigmaI < 0.1) {
      warnings.push('Werner et al. (2018) PIC reconnection fit is calibrated for trans-/ultra-relativistic σ_i ≳ 0.1')
    }
    const fi = 1 - fe
    return {
      prescription: 'werner2018',
      electronFraction: fe,
      ionFraction: fi,
      ionToElectronRatio: fi / fe,
      warnings,
    }
  }

  if (prescription.kind === 'rowan2017') {
    const sigmaW = input.enthalpyMagnetization ?? input.ionMagnetization
    if (sigmaW === undefined) {
      throw new TwoTemperatureError('invalid-input', 'rowan2017 heating prescription requires enthalpyMagnetization or ionMagnetization')
    }
    assertNonNegativeFinite(sigmaW, 'enthalpyMagnetization')
    // Chael et al. (2018, eq. 13), fitting Rowan et al.'s irreversible heating:
    //   β_max = 1 / (4 σ_w); cap f_e at 1/2 for β_i ≥ β_max.
    let fe: number
    if (sigmaW === 0) {
      // As σ_w → 0, β_max → ∞ so β_i / β_max → 0 (for finite β_i)
      fe = betaI === Infinity ? 0.5 : 0.5 * Math.exp(-1 / 0.8)
    } else {
      const betaMax = 1 / (4 * sigmaW)
      if (betaI >= betaMax) {
        fe = 0.5
      } else {
        const sqrtS = Math.sqrt(sigmaW)
        const base = Math.max(0, 1 - betaI / betaMax)
        fe = 0.5 * Math.exp(-base / (0.8 + sqrtS))
      }
    }
    if (sigmaW < 0.03 || sigmaW > 10) {
      warnings.push('Rowan, Sironi & Narayan (2017) PIC fit was calibrated over 0.03 ≤ σ_w ≤ 10')
    }
    const fi = 1 - fe
    return {
      prescription: 'rowan2017',
      electronFraction: fe,
      ionFraction: fi,
      ionToElectronRatio: fi / fe,
      warnings,
    }
  }

  throw new TwoTemperatureError('invalid-input', 'Unknown heating partition prescription')
}

/**
 * Algebraic EHT R_low–R_high post-processing temperature ratio prescription
 * (Mościbrodzka, Falcke & Shiokawa 2016, A&A 586, A38, eq. 1):
 *   T_i / T_e = R_low / (1 + β²) + R_high β² / (1 + β²).
 *
 * Note: This is an algebraic post-processing closure for single-fluid GRMHD snapshots,
 * NOT a dynamical microphysical heating partition.
 */
export function moscibrodzkaTemperatureRatio(
  plasmaBeta: number,
  rLow = 1,
  rHigh = 20,
): number {
  if (!(plasmaBeta >= 0 && (Number.isFinite(plasmaBeta) || plasmaBeta === Infinity))) {
    throw new TwoTemperatureError('invalid-input', `plasmaBeta must be ≥ 0 (got ${plasmaBeta})`, {plasmaBeta})
  }
  assertPositiveFinite(rLow, 'rLow')
  assertPositiveFinite(rHigh, 'rHigh')
  if (plasmaBeta === Infinity) return rHigh
  const b2 = plasmaBeta * plasmaBeta
  if (!Number.isFinite(b2)) return rHigh
  return (rLow + rHigh * b2) / (1 + b2)
}
