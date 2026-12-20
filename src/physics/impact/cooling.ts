// Heat of an impact and the cooling of its hot fragments, in SI units (seconds, metres, kelvin, joules per kilogram).
// Migrated from the Doomsday engine (`engine/heating`, `art/cooling`), free of any game unit, content or renderer:
//  - the heating budget: specific impact energy, the share of it that melts rock, and the temperature it reaches;
//  - the melt of a breakup spread over its fragments by distance from the contact (`shockMelt`);
//  - hot fragments as per-fragment cooling curves (`createFragmentCooling`, on `radiativeCooling`);
//  - the share of a glow that is visible (`visibleShare`).
// Illustrative model: the energy budget is physics, the spatial split of the melt and the reveal allowance are authored.
import {radiativeCooling,type CoolingCurve,type CoolingMaterial} from '../radiativeCooling'
import {MELT_ENERGY_J_PER_KG} from './impactFluid'

/** Melt of a giant impact, matching `MELT_ENERGY_J_PER_KG`: c_p = 1.0 kJ/(kg K) and one melting point at the peridotite
 * liquidus, 1800 K (300 K + 1500 K), latent heat 4×10^5 J/kg. Bulk peridotite density 3300 kg/m³ and olivine-rich
 * conductivity 3 W/(m K) (Hofmeister, Science 283 (1999) 1699); emissivity 0.95 (Harris 2013). A model choice for rock
 * from the mantles of colliding worlds; iron and vapour are not modelled. */
export const IMPACT_MELT: Partial<CoolingMaterial> = Object.freeze({heatCapacity: 1000, latentHeat: 4e5, solidusK: 1800, densityKgM3: 3300, conductivity: 3, emissivity: .95})
/** Temperature of fully molten fragments when they are made, K. */
export const MELT_K = 1800
/** Starting temperature of the rock the melt budget is counted from, K (`MELT_ENERGY_J_PER_KG` is from here to the liquidus). */
export const AMBIENT_ROCK_K = 300
/** Draper point: below about 798 K hot rock no longer glows visibly. */
export const DRAPER_K = 798
/** Width of the onset of visible glow above the Draper point, K (authored). The visible-band share of a grey body's
 * radiance climbs by about fifty times between 800 K and 920 K (Planck at 0.6 µm), so a glow does not switch off at the
 * Draper point: it fades out over this range. */
export const DRAPER_RAMP_K = 120
/** Visible share of a glowing surface at `temperatureK`: 0 at and below the Draper point, 1 from `DRAPER_RAMP_K` above it,
 * smoothstep between (zero slope at both ends, so no pop). A multiplier for the emissivity of a light, never for its
 * temperature. */
export function visibleShare(temperatureK: number): number {
  const x = (temperatureK - DRAPER_K) / DRAPER_RAMP_K
  if (!(x > 0)) return 0
  return x >= 1 ? 1 : x * x * (3 - 2 * x)
}

/** The share of the contact energy that goes to the fragments' motion about their centre of mass in Orbcraft's collision
 * solver (its default `ejecta`); the rest is the heat budget, so both sides spend one energy. */
export const EJECTA_SHARE = .5

/** Specific energy, J/kg, of a pair: the kinetic energy of the relative motion at contact (J, in the centre-of-mass
 * frame) over the total mass (kg). 0 for no mass or a non-finite energy. */
export function specificImpactEnergy(energyJ: number, totalMassKg: number): number {
  if (!(totalMassKg > 0) || !Number.isFinite(energyJ) || !Number.isFinite(totalMassKg)) return 0
  return Math.max(0, energyJ / totalMassKg)
}

export interface ImpactHeatOptions {
  /** Share of the contact energy that moves the fragments instead of heating them, 0 to 1. Default `EJECTA_SHARE`. */
  ejectaShare?: number
  /** J/kg from `AMBIENT_ROCK_K` to complete melting. Default `MELT_ENERGY_J_PER_KG`. */
  meltEnergyJPerKg?: number
}

/** Molten share of the pair, 0 to 1: `(1 − ejectaShare)` of the specific energy over the energy of complete melting.
 * A uniform-heating upper bound (real impacts concentrate melt near the contact: see `shockMelt`). */
export function impactMeltShare(specificEnergyJPerKg: number, options: ImpactHeatOptions = {}): number {
  const share = options.ejectaShare ?? EJECTA_SHARE, full = options.meltEnergyJPerKg ?? MELT_ENERGY_J_PER_KG
  if (!(share >= 0 && share <= 1 && full > 0) || !(specificEnergyJPerKg > 0)) return 0
  return Math.min(1, (1 - share) * specificEnergyJPerKg / full)
}

/** Specific energy, J/kg, that melts `share` (0 to 1) of the pair: the inverse of `impactMeltShare`. Infinity when the
 * ejecta take everything. */
export function energyForMeltShare(share: number, options: ImpactHeatOptions = {}): number {
  const ejecta = options.ejectaShare ?? EJECTA_SHARE, full = options.meltEnergyJPerKg ?? MELT_ENERGY_J_PER_KG
  if (!(ejecta >= 0 && ejecta <= 1 && full > 0 && share >= 0)) return NaN
  return 1 - ejecta > 0 ? Math.min(1, share) * full / (1 - ejecta) : Infinity
}

export interface HeatedRock {
  /** K */
  temperatureK: number
  /** Molten mass fraction, 0 to 1. */
  melt: number
}

/** The state of rock after taking `heatJPerKg` from `startK`: sensible heat up to the solidus, a plateau while the latent
 * heat melts it, then sensible heat of the melt. Uses `IMPACT_MELT` unless a material is given; one melting point, as in
 * `radiativeCooling`, so heat and cooling share one enthalpy. */
export function heatedRock(heatJPerKg: number, material: Partial<CoolingMaterial> = {}, startK = AMBIENT_ROCK_K): HeatedRock {
  const m = {...IMPACT_MELT, ...material}, c = m.heatCapacity!, L = m.latentHeat!, Ts = m.solidusK!
  if (!(heatJPerKg > 0) || !(c > 0) || !(L >= 0) || !(Ts > startK) || !(startK > 0)) return {temperatureK: startK, melt: 0}
  const toSolidus = c * (Ts - startK)
  if (heatJPerKg <= toSolidus) return {temperatureK: startK + heatJPerKg / c, melt: 0}
  const above = heatJPerKg - toSolidus
  if (L > 0 && above <= L) return {temperatureK: Ts, melt: above / L}
  return {temperatureK: Ts + (above - L) / c, melt: 1}
}

/** Exponent of the fall of peak shock pressure, hence melt, with distance from the contact (authored; the near-field
 * decay is steeper than the far-field inverse square of Melosh 1989, ch. 5, so this is a model, not a fit). */
export const SHOCK_DECAY = 2
/** Fragments closer than this share of the mean distance count as sitting at it, so one at the contact does not take
 * all the melt (authored). */
const CONTACT_FLOOR = .25
/** Resolution of the melt share that keys a shared cooling curve: sixteenths. */
export const MELT_STEPS = 16
/** Most shared curves kept (least recently used leaves first). */
export const CURVE_LIMIT = 128
const HOT_LIMIT = 256, PARENT_LIMIT = 64
/** Seconds after a breakup during which its fracture fronts may still expose a fragment (authored; a world's shell opens
 * in minutes). A record is not cooled before its curve's Draper time plus this. */
export const REVEAL_ALLOWANCE_S = 3600

export interface HeatPoint {x: number, y: number, z?: number}
/** A fragment of a breakup; only `id` is required, the rest refines the melt. Positions in any one length unit, `radiusM`
 * in metres, `mass` in any one mass unit (only ratios count). */
export interface HotFragment {id: number, x?: number, y?: number, z?: number, mass?: number, radiusM?: number}

/** Melt share of each fragment, from the breakup's mean `melt` (`impactMeltShare`). Peak shock pressure falls off as
 * r^−`exponent` from the contact, so the share does too: a fragment at the mean distance gets the mean, nearer ones more
 * up to fully molten, farther ones less down to none. The scale is solved so that the mass-weighted mean over the
 * fragments is exactly `melt`: the energy budget of the breakup does not change, only where it lands. `contact` is the
 * shock origin; without it the fragments' mass-weighted centre stands in for it. Fragments without finite positions, a
 * single fragment and a fully molten breakup all keep the uniform share. Inputs are not changed. */
export function shockMelt(fragments: readonly HotFragment[], melt: number, contact?: HeatPoint, exponent = SHOCK_DECAY): number[] {
  const share = Math.min(1, melt)
  if (!(share > 0)) return fragments.map(() => 0)
  if (share >= 1 || fragments.length < 2) return fragments.map(() => share)
  if (!fragments.every(f => Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.z ?? 0))) return fragments.map(() => share)
  const mass = fragments.map(f => f.mass !== undefined && f.mass > 0 && Number.isFinite(f.mass) ? f.mass : 1)
  const total = mass.reduce((a, b) => a + b, 0)
  let c: Required<HeatPoint>
  if (contact && Number.isFinite(contact.x) && Number.isFinite(contact.y) && Number.isFinite(contact.z ?? 0)) c = {x: contact.x, y: contact.y, z: contact.z ?? 0}
  else {
    c = {x: 0, y: 0, z: 0}
    fragments.forEach((f, i) => {c.x += mass[i] * f.x! / total; c.y += mass[i] * f.y! / total; c.z += mass[i] * (f.z ?? 0) / total})
  }
  const d = fragments.map(f => Math.hypot(f.x! - c.x, f.y! - c.y, (f.z ?? 0) - c.z))
  const mean = d.reduce((a, x, i) => a + mass[i] * x, 0) / total
  if (!(mean > 0)) return fragments.map(() => share)
  const w = d.map(x => (Math.max(x, CONTACT_FLOOR * mean) / mean) ** -exponent)
  const at = (s: number) => w.reduce((a, x, i) => a + mass[i] * Math.min(1, s * x), 0) / total
  // The mass-weighted mean climbs from 0 to 1 with the scale; share lies between.
  let lo = 0, hi = 1 / Math.min(...w)
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (at(mid) < share) lo = mid; else hi = mid
  }
  const s = (lo + hi) / 2
  return w.map(x => Math.min(1, s * x))
}

interface Record {born: number, melt: number, end: number, exposed?: boolean}

export interface ExposedHeat {
  /** Radiating surface temperature, K. */
  surfaceK: number
  /** Display heat, 0 to 1: the melt share scaled by how far the surface is between the Draper point and `MELT_K`. */
  heat: number
}

export interface FragmentCoolingOptions {
  /** Default `IMPACT_MELT`. */
  material?: Partial<CoolingMaterial>
  /** Default `REVEAL_ALLOWANCE_S`. */
  revealAllowanceS?: number
  /** Most shared curves. Default `CURVE_LIMIT`. */
  curveLimit?: number
}

/** Hot impact fragments cooling by radiation (`radiativeCooling`, 'crust' surface: a conducting skin over a convecting
 * interior, Carslaw & Jaeger §2.5). A host reads `curve(fragment)` as the per-fragment cooling curve of its debris. The
 * clock of a fragment starts when its breaking shell exposes it (`exposed` flag of `add`): inside its parent the material
 * does not radiate to space. A record is dropped from the count when its surface falls to the Draper point. Curves are
 * shared by fragments of similar size (radius to a quarter octave) and melt (sixteenths), kept least-recently-used, since
 * the skin temperature over hours does not depend on the size. The melt of a breakup is spread over its fragments by
 * distance from the contact (`shockMelt`). Records of cooled fragments stay for a scrub back in time but do not count and
 * are the first to go when the table is full. Time in seconds. */
export function createFragmentCooling(options: FragmentCoolingOptions = {}) {
  const material = {...IMPACT_MELT, ...options.material}, reveal = options.revealAllowanceS ?? REVEAL_ALLOWANCE_S
  const curveLimit = Math.max(1, options.curveLimit ?? CURVE_LIMIT)
  const curves = new Map<string, CoolingCurve>()
  const hot = new Map<number, Record>()
  const parents = new Map<number, Record>()
  let now = -Infinity, live = 0
  function curveFor(melt: number, radiusM: number) {
    const step = Math.max(1, Math.min(MELT_STEPS, Math.round(melt * MELT_STEPS))), bucket = Math.round(4 * Math.log2(radiusM)), key = step + '|' + bucket
    let c = curves.get(key)
    if (c) {curves.delete(key); curves.set(key, c); return c}
    if (curves.size >= curveLimit) curves.delete(curves.keys().next().value!)
    c = radiativeCooling({temperatureK: MELT_K, meltFraction: step / MELT_STEPS, radiusM: 2 ** (bucket / 4), surface: 'crust', material})
    curves.set(key, c)
    return c
  }
  const radiusOf = (f: {radiusM?: number}) => f.radiusM !== undefined && f.radiusM > 0 && Number.isFinite(f.radiusM) ? f.radiusM : 0
  function recount() {
    live = 0
    for (const r of hot.values()) if (r.end > now) live++
    for (const r of parents.values()) if (r.end > now) live++
  }
  /** Makes room: the cooled record that has been there longest, or else the oldest record. */
  function evict(table: Map<number, Record>, limit: number) {
    if (table.size < limit) return
    let victim: number | undefined
    for (const [id, r] of table) if (r.end <= now) {victim = id; break}
    table.delete(victim ?? table.keys().next().value!)
  }
  return {
    /** Fragments of one breakup at `timeS`. `melt` is the molten share of the pair (`impactMeltShare`), spread over the
     * fragments by `shockMelt`; a fragment whose share rounds to nothing was never molten and gets no curve. `from` names
     * the broken bodies, whose opening fracture fronts expose fresh melt. `contact` is the shock origin when known.
     * `exposed` starts the clock at once (a partial breakup has no parent shell to open). */
    add(fragments: readonly HotFragment[], timeS: number, melt: number, from: readonly number[] = [], contact?: HeatPoint, exposed = false) {
      if (!(melt > 0 && Number.isFinite(timeS))) return
      now = timeS
      const share = Math.min(1, melt), shares = shockMelt(fragments, share, contact)
      for (const id of from) {
        evict(parents, PARENT_LIMIT)
        parents.set(id, {born: timeS, melt: share, end: timeS + reveal})
      }
      fragments.forEach((f, i) => {
        const m = shares[i]
        if (m < .5 / MELT_STEPS) return
        const radiusM = radiusOf(f), cool = radiusM > 0 ? curveFor(m, radiusM).secondsTo(DRAPER_K) : Infinity
        evict(hot, HOT_LIMIT)
        hot.set(f.id, {born: timeS, melt: m, exposed, end: Number.isFinite(cool) ? timeS + cool + (exposed ? 0 : reveal) : Infinity})
      })
      recount()
    },
    /** The cooling curve of a fragment added here, undefined for any other. */
    curve(f: {id: number, radiusM?: number}): CoolingCurve | undefined {
      const h = hot.get(f.id), radiusM = radiusOf(f)
      return h && radiusM > 0 ? curveFor(h.melt, radiusM) : undefined
    },
    /** Surface and display heat of a fragment added with `exposed`, at the clock; undefined before its birth, after it has
     * cooled to the Draper point, or for any other fragment. */
    exposed(f: {id: number, radiusM: number}): ExposedHeat | undefined {
      const h = hot.get(f.id)
      if (!h?.exposed || now < h.born || now >= h.end || !(f.radiusM > 0)) return
      const surfaceK = curveFor(h.melt, radiusOf(f)).at(now - h.born).surfaceK
      if (surfaceK > DRAPER_K) return {surfaceK, heat: h.melt * Math.min(1, (surfaceK - DRAPER_K) / (MELT_K - DRAPER_K))}
    },
    /** Molten share of fragment `id`, for its emissivity as a light source; 0 when it was not made hot here. */
    meltOf(id: number) {return hot.get(id)?.melt ?? 0},
    /** Melt share of a broken body's fracture front, 0 when it did not break hot. */
    melt(id: number) {return parents.get(id)?.melt ?? 0},
    /** The clock: drops records born after `timeS` (a rewind) and counts those still hot at it. */
    sync(timeS: number) {
      if (!Number.isFinite(timeS)) return
      now = timeS
      for (const [id, p] of parents) if (timeS < p.born) parents.delete(id)
      for (const [id, h] of hot) if (timeS < h.born) hot.delete(id)
      recount()
    },
    clear() {hot.clear(); parents.clear(); live = 0},
    /** Records still hot at the clock. Cooled ones stay out of the count, so a host can skip its fireball and glow work. */
    get size() {return live},
    /** Shared curves held. */
    get curves() {return curves.size},
  }
}
