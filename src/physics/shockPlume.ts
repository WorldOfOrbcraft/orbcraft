// Glow of the shock-heated plume of an impact (0.32; Doomsday library needs of the 0.31 round, §2). SI units.
//
// `fireballs()` of orbcraft/simulation lights only the surfaces a fracture front exposes, which crust over in minutes.
// In the first minutes of a large impact the brightest source is the material the shock itself heats: vapor and melt
// spray thrown up from the contact. This module follows that plume as one uniform, grey, energy-conserving body.
//
// Shock heating. Behind a shock that starts from rest the specific internal energy rises by u_p²/2, where u_p is the
// particle velocity (Rankine–Hugoniot energy jump; Melosh 1989, "Impact cratering: a geologic process", ch. 3). Two
// bodies of like material meet at u_p = v/2, so the material at the contact gets e₀ = v²/8. The plume is taken to hold
// a share s of the impact energy E at that specific energy: mass M = s E / e₀ = 4 s μ, with μ = 2E/v² the reduced mass.
// It starts as a hemisphere of the impactor's radius R₀ = (3μ / 4πρ)^(1/3) and its edge expands at u = k v (k = 1/2:
// the particle velocity), rising ballistically under surface gravity g until it stalls at R₀ + u²/2g; lateral spreading
// over the planet is not modelled, so the radius is then held.
//
// Phases. With heat capacity c, condensation temperature T_c and latent heat of vaporization L, a specific enthalpy H
// above c T_c + L is superheated vapor at T_c + (H − c T_c − L)/c; between c T_c and c T_c + L the plume sits on the
// condensation plateau at T_c with vapor fraction (H − c T_c)/L; below it, condensed spray at H/c.
//
// Radiation. The dome radiates from 2πR² as a grey body of emissivity ε(1 − e^(−τ)), τ = 3M / (4π ρ_d r_d R²) the optical
// depth of the plume's mass as droplets of radius r_d (spherules of 0.1–1 mm: Johnson & Melosh 2012, "Formation of
// spherules in impact produced vapor plumes", Icarus 217, 416), and only radiation removes enthalpy: dH/dt = −L_rad/M.
//
// Layers: the Hugoniot energy jump and the radiation law are physics; the share s, the expansion factor k, T_c, L and
// r_d are authored defaults of the right order (silicate vaporization energies of about 10⁷ J/kg: Melosh 2007, MAPS
// 42, 2079, for SiO₂; Kraus et al. 2012, JGR 117, E09009), not fits. Limits: no expansion work, dissociation or
// ionization (above about 10⁴ K the temperature is an upper bound), no atmosphere, a single uniform temperature, and
// no fallback of the plume. Collins, Melosh & Marcus 2005 (MAPS 40, 817) model fireballs only above 15 km/s, where
// vapor dominates; below that the plume here starts partly condensed (`vaporFraction` < 1) and its light is the
// condensation-plateau glow of hot spray. Use it for display; it is not a hydrocode result.
import {STEFAN_BOLTZMANN} from './contract'

export interface PlumeMaterial {
  /** J/(kg K), vapor and condensate alike. */
  readonly heatCapacity: number
  /** Condensation plateau, K. */
  readonly condensationK: number
  /** Latent heat of vaporization, J/kg. */
  readonly latentHeat: number
  /** Condensate droplet radius, m. */
  readonly dropletRadiusM: number
  /** Condensate density, kg/m³. */
  readonly dropletDensityKgM3: number
  /** 0 to 1. */
  readonly emissivity: number
}

/** Silicate plume defaults: basalt heat capacity and emissivity (`BASALT_COOLING`), authored T_c, L and droplet size. */
export const SILICATE_PLUME: PlumeMaterial = Object.freeze({
  heatCapacity: 1200, condensationK: 2500, latentHeat: 1.3e7, dropletRadiusM: 1e-4, dropletDensityKgM3: 3000, emissivity: .95,
})

export interface ShockPlumeImpact {
  /** Kinetic energy of the relative motion at contact, J (`OrbitalImpact.energy` in SI). */
  energyJ: number
  /** Relative speed at contact, m/s. */
  speedMs: number
  /** Impactor density for the starting radius, kg/m³. Default 3000. */
  densityKgM3?: number
  /** Share of the impact energy in the plume's internal energy at the start, 0 to 1. Default 0.1 (authored). */
  share?: number
  /** Edge expansion speed over the impact speed. Default 0.5 (the particle velocity of like materials). */
  expansion?: number
  /** Surface gravity of the struck body, m/s²; 0 (default) expands freely. */
  gravityMs2?: number
  /** Default `SILICATE_PLUME`. */
  material?: Partial<PlumeMaterial>
}

export type PlumePhase = 'vapor' | 'condensing' | 'condensed'

export interface PlumeState {
  seconds: number
  /** Radius of the dome, m. */
  radiusM: number
  /** Radius of the sphere with the dome's emitting area 2πR², R/√2: the `radius` of a point light (m). */
  lightRadiusM: number
  /** Height of the dome's centroid above the contact along the outward normal, 3R/8 (m). */
  centroidM: number
  temperatureK: number
  /** Grey emissivity ε(1 − e^(−τ)). */
  emissivity: number
  opticalDepth: number
  /** Radiated power, W. */
  luminosityW: number
  /** Vapor mass fraction, 0 to 1. */
  vaporFraction: number
  phase: PlumePhase
}

export interface ShockPlume {
  /** State at t seconds after contact (clamped to the table). */
  at(seconds: number): PlumeState
  /** First time the temperature falls to `kelvin`, s; Infinity if not within the table. */
  secondsTo(kelvin: number): number
  /** Plume mass, kg. */
  readonly massKg: number
  /** Starting specific internal energy v²/8, J/kg. */
  readonly specificEnergy: number
  /** Starting radius, m. */
  readonly initialRadiusM: number
  /** Edge expansion speed, m/s. */
  readonly expansionMs: number
  /** Largest radius, m (Infinity without gravity). */
  readonly maxRadiusM: number
  readonly endSeconds: number
}

const START = 1e-3, END = 1e9, STEPS = 1800

/** Tabulates the plume of one impact, log-spaced from 1 ms to about 30 years. Validates inputs. */
export function shockPlume(impact: ShockPlumeImpact): ShockPlume {
  const m = {...SILICATE_PLUME, ...impact.material}
  const {energyJ: E, speedMs: v} = impact, rho = impact.densityKgM3 ?? 3000, share = impact.share ?? .1, k = impact.expansion ?? .5, g = impact.gravityMs2 ?? 0
  if (![E, v, rho, share, k, g, ...Object.values(m)].every(Number.isFinite) || !(E > 0 && v > 0 && rho > 0 && share > 0 && share <= 1 && k > 0 && g >= 0) ||
      !(m.heatCapacity > 0 && m.condensationK > 0 && m.latentHeat >= 0 && m.dropletRadiusM > 0 && m.dropletDensityKgM3 > 0 && m.emissivity > 0 && m.emissivity <= 1))
    throw new RangeError('Shock plume needs positive energy, speed, density and material, share in (0, 1] and non-negative gravity')
  const {heatCapacity: c, condensationK: Tc, latentHeat: L, emissivity: eps} = m
  const mu = 2 * E / (v * v), e0 = v * v / 8, M = share * E / e0, R0 = Math.cbrt(3 * mu / (4 * Math.PI * rho)), u = k * v
  const stall = g > 0 ? u / g : Infinity, Rmax = g > 0 ? R0 + u * u / (2 * g) : Infinity
  const kappa = 3 / (4 * m.dropletDensityKgM3 * m.dropletRadiusM)
  const radiusAt = (t: number) => t >= stall ? Rmax : R0 + u * t - .5 * g * t * t
  const Hc = c * Tc
  const stateOf = (H: number): {T: number, x: number, phase: PlumePhase} => {
    if (H <= Hc) return {T: H / c, x: 0, phase: 'condensed'}
    if (H <= Hc + L) return {T: Tc, x: L > 0 ? (H - Hc) / L : 1, phase: 'condensing'}
    return {T: Tc + (H - Hc - L) / c, x: 1, phase: 'vapor'}
  }
  const optics = (R: number) => {const tau = kappa * M / (Math.PI * R * R); return {tau, e: eps * -Math.expm1(-tau)}}
  const power = (H: number, t: number) => {
    const R = radiusAt(t), {e} = optics(R), T = stateOf(H).T
    return 2 * Math.PI * R * R * e * STEFAN_BOLTZMANN * T ** 4
  }
  const times = new Float64Array(STEPS + 1), table = new Float64Array(STEPS + 1)
  table[0] = e0
  const ratio = (END / START) ** (1 / (STEPS - 1))
  let t = 0, h = e0
  for (let i = 1; i <= STEPS; i++) {
    const next = START * ratio ** (i - 1), span = next - t
    // Midpoint substeps, each removing at most about 5 % of the enthalpy (the hot vapor radiates fast).
    const n = Math.min(4096, Math.max(1, Math.ceil(span * power(h, t) / M / (.05 * h))))
    const dt = span / n
    for (let j = 0; j < n && h > 0; j++) {
      const at = t + j * dt, mid = Math.max(0, h - .5 * dt * power(h, at) / M)
      h = Math.max(0, h - dt * power(mid, at + .5 * dt) / M)
    }
    t = next; times[i] = t; table[i] = h
  }
  const enthalpyAt = (seconds: number) => {
    const s = Math.min(Math.max(seconds, 0), END)
    if (s <= times[1]) return table[0] + (table[1] - table[0]) * s / times[1]
    const i = Math.min(STEPS - 1, Math.max(1, Math.floor(Math.log(s / START) / Math.log(ratio)) + 1))
    const w = (Math.log(s) - Math.log(times[i])) / (Math.log(times[i + 1]) - Math.log(times[i]))
    return table[i] + (table[i + 1] - table[i]) * Math.min(1, Math.max(0, w))
  }
  const at = (seconds: number): PlumeState => {
    const s = Math.min(Math.max(seconds, 0), END), H = enthalpyAt(s), R = radiusAt(s), {tau, e} = optics(R), {T, x, phase} = stateOf(H)
    return {seconds: s, radiusM: R, lightRadiusM: R / Math.SQRT2, centroidM: .375 * R, temperatureK: T, emissivity: e, opticalDepth: tau,
      luminosityW: 2 * Math.PI * R * R * e * STEFAN_BOLTZMANN * T ** 4, vaporFraction: x, phase}
  }
  return {
    at,
    secondsTo(kelvin) {
      // The temperature only falls, so bisect in log time.
      if (at(0).temperatureK <= kelvin) return 0
      if (at(END).temperatureK > kelvin) return Infinity
      let lo = 0, hi = END
      for (let i = 0; i < 200; i++) {
        const mid = lo > 0 ? Math.sqrt(lo * hi) : Math.min(hi / 2, START)
        if (at(mid).temperatureK > kelvin) lo = mid; else hi = mid
        if (lo > 0 && hi / lo < 1 + 1e-9 || hi < 1e-9) break
      }
      return hi
    },
    massKg: M, specificEnergy: e0, initialRadiusM: R0, expansionMs: u, maxRadiusM: Rmax, endSeconds: END,
  }
}

/** A plume as a point light (`PointLightSource` of orbcraft/gpu) in the caller's length units. */
export interface PlumeLight {
  x: number, y: number, z: number
  radius: number
  temperatureK: number
  emissivity: number
}

/**
 * The plume `seconds` after contact as a point light: at the dome's centroid, 3R/8 along the outward `normal` from the
 * `contact` point, with the radius of the sphere of equal emitting area, so that the light's luminosity equals the
 * plume's. `contact` and the result are in the caller's length units, `metresPerUnit` metres each; `normal` need not
 * be unit length. Undefined when the plume no longer radiates (zero temperature or emissivity).
 */
export function plumeLight(plume: ShockPlume, seconds: number, contact: {x: number, y: number, z?: number},
  normal: {x: number, y: number, z?: number}, metresPerUnit: number): PlumeLight | undefined {
  const n = Math.hypot(normal.x, normal.y, normal.z ?? 0)
  if (!(n > 0 && Number.isFinite(n) && metresPerUnit > 0 && Number.isFinite(metresPerUnit)) || ![contact.x, contact.y, contact.z ?? 0, seconds].every(Number.isFinite))
    throw new RangeError('plumeLight needs a finite contact, a non-zero normal, finite seconds and positive metresPerUnit')
  const s = plume.at(seconds)
  if (!(s.temperatureK > 0 && s.emissivity > 0)) return
  const along = s.centroidM / metresPerUnit / n
  return {x: contact.x + normal.x * along, y: contact.y + normal.y * along, z: (contact.z ?? 0) + (normal.z ?? 0) * along,
    radius: s.lightRadiusM / metresPerUnit, temperatureK: s.temperatureK, emissivity: s.emissivity}
}
