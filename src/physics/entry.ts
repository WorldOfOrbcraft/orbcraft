// Atmospheric entry, fragmentation and airburst of an impactor (0.49, docs/guides/world.md#physics-entry). SI units,
// altitudes in metres above the surface, entry angles in degrees above the horizontal.
//
// Two models of the same physics, so a host can pick the cost it needs and check one against the other.
//
// 1. `atmosphericEntry`: the closed-form pancake model of the Earth Impact Effects Program (Collins, Melosh & Marcus
//    2005, "Earth Impact Effects Program", Meteoritics & Planetary Science 40, 817; equation numbers below are theirs).
//    Straight-line path at the entry angle θ, exponential atmosphere ρ(z) = ρ₀ e^(−z/H) (eq. 5; Earth ρ₀ = 1 kg/m³,
//    H = 8 km), drag coefficient C_D = 2, no ablation and no gravity. While intact the body slows as
//    v(z) = v₀ exp(−3ρ(z) C_D H / (4ρᵢ L₀ sin θ)) (eq. 8). It breaks when the stagnation pressure ρ(z)v² reaches its
//    strength Yᵢ, by default log₁₀ Yᵢ = 2.107 + 0.0624 √ρᵢ (eq. 9, fit over 1000–8000 kg/m³), at the altitude of
//    eqs. 11–12 (an approximation to the transcendental eq. 10; Iƒ ≥ 1 means it reaches the ground intact). The swarm
//    then spreads as a pancake, L(z) = L₀ √(1 + (2H/l)² (e^((z*−z)/2H) − 1)²) with l = L₀ sin θ √(ρᵢ / (C_D ρ(z*)))
//    (eqs. 15–16; Chyba, Thomas & Zahnle 1993, Nature 361, 40), and bursts where L reaches the pancake factor
//    ƒ_p = 7 times L₀ (eq. 18). The swarm's speed follows eq. 17, with the integral of eqs. 19–20 in closed form.
//
// 2. `entryTrajectory`: the same equations integrated in time, with what the closed form leaves out: ablation,
//    gravity, curvature of the planet, any density profile, and an energy deposition curve. The single-body equations
//    of meteor physics (Passey & Melosh 1980, Icarus 42, 211; Hills & Goda 1993, AJ 105, 1114):
//      dv/dt = −C_D ρ A v² / (2m) + g sin θ,     dm/dt = −C_H ρ A v³ / (2Q),
//      dθ/dt = g cos θ / v − v cos θ / (R + z),  dz/dt = −v sin θ,
//    A = πr². After breakup (ρv² ≥ Y) the radius grows as the pancake of Collins et al. eq. 13,
//    d²L/dt² = C_D ρ v² / (ρᵢ L), until L = ƒ_p L₀; then the swarm keeps that cross-section. Explicit RK4 in time with
//    the step set by an altitude increment (default 25 m along the path, at most 5 m of radius growth); the step that
//    crosses the breakup pressure is cut at the crossing. `errorEstimate` repeats the run at twice the step and
//    reports the Richardson difference of the burst altitude and deposited energy (fourth order: |q_h − q_2h| / 15).
//    The burst altitude is the altitude of peak energy deposition dE/dz (the usual definition for bolides: Popova et
//    al. 2013, Science 342, 1069).
//
// Layers: the drag, ablation and pancake equations are physics; the strength fit, C_D, ƒ_p, C_H and Q are authored
// defaults. C_H = 0.1 and Q = 8 MJ/kg are of the order used for stony bodies (Chyba et al. 1993; Hills & Goda 1993);
// ablation matters only for bodies below about 10 m. Limits: one strength (no cascade of breakups), a single swarm (no
// fragment mass distribution, so no strewn field or crater field), no lift, an isothermal atmosphere unless `density`
// is given, and no ionization or radiation of the wake. Collins et al. apply the closed form to bodies below 1 km;
// larger bodies lose little to the air.

/** Isothermal exponential atmosphere. */
export interface EntryAtmosphere {
  /** Density at the surface, kg/m³. */
  readonly surfaceDensityKgM3: number
  /** Scale height, m. */
  readonly scaleHeightM: number
}

/** Earth in the Earth Impact Effects Program: ρ₀ = 1 kg/m³, H = 8 km (Collins et al. 2005 eq. 5). */
export const EARTH_ENTRY_ATMOSPHERE: EntryAtmosphere = Object.freeze({surfaceDensityKgM3: 1, scaleHeightM: 8000})
/** Mars, for the same isothermal form: ρ₀ ≈ 0.020 kg/m³, H ≈ 11.1 km (NASA Mars fact sheet, Williams 2020). */
export const MARS_ENTRY_ATMOSPHERE: EntryAtmosphere = Object.freeze({surfaceDensityKgM3: .02, scaleHeightM: 11100})

/** Kinetic energy of one kiloton of TNT, J (the defined 4.184 × 10¹² J). */
export const KILOTON_TNT_J = 4.184e12

export interface EntryImpactor {
  /** Diameter at the top of the atmosphere, m. */
  diameterM: number
  /** Bulk density, kg/m³. */
  densityKgM3: number
  /** Speed at the top of the atmosphere, m/s. */
  speedMs: number
  /** Entry angle above the horizontal, degrees (0, 90]. */
  angleDeg: number
  /** Strength against the stagnation pressure, Pa. Default `impactorStrengthPa(densityKgM3)` (Collins et al. eq. 9). */
  strengthPa?: number
}

export interface EntryOptions {
  /** Default `EARTH_ENTRY_ATMOSPHERE`. */
  atmosphere?: EntryAtmosphere
  /** Default 2 (Collins et al. 2005). */
  dragCoefficient?: number
  /** Swarm diameter over the starting diameter at the burst. Default 7 (Collins et al. 2005). */
  pancakeFactor?: number
  /** Surface gravity for the terminal speed, m/s². Default 9.81. */
  gravityMs2?: number
}

export type EntryOutcome = 'intact' | 'airburst' | 'fragmented-impact'

export interface AtmosphericEntry {
  outcome: EntryOutcome
  massKg: number
  /** Kinetic energy at the top of the atmosphere, J. */
  energyJ: number
  strengthPa: number
  /** Iƒ of Collins et al. eq. 12; breakup needs Iƒ < 1. */
  strengthParameter: number
  /** Breakup altitude z*, m; null when the body lands intact. */
  breakupAltitudeM: number | null
  /** Speed at breakup, m/s; null when intact. */
  breakupSpeedMs: number | null
  /** Dispersion length l of eq. 16, m; null when intact. */
  dispersionLengthM: number | null
  /** Altitude where the swarm reaches the pancake factor (eq. 18), m. Negative when that would be below ground; null when intact. */
  burstAltitudeM: number | null
  /** Swarm speed at the burst altitude (airburst only), m/s. */
  burstSpeedMs: number | null
  /** Speed of what reaches the ground, m/s (the larger of the swarm speed and the terminal speed of a body half the
   * starting diameter, as Collins et al.); 0 is never returned. */
  groundSpeedMs: number
  /** Swarm diameter at the ground, m (the starting diameter when intact). */
  groundDiameterM: number
  /** Kinetic energy that reaches the ground, J (EIEP's impact energy for craters; for an airburst, the residual swarm). */
  groundEnergyJ: number
  /** Energy of the blast: the whole entry energy for an airburst (EIEP), `groundEnergyJ` otherwise, J. */
  blastEnergyJ: number
  /** Energy lost to the air above the burst or the ground, J. */
  depositedJ: number
}

/** Collins et al. 2005 eq. 9: log₁₀ Y = 2.107 + 0.0624 √ρ (Pa, kg/m³), fit over 1000–8000 kg/m³. */
export function impactorStrengthPa(densityKgM3: number): number {
  if (!(densityKgM3 > 0 && Number.isFinite(densityKgM3))) throw new RangeError('Impactor strength needs a positive density')
  return 10 ** (2.107 + .0624 * Math.sqrt(densityKgM3))
}

function checkImpactor(i: EntryImpactor) {
  if (![i.diameterM, i.densityKgM3, i.speedMs, i.angleDeg].every(Number.isFinite) || !(i.diameterM > 0 && i.densityKgM3 > 0 && i.speedMs > 0 && i.angleDeg > 0 && i.angleDeg <= 90) ||
      !(i.strengthPa === undefined || i.strengthPa > 0 && Number.isFinite(i.strengthPa)))
    throw new RangeError('Entry needs a positive diameter, density, speed and strength and an angle in (0, 90] degrees')
}

/**
 * Atmospheric entry by the closed-form pancake model of the Earth Impact Effects Program (Collins et al. 2005,
 * eqs. 5–20; see the module notes). Microseconds per call.
 */
export function atmosphericEntry(impactor: EntryImpactor, options: EntryOptions = {}): AtmosphericEntry {
  checkImpactor(impactor)
  const {surfaceDensityKgM3: rho0, scaleHeightM: H} = options.atmosphere ?? EARTH_ENTRY_ATMOSPHERE
  const CD = options.dragCoefficient ?? 2, fp = options.pancakeFactor ?? 7, g = options.gravityMs2 ?? 9.81
  if (![rho0, H, CD, fp, g].every(Number.isFinite) || !(rho0 >= 0 && H > 0 && CD > 0 && fp > 1 && g > 0))
    throw new RangeError('Entry needs a non-negative surface density, positive scale height, drag and gravity, and a pancake factor above 1')
  const {diameterM: L0, densityKgM3: rhoi, speedMs: v0} = impactor
  const sin = Math.sin(impactor.angleDeg * Math.PI / 180), Y = impactor.strengthPa ?? impactorStrengthPa(rhoi)
  const mass = rhoi * Math.PI / 6 * L0 ** 3, energy = .5 * mass * v0 * v0
  const rho = (z: number) => rho0 * Math.exp(-z / H)
  /** Terminal speed of a body of diameter L at the ground, where drag (eq. 6) equals its weight. */
  const terminal = (L: number) => rho0 > 0 ? Math.sqrt(4 * rhoi * L * g / (3 * CD * rho0)) : 0
  const intactSpeed = (z: number) => v0 * Math.exp(-3 * rho(z) * CD * H / (4 * rhoi * L0 * sin))
  const If = rho0 > 0 ? 4.07 * CD * H * Y / (rhoi * L0 * v0 * v0 * sin) : Infinity
  const zStar = If < 1 ? -H * (Math.log(Y / (rho0 * v0 * v0)) + 1.308 - .314 * If - 1.303 * Math.sqrt(1 - If)) : -Infinity
  const intact = (): AtmosphericEntry => {
    const vg = Math.max(intactSpeed(0), Math.min(v0, terminal(L0))), ground = .5 * mass * vg * vg
    return {outcome: 'intact', massKg: mass, energyJ: energy, strengthPa: Y, strengthParameter: If, breakupAltitudeM: null, breakupSpeedMs: null,
      dispersionLengthM: null, burstAltitudeM: null, burstSpeedMs: null, groundSpeedMs: vg, groundDiameterM: L0, groundEnergyJ: ground,
      blastEnergyJ: ground, depositedJ: energy - ground}
  }
  // Iƒ ≥ 1, or a breakup altitude at or below the ground: the body lands whole.
  if (!(zStar > 0)) return intact()
  const vStar = intactSpeed(zStar), rhoStar = rho(zStar)
  const l = L0 * sin * Math.sqrt(rhoi / (CD * rhoStar)), beta = 2 * H / l
  const alpha = Math.sqrt(fp * fp - 1), zb = zStar - 2 * H * Math.log(1 + alpha / beta)
  // ∫ e^((z*−z)/H) L² dz from z to z* = 2H L₀² [w²/2 + w + β²(w⁴/4 + w³/3)], w = e^((z*−z)/2H) − 1 (eqs. 19–20).
  const integral = (z: number) => {
    const w = Math.expm1((zStar - z) / (2 * H))
    return 2 * H * L0 * L0 * (w * w / 2 + w + beta * beta * (w ** 4 / 4 + w ** 3 / 3))
  }
  const swarmSpeed = (z: number) => vStar * Math.exp(-.75 * CD * rhoStar / (rhoi * L0 ** 3 * sin) * integral(z))
  const base = {massKg: mass, energyJ: energy, strengthPa: Y, strengthParameter: If, breakupAltitudeM: zStar, breakupSpeedMs: vStar,
    dispersionLengthM: l, burstAltitudeM: zb}
  if (zb > 0) {
    // Below the burst the swarm keeps the cross-section of ƒ_p L₀ (drag ƒ_p² times the intact body's, eq. 6).
    const vb = swarmSpeed(zb), swarm = vb * Math.exp(-3 * CD * fp * fp * H * rho0 * -Math.expm1(-zb / H) / (4 * rhoi * L0 * sin))
    const vg = Math.min(vb, Math.max(swarm, terminal(L0 / 2))), ground = .5 * mass * vg * vg
    return {...base, outcome: 'airburst', burstSpeedMs: vb, groundSpeedMs: vg, groundDiameterM: fp * L0,
      groundEnergyJ: ground, blastEnergyJ: energy, depositedJ: energy - .5 * mass * vb * vb}
  }
  const vg = Math.max(swarmSpeed(0), Math.min(vStar, terminal(L0 / 2))), Lg = L0 * Math.sqrt(1 + beta * beta * Math.expm1(zStar / (2 * H)) ** 2)
  const ground = .5 * mass * vg * vg
  return {...base, outcome: 'fragmented-impact', burstSpeedMs: null, groundSpeedMs: vg, groundDiameterM: Lg, groundEnergyJ: ground,
    blastEnergyJ: ground, depositedJ: energy - ground}
}

// ---- Numerical trajectory ------------------------------------------------------------------------------------------------

export interface TrajectoryOptions extends EntryOptions {
  /** Density at altitude z (m), kg/m³; overrides `atmosphere`. Must fall to near 0 at `topAltitudeM`. */
  density?: (altitudeM: number) => number
  /** Starting altitude, m. Default 12 scale heights (96 km on Earth). */
  topAltitudeM?: number
  /** Radius of the planet for the curvature terms, m. Default 6 371 000; Infinity for a flat planet. */
  planetRadiusM?: number
  /** Heat-transfer coefficient C_H of ablation. Default 0.1 (authored, Chyba et al. 1993 order); 0 turns ablation off. */
  heatTransferCoefficient?: number
  /** Heat of ablation Q, J/kg. Default 8 × 10⁶ (authored). */
  heatOfAblationJKg?: number
  /** Gravity along the path; default true. False reproduces the straight path of the closed form. */
  gravity?: boolean
  /** Path length per RK4 step, m. Default 25. */
  stepM?: number
  /** Altitude bin of the deposition curve, m. Default 500. */
  binM?: number
  /** Also run at twice the step and report the Richardson difference. Default false. */
  errorEstimate?: boolean
}

export interface TrajectorySample {
  seconds: number
  altitudeM: number
  /** Ground range from the entry point, m. */
  rangeM: number
  speedMs: number
  massKg: number
  /** Swarm or body diameter, m. */
  diameterM: number
  /** Path angle below the horizontal, degrees. */
  angleDeg: number
}

export interface EntryTrajectory {
  outcome: EntryOutcome
  /** Samples at every step (about one per `stepM` of path). */
  samples: TrajectorySample[]
  /** Breakup altitude, m (null when it never fragments). */
  breakupAltitudeM: number | null
  /** Altitude where the swarm reached the pancake factor, m (null when it did not above the ground): the burst of the
   * closed form. The outcome is 'airburst' when this is not null. */
  burstAltitudeM: number | null
  /** Altitude of peak energy deposition, m (the airburst altitude when above the ground). */
  peakDepositionAltitudeM: number
  /** Peak energy deposition, J/m of altitude. */
  peakDepositionJm: number
  /** Energy deposited per altitude bin (bin i spans [i·binM, (i+1)·binM)), J. */
  deposition: Float64Array
  binM: number
  energyJ: number
  /** Energy lost to the air before the ground, J (kinetic energy lost, plus the work of gravity). */
  depositedJ: number
  /** What reaches the ground (null when nothing does before the speed falls below 1 % of the start or the mass to 10⁻⁶). */
  ground: {speedMs: number, massKg: number, diameterM: number, energyJ: number, angleDeg: number, rangeM: number} | null
  steps: number
  /** With `errorEstimate`: Richardson estimates (|q_h − q_2h| / 15) of the error in the burst altitude (null without a
   * burst in both runs), the peak deposition altitude (m) and the deposited energy (J). */
  error?: {burstAltitudeM: number | null, peakAltitudeM: number, depositedJ: number}
}

/**
 * Integrates one entry in time (see the module notes): ablation, gravity, curvature and pancake spreading by RK4.
 * About 4000 steps for a 96 km entry at 25 m per step.
 */
export function entryTrajectory(impactor: EntryImpactor, options: TrajectoryOptions = {}): EntryTrajectory {
  const run = integrate(impactor, options, options.stepM ?? 25)
  if (!options.errorEstimate) return run
  const coarse = integrate(impactor, options, 2 * (options.stepM ?? 25))
  const burst = run.burstAltitudeM !== null && coarse.burstAltitudeM !== null ? Math.abs(run.burstAltitudeM - coarse.burstAltitudeM) / 15 : null
  return {...run, error: {burstAltitudeM: burst, peakAltitudeM: Math.abs(run.peakDepositionAltitudeM - coarse.peakDepositionAltitudeM) / 15,
    depositedJ: Math.abs(run.depositedJ - coarse.depositedJ) / 15}}
}

function integrate(impactor: EntryImpactor, options: TrajectoryOptions, stepM: number): EntryTrajectory {
  checkImpactor(impactor)
  const atmosphere = options.atmosphere ?? EARTH_ENTRY_ATMOSPHERE
  const H = atmosphere.scaleHeightM, rho0 = atmosphere.surfaceDensityKgM3
  const density = options.density ?? ((z: number) => rho0 * Math.exp(-z / H))
  const CD = options.dragCoefficient ?? 2, fp = options.pancakeFactor ?? 7, g0 = options.gravityMs2 ?? 9.81
  const Rp = options.planetRadiusM ?? 6371000, CH = options.heatTransferCoefficient ?? .1, Q = options.heatOfAblationJKg ?? 8e6
  const top = options.topAltitudeM ?? 12 * H, binM = options.binM ?? 500, withGravity = options.gravity ?? true
  if (![CD, fp, g0, CH, Q, top, binM, stepM].every(Number.isFinite) || !(CD > 0 && fp > 1 && g0 >= 0 && CH >= 0 && Q > 0 && top > 0 && binM > 0 && stepM > 0) || !(Rp > 0))
    throw new RangeError('Entry trajectory needs positive drag, step, bin, top altitude, planet radius and heat of ablation, a pancake factor above 1 and non-negative gravity and C_H')
  const rhoi = impactor.densityKgM3, L0 = impactor.diameterM, Y = impactor.strengthPa ?? impactorStrengthPa(rhoi)
  const m0 = rhoi * Math.PI / 6 * L0 ** 3, v0 = impactor.speedMs, E0 = .5 * m0 * v0 * v0
  const curved = Number.isFinite(Rp)
  // State: v, m, θ, z, x, L, dL/dt. Before breakup L follows the mass (a sphere ablating); after it, the pancake.
  type State = [number, number, number, number, number, number, number]
  let broken = false
  const gravityAt = (z: number) => withGravity ? curved ? g0 * (Rp / (Rp + z)) ** 2 : g0 : 0
  const rate = (s: State, out: number[]) => {
    const [v, m, th, z, , L, Ld] = s
    const rho = Math.max(0, density(Math.max(z, 0))), A = Math.PI * L * L / 4, sin = Math.sin(th), cos = Math.cos(th), g = gravityAt(z)
    out[0] = -CD * rho * A * v * v / (2 * m) + g * sin
    out[1] = CH > 0 ? -CH * rho * A * v ** 3 / (2 * Q) : 0
    out[2] = (withGravity ? g * cos / v : 0) - (curved ? v * cos / (Rp + z) : 0)
    out[3] = -v * sin
    out[4] = curved ? v * cos * Rp / (Rp + z) : v * cos
    if (broken && L < fp * L0) {out[5] = Ld; out[6] = CD * rho * v * v / (rhoi * L)}
    else {out[5] = broken ? 0 : (CH > 0 ? out[1] * L / (3 * m) : 0); out[6] = 0}
  }
  const k1: number[] = [], k2: number[] = [], k3: number[] = [], k4: number[] = []
  const tmp = new Array(7) as unknown as State
  const rk4 = (s: State, dt: number): State => {
    rate(s, k1)
    for (let i = 0; i < 7; i++) tmp[i] = s[i] + .5 * dt * k1[i]
    rate(tmp, k2)
    for (let i = 0; i < 7; i++) tmp[i] = s[i] + .5 * dt * k2[i]
    rate(tmp, k3)
    for (let i = 0; i < 7; i++) tmp[i] = s[i] + dt * k3[i]
    rate(tmp, k4)
    const next = s.slice() as State
    for (let i = 0; i < 7; i++) next[i] = s[i] + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])
    return next
  }
  let s: State = [v0, m0, impactor.angleDeg * Math.PI / 180, top, 0, L0, 0], t = 0, steps = 0
  const bins = new Float64Array(Math.ceil(top / binM) + 1), samples: TrajectorySample[] = []
  const sample = (st: State) => samples.push({seconds: t, altitudeM: st[3], rangeM: st[4], speedMs: st[0], massKg: st[1], diameterM: st[5], angleDeg: st[2] * 180 / Math.PI})
  sample(s)
  let breakupAltitude: number | null = null, burstAltitude: number | null = null, ground: EntryTrajectory['ground'] = null
  const energyOf = (st: State) => .5 * st[1] * st[0] * st[0]
  const deposit = (a: State, b: State) => {
    // Kinetic energy lost plus the work gravity did over the step, spread evenly over the altitudes the step crossed.
    const g = gravityAt(.5 * (a[3] + b[3])), dE = energyOf(a) - energyOf(b) + .5 * (a[1] + b[1]) * g * (a[3] - b[3])
    const lo = Math.max(0, Math.min(a[3], b[3])), hi = Math.max(a[3], b[3])
    if (!(hi > lo)) {bins[Math.min(bins.length - 1, Math.max(0, Math.floor(lo / binM)))] += dE; return}
    for (let i = Math.floor(lo / binM); i <= Math.min(bins.length - 1, Math.floor(hi / binM)); i++) {
      const overlap = Math.min(hi, (i + 1) * binM) - Math.max(lo, i * binM)
      if (overlap > 0) bins[i] += dE * overlap / (hi - lo)
    }
  }
  const maxSteps = 2e6
  while (steps < maxSteps) {
    const [v, m, , z] = s
    if (!(v > .01 * v0) || !(m > 1e-6 * m0)) break
    // Step: `stepM` of path, and at most a twentieth of the current swarm diameter of spreading.
    let dt = stepM / v
    if (broken && s[6] > 0) dt = Math.min(dt, .05 * s[5] / s[6])
    let next = rk4(s, dt)
    if (!broken && density(Math.max(next[3], 0)) * next[0] ** 2 >= Y) {
      // Cut the step where the stagnation pressure reaches the strength (bisection on the step fraction).
      let lo = 0, hi = 1
      for (let i = 0; i < 40; i++) {
        const mid = .5 * (lo + hi), trial = rk4(s, dt * mid)
        if (density(Math.max(trial[3], 0)) * trial[0] ** 2 >= Y) hi = mid; else lo = mid
      }
      next = rk4(s, dt * hi)
      dt *= hi
      broken = true
      breakupAltitude = next[3]
    }
    if (next[3] <= 0) {
      // Land: cut the step at z = 0 by the linear fraction of the altitude drop (one more step at that fraction).
      const f = z / (z - next[3])
      next = rk4(s, dt * f)
      next[3] = 0
      deposit(s, next)
      t += dt * f; steps++
      s = next
      sample(s)
      const e = energyOf(s)
      ground = {speedMs: s[0], massKg: s[1], diameterM: s[5], energyJ: e, angleDeg: s[2] * 180 / Math.PI, rangeM: s[4]}
      break
    }
    deposit(s, next)
    t += dt; steps++
    if (broken && burstAltitude === null && next[5] >= fp * L0) {
      // Altitude where the diameter reached ƒ_p L₀, interpolated within the step.
      const f = (fp * L0 - s[5]) / (next[5] - s[5])
      burstAltitude = s[3] + f * (next[3] - s[3])
    }
    s = next
    sample(s)
    if (s[3] > top + 1 && s[2] < 0) break
  }
  let peak = 0, peakAt = 0
  for (let i = 0; i < bins.length; i++) if (bins[i] > peak) {peak = bins[i]; peakAt = i}
  // Peak of the parabola through the largest bin and its neighbours (bin centres), so the altitude is not stepped by binM.
  const left = bins[peakAt - 1] ?? 0, right = bins[peakAt + 1] ?? 0, curve = left - 2 * peak + right
  const shift = peakAt > 0 && curve < 0 ? Math.max(-.5, Math.min(.5, .5 * (left - right) / curve)) : 0
  const peakAltitude = Math.max(0, (peakAt + .5 + shift) * binM)
  const deposited = bins.reduce((a, b) => a + b, 0)
  const outcome: EntryOutcome = breakupAltitude === null ? 'intact' : burstAltitude === null ? 'fragmented-impact' : 'airburst'
  return {outcome, samples, breakupAltitudeM: breakupAltitude, burstAltitudeM: burstAltitude, peakDepositionAltitudeM: peakAltitude,
    peakDepositionJm: peak / binM, deposition: bins, binM, energyJ: E0, depositedJ: deposited, ground, steps}
}
