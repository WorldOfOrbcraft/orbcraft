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
// (unless `fallback` is set) no fallback of the plume. Collins, Melosh & Marcus 2005 (MAPS 40, 817) model fireballs only above 15 km/s, where
// vapor dominates; below that the plume here starts partly condensed (`vaporFraction` < 1) and its light is the
// condensation-plateau glow of hot spray. Use it for display; it is not a hydrocode result.
//
// Fallback (0.33, opt-in with `fallback` and gravity; Doomsday library needs of the 0.32 round, §1). Without it the
// plume stalls at R₀ + u²/2g and stays aloft, so a giant impact's plume would glow on the condensation plateau for
// centuries. With it, the plume's mass is spread over launch speeds w up to the edge speed u with the cumulative
// power law of crater ejecta, M(>w) ∝ w^(−3μ) (Housen & Holsapple 2011, "Ejecta from impact craters", Icarus 211,
// 856, their eq. 14 and table 3: μ ≈ 0.55 for non-porous rock and water, 0.41 for sand), cut off below at a share of u
// (authored, default 0.1). Each element flies ballistically and vertically under constant gravity and lands after
// 2w/g (Melosh 1989, ch. 6: flight time 2w sinθ/g on a flat surface; vertical launch gives the longest), so the share
// still aloft at time t is that of w > gt/2:
//   aloft(t) = (w_t^(−3μ) − u^(−3μ)) / (w₀^(−3μ) − u^(−3μ)),  w_t = gt/2 clamped to [w₀, u],
// 1 until 2w₀/g and 0 from the lifetime 2u/g. The dome's edge follows its fastest material, R₀ + ut − gt²/2, back to
// R₀ at the lifetime. Landed material leaves the plume with the specific enthalpy it had (it neither radiates nor
// heats what stays aloft), the optical depth counts only the mass aloft, and the remainder cools at dH/dt = −L/M_aloft
// (finite as M_aloft → 0: the thin limit is 2εκσT⁴ per kilogram). After the lifetime the plume radiates nothing.
// Layers: the ballistic flight time is physics; reading a shock plume's mass as crater ejecta with the Housen–Holsapple
// exponent and the lower cut-off are a model. Limits: flat gravity (good while u²/2g is small against the struck
// body's radius; above it the flight times are too short, and material faster than escape speed would never return),
// no drag, no lateral spreading, and the hot vapor is not separated from the slow melt.
//
// Landed material (0.34; Doomsday library needs of the 0.33 round, §1). `landedAt(t)` gives what the fallback hands to
// the ground: the landed mass M(1 − aloft), the enthalpy it carried down (each part with the specific enthalpy the
// plume had when it landed, summed over the dome's own substeps) and the landing rate, so the energy budget closes: the
// starting M e₀ is the dome's radiated energy, plus the landed enthalpy, plus the enthalpy still aloft.
// Why the dome's light ends at 2u/g: the dome stays optically thick to its end, because the mass aloft falls only
// linearly in the time left, M_aloft ∝ (2u/g − t), while the dome shrinks back to its starting radius R₀ (for the
// opening impact of Doomsday, 0.02 % of the mass is aloft at 14 min and τ is still about 3 × 10⁶). So the dome radiates
// from 2πR² at its emissivity until the last material lands and then from nothing: in the dome alone the step is what
// the model implies, as the material leaves for the ground with its heat. That heat is not lost, and the `blanket`
// option follows it: the landed mass lies on a disc of radius R_b (default the dome's largest radius R₀ + u²/2g,
// authored; the continuous ejecta blanket of a crater reaches about one to two crater radii past the rim, Melosh 1989
// ch. 6), its bulk at the landed enthalpy less what it radiated, in the plume material's phases, its surface on the
// crust balance of `radiativeCooling` (εσT_s⁴ = k(T_b − T_s)/√(πκa); Carslaw & Jaeger 1959 §2.5; lava crusts, Harris
// 2013 ch. 4) at the surface's age a. Landing buries the surface: da/dt = 1 − (q/ρ)/√(πκa) with q the landing rate per
// area (kg/(m² s)), so under steady landing a settles where the layer laid down in one age, qa/ρ, equals the
// conductive skin √(πκa), and once landing stops the age grows with time. The disc under the dome's base is seen
// through the dome, e^(−τ); the rest directly. For Doomsday's opening impact the blanket's surface is fresh (deposition
// of tens of m/s buries it within nanoseconds) until 2u/g, so the light goes from dome plus blanket (1.85 × 10²⁰ W) to
// the bare blanket, which the crust dims within seconds (6 × 10¹⁹ W at 0.2 s, 2.3 × 10¹⁹ W at 8 s, 3.7 × 10¹⁸ W
// at 30 min) and brings to the Draper point (798 K) after about 3.8 h. The remaining step at 2u/g is the model's: the
// dome's area 2πR₀² against the disc under it, πR₀², and a fresh crust that cools in seconds.
// Layers: the energy budget and the crust balance are physics; the even spread over R_b, the burial law and the phases
// of the bulk are a model. Limits: no conduction into the ground below, no foundering of the crust, no convection
// of the bulk, landed vapor counts as condensing at T_c (none escapes), no atmosphere, and the blanket does not heat
// the dome or the dome the blanket.
//
// Range (0.50; Doomsday library needs of the 0.49 round, §2.2). The dome's largest radius is R₀ + u²/2g under flat,
// constant gravity: it grows with energy only through R₀ ∝ E^(1/3), and u²/2g depends on the speed alone (5.1 × 10⁶ m on
// Earth at 20 km/s), which is why `maxRadiusM` seems to saturate for large energies. The model holds while u²/2g is
// small against the struck body's radius R_p. With `planetRadiusM`, `range` says where an impact stands:
//  - h = u² / (2 g R_p), the flat apex of the fastest material over the radius;
//  - 'flat' for h ≤ 0.1 (the true apex on a sphere, R_p h / (1 − h), is then within 11 % of the flat one); 'curved'
//    below escape, where `maxRadiusM`, the flight times and the fallback are underestimates; 'escape' for
//    u ≥ √(2 g R_p), where the fastest material never returns (and with `fallback` the landing times are not physical);
//  - `apexM`, the apex of the fastest material on a sphere of radius R_p and surface gravity g (vertical launch; energy
//    conservation, Infinity at or above escape);
//  - `globalShare`, the share of the plume's mass launched faster than circular speed √(g R_p): at 45° such material
//    lands at least a quarter of the circumference away (tan(Φ/2) = v² / (2 g R_p − v²), Collins et al. 2005 eq. 52
//    inverted, as in `./physics/ejecta`), so it spreads over the world; `escapeShare`, the share faster than escape.
//    Both use the launch speeds of `fallback` (M(>w) ∝ w^(−3μ) on [w₀, u]); without it the whole plume leaves at u.
// Layers: escape and orbital speeds are physics; the thresholds 0.1 and a quarter circumference are a model. Nothing
// else in the plume changes with `planetRadiusM`: the table is the 0.49 table to the bit.
import {STEFAN_BOLTZMANN} from './contract'
import {BASALT_COOLING, exposedSurfaceK, type CoolingMaterial} from './radiativeCooling'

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
export const SILICATE_PLUME: PlumeMaterial = /* @__PURE__ */ Object.freeze({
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
  /** Ballistic fallback of the plume's mass (0.33; needs `gravityMs2` > 0). `true` takes the defaults. Default false. */
  fallback?: boolean | PlumeFallback
  /**
   * The landed material as a hot ejecta blanket on the ground (0.34; needs `fallback`): `ShockPlume.blanket` then
   * follows its bulk enthalpy and crusted surface, and `blanketLight` gives its glow. `true` takes the defaults.
   * Default false. It changes nothing in `at`, which stays the dome alone.
   */
  blanket?: boolean | PlumeBlanketOptions
  /** Radius of the struck body, m: adds `range` to the plume (0.50; needs `gravityMs2` > 0). Changes nothing else. */
  planetRadiusM?: number
}

/** Where an impact stands against the plume model's flat-gravity range (0.50; see the module notes). */
export interface PlumeRange {
  /** u² / (2 g R_p). */
  heightRatio: number
  regime: 'flat' | 'curved' | 'escape'
  /** √(2 g R_p), m/s. */
  escapeSpeedMs: number
  /** Apex of the fastest material on the sphere, m; Infinity at or above escape. */
  apexM: number
  /** Share of the plume's mass launched faster than circular speed √(g R_p). */
  globalShare: number
  /** Share launched faster than escape speed. */
  escapeShare: number
}

/** The ejecta blanket of the landed plume material (0.34). */
export interface PlumeBlanketOptions {
  /** Radius of the disc the landed material covers, centred on the contact, m. Default the dome's largest radius
   * `maxRadiusM`, R₀ + u²/2g (authored). */
  radiusM?: number
  /** Conductivity, density and emissivity of the crust (and the heat capacity in its diffusivity); default
   * `BASALT_COOLING`. The bulk's temperature follows the plume material's phases (`material` of the impact). */
  material?: Partial<CoolingMaterial>
}

/** Material landed by a time (0.34, `ShockPlume.landedAt`): what the dome's budget hands to the ground. */
export interface PlumeLanded {
  seconds: number
  /** Landed mass, kg: `massKg` × (1 − `aloft`). */
  massKg: number
  /** Enthalpy the landed mass carried down, J (each part's specific enthalpy when it landed). */
  enthalpyJ: number
  /** Its mean specific enthalpy, J/kg (`enthalpyJ` / `massKg`; 0 before anything lands). */
  specificEnthalpy: number
  /** Landing rate at `seconds`, kg/s (0 before the first and after the last material lands). */
  rateKgS: number
  /** Specific enthalpy of the material landing at `seconds`, J/kg: that of the mass still aloft. */
  landingEnthalpy: number
}

/** The ejecta blanket at one time (0.34). Zero mass, temperatures and light before the first material lands. */
export interface PlumeBlanketState {
  seconds: number
  massKg: number
  radiusM: number
  /** Bulk temperature of the landed layer, K (the plume material's phases at its mean specific enthalpy). */
  bulkK: number
  /** Radiating surface temperature, K: the crust balance over the bulk at the surface's age. */
  surfaceK: number
  /** Age of the radiating surface, s: time since it was last buried by landing material (see the module notes). */
  surfaceAgeS: number
  emissivity: number
  /** Radiated flux, W/m². */
  fluxWm2: number
  /** Power radiated by the whole disc, W. */
  luminosityW: number
  /** Power that leaves past the dome: the disc outside the dome's base, plus the part under it times e^(−τ), W. */
  visibleLuminosityW: number
}

export interface PlumeBlanket {
  /** State at t seconds after contact (clamped to the table). */
  at(seconds: number): PlumeBlanketState
  /** First time after the first landing that the surface falls to `kelvin`, s; Infinity if not within the table. */
  secondsTo(kelvin: number): number
  readonly radiusM: number
  /** Seconds until the first material lands, 2w₀/g. */
  readonly startS: number
}

/** Launch speeds of the plume's mass for its fallback (0.33): M(>w) ∝ w^(−3μ) for w₀ ≤ w ≤ u. */
export interface PlumeFallback {
  /** Housen–Holsapple velocity exponent μ; the cumulative mass falls as w^(−3μ). Default 0.55 (non-porous rock). */
  mu?: number
  /** Slowest launch speed over the edge speed u, (0, 1). Default 0.1 (authored). */
  minSpeed?: number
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
  /** Share of the plume's mass still aloft, 0 to 1 (0.33; always 1 without `fallback`). */
  aloft: number
  /** Mass aloft, kg (`massKg` × `aloft`). */
  massAloftKg: number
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
  /** With `fallback`: seconds until the last material lands, 2u/g; Infinity otherwise (0.33). */
  readonly lifetimeS: number
  /** With `fallback`: seconds until half the mass has landed; Infinity otherwise (0.33). */
  readonly halfLifeS: number
  /** Share of the mass still aloft at t seconds, 0 to 1 (0.33). */
  aloftAt(seconds: number): number
  /** Mass and enthalpy landed by t seconds (0.34); nothing lands without `fallback`. */
  landedAt(seconds: number): PlumeLanded
  /** The landed material as a cooling ejecta blanket, with the `blanket` option (0.34); undefined otherwise. */
  readonly blanket?: PlumeBlanket
  /** With `planetRadiusM` (0.50): the model's range at this impact; undefined otherwise. */
  readonly range?: PlumeRange
}

const START = 1e-3, END = 1e9, STEPS = 1800

/** Tabulates the plume of one impact, log-spaced from 1 ms to about 30 years. Validates inputs. */
export function shockPlume(impact: ShockPlumeImpact): ShockPlume {
  const m = {...SILICATE_PLUME, ...impact.material}
  const {energyJ: E, speedMs: v} = impact, rho = impact.densityKgM3 ?? 3000, share = impact.share ?? .1, k = impact.expansion ?? .5, g = impact.gravityMs2 ?? 0
  if (![E, v, rho, share, k, g, ...Object.values(m)].every(Number.isFinite) || !(E > 0 && v > 0 && rho > 0 && share > 0 && share <= 1 && k > 0 && g >= 0) ||
      !(m.heatCapacity > 0 && m.condensationK > 0 && m.latentHeat >= 0 && m.dropletRadiusM > 0 && m.dropletDensityKgM3 > 0 && m.emissivity > 0 && m.emissivity <= 1))
    throw new RangeError('Shock plume needs positive energy, speed, density and material, share in (0, 1] and non-negative gravity')
  const fall = impact.fallback ? {mu: .55, minSpeed: .1, ...(impact.fallback === true ? {} : impact.fallback)} : null
  if (fall && !(g > 0 && Number.isFinite(fall.mu) && fall.mu > 0 && Number.isFinite(fall.minSpeed) && fall.minSpeed > 0 && fall.minSpeed < 1))
    throw new RangeError('Shock plume fallback needs positive gravity, mu > 0 and minSpeed in (0, 1)')
  const blanketOptions = impact.blanket ? impact.blanket === true ? {} : impact.blanket : null
  const crust = blanketOptions ? {...BASALT_COOLING, ...blanketOptions.material} : null
  if (blanketOptions && (!fall || !(blanketOptions.radiusM === undefined || blanketOptions.radiusM > 0 && Number.isFinite(blanketOptions.radiusM)) ||
      !Object.values(crust!).every(Number.isFinite) || !(crust!.densityKgM3 > 0 && crust!.heatCapacity > 0 && crust!.conductivity > 0 &&
      crust!.emissivity > 0 && crust!.emissivity <= 1)))
    throw new RangeError('Shock plume blanket needs fallback, a positive radius and a positive crust material with emissivity in (0, 1]')
  const {heatCapacity: c, condensationK: Tc, latentHeat: L, emissivity: eps} = m
  const mu = 2 * E / (v * v), e0 = v * v / 8, M = share * E / e0, R0 = Math.cbrt(3 * mu / (4 * Math.PI * rho)), u = k * v
  const stall = g > 0 ? u / g : Infinity, Rmax = g > 0 ? R0 + u * u / (2 * g) : Infinity
  const kappa = 3 / (4 * m.dropletDensityKgM3 * m.dropletRadiusM)
  // Fallback: launch speeds w₀ ≤ w ≤ u with M(>w) ∝ w^(−p) − u^(−p), each landing after 2w/g.
  const p = fall ? 3 * fall.mu : 0, w0 = fall ? fall.minSpeed * u : 0, lifetime = fall ? 2 * u / g : Infinity
  const top = fall ? u ** -p : 0, span = fall ? w0 ** -p - top : 1
  const aloftAt = (t: number) => {
    if (!fall || !(t > 2 * w0 / g)) return 1
    if (t >= lifetime) return 0
    return Math.min(1, Math.max(0, ((.5 * g * t) ** -p - top) / span))
  }
  const radiusAt = fall ? (t: number) => t >= lifetime ? R0 : R0 + u * t - .5 * g * t * t : (t: number) => t >= stall ? Rmax : R0 + u * t - .5 * g * t * t
  const Hc = c * Tc
  const stateOf = (H: number): {T: number, x: number, phase: PlumePhase} => {
    if (H <= Hc) return {T: H / c, x: 0, phase: 'condensed'}
    if (H <= Hc + L) return {T: Tc, x: L > 0 ? (H - Hc) / L : 1, phase: 'condensing'}
    return {T: Tc + (H - Hc - L) / c, x: 1, phase: 'vapor'}
  }
  const optics = (R: number, mass: number) => {const tau = kappa * mass / (Math.PI * R * R); return {tau, e: eps * -Math.expm1(-tau)}}
  /** Radiated power of `mass` aloft, W. Divided by the mass aloft in the 0.32 order, so no fallback gives 0.32's bits. */
  const power = (H: number, t: number, mass: number) => {
    const R = radiusAt(t), {e} = optics(R, mass), T = stateOf(H).T
    return 2 * Math.PI * R * R * e * STEFAN_BOLTZMANN * T ** 4
  }
  const times = new Float64Array(STEPS + 1), table = new Float64Array(STEPS + 1)
  // With fallback (0.34): landed mass and enthalpy, summed over the substeps below. They only read the dome's budget.
  const landM = fall ? new Float64Array(STEPS + 1) : null, landE = fall ? new Float64Array(STEPS + 1) : null
  let landedMass = 0, landedEnergy = 0, landedAll = false
  table[0] = e0
  const ratio = (END / START) ** (1 / (STEPS - 1))
  let t = 0, h = e0
  for (let i = 1; i <= STEPS; i++) {
    const next = START * ratio ** (i - 1), step = next - t
    // Midpoint substeps, each removing at most about 5 % of the enthalpy (the hot vapor radiates fast).
    // Once nothing is aloft the enthalpy stays (it has no mass to radiate from).
    const m0 = M * aloftAt(t)
    const n = m0 > 0 ? Math.min(4096, Math.max(1, Math.ceil(step * power(h, t, m0) / m0 / (.05 * h)))) : 1
    const dt = step / n
    for (let j = 0; j < n && h > 0; j++) {
      const at = t + j * dt, ma = M * aloftAt(at), mb = M * aloftAt(at + .5 * dt)
      if (!(ma > 0 && mb > 0)) {
        // The rest lands within this substep, with the enthalpy it has.
        if (fall && !landedAll && ma > 0) {landedMass += ma; landedEnergy += ma * h}
        if (fall) landedAll = true
        break
      }
      const before = h
      const mid = Math.max(0, h - .5 * dt * power(h, at, ma) / ma)
      h = Math.max(0, h - dt * power(mid, at + .5 * dt, mb) / mb)
      if (fall) {
        // Mass landing in the substep carries the mean of the specific enthalpies at its ends.
        const down = ma - M * aloftAt(at + dt)
        if (down > 0) {landedMass += down; landedEnergy += down * .5 * (before + h)}
      }
    }
    if (fall && h <= 0 && !landedAll) {
      // No enthalpy left to carry: what lands from now on lands cold.
      const down = M * (1 - aloftAt(next)) - landedMass
      if (down > 0) landedMass += down
    }
    t = next; times[i] = t; table[i] = h
    if (landM) {landM[i] = landedMass; landE![i] = landedEnergy}
  }
  const enthalpyAt = (seconds: number) => {
    const s = Math.min(Math.max(seconds, 0), END)
    if (s <= times[1]) return table[0] + (table[1] - table[0]) * s / times[1]
    const i = Math.min(STEPS - 1, Math.max(1, Math.floor(Math.log(s / START) / Math.log(ratio)) + 1))
    const w = (Math.log(s) - Math.log(times[i])) / (Math.log(times[i + 1]) - Math.log(times[i]))
    return table[i] + (table[i + 1] - table[i]) * Math.min(1, Math.max(0, w))
  }
  /** Any table over `times`, read as `enthalpyAt` reads the enthalpy (0.34). */
  const tableAt = (values: Float64Array, s: number) => {
    if (s <= times[1]) return values[0] + (values[1] - values[0]) * s / times[1]
    const i = Math.min(STEPS - 1, Math.max(1, Math.floor(Math.log(s / START) / Math.log(ratio)) + 1))
    const w = (Math.log(s) - Math.log(times[i])) / (Math.log(times[i + 1]) - Math.log(times[i]))
    return values[i] + (values[i + 1] - values[i]) * Math.min(1, Math.max(0, w))
  }
  // Mean specific enthalpy of the landed mass at each table time (0.34).
  const landH = landM ? landM.map((mass, i) => mass > 0 ? landE![i] / mass : 0) : null
  // Before the first table time with landed mass, what has landed did so just now, with the plume's enthalpy.
  const firstLanded = landM ? times[landM.findIndex(mass => mass > 0)] ?? Infinity : Infinity
  /** Landing rate, kg/s: M d(1 − aloft)/dt = M p w_t^(−p) / (t span) while w₀ < gt/2 < u. */
  const rateAt = (s: number) => fall && s > 2 * w0 / g && s < lifetime ? M * p * (.5 * g * s) ** -p / (s * span) : 0
  const landedAt = (seconds: number): PlumeLanded => {
    const s = Math.min(Math.max(seconds, 0), END)
    if (!fall) return {seconds: s, massKg: 0, enthalpyJ: 0, specificEnthalpy: 0, rateKgS: 0, landingEnthalpy: 0}
    const mass = M * (1 - aloftAt(s)), mean = mass > 0 ? s < firstLanded ? enthalpyAt(s) : tableAt(landH!, s) : 0
    return {seconds: s, massKg: mass, enthalpyJ: mass * mean, specificEnthalpy: mean, rateKgS: rateAt(s), landingEnthalpy: enthalpyAt(s)}
  }
  const blanket = blanketOptions ? ejectaBlanket(blanketOptions.radiusM ?? Rmax, crust!) : undefined
  /**
   * The ejecta blanket (0.34): the landed mass spread evenly over a disc of area A, its enthalpy the landed enthalpy
   * less what its surface radiated, its surface on the crust balance at the surface's age. Integrated over the table's
   * intervals after the dome, which it does not feed back into.
   */
  function ejectaBlanket(radius: number, cm: CoolingMaterial): PlumeBlanket {
    const area = Math.PI * radius * radius, epsB = cm.emissivity, kappaB = cm.conductivity / (cm.densityKgM3 * cm.heatCapacity)
    const burial = 1 / (cm.densityKgM3 * Math.sqrt(Math.PI * kappaB))
    const fluxOf = (H: number, age: number) => {const Ts = exposedSurfaceK(stateOf(H).T || 1e-9, age, cm); return epsB * STEFAN_BOLTZMANN * Ts ** 4}
    const start = 2 * w0 / g
    // Knots of the bulk's specific enthalpy and the surface's age: the table times with landed mass, plus the first and
    // the last landing, where the burial switches on and off.
    const kt: number[] = [], kH: number[] = [], kA: number[] = []
    let energy = 0, mass = 0, age = 0, ageAtEnd = 0
    for (let i = 1; i <= STEPS; i++) {
      const t0 = times[i - 1], t1 = times[i], dM = landM![i] - landM![i - 1], dE = landE![i] - landE![i - 1]
      if (mass <= 0 && !(dM > 0)) continue
      const share = M * (aloftAt(t0) - aloftAt(t1)), cuts = [t0]
      if (t0 < start && start < t1) cuts.push(start)
      if (t0 < lifetime && lifetime < t1) cuts.push(lifetime)
      cuts.push(t1)
      for (let k = 0; k + 1 < cuts.length; k++) {
        const a0 = cuts[k], a1 = cuts[k + 1], width = a1 - a0
        // Substeps removing at most about 1 % of the enthalpy, at least 32 in an interval cut at a landing edge.
        const loss = mass > 0 ? area * fluxOf(energy / mass, age) * width : 0
        const n = Math.min(4096, Math.max(cuts.length > 2 ? 32 : 1, Math.ceil(loss / (.01 * (energy + dE * width / (t1 - t0))))))
        const dt = width / n
        for (let j = 0; j < n; j++) {
          // The interval's landed mass and enthalpy, shared out by the mass landing in each substep (all at once when
          // the share is not resolved).
          const a = a0 + j * dt, part = dM > 0 ? share > 0 ? M * (aloftAt(a) - aloftAt(a + dt)) / share : k === 0 && j === 0 ? 1 : 0 : 0
          if (part > 0) {mass += part * dM; energy += part * dE}
          if (!(mass > 0)) continue
          // Surface age: it grows with time and is buried by the landing layer, da/dt = 1 − c√a with c = q/(ρ√(πκ))
          // and q the landing rate per area, so under steady landing it settles where the layer laid in one age
          // equals the conductive skin √(πκa). Implicit in √a, so a fast burial is stable.
          const c = rateAt(a + .5 * dt) / area * burial
          const root = .5 * (-c * dt + Math.sqrt(c * c * dt * dt + 4 * (age + dt)))
          age = root * root
          // Midpoint radiative loss, as the dome's, unless the layer would lose 2 % of its enthalpy in the substep (a thin
          // layer in balance between landing and radiation): then backward Euler, E' = E − dt A F(E'), by bisection (F
          // rises with E), which radiates at the state it ends in, as `at` reports it.
          const loss = dt * area * fluxOf(energy / mass, age)
          if (loss <= .02 * energy) {
            const mid = Math.max(0, energy - .5 * loss)
            energy = Math.max(0, energy - dt * area * fluxOf(mid / mass, age))
          } else {
            let lo = 0, hi = energy
            for (let k = 0; k < 60 && hi - lo > 1e-12 * energy; k++) {
              const e = .5 * (lo + hi)
              if (e - energy + dt * area * fluxOf(e / mass, age) > 0) hi = e; else lo = e
            }
            energy = .5 * (lo + hi)
          }
          // A knot after each substep across a landing edge, where a thin first layer cools within a substep.
          if (cuts.length > 2 && j + 1 < n) {
            kt.push(a + dt); kH.push(energy / mass); kA.push(age)
            if (kt.length === 2) kH[0] = kH[1]
          }
        }
        // The first knot takes the enthalpy of the next one: at the first landing the layer is a film that comes to the
        // balance of landing and radiation at once.
        if (a1 === start) {kt.push(start); kH.push(enthalpyAt(start)); kA.push(0)}
        else if (mass > 0) {
          if (kt.length === 1) kH[0] = energy / mass
          kt.push(a1); kH.push(energy / mass); kA.push(age)
          if (a1 === lifetime) ageAtEnd = age
        }
      }
    }
    /** Knot interpolation in log time; after the last landing the age grows with time exactly. */
    const knotAt = (s: number) => {
      let lo = 0, hi = kt.length - 1
      if (s >= kt[hi]) return {H: kH[hi], age: s >= lifetime ? ageAtEnd + (s - lifetime) : kA[hi]}
      while (hi - lo > 1) {const mid = (lo + hi) >> 1; if (kt[mid] <= s) lo = mid; else hi = mid}
      const w = Math.min(1, Math.max(0, (Math.log(s) - Math.log(kt[lo])) / (Math.log(kt[hi]) - Math.log(kt[lo]))))
      return {H: kH[lo] + (kH[hi] - kH[lo]) * w, age: s >= lifetime ? ageAtEnd + (s - lifetime) : kA[lo] + (kA[hi] - kA[lo]) * w}
    }
    const blanketAt = (seconds: number): PlumeBlanketState => {
      const s = Math.min(Math.max(seconds, 0), END), mass = M * (1 - aloftAt(s))
      if (!(mass > 0 && kt.length && s >= start)) return {seconds: s, massKg: 0, radiusM: radius, bulkK: 0, surfaceK: 0, surfaceAgeS: 0,
        emissivity: epsB, fluxWm2: 0, luminosityW: 0, visibleLuminosityW: 0}
      const {H, age} = knotAt(s), bulk = stateOf(H).T, surface = bulk > 0 ? exposedSurfaceK(bulk, age, cm) : 0
      const flux = epsB * STEFAN_BOLTZMANN * surface ** 4, dome = radiusAt(s), R = Math.min(dome, radius), up = aloftAt(s)
      const covered = up > 0 ? Math.PI * R * R * -Math.expm1(-optics(dome, M * up).tau) : 0
      return {seconds: s, massKg: mass, radiusM: radius, bulkK: bulk, surfaceK: surface, surfaceAgeS: age, emissivity: epsB, fluxWm2: flux,
        luminosityW: area * flux, visibleLuminosityW: (area - covered) * flux}
    }
    return {
      at: blanketAt,
      secondsTo(kelvin) {
        // First knot after the first landing at or below `kelvin`, then bisection in log time before it. Past the last
        // knot only the age grows, up to the end of the table.
        let i = 0
        while (i < kt.length && (kt[i] <= start || blanketAt(kt[i]).surfaceK > kelvin)) i++
        if (i >= kt.length && !(kt.length && blanketAt(END).surfaceK <= kelvin)) return Infinity
        let lo = i > 0 ? Math.max(kt[i - 1], start) : start, hi = i < kt.length ? kt[i] : END
        for (let k = 0; k < 200 && hi / lo > 1 + 1e-12; k++) {
          const mid = Math.sqrt(lo * hi)
          if (blanketAt(mid).surfaceK > kelvin) lo = mid; else hi = mid
        }
        return hi
      },
      radiusM: radius, startS: start,
    }
  }
  const at = (seconds: number): PlumeState => {
    const s = Math.min(Math.max(seconds, 0), END), H = enthalpyAt(s), R = radiusAt(s), share = aloftAt(s), mass = M * share
    const {tau, e} = optics(R, mass), {T, x, phase} = stateOf(H)
    return {seconds: s, radiusM: R, lightRadiusM: R / Math.SQRT2, centroidM: .375 * R, temperatureK: T, emissivity: e, opticalDepth: tau,
      luminosityW: 2 * Math.PI * R * R * e * STEFAN_BOLTZMANN * T ** 4, vaporFraction: x, phase, aloft: share, massAloftKg: mass}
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
    lifetimeS: lifetime,
    // aloft = 1/2 at w_t^(−p) = top + span/2.
    halfLifeS: fall ? 2 * Math.min(u, Math.max(w0, (top + .5 * span) ** (-1 / p))) / g : Infinity,
    aloftAt: seconds => aloftAt(Math.min(Math.max(seconds, 0), END)),
    landedAt,
    ...(blanket ? {blanket} : {}),
    ...(impact.planetRadiusM !== undefined ? {range: plumeRange(impact.planetRadiusM, g, u, fall ? p : 0, w0)} : {}),
  }
}

function plumeRange(Rp: number, g: number, u: number, p: number, w0: number): PlumeRange {
  if (!(Rp > 0 && Number.isFinite(Rp) && g > 0)) throw new RangeError('Shock plume range needs a positive planet radius and gravity')
  const h = u * u / (2 * g * Rp), escape = Math.sqrt(2 * g * Rp), circular = Math.sqrt(g * Rp)
  // Share of the mass launched faster than w: M(>w) ∝ w^(−p) − u^(−p) on [w₀, u]; everything at u without fallback.
  const faster = (w: number) => {
    if (w >= u) return 0
    if (!p || w <= w0) return 1
    return (w ** -p - u ** -p) / (w0 ** -p - u ** -p)
  }
  return {heightRatio: h, regime: u >= escape ? 'escape' : h <= .1 ? 'flat' : 'curved', escapeSpeedMs: escape,
    apexM: h < 1 ? Rp * h / (1 - h) : Infinity, globalShare: faster(circular), escapeShare: faster(escape)}
}

/**
 * The ejecta blanket `seconds` after contact as a point light (0.34): at the `contact` point, with the radius of the
 * sphere whose area equals the blanket's visible area (the disc outside the dome's base, plus the part under it seen
 * through the dome), so that the light's luminosity equals `visibleLuminosityW`; its temperature is the crust's surface.
 * Same units as `plumeLight`. Undefined without the `blanket` option, before the first landing, or when the blanket does
 * not radiate.
 */
export function blanketLight(plume: ShockPlume, seconds: number, contact: {x: number, y: number, z?: number},
  metresPerUnit: number): PlumeLight | undefined {
  if (!(metresPerUnit > 0 && Number.isFinite(metresPerUnit)) || ![contact.x, contact.y, contact.z ?? 0, seconds].every(Number.isFinite))
    throw new RangeError('blanketLight needs a finite contact, finite seconds and positive metresPerUnit')
  const s = plume.blanket?.at(seconds)
  if (!s || !(s.surfaceK > 0 && s.visibleLuminosityW > 0)) return
  const area = s.visibleLuminosityW / s.fluxWm2
  return {x: contact.x, y: contact.y, z: contact.z ?? 0, radius: Math.sqrt(area / (4 * Math.PI)) / metresPerUnit,
    temperatureK: s.surfaceK, emissivity: s.emissivity}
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
