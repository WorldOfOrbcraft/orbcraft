// Deterministic planar many-body gravity with continuous collision detection (docs/collisions.md).
//
// Units are the caller's: positions in any length unit L, velocities in L/s, masses in any mass unit M, time in s.
// Pair acceleration on a from b is gravity * m_b * d / (|d|^2 + softening^2)^(3/2), so `gravity` carries the units
// L^3 / (M s^2). The integrator is the velocity Verlet scheme of advanceGravity (./gravity) restricted to the plane:
// half kick, drift, force, half kick. Drifts are straight lines, so collisions inside a drift are solved exactly in
// time (swept circles, earliest first) and no speed can carry one body through another.
//
// Contacts at a relative speed above `splitSpeed` shatter both bodies into fragments returned with the impact; slower
// contacts bounce with `restitution`, or merge when `merge` is set. Free-body outcomes conserve momentum and mass.
// Fixed bodies exchange momentum with their anchors and remain intact.
// Inputs are never written. Fragments use the seeded mulberry32 of core/random, so equal inputs give equal outputs.
//
// When any input body carries `z` or `vz`, the same scheme runs in three dimensions (docs/spatial-orbits.md): spheres,
// swept-sphere contacts and fragments spread over a sphere. The planar path is untouched and gives the same values.
// `passiveIds` (both modes) keep full gravity but take part in no contact, e.g. fragments that must not shatter again.
// 0.29 (docs/sim-0290.md): `passiveGravity: 'sources'` drops the passive-passive pairs from the force sum, and
// `passiveContact: 'merge'` lets a passive body fall into a solid one through the same swept contact test. Both default
// to the 0.28 behaviour. `createCollisionStepper` keeps the world between steps and reuses the step-end forces.
// 0.30 (docs/sim-0300.md): passive-passive gravity by Hill range, Barnes-Hut tree or every K steps (impulse r-RESPA);
// stepper `sync` and `set` for host edits; `passiveMerge` exclusion and identity rules; `disruption.remnant` and
// `disruption.escapeSpeed`. All off by default, with the 0.29 output.
// 0.31 (docs/sim-0310.md): stepper `run` over a whole interval with internal step limits, the open slow cycle as
// serializable state (`cycle`, `sync({cycle})`), and `disruption.outcome: 'speed'` (the law gives only the masses).
// All off by default, with the 0.30 output.
// 0.32 (Doomsday library needs of the 0.31 round): `run` stops when a watched pair comes within a distance, the cycle
// carries a digest of the state it belongs to (a cycle saved with other bodies is not resumed), and `align` does
// nothing without a passive-passive pair.
// 0.33 (Doomsday library needs of the 0.32 round): the watch skips the pairs that cannot have reached their limit since
// they were last measured (a displacement bound, exact at substep ends), `maxDistance` defers the limit function to
// the pairs that come within it, `reuse` keeps a watch from one run to the next, `passive` lets `ids` watch passive
// bodies, `CollisionRun.lastDt` gives the length of the last substep, and the cycle digest reads −0 as 0 (as a JSON
// round trip does).
// 0.34 (Doomsday library needs of the 0.33 round): `watch.inside` hands every pair inside its limit and the substep's
// length to the host after each substep instead of stopping, so a run goes on through a pair that stays inside (moons
// inside a Roche limit) and stops only when the host says so; `run({from})` lets runs share one clock. Off by default,
// with the 0.33 output.
// 0.36: an `align` cut that the run's clock rounds up to `seconds` closes the slow cycle on that substep, so an aligned
// run ends on a cycle boundary (Doomsday library needs of the 0.34 round), and `minFragmentMass` bounds the shatter
// cascade of kept fragments (docs/guides/dynamics.md, docs/releases.md 0.36.0).
import {mulberry32} from '../core/random'
import {orbitalFieldVelocity, validOrbitalField, type OrbitalField} from './orbitalTools'
import {debrisShares, disruptionOutcome, largestRemnantFraction, type DisruptionOptions, type DisruptionOutcome} from './disruption'
import {stepLimitSlots} from './orbitalStep'
import {contactSweep} from './contactSweep'
import {buildGravityTree, mutualAccelerations, treeWork, type GravityTree, type TreeWork} from './gravityTree'
export {debrisShares, disruptionOutcome, largestRemnantFraction, type DisruptionOptions, type DisruptionOutcome, type DisruptionRegime} from './disruption'

export interface OrbitalBody {
  id:number, x:number, y:number, vx:number, vy:number, mass:number, radius:number
  /** Third coordinate, L. Any body with `z` or `vz` switches the call to three dimensions; missing values are 0. */
  z?:number
  /** Third velocity component, L/s. */
  vz?:number
}

export interface CollisionOptions {
  /** Gravitational constant in caller units, L^3/(M s^2). Default 1. Zero turns gravity off. */
  gravity?: number
  /** Plummer softening length L added to every pair distance in the force law. Default 0. */
  softening?: number
  /** Coefficient of restitution of bounces, 0 (sticky) to 1 (elastic). Default 0.5. */
  restitution?: number
  /** Relative contact speed (L/s) above which both bodies shatter. Default 75. Infinity never shatters. */
  splitSpeed?: number
  /** Most fragments of one shatter, integer 1..256. Default 12; the least is min(5, maxFragments). */
  maxFragments?: number
  /** Seed of the fragment pattern. Default 0. */
  seed?: number
  /**
   * Lightest fragment a shatter may make, M (0.36, docs/guides/dynamics.md). A contact whose shatter would
   * make a lighter piece does not shatter: it merges under `merge` or a scaling-law outcome, and bounces otherwise, and
   * the impact carries the floor as `fragmentFloor`. N-body codes with fragmentation keep the body count bounded the
   * same way, with a minimum fragment mass below which no debris is made (Chambers 2013, Icarus 224:43).
   *
   * - `'lineage'` (default): only contacts in which a kept fragment takes part are tested. A fragment carries the mass
   *   of the lightest piece of the breakup of non-fragment bodies that began its line, and a contact may not make a
   *   piece lighter than the larger floor of its two bodies; the pieces it makes inherit that floor. Contacts between
   *   bodies that came out of no shatter are never tested, so a scene whose fragments never shatter again runs as in
   *   0.35, bit for bit. Only a collision stepper keeps fragments: advanceCollisions and trajectory predictions see
   *   none, and run as in 0.35.
   * - A number: the floor of every shatter, whoever takes part. 0 turns the floor off (the 0.35 behaviour, in which
   *   fragments of a stepper can shatter one another without end).
   */
  minFragmentMass?: number | 'lineage'
  /** Below `splitSpeed`, merge the pair into one body (heavier id survives, ties to the lower id) instead of bouncing. */
  merge?: boolean
  /** Share of the impact energy carried by the fragments' motion about their centre of mass, 0..1. Default 0.5. */
  ejecta?: number
  /** Id of the first fragment of this call. Default one more than the largest input id. */
  firstFragmentId?: number
  /** Immovable, intact anchors. They exert normal gravity and deflect moving bodies. */
  fixedIds?: readonly number[]
  /** Local velocity fields sampled on both sides of the collision drift. In 3D they act in XY at the body's (x, y). */
  fields?: readonly OrbitalField[]
  /** Bodies that keep their gravity and inertia but take part in no contact (no bounce, merge, shatter or push-apart). */
  passiveIds?: readonly number[]
  /** Capture both centres and incoming velocities at swept contact. Off by default, also in predictions. */
  captureContact?: boolean
  /** Capture surviving bodies immediately after contact response. Off by default. */
  captureOutgoing?: boolean
  /**
   * Decide each free contact with the scaling laws of gravity-dominated bodies (disruption.ts, Leinhardt and Stewart
   * 2012) instead of `splitSpeed` and `merge`: merge below the mutual escape speed, hit-and-run for grazing contacts
   * under the disruption threshold, otherwise a largest remnant of the predicted mass plus power-law debris. `true`
   * uses the defaults. Needs `gravity` > 0; without it the speed rules apply. Off by default.
   */
  disruption?: boolean | DisruptionOptions
  /**
   * Gravity of passive bodies. `'full'` (default) keeps every pair. `'sources'` drops the pairs in which both bodies
   * are passive: a passive body is pulled by, and pulls back on, every non-passive body only, so the work is
   * O(N_solid x N) instead of O(N^2). Momentum and angular momentum stay exact; the conserved energy is the one whose
   * potential omits the passive-passive pairs (docs/sim-0290.md, section 2).
   */
  passiveGravity?: 'full' | 'sources' | PassiveGravityRange
  /**
   * Gravity among the non-passive bodies (0.38, docs/guides/dynamics.md). `'pairs'` (default) sums every pair, as in
   * 0.37, bit for bit. `{tree: theta}` takes these forces from a Barnes-Hut octree walked once per leaf of up to 16
   * bodies: a cell acts as a point mass at its centre of mass when it is farther than l / theta + δ from every body of
   * the leaf and no body in it can touch one of them, the opening test of `passiveGravity: {tree}`. Under
   * `passiveGravity: 'full'` the tree holds every live body (passive bodies pull like the others there); under the other
   * modes it holds the non-passive bodies, solid-passive pairs stay exact and passive-passive pairs follow
   * `passiveGravity`. `{tree: 0}` opens every cell: the exact sum in another order.
   *
   * Error bound, before rounding: each accepted cell with mass distribution B2 = Σ m_k |s_k|² about its centre of
   * mass and farthest body b_max errs on a body d away by at most 3 G B2 / ((d − b_max)² + softening²)², and a body's
   * error is at most the sum over its accepted cells; `collisionAccelerations` returns that sum as `bound`. Forces are
   * one-sided, so momentum drifts by at most Σ m_i bound_i per unit time. Pays from a few hundred bodies on.
   *
   * `{tree: theta, symmetric: true}` (0.39): an accepted pair of cells A, B gives each the other's monopole field
   * expanded to first order about its own centre of mass, G M_B (g(R) − J(R) s), so A takes G M_A M_B g(R) and B the
   * opposite (Dehnen 2000, 2002). Every accepted pair, like every exact pair, conserves momentum, which then stays put
   * up to rounding. The expansions are summed per cell and passed down the tree once, so a pair of cells costs the same
   * however many bodies they hold. Same cells and opening test; the error of a body of A adds the expansion's
   * remainder: at most 3 G (B2_B / ((|R| − b_A − b_B)² + ε²)² + M_B b_A² / ((|R| − b_A)² + ε²)²) per accepted pair,
   * returned as `bound`. Off by default: `{tree: theta}` keeps the 0.38 forces.
   */
  activeGravity?: 'pairs' | {tree: number, symmetric?: boolean}
  /**
   * Contacts of passive bodies. `'none'` (default) keeps them out of every contact. `'merge'` absorbs a passive body
   * into a non-passive one it touches inside the drift: the same swept-sphere test as solid contacts, so no speed
   * carries it through, and a passive body that starts the step inside a solid one is absorbed at once. Mass, centre
   * of mass and momentum are kept; the solid keeps its id and its radius grows with the added volume. A fixed solid
   * keeps its position and zero velocity. Passive bodies never touch each other. The impact has kind `'merge'`.
   */
  passiveContact?: 'none' | 'merge'
  /**
   * Rules of passive merges (0.30, docs/sim-0300.md §4); only used with `passiveContact: 'merge'`. Without it merges
   * are those of 0.29.
   */
  passiveMerge?: PassiveMergeRules
}

/**
 * Passive-passive gravity between `'sources'` (none) and `'full'` (all pairs), docs/sim-0300.md §2. Solid pairs and
 * solid-passive pairs are always exact, as in `'sources'`.
 *
 * - `{hill: k}`: two passive bodies pull each other while closer than k times the larger of their Hill radii,
 *   r_H = a (m / (3 M))^(1/3) (Hill 1878; Murray and Dermott 1999 §3.13), where M and a are the mass of and the distance
 *   to the solid body that pulls hardest on the passive body. Within r_H the pair's mutual pull exceeds the tide of
 *   that solid. Pair forces stay equal and opposite, so momentum and angular momentum are exact; the energy jumps by
 *   G m_i m_j / d when a pair crosses the range.
 * - `{tree: theta}`: Barnes-Hut (Barnes and Hut 1986) over the passive bodies. A cell of side l whose centre of mass
 *   is d away and δ from its geometric centre acts as a point mass when d > l / theta + δ (Barnes 1994; Salmon and
 *   Warren 1994) and no body of the cell can touch the probe (d > b_max + r_max + r, b_max the farthest body from the
 *   centre of mass), since the pair law floors the separation at r_i + r_j; other cells are opened, and leaves use the
 *   exact pair law. `{tree: 0}` opens every cell: the exact sum in another order. Forces are one-sided, so momentum
 *   drifts at the size of the force error (docs/sim-0300.md §2 gives measured bounds).
 * - `{every: K}`: every pair is kept, but the passive-passive forces are evaluated once per cycle of K steps and
 *   applied as two half impulses of K dt / 2 at the ends of the cycle, impulse r-RESPA (Tuckerman, Berne and Martyna
 *   1992; Grubmüller et al. 1991). The step stays symplectic and time-reversible, the pair forces equal and opposite, so
 *   momentum and angular momentum are exact and the energy error bounded; the method needs K dt well below the
 *   mutual time scale of the passive bodies, √(d³ / G m). Only a collision stepper and trajectory predictions run
 *   cycles; a single advanceCollisions call is one cycle of K = 1 (the full sum). Mid-cycle velocities include the
 *   opening half impulse; a change of the body set ends the cycle (docs/sim-0300.md §2).
 */
export type PassiveGravityRange = {hill: number} | {tree: number} | {every: number}

export interface PassiveMergeRules {
  /** Ids that take no part in passive merges, absorbing or absorbed (e.g. pinned pieces), or a test on the id. */
  exclude?: readonly number[] | ((id: number) => boolean)
  /**
   * Id of the merged body. `'solid'` (default) keeps the solid's id, as in 0.29. `'heavier'` takes the id of the more
   * massive of the two (the solid's on a tie). A function receives both bodies before the merge (solid first) and
   * returns one of their ids. The merged body stays solid and in the solid's slot either way.
   */
  identity?: 'solid' | 'heavier' | ((solid: OrbitalBody, passive: OrbitalBody) => number)
}

export type OrbitalImpactKind = 'bounce' | 'merge' | 'shatter'

export interface OrbitalImpact {
  /** Source ids; `a` is the earlier of the two in the input order. */
  a: number
  b: number
  /** Contact point, on the line of centres at the surface of `a`. */
  x: number
  y: number
  /** Third coordinate of the contact point; present only in a three-dimensional call. */
  z?: number
  /** Magnitude of the relative velocity at contact, L/s. */
  speed: number
  /** Kinetic energy of the relative motion at contact, 1/2 * reduced mass * speed^2. */
  energy: number
  /** Shatter fragments (not in the returned bodies); empty for a bounce or merge. */
  fragments: OrbitalBody[]
  /** Independent snapshots, before restitution, merging or fragmentation. */
  incoming?: readonly [OrbitalBody, OrbitalBody]
  /** Independent snapshots at contact after response. Shatter outputs are in `fragments`. */
  outgoing?: readonly OrbitalBody[]
  kind: OrbitalImpactKind
  /** Approach speed along the line of centres at contact, L/s (>= 0). */
  normalSpeed: number
  /** Seconds into the step at which the contact happened, 0..dt. */
  time: number
  /** Surviving id of a merge. */
  merged?: number
  /** Scaling-law outcome, present when `disruption` decided the contact. */
  disruption?: DisruptionOutcome
  /** Passive merge under `passiveMerge`: the id of the more massive of the two before the merge (the solid's on a tie). */
  heavier?: number
  /** Passive merge under `passiveMerge`: the id the passive body had. */
  absorbed?: number
  /** Disruption with `disruption.remnant`: the id of the largest remnant among `fragments` (always the first). */
  remnant?: number
  /** The fragment floor that kept this contact from shattering (0.36, `minFragmentMass`); `kind` is then the slower
   * contact's, a merge or a bounce. */
  fragmentFloor?: number
}

export interface CollisionStep {
  bodies: OrbitalBody[]
  impacts: OrbitalImpact[]
  /** One more than the largest id used, fragments included: pass it as `firstFragmentId` to keep ids unique. */
  nextId: number
}

interface Settings {
  gravity: number, softening: number, soft2: number, restitution: number, splitSpeed: number, minFragments: number, maxFragments: number
  seed: number, merge: boolean, ejecta: number, captureContact: boolean, captureOutgoing: boolean
  /** minFragmentMass as a number; -1 for 'lineage'. */
  fragmentFloor: number
  fields: readonly OrbitalField[]
  disruption: DisruptionOptions | null
  /** passiveGravity: 0 'full', 1 'sources', 2 hill range, 3 tree, 4 every K steps */
  passiveMode: 0 | 1 | 2 | 3 | 4
  /** Hill multiple k, opening angle theta or cycle length K of passiveMode 2, 3 and 4. */
  passiveParam: number
  /** activeGravity {tree: theta}: theta; -1 for 'pairs'. */
  activeTree: number
  /** activeGravity {symmetric: true}: cell pairs by mutual field expansions (0.39). */
  activeSymmetric: boolean
  /** passiveContact 'merge' */
  absorb: boolean
  /** passiveMerge: excluded ids and the identity rule; null without the option. */
  mergeRules: {exclude: ((id: number) => boolean) | null, identity: PassiveMergeRules['identity']} | null
  /** disruption.remnant: the largest remnant is reported (and kept solid by a stepper). */
  remnant: boolean
}

/** Structure-of-arrays world. Slots never move within a step; merged and shattered bodies are marked dead. `solid` is
 * alive and not passive: the contact loops read it instead of `alive`. `passive` marks passive slots whether alive or
 * not. `z`, `vz` and `az` exist only in a three-dimensional world. Arrays may be longer than `n` (stepper capacity). */
interface World {
  n: number, id: number[], x: Float64Array, y: Float64Array, vx: Float64Array, vy: Float64Array
  m: Float64Array, r: Float64Array, ax: Float64Array, ay: Float64Array, t: Float64Array, ver: Uint32Array, alive: Uint8Array
  fixed: Uint8Array, solid: Uint8Array, passive: Uint8Array
  z: Float64Array | null, vz: Float64Array | null, az: Float64Array | null
  nextId: number
  /** passiveGravity {every: K}: slow (passive-passive) accelerations, steps taken in the open cycle, the cycle length
   * this world runs (1 for advanceCollisions), its elapsed time and opening impulse, and whether `bx..bz` hold the
   * slow forces of the current positions. */
  bx: Float64Array, by: Float64Array, bz: Float64Array
  phase: number, cycle: number, cycleTime: number, opened: number, slowFresh: boolean
  /** Fragment floor of each slot (0.36, `minFragmentMass: 'lineage'`): 0 for a body that came out of no shatter. */
  floor: Float64Array
  /** Trees and walk lists of `passiveGravity: {tree}` and `activeGravity: {tree}`, kept between force evaluations. */
  passiveTree: GravityTree | null, activeTree: GravityTree | null, work: TreeWork | null
  /** collisionAccelerations: the error bound of `activeGravity: {tree}` per slot, filled by the next forces call. */
  bound: Float64Array | null
  /** The last x order of the contact sweeps (sortSlots), the start of the next sort. */
  sorted: Int32Array | null, sortedCount: number
  /** Floors of the fragments of the current step, in the order of the impacts' fragments, for a stepper to keep. */
  born: number[]
}

function settings(o: CollisionOptions = {}): Settings {
  const {gravity = 1, softening = 0, restitution = 0.5, splitSpeed = 75, maxFragments = 12, seed = 0, merge = false, ejecta = 0.5, fields = []} = o
  if (!(Number.isFinite(gravity) && gravity >= 0)) throw new RangeError('gravity must be finite and non-negative')
  if (!(Number.isFinite(softening) && softening >= 0)) throw new RangeError('softening must be finite and non-negative')
  if (!(restitution >= 0 && restitution <= 1)) throw new RangeError('restitution must be in 0..1')
  if (!(splitSpeed >= 0)) throw new RangeError('splitSpeed must be non-negative')
  if (!(Number.isInteger(maxFragments) && maxFragments >= 1 && maxFragments <= 256)) throw new RangeError('maxFragments must be an integer in 1..256')
  if (!Number.isFinite(seed)) throw new RangeError('seed must be finite')
  if (!(ejecta >= 0 && ejecta <= 1)) throw new RangeError('ejecta must be in 0..1')
  const {minFragmentMass = 'lineage'} = o
  if (minFragmentMass !== 'lineage' && !(typeof minFragmentMass === 'number' && Number.isFinite(minFragmentMass) && minFragmentMass >= 0))
    throw new RangeError("minFragmentMass must be 'lineage' or a finite non-negative number")
  fields.forEach(validOrbitalField)
  const {passiveGravity = 'full', passiveContact = 'none'} = o
  let passiveMode: Settings['passiveMode'] = 0, passiveParam = 0
  if (passiveGravity === 'sources') passiveMode = 1
  else if (typeof passiveGravity === 'object' && passiveGravity && 'hill' in passiveGravity) {
    passiveMode = 2; passiveParam = passiveGravity.hill
    if (!(passiveParam > 0)) throw new RangeError('passiveGravity.hill must be positive')
  } else if (typeof passiveGravity === 'object' && passiveGravity && 'tree' in passiveGravity) {
    passiveMode = 3; passiveParam = passiveGravity.tree
    if (!(Number.isFinite(passiveParam) && passiveParam >= 0)) throw new RangeError('passiveGravity.tree must be finite and non-negative')
  } else if (typeof passiveGravity === 'object' && passiveGravity && 'every' in passiveGravity) {
    passiveMode = 4; passiveParam = passiveGravity.every
    if (!(Number.isSafeInteger(passiveParam) && passiveParam >= 1)) throw new RangeError('passiveGravity.every must be a positive integer')
  } else if (passiveGravity !== 'full') throw new RangeError("passiveGravity must be 'full', 'sources', {hill} or {tree}")
  if (passiveContact !== 'none' && passiveContact !== 'merge') throw new RangeError("passiveContact must be 'none' or 'merge'")
  const {activeGravity = 'pairs'} = o
  let activeTree = -1, activeSymmetric = false
  if (typeof activeGravity === 'object' && activeGravity && 'tree' in activeGravity) {
    activeTree = activeGravity.tree
    if (!(Number.isFinite(activeTree) && activeTree >= 0)) throw new RangeError('activeGravity.tree must be finite and non-negative')
    const {symmetric = false} = activeGravity
    if (typeof symmetric !== 'boolean') throw new RangeError('activeGravity.symmetric must be a boolean')
    activeSymmetric = symmetric
  } else if (activeGravity !== 'pairs') throw new RangeError("activeGravity must be 'pairs' or {tree}")
  const disruption = o.disruption === true ? {} : o.disruption ? {...o.disruption} : null
  if (disruption) for (const key of ['cStar', 'muBar', 'density'] as const) {
    const v = disruption[key]
    if (v !== undefined && !(Number.isFinite(v) && v > 0)) throw new RangeError(`disruption.${key} must be positive`)
  }
  if (disruption?.outcome !== undefined && disruption.outcome !== 'law' && disruption.outcome !== 'speed') throw new RangeError("disruption.outcome must be 'law' or 'speed'")
  if (disruption?.escapeSpeed !== undefined && !(Number.isFinite(disruption.escapeSpeed) && disruption.escapeSpeed >= 0))
    throw new RangeError('disruption.escapeSpeed must be finite and non-negative')
  let mergeRules: Settings['mergeRules'] = null
  if (o.passiveMerge) {
    const {exclude, identity = 'solid'} = o.passiveMerge
    if (identity !== 'solid' && identity !== 'heavier' && typeof identity !== 'function') throw new RangeError("passiveMerge.identity must be 'solid', 'heavier' or a function")
    let test: ((id: number) => boolean) | null = null
    if (typeof exclude === 'function') test = exclude
    else if (exclude?.length) {const set = new Set(exclude); test = id => set.has(id)}
    mergeRules = {exclude: test, identity}
  }
  return {gravity, softening, soft2: softening * softening, restitution, splitSpeed, minFragments: Math.min(5, maxFragments), maxFragments, seed, merge, ejecta, fields, captureContact: !!o.captureContact, disruption,
    captureOutgoing: !!o.captureOutgoing, fragmentFloor: minFragmentMass === 'lineage' ? -1 : minFragmentMass,
    passiveMode, passiveParam, activeTree, activeSymmetric, absorb: passiveContact === 'merge', mergeRules, remnant: !!disruption?.remnant}
}

function alloc(capacity: number, three: boolean): World {
  const f = () => new Float64Array(capacity)
  return {n: 0, id: [], x: f(), y: f(), vx: f(), vy: f(), m: f(), r: f(), ax: f(), ay: f(), t: f(),
    ver: new Uint32Array(capacity), alive: new Uint8Array(capacity), fixed: new Uint8Array(capacity), solid: new Uint8Array(capacity),
    passive: new Uint8Array(capacity), z: three ? f() : null, vz: three ? f() : null, az: three ? f() : null, nextId: 0,
    bx: f(), by: f(), bz: f(), phase: 0, cycle: 1, cycleTime: 0, opened: 0, slowFresh: false, floor: f(), born: [],
    passiveTree: null, activeTree: null, work: null, bound: null, sorted: null, sortedCount: 0}
}

/** Validates body b and writes it to slot i as a live body. The id must already be known to be unique. */
function put(w: World, i: number, b: OrbitalBody, fixed: boolean, passive: boolean) {
  if (![b.x, b.y, b.vx, b.vy].every(Number.isFinite)) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
  if (!(Number.isFinite(b.mass) && b.mass > 0 && Number.isFinite(b.radius) && b.radius > 0)) throw new RangeError(`Body ${b.id}: mass and radius must be positive`)
  w.fixed[i] = Number(fixed)
  w.id[i] = b.id; w.x[i] = b.x; w.y[i] = b.y; w.vx[i] = fixed ? 0 : b.vx; w.vy[i] = fixed ? 0 : b.vy
  w.m[i] = b.mass; w.r[i] = b.radius; w.ax[i] = w.ay[i] = w.t[i] = 0
  w.alive[i] = 1; w.solid[i] = passive ? 0 : 1; w.passive[i] = Number(passive); w.floor[i] = 0
  if (w.z) {
    const z = b.z ?? 0, vz = b.vz ?? 0
    if (!(Number.isFinite(z) && Number.isFinite(vz))) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
    w.z[i] = z; w.vz![i] = fixed ? 0 : vz; w.az![i] = 0
  }
}

function load(bodies: readonly OrbitalBody[], options?: CollisionOptions, spatial = false): World {
  const n = bodies.length
  let three = spatial
  if (!three) for (const b of bodies) if (b.z !== undefined || b.vz !== undefined) {three = true; break}
  const w = alloc(n, three)
  w.n = n
  const fixed = new Set(options?.fixedIds), passive = new Set(options?.passiveIds)
  const seen = new Set<number>()
  let top = -Infinity
  bodies.forEach((b, i) => {
    if (!Number.isSafeInteger(b.id) || seen.has(b.id)) throw new RangeError(`Body ${i}: id must be a unique safe integer`)
    put(w, i, b, fixed.has(b.id), passive.has(b.id))
    seen.add(b.id); top = Math.max(top, b.id)
  })
  const first = options?.firstFragmentId
  if (first !== undefined && !Number.isSafeInteger(first)) throw new RangeError('firstFragmentId must be a safe integer')
  w.nextId = first ?? (n ? top + 1 : 0)
  return w
}

/** Acceleration of a small probe in the same softened field as the collision step. */
export function orbitalField(bodies: readonly OrbitalBody[], x: number, y: number,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}): [number,number] {
  if (![gravity,softening,x,y].every(Number.isFinite) || gravity<0 || softening<0)
    throw new RangeError('Expected finite field coordinates, non-negative gravity and softening')
  let ax=0, ay=0
  for (const b of bodies) {
    const dx=b.x-x, dy=b.y-y, d2=Math.max(dx*dx+dy*dy,b.radius*b.radius)+softening*softening
    const k=gravity*b.mass/(d2*Math.sqrt(d2))
    ax+=dx*k
    ay+=dy*k
  }
  return [ax,ay]
}

/** orbitalField in three dimensions; a body without `z` sits at z = 0. */
export function orbitalField3(bodies: readonly OrbitalBody[], x: number, y: number, z: number,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}): [number,number,number] {
  if (![gravity,softening,x,y,z].every(Number.isFinite) || gravity<0 || softening<0)
    throw new RangeError('Expected finite field coordinates, non-negative gravity and softening')
  let ax=0, ay=0, az=0
  for (const b of bodies) {
    const dx=b.x-x, dy=b.y-y, dz=(b.z ?? 0)-z, d2=Math.max(dx*dx+dy*dy+dz*dz,b.radius*b.radius)+softening*softening
    const k=gravity*b.mass/(d2*Math.sqrt(d2))
    ax+=dx*k; ay+=dy*k; az+=dz*k
  }
  return [ax,ay,az]
}

/** Instantaneous two-body circular velocity for a satellite at (x,y). Other attractors are not included.
 * In a y-down orbital plane the positive tangent at the rightmost point points down. */
export function circularLaunch(primary: OrbitalBody, satellite: Pick<OrbitalBody, 'x'|'y'|'mass'|'radius'>,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}, reverse=false): [number,number] {
  const dx=satellite.x-primary.x, dy=satellite.y-primary.y, d2=dx*dx+dy*dy
  if (![d2,primary.vx,primary.vy,primary.mass,satellite.mass,primary.radius,satellite.radius,gravity,softening].every(Number.isFinite)
      || Math.sqrt(d2)<=primary.radius+satellite.radius || primary.mass<=0 || satellite.mass<0 ||
      primary.radius<0 || satellite.radius<0 || !(d2>0) || gravity<0 || softening<0)
    throw new RangeError('A circular launch requires finite, separated bodies and non-negative gravity and softening')
  const softened=d2+softening*softening
  const omega=(reverse?-1:1)*Math.sqrt(gravity*(primary.mass+satellite.mass)/(softened*Math.sqrt(softened)))
  return [primary.vx-dy*omega,primary.vy+dx*omega]
}

/** Pairwise accelerations. Overlapping pairs pull as if touching, so the force stays bounded without softening. */
function forces(w: World, s: Settings) {
  if (s.activeTree >= 0 && s.gravity) return treeForces(w, s)
  if (s.passiveMode && s.gravity && forcesSources(w, s)) {
    if (s.passiveMode === 2) hillPairs(w, s)
    else if (s.passiveMode === 3) treePairs(w, s)
    // Mode 4: the passive-passive pairs are the slow forces of slowForces.
    return
  }
  if (w.z) return forces3(w, s)
  const {n, x, y, m, r, ax, ay, alive} = w
  ax.fill(0); ay.fill(0)
  if (!s.gravity) return
  // 0.38: slot i's sums run in locals that start from ax[i] and ay[i]; no other write reaches them inside the j loop
  // (j > i), so every rounding is the one of `ax[i] += k * m[j] * dx`, bit for bit.
  const G = s.gravity, soft2 = s.soft2
  for (let i = 0; i < n; i++) if (alive[i]) {
    const xi = x[i], yi = y[i], mi = m[i], ri = r[i]
    let sx = ax[i], sy = ay[i]
    for (let j = i + 1; j < n; j++) if (alive[j]) {
      const dx = x[j] - xi, dy = y[j] - yi, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy, touch * touch) + soft2
      const k = G / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy
      ax[j] -= ki * dx; ay[j] -= ki * dy
    }
    ax[i] = sx; ay[i] = sy
  }
}

function forces3(w: World, s: Settings) {
  const {n, x, y, m, r, ax, ay, alive} = w, z = w.z!, az = w.az!
  ax.fill(0); ay.fill(0); az.fill(0)
  if (!s.gravity) return
  const G = s.gravity, soft2 = s.soft2
  for (let i = 0; i < n; i++) if (alive[i]) {
    const xi = x[i], yi = y[i], zi = z[i], mi = m[i], ri = r[i]
    let sx = 0, sy = 0, sz = 0
    for (let j = i + 1; j < n; j++) if (alive[j]) {
      const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + soft2
      const k = G / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy; sz += kj * dz
      ax[j] -= ki * dx; ay[j] -= ki * dy; az[j] -= ki * dz
    }
    ax[i] += sx; ay[i] += sy; az[i] += sz
  }
}

/** Forces under activeGravity {tree}: the tree over every live body ('full', or no passive body alive), else over
 * the solid bodies, then solid-passive pairs exactly (each solid against the passive bodies in slot order) and the
 * passive-passive pairs of passiveGravity. */
function treeForces(w: World, s: Settings) {
  const {x, y, m, r, ax, ay} = w, z = w.z, az = w.az, {act, pas} = partition(w)
  ax.fill(0); ay.fill(0); az?.fill(0)
  const all = !s.passiveMode || !pas.length
  let slots = act
  if (all && pas.length) {slots = []; for (let i = 0; i < w.n; i++) if (w.alive[i]) slots.push(i)}
  const t = w.activeTree = buildGravityTree(x, y, z, m, r, slots, s.activeTree, 16, w.activeTree ?? undefined)
  mutualAccelerations(t, x, y, z, m, r, s.gravity, s.soft2, ax, ay, az, w.work ??= treeWork(), w.bound, s.activeSymmetric)
  if (all) return
  for (const i of act) for (const j of pas) pairForce(w, s, i, j)
  if (s.passiveMode === 2) hillPairs(w, s)
  else if (s.passiveMode === 3) treePairs(w, s)
}

/** Forces of passiveGravity 'sources': solid-solid pairs in slot order, then each solid against every passive body.
 * Passive-passive pairs are skipped. Returns false, computing nothing, when no passive body is alive, so the full
 * path (and its exact summation order) runs instead. */
function forcesSources(w: World, s: Settings): boolean {
  const {n, x, y, m, r, ax, ay, alive, passive} = w, z = w.z, az = w.az
  const act: number[] = [], pas: number[] = []
  for (let i = 0; i < n; i++) if (alive[i]) (passive[i] ? pas : act).push(i)
  if (!pas.length) return false
  ax.fill(0); ay.fill(0); az?.fill(0)
  for (let a = 0; a < act.length; a++) {
    const i = act[a], xi = x[i], yi = y[i], zi = z ? z[i] : 0, mi = m[i], ri = r[i]
    let sx = 0, sy = 0, sz = 0
    for (let b = a + 1; b < act.length + pas.length; b++) {
      const j = b < act.length ? act[b] : pas[b - act.length]
      const dx = x[j] - xi, dy = y[j] - yi, dz = z ? z[j] - zi : 0, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + s.soft2
      const k = s.gravity / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy; sz += kj * dz
      ax[j] -= ki * dx; ay[j] -= ki * dy
      if (az) az[j] -= ki * dz
    }
    ax[i] += sx; ay[i] += sy
    if (az) az[i] += sz
  }
  return true
}

/** Live solid and passive slots in slot order. */
function partition(w: World) {
  const act: number[] = [], pas: number[] = []
  for (let i = 0; i < w.n; i++) if (w.alive[i]) (w.passive[i] ? pas : act).push(i)
  return {act, pas}
}

/** Exact pair force of slots i and j added to both (the law of `forces`). */
function pairForce(w: World, s: Settings, i: number, j: number) {
  const {x, y, m, r, ax, ay} = w, z = w.z, az = w.az
  const dx = x[j] - x[i], dy = y[j] - y[i], dz = z ? z[j] - z[i] : 0, touch = r[i] + r[j]
  const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + s.soft2
  const k = s.gravity / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * m[i]
  ax[i] += kj * dx; ay[i] += kj * dy
  ax[j] -= ki * dx; ay[j] -= ki * dy
  if (az) {az[i] += kj * dz; az[j] -= ki * dz}
}

/**
 * Passive-passive pairs within `k` Hill radii (passiveGravity {hill: k}), added after forcesSources. Each passive body's
 * Hill radius a (m / 3M)^(1/3) comes from the solid that pulls hardest on it; a pair is in range when closer than k
 * times the larger of the two. Candidates come from a sort-and-sweep along the widest axis over intervals of half-width
 * k r_H, which contain every pair in range; the sweep order is fixed by the slot order.
 */
function hillPairs(w: World, s: Settings) {
  const {x, y, m} = w, z = w.z, {act, pas} = partition(w), np = pas.length
  if (np < 2) return
  const k = s.passiveParam, g = new Float64Array(np)
  for (let p = 0; p < np; p++) {
    const j = pas[p]
    let best = -1, bd2 = 0, bm = 0
    for (const i of act) {
      const dx = x[j] - x[i], dy = y[j] - y[i], dz = z ? z[j] - z[i] : 0, d2 = dx * dx + dy * dy + dz * dz
      const pull = d2 > 0 ? m[i] / d2 : Infinity
      if (pull > best) {best = pull; bd2 = d2; bm = m[i]}
    }
    // Range k r_H; without a solid every pair is in range.
    g[p] = best < 0 ? Infinity : k * Math.sqrt(bd2) * Math.cbrt(m[j] / (3 * bm))
  }
  // Sweep axis: the widest extent of the passive bodies.
  let axis: Float64Array = x, span = -1
  for (const c of z ? [x, y, z] : [x, y]) {
    let lo = Infinity, hi = -Infinity
    for (const j of pas) {if (c[j] < lo) lo = c[j]; if (c[j] > hi) hi = c[j]}
    if (hi - lo > span) {span = hi - lo; axis = c}
  }
  const lo = new Float64Array(np), hi = new Float64Array(np), order = new Int32Array(np)
  for (let p = 0; p < np; p++) {const c = axis[pas[p]]; lo[p] = c - g[p]; hi[p] = c + g[p]; order[p] = p}
  order.sort((a, b) => lo[a] - lo[b] || a - b)
  const open: number[] = []
  for (const p of order) {
    let kept = 0
    for (const q of open) if (hi[q] >= lo[p]) open[kept++] = q
    open.length = kept
    for (const q of open) {
      const a = Math.min(p, q), b = Math.max(p, q), i = pas[a], j = pas[b]
      const dx = x[j] - x[i], dy = y[j] - y[i], dz = z ? z[j] - z[i] : 0
      const range = g[a] > g[b] ? g[a] : g[b]
      if (dx * dx + dy * dy + dz * dz < range * range) pairForce(w, s, i, j)
    }
    open.push(p)
  }
}

/** Barnes-Hut octree over the passive bodies (passiveGravity {tree: theta}), added after forcesSources: a walk per
 * body over the tree of ./gravityTree (leaves of up to 8 bodies). */
function treePairs(w: World, s: Settings) {
  const {x, y, m, r, ax, ay} = w, az = w.az, z = w.z, {pas} = partition(w), np = pas.length
  if (np < 2) return
  const G = s.gravity, soft2 = s.soft2
  const t = w.passiveTree = buildGravityTree(x, y, z, m, r, pas, s.passiveParam, 8, w.passiveTree ?? undefined)
  const {perm, mass, cx, cy, cz, open, first, count, leaf} = t
  const stack = new Int32Array(8 * 42)
  for (const i of pas) {
    const xi = x[i], yi = y[i], zi = z ? z[i] : 0, ri = r[i]
    let sx = 0, sy = 0, sz = 0, top = 0
    stack[top++] = 0
    while (top) {
      const node = stack[--top]
      const dx = cx[node] - xi, dy = cy[node] - yi, dz = cz[node] - zi, d2 = dx * dx + dy * dy + dz * dz
      const far = open[node] + ri
      if (d2 > far * far) {
        const e2 = d2 + soft2, k = G * mass[node] / (e2 * Math.sqrt(e2))
        sx += k * dx; sy += k * dy; sz += k * dz
      } else if (leaf[node]) {
        for (let c = first[node], end = c + count[node]; c < end; c++) {
          const j = perm[c]
          if (j === i) continue
          const ex = x[j] - xi, ey = y[j] - yi, ez = (z ? z[j] : 0) - zi, touch = ri + r[j]
          const e2 = Math.max(ex * ex + ey * ey + ez * ez, touch * touch) + soft2, k = G * m[j] / (e2 * Math.sqrt(e2))
          sx += k * ex; sy += k * ey; sz += k * ez
        }
      } else for (let c = first[node] + count[node] - 1; c >= first[node]; c--) stack[top++] = c
    }
    ax[i] += sx; ay[i] += sy
    if (az) az[i] += sz
  }
}

/** Passive-passive pair accelerations of passiveGravity {every: K}, into bx, by, bz, pairs in slot order. */
function slowForces(w: World, s: Settings) {
  const {x, y, m, r, bx, by, bz} = w, z = w.z, {pas} = partition(w)
  bx.fill(0); by.fill(0); bz.fill(0)
  w.slowFresh = true
  if (!s.gravity) return
  for (let a = 0; a < pas.length; a++) {
    const i = pas[a], xi = x[i], yi = y[i], zi = z ? z[i] : 0, mi = m[i], ri = r[i]
    let sx = 0, sy = 0, sz = 0
    for (let b = a + 1; b < pas.length; b++) {
      const j = pas[b], dx = x[j] - xi, dy = y[j] - yi, dz = z ? z[j] - zi : 0, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + s.soft2
      const k = s.gravity / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy; sz += kj * dz
      bx[j] -= ki * dx; by[j] -= ki * dy; bz[j] -= ki * dz
    }
    bx[i] += sx; by[i] += sy; bz[i] += sz
  }
}

function slowKick(w: World, seconds: number) {
  const {n, alive, fixed, vx, vy, bx, by, bz} = w, vz = w.vz
  for (let i = 0; i < n; i++) if (alive[i] && !fixed[i]) {
    vx[i] += bx[i] * seconds; vy[i] += by[i] * seconds
    if (vz) vz[i] += bz[i] * seconds
  }
}

/** Closes an open cycle of passiveGravity {every: K}: slow forces at the current positions, then the closing impulse,
 * so that the cycle's slow impulse is its elapsed time times the mean of the forces at both ends. */
function closeCycle(w: World, s: Settings) {
  if (!w.phase) return
  slowForces(w, s)
  slowKick(w, w.cycleTime - w.opened)
  w.phase = 0; w.cycleTime = 0; w.opened = 0
}

// Binary heap of candidate contacts ordered by (time, i, j); entries carry the body versions they were computed for.
interface Contact {time: number, i: number, j: number, vi: number, vj: number}
const before = (a: Contact, b: Contact) => a.time < b.time || (a.time === b.time && (a.i < b.i || (a.i === b.i && a.j < b.j)))
function push(heap: Contact[], c: Contact) {
  let k = heap.push(c) - 1
  while (k) {
    const p = (k - 1) >> 1
    if (!before(c, heap[p])) break
    heap[k] = heap[p]; k = p
  }
  heap[k] = c
}
function pop(heap: Contact[]): Contact {
  const top = heap[0], last = heap.pop()!
  if (heap.length) {
    let k = 0
    for (;;) {
      let c = 2 * k + 1
      if (c >= heap.length) break
      if (c + 1 < heap.length && before(heap[c + 1], heap[c])) c++
      if (!before(heap[c], last)) break
      heap[k] = heap[c]; k = c
    }
    heap[k] = last
  }
  return top
}

/** Earliest time in [now, end] at which i and j touch while approaching, or -1. `sticky` (a passive body against a
 * solid one under passiveContact 'merge') also returns `now` for a pair that already overlaps, approaching or not. */
function contactTime(w: World, i: number, j: number, now: number, end: number, sticky = false) {
  if (w.fixed[i] && w.fixed[j]) return -1
  if (w.z) return contactTime3(w, i, j, now, end, sticky)
  const {x, y, vx, vy, r, t} = w
  const dx = x[j] + vx[j] * (now - t[j]) - x[i] - vx[i] * (now - t[i])
  const dy = y[j] + vy[j] * (now - t[j]) - y[i] - vy[i] * (now - t[i])
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], R = r[i] + r[j]
  const a = wx * wx + wy * wy, b = dx * wx + dy * wy, c = dx * dx + dy * dy - R * R
  if (sticky && c <= 0) return now
  // Approaching beyond rounding: a pair left exactly at rest relative to each other must not trigger again.
  if (!(b < -1e-12 * Math.sqrt(a * (dx * dx + dy * dy)))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

/** contactTime for swept spheres. */
function contactTime3(w: World, i: number, j: number, now: number, end: number, sticky: boolean) {
  const {x, y, vx, vy, r, t} = w, z = w.z!, vz = w.vz!, si = now - t[i], sj = now - t[j]
  const dx = x[j] + vx[j] * sj - x[i] - vx[i] * si
  const dy = y[j] + vy[j] * sj - y[i] - vy[i] * si
  const dz = z[j] + vz[j] * sj - z[i] - vz[i] * si
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], wz = vz[j] - vz[i], R = r[i] + r[j]
  const d2 = dx * dx + dy * dy + dz * dz
  const a = wx * wx + wy * wy + wz * wz, b = dx * wx + dy * wy + dz * wz, c = d2 - R * R
  if (sticky && c <= 0) return now
  if (!(b < -1e-12 * Math.sqrt(a * d2))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

// Scratch of `startContacts`, grown as needed and kept between steps.
let sweepSlots = new Int32Array(0), sweepBox = new Float64Array(0), sweepKey = new Float64Array(0)
let sortKey = new Float64Array(0), sortOut = new Int32Array(0), sortMark = new Uint8Array(0), sortRank = new Int32Array(0)

/**
 * `slots[0, count)` (ascending) sorted by sortKey[slot], ties by slot: the one order of the comparator
 * `(a, b) => key[a] - key[b] || a - b` on finite keys (0.38). Starts from the world's last sorted order, in which bodies
 * have moved little since, so an insertion sort finishes in a few passes; past 4 moves per body it falls back to the
 * comparator sort. Returns a scratch array (valid until the next call) and keeps a copy as the next start.
 */
function sortSlots(w: World, slots: Int32Array, count: number): Int32Array {
  if (sortOut.length < count) sortOut = new Int32Array(2 * count)
  if (sortMark.length < w.n) sortMark = new Uint8Array(2 * w.n)
  const key = sortKey, out = sortOut, mark = sortMark, prev = w.sorted
  for (let k = 0; k < count; k++) mark[slots[k]] = 1
  let c = 0
  if (prev) for (let p = 0; p < w.sortedCount; p++) {const i = prev[p]; if (i < w.n && mark[i] === 1) {out[c++] = i; mark[i] = 2}}
  for (let k = 0; k < count; k++) {const i = slots[k]; if (mark[i] === 1) out[c++] = i; mark[i] = 0}
  let budget = 4 * count + 64
  for (let p = 1; p < count && budget >= 0; p++) {
    const i = out[p], v = key[i]
    let q = p
    while (q > 0) {
      const h = out[q - 1], u = key[h]
      if (u < v || (u === v && h < i)) break
      out[q] = h; q--
      budget--
    }
    out[q] = i
  }
  if (budget < 0) {
    for (let k = 0; k < count; k++) out[k] = slots[k]
    out.subarray(0, count).sort((a, b) => key[a] - key[b] || a - b)
  }
  if (!prev || prev.length < count) w.sorted = new Int32Array(Math.max(count, w.x.length))
  w.sorted!.set(out.subarray(0, count)); w.sortedCount = count
  return out
}

function sweepBuffers(n: number) {
  if (sweepSlots.length < n) {sweepSlots = new Int32Array(2 * n); sweepBox = new Float64Array(12 * n); sweepKey = new Float64Array(2 * n)}
  if (sortKey.length < n) {sortKey = new Float64Array(2 * n); sortRank = new Int32Array(2 * n)}
}

/**
 * The contacts of solid pairs in [0, dt] at the start of a step (every slot at t = 0), pushed onto `heap` unsorted:
 * the same contacts as `contactTime` of every pair, which the caller orders by `before` (a total order, so the order
 * they are found in does not matter). 0.35: from 32 solids up, a sweep along x over each body's box swept through
 * the step only tests pairs whose boxes meet. The boxes are grown by 10⁻⁵ of the scene's scale S (the largest
 * |x| + |y| + |z| + |v| dt + r of any solid), far beyond what rounding can make of a miss: a pair whose boxes stay
 * G apart has |D + W τ|² − R² ≥ G² on the whole step, while at the root `contactTime` computes (the root of the
 * quadratic with coefficients off by a few ulps) |D + W τ|² − R² is under 10³ ε S² (ε = 2⁻⁵², |D|, |W| dt, R ≤ 2 S),
 * so a contact would need G < 4·10⁻⁷ S (an overlap now, c ≤ 0, needs G < 10⁻¹⁵ S). A non-finite position, speed or
 * radius takes the full loop, as does a scene without scale. tests/unit/sim-0350.spec.ts checks it against the loop.
 */
function startContacts(w: World, dt: number, heap: Contact[]) {
  const {n, x, y, vx, vy, r, ver, solid} = w, z = w.z, vz = w.vz
  let count = 0
  for (let i = 0; i < n; i++) if (solid[i]) count++
  let scale = 0
  if (count >= contactSweep.min) {
    sweepBuffers(n)
    const span = Math.abs(dt)
    for (let i = 0, k = 0; i < n; i++) if (solid[i]) {
      const reach = Math.abs(x[i]) + Math.abs(y[i]) + (z ? Math.abs(z[i]) : 0) + (Math.abs(vx[i]) + Math.abs(vy[i]) + (z ? Math.abs(vz![i]) : 0)) * span + r[i]
      // NaN fails this test too.
      if (!(reach <= Number.MAX_VALUE) || !(r[i] >= 0)) {scale = NaN; break}
      if (reach > scale) scale = reach
      sweepSlots[k++] = i
    }
  }
  const pad = 1e-5 * scale
  if (!(count >= contactSweep.min && pad > 0 && pad <= Number.MAX_VALUE)) {
    for (let i = 0; i < n; i++) if (solid[i]) for (let j = i + 1; j < n; j++) if (solid[j]) {
      const time = contactTime(w, i, j, 0, dt)
      if (time >= 0) heap.push({time, i, j, vi: ver[i], vj: ver[j]})
    }
    return
  }
  // Boxes: x0, x1, y0, y1, z0, z1 of each solid in slot order, then the slots sorted by x0 (ties by slot).
  const box = sweepBox, key = sweepKey, slots = sweepSlots
  for (let k = 0; k < count; k++) {
    const i = slots[k], o = 6 * k, ex = r[i] + pad
    const ax = x[i], bx = ax + vx[i] * dt, ay = y[i], by = ay + vy[i] * dt
    box[o] = (ax < bx ? ax : bx) - ex; box[o + 1] = (ax < bx ? bx : ax) + ex
    box[o + 2] = (ay < by ? ay : by) - ex; box[o + 3] = (ay < by ? by : ay) + ex
    if (z) {
      const az = z[i], bz = az + vz![i] * dt
      box[o + 4] = (az < bz ? az : bz) - ex; box[o + 5] = (az < bz ? bz : az) + ex
    }
  }
  // Ties by slot order (k grows with the slot). 0.38: sortSlots from the last step's order (the same order).
  for (let k = 0; k < count; k++) {sortKey[slots[k]] = box[6 * k]; sortRank[slots[k]] = k}
  const sorted = sortSlots(w, slots, count), order = key
  for (let p = 0; p < count; p++) order[p] = sortRank[sorted[p]]
  for (let p = 0; p < count; p++) {
    const a = order[p], oa = 6 * a, right = box[oa + 1], ya0 = box[oa + 2], ya1 = box[oa + 3], za0 = box[oa + 4], za1 = box[oa + 5]
    for (let q = p + 1; q < count; q++) {
      const b = order[q], ob = 6 * b
      if (box[ob] > right) break
      if (box[ob + 2] > ya1 || ya0 > box[ob + 3]) continue
      if (z && (box[ob + 4] > za1 || za0 > box[ob + 5])) continue
      const si = slots[a], sj = slots[b], i = si < sj ? si : sj, j = si < sj ? sj : si
      const time = contactTime(w, i, j, 0, dt)
      if (time >= 0) heap.push({time, i, j, vi: ver[i], vj: ver[j]})
    }
  }
}

/** Contacts of solid slot i after its velocity changed: other solids, and live passive bodies under 'merge' (none for
 * a slot marked in `barred`, and none with such slots). */
function schedule(w: World, heap: Contact[], i: number, now: number, end: number, absorb = false, barred: Uint8Array | null = null) {
  for (let j = 0; j < w.n; j++) if (j !== i && w.solid[j]) {
    const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, now, end)
    if (time >= 0) push(heap, {time, i: a, j: b, vi: w.ver[a], vj: w.ver[b]})
  }
  if (absorb && !(barred && barred[i])) for (let j = 0; j < w.n; j++) if (w.passive[j] && w.alive[j] && !(barred && barred[j])) {
    const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, now, end, true)
    if (time >= 0) push(heap, {time, i: a, j: b, vi: w.ver[a], vj: w.ver[b]})
  }
}

function moveTo(w: World, i: number, time: number) {
  if (w.z) w.z[i] += w.vz![i] * (time - w.t[i])
  w.x[i] += w.vx[i] * (time - w.t[i]); w.y[i] += w.vy[i] * (time - w.t[i]); w.t[i] = time
}

const bits = new Float64Array(3), words = new Uint32Array(bits.buffer)
function mix(h: number, v: number) {
  h = Math.imul(h ^ v, 0x9e3779b1)
  return (h ^ (h >>> 15)) >>> 0
}
/** Seed of one shatter: the option seed, both ids and the exact contact point. */
function impactSeed(seed: number, a: number, b: number, px: number, py: number, pz?: number) {
  bits[0] = px; bits[1] = py
  let h = mix(seed >>> 0, Math.floor(seed / 4294967296) >>> 0)
  for (const v of [a >>> 0, Math.floor(a / 4294967296) >>> 0, b >>> 0, Math.floor(b / 4294967296) >>> 0, words[0], words[1], words[2], words[3]]) h = mix(h, v)
  if (pz !== undefined) {bits[2] = pz; h = mix(mix(h, words[4]), words[5])}
  return h
}

/** `plan`: mass shares of a scaling-law outcome (count = its length); `internal`: kinetic energy of the fragments about
 * their centre of mass (default `ejecta * energy`). The seeded draws are the same with or without a plan. */
function shatter(w: World, s: Settings, i: number, j: number, px: number, py: number, energy: number, plan?: number[], internal = s.ejecta * energy): OrbitalBody[] {
  const {m, r} = w, M = m[i] + m[j]
  const cx = (m[i] * w.x[i] + m[j] * w.x[j]) / M, cy = (m[i] * w.y[i] + m[j] * w.y[j]) / M
  const cvx = (m[i] * w.vx[i] + m[j] * w.vx[j]) / M, cvy = (m[i] * w.vy[i] + m[j] * w.vy[j]) / M
  const volume = r[i] ** 3 + r[j] ** 3
  const random = mulberry32(impactSeed(s.seed, w.id[i], w.id[j], px, py))
  const drawn = s.minFragments + Math.floor(random() * (s.maxFragments - s.minFragments + 1)), count = plan ? plan.length : drawn
  const share: number[] = [], angle: number[] = [], speed: number[] = [], swirl: number[] = []
  let total = 0
  for (let k = 0; k < count; k++) {
    const q = 0.4 + random()
    share.push(plan ? plan[k] : q); total += share[k]
    angle.push(2 * Math.PI * (k + 0.2 * (random() - 0.5)) / count)
    speed.push(0.75 + 0.5 * random()); swirl.push(0.2 * (random() - 0.5))
  }
  const turn = 2 * Math.PI * random()
  const radius = share.map(q => Math.cbrt(volume * q / total)), largest = Math.max(...radius)
  // Neighbours are at least 0.8 * 2pi/count apart in angle, so this ring keeps every fragment clear of the others.
  const ring = count > 1 ? 1.01 * largest / Math.sin(0.8 * Math.PI / count) : 0
  const ox: number[] = [], oy: number[] = [], ux: number[] = [], uy: number[] = []
  let mox = 0, moy = 0, mux = 0, muy = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total, c = Math.cos(angle[k] + turn), sn = Math.sin(angle[k] + turn)
    ox.push(ring * c); oy.push(ring * sn)
    ux.push(speed[k] * c - swirl[k] * sn); uy.push(speed[k] * sn + swirl[k] * c)
    mox += mk * ox[k]; moy += mk * oy[k]; mux += mk * ux[k]; muy += mk * uy[k]
  }
  // Remove the mass-weighted means: the fragments keep the pair's centre of mass and momentum exactly.
  let spread = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    ox[k] -= mox / M; oy[k] -= moy / M; ux[k] -= mux / M; uy[k] -= muy / M
    spread += mk * (ux[k] * ux[k] + uy[k] * uy[k])
  }
  const scale = spread > 0 ? Math.sqrt(2 * internal / spread) : 0
  const fragments: OrbitalBody[] = []
  for (let k = 0; k < count; k++) fragments.push({id: w.nextId++, x: cx + ox[k], y: cy + oy[k],
    vx: cvx + scale * ux[k], vy: cvy + scale * uy[k], mass: M * share[k] / total, radius: radius[k]})
  return fragments
}

/**
 * Three-dimensional shatter. Directions are a Fibonacci sphere with seeded jitter under a seeded random rotation; the
 * radius of the shell comes from the smallest chord between directions, so every fragment starts clear of the others.
 * Velocities are radial with a seeded swirl about the rotated pole. Mass, radius^3, centre of mass and momentum are kept
 * exactly as in the plane, and the internal kinetic energy equals `ejecta * energy`.
 */
function shatter3(w: World, s: Settings, i: number, j: number, px: number, py: number, pz: number, energy: number, plan?: number[], internal = s.ejecta * energy): OrbitalBody[] {
  const {m, r, x, y, vx, vy} = w, z = w.z!, vz = w.vz!, M = m[i] + m[j]
  const cx = (m[i] * x[i] + m[j] * x[j]) / M, cy = (m[i] * y[i] + m[j] * y[j]) / M, cz = (m[i] * z[i] + m[j] * z[j]) / M
  const cvx = (m[i] * vx[i] + m[j] * vx[j]) / M, cvy = (m[i] * vy[i] + m[j] * vy[j]) / M, cvz = (m[i] * vz[i] + m[j] * vz[j]) / M
  const volume = r[i] ** 3 + r[j] ** 3
  const random = mulberry32(impactSeed(s.seed, w.id[i], w.id[j], px, py, pz))
  const drawn = s.minFragments + Math.floor(random() * (s.maxFragments - s.minFragments + 1)), count = plan ? plan.length : drawn
  // Random rotation from a uniform unit quaternion (Shoemake).
  const u1 = random(), u2 = 2 * Math.PI * random(), u3 = 2 * Math.PI * random()
  const qa = Math.sqrt(1 - u1), qb = Math.sqrt(u1)
  const q0 = qa * Math.sin(u2), q1 = qa * Math.cos(u2), q2 = qb * Math.sin(u3), q3 = qb * Math.cos(u3)
  const R00 = 1 - 2 * (q2 * q2 + q3 * q3), R01 = 2 * (q1 * q2 - q0 * q3), R02 = 2 * (q1 * q3 + q0 * q2)
  const R10 = 2 * (q1 * q2 + q0 * q3), R11 = 1 - 2 * (q1 * q1 + q3 * q3), R12 = 2 * (q2 * q3 - q0 * q1)
  const R20 = 2 * (q1 * q3 - q0 * q2), R21 = 2 * (q2 * q3 + q0 * q1), R22 = 1 - 2 * (q1 * q1 + q2 * q2)
  const pole = [R02, R12, R22]
  const share = new Float64Array(count), dir = new Float64Array(3 * count), u = new Float64Array(3 * count)
  let total = 0
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let k = 0; k < count; k++) {
    const q = 0.4 + random()
    share[k] = plan ? plan[k] : q; total += share[k]
    const h = count > 1 ? 1 - (2 * k + 1) / count : 0, rho = Math.sqrt(1 - h * h), phi = golden * k + 0.3 * (random() - 0.5)
    const lx = rho * Math.cos(phi), ly = rho * Math.sin(phi), lz = h
    const dx = R00 * lx + R01 * ly + R02 * lz, dy = R10 * lx + R11 * ly + R12 * lz, dz = R20 * lx + R21 * ly + R22 * lz
    dir[3 * k] = dx; dir[3 * k + 1] = dy; dir[3 * k + 2] = dz
    const speed = 0.75 + 0.5 * random(), swirl = 0.2 * (random() - 0.5)
    // swirl * (pole x dir) turns the burst about the pole like the planar swirl turns it about z.
    u[3 * k] = speed * dx + swirl * (pole[1] * dz - pole[2] * dy)
    u[3 * k + 1] = speed * dy + swirl * (pole[2] * dx - pole[0] * dz)
    u[3 * k + 2] = speed * dz + swirl * (pole[0] * dy - pole[1] * dx)
  }
  let largest = 0
  const radius = new Float64Array(count)
  for (let k = 0; k < count; k++) {radius[k] = Math.cbrt(volume * share[k] / total); if (radius[k] > largest) largest = radius[k]}
  let chord = Infinity
  for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++)
    chord = Math.min(chord, Math.hypot(dir[3 * a] - dir[3 * b], dir[3 * a + 1] - dir[3 * b + 1], dir[3 * a + 2] - dir[3 * b + 2]))
  const shell = count > 1 ? 1.01 * 2 * largest / chord : 0
  let mox = 0, moy = 0, moz = 0, mux = 0, muy = 0, muz = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    mox += mk * shell * dir[3 * k]; moy += mk * shell * dir[3 * k + 1]; moz += mk * shell * dir[3 * k + 2]
    mux += mk * u[3 * k]; muy += mk * u[3 * k + 1]; muz += mk * u[3 * k + 2]
  }
  let spread = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    u[3 * k] -= mux / M; u[3 * k + 1] -= muy / M; u[3 * k + 2] -= muz / M
    spread += mk * (u[3 * k] ** 2 + u[3 * k + 1] ** 2 + u[3 * k + 2] ** 2)
  }
  const scale = spread > 0 ? Math.sqrt(2 * internal / spread) : 0
  const fragments: OrbitalBody[] = []
  for (let k = 0; k < count; k++) fragments.push({id: w.nextId++,
    x: cx + shell * dir[3 * k] - mox / M, y: cy + shell * dir[3 * k + 1] - moy / M,
    vx: cvx + scale * u[3 * k], vy: cvy + scale * u[3 * k + 1], mass: M * share[k] / total, radius: radius[k],
    z: cz + shell * dir[3 * k + 2] - moz / M, vz: cvz + scale * u[3 * k + 2]})
  return fragments
}

function kick(w: World, fields: readonly OrbitalField[], seconds: number) {
  const vz = w.vz
  if (vz) {
    const az = w.az!, {n, alive, fixed} = w
    for (let i = 0; i < n; i++) if (alive[i] && !fixed[i]) vz[i] += az[i] * seconds
  }
  const {n,x,y,vx,vy,ax,ay,alive,fixed} = w
  for (let i = 0; i < n; i++) {
    if (!alive[i] || fixed[i]) continue
    vx[i] += ax[i] * seconds
    vy[i] += ay[i] * seconds
    if (fields.length) [vx[i],vy[i]] = orbitalFieldVelocity(x[i],y[i],vx[i],vy[i],fields,seconds)
  }
}

/** Watched slots of a prediction: `cx/cy/cz` hold each watched centre at its first contact of the step, NaN until then. */
interface Watch {on: Uint8Array, cx: Float64Array, cy: Float64Array, cz: Float64Array}

/** One velocity Verlet step with exact contacts inside the drift. `w.ax/ay` must hold the forces at the start. */
function step(w: World, s: Settings, dt: number, impacts: OrbitalImpact[], watch?: Watch) {
  const {n, x, y, vx, vy, m, r, alive, solid, ver, fixed} = w, z = w.z, vz = w.vz, half = dt / 2
  const slow = s.passiveMode === 4 && s.gravity > 0
  if (slow && w.phase === 0) {
    // Opening half impulse of a cycle; after a closed cycle the slow forces of these positions are already known.
    if (!w.slowFresh) slowForces(w, s)
    w.opened = w.cycle * dt / 2
    slowKick(w, w.opened)
  }
  kick(w, s.fields, half)
  w.t.fill(0)
  w.born.length = 0
  const heap: Contact[] = []
  startContacts(w, dt, heap)
  const absorb = s.absorb, passive = w.passive, rules = absorb ? s.mergeRules : null
  // passiveMerge.exclude, resolved once per step for every slot.
  let barred: Uint8Array | null = null
  if (rules?.exclude) {
    barred = new Uint8Array(n)
    for (let i = 0; i < n; i++) if (alive[i] && rules.exclude(w.id[i])) barred[i] = 1
  }
  if (absorb) {
    const solids: number[] = []
    for (let j = 0; j < n; j++) if (solid[j] && !(barred && barred[j])) solids.push(j)
    for (let i = 0; i < n; i++) if (passive[i] && alive[i] && !(barred && barred[i])) for (const j of solids) {
      const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, 0, dt, true)
      if (time >= 0) heap.push({time, i: a, j: b, vi: ver[a], vj: ver[b]})
    }
  }
  heap.sort((a, b) => before(a, b) ? -1 : before(b, a) ? 1 : 0)
  // Each contact leaves its pair separating; the cap only bounds pathological chains of simultaneous contacts. It counts
  // live bodies, so a stepper's dead slots do not change it (a fresh load has none).
  let events = 64
  for (let i = 0; i < n; i++) if (alive[i]) events += 16
  while (heap.length && events > 0) {
    const c = pop(heap), {i, j} = c
    if (!alive[i] || !alive[j] || ver[i] !== c.vi || ver[j] !== c.vj) continue
    events--
    moveTo(w, i, c.time); moveTo(w, j, c.time)
    let dx = x[j] - x[i], dy = y[j] - y[i], dz = 0, wz = 0, d: number
    if (z) {dz = z[j] - z[i]; wz = vz![j] - vz![i]; d = Math.hypot(dx, dy, dz)} else d = Math.hypot(dx, dy)
    if (d > 0) {dx /= d; dy /= d; dz /= d} else {dx = 1; dy = 0; dz = 0}
    const wx = vx[j] - vx[i], wy = vy[j] - vy[i], M = m[i] + m[j]
    const anchor = fixed[i] || fixed[j], mu = fixed[i] ? m[j] : fixed[j] ? m[i] : m[i] * m[j] / M
    const speed = z ? Math.hypot(wx, wy, wz) : Math.hypot(wx, wy)
    const normalSpeed = Math.max(0, -(z ? wx * dx + wy * dy + wz * dz : wx * dx + wy * dy)), energy = mu * speed * speed / 2
    const px = x[i] + dx * r[i], py = y[i] + dy * r[i]
    if (watch) {
      if (watch.on[i] && Number.isNaN(watch.cx[i])) {watch.cx[i] = x[i]; watch.cy[i] = y[i]; if (z) watch.cz[i] = z[i]}
      if (watch.on[j] && Number.isNaN(watch.cx[j])) {watch.cx[j] = x[j]; watch.cy[j] = y[j]; if (z) watch.cz[j] = z[j]}
    }
    const impact: OrbitalImpact = {a: w.id[i], b: w.id[j], x: px, y: py, speed, energy, fragments: [], kind: 'bounce', normalSpeed, time: c.time}
    if (z) impact.z = z[i] + dz * r[i]
    if (s.captureContact) impact.incoming = [readBody(w,i), readBody(w,j)]
    impacts.push(impact)
    ver[i]++; ver[j]++
    if (passive[i] || passive[j]) {
      // passiveContact 'merge': the solid absorbs the passive body (mass, centre of mass and momentum kept).
      const keep = passive[i] ? j : i, gone = keep === i ? j : i
      let identity = w.id[keep]
      if (rules) {
        const heavier = m[gone] > m[keep] ? w.id[gone] : w.id[keep]
        impact.heavier = heavier; impact.absorbed = w.id[gone]
        const rule = rules.identity
        if (rule === 'heavier') identity = heavier
        else if (typeof rule === 'function') {
          identity = rule(readBody(w, keep), readBody(w, gone))
          if (identity !== w.id[keep] && identity !== w.id[gone]) throw new RangeError(`passiveMerge.identity returned ${identity}, not ${w.id[keep]} or ${w.id[gone]}`)
        }
      }
      if (fixed[keep]) m[keep] = M
      else {
        x[keep] = (m[i] * x[i] + m[j] * x[j]) / M; y[keep] = (m[i] * y[i] + m[j] * y[j]) / M
        vx[keep] = (m[i] * vx[i] + m[j] * vx[j]) / M; vy[keep] = (m[i] * vy[i] + m[j] * vy[j]) / M
        if (z) {z[keep] = (m[i] * z[i] + m[j] * z[j]) / M; vz![keep] = (m[i] * vz![i] + m[j] * vz![j]) / M}
        m[keep] = M
      }
      r[keep] = Math.cbrt(r[i] ** 3 + r[j] ** 3); alive[gone] = 0
      w.id[keep] = identity
      impact.kind = 'merge'; impact.merged = identity
      if (s.captureOutgoing) impact.outgoing = [readBody(w, keep)]
      schedule(w, heap, keep, c.time, dt, absorb, barred)
      continue
    }
    let action: 'shatter' | 'merge' | 'bounce' = anchor ? 'bounce' : speed > s.splitSpeed ? 'shatter' : s.merge ? 'merge' : 'bounce'
    let plan: number[] | undefined, internal = s.ejecta * energy
    if (!anchor && s.disruption && s.gravity > 0 && s.disruption.outcome === 'speed') {
      // The speed rules decided; the law gives the masses of a shatter (docs/sim-0310.md §3).
      const out = disruptionOutcome(s.gravity, m[i], r[i], m[j], r[j], speed, normalSpeed, s.disruption)
      impact.disruption = {...out, largestFraction: largestRemnantFraction(out.specificEnergy, out.threshold)}
      if (action === 'shatter') plan = debrisShares(impact.disruption.largestFraction, s.maxFragments)
    } else if (!anchor && s.disruption && s.gravity > 0) {
      const out = disruptionOutcome(s.gravity, m[i], r[i], m[j], r[j], speed, normalSpeed, s.disruption)
      impact.disruption = out
      if (out.regime === 'hit-and-run') action = 'bounce'
      else if (out.regime === 'merge' || out.largestFraction >= 1 - 1e-9) action = 'merge'
      else {
        action = 'shatter'
        plan = debrisShares(out.largestFraction, s.maxFragments)
        // debris leaves at up to about twice the escape speed (Leinhardt and Stewart 2012); the rest of the impact
        // energy is dissipated as heat in the remnant
        internal = Math.min(internal, 2 * (1 - out.largestFraction) * M * out.escapeSpeed ** 2)
      }
    }
    if (action === 'shatter') {
      // 0.36 fragment floor (`minFragmentMass`): under 'lineage' only a pair with a kept fragment has one. The pieces
      // are drawn as always and dropped, ids and all, when one is lighter than the floor.
      const top = w.nextId, pieces = z ? shatter3(w, s, i, j, px, py, impact.z!, energy, plan, internal) : shatter(w, s, i, j, px, py, energy, plan, internal)
      const fi = w.floor[i], fj = w.floor[j], floor = s.fragmentFloor >= 0 ? s.fragmentFloor : fi > fj ? fi : fj
      let least = Infinity
      for (const f of pieces) if (f.mass < least) least = f.mass
      if (floor > 0 && least < floor) {
        w.nextId = top
        impact.fragmentFloor = floor
        // The law's outcomes keep their mass in one remnant; the speed rules take the slower contact's.
        action = s.merge || (plan && s.disruption!.outcome !== 'speed') ? 'merge' : 'bounce'
      } else {
        impact.kind = 'shatter'
        impact.fragments = pieces
        const inherited = floor > 0 ? floor : least
        for (let k = 0; k < pieces.length; k++) w.born.push(inherited)
        // The remnant is singled out unless debrisShares fell back to equal shares (docs/sim-0300.md §5).
        if (plan && s.remnant && (plan.length === 1 || (plan.length - 1) * impact.disruption!.largestFraction >= 1 - impact.disruption!.largestFraction)) impact.remnant = impact.fragments[0].id
        alive[i] = alive[j] = solid[i] = solid[j] = 0
        if (s.captureOutgoing) impact.outgoing = []
        continue
      }
    }
    if (action === 'merge') {
      const keep = m[i] > m[j] || (m[i] === m[j] && w.id[i] < w.id[j]) ? i : j, gone = keep === i ? j : i
      x[keep] = (m[i] * x[i] + m[j] * x[j]) / M; y[keep] = (m[i] * y[i] + m[j] * y[j]) / M
      vx[keep] = (m[i] * vx[i] + m[j] * vx[j]) / M; vy[keep] = (m[i] * vy[i] + m[j] * vy[j]) / M
      if (z) {z[keep] = (m[i] * z[i] + m[j] * z[j]) / M; vz![keep] = (m[i] * vz![i] + m[j] * vz![j]) / M}
      r[keep] = Math.cbrt(r[i] ** 3 + r[j] ** 3); m[keep] = M; alive[gone] = solid[gone] = 0
      impact.kind = 'merge'; impact.merged = w.id[keep]
      if (s.captureOutgoing) impact.outgoing = [readBody(w, keep)]
      schedule(w, heap, keep, c.time, dt, absorb, barred)
      continue
    }
    const impulse = (1 + s.restitution) * normalSpeed * mu
    if (!fixed[i]) {vx[i] -= impulse * dx / m[i]; vy[i] -= impulse * dy / m[i]; if (z) vz![i] -= impulse * dz / m[i]}
    if (!fixed[j]) {vx[j] += impulse * dx / m[j]; vy[j] += impulse * dy / m[j]; if (z) vz![j] += impulse * dz / m[j]}
    if (s.captureOutgoing) impact.outgoing = [readBody(w, i), readBody(w, j)]
    schedule(w, heap, i, c.time, dt, absorb, barred); schedule(w, heap, j, c.time, dt, absorb, barred)
  }
  for (let i = 0; i < n; i++) if (alive[i]) moveTo(w, i, dt)
  if (z) separate3(w); else separate(w)
  forces(w, s)
  kick(w, s.fields, half)
  if (slow) {
    w.slowFresh = false; w.cycleTime += dt
    if (++w.phase >= w.cycle) closeCycle(w, s)
  }
  for (let i = 0; i < n; i++) if (alive[i] && !(Number.isFinite(x[i] + y[i] + vx[i] + vy[i]))) throw new RangeError('Collision step overflow')
  if (z) for (let i = 0; i < n; i++) if (alive[i] && !(Number.isFinite(z[i] + vz![i]))) throw new RangeError('Collision step overflow')
}

/**
 * Whether the first pass of `separate` (planar) or `separate3` would move a pair (0.38). Candidates come from a sweep
 * along x over [x − r − pad, x + r + pad], pad 10⁻⁶ of the largest |coordinate| + r: a pair whose intervals do not meet
 * is farther apart than r_i + r_j by far more than the rounding of x_j − x_i, so neither pass can find it overlapping.
 * Candidates take the passes' own test, operand for operand. True (run the passes) for non-finite coordinates.
 */
function separateNeeded(w: World): boolean {
  const {n, x, y, r, solid, fixed} = w, z = w.z, square = contactSweep.square
  let count = 0, scale = 0
  sweepBuffers(n)
  const slots = sweepSlots, lo = sortKey, hi = sweepBox
  for (let i = 0; i < n; i++) if (solid[i]) {
    const reach = Math.abs(x[i]) + Math.abs(y[i]) + (z ? Math.abs(z[i]) : 0) + r[i]
    if (!(reach <= Number.MAX_VALUE)) return true
    if (reach > scale) scale = reach
    slots[count++] = i
  }
  if (count < contactSweep.min) return true
  const pad = 1e-6 * scale
  for (let k = 0; k < count; k++) {const i = slots[k]; lo[i] = x[i] - r[i] - pad; hi[i] = x[i] + r[i] + pad}
  const order = sortSlots(w, slots, count)
  for (let p = 0; p < count; p++) {
    const si = order[p], right = hi[si]
    for (let q = p + 1; q < count; q++) {
      const sj = order[q]
      if (lo[sj] > right) break
      const i = si < sj ? si : sj, j = si < sj ? sj : si
      if (fixed[i] && fixed[j]) continue
      const dx = x[j] - x[i], dy = y[j] - y[i], R = r[i] + r[j]
      if (z) {
        const dz = z[j] - z[i], d2 = dx * dx + dy * dy + dz * dz
        if (!(d2 < R * R)) continue
        if (R - Math.sqrt(d2) > 1e-9 * R) return true
      } else {
        const R2 = R * R
        if (square && dx * dx + dy * dy > R2 && R2 >= 1e-280) continue
        if (R - Math.hypot(dx, dy) > 1e-9 * R) return true
      }
    }
  }
  return false
}

/**
 * Pushes overlapping solid pairs apart along their centre line, mass-weighted so the centre of mass stays put: up to 4
 * passes over the pairs (i, j), i < j in slot order, each pair moved with the positions earlier pairs of the pass left.
 *
 * 0.39: from `contactSweep.cells` solids on (twice that for spheres), a pass takes each slot's pairs from a grid of cells at least 2 r_max wide
 * (plus a rounding margin), kept up to date as pairs move: slot i meets the solids after it in the cells around its own,
 * in slot order, and again from its new cell when a push takes it out of its cell. A pair outside those cells is
 * farther apart than r_i + r_j by more than rounding, which the loop's test leaves alone, and each move is that of the
 * loop, operand for operand, in the loop's order. Fewer solids or a non-finite value run the loop over every pair. Same
 * positions, bit for bit (tests/unit/collisions-0390.spec.ts).
 */
function separate(w: World) {
  if (!separateNeeded(w)) return
  for (let pass = 0; pass < 4; pass++) if (!separatePass(w, false)) break
}

/** separate for spheres. */
function separate3(w: World) {
  if (!separateNeeded(w)) return
  for (let pass = 0; pass < 4; pass++) if (!separatePass(w, true)) break
}

// Scratch of separatePass (0.39): the cell of each slot and a doubly linked list per cell, kept up to date as pairs
// move; the cells' origin, side and counts; the candidates of one slot.
let cellHead = new Int32Array(0), cellNext = new Int32Array(0), cellPrev = new Int32Array(0), cellOf = new Int32Array(0), near = new Int32Array(0)
let cellX0 = 0, cellY0 = 0, cellZ0 = 0, cellSide = 1, cellNx = 1, cellNy = 1, cellNz = 1

/** One pass of separate (or separate3 with `three`); whether a pair moved. */
function separatePass(w: World, three: boolean): boolean {
  if (!separateCells(w, three)) return separateLoop(w, three, 0, 1)
  const {n, solid} = w
  let moved = false
  for (let i = 0; i < n; i++) if (solid[i]) {
    let count = nearby(w, three, i, i)
    for (let k = 0; k < count; k++) {
      const j = near[k], push = three ? pushApart3(w, i, j) : pushApart(w, i, j)
      if (!push) continue
      moved = true
      relink(w, three, j)
      // Slot i left its cell: the slots after j again from the cells around its new one.
      if (relink(w, three, i)) {count = nearby(w, three, i, j); k = -1}
    }
  }
  return moved
}

/** The cell of slot i's position now (clamped to the grid; a NaN coordinate counts as the first cell). */
function cellIndex(w: World, three: boolean, i: number): number {
  const fx = (w.x[i] - cellX0) / cellSide, fy = (w.y[i] - cellY0) / cellSide
  const cx = fx >= cellNx - 1 ? cellNx - 1 : fx > 0 ? Math.floor(fx) : 0, cy = fy >= cellNy - 1 ? cellNy - 1 : fy > 0 ? Math.floor(fy) : 0
  let cz = 0
  if (three) {const fz = (w.z![i] - cellZ0) / cellSide; cz = fz >= cellNz - 1 ? cellNz - 1 : fz > 0 ? Math.floor(fz) : 0}
  return (cz * cellNy + cy) * cellNx + cx
}

/** Moves slot i to the list of its cell now; whether it changed cell. */
function relink(w: World, three: boolean, i: number): boolean {
  const cell = cellIndex(w, three, i), old = cellOf[i]
  if (cell === old) return false
  const prev = cellPrev[i], next = cellNext[i]
  if (prev >= 0) cellNext[prev] = next; else cellHead[old] = next
  if (next >= 0) cellPrev[next] = prev
  cellOf[i] = cell; cellPrev[i] = -1; cellNext[i] = cellHead[cell]
  if (cellHead[cell] >= 0) cellPrev[cellHead[cell]] = i
  cellHead[cell] = i
  return true
}

/** The solid slots after `after` in the cells around slot i's, ascending, into `near`: their count. */
function nearby(w: World, three: boolean, i: number, after: number): number {
  const c = cellOf[i], cx = c % cellNx, cy = Math.floor(c / cellNx) % cellNy, cz = Math.floor(c / (cellNx * cellNy))
  let count = 0
  for (let gz = cz > 0 ? cz - 1 : 0; gz <= cz + 1 && gz < cellNz; gz++) for (let gy = cy > 0 ? cy - 1 : 0; gy <= cy + 1 && gy < cellNy; gy++) {
    for (let gx = cx > 0 ? cx - 1 : 0; gx <= cx + 1 && gx < cellNx; gx++) {
      for (let j = cellHead[(gz * cellNy + gy) * cellNx + gx]; j >= 0; j = cellNext[j]) if (j > after) {
        if (count === near.length) {const grown = new Int32Array(2 * count + 16); grown.set(near); near = grown}
        near[count++] = j
      }
    }
  }
  near.subarray(0, count).sort()
  return count
}

/**
 * The grid of a pass: cells of side at least 2 r_max + pad (pad 10⁻⁶ of the scene's scale, the rounding margin of
 * separateNeeded), so a pair that overlaps, or whose centres are within r_i + r_j plus rounding, lies in neighbouring
 * cells; doubled until there are at most 8 cells per solid. False (the loop over every pair) below
 * contactSweep.cells solids (twice that in three dimensions) or for a non-finite value.
 */
function separateCells(w: World, three: boolean): boolean {
  const {n, x, y, r, solid} = w, z = three ? w.z! : null
  let count = 0, scale = 0, largest = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = 0, z1 = 0
  if (z) {z0 = Infinity; z1 = -Infinity}
  for (let i = 0; i < n; i++) if (solid[i]) {
    const reach = Math.abs(x[i]) + Math.abs(y[i]) + (z ? Math.abs(z[i]) : 0) + r[i]
    if (!(reach <= Number.MAX_VALUE)) return false
    if (reach > scale) scale = reach
    if (r[i] > largest) largest = r[i]
    if (x[i] < x0) x0 = x[i]; if (x[i] > x1) x1 = x[i]; if (y[i] < y0) y0 = y[i]; if (y[i] > y1) y1 = y[i]
    if (z) {if (z[i] < z0) z0 = z[i]; if (z[i] > z1) z1 = z[i]}
    count++
  }
  // In three dimensions the 27 cells around a slot pay from about twice as many solids.
  if (count < (z ? 2 : 1) * contactSweep.cells) return false
  let side = Math.max(2 * largest + 1e-6 * scale, Math.max(x1 - x0, y1 - y0, z1 - z0) / (8 * count), 1e-300)
  for (;;) {
    cellNx = Math.floor((x1 - x0) / side) + 1; cellNy = Math.floor((y1 - y0) / side) + 1; cellNz = z ? Math.floor((z1 - z0) / side) + 1 : 1
    if (cellNx * cellNy * cellNz <= 8 * count + 8) break
    side *= 2
  }
  if (!(side <= Number.MAX_VALUE)) return false
  cellX0 = x0; cellY0 = y0; cellZ0 = z0; cellSide = side
  const cells = cellNx * cellNy * cellNz
  if (cellHead.length < cells) cellHead = new Int32Array(2 * cells)
  if (cellNext.length < n) {cellNext = new Int32Array(2 * n); cellPrev = new Int32Array(2 * n); cellOf = new Int32Array(2 * n)}
  cellHead.fill(-1, 0, cells)
  // Slots in descending order, so each list starts in ascending slot order (the order does not change the result).
  for (let i = n - 1; i >= 0; i--) if (solid[i]) {
    const cell = cellIndex(w, three, i)
    cellOf[i] = cell; cellPrev[i] = -1; cellNext[i] = cellHead[cell]
    if (cellHead[cell] >= 0) cellPrev[cellHead[cell]] = i
    cellHead[cell] = i
  }
  return true
}

/** The pass over every solid pair from (i0, j0) on, in the order of the 0.38 loop. Pairs too far apart to move are
 * passed over here by the first test of pushApart (pushApart3), so the loop calls it only for the others. */
function separateLoop(w: World, three: boolean, i0: number, j0: number): boolean {
  const {n, x, y, r, solid} = w, z = w.z, square = contactSweep.square
  let moved = false
  if (three) {
    for (let i = i0; i < n; i++) if (solid[i]) for (let j = i === i0 ? j0 : i + 1; j < n; j++) if (solid[j]) {
      const dx = x[j] - x[i], dy = y[j] - y[i], dz = z![j] - z![i], R = r[i] + r[j]
      if (!(dx * dx + dy * dy + dz * dz < R * R)) continue
      if (pushApart3(w, i, j)) moved = true
    }
    return moved
  }
  for (let i = i0; i < n; i++) if (solid[i]) for (let j = i === i0 ? j0 : i + 1; j < n; j++) if (solid[j]) {
    const dx = x[j] - x[i], dy = y[j] - y[i], R = r[i] + r[j], R2 = R * R
    if (square && dx * dx + dy * dy > R2 && R2 >= 1e-280) continue
    if (pushApart(w, i, j)) moved = true
  }
  return moved
}

/** One pair of `separate`: moves an overlapping pair of slots i < j apart; the push, or 0 when the pair is left. */
function pushApart(w: World, i: number, j: number): number {
  const {x, y, m, r, fixed} = w
  if (fixed[i] && fixed[j]) return 0
  let dx = x[j] - x[i], dy = y[j] - y[i]
  const R = r[i] + r[j], R2 = R * R
  // 0.35: a pair farther apart than R squared cannot overlap by 10⁻⁹ R, which `hypot` would show at far more cost.
  // Only where R² is a normal number, so the squares carry their full precision (rounding moves them by ulps).
  if (contactSweep.square && dx * dx + dy * dy > R2 && R2 >= 1e-280) return 0
  const d = Math.hypot(dx, dy), overlap = R - d
  if (!(overlap > 1e-9 * R)) return 0
  if (d > 0) {dx /= d; dy /= d} else {dx = 1; dy = 0}
  const M = m[i] + m[j], push = overlap * (1 + 1e-9)
  if (fixed[i]) {x[j] += dx * push; y[j] += dy * push}
  else if (fixed[j]) {x[i] -= dx * push; y[i] -= dy * push}
  else {
    x[i] -= dx * push * m[j] / M; y[i] -= dy * push * m[j] / M
    x[j] += dx * push * m[i] / M; y[j] += dy * push * m[i] / M
  }
  return push
}

/** pushApart for spheres. */
function pushApart3(w: World, i: number, j: number): number {
  const {x, y, m, r, fixed} = w, z = w.z!
  if (fixed[i] && fixed[j]) return 0
  let dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i]
  const R = r[i] + r[j], d2 = dx * dx + dy * dy + dz * dz
  if (!(d2 < R * R)) return 0
  const d = Math.sqrt(d2), overlap = R - d
  if (!(overlap > 1e-9 * R)) return 0
  if (d > 0) {dx /= d; dy /= d; dz /= d} else {dx = 1; dy = 0; dz = 0}
  const M = m[i] + m[j], push = overlap * (1 + 1e-9)
  if (fixed[i]) {x[j] += dx * push; y[j] += dy * push; z[j] += dz * push}
  else if (fixed[j]) {x[i] -= dx * push; y[i] -= dy * push; z[i] -= dz * push}
  else {
    const pi = push * m[j] / M, pj = push * m[i] / M
    x[i] -= dx * pi; y[i] -= dy * pi; z[i] -= dz * pi
    x[j] += dx * pj; y[j] += dy * pj; z[j] += dz * pj
  }
  return push
}

function readBody(w: World, i: number): OrbitalBody {
  const b: OrbitalBody = {id: w.id[i], x: w.x[i], y: w.y[i], vx: w.vx[i], vy: w.vy[i], mass: w.m[i], radius: w.r[i]}
  if (w.z) {b.z = w.z[i]; b.vz = w.vz![i]}
  return b
}

function result(w: World): OrbitalBody[] {
  const out: OrbitalBody[] = []
  for (let i = 0; i < w.n; i++) if (w.alive[i]) out.push(readBody(w, i))
  return out
}

function checkStep(dt: number) {
  if (!(Number.isFinite(dt) && dt >= 0)) throw new RangeError('dt must be finite and non-negative')
}

/**
 * Advances the bodies by one step of `dt` seconds. Returns the surviving bodies in input order (fresh objects) and the
 * contacts of the step in time order. Shattered bodies leave `bodies`; their fragments are only in the impact.
 */
export function advanceCollisions(bodies: readonly OrbitalBody[], dt: number, options?: CollisionOptions): CollisionStep {
  checkStep(dt)
  const s = settings(options), w = load(bodies, options), impacts: OrbitalImpact[] = []
  if (dt > 0 && w.n) {forces(w, s); step(w, s, dt, impacts)}
  return {bodies: result(w), impacts, nextId: w.nextId}
}

export interface CollisionAccelerations {
  /** Accelerations in input order, L/s^2. */
  ax: Float64Array
  ay: Float64Array
  /** Third component; present only in a three-dimensional call. */
  az?: Float64Array
  /**
   * With `activeGravity: {tree}`: each body's error bound, L/s^2, the sum over the cells the tree accepted for it of
   * 3 G B2 / ((d − b_max)² + softening²)² (docs/guides/dynamics.md), with `symmetric` the per-pair bound given there.
   * |a − a_exact| stays within it up to rounding.
   * Zero for a body no cell was accepted for, and for passive bodies outside the tree.
   */
  bound?: Float64Array
}

/**
 * Gravitational accelerations of the bodies on one another, as a single advanceCollisions call evaluates them at the
 * start of its step (0.38): every gravity option applies, `passiveGravity: {every: K}` included as a cycle of K = 1.
 * Velocity fields are not forces and do not appear. Fixed bodies get their accelerations although they do not move.
 */
export function collisionAccelerations(bodies: readonly OrbitalBody[], options?: CollisionOptions): CollisionAccelerations {
  const s = settings(options), w = load(bodies, options), n = w.n
  if (s.activeTree >= 0) w.bound = new Float64Array(n)
  forces(w, s)
  if (s.passiveMode === 4 && s.gravity) {
    slowForces(w, s)
    for (let i = 0; i < n; i++) {w.ax[i] += w.bx[i]; w.ay[i] += w.by[i]; if (w.az) w.az[i] += w.bz[i]}
  }
  const out: CollisionAccelerations = {ax: w.ax.slice(0, n), ay: w.ay.slice(0, n)}
  if (w.az) out.az = w.az.slice(0, n)
  if (w.bound) out.bound = w.bound
  return out
}

export interface CollisionStepperOptions extends CollisionOptions {
  /**
   * Shatter fragments: `'keep'` (default) adds them as ordinary bodies after the step, in impact order; `'passive'`
   * adds them as passive bodies (a disruption's largest remnant stays solid when `disruption.remnant` is set); `'drop'`
   * leaves them to the caller, as advanceCollisions does.
   */
  fragments?: 'keep' | 'passive' | 'drop'
  /** Run in three dimensions even when no initial body carries `z` or `vz`. */
  spatial?: boolean
  /** Open slow cycle of `passiveGravity: {every: K}` to start in, as `CollisionStepper.cycle` reported it (0.31). */
  cycle?: CollisionCycle
}

/**
 * The open cycle of `passiveGravity: {every: K}` (0.31, docs/sim-0310.md §2): steps taken in it (0 at a boundary,
 * below K), seconds elapsed and the length of its opening half impulse, K·dt/2 for the dt of its first step. With the
 * bodies (whose velocities already hold the opening impulse) it is the whole state of a stepper, so a save written at
 * any step continues bit for bit after `sync(bodies, {cycle})`. Plain numbers: serialize them as they are.
 */
export interface CollisionCycle {
  phase: number
  elapsed: number
  opened: number
  /**
   * Digest of the state the cycle belongs to (0.32): 16 hex digits of a 64-bit hash over the live bodies in slot order,
   * their ids, passive and fixed flags, positions, velocities (0 for fixed bodies), masses and radii, bit for bit, and
   * whether the stepper is spatial. `sync(bodies, {cycle})` and the `cycle` option resume the cycle only when the
   * digest of the given bodies (in the given order, with their flags) equals it; otherwise the cycle is ignored, as if
   * none was given, so an edited save never hands an old cycle to new bodies. A cycle without `state` (0.31) is
   * resumed unchecked. Not a cryptographic hash.
   */
  state?: string
}

/** Options of `CollisionStepper.run` (0.31, docs/sim-0310.md §1). */
export interface CollisionRunOptions {
  /** Longest substep, s. */
  dt: number
  /** Most substeps. Default 10,000. */
  maxSteps?: number
  /**
   * Step limit of each substep (orbitalStepLimit with the stepper's gravity and softening): `'all'` (default) every
   * pair, `'solid'` without the pairs of two passive bodies (`passiveIds` set to the stepper's passive bodies), `false`
   * none (dt only).
   */
  limit?: 'all' | 'solid' | false
  /** With `passiveGravity: {every: K}`, cap each substep at the remaining time over the steps left in the open cycle,
   * so that a run the step limit does not cut ends on a cycle boundary. Default false. Since 0.32 it applies only
   * while the stepper holds a passive-passive pair that can move (two live passive bodies, not both fixed): without one
   * the slow impulse is zero, cycle boundaries change nothing and the substeps are those of a run without `align`.
   * Since 0.36 a cut substep after which the clock reads `seconds` (the shares left are below the clock's resolution
   * and rounding takes it there) closes the cycle with its closing half impulse, so the run ends on a boundary, as a
   * run of one substep at a time does (tests/unit/sim-0360.spec.ts). Before, the cycle stayed open by up to K − 1
   * phases of about 10⁻¹⁷ of the interval and the next run's first substep closed it. */
  align?: boolean
  /** Stop after the first substep that has contacts. Default false. */
  stopOnImpact?: boolean
  /** Stop after the first substep that ends with a watched pair within its distance (0.32). */
  watch?: CollisionWatch
  /**
   * Start the run's clock at `from` seconds instead of 0 (0.34): the run then goes from `from` to `seconds`, and
   * `CollisionRun.clock`, the events' `start` and `watch.inside`'s `start` read that clock. A host that cuts one
   * interval into several runs (to sample, to settle impacts) and passes each run's `clock` as the next `from` gets the
   * substeps of one run over the whole interval, and of one-substep runs, bit for bit; summing `elapsed` instead rounds
   * the clock differently and can change the last substep. Default 0, with the 0.33 result.
   */
  from?: number
}

/**
 * Pairs whose approach ends a run (0.32): after each substep the distance between the centres of every watched pair
 * of live bodies is compared with the pair's limit, and the run stops after the first substep that ends with a pair
 * at or inside it (`stopped: 'watch'`). A pair already inside at the start stops the run after one substep, so a host
 * that steps one substep at a time inside the limit (tidal damage summed per substep, say) can resume with `run` once
 * the pair has left. Only substep ends are tested: a pass in and out within one substep is not seen, so keep `dt`
 * short against the pair's approach time. Watching never changes the simulation. Pairs naming a body that is no
 * longer live (merged, shattered, removed) are skipped.
 *
 * Cost (0.33): a pair is measured again only when it may have reached its limit. After each substep every watched
 * body adds the straight distance from its previous substep end to its path length, and a pair whose last measured
 * gap (distance minus limit) still exceeds the path both bodies have covered since is skipped: by the triangle
 * inequality its centres cannot be within the limit. The skip is exact at substep ends (a small relative margin
 * covers rounding), so the stop, `watched` and the function calls are those of measuring every pair every substep.
 * The pair list is rebuilt after a substep with contacts (bodies merged, broke or appeared), and the path sums are
 * restarted every 2²⁰ substeps so their rounding stays inside the margin. A watch is set up per run, O(pairs) and one
 * `distance` call per pair, unless `reuse` keeps it for the next run; then each substep costs O(watched bodies +
 * pairs) of arithmetic, with no allocation once the arrays have grown and the square root only for the pairs measured.
 */
export interface CollisionWatch {
  /** Id pairs to watch. */
  pairs?: readonly (readonly [number, number])[]
  /** Watch each listed body against every other live non-passive body and against the other listed bodies. */
  ids?: readonly number[]
  /**
   * Limit between centres, L: one number for every pair, or a function of the two bodies (fresh objects, `a` the first
   * of the pair or the listed body), called again only when a mass or radius of the pair changes (a Roche distance,
   * for example). A non-finite or negative answer leaves the pair unwatched.
   */
  distance: number | ((a: OrbitalBody, b: OrbitalBody) => number)
  /**
   * With a `distance` function: an upper bound of every limit it returns, L (0.33). A pair is then not handed to the
   * function until its centres come within this bound, so far pairs cost no call; a limit above the bound is a
   * RangeError. Without it (default) each pair's limit is computed at the end of the run's first substep, as in 0.32.
   */
  maxDistance?: number
  /** With `ids`: also watch each listed body against the live passive bodies (0.33). Default false. */
  passive?: boolean
  /**
   * Keep this watch for the next run (0.33). Passing the same object again to the stepper's next `run`, with nothing
   * synced, set, appended, removed or advanced in between, continues it: limits already asked are kept (asked again
   * only when a mass or radius changes, as within one run) and pairs far from their limits are not measured again. So
   * a host that runs one substep at a time pays the setup and the `distance` calls once, not per run. Do not change
   * the object between runs; pass a new one to change the watch. Any other run, or another object, starts afresh.
   * Default false: each run sets the watch up again and asks every limit again, as in 0.32.
   */
  reuse?: boolean
  /**
   * Hand the pairs inside to the host instead of stopping (0.34). After each substep that ends with watched pairs at or
   * inside their limits, `inside(pairs, dt, start)` gets every such pair (fresh objects, in the watch's scan order:
   * `pairs`, then each listed body against the slots in order), the substep's length `dt` and the seconds into the run
   * at which it started; the run goes on unless it returns `true`, and then stops after that substep with
   * `stopped: 'watch'` (`'done'` on the run's last substep; `stopOnImpact` takes precedence on a substep with contacts).
   * Every substep the run takes is offered, the run's last one included whatever ends the run, so a host that sums
   * per-substep effects in the callback (tidal damage, say) charges each substep once and can stop where the sum
   * reaches its threshold. Substeps, bodies, impacts and the pairs handed over are those of running one substep at a
   * time (`maxSteps: 1`) and reading each run's pairs inside, bit for bit (tests/unit/sim-0340.spec.ts). The callback may read the
   * stepper (`get`, `bodies`, `order`, `flags`, `cycle`) but not change it: `run`, `advance`, `step`, `sync`, `set`,
   * `add` and `remove` throw while it runs. Without it (default) the run stops at the first such substep, as in 0.32.
   */
  inside?: (pairs: CollisionWatchHit[], dt: number, start: number) => boolean | void
  /** With `inside`: `'inside'` (default) calls it only after substeps with a pair inside, `'every'` after every substep,
   * with an empty list when no pair is inside (a host relaxing damage outside the limits, say) (0.34). */
  call?: 'inside' | 'every'
}

/** Step-end test of a watch; `changed`: the substep had contacts. `out` collects every pair inside (0.34). */
type Watcher = (changed: boolean, out?: CollisionWatchHit[]) => CollisionWatchHit | undefined
/** Per-pair and per-slot arrays of a watch (0.33). */
interface WatchScratch {
  pi: Int32Array, pj: Int32Array, limits: Float64Array, gap: Float64Array, fromI: Float64Array, fromJ: Float64Array
  ida: Float64Array, idb: Float64Array, ma: Float64Array, ra: Float64Array, mb: Float64Array, rb: Float64Array
  path: Float64Array, px: Float64Array, py: Float64Array, pz: Float64Array, movers: Int32Array, on: Uint8Array
}

/** The pair that ended a run with `watch` (0.32): the one deepest inside its limit (smallest distance over limit). */
export interface CollisionWatchHit {
  a: number
  b: number
  /** Distance between the centres at the end of the substep, L. */
  distance: number
  limit: number
}

/** One substep of a run that had contacts. */
export interface CollisionRunEvent {
  /** Seconds into the run at which the substep started (add each impact's `time`); on the run's clock with `from`. */
  start: number
  dt: number
  impacts: OrbitalImpact[]
}

export interface CollisionRun {
  /** Seconds advanced: `seconds` unless the run stopped early (`clock − from` with `from`, which may round). */
  elapsed: number
  /** With `from` (0.34): the run's clock at its end, `seconds` unless it stopped early. Pass it as the next `from`. */
  clock?: number
  steps: number
  /** Substeps with contacts, in order. */
  events: CollisionRunEvent[]
  /** All contacts of the run in order (the events' impacts, concatenated). */
  impacts: OrbitalImpact[]
  /** `'done'`, `'maxSteps'`, `'impact'` (stopOnImpact), `'watch'` (0.32) or `'stalled'` (a substep below the clock's
   * resolution). A watch or impact in the last substep reports `'done'`. */
  stopped: 'done' | 'maxSteps' | 'impact' | 'watch' | 'stalled'
  /** With `watch`: the pair that stopped the run, also when the stop fell on the last substep (0.32). With
   * `watch.inside` (0.34): the deepest pair at the end of the run's last substep, if one was inside. */
  watched?: CollisionWatchHit
  /**
   * Length of the run's last substep, s; 0 when no substep ran (0.33). After `stopped: 'watch'` it is the substep
   * that ended inside the limit, so a host that sums per-substep effects (tidal damage, say) can charge exactly it.
   */
  lastDt: number
}

/** Flags and id counter of `CollisionStepper.sync`. */
export interface CollisionSyncOptions {
  /** Passive ids among the synced bodies. Default: a live body keeps its flag; a new one is passive when the stepper's
   * `passiveIds` option names it. */
  passiveIds?: readonly number[]
  /** Fixed ids, with the same default as `passiveIds`. */
  fixedIds?: readonly number[]
  /** Next fragment id. Default: the larger of the stepper's `nextId` and one more than the largest synced id. */
  nextId?: number
  /**
   * Open slow cycle of `passiveGravity: {every: K}` (0.31, docs/sim-0310.md §2), as `CollisionStepper.cycle` reported
   * it with the same bodies. Default: an unchanged state keeps its cycle, a changed one starts a new cycle without the
   * closing impulse of the old one (the 0.30 behaviour). Since 0.32 a cycle whose `state` differs from the digest of
   * the synced bodies is ignored, with that default; `stepper.cycle.state === cycle.state` afterwards tells whether it
   * was resumed.
   */
  cycle?: CollisionCycle
  /**
   * Fragment floors by id (0.36, `minFragmentMass: 'lineage'`), as `CollisionStepper.floor` reported them, for a save
   * of kept fragments. Default: a live body keeps its floor, a new one has none (it counts as a body that came out of
   * no shatter). Ids not among the synced bodies are ignored.
   */
  floors?: ReadonlyMap<number, number> | Readonly<Record<number, number>>
}

/** A change of one live body: any body field but the id, and its flags. */
export type CollisionBodyPatch = Partial<Omit<OrbitalBody, 'id'>> & {passive?: boolean, fixed?: boolean}

export interface CollisionStepper {
  /** advance(dt), then the live bodies (fresh objects, slot order: survivors, then added bodies and kept fragments). */
  step(dt: number): CollisionStep
  /** One velocity Verlet step; returns its contacts in time order. Bodies are not copied out. */
  advance(dt: number): OrbitalImpact[]
  /**
   * Advance by `seconds` in substeps of at most `dt`, each limited by orbitalStepLimit on the live bodies (0.31,
   * docs/sim-0310.md §1). Bit for bit the host loop `t = 0; while (t < seconds) {remaining = seconds - t; h =
   * min(dt, remaining); h = orbitalStepLimit(bodies(), {gravity, softening, passiveIds?}, h); align: h = min(h,
   * remaining / (K - cycle.phase)); advance(h); t = h === remaining ? seconds : t + h}`, without copying bodies out.
   * Since 0.32 the align line applies only with a movable passive-passive pair (see `align`), and `watch` ends the loop
   * after a substep that leaves a watched pair within its distance. Since 0.34 `watch.inside` hands those pairs to the
   * host after each substep and the loop ends only when it returns true, and `from` starts the loop at `t = from`.
   * Since 0.36 an align-cut substep that ends the loop (`t` reads `seconds`) closes the open cycle (see `align`).
   */
  run(seconds: number, options: CollisionRunOptions): CollisionRun
  /** Live bodies as fresh objects. */
  bodies(): OrbitalBody[]
  /** Ids of the live bodies in slot order, the order of `bodies()` and of the cycle's `state` digest (0.32). */
  order(): number[]
  /** One live body as a fresh object. */
  get(id: number): OrbitalBody | undefined
  /** Whether a live body is passive or fixed; undefined for an unknown id. */
  flags(id: number): {passive: boolean, fixed: boolean} | undefined
  /** Fragment floor of a live body, M (0.36, `minFragmentMass: 'lineage'`): the lightest piece a shatter it takes part
   * in may make; 0 for a body that came out of no shatter, undefined for an unknown id. Save it with kept fragments and
   * hand it back through `sync({floors})`. */
  floor(id: number): number | undefined
  /** Add bodies with ids unique among the live ones. A planar stepper refuses bodies with `z` or `vz`. */
  add(bodies: readonly OrbitalBody[], flags?: {passive?: boolean, fixed?: boolean}): void
  /** Remove live bodies by id; returns how many were removed. */
  remove(ids: readonly number[]): number
  /**
   * Make the host's bodies the stepper's state (an edit, a replay, a loaded save, bodies added or removed), in the given
   * order. Afterwards the stepper is bit for bit the one `createCollisionStepper(bodies, {...options, passiveIds,
   * fixedIds, firstFragmentId: nextId, spatial: stepper.spatial})` would build, with the flags and id counter of
   * `CollisionSyncOptions`. When nothing differs from the live state (same ids in slot order, flags and every value
   * bit for bit), the step-end forces are kept and no force evaluation is spent (docs/sim-0300.md §3).
   */
  sync(bodies: readonly OrbitalBody[], options?: CollisionSyncOptions): void
  /** Change one live body in place; returns false for an unknown id. Equal to `sync` with that body replaced. */
  set(id: number, patch: CollisionBodyPatch): boolean
  /** Live bodies. */
  readonly size: number
  /** One more than the largest id used. */
  readonly nextId: number
  readonly spatial: boolean
  /** All-pairs force evaluations so far: one per step, plus one after every change of the body set. */
  readonly forceEvaluations: number
  /** The open slow cycle with `passiveGravity: {every: K}` (a fresh object, with the `state` digest of the live bodies
   * since 0.32); undefined in the other modes (0.31). */
  readonly cycle: CollisionCycle | undefined
}

function checkCycle(c: CollisionCycle, length: number) {
  const {phase, elapsed, opened, state} = c
  if (!(Number.isSafeInteger(phase) && phase >= 0 && phase < length && Number.isFinite(elapsed) && elapsed >= 0 && Number.isFinite(opened) && opened >= 0) ||
      (phase === 0 && (elapsed !== 0 || opened !== 0)))
    throw new RangeError(`cycle must have an integer phase in 0..${length - 1}, finite non-negative elapsed and opened, and both 0 at phase 0`)
  if (state !== undefined && !(typeof state === 'string' && /^[0-9a-f]{16}$/.test(state))) throw new RangeError('cycle.state must be 16 lowercase hex digits')
}

const stateBits = new Float64Array(1), stateWords = new Uint32Array(stateBits.buffer)
/** `CollisionCycle.state`: two 32-bit multiply-xorshift lanes over the bit patterns of the live slots' loaded state. */
function stateDigest(w: World): string {
  let h1 = 0x811c9dc5, h2 = w.z ? 0x2545f491 : 0x1b873593
  const feed = (v: number) => {
    // −0 reads as 0, as after a JSON round trip (0.33).
    stateBits[0] = v === 0 ? 0 : v
    for (let k = 0; k < 2; k++) {
      const x = stateWords[k]
      h1 = Math.imul(h1 ^ x, 0x9e3779b1); h1 ^= h1 >>> 15
      h2 = Math.imul(h2 ^ x, 0x85ebca77); h2 ^= h2 >>> 13
    }
  }
  const z = w.z, vz = w.vz
  for (let i = 0; i < w.n; i++) if (w.alive[i]) {
    feed(w.id[i]); feed(w.passive[i] | w.fixed[i] << 1)
    feed(w.x[i]); feed(w.y[i]); feed(w.vx[i]); feed(w.vy[i]); feed(w.m[i]); feed(w.r[i])
    if (z) {feed(z[i]); feed(vz![i])}
  }
  // Final avalanche of each lane (murmur3 fmix32) with the other folded in.
  const fmix = (h: number) => {h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0}
  const a = fmix(h1 ^ Math.imul(h2, 0x27d4eb2f)), b = fmix(h2 ^ a)
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

const KEYS = ['x', 'y', 'vx', 'vy', 'm', 'r', 'ax', 'ay', 't', 'ver', 'alive', 'fixed', 'solid', 'passive', 'z', 'vz', 'az', 'bx', 'by', 'bz', 'floor'] as const
/** The loaded state of a slot: everything a fresh load writes, so equal states give equal forces and steps. */
const STATE = ['x', 'y', 'vx', 'vy', 'm', 'r', 'fixed', 'passive', 'z', 'vz'] as const

/**
 * A collision world that persists between steps (docs/sim-0290.md, section 1). The step-end acceleration of velocity
 * Verlet is the next step's start acceleration, so a step costs one all-pairs force evaluation instead of the two of
 * advanceCollisions (load, forces at the start, forces at the end). Adding or removing bodies, or keeping fragments,
 * marks the forces stale and the next step evaluates them again.
 *
 * Without changes to the body set, `step(dt)` returns the same bodies, bit for bit, as feeding each step's bodies back
 * into advanceCollisions with `firstFragmentId: nextId`. With `fragments: 'keep'` it equals feeding
 * `[...bodies, ...fragments in impact order]` back when `minFragmentMass` is a number; under the default `'lineage'`
 * kept fragments carry floors that fed-back bodies do not, so the two part at the first contact the floor holds back.
 * Dead slots are compacted in order, which changes no sum.
 * `sync` and `set` take the host's edits between steps (docs/sim-0300.md §3).
 */
export function createCollisionStepper(initial: readonly OrbitalBody[], options: CollisionStepperOptions = {}): CollisionStepper {
  const s = settings(options), keep = options.fragments ?? 'keep'
  if (keep !== 'keep' && keep !== 'passive' && keep !== 'drop') throw new RangeError("fragments must be 'keep', 'passive' or 'drop'")
  let w = load(initial, options, !!options.spatial)
  const cycle = s.passiveMode === 4 ? s.passiveParam : 1
  w.cycle = cycle
  let stale = true, evaluations = 0
  // Set while a `watch.inside` callback runs (0.34): the stepper is then read-only.
  let busy = false
  const idle = () => {if (busy) throw new Error('The collision stepper cannot be changed from a watch.inside callback')}
  // The next evaluation keeps the open cycle (it was given with the bodies) instead of starting a new one.
  let keepCycle = false
  const setCycle = (target: World, c: CollisionCycle) => {target.phase = c.phase; target.cycleTime = c.elapsed; target.opened = c.opened}
  /** Whether a given cycle belongs to the loaded state of `target` (always, for a 0.31 cycle without `state`). */
  const belongs = (target: World, c: CollisionCycle) => {checkCycle(c, cycle); return c.state === undefined || c.state === stateDigest(target)}
  if (options.cycle && belongs(w, options.cycle)) {setCycle(w, options.cycle); keepCycle = true}
  // The digest of the live state, recomputed after anything that can change it (`revision`).
  let revision = 0, digestAt = -1, digest = ''
  const currentDigest = () => {if (digestAt !== revision) {digest = stateDigest(w); digestAt = revision}; return digest}
  // id -> live slot, rebuilt on demand after anything that can move, kill or rename a slot.
  let index: Map<number, number> | null = null
  // A change of the body set ends an open slow cycle without its closing impulse (the state is then what the host saw).
  const evaluate = () => {
    forces(w, s); evaluations++; stale = false; w.slowFresh = false
    if (!keepCycle) {w.phase = 0; w.cycleTime = 0; w.opened = 0}
    keepCycle = false
  }
  function live() {let k = 0; for (let i = 0; i < w.n; i++) k += w.alive[i]; return k}
  function slot(id: number) {
    if (!index) {index = new Map(); for (let i = 0; i < w.n; i++) if (w.alive[i]) index.set(w.id[i], i)}
    return index.get(id) ?? -1
  }
  function reserve(need: number) {
    const cap = w.x.length
    if (need <= cap) return
    const next = alloc(Math.max(need, 2 * cap, 16), !!w.z)
    for (const key of KEYS) {
      const from = w[key], to = next[key]
      if (from && to) (to as Float64Array).set(from as Float64Array)
    }
    next.n = w.n; next.id = w.id; next.nextId = w.nextId; next.born = w.born
    next.phase = w.phase; next.cycle = w.cycle; next.cycleTime = w.cycleTime; next.opened = w.opened; next.slowFresh = w.slowFresh
    w = next
  }
  /** Drops dead slots, keeping order: every force sum runs over live slots in slot order, so no value changes. */
  function compact() {
    let k = 0
    for (let i = 0; i < w.n; i++) if (w.alive[i]) {
      if (k !== i) {
        for (const key of KEYS) {
          const a = w[key]
          if (a) a[k] = a[i]
        }
        w.id[k] = w.id[i]
      }
      k++
    }
    for (let i = k; i < w.n; i++) w.alive[i] = w.solid[i] = 0
    w.id.length = k; w.n = k
    index = null
  }
  function checkNew(bodies: readonly OrbitalBody[], ids: Set<number>) {
    for (const [k, b] of bodies.entries()) {
      if (!Number.isSafeInteger(b.id) || ids.has(b.id)) throw new RangeError(`Body ${k}: id must be a unique safe integer`)
      if (!w.z && (b.z !== undefined || b.vz !== undefined)) throw new RangeError(`Body ${b.id}: a planar stepper takes no z or vz; create it with spatial: true`)
      ids.add(b.id)
    }
  }
  function append(bodies: readonly OrbitalBody[], fixed: boolean, passive: boolean | ((b: OrbitalBody) => boolean)) {
    idle()
    const ids = new Set<number>()
    for (let i = 0; i < w.n; i++) if (w.alive[i]) ids.add(w.id[i])
    checkNew(bodies, ids)
    reserve(w.n + bodies.length)
    for (const b of bodies) {
      put(w, w.n, b, fixed, typeof passive === 'function' ? passive(b) : passive)
      w.n++
      if (b.id >= w.nextId) w.nextId = b.id + 1
    }
    if (bodies.length) {stale = true; keepCycle = false; index = null; revision++}
  }
  function advance(dt: number): OrbitalImpact[] {
    idle()
    checkStep(dt)
    const impacts: OrbitalImpact[] = []
    if (!(dt > 0) || !w.n) return impacts
    if (stale) evaluate()
    step(w, s, dt, impacts)
    evaluations++; revision++
    if (impacts.length) index = null
    if (keep !== 'drop') {
      const made: OrbitalBody[] = [], solidIds = new Set<number>()
      for (const e of impacts) {
        for (const f of e.fragments) made.push(f)
        if (e.remnant !== undefined) solidIds.add(e.remnant)
      }
      if (made.length) {
        // The bodies that took part in the slow cycle close it before the fragments join.
        closeCycle(w, s)
        const top = w.nextId, first = w.n
        append(made, false, keep === 'passive' ? (b: OrbitalBody) => !solidIds.has(b.id) : false)
        w.nextId = top
        // Their fragment floors (0.36), in the same impact order.
        for (let k = 0; k < made.length; k++) w.floor[first + k] = w.born[k]
      }
    }
    if (w.n > 64 && 2 * live() < w.n) compact()
    return impacts
  }
  function sync(bodies: readonly OrbitalBody[], o: CollisionSyncOptions = {}) {
    idle()
    checkNew(bodies, new Set())
    const passiveSet = o.passiveIds ? new Set(o.passiveIds) : null, fixedSet = o.fixedIds ? new Set(o.fixedIds) : null
    const optionPassive = new Set(options.passiveIds), optionFixed = new Set(options.fixedIds)
    let top = -Infinity
    for (const b of bodies) if (b.id > top) top = b.id
    const nextId = o.nextId ?? Math.max(w.nextId, bodies.length ? top + 1 : 0)
    if (!Number.isSafeInteger(nextId)) throw new RangeError('nextId must be a safe integer')
    const given = o.floors === undefined ? null : o.floors instanceof Map ? o.floors : new Map(Object.entries(o.floors).map(([k, v]) => [Number(k), v]))
    if (given) for (const v of given.values()) if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0)) throw new RangeError('floors must be finite and non-negative')
    const floorOf = (b: OrbitalBody) => {const at = slot(b.id); return given?.get(b.id) ?? (at >= 0 ? w.floor[at] : 0)}
    const flagsOf = (b: OrbitalBody) => {
      const at = slot(b.id)
      return [passiveSet ? passiveSet.has(b.id) : at >= 0 ? !!w.passive[at] : optionPassive.has(b.id),
        fixedSet ? fixedSet.has(b.id) : at >= 0 ? !!w.fixed[at] : optionFixed.has(b.id)] as const
    }
    // Unchanged state: the same live slots in order with the values a fresh load would write, so the step-end forces
    // still hold and nothing is reloaded.
    if (!stale) {
      let k = 0, same = true
      const three = !!w.z
      for (let i = 0; i < w.n && same; i++) if (w.alive[i]) {
        const b = bodies[k++]
        if (!b || b.id !== w.id[i]) {same = false; break}
        const [passive, fixed] = flagsOf(b)
        same = passive === !!w.passive[i] && fixed === !!w.fixed[i] && Object.is(b.x, w.x[i]) && Object.is(b.y, w.y[i]) &&
          Object.is(fixed ? 0 : b.vx, w.vx[i]) && Object.is(fixed ? 0 : b.vy, w.vy[i]) && Object.is(b.mass, w.m[i]) && Object.is(b.radius, w.r[i]) &&
          (!three || (Object.is(b.z ?? 0, w.z![i]) && Object.is(fixed ? 0 : b.vz ?? 0, w.vz![i])))
      }
      if (same && k === bodies.length) {
        // put() validates; a body that passed the comparison is already valid.
        if (o.cycle && belongs(w, o.cycle)) setCycle(w, o.cycle)
        if (given) for (let i = 0; i < w.n; i++) if (w.alive[i]) w.floor[i] = given.get(w.id[i]) ?? w.floor[i]
        if (live() !== w.n) compact()
        w.nextId = nextId
        return
      }
    }
    const next = alloc(Math.max(bodies.length, w.x.length), !!w.z)
    bodies.forEach((b, k) => {const [passive, fixed] = flagsOf(b); put(next, k, b, fixed, passive); next.floor[k] = floorOf(b)})
    next.n = bodies.length; next.id = bodies.map(b => b.id); next.nextId = nextId; next.cycle = cycle
    const resume = !!o.cycle && belongs(next, o.cycle)
    if (resume) setCycle(next, o.cycle!)
    w = next; index = null; stale = true; keepCycle = resume; revision++
  }
  let order = new Int32Array(0)
  const emptyF = new Float64Array(0), emptyI = new Int32Array(0)
  /** Arrays of the live watch, grown as needed (0.33). */
  let watchScratch: WatchScratch = {pi: emptyI, pj: emptyI, limits: emptyF, gap: emptyF, fromI: emptyF, fromJ: emptyF, ida: emptyF, idb: emptyF,
    ma: emptyF, ra: emptyF, mb: emptyF, rb: emptyF, path: emptyF, px: emptyF, py: emptyF, pz: emptyF, movers: emptyI, on: new Uint8Array(0)}
  /** The watch a run left for the next one (`CollisionWatch.reuse`), with the state it belongs to. */
  let kept: {spec: CollisionWatch, test: Watcher, revision: number, world: World, n: number} | null = null
  /** Whether the slow cycle can move anything: two live passive bodies, at least one of them not fixed. */
  function slowPair() {
    let passive = 0, free = 0
    for (let i = 0; i < w.n; i++) if (w.alive[i] && w.passive[i]) {passive++; if (!w.fixed[i]) free++; if (passive >= 2 && free) return true}
    return false
  }
  function run(seconds: number, o: CollisionRunOptions): CollisionRun {
    idle()
    const {dt, maxSteps = 10000, limit = 'all', align = false, stopOnImpact = false} = o
    if (!(Number.isFinite(seconds) && seconds >= 0)) throw new RangeError('seconds must be finite and non-negative')
    if (!(Number.isFinite(dt) && dt > 0)) throw new RangeError('dt must be finite and positive')
    if (!(Number.isSafeInteger(maxSteps) && maxSteps >= 0)) throw new RangeError('maxSteps must be a non-negative safe integer')
    if (limit !== 'all' && limit !== 'solid' && limit !== false) throw new RangeError("limit must be 'all', 'solid' or false")
    // A kept watch continues only with the same object on the state it was left at: nothing synced, set, added,
    // removed, advanced or compacted since.
    const reuse = !!o.watch?.reuse, prior = kept
    kept = null
    const watcher = !o.watch ? null : reuse && prior && prior.spec === o.watch && prior.revision === revision && prior.world === w && prior.n === w.n
      ? prior.test : createWatcher(o.watch)
    const inside = o.watch?.inside, every = o.watch?.call === 'every', exact = o.from !== undefined || inside !== undefined
    if (inside !== undefined && typeof inside !== 'function') throw new RangeError('watch.inside must be a function')
    if (o.watch?.call !== undefined && o.watch.call !== 'inside' && o.watch.call !== 'every') throw new RangeError("watch.call must be 'inside' or 'every'")
    const from = o.from ?? 0
    if (!(Number.isFinite(from) && from >= 0 && from <= seconds)) throw new RangeError('from must be finite, non-negative and at most seconds')
    const events: CollisionRunEvent[] = [], impacts: OrbitalImpact[] = []
    let t = from, steps = 0, lastDt = 0, stopped: CollisionRun['stopped'] = 'done', watched: CollisionWatchHit | undefined
    while (t < seconds) {
      if (steps >= maxSteps) {stopped = 'maxSteps'; break}
      const remaining = seconds - t
      let h = dt < remaining ? dt : remaining
      if (limit && w.n) {
        if (order.length < w.n) order = new Int32Array(w.x.length)
        let count = 0
        for (let i = 0; i < w.n; i++) if (w.alive[i]) order[count++] = i
        h = stepLimitSlots(w, order, count, limit === 'solid' ? w.passive : null, s.gravity, s.softening, h)
      }
      let cut = false
      if (align && cycle > 1 && s.gravity > 0 && slowPair()) {
        const phase = stale && !keepCycle ? 0 : w.phase, share = remaining / (cycle - phase)
        if (share < h) {h = share; cut = true}
      }
      // A substep below the clock's resolution stalls the run. With `from` or `watch.inside` (0.34) one that `align`
      // cut is taken, as a one-substep run takes it: each moves the cycle on, so within K of them the share is the
      // whole remainder and the run ends.
      if (!(t + h > t) && !(exact && cut && h > 0)) {stopped = 'stalled'; break}
      const start = t, hit = advance(h)
      steps++; lastDt = h
      t = h === remaining ? seconds : t + h
      // 0.36: a share of `align` is at most half the remainder, so only rounding brings the clock to `seconds` on a cut
      // substep. The run ends there, and the open cycle closes with it: the phases left would have lasted less than the
      // clock's resolution, and the next run would otherwise start one substep into a cycle.
      if (cut && t === seconds && w.phase) {closeCycle(w, s); revision++}
      if (hit.length) {
        events.push({start, dt: h, impacts: hit})
        for (const e of hit) impacts.push(e)
      }
      if (!inside) {
        const near = watcher ? watcher(hit.length > 0) : undefined
        if (near) watched = near
        if (hit.length && stopOnImpact) {stopped = t < seconds ? 'impact' : 'done'; break}
        if (near) {stopped = t < seconds ? 'watch' : 'done'; break}
        continue
      }
      // 0.34: every pair inside goes to the host, which decides whether the run stops.
      const pairs: CollisionWatchHit[] = [], near = watcher!(hit.length > 0, pairs)
      watched = near
      let stop = false
      if (near || every) {
        busy = true
        try {stop = inside(pairs, h, start) === true} finally {busy = false}
      }
      if (hit.length && stopOnImpact) {stopped = t < seconds ? 'impact' : 'done'; break}
      if (stop) {stopped = t < seconds ? 'watch' : 'done'; break}
    }
    if (watcher && reuse) kept = {spec: o.watch!, test: watcher, revision, world: w, n: w.n}
    const out: CollisionRun = {elapsed: o.from === undefined ? t : t - from, steps, events, impacts, stopped, lastDt}
    if (watched) out.watched = watched
    if (o.from !== undefined) out.clock = t
    return out
  }
  /**
   * The step-end test of `CollisionRunOptions.watch` (0.32). Limits are cached per pair by the masses and radii they
   * saw. Since 0.33 a pair is measured only when the path its two bodies covered since its last measure could have
   * closed its gap (see `CollisionWatch`); `changed` (the substep had contacts) rebuilds the pair list first. The
   * arrays live in `watchScratch`: one watch is live at a time.
   */
  function createWatcher(spec: CollisionWatch): Watcher {
    const {pairs = [], ids = [], distance, maxDistance, passive: withPassive = false} = spec
    if (typeof distance === 'number' ? !(Number.isFinite(distance) && distance >= 0) : typeof distance !== 'function')
      throw new RangeError('watch.distance must be a finite non-negative number or a function')
    if (maxDistance !== undefined && !(Number.isFinite(maxDistance) && maxDistance >= 0))
      throw new RangeError('watch.maxDistance must be a finite non-negative number')
    for (const p of pairs) if (!(Array.isArray(p) && p.length === 2 && Number.isSafeInteger(p[0]) && Number.isSafeInteger(p[1]) && p[0] !== p[1]))
      throw new RangeError('watch.pairs must hold pairs of two different safe integer ids')
    for (const id of ids) if (!Number.isSafeInteger(id)) throw new RangeError('watch.ids must be safe integers')
    const listed = ids.length ? new Set(ids) : null, fixedLimit = typeof distance === 'number'
    const limitOf = fixedLimit ? null : distance as (a: OrbitalBody, b: OrbitalBody) => number
    // Every limit is at most `bound`: the one distance, the declared maximum, or unknown.
    const bound = fixedLimit ? distance : maxDistance ?? Infinity
    // Pairs as slots, in the order 0.32 scanned them (`pairs`, then each listed body against the slots in order), so a
    // tie for the deepest pair goes the same way. `limits` NaN: not asked yet, −1: unwatched. `gap`: distance at the
    // last measure less the limit (or `bound` before the limit is known) less a rounding margin; −∞ measures next time.
    // `fromI`, `fromJ`: the bodies' path lengths at that measure. With a function, `ida`…`rb` hold the ids, masses and
    // radii the limit was asked with (the 0.32 cache, kept per pair and carried over a rebuild).
    let S = watchScratch, count = 0, moverCount = 0, since = 0
    const grow = (pairCount: number, slots: number) => {
      if (S.pi.length < pairCount) {
        const k = Math.max(pairCount, 2 * S.pi.length)
        S = watchScratch = {...S, pi: new Int32Array(k), pj: new Int32Array(k), limits: new Float64Array(k), gap: new Float64Array(k),
          fromI: new Float64Array(k), fromJ: new Float64Array(k), ida: new Float64Array(k), idb: new Float64Array(k),
          ma: new Float64Array(k), ra: new Float64Array(k), mb: new Float64Array(k), rb: new Float64Array(k)}
      }
      if (S.path.length < slots) {
        const k = Math.max(slots, 2 * S.path.length)
        S = watchScratch = {...S, path: new Float64Array(k), px: new Float64Array(k), py: new Float64Array(k), pz: new Float64Array(k),
          movers: new Int32Array(k), on: new Uint8Array(k)}
      }
    }
    const ask = (p: number, i: number, j: number) => {
      const answer = limitOf!(readBody(w, i), readBody(w, j))
      const limit = Number.isFinite(answer) && answer >= 0 ? answer : -1
      if (limit > bound) throw new RangeError(`watch.distance gave ${answer} for bodies ${w.id[i]} and ${w.id[j]}, above watch.maxDistance ${bound}`)
      S.ida[p] = w.id[i]; S.idb[p] = w.id[j]; S.ma[p] = w.m[i]; S.ra[p] = w.r[i]; S.mb[p] = w.m[j]; S.rb[p] = w.r[j]
      return S.limits[p] = limit
    }
    /** Starts every pair afresh: path lengths from zero at the current positions, every pair measured next time. */
    const rebase = () => {
      const {path, px, py, pz, movers, gap} = S, x = w.x, y = w.y, z = w.z
      for (let k = 0; k < moverCount; k++) {const i = movers[k]; path[i] = 0; px[i] = x[i]; py[i] = y[i]; pz[i] = z ? z[i] : 0}
      gap.fill(-Infinity, 0, count)
      since = 0
    }
    const build = () => {
      const n = w.n
      // The limits asked so far, by ids, with the masses and radii they saw (only after contacts, so rarely).
      let known: Map<number, Map<number, number>> | null = null
      let old: {ida: Float64Array, idb: Float64Array, ma: Float64Array, ra: Float64Array, mb: Float64Array, rb: Float64Array, limits: Float64Array} | null = null
      if (limitOf && count) {
        old = {ida: S.ida.slice(0, count), idb: S.idb.slice(0, count), ma: S.ma.slice(0, count), ra: S.ra.slice(0, count),
          mb: S.mb.slice(0, count), rb: S.rb.slice(0, count), limits: S.limits.slice(0, count)}
        known = new Map()
        for (let p = 0; p < count; p++) if (old.limits[p] === old.limits[p]) {
          let row = known.get(old.ida[p])
          if (!row) known.set(old.ida[p], row = new Map())
          row.set(old.idb[p], p)
        }
      }
      let most = 0
      for (const [a, b] of pairs) if (slot(a) >= 0 && slot(b) >= 0) most++
      if (listed) for (const id of listed) if (slot(id) >= 0) most += n
      grow(most, n)
      const {pi, pj, limits, on} = S
      count = 0
      const add = (i: number, j: number) => {
        pi[count] = i; pj[count] = j
        let limit = fixedLimit ? distance : NaN
        const q = known?.get(w.id[i])?.get(w.id[j])
        if (q !== undefined && old!.ma[q] === w.m[i] && old!.ra[q] === w.r[i] && old!.mb[q] === w.m[j] && old!.rb[q] === w.r[j]) {
          limit = old!.limits[q]
          S.ida[count] = old!.ida[q]; S.idb[count] = old!.idb[q]; S.ma[count] = old!.ma[q]; S.ra[count] = old!.ra[q]; S.mb[count] = old!.mb[q]; S.rb[count] = old!.rb[q]
        }
        limits[count++] = limit
      }
      for (const [a, b] of pairs) {
        const i = slot(a), j = slot(b)
        if (i >= 0 && j >= 0) add(i, j)
      }
      if (listed) for (const id of listed) {
        const i = slot(id)
        if (i < 0) continue
        for (let j = 0; j < n; j++) if (j !== i && w.alive[j]) {
          const other = w.id[j], both = listed.has(other)
          // Each pair of two listed bodies once, from the smaller id.
          if (both ? other > id : withPassive || !w.passive[j]) add(i, j)
        }
      }
      on.fill(0, 0, n)
      for (let p = 0; p < count; p++) on[pi[p]] = on[pj[p]] = 1
      moverCount = 0
      for (let i = 0; i < n; i++) if (on[i]) S.movers[moverCount++] = i
      rebase()
    }
    build()
    // Relative margins over rounding: of a square root against Math.hypot (a few ulps) and of summed path lengths. The
    // sums are restarted every REBASE substeps, so their rounding (about 1.1e-16 of a sum per substep) stays below SKIP.
    const MARGIN = 1e-9, SKIP = 1 + 1e-9, REBASE = 1 << 20
    return (changed: boolean, out?: CollisionWatchHit[]) => {
      const x = w.x, y = w.y, z = w.z
      if (changed) build()
      else if (++since >= REBASE) rebase()
      else {
        const {movers, path, px, py, pz} = S
        for (let k = 0; k < moverCount; k++) {
          const i = movers[k], dx = x[i] - px[i], dy = y[i] - py[i], dz = z ? z[i] - pz[i] : 0
          path[i] += Math.sqrt(dx * dx + dy * dy + dz * dz)
          px[i] = x[i]; py[i] = y[i]
          if (z) pz[i] = z[i]
        }
      }
      const {pi, pj, limits, gap, fromI, fromJ, path} = S
      let best: CollisionWatchHit | undefined, ratio = Infinity
      for (let p = 0; p < count; p++) {
        const i = pi[p], j = pj[p], g = gap[p]
        // Neither body can have closed the gap: |r_j − r_i| ≥ gap at the measure − both paths since (triangle inequality).
        if (g > 0 && g > (path[i] - fromI[p] + path[j] - fromJ[p]) * SKIP) continue
        let limit = limits[p]
        if (limit < 0) continue
        const dx = x[j] - x[i], dy = y[j] - y[i], dz = z ? z[j] - z[i] : 0
        let d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        if (d === Infinity) d = Math.hypot(dx, dy, dz)
        fromI[p] = path[i]; fromJ[p] = path[j]
        if (limit !== limit) {
          const far = d - bound - MARGIN * (d + bound)
          if (far > 0) {gap[p] = far; continue}
          limit = ask(p, i, j)
          if (limit < 0) {gap[p] = Infinity; continue}
        }
        const left = gap[p] = d - limit - MARGIN * (d + limit)
        if (left > 0) continue
        // The 0.32 test, unchanged.
        const dd = Math.hypot(dx, dy, dz)
        if (!(dd <= limit)) continue
        const r = limit > 0 ? dd / limit : dd > 0 ? Infinity : 0
        if (out) out.push({a: w.id[i], b: w.id[j], distance: dd, limit})
        if (!best || r < ratio) {best = {a: w.id[i], b: w.id[j], distance: dd, limit}; ratio = r}
      }
      return best
    }
  }
  return {
    advance,
    run,
    step(dt) {
      const impacts = advance(dt)
      return {bodies: result(w), impacts, nextId: w.nextId}
    },
    bodies: () => result(w),
    order() {const ids: number[] = []; for (let i = 0; i < w.n; i++) if (w.alive[i]) ids.push(w.id[i]); return ids},
    get(id) {const i = slot(id); return i < 0 ? undefined : readBody(w, i)},
    flags(id) {const i = slot(id); return i < 0 ? undefined : {passive: !!w.passive[i], fixed: !!w.fixed[i]}},
    floor(id) {const i = slot(id); return i < 0 ? undefined : w.floor[i]},
    add(bodies, flags = {}) {append(bodies, !!flags.fixed, !!flags.passive)},
    remove(ids) {
      idle()
      let k = 0
      for (const id of new Set(ids)) {
        const i = slot(id)
        if (i >= 0) {w.alive[i] = w.solid[i] = 0; k++}
      }
      if (k) {stale = true; keepCycle = false; index = null; revision++}
      return k
    },
    sync,
    set(id, patch) {
      idle()
      const i = slot(id)
      if (i < 0) return false
      const {passive, fixed, ...fields} = patch
      const b = {...readBody(w, i), ...fields, id}
      if (!w.z && (b.z !== undefined || b.vz !== undefined)) throw new RangeError(`Body ${id}: a planar stepper takes no z or vz; create it with spatial: true`)
      const before = STATE.map(key => w[key]?.[i])
      const ax = w.ax[i], ay = w.ay[i], az = w.az?.[i], floor = w.floor[i]
      put(w, i, b, fixed ?? !!w.fixed[i], passive ?? !!w.passive[i])
      w.ax[i] = ax; w.ay[i] = ay; w.floor[i] = floor
      if (w.az) w.az[i] = az!
      if (STATE.some((key, k) => !Object.is(w[key]?.[i], before[k]))) {stale = true; keepCycle = false; revision++}
      return true
    },
    get size() {return live()},
    get nextId() {return w.nextId},
    get spatial() {return !!w.z},
    get forceEvaluations() {return evaluations},
    get cycle() {
      if (s.passiveMode !== 4) return undefined
      // A pending change of the body set ends the open cycle at the next step.
      const state = currentDigest()
      return stale && !keepCycle ? {phase: 0, elapsed: 0, opened: 0, state} : {phase: w.phase, elapsed: w.cycleTime, opened: w.opened, state}
    },
  }
}

export interface TrajectoryPrediction {
  /** Centre of the body at the start and after each step; the last point is the centre at first contact, if any. */
  points: [number, number][]
  /** In a three-dimensional call, the z of each point, index for index; absent in the plane. */
  depths?: number[]
  /** First contact involving the body. */
  impact?: OrbitalImpact
}

/**
 * Runs the same kernel as advanceCollisions for up to `steps` steps and records the path of body `id`, stopping at its
 * first contact (bounce, merge or shatter). Other bodies collide, merge and shatter along the way as they would.
 */
export function predictTrajectory(bodies: readonly OrbitalBody[], id: number, dt: number, steps: number, options?: CollisionOptions): TrajectoryPrediction {
  return trace(bodies, [id], dt, steps, options, 1).get(id)!
}

/**
 * predictTrajectory for several bodies from one shared integration. Watching never changes the simulation, so each
 * entry equals predictTrajectory(bodies, id, dt, steps, options) thinned to every `stride`-th step: the start, each
 * step whose number is a multiple of `stride`, the last step if it is not, and the centre at first contact (with the
 * same impact and in-step `impact.time`). The run stops once every watched body has touched something or `steps` ran
 * out. Repeated ids share one entry; an unknown id throws like predictTrajectory. Keys follow the first occurrence.
 */
export function predictTrajectories(bodies: readonly OrbitalBody[], ids: readonly number[], dt: number, steps: number,
  options?: CollisionOptions, stride = 1): Map<number, TrajectoryPrediction> {
  return trace(bodies, ids, dt, steps, options, stride)
}

function trace(bodies: readonly OrbitalBody[], ids: readonly number[], dt: number, steps: number,
  options: CollisionOptions | undefined, stride: number): Map<number, TrajectoryPrediction> {
  checkStep(dt)
  if (!(Number.isSafeInteger(steps) && steps >= 0)) throw new RangeError('steps must be a non-negative safe integer')
  if (!(Number.isSafeInteger(stride) && stride >= 1)) throw new RangeError('stride must be a positive safe integer')
  const s = settings(options), w = load(bodies, options)
  if (s.passiveMode === 4) w.cycle = s.passiveParam
  const slotOf = new Map<number, number>()
  for (let i = 0; i < w.n; i++) slotOf.set(w.id[i], i)
  const out = new Map<number, TrajectoryPrediction>()
  // Active watched slots, compacted as bodies reach their first contact, and each slot's prediction.
  const active: number[] = [], track: TrajectoryPrediction[] = []
  for (const id of ids) {
    if (out.has(id)) continue
    const k = slotOf.get(id)
    if (k === undefined) throw new RangeError(`No body with id ${id}`)
    out.set(id, track[k] = w.z ? {points: [[w.x[k], w.y[k]]], depths: [w.z[k]]} : {points: [[w.x[k], w.y[k]]]})
    active.push(k)
  }
  if (!dt || !active.length || !steps) return out
  const watch: Watch = {on: new Uint8Array(w.n), cx: new Float64Array(w.n), cy: new Float64Array(w.n), cz: new Float64Array(w.z ? w.n : 0)}
  const z = w.z
  for (const k of active) watch.on[k] = 1
  forces(w, s)
  const impacts: OrbitalImpact[] = []
  for (let n = 1; n <= steps && active.length; n++) {
    impacts.length = 0
    for (const k of active) watch.cx[k] = NaN
    step(w, s, dt, impacts, watch)
    // Impacts are in time order, so the first one naming a watched body is its first contact.
    let live = active.length
    for (const e of impacts) for (const k of [slotOf.get(e.a)!, slotOf.get(e.b)!]) if (watch.on[k]) {
      watch.on[k] = 0; live--
      track[k].points.push([watch.cx[k], watch.cy[k]]); track[k].impact = e
      if (z) track[k].depths!.push(watch.cz[k])
    }
    if (live < active.length) {
      live = 0
      for (const k of active) if (watch.on[k]) active[live++] = k
      active.length = live
    }
    if (n % stride === 0 || n === steps) for (const k of active) {
      track[k].points.push([w.x[k], w.y[k]])
      if (z) track[k].depths!.push(z[k])
    }
  }
  return out
}
