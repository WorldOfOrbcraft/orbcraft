/** Mechanically equilibrated mixtures of ideal and stiffened-gas phases, in SI units.
 *
 * A mixture is a list of phases, each an `ideal` or `stiffened` `ImpactEOS` from eos.ts with a mass fraction Y_k.
 * Every phase has its own density rho_k and specific energy u_k, all phases share one pressure p (mechanical
 * equilibrium), and the mixture keeps
 *     1/rho = sum Y_k/rho_k,   u = sum Y_k u_k,   alpha_k = Y_k rho/rho_k (volume fraction, sum alpha_k = 1).
 * Phase relations are those of eos.ts: p = (gamma-1) rho_k u_k - gamma p_inf, c_k^2 = gamma (p + p_inf)/rho_k.
 *
 * Mechanical equilibrium alone does not fix how the mixture energy splits between phases, so the two closures here
 * take the extra information explicitly and never guess it:
 *  - `equilibratePressure`: the caller supplies (rho, Y_k, u_k); the common pressure solves sum Y_k/rho_k(p,u_k) = 1/rho.
 *  - `pressureFromEnergyVolume`: the caller supplies (rho, u, Y_k, alpha_k); the phase densities are then fixed and
 *    p is the linear solve of u = sum Y_k u_k(p, rho_k).
 * Sound speeds are the two bounding limits of a pressure-equilibrated mixture without heat or mass exchange: Wood's
 * (pressure relaxes instantly, phases stay isentropic) and the frozen one (volume fractions held). Neither includes
 * thermal equilibrium, phase change, drag, surface tension or any dissipation.
 *
 * No material is built in; every constant comes from the caller. Mie-Gruneisen phases are refused (the pressure
 * equation is no longer a monotone rational function, so the equilibrium root is not guaranteed). Out-of-domain states
 * throw RangeError rather than being clamped, and no input is mutated. */
import {energyFromPressure,evaluateEOS,validateEOS} from './eos'
import type {ImpactEOS} from './eos'

/** The phase EOS kinds a mixture accepts. */
export type MixtureEOS = Extract<ImpactEOS,{kind:'ideal'|'stiffened'}>

/** One phase: an EOS and its mass fraction in [0,1]. Plain JSON. */
export interface MixturePhase {name?:string,eos:MixtureEOS,massFraction:number}

/** A serialisable mixture; mass fractions sum to 1 within `MASS_FRACTION_SUM_TOLERANCE`. */
export interface MixtureSpec {phases:MixturePhase[]}

/** State of one phase that carries mass. `index` points into `MixtureSpec.phases`. */
export interface MixturePhaseState {
  index:number
  massFraction:number
  volumeFraction:number
  rhoKgM3:number
  energyJkg:number
  /** Phase adiabatic sound speed at (rho_k, u_k), m/s. */
  soundSpeedMs:number
}

/** Mixture state: density kg/m3, common pressure Pa, mass-averaged energy J/kg, and the phases with mass (Y_k > 0),
 * in spec order. Phases with Y_k = 0 are absent. */
export interface MixtureState {
  rhoKgM3:number
  pressurePa:number
  energyJkg:number
  phases:MixturePhaseState[]
}

export interface MixtureAudit {
  ok:boolean
  /** max_k |p_k(rho_k,u_k) - p| over the pressure scale. */
  pressureResidual:number
  /** |sum alpha_k - 1|. */
  volumeResidual:number
  /** |rho sum Y_k/rho_k - 1|. */
  densityResidual:number
  /** |u - sum Y_k u_k| over the energy scale. */
  energyResidual:number
  /** |sum Y_k - 1|. */
  massResidual:number
  reasons:string[]
}

/** The acoustic summary of a mixture state. Impedance in Pa*s/m (kg m^-2 s^-1), modulus in Pa. */
export interface AcousticMixture {
  densityKgM3:number
  woodSpeedMs:number
  frozenSpeedMs:number
  woodImpedance:number
  frozenImpedance:number
  /** rho c_wood^2, the isentropic bulk modulus of the pressure-relaxed mixture. */
  woodBulkModulusPa:number
  /** c_wood / c_frozen, always in (0,1] for pressure-equilibrated states. */
  woodToFrozen:number
}

/** Normal-incidence plane-wave coefficients across an interface from impedance Z1 to Z2. */
export interface AcousticInterface {
  /** Pressure reflection (Z2-Z1)/(Z2+Z1). */
  reflection:number
  /** Pressure transmission 2 Z2/(Z1+Z2) = 1 + reflection. */
  pressureTransmission:number
  /** Intensity transmission 4 Z1 Z2/(Z1+Z2)^2 = 1 - reflection^2. */
  intensityTransmission:number
}

export interface PureLimit {
  state:MixtureState
  /** Pressure and sound speed of the phase EOS evaluated directly with eos.ts. */
  referencePressurePa:number
  referenceSoundSpeedMs:number
  woodSpeedMs:number
  frozenSpeedMs:number
  /** Relative differences of the mixture path from the direct evaluation. */
  pressureError:number
  woodError:number
  frozenError:number
}

/** Largest allowed |sum Y_k - 1| (also used for sum alpha_k). */
export const MASS_FRACTION_SUM_TOLERANCE = 1e-9

const num = (x:unknown):x is number => typeof x==='number'&&Number.isFinite(x)

function bad(what:string):never {
  throw new RangeError(`ImpactMixture: ${what}`)
}

const gammaOf = (e:MixtureEOS) => e.gamma
const pInfOf = (e:MixtureEOS) => e.kind==='stiffened' ? e.pInfPa : 0

/** 1. Check a parsed mixture and return a fresh, normalised copy (unknown fields dropped, each EOS rebuilt by
 * `validateEOS`). Fractions must each be finite in [0,1] and sum to 1 within `MASS_FRACTION_SUM_TOLERANCE`; they are
 * not rescaled. Throws RangeError naming the first bad field. */
export function validateMixture(value:unknown):MixtureSpec {
  if (typeof value!=='object'||value===null) return bad('not an object')
  const list = (value as {phases?:unknown}).phases
  if (!Array.isArray(list)||list.length<1) return bad('phases must be a non-empty array')
  let sum = 0
  const phases = list.map((raw:unknown,i):MixturePhase => {
    if (typeof raw!=='object'||raw===null) return bad(`phase ${i} is not an object`)
    const r = raw as Record<string,unknown>
    let eos:ImpactEOS
    try { eos = validateEOS(r.eos) } catch (e) { return bad(`phase ${i}: ${(e as Error).message}`) }
    if (eos.kind==='mieGruneisen') return bad(`phase ${i}: mieGruneisen phases are not supported`)
    if (r.name!==undefined&&typeof r.name!=='string') return bad(`phase ${i}: name must be a string`)
    if (!num(r.massFraction)||r.massFraction<0||r.massFraction>1) return bad(`phase ${i}: massFraction must be finite in [0,1]`)
    sum += r.massFraction
    const out:MixturePhase = {eos,massFraction:r.massFraction}
    if (r.name!==undefined) out.name = r.name
    return out
  })
  if (!(Math.abs(sum-1)<=MASS_FRACTION_SUM_TOLERANCE)) return bad(`mass fractions sum to ${sum}, not 1`)
  return {phases}
}

/** True when `value` passes `validateMixture`. */
export function isMixture(value:unknown):value is MixtureSpec {
  try { validateMixture(value); return true } catch { return false }
}

/** A validated copy of `spec` with new mass fractions (same order). */
export function withMassFractions(spec:MixtureSpec,massFractions:readonly number[]):MixtureSpec {
  const mix = validateMixture(spec)
  if (massFractions.length!==mix.phases.length) return bad('one mass fraction per phase is required')
  return validateMixture({phases:mix.phases.map((p,i) => ({...p,massFraction:massFractions[i]}))})
}

/** 2. Mass fractions from phase masses (kg, any positive scale): Y_k = m_k / sum m. Needs finite masses >= 0 with a
 * positive total. */
export function massFractionsFromMasses(massesKg:readonly number[]):number[] {
  if (massesKg.length<1) return bad('at least one mass is required')
  let total = 0
  for (const m of massesKg) {
    if (!num(m)||m<0) return bad('masses must be finite and >= 0')
    total += m
  }
  if (!(total>0)||!Number.isFinite(total)) return bad('total mass must be finite and > 0')
  return massesKg.map(m => m/total)
}

function checkSameLength(name:string,a:readonly unknown[],b:readonly unknown[]) {
  if (a.length!==b.length||a.length<1) return bad(`${name}: arrays must have the same non-zero length`)
}

/** 3a. Volume fractions from mass fractions and phase densities: alpha_k = (Y_k/rho_k) / sum(Y_j/rho_j). The density of
 * a phase with Y_k = 0 is ignored. */
export function volumeFractionsFromMass(massFractions:readonly number[],phaseRho:readonly number[]):number[] {
  checkSameLength('volumeFractionsFromMass',massFractions,phaseRho)
  const v = massFractions.map((y,k) => {
    if (!num(y)||y<0) return bad('mass fractions must be finite and >= 0')
    if (y===0) return 0
    if (!(num(phaseRho[k])&&phaseRho[k]>0)) return bad('active phase densities must be finite and > 0')
    return y/phaseRho[k]
  })
  const total = v.reduce((a,b) => a+b,0)
  if (!(total>0)) return bad('no phase carries mass')
  return v.map(x => x/total)
}

/** 3b. Mass fractions from volume fractions and phase densities: Y_k = alpha_k rho_k / sum(alpha_j rho_j). The
 * inverse of `volumeFractionsFromMass`. */
export function massFractionsFromVolume(volumeFractions:readonly number[],phaseRho:readonly number[]):number[] {
  checkSameLength('massFractionsFromVolume',volumeFractions,phaseRho)
  const m = volumeFractions.map((a,k) => {
    if (!num(a)||a<0) return bad('volume fractions must be finite and >= 0')
    if (a===0) return 0
    if (!(num(phaseRho[k])&&phaseRho[k]>0)) return bad('active phase densities must be finite and > 0')
    return a*phaseRho[k]
  })
  const total = m.reduce((a,b) => a+b,0)
  if (!(total>0)) return bad('no phase carries volume')
  return m.map(x => x/total)
}

/** 4a. Mixture density 1/sum(Y_k/rho_k), kg/m3. Phases with Y_k = 0 are ignored. */
export function mixtureDensity(massFractions:readonly number[],phaseRho:readonly number[]):number {
  checkSameLength('mixtureDensity',massFractions,phaseRho)
  let v = 0
  massFractions.forEach((y,k) => {
    if (!num(y)||y<0) return bad('mass fractions must be finite and >= 0')
    if (y===0) return
    if (!(num(phaseRho[k])&&phaseRho[k]>0)) return bad('active phase densities must be finite and > 0')
    v += y/phaseRho[k]
  })
  if (!(v>0)) return bad('no phase carries mass')
  return 1/v
}

/** 4b. Mass-averaged specific energy sum(Y_k u_k), J/kg. Phases with Y_k = 0 are ignored. */
export function mixtureEnergy(massFractions:readonly number[],phaseEnergies:readonly number[]):number {
  checkSameLength('mixtureEnergy',massFractions,phaseEnergies)
  let u = 0
  massFractions.forEach((y,k) => {
    if (!num(y)||y<0) return bad('mass fractions must be finite and >= 0')
    if (y===0) return
    if (!num(phaseEnergies[k])) return bad('active phase energies must be finite')
    u += y*phaseEnergies[k]
  })
  return u
}

function phaseState(index:number,eos:MixtureEOS,y:number,alpha:number,rho:number,u:number):MixturePhaseState {
  const {soundSpeedMs} = evaluateEOS(eos,rho,u)
  return {index,massFraction:y,volumeFraction:alpha,rhoKgM3:rho,energyJkg:u,soundSpeedMs}
}

const ITER = 400
const EPS = Number.EPSILON

/** 5. Pressure-equilibrium closure. Given the mixture density rho and the specific energy u_k of every phase, find the
 * common pressure p that gives phase densities rho_k = (p + gamma p_inf)/((gamma-1) u_k) with sum Y_k/rho_k = 1/rho.
 * The left side is convex and strictly decreasing in p on p > max(-gamma_k p_inf,k), so the root is unique; it is found
 * by Newton steps safeguarded with bisection inside the exact bracket [pL, pL + rho sum Y_k (gamma_k-1) u_k], to a few
 * ulps. Energies of phases with Y_k = 0 are ignored (may be NaN); active ones must be finite and > 0.
 * Throws RangeError for a bad spec or input, and when the solution has p + p_inf <= 0 for an active phase (the sound
 * speed is then imaginary: cavitation, not clamped). */
export function equilibratePressure(spec:MixtureSpec,rhoKgM3:number,phaseEnergiesJkg:readonly number[]):MixtureState {
  const mix = validateMixture(spec),n = mix.phases.length
  if (!(num(rhoKgM3)&&rhoKgM3>0)) return bad('mixture density must be finite and > 0')
  if (phaseEnergiesJkg.length!==n) return bad('one phase energy per phase is required')
  const act:number[] = []
  mix.phases.forEach((p,k) => { if (p.massFraction>0) act.push(k) })
  const A:number[] = [],S:number[] = []
  for (const k of act) {
    const {eos,massFraction:y} = mix.phases[k],u = phaseEnergiesJkg[k]
    if (!(num(u)&&u>0)) return bad(`phase ${k} energy must be finite and > 0`)
    A.push(y*(gammaOf(eos)-1)*u); S.push(gammaOf(eos)*pInfOf(eos))
  }
  const pL = -Math.min(...S),sumA = A.reduce((a,b) => a+b,0)
  const F = (p:number) => { let s = 0; for (let i = 0; i<A.length; i++) s += A[i]/(p+S[i]); return s-1/rhoKgM3 }
  const dF = (p:number) => { let s = 0; for (let i = 0; i<A.length; i++) { const d = p+S[i]; s -= A[i]/(d*d) } return s }
  let lo = pL,hi = pL+rhoKgM3*sumA,p = hi,converged = false
  for (let i = 0; i<ITER; i++) {
    const f = F(p)
    if (f===0) { converged = true; break }
    if (f>0) lo = p; else hi = p
    let next = p-f/dF(p)
    if (!(next>lo&&next<hi)) next = .5*(lo+hi)
    const done = Math.abs(next-p)<=4*EPS*Math.max(Math.abs(next),Math.abs(pL),hi-pL)||next===lo||next===hi
    p = next
    if (done) { converged = true; break }
  }
  if (!converged) return bad('pressure equilibrium did not converge')
  const phases = act.map(k => {
    const {eos,massFraction:y} = mix.phases[k],u = phaseEnergiesJkg[k]
    const rho = (p+gammaOf(eos)*pInfOf(eos))/((gammaOf(eos)-1)*u)
    return phaseState(k,eos,y,y*rhoKgM3/rho,rho,u)
  })
  return {rhoKgM3,pressurePa:p,energyJkg:phases.reduce((s,f) => s+f.massFraction*f.energyJkg,0),phases}
}

/** 5b. Audit a claimed mixture state against `spec`: phases listed for exactly the active indices with matching mass
 * fractions, every phase on its EOS surface at the common pressure, 1/rho = sum Y_k/rho_k, sum alpha = 1 and
 * u = sum Y_k u_k, each to `tolerance`. Returns the figures and reasons; throws only for a bad spec. */
export function auditMixtureState(spec:MixtureSpec,state:MixtureState,tolerance = 1e-9):MixtureAudit {
  const mix = validateMixture(spec),reasons:string[] = []
  const act = mix.phases.map((p,k) => p.massFraction>0 ? k : -1).filter(k => k>=0)
  let pressureResidual = 0,vol = 0,dens = 0,mass = 0,en = 0
  const finite = num(state.rhoKgM3)&&state.rhoKgM3>0&&num(state.pressurePa)&&num(state.energyJkg)
  if (!finite) reasons.push('state density, pressure or energy is not finite')
  const same = state.phases.length===act.length&&state.phases.every((f,i) => f.index===act[i]&&f.massFraction===mix.phases[act[i]].massFraction)
  if (!same) reasons.push('state phases do not match the active phases of the spec')
  if (finite&&same) {
    const scaleP = Math.max(1,Math.abs(state.pressurePa))
    for (const f of state.phases) {
      let ok = num(f.rhoKgM3)&&f.rhoKgM3>0&&num(f.energyJkg)&&num(f.volumeFraction)
      let pk = NaN
      if (ok) { try { pk = evaluateEOS(mix.phases[f.index].eos,f.rhoKgM3,f.energyJkg).pressurePa } catch { ok = false } }
      if (!ok||!Number.isFinite(pk)) { reasons.push(`phase ${f.index} state is invalid`); pressureResidual = Infinity; continue }
      pressureResidual = Math.max(pressureResidual,Math.abs(pk-state.pressurePa)/scaleP)
      vol += f.volumeFraction; dens += f.massFraction/f.rhoKgM3; mass += f.massFraction; en += f.massFraction*f.energyJkg
    }
  } else { pressureResidual = vol = dens = mass = en = NaN }
  const volumeResidual = Math.abs(vol-1),densityResidual = Math.abs(state.rhoKgM3*dens-1),massResidual = Math.abs(mass-1)
  const energyResidual = Math.abs(state.energyJkg-en)/Math.max(1,Math.abs(state.energyJkg),Math.abs(en))
  if (finite&&same) {
    if (!(pressureResidual<=tolerance)) reasons.push('phases are not at the common pressure')
    if (!(volumeResidual<=tolerance)) reasons.push('volume fractions do not sum to 1')
    if (!(densityResidual<=tolerance)) reasons.push('phase densities do not add to the mixture density')
    if (!(massResidual<=tolerance)) reasons.push('mass fractions do not sum to 1')
    if (!(energyResidual<=tolerance)) reasons.push('mixture energy is not the mass average of the phase energies')
  }
  return {ok:reasons.length===0,pressureResidual,volumeResidual,densityResidual,energyResidual,massResidual,reasons}
}

function checkVolumeFractions(mix:MixtureSpec,alpha:readonly number[]) {
  if (alpha.length!==mix.phases.length) return bad('one volume fraction per phase is required')
  let sum = 0
  mix.phases.forEach((p,k) => {
    const a = alpha[k]
    if (!num(a)||a<0||a>1) return bad(`volume fraction ${k} must be finite in [0,1]`)
    if ((a>0)!==(p.massFraction>0)) return bad(`phase ${k}: volume fraction and mass fraction must both be zero or both positive`)
    sum += a
  })
  if (!(Math.abs(sum-1)<=MASS_FRACTION_SUM_TOLERANCE)) return bad(`volume fractions sum to ${sum}, not 1`)
}

/** 6. Forward state from the volume-fraction closure: mixture density rho, common pressure p and volume fractions
 * alpha_k fix rho_k = Y_k rho/alpha_k and u_k = (p + gamma p_inf)/((gamma-1) rho_k). Volume fraction k must be > 0
 * exactly when Y_k > 0. Throws RangeError when an active phase has p + p_inf <= 0. */
export function stateFromVolumeFractions(spec:MixtureSpec,rhoKgM3:number,pressurePa:number,volumeFractions:readonly number[]):MixtureState {
  const mix = validateMixture(spec)
  if (!(num(rhoKgM3)&&rhoKgM3>0)) return bad('mixture density must be finite and > 0')
  if (!num(pressurePa)) return bad('pressure must be finite')
  checkVolumeFractions(mix,volumeFractions)
  const phases:MixturePhaseState[] = []
  mix.phases.forEach((p,k) => {
    if (!(p.massFraction>0)) return
    const rho = p.massFraction*rhoKgM3/volumeFractions[k]
    phases.push(phaseState(k,p.eos,p.massFraction,volumeFractions[k],rho,energyFromPressure(p.eos,rho,pressurePa)))
  })
  return {rhoKgM3,pressurePa,energyJkg:phases.reduce((s,f) => s+f.massFraction*f.energyJkg,0),phases}
}

/** 7. Thermodynamic inversion at fixed volume fractions: from (rho, u, Y_k, alpha_k) recover the common pressure
 *     p = (rho u - sum alpha_k gamma_k p_inf,k/(gamma_k-1)) / sum(alpha_k/(gamma_k-1)),
 * the mixture-stiffened-gas form, and return the full state (same checks as `stateFromVolumeFractions`, whose output
 * has energy u to rounding). */
export function pressureFromEnergyVolume(spec:MixtureSpec,rhoKgM3:number,energyJkg:number,volumeFractions:readonly number[]):MixtureState {
  const mix = validateMixture(spec)
  if (!(num(rhoKgM3)&&rhoKgM3>0)) return bad('mixture density must be finite and > 0')
  if (!num(energyJkg)) return bad('energy must be finite')
  checkVolumeFractions(mix,volumeFractions)
  let gamma = 0,pi = 0
  mix.phases.forEach((p,k) => {
    if (!(p.massFraction>0)) return
    const g = gammaOf(p.eos)
    gamma += volumeFractions[k]/(g-1); pi += volumeFractions[k]*g*pInfOf(p.eos)/(g-1)
  })
  return stateFromVolumeFractions(mix,rhoKgM3,(rhoKgM3*energyJkg-pi)/gamma,volumeFractions)
}

function checkAcousticState(state:MixtureState) {
  if (!(num(state.rhoKgM3)&&state.rhoKgM3>0)||state.phases.length<1) return bad('state needs a positive density and at least one phase')
  for (const f of state.phases)
    if (!(num(f.massFraction)&&f.massFraction>0&&num(f.volumeFraction)&&f.volumeFraction>0&&num(f.rhoKgM3)&&f.rhoKgM3>0&&num(f.soundSpeedMs)&&f.soundSpeedMs>0))
      return bad('phase states must be finite and positive')
}

/** 8a. Wood's sound speed of the pressure-relaxed mixture: 1/(rho c^2) = sum alpha_k/(rho_k c_k^2). Phases stay
 * isentropic at the common pressure with no heat or mass exchange. Never above the frozen speed (Reuss <= Voigt average of rho_k c_k^2). */
export function woodSoundSpeed(state:MixtureState):number {
  checkAcousticState(state)
  let s = 0
  for (const f of state.phases) s += f.volumeFraction/(f.rhoKgM3*f.soundSpeedMs*f.soundSpeedMs)
  return Math.sqrt(1/(state.rhoKgM3*s))
}

/** 8b. Frozen sound speed with volume fractions held (no pressure relaxation): c^2 = sum Y_k c_k^2. */
export function frozenSoundSpeed(state:MixtureState):number {
  checkAcousticState(state)
  let s = 0
  for (const f of state.phases) s += f.massFraction*f.soundSpeedMs*f.soundSpeedMs
  return Math.sqrt(s)
}

/** 9a. Acoustic summary of a state: density, both sound speeds, impedances rho c, Wood bulk modulus rho c_w^2. */
export function acousticMixture(state:MixtureState):AcousticMixture {
  const w = woodSoundSpeed(state),f = frozenSoundSpeed(state),rho = state.rhoKgM3
  return {densityKgM3:rho,woodSpeedMs:w,frozenSpeedMs:f,woodImpedance:rho*w,frozenImpedance:rho*f,woodBulkModulusPa:rho*w*w,woodToFrozen:w/f}
}

/** 9b. Normal-incidence plane-wave coefficients from impedance Z1 into Z2 (both Pa*s/m, finite and > 0). */
export function acousticInterface(z1:number,z2:number):AcousticInterface {
  if (!(num(z1)&&z1>0&&num(z2)&&z2>0)) return bad('impedances must be finite and > 0')
  const sum = z1+z2
  return {reflection:(z2-z1)/sum,pressureTransmission:2*z2/sum,intensityTransmission:4*z1*z2/(sum*sum)}
}

/** 10. Pure-phase limit: give all mass to phase `index` and run the full mixture path at (rho, u) of that phase; return
 * it beside the direct eos.ts evaluation with the relative differences. Wood, frozen and the EOS sound speed must
 * coincide, and the pressure must be the EOS pressure. Other phases' energies are never read. */
export function pureLimit(spec:MixtureSpec,index:number,rhoKgM3:number,energyJkg:number):PureLimit {
  const mix = validateMixture(spec)
  if (!Number.isInteger(index)||index<0||index>=mix.phases.length) return bad('phase index out of range')
  const pure = withMassFractions(mix,mix.phases.map((_,k) => k===index ? 1 : 0))
  const energies = mix.phases.map((_,k) => k===index ? energyJkg : NaN)
  const state = equilibratePressure(pure,rhoKgM3,energies)
  const ref = evaluateEOS(mix.phases[index].eos,rhoKgM3,energyJkg)
  const wood = woodSoundSpeed(state),frozen = frozenSoundSpeed(state)
  return {state,referencePressurePa:ref.pressurePa,referenceSoundSpeedMs:ref.soundSpeedMs,woodSpeedMs:wood,frozenSpeedMs:frozen,
    pressureError:Math.abs(state.pressurePa-ref.pressurePa)/Math.max(1,Math.abs(ref.pressurePa)),
    woodError:Math.abs(wood-ref.soundSpeedMs)/ref.soundSpeedMs,frozenError:Math.abs(frozen-ref.soundSpeedMs)/ref.soundSpeedMs}
}
