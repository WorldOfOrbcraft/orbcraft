// Grey relativistic radiation moments (M1) types, error hierarchy and configuration contracts.
// Units: geometric / natural units with c = 1 (matching grmhd.ts / grmhdMetric.ts).
//   • Energy densities (E, p, ρ, E_eq), momentum densities and radiation fluxes (F^i) share energy-density units.
//   • Linear opacities κ_a, κ_s have units of inverse length [L^-1], so optical depth over proper length Δs is κ Δs.
//   • Radiation constant a_R and temperature scale Θ = T / (p / ρ) are caller-supplied in the same unit system.

export type RadM1ErrorCode =
  | 'invalid-input'
  | 'invalid-state'
  | 'invalid-metric'
  | 'non-realizable'
  | 'cfl-violation'
  | 'step-budget'
  | 'convergence-failed'

export class RadM1Error extends Error {
  constructor(readonly code: RadM1ErrorCode, message: string, readonly detail?: Record<string, number | string>) {
    super(message)
    this.name = 'RadM1Error'
  }
}

/** M1 Eddington-factor closure. Only `'levermore'` is strictly Lorentz-invariant and causal across all f ∈ [0, 1]. */
export type RadM1Closure = 'levermore' | 'minerbo' | 'eddington'

/** Orthonormal-frame radiation moments (energy density E and 3-flux F^a, either Eulerian or comoving). */
export interface RadM1Moments {
  E: number
  fx: number
  fy: number
  fz: number
}

/** Coordinate-basis evolved radiation variables per unit proper volume, matching grmhd.ts Killing/Valencia form:
 *   eK = −α R^t_t = α Ê − β^x F_x,   f_j = α R^t_j = √γ_jj F̂^j. */
export interface RadM1Conserved {
  eK: number
  fx: number
  fy: number
  fz: number
}

/** Symmetric 3×3 radiation pressure tensor P^{ab} in an orthonormal frame, with trace P^{xx}+P^{yy}+P^{zz} = E. */
export interface RadM1PressureTensor {
  pxx: number
  pxy: number
  pxz: number
  pyy: number
  pyz: number
  pzz: number
}

/** 3-velocity components (orthonormal v̂^a or coordinate Eulerian v^i, depending on the function's frame). */
export interface RadM1Velocity {
  vx: number
  vy: number
  vz: number
}

/** Local comoving grey opacity and emission parameters at one point.
 *  κ_a and κ_s are linear (macroscopic) opacities [L^-1]; E_eq is the local equilibrium energy density (e.g. a_R T^4).
 *  Optional `extraEmissivity` η_extra [E L^-3 T^-1] adds non-Kirchhoff optically thin emission (still conservative). */
export interface RadM1Opacity {
  kappaA: number
  kappaS: number
  equilibriumEnergy: number
  extraEmissivity?: number
}

/** Matter-coupled grey opacity and thermal radiation model: T = temperatureScale · (p / ρ), E_eq = radiationConstant · T^4. */
export interface RadM1ThermalModel {
  readonly radiationConstant: number
  readonly temperatureScale: number
  opacity(rho: number, temperature: number): {kappaA: number, kappaS: number, extraEmissivity?: number}
}

/** GRMHD primitive variables rotated to the local Eulerian orthonormal tetrad (v̂^i = √γ_ii v^i, B̂^i = √γ_ii B^i). */
export interface GrmhdOrthonormalPrimitive {
  rho: number
  p: number
  vx: number
  vy: number
  vz: number
  bx: number
  by: number
  bz: number
}

/** GRMHD conserved variables in the local Eulerian orthonormal tetrad.
 *  Uses Valencia τ = Ê_mat − D to avoid rest-mass cancellation in non-relativistic / cold regimes. */
export interface GrmhdOrthonormalState {
  D: number
  tau: number
  sx: number
  sy: number
  sz: number
  bx: number
  by: number
  bz: number
}

/** Radiation M1 characteristic wave speeds along x in both coordinate (dx/dt) and Eulerian orthonormal frames. */
export interface RadM1Speeds {
  minus: number
  plus: number
  contact: number
  orthonormalMinus: number
  orthonormalPlus: number
  orthonormalContact: number
}

export interface RadM1ImplicitOptions {
  /** Relative residual tolerance. Default 1e-13. */
  tolerance?: number
  /** Maximum Newton iterations. Default 60. */
  maxIterations?: number
  /** Closure used in the implicit solve. Default `'levermore'`. */
  closure?: RadM1Closure
}

export interface RadM1ImplicitResult {
  moments: RadM1Moments
  comoving: RadM1Moments
  /** Eulerian orthonormal four-force (G^(0), G^(1), G^(2), G^(3)) at the implicit endpoint. */
  fourForce: [number, number, number, number]
  iterations: number
  residual: number
}

export interface RadM1CoupledSourceResult {
  matter: GrmhdOrthonormalPrimitive
  matterConserved: GrmhdOrthonormalState
  radiation: RadM1Moments
  comovingRadiation: RadM1Moments
  temperature: number
  /** Eulerian orthonormal four-force transferred from matter to radiation at the implicit endpoint. */
  fourForce: [number, number, number, number]
  /** Relative conservation error of total (τ + E) and total (S + F). */
  energyConservationError: number
  momentumConservationError: number
  iterations: number
  residual: number
}
