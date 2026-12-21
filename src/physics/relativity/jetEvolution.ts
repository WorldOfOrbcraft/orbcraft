// Time-dependent relativistic magnetized jet evolution on axisymmetric nozzles & radial Kerr–Schild channels,
// built on Orbcraft's finite-volume ideal GRMHD solver (Grmhd1D), with Poynting/matter energy diagnostics,
// SI scaling and a covariant bridge to `synchrotronMedium` + `integrateTransfer`.
//
// Scope & honesty:
//   • Spatial evolution is 1D along the jet axis x (all 3 velocity and 3 magnetic field components evolved, so
//     rotation v_φ, toroidal field B_φ, Alfvén waves, Poynting flux and relativistic shocks are fully present).
//   • Transverse jet expansion r_⊥(x), w_⊥(x) is a prescribed axisymmetric geometry (JetNozzleGeometry), not a 2D
//     Grad–Shafranov or 3D GRMHD simulation.
//   • Ideal GRMHD is single-fluid; mapping fluid states to nonthermal synchrotron `ElectronBin[]` uses an explicit
//     caller-supplied microphysical prescription (energy-fraction, magnetic-fraction or number-fraction).

import {SPEED_OF_LIGHT_MS as C} from '../../core/physicalConstants'
import {evaluateGrmhd, GrmhdError, GrmhdWork, packFlux, wavespeedsFromWork} from './grmhd'
import type {GrmhdEos, GrmhdPrimitive} from './grmhd'
import {sqrtGamma} from './grmhdMetric'
import type {GrmhdMetricSample} from './grmhdMetric'
import {Grmhd1D} from './grmhdSolver'
import type {GrmhdBoundary, GrmhdDiagnostics, GrmhdPrimitiveInput} from './grmhdSolver'
import type {ElectronBin} from './synchrotron'
import type {TransferRays} from './transfer'
import {
  helicalPerpendicularFieldT,
  jetBeaming,
  jetComovingPathLengthM,
  tangledPerpendicularFieldT,
} from './jetBeaming'
import {PROTON_MASS_KG, VACUUM_PERMEABILITY_HM} from './jetBz'
import {
  solveBernoulliJet,
  solveMagnetizedJet,
} from './jetNozzle'
import type {
  BernoulliJetParams,
  JetNozzleGeometry,
  JetSiScale,
  MagnetizedJetInvariants,
} from './jetNozzle'

const ELECTRON_MASS_KG = 9.1093837139e-31
const ELECTRON_CHARGE_C = 1.602176634e-19
const VACUUM_PERMITTIVITY_FM = 8.8541878188e-12
/** Synchrotron cooling coefficient k in dγ/dt' = −k B_⊥'² γ², T⁻² s⁻¹ (matches `synchrotron.ts`). */
const SYNCHROTRON_COOLING_COEFF = ELECTRON_CHARGE_C ** 4 / (6 * Math.PI * VACUUM_PERMITTIVITY_FM * ELECTRON_MASS_KG ** 3 * C ** 3)

export interface RelativisticJetOptions {
  nozzle: JetNozzleGeometry
  eos: GrmhdEos
  zMin: number
  zMax: number
  cells: number
  /** Conserved poloidal magnetic flux Φ = √γ B^x (default 0). */
  magneticFlux?: number
  boundary?: { left?: GrmhdBoundary, right?: GrmhdBoundary }
  riemann?: 'hll' | 'llf'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  integrator?: 'euler' | 'rk2' | 'rk3'
  cfl?: number
  floors?: { density: number, pressure: number }
}

/** Pointwise physical diagnostics of one jet cell (code units, geometric Heaviside–Lorentz c = 1). */
export interface JetCellDiagnostics {
  cell: number
  z: number
  /** Cylindrical lever arm r_⊥ = √γ_yy. */
  radius: number
  /** Cross-streamline width w_⊥ = √γ_zz. */
  width: number
  /** Dimensionless area factor √(γ_yy γ_zz) = r_⊥ w_⊥. */
  areaFactor: number
  primitive: GrmhdPrimitive
  /** Orthonormal axial speed v_x̂ = √γ_xx v^x and azimuthal speed v_φ̂ = √γ_yy v^y. */
  vAxial: number
  vPhi: number
  /** Orthonormal poloidal field B_x̂ = √γ_xx B^x and toroidal field B_φ̂ = √γ_yy B^y. */
  bAxial: number
  bPhi: number
  lorentz: number
  specificEnthalpy: number
  comovingB2: number
  comovingField: number
  /** Comoving magnetization σ = b² / (ρ h). */
  sigma: number
  /** Plasma β = 2 p / b² (Infinity if b² = 0). */
  plasmaBeta: number
  soundSpeed: number
  alfvenSpeed: number
  fastSpeed: number
  /** Rest-mass flux across the flux tube J_M = √γ α ρ u^x. */
  massFlux: number
  /** Hydrodynamic total energy flux F_HD = −√γ α ρ h u^x u_t (includes rest-mass flux). */
  matterEnergyFlux: number
  /** Kinetic + thermal energy flux F_HD − J_M. */
  kineticThermalFlux: number
  /** Electromagnetic (Poynting) energy flux F_EM = −√γ α (b² u^x u_t − b^x b_t). */
  poyntingFlux: number
  /** Total Killing energy flux F_tot = F_HD + F_EM = −√γ α T^x_t. */
  totalEnergyFlux: number
  /** Total angular momentum flux dJ/dt = √γ α T^x_y (hydrodynamic + electromagnetic). */
  angularMomentumFlux: number
  angularMomentumFluxHd: number
  angularMomentumFluxEm: number
  /** Ferraro isorotation angular velocity Ω_F = −√γ f_{B^y} / Φ (0 when Φ = 0). */
  ferraroOmega: number
  /** Total Bernoulli energy per unit rest mass μ = F_tot / J_M (NaN when J_M = 0). */
  bernoulliTotal: number
  bernoulliMatter: number
  bernoulliEm: number
  /** Poynting-to-matter energy flux ratio σ_flux = F_EM / F_HD. */
  fluxMagnetization: number
  /** Local Killing energy densities per unit proper volume (minus rest mass for matter): e_HD + e_EM = e. */
  energyDensityHd: number
  energyDensityEm: number
}

/** Domain-wide diagnostics of the evolving relativistic magnetized jet. */
export interface JetDiagnostics {
  time: number
  steps: number
  /** Underlying Grmhd1D diagnostics, including `budgetResidual`, `divergenceB`, `floorCells`, `courant`. */
  grmhd: GrmhdDiagnostics
  /** Integrated hydrodynamic Killing energy minus rest mass ∫ √γ e_HD dx. */
  integratedEnergyHd: number
  /** Integrated electromagnetic Killing energy ∫ √γ e_EM dx. */
  integratedEnergyEm: number
  /** Integrated total Killing energy minus rest mass (equals grmhd.totals.energy to roundoff). */
  integratedEnergyTotal: number
  /** Relative mismatch |E_HD + E_EM − E_grmhd| / max(|E_grmhd|, 1e-14). */
  energyDecompositionResidual: number
  /** Entry (cell 0) and exit (last cell) bulk Lorentz factor and acceleration ratio W_out / W_in. */
  inflowLorentz: number
  outflowLorentz: number
  accelerationRatio: number
  /** Entry and exit Poynting flux, total energy flux, and fractional Poynting conversion. */
  inflowPoyntingFlux: number
  outflowPoyntingFlux: number
  inflowTotalEnergyFlux: number
  outflowTotalEnergyFlux: number
  poyntingConversionFraction: number
  /** Maximum bulk Lorentz factor and magnetization across the grid. */
  maxLorentz: number
  maxComovingSigma: number
  maxFluxMagnetization: number
}

/** Evaluate exact pointwise fluxes, energy decomposition and relativistic invariants for one state + metric sample. */
export function evaluateJetCell(
  prim: GrmhdPrimitive,
  g: GrmhdMetricSample,
  eos: GrmhdEos,
  z: number,
  cell: number,
  magneticFlux: number,
  work = new GrmhdWork(),
): JetCellDiagnostics {
  if (!evaluateGrmhd(prim, g, eos, work))
    throw new GrmhdError('invalid-state', `Invalid jet primitive state at z = ${z}`, {cell, z})
  const sg = sqrtGamma(g)
  const sqx = Math.sqrt(g.gammaXX), sqy = Math.sqrt(g.gammaYY), sqz = Math.sqrt(g.gammaZZ)
  const {alpha, betaX, gammaXX, gammaYY} = g
  const gtt = -alpha * alpha + gammaXX * betaX * betaX
  const gtx = gammaXX * betaX
  const utCov = gtt * work.ut + gtx * work.ux
  const btCov = gtt * work.bt + gtx * work.bxc
  const uyCov = gammaYY * work.uy
  const byCov = gammaYY * work.byc

  const D = prim.rho * work.W
  const massFlux = sg * alpha * prim.rho * work.ux
  const matterEnergyFlux = -sg * alpha * work.rhoh * work.ux * utCov
  const poyntingFlux = -sg * alpha * (work.b2 * work.ux * utCov - work.bxc * btCov)
  const totalEnergyFlux = matterEnergyFlux + poyntingFlux
  const angularMomentumFluxHd = sg * alpha * work.rhoh * work.ux * uyCov
  const angularMomentumFluxEm = sg * alpha * (work.b2 * work.ux * uyCov - work.bxc * byCov)
  const angularMomentumFlux = angularMomentumFluxHd + angularMomentumFluxEm
  const fluxBuf = new Float64Array(7)
  packFlux(work, prim, g, fluxBuf)
  const ferraroOmega = magneticFlux !== 0 ? -(sg * fluxBuf[5]!) / magneticFlux : 0

  const energyDensityHd = -alpha * (work.rhoh * work.ut * utCov + prim.p) - D
  const energyDensityEm = -alpha * (work.b2 * work.ut * utCov + 0.5 * work.b2 - work.bt * btCov)

  const speeds = wavespeedsFromWork(work, g, eos, prim.p)
  const hasMassFlux = Math.abs(massFlux) > 0
  const bernoulliTotal = hasMassFlux ? totalEnergyFlux / massFlux : Number.NaN
  const bernoulliMatter = hasMassFlux ? matterEnergyFlux / massFlux : Number.NaN
  const bernoulliEm = hasMassFlux ? poyntingFlux / massFlux : Number.NaN
  const fluxMagnetization = Math.abs(matterEnergyFlux) > 0 ? poyntingFlux / matterEnergyFlux : Number.NaN

  return {
    cell,
    z,
    radius: sqy,
    width: sqz,
    areaFactor: sqy * sqz,
    primitive: {...prim},
    vAxial: sqx * prim.vx,
    vPhi: sqy * prim.vy,
    bAxial: sqx * prim.bx,
    bPhi: sqy * prim.by,
    lorentz: work.W,
    specificEnthalpy: work.enthalpy,
    comovingB2: work.b2,
    comovingField: Math.sqrt(work.b2),
    sigma: work.b2 / work.rhoh,
    plasmaBeta: work.b2 > 0 ? 2 * prim.p / work.b2 : Infinity,
    soundSpeed: speeds.sound,
    alfvenSpeed: speeds.alfven,
    fastSpeed: speeds.fast,
    massFlux,
    matterEnergyFlux,
    kineticThermalFlux: matterEnergyFlux - massFlux,
    poyntingFlux,
    totalEnergyFlux,
    angularMomentumFlux,
    angularMomentumFluxHd,
    angularMomentumFluxEm,
    ferraroOmega,
    bernoulliTotal,
    bernoulliMatter,
    bernoulliEm,
    fluxMagnetization,
    energyDensityHd,
    energyDensityEm,
  }
}

/**
 * Reusable 1D axisymmetric relativistic magnetized jet simulation built on `Grmhd1D`.
 * Evolves mass, all three momenta (including angular momentum S_φ), Killing energy and transverse fields (B^φ, B^⊥)
 * while enforcing ∇·B = 0 identically (√γ B^x = Φ) and tracking discrete conservation budgets.
 */
export class RelativisticJet1D {
  readonly nozzle: JetNozzleGeometry
  readonly solver: Grmhd1D
  readonly eos: GrmhdEos
  readonly cells: number
  readonly zMin: number
  readonly zMax: number
  readonly dz: number
  readonly magneticFlux: number

  private readonly work = new GrmhdWork()

  constructor(options: RelativisticJetOptions) {
    this.nozzle = options.nozzle
    this.eos = options.eos
    this.cells = options.cells
    this.zMin = options.zMin
    this.zMax = options.zMax
    this.magneticFlux = options.magneticFlux ?? 0
    this.solver = new Grmhd1D({
      metric: options.nozzle.metric,
      eos: options.eos,
      xMin: options.zMin,
      xMax: options.zMax,
      cells: options.cells,
      magneticFlux: this.magneticFlux,
      boundary: options.boundary,
      riemann: options.riemann,
      reconstruction: options.reconstruction,
      integrator: options.integrator,
      cfl: options.cfl,
      floors: options.floors,
    })
    this.dz = this.solver.dx
  }

  get time(): number { return this.solver.time }
  get steps(): number { return this.solver.steps }
  get z(): Float64Array { return this.solver.x }

  /** Initialize the jet from any caller function of axial coordinate z. */
  initialize(fn: (z: number) => GrmhdPrimitiveInput): void {
    this.solver.initialize(fn)
  }

  /** Initialize the jet with an exact steady relativistic hydrodynamic Bernoulli nozzle solution. */
  initializeBernoulli(
    params: Omit<BernoulliJetParams, 'areaFactor' | 'eos'>,
  ): void {
    if (!this.nozzle.flat) throw new GrmhdError('invalid-input', 'Bernoulli nozzle initialization requires a flat nozzle geometry')
    if (this.magneticFlux !== 0) throw new GrmhdError('invalid-input', 'Bernoulli hydrodynamic initialization requires magneticFlux = 0')
    this.solver.initialize(z => {
      const sol = solveBernoulliJet({...params, eos: this.eos, areaFactor: this.nozzle.areaFactor(z)})
      const {bx: _bx, ...rest} = sol.primitive
      return rest
    })
  }

  /** Initialize the jet with an exact steady relativistic magnetized Michel / Weber–Davis nozzle solution. */
  initializeMagnetizedSteady(
    invariants: Omit<MagnetizedJetInvariants, 'eos' | 'magneticFlux'>,
    branch: 'super-fast' | 'sub-fast' = 'super-fast',
  ): void {
    if (!this.nozzle.flat) throw new GrmhdError('invalid-input', 'Magnetized steady initialization requires a flat nozzle geometry')
    if (this.magneticFlux === 0) throw new GrmhdError('invalid-input', 'Magnetized steady initialization requires non-zero magneticFlux')
    const full: MagnetizedJetInvariants = {...invariants, eos: this.eos, magneticFlux: this.magneticFlux}
    this.solver.initialize(z => {
      const sol = solveMagnetizedJet(full, this.nozzle.radius(z), this.nozzle.width(z), branch)
      const {bx: _bx, ...rest} = sol.primitive
      return rest
    })
  }

  maxSignalSpeed(): number { return this.solver.maxSignalSpeed() }
  stableStep(): number { return this.solver.stableStep() }
  step(dt?: number): number { return this.solver.step(dt) }
  advanceTo(tEnd: number, options?: { maxSteps?: number }): void { this.solver.advanceTo(tEnd, options) }

  /** Full pointwise diagnostics at interior cell `cell`. */
  cellDiagnostics(cell: number): JetCellDiagnostics {
    if (!(Number.isInteger(cell) && cell >= 0 && cell < this.cells))
      throw new RangeError(`RelativisticJet1D: cell index ${cell} out of [0, ${this.cells - 1}]`)
    const z = this.zMin + (cell + 0.5) * this.dz
    return evaluateJetCell(
      this.solver.primitive(cell),
      this.solver.metricAt(cell),
      this.eos,
      z,
      cell,
      this.magneticFlux,
      this.work,
    )
  }

  /** Snapshot of pointwise diagnostics across every interior cell. */
  profile(): JetCellDiagnostics[] {
    const out: JetCellDiagnostics[] = new Array(this.cells)
    for (let c = 0; c < this.cells; c++) out[c] = this.cellDiagnostics(c)
    return out
  }

  /** Domain-wide conservation, Poynting-to-kinetic conversion and energy decomposition diagnostics. */
  diagnostics(): JetDiagnostics {
    const grmhd = this.solver.diagnostics()
    let eHd = 0, eEm = 0, maxW = 1, maxSigma = 0, maxFluxSig = -Infinity
    let first!: JetCellDiagnostics, last!: JetCellDiagnostics
    for (let c = 0; c < this.cells; c++) {
      const d = this.cellDiagnostics(c)
      const sg = sqrtGamma(this.solver.metricAt(c))
      eHd += sg * d.energyDensityHd * this.dz
      eEm += sg * d.energyDensityEm * this.dz
      if (d.lorentz > maxW) maxW = d.lorentz
      if (d.sigma > maxSigma) maxSigma = d.sigma
      if (Number.isFinite(d.fluxMagnetization) && d.fluxMagnetization > maxFluxSig) maxFluxSig = d.fluxMagnetization
      if (c === 0) first = d
      if (c === this.cells - 1) last = d
    }
    const eTot = eHd + eEm
    const eScale = Math.max(Math.abs(grmhd.totals.energy), Math.abs(eHd) + Math.abs(eEm), 1e-14)
    const energyDecompositionResidual = Math.abs(eTot - grmhd.totals.energy) / eScale
    const poyntingConversionFraction = first.poyntingFlux > 0
      ? (first.poyntingFlux - last.poyntingFlux) / first.poyntingFlux
      : 0
    return {
      time: this.time,
      steps: this.steps,
      grmhd,
      integratedEnergyHd: eHd,
      integratedEnergyEm: eEm,
      integratedEnergyTotal: eTot,
      energyDecompositionResidual,
      inflowLorentz: first.lorentz,
      outflowLorentz: last.lorentz,
      accelerationRatio: last.lorentz / first.lorentz,
      inflowPoyntingFlux: first.poyntingFlux,
      outflowPoyntingFlux: last.poyntingFlux,
      inflowTotalEnergyFlux: first.totalEnergyFlux,
      outflowTotalEnergyFlux: last.totalEnergyFlux,
      poyntingConversionFraction,
      maxLorentz: maxW,
      maxComovingSigma: maxSigma,
      maxFluxMagnetization: Number.isFinite(maxFluxSig) ? maxFluxSig : 0,
    }
  }
}

// ---------- Helper initial conditions for relativistic internal shocks & magnetized shells ----------

export interface InternalShockOptions {
  /** Position of the shell interface z_shock. */
  zShock: number
  /** Smooth tanh transition half-width (0 for sharp discontinuity). Default 0. */
  transitionWidth?: number
  /** Trailing fast shell state (z < zShock). */
  fastShell: GrmhdPrimitiveInput
  /** Leading slow shell state (z ≥ zShock). */
  slowShell: GrmhdPrimitiveInput
}

/** Construct a colliding-shells (internal shock) initial condition for `RelativisticJet1D.initialize`. */
export function collidingShellsProfile(o: InternalShockOptions): (z: number) => GrmhdPrimitiveInput {
  const w = o.transitionWidth ?? 0
  if (!(Number.isFinite(o.zShock) && Number.isFinite(w) && w >= 0))
    throw new RangeError('collidingShellsProfile: zShock must be finite and transitionWidth ≥ 0')
  const a = o.fastShell, b = o.slowShell
  return (z: number) => {
    if (w === 0) return z < o.zShock ? {...a} : {...b}
    const f = 0.5 * (1 + Math.tanh((z - o.zShock) / w))
    const lerp = (x: number, y: number) => x + f * (y - x)
    return {
      rho: lerp(a.rho, b.rho),
      p: lerp(a.p, b.p),
      vx: lerp(a.vx, b.vx),
      vy: lerp(a.vy, b.vy),
      vz: lerp(a.vz, b.vz),
      by: lerp(a.by, b.by),
      bz: lerp(a.bz, b.bz),
    }
  }
}

// ---------- Exact SI scaling of jet profiles & bridge to `synchrotronMedium` + `integrateTransfer` ----------

export interface JetCellSi {
  cell: number
  zM: number
  radiusM: number
  widthM: number
  crossSectionAreaM2: number
  densityKgM3: number
  pressurePa: number
  internalEnergyDensityJm3: number
  comovingFieldT: number
  magneticEnergyDensityJm3: number
  lorentz: number
  vAxialMs: number
  vPhiMs: number
  sigma: number
  plasmaBeta: number
  massFluxKgS: number
  matterPowerW: number
  kineticThermalPowerW: number
  poyntingPowerW: number
  totalPowerW: number
  torqueNm: number
  ferraroOmegaRadS: number
}

/** Scale a code-unit jet cell profile to exact SI units using `JetSiScale`. */
export function scaleJetProfileToSi(profile: readonly JetCellDiagnostics[], eos: GrmhdEos, scale: JetSiScale): JetCellSi[] {
  const invGm1 = 1 / (eos.gamma - 1)
  return profile.map(d => {
    const pSi = d.primitive.p * scale.pressurePa
    const bSi = d.comovingField * scale.magneticFieldT
    return {
      cell: d.cell,
      zM: d.z * scale.lengthM,
      radiusM: d.radius * scale.lengthM,
      widthM: d.width * scale.lengthM,
      crossSectionAreaM2: scale.areaFactor * d.areaFactor * scale.lengthM * scale.lengthM,
      densityKgM3: d.primitive.rho * scale.densityKgM3,
      pressurePa: pSi,
      internalEnergyDensityJm3: pSi * invGm1,
      comovingFieldT: bSi,
      magneticEnergyDensityJm3: (bSi * bSi) / (2 * VACUUM_PERMEABILITY_HM),
      lorentz: d.lorentz,
      vAxialMs: d.vAxial * C,
      vPhiMs: d.vPhi * C,
      sigma: d.sigma,
      plasmaBeta: d.plasmaBeta,
      massFluxKgS: d.massFlux * scale.massFluxKgS,
      matterPowerW: d.matterEnergyFlux * scale.powerW,
      kineticThermalPowerW: d.kineticThermalFlux * scale.powerW,
      poyntingPowerW: d.poyntingFlux * scale.powerW,
      totalPowerW: d.totalEnergyFlux * scale.powerW,
      torqueNm: d.angularMomentumFlux * scale.torqueNm,
      ferraroOmegaRadS: d.ferraroOmega * scale.angularVelocityRadS,
    }
  })
}

export type JetElectronNormalization =
  /** Fraction ε_e of fluid internal energy density u_int = p / (Γ − 1) carried by nonthermal electrons. */
  | { readonly mode: 'energy-fraction', readonly epsilonE: number }
  /** Fraction ε_B of comoving magnetic energy density u_B = B'² / (2 μ_0) carried by nonthermal electrons (ε_B = 1: equipartition). */
  | { readonly mode: 'magnetic-fraction', readonly epsilonB: number }
  /** Fraction f_e of ion number density ρ / m_i accelerated into the nonthermal power law (default m_i = m_p). */
  | { readonly mode: 'number-fraction', readonly fraction: number, readonly meanIonMassKg?: number }

export interface JetElectronPrescription {
  /** Minimum electron Lorentz factor γ_min (> 1). */
  gammaMin: number
  /** Maximum electron Lorentz factor γ_max (> γ_min). */
  gammaMax: number
  /** Power-law index p_e in dn_e/dγ ∝ γ^{−p_e} (> 0; typical 2.0–3.0). */
  powerLawIndex: number
  /** Number of log-spaced energy bins per segment (default 24). */
  bins?: number
  /** Electron normalization linking GRMHD fluid state to nonthermal density. */
  normalization: JetElectronNormalization
  /**
   * Comoving magnetic field pitch-angle geometry:
   *   'tangled' (default): isotropic pitch angle B'_⊥ = √(2/3) B',
   *   'helical': azimuth-averaged RMS perpendicular field from comoving (B'_p, B'_φ) and aberrated viewing angle θ'.
   */
  fieldGeometry?: 'tangled' | 'helical'
}

export interface JetObserverOptions {
  /** Viewing angle θ_obs between the jet +z axis and the line of sight, radians ∈ [0, π]. */
  viewingAngleRad: number
  /** Cosmological redshift z ≥ 0 (default 0). */
  cosmologicalRedshift?: number
  /**
   * Ray-transfer geometry:
   *   'transverse' (default): one ray per axial cell crossing the jet with mean circular-cylinder chord π R / (2 sin θ).
   *     Requires 0 < θ_obs < π (valid when tan θ_obs ≳ R / L_z).
   *   'axial': one multi-segment ray along the jet axis with lab step Δz / |cos θ_obs| in 'from-observer' order.
   *     Requires cos θ_obs ≠ 0 (supports θ_obs = 0 head-on blazar viewing).
   */
  geometry?: 'transverse' | 'axial'
  /** Axial cell length Δz in code units (required only when `profile.length < 2` and `geometry === 'axial'`). */
  dzCode?: number
}

export interface JetSynchrotronCellDiagnostics {
  cell: number
  zM: number
  radiusM: number
  lorentz: number
  doppler: number
  observedRedshift: number
  comovingAngleRad: number
  comovingFieldT: number
  perpendicularFieldT: number
  labPathM: number
  comovingPathM: number
  electronDensityM3: number
  electronEnergyDensityJm3: number
  /** Comoving synchrotron cooling time t'_cool(γ_max) = 1 / (k B'_⊥² γ_max), s (Infinity if B'_⊥ = 0). */
  coolingTimeGammaMaxS: number
  /** Comoving dynamical expansion time t'_dyn = z_SI / (W v_z c), s (Infinity if v_z ≤ 0). */
  dynamicalTimeS: number
  /** Fast-cooling indicator: true when t'_cool(γ_max) < t'_dyn. */
  fastCoolingAtGammaMax: boolean
}

export interface JetSynchrotronTransferInputs {
  /** One `ElectronBin[]` per transfer segment; pass directly to `synchrotronMedium(segments)`. */
  segments: ElectronBin[][]
  /** Transfer ray structure; pass directly to `integrateTransfer({rays, medium: synchrotronMedium(segments), ...})`. */
  rays: TransferRays
  /** Per-segment SI beaming, field, electron and cooling diagnostics (same order as `segments`). */
  diagnostics: JetSynchrotronCellDiagnostics[]
  geometry: 'transverse' | 'axial'
}

/** Exact integral ∫_{a}^{b} γ^q dγ without singularity at q = −1. */
function powerIntegral(q: number, a: number, b: number): number {
  const r = Math.log(b / a)
  const p = q + 1
  if (Math.abs(p * r) < 1e-8) return a ** p * r * (1 + 0.5 * p * r + (p * r) * (p * r) / 6)
  return a ** p * Math.expm1(p * r) / p
}

/**
 * Build energy-conserving log-spaced `ElectronBin[]` for a power-law electron population dn/dγ = K_e γ^{−p_e}
 * on [γ_min, γ_max]. Conserves total electron density and total ultrarelativistic electron energy ∑ Δn_k γ̄_k m_e c²
 * to machine precision.
 */
export function buildPowerLawElectronBins(
  totalEnergyDensityJm3: number | null,
  totalNumberDensityM3: number | null,
  perpendicularFieldT: number,
  gammaMin: number,
  gammaMax: number,
  powerLawIndex: number,
  binCount = 24,
): { bins: ElectronBin[], densityM3: number, energyDensityJm3: number } {
  if (!(Number.isFinite(gammaMin) && gammaMin > 1 && Number.isFinite(gammaMax) && gammaMax > gammaMin))
    throw new RangeError('buildPowerLawElectronBins: need finite 1 < gammaMin < gammaMax')
  if (!(Number.isFinite(powerLawIndex) && powerLawIndex > 0))
    throw new RangeError(`buildPowerLawElectronBins: powerLawIndex must be finite and > 0 (got ${powerLawIndex})`)
  if (!(Number.isInteger(binCount) && binCount >= 1 && binCount <= 4096))
    throw new RangeError(`buildPowerLawElectronBins: binCount must be an integer in [1, 4096] (got ${binCount})`)
  if (!(Number.isFinite(perpendicularFieldT) && perpendicularFieldT >= 0))
    throw new RangeError(`buildPowerLawElectronBins: perpendicularFieldT must be ≥ 0 (got ${perpendicularFieldT})`)

  const nUnit = powerIntegral(-powerLawIndex, gammaMin, gammaMax)
  const uUnit = ELECTRON_MASS_KG * C * C * powerIntegral(1 - powerLawIndex, gammaMin, gammaMax)
  let Ke: number
  if (totalEnergyDensityJm3 !== null) {
    if (!(Number.isFinite(totalEnergyDensityJm3) && totalEnergyDensityJm3 >= 0))
      throw new RangeError('buildPowerLawElectronBins: totalEnergyDensityJm3 must be finite and ≥ 0')
    Ke = totalEnergyDensityJm3 / uUnit
  } else if (totalNumberDensityM3 !== null) {
    if (!(Number.isFinite(totalNumberDensityM3) && totalNumberDensityM3 >= 0))
      throw new RangeError('buildPowerLawElectronBins: totalNumberDensityM3 must be finite and ≥ 0')
    Ke = totalNumberDensityM3 / nUnit
  } else {
    throw new RangeError('buildPowerLawElectronBins: supply either totalEnergyDensityJm3 or totalNumberDensityM3')
  }

  if (Ke === 0 || perpendicularFieldT === 0) {
    return {bins: [], densityM3: Ke * nUnit, energyDensityJm3: Ke * uUnit}
  }

  const logMin = Math.log(gammaMin)
  const dLog = (Math.log(gammaMax) - logMin) / binCount
  const bins: ElectronBin[] = new Array(binCount)
  for (let k = 0; k < binCount; k++) {
    const ga = Math.exp(logMin + k * dLog)
    const gb = Math.exp(logMin + (k + 1) * dLog)
    const dn = Ke * powerIntegral(-powerLawIndex, ga, gb)
    const meanGamma = powerIntegral(1 - powerLawIndex, ga, gb) / powerIntegral(-powerLawIndex, ga, gb)
    bins[k] = {densityM3: dn, gamma: meanGamma, perpendicularFieldT}
  }
  return {bins, densityM3: Ke * nUnit, energyDensityJm3: Ke * uUnit}
}

/**
 * Convert a GRMHD jet profile into SI `ElectronBin[][]` and covariant `TransferRays` ready for
 * `synchrotronMedium` and `integrateTransfer` (from `synchrotron.ts` and `transfer.ts`).
 */
export function buildJetSynchrotronInputs(
  profile: readonly JetCellDiagnostics[],
  eos: GrmhdEos,
  scale: JetSiScale,
  observer: JetObserverOptions,
  electrons: JetElectronPrescription,
): JetSynchrotronTransferInputs {
  if (profile.length === 0) throw new RangeError('buildJetSynchrotronInputs: profile must be non-empty')
  const geometry = observer.geometry ?? 'transverse'
  if (geometry !== 'transverse' && geometry !== 'axial')
    throw new RangeError(`buildJetSynchrotronInputs: unknown geometry ${String(geometry)}`)
  const theta = observer.viewingAngleRad
  const zCosm = observer.cosmologicalRedshift ?? 0
  const fieldGeom = electrons.fieldGeometry ?? 'tangled'
  const binCount = electrons.bins ?? 24

  if (geometry === 'transverse' && !(Math.sin(theta) > 1e-12))
    throw new RangeError('buildJetSynchrotronInputs: transverse geometry requires 0 < viewingAngleRad < π; use geometry="axial" for head-on rays')
  if (geometry === 'axial' && !(Math.abs(Math.cos(theta)) > 1e-12))
    throw new RangeError('buildJetSynchrotronInputs: axial geometry requires viewingAngleRad ≠ π/2')

  const siCells = scaleJetProfileToSi(profile, eos, scale)
  const n = profile.length
  const dzCode = observer.dzCode ?? (n >= 2 ? Math.abs(profile[1]!.z - profile[0]!.z) : 0)
  if (geometry === 'axial' && !(dzCode > 0 && Number.isFinite(dzCode)))
    throw new RangeError('buildJetSynchrotronInputs: axial geometry requires profile.length ≥ 2 or positive dzCode')

  // Order of segments: for 'transverse', cell 0..n-1 each owns one ray;
  // for 'axial', segments are ordered 'from-observer' (outermost cell first when cos θ > 0).
  const indices: number[] = new Array(n)
  if (geometry === 'axial' && Math.cos(theta) > 0) {
    for (let i = 0; i < n; i++) indices[i] = n - 1 - i
  } else {
    for (let i = 0; i < n; i++) indices[i] = i
  }

  const segments: ElectronBin[][] = new Array(n)
  const pathM = new Float64Array(n)
  const redshift = new Float64Array(n)
  const diagnostics: JetSynchrotronCellDiagnostics[] = new Array(n)

  for (let s = 0; s < n; s++) {
    const idx = indices[s]!
    const d = profile[idx]!
    const si = siCells[idx]!
    // Local velocity direction relative to +z axis: use axial speed for 1D beaming (negative vAxial reverses angle).
    const betaMag = Math.min(Math.abs(d.vAxial), 1 - 1e-15)
    const effAngle = d.vAxial >= 0 ? theta : Math.PI - theta
    const beam = jetBeaming({beta: betaMag}, effAngle, {cosmologicalRedshift: zCosm})

    // Comoving perpendicular field B'_⊥
    let bPerpT: number
    if (fieldGeom === 'tangled') {
      bPerpT = tangledPerpendicularFieldT(si.comovingFieldT)
    } else {
      // Comoving poloidal/toroidal split for axial boost along z: B'_z = B_z, B'_φ = B_φ / Γ_axial (when v_φ ≪ v_z)
      // More generally, normalize the (b_axial, b_phi) components to match exact comoving |b| = si.comovingFieldT.
      const gAxial = beam.lorentz
      const bp = d.bAxial
      const bphi = d.bPhi / gAxial
      const norm = Math.hypot(bp, bphi)
      const bpSi = norm > 0 ? si.comovingFieldT * (bp / norm) : 0
      const bphiSi = norm > 0 ? si.comovingFieldT * (bphi / norm) : 0
      bPerpT = helicalPerpendicularFieldT(bpSi, bphiSi, beam.comovingAngleRad)
    }

    // Electron normalization
    let uElec: number | null = null
    let nElec: number | null = null
    const norm = electrons.normalization
    if (norm.mode === 'energy-fraction') {
      if (!(Number.isFinite(norm.epsilonE) && norm.epsilonE >= 0)) throw new RangeError('epsilonE must be finite and ≥ 0')
      uElec = norm.epsilonE * si.internalEnergyDensityJm3
    } else if (norm.mode === 'magnetic-fraction') {
      if (!(Number.isFinite(norm.epsilonB) && norm.epsilonB >= 0)) throw new RangeError('epsilonB must be finite and ≥ 0')
      uElec = norm.epsilonB * si.magneticEnergyDensityJm3
    } else {
      const mIon = norm.meanIonMassKg ?? PROTON_MASS_KG
      if (!(Number.isFinite(norm.fraction) && norm.fraction >= 0 && Number.isFinite(mIon) && mIon > 0))
        throw new RangeError('Invalid number-fraction electron normalization')
      nElec = norm.fraction * (si.densityKgM3 / mIon)
    }

    const built = buildPowerLawElectronBins(
      uElec, nElec, bPerpT,
      electrons.gammaMin, electrons.gammaMax, electrons.powerLawIndex, binCount,
    )
    segments[s] = built.bins

    const labPathM = geometry === 'transverse'
      ? (0.5 * Math.PI * si.radiusM) / Math.sin(theta)
      : (dzCode * scale.lengthM) / Math.abs(Math.cos(theta))
    const comovingPath = jetComovingPathLengthM(labPathM, beam.doppler)
    pathM[s] = comovingPath
    redshift[s] = beam.observedRedshift

    const coolingTime = bPerpT > 0
      ? 1 / (SYNCHROTRON_COOLING_COEFF * bPerpT * bPerpT * electrons.gammaMax)
      : Infinity
    const uAxial = beam.lorentz * d.vAxial
    const dynamicalTime = uAxial > 0 ? si.zM / (uAxial * C) : Infinity

    diagnostics[s] = {
      cell: d.cell,
      zM: si.zM,
      radiusM: si.radiusM,
      lorentz: beam.lorentz,
      doppler: beam.doppler,
      observedRedshift: beam.observedRedshift,
      comovingAngleRad: beam.comovingAngleRad,
      comovingFieldT: si.comovingFieldT,
      perpendicularFieldT: bPerpT,
      labPathM,
      comovingPathM: comovingPath,
      electronDensityM3: built.densityM3,
      electronEnergyDensityJm3: built.energyDensityJm3,
      coolingTimeGammaMaxS: coolingTime,
      dynamicalTimeS: dynamicalTime,
      fastCoolingAtGammaMax: coolingTime < dynamicalTime,
    }
  }

  let rayOffsets: Uint32Array
  if (geometry === 'transverse') {
    rayOffsets = new Uint32Array(n + 1)
    for (let i = 0; i <= n; i++) rayOffsets[i] = i
  } else {
    rayOffsets = Uint32Array.of(0, n)
  }

  return {
    segments,
    rays: {rayOffsets, pathM, redshift},
    diagnostics,
    geometry,
  }
}

/**
 * Integrate resolved transverse slice intensities I_ν(cell, ν_obs) [W m⁻² Hz⁻¹ sr⁻¹] over the projected jet
 * solid angle dΩ_c = (2 R_c Δz_c sin θ_obs) / d_A² to obtain total observed spectral flux density F_ν [W m⁻² Hz⁻¹].
 * Note: d_A = d_L / (1 + z)²; pass angularDiameterDistanceM directly.
 * In the optically thin uniform limit this reproduces F_ν = [(1 + z) δ² / d_L²] j'_ν'(ν_obs(1+z)/δ) V_lab ∝ δ^{2 + α}.
 */
export function integrateJetFluxDensity(options: {
  /** Layout from `integrateTransfer`: intensities[cell * frequencyCount + f], W m⁻² Hz⁻¹ sr⁻¹. */
  intensities: ArrayLike<number>
  frequencyCount: number
  radiiM: ArrayLike<number>
  dzM: number
  viewingAngleRad: number
  angularDiameterDistanceM: number
  out?: Float64Array
}): Float64Array {
  const {intensities, frequencyCount: nf, radiiM, dzM, viewingAngleRad: theta, angularDiameterDistanceM: dA} = options
  const n = radiiM.length
  if (!(Number.isInteger(nf) && nf >= 1)) throw new RangeError('integrateJetFluxDensity: frequencyCount must be an integer ≥ 1')
  if (intensities.length < n * nf) throw new RangeError('integrateJetFluxDensity: intensities shorter than cells × frequencyCount')
  if (!(Number.isFinite(dzM) && dzM > 0 && Number.isFinite(dA) && dA > 0))
    throw new RangeError('integrateJetFluxDensity: dzM and angularDiameterDistanceM must be finite and > 0')
  const sinT = Math.sin(theta)
  if (!(Number.isFinite(theta) && theta > 0 && theta < Math.PI && sinT > 0))
    throw new RangeError('integrateJetFluxDensity: viewingAngleRad must be in (0, π)')
  const out = options.out ?? new Float64Array(nf)
  if (out.length < nf) throw new RangeError('integrateJetFluxDensity: out shorter than frequencyCount')
  out.fill(0)
  const factor = (2 * dzM * sinT) / (dA * dA)
  for (let c = 0; c < n; c++) {
    const dOmega = factor * radiiM[c]!
    const row = c * nf
    for (let f = 0; f < nf; f++) out[f]! += intensities[row + f]! * dOmega
  }
  return out
}
