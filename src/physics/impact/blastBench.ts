// Standalone 3-D Sedov–Taylor blast-wave benchmark for the SPH hydrodynamics in `hydro.ts`, in SI units.
// Imports only `hydro`, `sph3`, `shockTube` and the vector type of `offline`: no DOM, React, database or Earth data.
/** Sedov–Taylor point-blast validation for `HydroState`.
 *
 * Every assumption is explicit:
 * 1. The analytic reference is the self-similar strong-explosion solution of the spherical Euler equations for one
 *    calorically perfect gas (constant γ, 1 < γ < 7), at rest with density ρ0 and negligible pressure, with a finite
 *    energy E released at a point at t = 0. Radius R = ξ0 (E t²/ρ0)^(1/5), front speed 2R/(5t). It ignores gravity,
 *    viscosity, conduction, strength, radiation and real equations of state.
 * 2. ξ0 and the profiles come from this module's own integration of the similarity ODEs (RK4 in ln ξ), not from a data
 *    table. `sedovChecks` closes mass, energy, the Rankine–Hugoniot front and the algebraic energy integral by
 *    independent routes. The values it computes are not measurements.
 * 3. A real blast has ambient pressure p0 > 0. The analytic profile is exact only as p0 → 0, i.e. for a shock Mach number
 *    M = Ṙ/c0 ≫ 1. `sedovShock` reports M and `sedovChecks` flags a front that is not strong.
 * 4. `seedSedovBlast` builds a uniform simple-cubic particle cloud inside a free sphere. It sets the energy of each
 *    ambient particle so that the SPH pressure equals p0 on the *discrete* density, then deposits E over a finite core with
 *    kernel or uniform weights, so the initial condition is a smoothed blast, not a point. The free surface keeps the
 *    usual SPH density deficit, so a measurement is meaningful only while the front is well inside the sphere.
 * 5. Shock radius is *measured* on shell-averaged SPH fields (`radialProfiles`, `measureShock`). The front is smeared over
 *    a few smoothing lengths by the artificial viscosity, so the half-jump radius is biased inward by a fraction of that
 *    width. The bias is reported through the width, never corrected away.
 * 6. Convergence diagnostics report orders from the supplied errors only. With fewer than three levels, a non-monotone
 *    sequence or a non-positive error they report `reliable: false` instead of an order.
 * Invalid input throws a RangeError. A hydro failure inside `runBlast` ends the run with `ok: false` and the samples
 * obtained so far. Inputs are never mutated. */
import {energyFromPressure} from './eos'
import {stepHydro, inspectHydro, type HydroState} from './hydro'
import type {ImpactVector} from './offline'
import {fitOrder} from './shockTube'
import {sphDensity3, sphKernel3} from './sph3'

/** Radius exponent of the Sedov–Taylor solution in three dimensions: R ∝ t^(2/5). */
export const SEDOV_EXPONENT = 2/5
/** Exclusive upper bound on γ for which the standard (non-vacuum-core) similarity solution used here exists. */
export const SEDOV_GAMMA_LIMIT = 7

const ALPHA = SEDOV_EXPONENT
/** ln ξ step and extent of the similarity table. 10 000 intervals, ξ from 1 down to e^-10 ≈ 4.5e-5. */
const TABLE_STEP = 1e-3
const TABLE_INTERVALS = 10000

const finite = (v: number) => Number.isFinite(v)
const positive = (v: number) => v > 0 && Number.isFinite(v)
const dot3 = (a: readonly number[], b: readonly number[]) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]

function checkGamma(gamma: number): void {
  if (!finite(gamma) || gamma <= 1 || gamma >= SEDOV_GAMMA_LIMIT) {
    throw new RangeError(`gamma must be finite with 1 < gamma < ${SEDOV_GAMMA_LIMIT}, got ${gamma}`)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Similarity solution

/** Dimensionless similarity solution for one γ. With Ṙ the front speed and ξ = r/R: u = Ṙ ξ V(ξ), ρ = ρ0 G(ξ),
 * p = ρ0 Ṙ² P(ξ). The table is uniform in x = ln ξ, x_k = −k·`step`. */
export interface SedovSimilarity {
  gamma: number
  /** ξ0 in R = ξ0 (E t²/ρ0)^(1/5), dimensionless. */
  xi0: number
  /** K + T with E = 4π α² (K + T) ρ0 R⁵/t², α = 2/5. */
  energyIntegral: number
  /** Share of E that is kinetic, and share that is internal. They sum to 1. */
  kineticFraction: number
  thermalFraction: number
  /** ∫0^1 G ξ² dξ. Mass conservation requires exactly 1/3. */
  massIntegral: number
  /** Table step in ln ξ. */
  step: number
  /** V, ln G and ln P at x_k, k = 0..n. */
  velocity: Float64Array
  lnDensity: Float64Array
  lnPressure: Float64Array
}

interface SimilarityState { lnW: number; lnG: number }

function simpson(values: Float64Array, h: number): number {
  const n = values.length - 1
  let odd = 0, even = 0
  for (let i = 1; i < n; i++) if (i % 2) odd += values[i]; else even += values[i]
  return h/3*(values[0] + values[n] + 4*odd + 2*even)
}

const similarityCache = new Map<number, SedovSimilarity>()

/** Integrate the similarity ODEs for `gamma` (1 < γ < 7) and return the frozen, cached solution.
 * Using W = V − 1/γ and the energy integral Z = (γ−1)V²(1−V)/(2W) removes the 1/W cancellation near the centre:
 *   d ln W/dx = V (5 − (3γ−1)V)/D,  D = (γ−1)V² − 2W(1−V),  dW/dx = W·d ln W/dx,
 *   d ln G/dx = (3V + dV/dx)/(1 − V),  P = G Z ξ²/γ.
 * Start at the strong shock, V = 2/(γ+1), G = (γ+1)/(γ−1), then march inward. Throws if the solution leaves the
 * regular branch (D ≤ 0, V outside (1/γ, 2/(γ+1)]). */
export function sedovSimilarity(gamma: number): SedovSimilarity {
  checkGamma(gamma)
  const cached = similarityCache.get(gamma)
  if (cached) return cached
  const v0 = 1/gamma
  const rate = (s: SimilarityState): {dLnW: number; dLnG: number; v: number; w: number} => {
    const w = Math.exp(s.lnW), v = w + v0
    const d = (gamma - 1)*v*v - 2*w*(1 - v)
    if (!(d > 0) || !(v < 1) || !(w > 0)) throw new RangeError(`similarity solution left the regular branch for gamma ${gamma}`)
    const dLnW = v*(5 - (3*gamma - 1)*v)/d
    return {dLnW, dLnG: (3*v + w*dLnW)/(1 - v), v, w}
  }
  const n = TABLE_INTERVALS, h = -TABLE_STEP
  const velocity = new Float64Array(n + 1), lnDensity = new Float64Array(n + 1), lnPressure = new Float64Array(n + 1)
  const lnW = new Float64Array(n + 1)
  let s: SimilarityState = {lnW: Math.log((gamma - 1)/(gamma*(gamma + 1))), lnG: Math.log((gamma + 1)/(gamma - 1))}
  for (let k = 0; k <= n; k++) {
    const {v, w} = rate(s)
    const x = k*h
    velocity[k] = v
    lnW[k] = s.lnW
    lnDensity[k] = s.lnG
    // P = G Z ξ²/γ with Z = (γ−1)V²(1−V)/(2W)
    lnPressure[k] = s.lnG + 2*x + Math.log((gamma - 1)*v*v*(1 - v)/(2*gamma)) - Math.log(w)
    if (k === n) break
    const f = (t: SimilarityState) => { const r = rate(t); return [r.dLnW, r.dLnG] as const }
    const a = f(s)
    const b = f({lnW: s.lnW + .5*h*a[0], lnG: s.lnG + .5*h*a[1]})
    const c = f({lnW: s.lnW + .5*h*b[0], lnG: s.lnG + .5*h*b[1]})
    const d = f({lnW: s.lnW + h*c[0], lnG: s.lnG + h*c[1]})
    s = {lnW: s.lnW + h/6*(a[0] + 2*b[0] + 2*c[0] + d[0]), lnG: s.lnG + h/6*(a[1] + 2*b[1] + 2*c[1] + d[1])}
  }
  // Integrals over ξ in [0,1] written in x = ln ξ (dξ = ξ dx); Simpson on the uniform grid, positive orientation.
  const mass = new Float64Array(n + 1), kinetic = new Float64Array(n + 1), thermal = new Float64Array(n + 1)
  for (let k = 0; k <= n; k++) {
    const x = k*h, v = velocity[k], w = Math.exp(lnW[k])
    mass[k] = Math.exp(lnDensity[k] + 3*x)
    kinetic[k] = Math.exp(lnDensity[k] + 5*x)*v*v/2
    thermal[k] = Math.exp(lnDensity[k] + 5*x - lnW[k])*v*v*(1 - v)/(2*gamma)
    if (!finite(w)) throw new RangeError('similarity table is not finite')
  }
  const hh = TABLE_STEP
  const massIntegral = simpson(mass, hh), K = simpson(kinetic, hh), T = simpson(thermal, hh)
  const energyIntegral = K + T
  const out: SedovSimilarity = Object.freeze({
    gamma, xi0: Math.pow(1/(4*Math.PI*ALPHA*ALPHA*energyIntegral), 1/5), energyIntegral, kineticFraction: K/energyIntegral,
    thermalFraction: T/energyIntegral, massIntegral, step: TABLE_STEP, velocity, lnDensity, lnPressure
  })
  similarityCache.set(gamma, out)
  return out
}

/** A point blast: energy J, ambient density kg/m³ and optional ambient pressure Pa (default 0, exact strong-shock limit). */
export interface SedovProblem {
  gamma: number
  energyJ: number
  ambientDensityKgM3: number
  ambientPressurePa?: number
}

function checkProblem(p: SedovProblem): void {
  checkGamma(p.gamma)
  if (!positive(p.energyJ) || !positive(p.ambientDensityKgM3)) throw new RangeError('energyJ and ambientDensityKgM3 must be finite and > 0')
  if (p.ambientPressurePa !== undefined && !(p.ambientPressurePa >= 0 && finite(p.ambientPressurePa))) {
    throw new RangeError('ambientPressurePa must be finite and >= 0')
  }
}
function checkTime(t: number): void {
  if (!positive(t)) throw new RangeError(`time must be finite and > 0, got ${t}`)
}

/** Front state of the blast at time t. All SI. */
export interface SedovShock {
  timeS: number
  radiusM: number
  /** dR/dt = 2R/(5t), m/s. */
  speedMs: number
  /** Strong-shock states just behind the front. */
  densityKgM3: number
  velocityMs: number
  pressurePa: number
  /** Ambient sound speed and the front Mach number Ṙ/c0. Infinity when the ambient pressure is 0. */
  ambientSoundSpeedMs: number
  machNumber: number
}

/** Shock radius, speed and strong-shock post-front state at time t > 0. */
export function sedovShock(problem: SedovProblem, timeS: number): SedovShock {
  checkProblem(problem)
  checkTime(timeS)
  const {gamma, energyJ: e, ambientDensityKgM3: rho0} = problem
  const radiusM = sedovSimilarity(gamma).xi0*Math.pow(e*timeS*timeS/rho0, 1/5)
  const speedMs = ALPHA*radiusM/timeS
  const p0 = problem.ambientPressurePa ?? 0
  const c0 = Math.sqrt(gamma*p0/rho0)
  return {
    timeS, radiusM, speedMs, densityKgM3: rho0*(gamma + 1)/(gamma - 1), velocityMs: 2*speedMs/(gamma + 1),
    pressurePa: 2*rho0*speedMs*speedMs/(gamma + 1), ambientSoundSpeedMs: c0, machNumber: c0 > 0 ? speedMs/c0 : Infinity
  }
}

/** Time at which the front reaches `radiusM`: t = √(ρ0 R⁵/(E ξ0⁵)). */
export function sedovTimeAtRadius(problem: SedovProblem, radiusM: number): number {
  checkProblem(problem)
  if (!positive(radiusM)) throw new RangeError('radiusM must be finite and > 0')
  const xi0 = sedovSimilarity(problem.gamma).xi0
  return Math.sqrt(problem.ambientDensityKgM3*Math.pow(radiusM, 5)/(problem.energyJ*Math.pow(xi0, 5)))
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Analytic profile

export interface SedovProfile {
  radiusM: Float64Array
  densityKgM3: Float64Array
  /** Radial velocity, m/s. */
  velocityMs: Float64Array
  pressurePa: Float64Array
  /** p/((γ−1)ρ), J/kg. 0 where ρ = 0 (the centre). */
  specificEnergyJkg: Float64Array
}

function similarityAt(sim: SedovSimilarity, xi: number): {v: number; density: number; pressure: number} {
  // Linear interpolation in x = ln ξ between table rows. Below the last row, V → 1/γ, G ∝ ξ^(3/(γ−1)), P constant.
  const {gamma, step} = sim
  const n = sim.velocity.length - 1
  const pos = -Math.log(xi)/step
  if (pos >= n) {
    return {
      v: 1/gamma, density: Math.exp(sim.lnDensity[n] + 3/(gamma - 1)*(Math.log(xi) + n*step)), pressure: Math.exp(sim.lnPressure[n])
    }
  }
  const k = Math.floor(pos), f = pos - k
  const lerp = (a: Float64Array) => a[k]*(1 - f) + a[k + 1]*f
  return {v: lerp(sim.velocity), density: Math.exp(lerp(sim.lnDensity)), pressure: Math.exp(lerp(sim.lnPressure))}
}

/** Analytic profile at time t on the radii `radiiM` (m, each ≥ 0). Outside the front: ambient density, zero velocity and the
 * ambient pressure. At the centre: density 0, velocity 0 and the finite centre pressure. Linear interpolation of the table
 * in ln ξ (step 1e-3), exact at the table nodes and second order in the step between them. */
export function sedovProfile(problem: SedovProblem, timeS: number, radiiM: ArrayLike<number>): SedovProfile {
  const shock = sedovShock(problem, timeS)
  const sim = sedovSimilarity(problem.gamma)
  const n = radiiM.length
  const out: SedovProfile = {
    radiusM: Float64Array.from(radiiM), densityKgM3: new Float64Array(n), velocityMs: new Float64Array(n),
    pressurePa: new Float64Array(n), specificEnergyJkg: new Float64Array(n)
  }
  const rho0 = problem.ambientDensityKgM3, p0 = problem.ambientPressurePa ?? 0
  const g1 = problem.gamma - 1
  for (let i = 0; i < n; i++) {
    const r = radiiM[i]
    if (!(r >= 0) || !finite(r)) throw new RangeError(`radius must be finite and >= 0, got ${r}`)
    const xi = r/shock.radiusM
    if (xi > 1) {
      out.densityKgM3[i] = rho0
      out.pressurePa[i] = p0
      out.specificEnergyJkg[i] = p0/(g1*rho0)
      continue
    }
    if (xi === 0) {
      out.pressurePa[i] = shock.speedMs*shock.speedMs*rho0*Math.exp(sim.lnPressure[sim.lnPressure.length - 1])
      continue
    }
    const s = similarityAt(sim, xi)
    out.densityKgM3[i] = rho0*s.density
    out.velocityMs[i] = shock.speedMs*xi*s.v
    out.pressurePa[i] = rho0*shock.speedMs*shock.speedMs*s.pressure
    out.specificEnergyJkg[i] = out.pressurePa[i]/(g1*out.densityKgM3[i])
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Independent analytic checks

export interface SedovChecks {
  tolerance: number
  residuals: {
    /** |∫G ξ² dξ − 1/3| ·3. */
    massIntegral: number
    /** Relative error of the SI energy ∫(ρu²/2 + p/(γ−1)) 4πr² dr of the sampled profile against E. */
    energyOfProfile: number
    /** Relative error of the SI mass inside the front against 4πρ0R³/3. */
    massOfProfile: number
    /** Largest relative deviation of Z along an independent integration of the full (V, Z, G) ODEs from the algebraic
     * energy integral Z = γ(γ−1)V²(1−V)/(2(γV−1)). */
    energyIntegralAlongOde: number
    /** Largest relative residual of the mass, momentum and energy flux jumps across the front in its own frame. */
    rankineHugoniot: number
    /** |kinetic + thermal share − 1|. */
    energySplit: number
    /** Relative error of the scaling R ∝ E^(1/5) ρ0^(−1/5) t^(2/5), tested with factors of 32. */
    dimensionalScaling: number
  }
  failures: string[]
  ok: boolean
  /** True when the front Mach number is at least `minMach` (default 10); the strong-shock formulas then hold to about 1/M². */
  strongShock: boolean
  machNumber: number
}

/** Close the Sedov solution by routes independent of the table integration, at time `timeS`:
 * the SI mass and energy of the sampled profile, the Rankine–Hugoniot jump of mass, momentum and energy flux at the front,
 * an RK4 integration of the original three similarity ODEs (V, Z, G with Z as an independent variable) compared with the
 * algebraic energy integral, the kinetic/thermal split, and dimensional scaling of R. A failed residual is listed in
 * `failures`; `ok` is false then. A front weaker than `minMach` sets `strongShock: false` but is not a failure. */
export function sedovChecks(problem: SedovProblem, timeS: number, tolerance = 1e-4, minMach = 10): SedovChecks {
  const shock = sedovShock(problem, timeS)
  const sim = sedovSimilarity(problem.gamma)
  const {gamma, energyJ, ambientDensityKgM3: rho0} = problem
  const g1 = gamma - 1
  // SI integrals of the sampled profile, trapezoid with 40 000 intervals, spherical shells.
  const n = 40000
  const radii = Float64Array.from({length: n + 1}, (_, i) => shock.radiusM*i/n)
  const prof = sedovProfile({...problem, ambientPressurePa: 0}, timeS, radii)
  let energy = 0, mass = 0
  const e = (i: number) => (.5*prof.densityKgM3[i]*prof.velocityMs[i]**2 + prof.pressurePa[i]/g1)*4*Math.PI*radii[i]**2
  const m = (i: number) => prof.densityKgM3[i]*4*Math.PI*radii[i]**2
  for (let i = 0; i < n; i++) {
    energy += .5*(e(i) + e(i + 1))*(radii[i + 1] - radii[i])
    mass += .5*(m(i) + m(i + 1))*(radii[i + 1] - radii[i])
  }
  const massExact = 4*Math.PI*rho0*shock.radiusM**3/3
  // Front jump in the frame of the shock: ahead gas moves at −Ṙ, behind at u2 − Ṙ.
  const ahead = {rho: rho0, u: -shock.speedMs, p: 0}
  const behind = {rho: shock.densityKgM3, u: shock.velocityMs - shock.speedMs, p: shock.pressurePa}
  const flux = (s: {rho: number; u: number; p: number}) => [
    s.rho*s.u, s.rho*s.u*s.u + s.p, (s.p*gamma/g1 + .5*s.rho*s.u*s.u)*s.u
  ]
  const fa = flux(ahead), fb = flux(behind)
  let rh = 0
  for (let i = 0; i < 3; i++) rh = Math.max(rh, Math.abs(fa[i] - fb[i])/Math.max(Math.abs(fa[i]), Math.abs(fb[i])))
  // Independent ODE: state (V, Z), original equations of the similarity reduction, integrated from the front to ξ = 0.5.
  const rhs = (v: number, z: number): [number, number] => {
    const dv = (v*(1 - ALPHA*v)*(1 - v) - z*(3*ALPHA*v - 2*(1 - ALPHA)/gamma))/(ALPHA*(z - (1 - v)*(1 - v)))
    const dz = z*(2*(1 - ALPHA*v)/(ALPHA*(v - 1)) + g1*(3*v + dv)/(1 - v))
    return [dv, dz]
  }
  let v = 2/(gamma + 1), z = 2*gamma*g1/((gamma + 1)**2)
  const steps = 16000, h = Math.log(.5)/steps
  let ode = 0
  for (let k = 0; k < steps; k++) {
    const a = rhs(v, z), b = rhs(v + .5*h*a[0], z + .5*h*a[1]), c = rhs(v + .5*h*b[0], z + .5*h*b[1]), d = rhs(v + h*c[0], z + h*c[1])
    v += h/6*(a[0] + 2*b[0] + 2*c[0] + d[0])
    z += h/6*(a[1] + 2*b[1] + 2*c[1] + d[1])
    const algebraic = gamma*g1*v*v*(1 - v)/(2*(gamma*v - 1))
    ode = Math.max(ode, Math.abs(z - algebraic)/algebraic)
  }
  // R ∝ E^(1/5) ρ0^(-1/5) t^(2/5): 32 E doubles R, 32 ρ0 halves it, 32 t² (t·√32) doubles it.
  const byEnergy = sedovShock({...problem, energyJ: energyJ*32}, timeS).radiusM/shock.radiusM - 2
  const byDensity = sedovShock({...problem, ambientDensityKgM3: rho0*32}, timeS).radiusM/shock.radiusM - .5
  const byTime = sedovShock(problem, timeS*Math.sqrt(32)).radiusM/shock.radiusM - 2
  const residuals = {
    massIntegral: Math.abs(3*sim.massIntegral - 1),
    energyOfProfile: Math.abs(energy - energyJ)/energyJ,
    massOfProfile: Math.abs(mass - massExact)/massExact,
    energyIntegralAlongOde: ode,
    rankineHugoniot: rh,
    energySplit: Math.abs(sim.kineticFraction + sim.thermalFraction - 1),
    dimensionalScaling: Math.max(Math.abs(byEnergy)/2, Math.abs(byDensity)/.5, Math.abs(byTime)/2)
  }
  const failures = Object.entries(residuals).filter(([, r]) => !(r <= tolerance)).map(([k, r]) => `${k} residual ${r} > ${tolerance}`)
  return {tolerance, residuals, failures, ok: failures.length === 0, strongShock: shock.machNumber >= minMach, machNumber: shock.machNumber}
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Blast seed with energy deposition

export interface SedovSeedOptions {
  gamma: number
  /** Total energy deposited at the centre, J. */
  energyJ: number
  ambientDensityKgM3: number
  /** Ambient pressure, Pa. Must be > 0: the EOS has no sound speed at zero pressure. */
  ambientPressurePa: number
  /** Radius of the free particle sphere, m. */
  domainRadiusM: number
  /** Lattice spacing, m. */
  spacingM: number
  /** Smoothing length over spacing. Default 1.2. */
  smoothingRatio?: number
  /** Radius of the energy core, m. Default 2.5 spacings. For convergence studies keep it fixed in metres. */
  depositionRadiusM?: number
  /** `kernel`: weights W(r, core/2) inside the core. `uniform`: equal weights inside the core. Default `kernel`. */
  deposition?: 'kernel' | 'uniform'
  /** Monaghan alpha. Default 1. */
  viscosity?: number
  /** Refuse to build more particles than this. Default 200000. */
  maxParticles?: number
}

export interface SedovSeed {
  state: HydroState
  particleCount: number
  particleMassKg: number
  spacingM: number
  /** Σ m·Δu of the deposition, J. Equals `energyJ` up to rounding. */
  depositedJ: number
  depositedParticles: number
  /** Thermal energy of the cloud before deposition, J. */
  ambientThermalJ: number
  /** Thermal plus kinetic energy after deposition, J. The reference for `energyBudget` drift. */
  initialTotalJ: number
  /** Mean SPH density of particles deeper than 3 smoothing lengths inside the surface, kg/m³. */
  interiorDensityKgM3: number
}

/** Uniform simple-cubic cloud with a deposited core. The cloud is a sphere centred on the origin; lattice sites are at
 * (i + ½)·spacing so the origin is a cell centre and the cloud is symmetric under every axis reflection. */
export function seedSedovBlast(options: SedovSeedOptions): SedovSeed {
  const {gamma, energyJ, ambientDensityKgM3: rho0, ambientPressurePa: p0, domainRadiusM: L, spacingM: dx} = options
  checkGamma(gamma)
  for (const [k, v] of [['energyJ', energyJ], ['ambientDensityKgM3', rho0], ['ambientPressurePa', p0], ['domainRadiusM', L], ['spacingM', dx]] as const) {
    if (!positive(v)) throw new RangeError(`${k} must be finite and > 0, got ${v}`)
  }
  const ratio = options.smoothingRatio ?? 1.2, alpha = options.viscosity ?? 1, core = options.depositionRadiusM ?? 2.5*dx
  const mode = options.deposition ?? 'kernel', limit = options.maxParticles ?? 200000
  if (!positive(ratio) || !(alpha >= 0) || !finite(alpha) || !positive(core)) throw new RangeError('smoothingRatio, viscosity or depositionRadiusM invalid')
  if (mode !== 'kernel' && mode !== 'uniform') throw new RangeError(`unknown deposition ${mode}`)
  if (!(L >= 4*dx)) throw new RangeError('domainRadiusM must be at least 4 spacings')
  if (!(core <= L/2)) throw new RangeError('deposition core must lie within half the domain radius')
  const hM = ratio*dx
  const half = Math.ceil(L/dx)
  const positions: ImpactVector[] = []
  for (let i = -half; i < half; i++) for (let j = -half; j < half; j++) for (let k = -half; k < half; k++) {
    const x: ImpactVector = [(i + .5)*dx, (j + .5)*dx, (k + .5)*dx]
    if (Math.hypot(...x) <= L) positions.push(x)
    if (positions.length > limit) throw new RangeError(`more than ${limit} particles requested`)
  }
  const massKg = rho0*dx*dx*dx
  const eos = {kind: 'ideal' as const, gamma}
  const density = sphDensity3(positions, massKg, hM)
  const weights = positions.map(x => {
    const r = Math.hypot(...x)
    if (r > core) return 0
    return mode === 'uniform' ? 1 : sphKernel3(r, core/2)
  })
  const total = weights.reduce((a, b) => a + b, 0)
  if (!(total > 0)) throw new RangeError('deposition core contains no particle')
  let depositedJ = 0, ambientThermalJ = 0, count = 0, interior = 0, interiorSum = 0
  const particles = positions.map((positionM, i) => {
    const base = energyFromPressure(eos, density[i], p0)
    const add = energyJ*weights[i]/total/massKg
    depositedJ += add*massKg
    ambientThermalJ += base*massKg
    if (weights[i] > 0) count++
    if (Math.hypot(...positionM) <= L - 3*hM) { interior++; interiorSum += density[i] }
    return {massKg, positionM, velocityMs: [0, 0, 0] as ImpactVector, energyJkg: base + add, material: 0}
  })
  const state: HydroState = {timeS: 0, steps: 0, hM, materials: [eos], particles, gravity: 0, viscosity: alpha}
  return {
    state, particleCount: particles.length, particleMassKg: massKg, spacingM: dx, depositedJ, depositedParticles: count, ambientThermalJ,
    initialTotalJ: ambientThermalJ + depositedJ, interiorDensityKgM3: interior ? interiorSum/interior : NaN
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Energy budget

export interface EnergyBudget {
  kineticJ: number
  thermalJ: number
  totalJ: number
  /** total − reference.initialTotalJ, J. */
  driftJ: number
  /** driftJ over the deposited energy. */
  relativeDrift: number
  /** Kinetic energy over the deposited energy. Comparable with the Sedov kinetic fraction only while the ambient thermal
   * energy is negligible. */
  kineticOverDeposited: number
  momentum: ImpactVector
  momentumNorm: number
}

/** Kinetic, thermal and total energy of a gravity-free state against the seed reference. Throws if gravity is on, because
 * the potential is not counted here. */
export function energyBudget(state: HydroState, reference: {depositedJ: number; initialTotalJ: number}): EnergyBudget {
  if (state.gravity !== 0) throw new RangeError('energyBudget needs gravity = 0')
  if (!positive(reference.depositedJ) || !finite(reference.initialTotalJ)) throw new RangeError('invalid energy reference')
  let kineticJ = 0, thermalJ = 0
  const momentum: ImpactVector = [0, 0, 0]
  for (const p of state.particles) {
    kineticJ += .5*p.massKg*dot3(p.velocityMs, p.velocityMs)
    thermalJ += p.massKg*p.energyJkg
    for (let i = 0; i < 3; i++) momentum[i] += p.massKg*p.velocityMs[i]
  }
  const totalJ = kineticJ + thermalJ, driftJ = totalJ - reference.initialTotalJ
  return {
    kineticJ, thermalJ, totalJ, driftJ, relativeDrift: driftJ/reference.depositedJ,
    kineticOverDeposited: kineticJ/reference.depositedJ, momentum, momentumNorm: Math.hypot(...momentum)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Radial bin profiles

export interface RadialBin {
  innerM: number
  outerM: number
  /** Shell volume, m³. */
  volumeM3: number
  count: number
  massKg: number
  /** Mass-weighted mean particle radius, m. NaN when empty. */
  meanRadiusM: number
  /** massKg/volumeM3. Conservative, but noisy when few particles fall in the shell. 0 when empty. */
  shellDensityKgM3: number
  /** Mass-weighted mean of the SPH density. NaN when empty. */
  densityKgM3: number
  pressurePa: number
  /** Mass-weighted radial velocity, m/s. */
  radialVelocityMs: number
  /** Mass-weighted rms speed perpendicular to the radius, m/s: a symmetry diagnostic. */
  tangentialSpeedMs: number
  specificEnergyJkg: number
  kineticJ: number
  thermalJ: number
}

export interface RadialProfile {
  centreM: ImpactVector
  bins: RadialBin[]
  /** Particles beyond the last edge. */
  outsideCount: number
  outsideMassKg: number
}

export interface RadialBinOptions {
  /** Ascending bin edges, m. Overrides `count` and `maxRadiusM`. */
  edgesM?: readonly number[]
  count?: number
  minRadiusM?: number
  maxRadiusM?: number
  /** Cloud centre. Default the origin. */
  centreM?: readonly number[]
  /** Reuse `inspectHydro(state).fields` to skip a second neighbour search. */
  fields?: readonly {densityKgM3: number; pressurePa: number}[]
}

/** Shell averages of the SPH fields about `centreM`. Empty bins hold NaN means, not zero. Particles inside the first edge
 * are not counted, particles beyond the last are counted in `outsideCount`; mass, kinetic and thermal energy of the bins
 * plus those outside add up to the state total. */
export function radialProfiles(state: HydroState, options: RadialBinOptions = {}): RadialProfile {
  const centre: ImpactVector = [options.centreM?.[0] ?? 0, options.centreM?.[1] ?? 0, options.centreM?.[2] ?? 0]
  if (!centre.every(finite)) throw new RangeError('centre must be finite')
  let edges: number[]
  if (options.edgesM) {
    edges = [...options.edgesM]
  } else {
    const count = options.count ?? 40, lo = options.minRadiusM ?? 0, hi = options.maxRadiusM
    if (!Number.isInteger(count) || count < 1 || hi === undefined || !(hi > lo) || !finite(hi) || !(lo >= 0)) {
      throw new RangeError('radial bins need an integer count >= 1 and 0 <= minRadiusM < maxRadiusM')
    }
    edges = Array.from({length: count + 1}, (_, i) => lo + (hi - lo)*i/count)
  }
  if (edges.length < 2 || edges.some((e, i) => !finite(e) || e < 0 || (i > 0 && !(e > edges[i - 1])))) {
    throw new RangeError('bin edges must be finite, >= 0 and strictly ascending')
  }
  const fields = options.fields ?? inspectHydro(state).fields
  if (fields.length !== state.particles.length) throw new RangeError('fields must match the particles')
  const nb = edges.length - 1
  const acc = Array.from({length: nb}, () => ({
    count: 0, mass: 0, r: 0, rho: 0, p: 0, vr: 0, vt2: 0, u: 0, kin: 0, th: 0
  }))
  let outsideCount = 0, outsideMassKg = 0
  state.particles.forEach((q, i) => {
    const d = [q.positionM[0] - centre[0], q.positionM[1] - centre[1], q.positionM[2] - centre[2]]
    const r = Math.hypot(d[0], d[1], d[2])
    if (r >= edges[nb]) { outsideCount++; outsideMassKg += q.massKg; return }
    if (r < edges[0]) return
    let lo = 0, hi = nb - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (edges[mid] <= r) lo = mid; else hi = mid - 1 }
    const a = acc[lo], m = q.massKg
    const vr = r > 0 ? dot3(q.velocityMs, d)/r : 0
    const v2 = dot3(q.velocityMs, q.velocityMs)
    a.count++
    a.mass += m
    a.r += m*r
    a.rho += m*fields[i].densityKgM3
    a.p += m*fields[i].pressurePa
    a.vr += m*vr
    a.vt2 += m*Math.max(0, v2 - vr*vr)
    a.u += m*q.energyJkg
    a.kin += .5*m*v2
    a.th += m*q.energyJkg
  })
  const bins: RadialBin[] = acc.map((a, i) => {
    const volumeM3 = 4/3*Math.PI*(edges[i + 1]**3 - edges[i]**3)
    const mean = (s: number) => a.mass > 0 ? s/a.mass : NaN
    return {
      innerM: edges[i], outerM: edges[i + 1], volumeM3, count: a.count, massKg: a.mass, meanRadiusM: mean(a.r),
      shellDensityKgM3: a.mass/volumeM3, densityKgM3: mean(a.rho), pressurePa: mean(a.p), radialVelocityMs: mean(a.vr),
      tangentialSpeedMs: a.mass > 0 ? Math.sqrt(a.vt2/a.mass) : NaN, specificEnergyJkg: mean(a.u), kineticJ: a.kin, thermalJ: a.th
    }
  })
  return {centreM: centre, bins, outsideCount, outsideMassKg}
}

// ---------------------------------------------------------------------------------------------------------------
// 7. Shock location

export interface ShockMeasureOptions {
  /** `half-jump`: outer crossing of ρ0 + f·(peak − ρ0) by linear interpolation. `peak`: parabolic vertex of the density peak. */
  method?: 'half-jump' | 'peak'
  /** Fraction f of the jump. Default 0.5. */
  fraction?: number
  /** Smallest peak contrast ρpeak/ρ0 − 1 accepted as a shock. Default 0.5. */
  minContrast?: number
  /** Bins with fewer particles are ignored. Default 3. */
  minCount?: number
}

export interface ShockMeasurement {
  valid: boolean
  reason?: string
  method: 'half-jump' | 'peak'
  /** Measured front radius, m. NaN when invalid. */
  radiusM: number
  peakDensityKgM3: number
  peakRadiusM: number
  /** Peak density over ambient minus 1. */
  contrast: number
  /** Distance between the 10 % and 90 % outer crossings, m. NaN when either is not found. This is the smearing of the front. */
  widthM: number
}

/** Locate the shock on a shell profile from its SPH density against the ambient density. */
export function measureShock(profile: RadialProfile, ambientDensityKgM3: number, options: ShockMeasureOptions = {}): ShockMeasurement {
  if (!positive(ambientDensityKgM3)) throw new RangeError('ambientDensityKgM3 must be finite and > 0')
  const method = options.method ?? 'half-jump', fraction = options.fraction ?? .5, minContrast = options.minContrast ?? .5
  const minCount = options.minCount ?? 3
  if (method !== 'half-jump' && method !== 'peak') throw new RangeError(`unknown method ${method}`)
  if (!(fraction > 0 && fraction < 1)) throw new RangeError('fraction must lie in (0, 1)')
  const bins = profile.bins
  const ok = (i: number) => bins[i].count >= minCount && finite(bins[i].densityKgM3)
  let peak = -1
  for (let i = 0; i < bins.length; i++) if (ok(i) && (peak < 0 || bins[i].densityKgM3 > bins[peak].densityKgM3)) peak = i
  const none = (reason: string, extra: Partial<ShockMeasurement> = {}): ShockMeasurement => ({
    valid: false, reason, method, radiusM: NaN, peakDensityKgM3: NaN, peakRadiusM: NaN, contrast: NaN, widthM: NaN, ...extra
  })
  if (peak < 0) return none('no bin holds enough particles')
  const rho = bins[peak].densityKgM3, contrast = rho/ambientDensityKgM3 - 1
  const base = {peakDensityKgM3: rho, peakRadiusM: bins[peak].meanRadiusM, contrast}
  if (contrast < minContrast) return none('density peak is below the minimum contrast', base)
  // Outer crossing of ambient + f·(peak − ambient), walking outward from the peak.
  const cross = (f: number): number => {
    const level = ambientDensityKgM3 + f*(rho - ambientDensityKgM3)
    for (let i = peak; i + 1 < bins.length; i++) {
      if (!ok(i + 1)) continue
      const a = bins[i], b = bins[i + 1]
      if (b.densityKgM3 <= level) {
        const w = (a.densityKgM3 - level)/(a.densityKgM3 - b.densityKgM3)
        return a.meanRadiusM + w*(b.meanRadiusM - a.meanRadiusM)
      }
    }
    return NaN
  }
  const r10 = cross(.1), r90 = cross(.9), widthM = finite(r10) && finite(r90) ? r10 - r90 : NaN
  if (method === 'peak') {
    const l = peak - 1, r = peak + 1
    let radiusM = bins[peak].meanRadiusM
    if (l >= 0 && r < bins.length && ok(l) && ok(r)) {
      const x0 = bins[l].meanRadiusM, x1 = bins[peak].meanRadiusM, x2 = bins[r].meanRadiusM
      const y0 = bins[l].densityKgM3, y1 = rho, y2 = bins[r].densityKgM3
      const den = (x0 - x1)*(x0 - x2)*(x1 - x2)
      const a = (x2*(y1 - y0) + x1*(y0 - y2) + x0*(y2 - y1))/den
      const b = (x2*x2*(y0 - y1) + x1*x1*(y2 - y0) + x0*x0*(y1 - y2))/den
      const vertex = -b/(2*a)
      if (a < 0 && vertex > x0 && vertex < x2) radiusM = vertex
    }
    return {valid: true, method, radiusM, ...base, widthM}
  }
  const radiusM = cross(fraction)
  if (!finite(radiusM)) return none('front lies beyond the profile range', {...base, widthM})
  return {valid: true, method, radiusM, ...base, widthM}
}

// ---------------------------------------------------------------------------------------------------------------
// 8. Radius–time law and speed

export interface ShockLawFit {
  /** n in R = C t^n. Equals `fixedExponent` when one was given. */
  exponent: number
  /** C in m/s^n. */
  coefficient: number
  /** Root-mean-square of ln R − ln(C t^n). */
  rmsLogResidual: number
  points: number
  /** C/(E/ρ0)^(1/5) when the exponent is 2/5 and a problem was given: the measured ξ0. */
  xi0Estimate?: number
  /** Relative difference of `xi0Estimate` from the similarity ξ0. */
  xi0RelativeError?: number
}

/** Least-squares fit of ln R against ln t over the positive samples. `fixedExponent` fits only the coefficient. With a
 * `problem` and the Sedov exponent 2/5 the coefficient is converted to ξ0 and compared with the similarity value. Fewer
 * than two usable samples (or one when the exponent is fixed) give NaN fields. */
export function fitShockLaw(timesS: readonly number[], radiiM: readonly number[],
  options: {fixedExponent?: number; problem?: SedovProblem} = {}): ShockLawFit {
  if (timesS.length !== radiiM.length) throw new RangeError('times and radii must have the same length')
  const pts: [number, number][] = []
  for (let i = 0; i < timesS.length; i++) if (positive(timesS[i]) && positive(radiiM[i])) pts.push([Math.log(timesS[i]), Math.log(radiiM[i])])
  const fixed = options.fixedExponent
  const need = fixed === undefined ? 2 : 1
  const nan: ShockLawFit = {exponent: NaN, coefficient: NaN, rmsLogResidual: NaN, points: pts.length}
  if (pts.length < need) return nan
  const mx = pts.reduce((s, p) => s + p[0], 0)/pts.length, my = pts.reduce((s, p) => s + p[1], 0)/pts.length
  let exponent: number
  if (fixed !== undefined) {
    exponent = fixed
  } else {
    let num = 0, den = 0
    for (const [x, y] of pts) { num += (x - mx)*(y - my); den += (x - mx)*(x - mx) }
    if (!(den > 0)) return nan
    exponent = num/den
  }
  const lnC = my - exponent*mx
  const rms = Math.sqrt(pts.reduce((s, [x, y]) => s + (y - lnC - exponent*x)**2, 0)/pts.length)
  const fit: ShockLawFit = {exponent, coefficient: Math.exp(lnC), rmsLogResidual: rms, points: pts.length}
  if (options.problem && Math.abs(exponent - SEDOV_EXPONENT) < 1e-12) {
    checkProblem(options.problem)
    fit.xi0Estimate = fit.coefficient/Math.pow(options.problem.energyJ/options.problem.ambientDensityKgM3, 1/5)
    fit.xi0RelativeError = fit.xi0Estimate/sedovSimilarity(options.problem.gamma).xi0 - 1
  }
  return fit
}

/** Front speed by finite differences of a radius series: centred at interior samples, one-sided at the two ends. Needs two
 * or more strictly increasing times. */
export function shockSpeeds(timesS: readonly number[], radiiM: readonly number[]): number[] {
  const n = timesS.length
  if (n !== radiiM.length || n < 2) throw new RangeError('need matching series of at least two samples')
  for (let i = 1; i < n; i++) if (!(timesS[i] > timesS[i - 1])) throw new RangeError('times must be strictly increasing')
  return timesS.map((_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1)
    return (radiiM[b] - radiiM[a])/(timesS[b] - timesS[a])
  })
}

// ---------------------------------------------------------------------------------------------------------------
// 9. Profile error against the analytic solution

export interface FieldError {
  /** Σ w|a − b| / Σ w|b| over the bins in the window, weights w = shell volume. */
  relativeL1: number
  relativeL2: number
  /** Largest |a − b|/|b|. */
  maxRelative: number
  bins: number
}

export interface BlastProfileError {
  /** Window as fractions of the analytic front radius. */
  window: [number, number]
  density: FieldError
  pressure: FieldError
  velocity: FieldError
  specificEnergy: FieldError
}

export interface ProfileErrorOptions {
  /** Inner and outer edge of the comparison as fractions of the *analytic* front radius. Defaults 0.3 and 0.9: they skip the
   * hot core, where SPH carries wall-heating error, and the smeared front. */
  minFraction?: number
  maxFraction?: number
  /** Bins with fewer particles are skipped. Default 4. */
  minCount?: number
}

/** Compare shell means with the analytic profile evaluated at each bin's mass-weighted mean radius (accurate to the square
 * of the bin width). Errors are relative to the analytic value, weighted by shell volume. NaN fields when no bin qualifies. */
export function profileError(profile: RadialProfile, problem: SedovProblem, timeS: number, options: ProfileErrorOptions = {}): BlastProfileError {
  const lo = options.minFraction ?? .3, hi = options.maxFraction ?? .9, minCount = options.minCount ?? 4
  if (!(lo >= 0 && hi > lo)) throw new RangeError('window must satisfy 0 <= minFraction < maxFraction')
  const shock = sedovShock(problem, timeS)
  const used = profile.bins.filter(b => b.count >= minCount && b.meanRadiusM >= lo*shock.radiusM && b.meanRadiusM <= hi*shock.radiusM)
  const ref = sedovProfile(problem, timeS, used.map(b => b.meanRadiusM))
  const measure = (num: (b: RadialBin) => number, exact: Float64Array): FieldError => {
    let l1 = 0, l2 = 0, norm1 = 0, norm2 = 0, worst = 0
    used.forEach((b, i) => {
      const e = Math.abs(num(b) - exact[i]), w = b.volumeM3
      l1 += w*e
      l2 += w*e*e
      norm1 += w*Math.abs(exact[i])
      norm2 += w*exact[i]*exact[i]
      worst = Math.max(worst, exact[i] !== 0 ? e/Math.abs(exact[i]) : Infinity)
    })
    return used.length ? {relativeL1: l1/norm1, relativeL2: Math.sqrt(l2/norm2), maxRelative: worst, bins: used.length}
      : {relativeL1: NaN, relativeL2: NaN, maxRelative: NaN, bins: 0}
  }
  return {
    window: [lo, hi], density: measure(b => b.densityKgM3, ref.densityKgM3), pressure: measure(b => b.pressurePa, ref.pressurePa),
    velocity: measure(b => b.radialVelocityMs, ref.velocityMs), specificEnergy: measure(b => b.specificEnergyJkg, ref.specificEnergyJkg)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 10. Run and convergence

export interface BlastRunOptions {
  problem: SedovProblem
  /** Strictly increasing absolute sample times, s, all > the state time. */
  timesS: readonly number[]
  /** Largest hydro step, s. */
  maxStepS: number
  /** Radial bins of each sample. Default 40 bins up to `maxRadiusM`. */
  maxRadiusM: number
  binCount?: number
  /** Reference energies from `seedSedovBlast`. */
  reference: {depositedJ: number; initialTotalJ: number}
  shock?: ShockMeasureOptions
  window?: ProfileErrorOptions
  /** Total step budget. Default 200000. */
  maxSteps?: number
}

export interface BlastSample {
  timeS: number
  steps: number
  analytic: SedovShock
  shock: ShockMeasurement
  /** measured/analytic − 1, NaN when the measurement is invalid. */
  radiusRelativeError: number
  budget: EnergyBudget
  profile: RadialProfile
  error: BlastProfileError
}

export interface BlastRun {
  ok: boolean
  reason?: string
  samples: BlastSample[]
  /** Free fit of the measured radii, and the fit at the Sedov exponent. NaN until enough valid samples exist. */
  freeFit: ShockLawFit
  sedovFit: ShockLawFit
  /** Last state reached. */
  state: HydroState
}

/** Advance a copy of `initial` through the sample times with `stepHydro`, measuring each sample. A RangeError from the
 * hydro step or an exhausted step budget ends the run with `ok: false`; the earlier samples stay valid. */
export function runBlast(initial: HydroState, options: BlastRunOptions): BlastRun {
  checkProblem(options.problem)
  if (!positive(options.maxStepS) || !positive(options.maxRadiusM)) throw new RangeError('maxStepS and maxRadiusM must be finite and > 0')
  const times = options.timesS
  if (!times.length || !times.every((t, i) => positive(t) && t > initial.timeS && (i === 0 || t > times[i - 1]))) {
    throw new RangeError('timesS must be strictly increasing and later than the initial time')
  }
  const maxSteps = options.maxSteps ?? 200000
  let state = structuredClone(initial)
  const samples: BlastSample[] = []
  let reason: string | undefined, steps = 0
  const rho0 = options.problem.ambientDensityKgM3
  try {
    for (const until of times) {
      while (until - state.timeS > 1e-12*until) {
        if (steps >= maxSteps) throw new RangeError('step budget exhausted')
        state = stepHydro(state, Math.min(options.maxStepS, until - state.timeS))
        steps++
      }
      const report = inspectHydro(state)
      const profile = radialProfiles(state, {count: options.binCount ?? 40, maxRadiusM: options.maxRadiusM, fields: report.fields})
      const shock = measureShock(profile, rho0, options.shock)
      const analytic = sedovShock(options.problem, state.timeS)
      samples.push({
        timeS: state.timeS, steps: state.steps, analytic, shock, radiusRelativeError: shock.valid ? shock.radiusM/analytic.radiusM - 1 : NaN,
        budget: energyBudget(state, options.reference), profile, error: profileError(profile, options.problem, state.timeS, options.window)
      })
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    reason = error.message
  }
  const valid = samples.filter(s => s.shock.valid)
  const t = valid.map(s => s.timeS), r = valid.map(s => s.shock.radiusM)
  return {
    ok: reason === undefined, reason, samples, freeFit: fitShockLaw(t, r),
    sedovFit: fitShockLaw(t, r, {fixedExponent: SEDOV_EXPONENT, problem: options.problem}), state
  }
}

export interface ConvergenceLevel {
  /** Resolution, m (any length measure that scales with the particle spacing). */
  spacingM: number
  /** Non-negative error of one scalar against the analytic reference. */
  error: number
}

export interface ConvergenceReport {
  levels: ConvergenceLevel[]
  /** Observed order between successive levels, ln(e_i/e_{i+1})/ln(h_i/h_{i+1}). Null when it is undefined. */
  orders: (number | null)[]
  /** Least-squares order over all levels, NaN when undefined. */
  fittedOrder: number
  /** True when every error is below the previous (coarser) one. */
  monotone: boolean
  /** True only with at least three levels, strictly decreasing spacing, positive errors and a monotone decrease. These are
   * preconditions for quoting an order, not evidence that the levels lie in the asymptotic range. */
  reliable: boolean
  reasons: string[]
}

/** Observed order of accuracy from errors at several resolutions, coarse to fine. Makes no claim beyond the data: an order
 * from fewer than three levels or a non-monotone sequence is marked `reliable: false` with the reason. */
export function convergenceReport(levels: readonly ConvergenceLevel[]): ConvergenceReport {
  for (const l of levels) if (!positive(l.spacingM) || !(l.error >= 0) || !finite(l.error)) throw new RangeError('levels need spacing > 0 and a finite error >= 0')
  const reasons: string[] = []
  const orders = levels.map((l, i) => {
    if (i === 0) return null
    const p = levels[i - 1]
    return p.error > 0 && l.error > 0 && p.spacingM !== l.spacingM ? Math.log(p.error/l.error)/Math.log(p.spacingM/l.spacingM) : null
  })
  const monotone = levels.every((l, i) => i === 0 || l.error < levels[i - 1].error)
  const refining = levels.every((l, i) => i === 0 || l.spacingM < levels[i - 1].spacingM)
  if (levels.length < 3) reasons.push('fewer than three levels')
  if (!refining) reasons.push('spacing does not decrease')
  if (!monotone) reasons.push('error does not decrease monotonically')
  if (levels.some(l => l.error <= 0)) reasons.push('a level has zero error')
  return {
    levels: levels.map(l => ({...l})), orders, fittedOrder: fitOrder(levels.map(l => l.spacingM), levels.map(l => l.error)), monotone,
    reliable: reasons.length === 0, reasons
  }
}

/** Richardson estimate of the limit of a scalar from three solutions with a constant refinement ratio r > 1 (coarse,
 * medium, fine). Order p = ln((f1 − f2)/(f2 − f3))/ln r, limit f3 + (f3 − f2)/(r^p − 1). NaN fields unless the differences
 * have the same sign (monotone convergence) and are nonzero. */
export function richardsonEstimate(coarse: number, medium: number, fine: number, ratio: number): {order: number; limit: number; converging: boolean} {
  if (![coarse, medium, fine].every(finite) || !(ratio > 1) || !finite(ratio)) throw new RangeError('three finite values and a ratio > 1 are required')
  const d1 = coarse - medium, d2 = medium - fine
  if (!(d1*d2 > 0)) return {order: NaN, limit: NaN, converging: false}
  const order = Math.log(d1/d2)/Math.log(ratio)
  const rp = Math.pow(ratio, order)
  return {order, limit: rp > 1 ? fine + (fine - medium)/(rp - 1) : NaN, converging: order > 0}
}

export interface BlastStudyOptions extends Omit<SedovSeedOptions, 'spacingM'> {
  /** Lattice spacings, coarse to fine, m. */
  spacingsM: readonly number[]
  /** Sample time, s, the same for every level. */
  timeS: number
  maxStepS: number
  maxRadiusM: number
  maxSteps?: number
  shock?: ShockMeasureOptions
}

export interface BlastStudyRow {
  spacingM: number
  particles: number
  steps: number
  ok: boolean
  reason?: string
  /** |measured R/analytic R − 1| and the relative L1 density error in the window, NaN when the level failed. */
  radiusError: number
  densityError: number
  kineticOverDeposited: number
  relativeEnergyDrift: number
}

export interface BlastStudy {
  rows: BlastStudyRow[]
  radius: ConvergenceReport
  density: ConvergenceReport
}

/** Run the same blast at several spacings to one time and report how the shock-radius and density-profile errors fall.
 * The core radius is `depositionRadiusM` (m) at every level when given, otherwise 2.5 spacings, which changes the initial
 * condition with the level and is then not a pure resolution study. A failed level stops the study. */
export function blastConvergenceStudy(options: BlastStudyOptions): BlastStudy {
  const problem: SedovProblem = {
    gamma: options.gamma, energyJ: options.energyJ, ambientDensityKgM3: options.ambientDensityKgM3, ambientPressurePa: options.ambientPressurePa
  }
  const rows: BlastStudyRow[] = []
  for (const spacingM of options.spacingsM) {
    const seed = seedSedovBlast({...options, spacingM})
    const run = runBlast(seed.state, {
      problem, timesS: [options.timeS], maxStepS: options.maxStepS, maxRadiusM: options.maxRadiusM, reference: seed, maxSteps: options.maxSteps,
      shock: options.shock
    })
    const s = run.samples[0]
    rows.push({
      spacingM, particles: seed.particleCount, steps: s ? s.steps : 0, ok: run.ok && !!s, reason: run.reason,
      radiusError: s ? Math.abs(s.radiusRelativeError) : NaN, densityError: s ? s.error.density.relativeL1 : NaN,
      kineticOverDeposited: s ? s.budget.kineticOverDeposited : NaN, relativeEnergyDrift: s ? s.budget.relativeDrift : NaN
    })
    if (!run.ok) break
  }
  const good = rows.filter(r => r.ok && finite(r.radiusError) && finite(r.densityError))
  return {
    rows, radius: convergenceReport(good.map(r => ({spacingM: r.spacingM, error: r.radiusError}))),
    density: convergenceReport(good.map(r => ({spacingM: r.spacingM, error: r.densityError})))
  }
}
