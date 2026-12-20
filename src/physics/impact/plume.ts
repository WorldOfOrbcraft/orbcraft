// Glow of the shock-heated vapor and melt spray thrown up by a breakup, and of the hot ejecta blanket it lays down, in
// SI units: a lifecycle layer over `shockPlume`, `plumeLight` and `blanketLight` (../shockPlume). Migrated from the
// Doomsday engine (`art/plume`) with no game unit, content or renderer: bodies are structural, times are seconds,
// lengths are in the caller's unit (`metresPerUnit`, default 1). Display only: nothing here feeds a simulation.
import {blanketLight,plumeLight,shockPlume,type PlumeLight,type ShockPlume} from '../shockPlume'
import {DRAPER_K,visibleShare} from './cooling'

const G_SI = 6.674e-11

export interface PlumePoint {x: number, y: number, z?: number}
/** A contact as the collision solver reports it: energy and relative speed in SI, and where it happened. */
export interface PlumeHit {
  /** Kinetic energy of the relative motion at contact, J. */
  energyJ: number
  /** Relative speed at contact, m/s. */
  speedMs: number
}
export interface PlumeContact extends PlumeHit, PlumePoint {}
/** What of a world the plume needs. */
export interface PlumeBody extends PlumePoint {
  /** m */
  radiusM: number
  /** kg */
  massKg: number
  /** Bulk density, kg/m³ (the impactor's sets the starting radius). */
  densityKgM3: number
  /** The world's own material: 'gas' and 'star' have no ground. Anything else, or none, is rock. */
  material?: string
}

/** Whether the struck world has a ground for the plume to land on: `rock` for every solid world (an ocean or ice world's
 * bulk is rock too, and a breakup throws its mantle: dome and blanket), `none` for a gas giant or a star, which have no
 * ground at their radius, so the model's surface gravity, ballistic fallback and landed blanket do not apply and no
 * plume is drawn, rather than a silicate dome and a three-hour crust over a cloud deck. */
export function groundOf(material?: string): 'rock' | 'none' {
  return material === 'gas' || material === 'star' ? 'none' : 'rock'
}

/** The plume as `shockPlume` models it: the Rankine–Hugoniot energy jump v²/8 at the contact of like materials, a share of
 * the impact energy (its default 0.1, authored), grey-body radiation from a hemispherical dome rising at half the impact
 * speed under the struck world's surface gravity, the silicate condensation plateau and droplet optical depth, ballistic
 * fallback (ejecta law M(>w) ∝ w^(−3μ), μ = 0.55, Housen & Holsapple 2011; each part lands after 2w/g, Melosh 1989 ch. 6)
 * and the landed material as an ejecta blanket (crust balance of `radiativeCooling`). No atmosphere, expansion work,
 * drag or sideways spread, no conduction into the ground and flat gravity, so flights are short when u²/2g is not small
 * against the world. The impactor (the lighter world) sets the starting radius through its density, the struck (heavier)
 * world the gravity. Undefined for a non-positive input or a world with no ground. Tables of identical impacts are shared
 * (`plumeTables`). */
export function impactPlume(hit: PlumeHit, struck: Pick<PlumeBody, 'radiusM' | 'massKg' | 'material'>, impactor: Pick<PlumeBody, 'densityKgM3'>): ShockPlume | undefined {
  const {energyJ, speedMs} = hit, radius = struck.radiusM, density = impactor.densityKgM3
  if (!(speedMs > 0 && energyJ > 0 && radius > 0 && density > 0 && struck.massKg > 0) || groundOf(struck.material) === 'none') return
  return tabulate(energyJ, speedMs, density, G_SI * struck.massKg / (radius * radius))
}

/** Plume tables held for reuse, least recently used leaving first. */
export const PLUME_TABLE_LIMIT = 32
const tables = new Map<string, ShockPlume>()
/** One impact's plume table is a pure function of four values and takes a millisecond or more to tabulate, so repeats
 * (a replay re-running the same breakup, a rewind, the two cores of a symmetric pair) share one table. The key is the
 * exact numbers: a table is never shared by two different impacts. */
function tabulate(energyJ: number, speedMs: number, densityKgM3: number, gravityMs2: number) {
  const key = energyJ + '|' + speedMs + '|' + densityKgM3 + '|' + gravityMs2
  let plume = tables.get(key)
  if (plume) {tables.delete(key); tables.set(key, plume); return plume}
  plume = shockPlume({energyJ, speedMs, densityKgM3, gravityMs2, fallback: true, blanket: true})
  if (tables.size >= PLUME_TABLE_LIMIT) tables.delete(tables.keys().next().value!)
  tables.set(key, plume)
  return plume
}
/** The shared plume tables: how many are held, and a way to drop them. */
export const plumeTables = {get size() {return tables.size}, clear() {tables.clear()}}

/** Seconds after contact when the dome stops glowing: when its last material lands (`lifetimeS`, 2u/g) or it cools to
 * the Draper point, whichever comes first. Without gravity nothing lands and it ends at the Draper point. */
export const domeEnd = (plume: ShockPlume) => Math.min(plume.lifetimeS, plume.secondsTo(DRAPER_K))
/** Seconds after contact when the ejecta blanket's surface has cooled to the Draper point; 0 without a blanket, or when it
 * does not within the table. */
export const blanketEnd = (plume: ShockPlume) => {
  const end = plume.blanket?.secondsTo(DRAPER_K) ?? 0
  return Number.isFinite(end) ? end : 0
}
/** Seconds after contact when the impact stops glowing: the later of the dome and the blanket. */
export const plumeEnd = (plume: ShockPlume) => Math.max(domeEnd(plume), blanketEnd(plume))

interface Plume {born: number, end: number, origin: PlumePoint, dome: number, plume: ShockPlume, offset: PlumePoint, normal: PlumePoint,
  track?: (timeS: number) => PlumePoint | undefined, last: PlumePoint}

/** Radiated power of a plume at `timeS`, W: its dome while it stands plus the visible part of its blanket; 0 before it is
 * born and after it has cooled. What decides which plume a full table gives up. */
function radiance(p: Plume, timeS: number) {
  if (timeS >= p.end) return 0
  const seconds = Math.max(0, timeS - p.born)
  return (timeS < p.dome ? p.plume.at(seconds).luminosityW : 0) + (p.plume.blanket?.at(seconds).visibleLuminosityW ?? 0)
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(a) + Math.abs(b))

export interface ImpactPlumesOptions {
  /** Most plumes kept. Default 16. */
  limit?: number
  /** Metres per unit of the positions and light radii. Default 1. */
  metresPerUnit?: number
}

/** Plumes of the breakups in view, as point lights on the caller's clock (seconds): the dome until it has fallen back or
 * cooled to the Draper point (`domeEnd`), and the ejecta blanket at the contact from its first landing while its surface
 * is above the Draper point, so the light goes on through the blanket after 2u/g. Both fade out over the onset of visible
 * glow (`visibleShare`) instead of switching off at the Draper point. A rewind drops plumes born later; a plume that has
 * cooled is kept (up to `limit`) and lights again when the clock goes back into its life, and adding the same breakup
 * twice (a replay) leaves one plume. When the table is full the plume that radiates least at the new one's birth leaves,
 * not the oldest. The contact follows the centre of mass of the breakup's pieces (`track`); once they are gone it stays
 * where it was last seen. */
export function createImpactPlumes(options: ImpactPlumesOptions | number = {}) {
  const {limit = 16, metresPerUnit = 1} = typeof options === 'number' ? {limit: options} : options
  if (!(metresPerUnit > 0 && Number.isFinite(metresPerUnit))) throw new RangeError('createImpactPlumes needs positive metresPerUnit')
  const plumes: Plume[] = []
  let clock = -Infinity
  return {
    /** A breakup at `timeS`: its contact, the incoming pair and the track of its pieces (their centre of mass at a
     * time). Nothing is added for a world with no ground or an impact that does not radiate. */
    add(hit: PlumeContact, a: PlumeBody, b: PlumeBody, timeS: number, track?: (timeS: number) => PlumePoint | undefined) {
      const [struck, impactor] = a.massKg >= b.massKg ? [a, b] : [b, a]
      const plume = impactPlume(hit, struck, impactor)
      const end = plume && plumeEnd(plume)
      if (!plume || !end || !Number.isFinite(timeS) || !(end > 0 && Number.isFinite(end))) return
      const contact = {x: hit.x, y: hit.y, z: hit.z ?? 0}
      const normal = {x: contact.x - struck.x, y: contact.y - struck.y, z: contact.z - (struck.z ?? 0)}
      if (!(Math.hypot(normal.x, normal.y, normal.z) > 0)) return
      const centre = track?.(timeS) ?? contact
      const entry: Plume = {born: timeS, origin: contact, end: timeS + end, dome: timeS + domeEnd(plume), plume, normal, track, last: contact,
        offset: {x: contact.x - centre.x, y: contact.y - centre.y, z: contact.z - (centre.z ?? 0)}}
      clock = timeS
      // The same breakup again, as a replay submits it: the one plume, not two lights.
      const same = plumes.findIndex(p => near(p.born, timeS) && near(p.origin.x, contact.x) && near(p.origin.y, contact.y) && near(p.origin.z ?? 0, contact.z))
      if (same >= 0) {plumes[same] = entry; return}
      if (plumes.length >= limit) {
        let victim = 0, least = Infinity
        plumes.forEach((p, i) => {const r = radiance(p, timeS); if (r < least) {least = r; victim = i}})
        plumes.splice(victim, 1)
      }
      plumes.push(entry)
    },
    /** Lights at `timeS`, in the caller's coordinates; drops plumes born after it and keeps those that have cooled. */
    glows(timeS: number): PlumeLight[] {
      const out: PlumeLight[] = []
      if (Number.isFinite(timeS)) clock = timeS
      for (let i = plumes.length; i--;) {
        const p = plumes[i]
        if (timeS < p.born) {plumes.splice(i, 1); continue}
        if (timeS >= p.end) continue
        const centre = p.track?.(timeS)
        if (centre) p.last = {x: centre.x + p.offset.x, y: centre.y + p.offset.y, z: (centre.z ?? 0) + (p.offset.z ?? 0)}
        const seconds = timeS - p.born
        const dome = timeS < p.dome ? plumeLight(p.plume, seconds, p.last, p.normal, metresPerUnit) : undefined
        if (dome && (dome.emissivity *= visibleShare(dome.temperatureK)) > 0) out.push(dome)
        const blanket = blanketLight(p.plume, seconds, p.last, metresPerUnit)
        if (blanket && (blanket.emissivity *= visibleShare(blanket.temperatureK)) > 0) out.push(blanket)
      }
      return out
    },
    /** Moves the clock without asking for lights: drops the plumes born after `timeS` (a rewind). */
    sync(timeS: number) {
      if (!Number.isFinite(timeS)) return
      clock = timeS
      for (let i = plumes.length; i--;) if (timeS < plumes[i].born) plumes.splice(i, 1)
    },
    clear() {plumes.length = 0; clock = -Infinity},
    /** Plumes that have not yet cooled at the clock: what is worth asking for lights. */
    get size() {return plumes.reduce((n, p) => n + (p.end > clock ? 1 : 0), 0)},
  }
}
