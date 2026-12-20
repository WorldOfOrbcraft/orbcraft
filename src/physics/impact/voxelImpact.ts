// Two-body voxel fracture (layer: physics; illustrative, not a hydrocode). Migrated from Doomsday's engine/voxelImpact
// as generic structural types: no DOM, renderer, game state or Earth dataset is referenced.
//
// Units: metres, kilograms, seconds, radians. `strength` is a relative cohesion factor (1 = reference rock) and
// `splitSpeed` (m/s) sets the specific cohesion energy 0.35·splitSpeed²·strength; both are authored, not measured.
// Each body is a unit-sphere lattice of equal-volume cells in contact coordinates. A retarded pulse (./stress) fails
// cells near the contact; failed cells are reduced to the fragment budget by farthest-site Voronoi partition. Mass,
// volume (Σr³), barycentre and linear momentum close exactly; the translational kinetic energy given to the fragments
// is `ejectaShare` of the pair's relative kinetic energy; angular momentum closes about the z axis only.
import {dot3, length3} from '../../core/sphereMath'
import {add, scale, type V} from '../math'
import {footprint, localDamage, scarAfterStrike, type Scars} from './fractureMemory'
import {stressDamage} from './stress'

export type Vec3 = V

/** A body entering, or a fragment leaving, a fracture. Inputs are never mutated. */
export interface ImpactBody {
  id: number
  /** kg */
  mass: number
  /** Volume-equivalent sphere radius, m. */
  radius: number
  /** m, in the pair's shared inertial frame. */
  position: Vec3
  /** m/s */
  velocity: Vec3
  /** Body-fixed orientation about z, rad. Rotates the six-lobe `scars` frame. */
  angle: number
  /** Spin about z, rad/s. */
  spin: number
  /** Relative cohesion, > 0. 1 = reference rock; the caller maps material to it. */
  strength: number
  /** Axis ratio of the second moment in the contact plane, ≥ 1. Default 1 (sphere). */
  aspect?: number
  /** Six-lobe fracture history in [0,1] (see ./fractureMemory). */
  scars?: Scars
}

export interface ImpactFragment extends ImpactBody {
  /** Id of the parent body. */
  parent: number
  /** True for the surviving intact core of a parent, false for detached rubble. */
  core: boolean
  /** Release velocity relative to the pair mean, after barycentre removal and energy scaling input (m/s). */
  kick: Vec3
}

export interface VoxelImpactOptions {
  /** m/s. Cohesion speed scale; energy per kg that splits reference rock is 0.35·splitSpeed²·strength. */
  splitSpeed: number
  /** Gravitational constant in the caller's units (6.674e-11 for SI). Default 0: no gravitational binding. */
  gravity?: number
  /** false: planar mode, z is discarded and fragments sit at z = 0. Default true. */
  spatial?: boolean
  /** Integer seed of the deterministic cell heterogeneity. Default 0. */
  seed?: number
  /** Normal restitution for a contact that breaks no bond, in [0,1]. Default 0.4. */
  restitution?: number
  /** Share of the relative kinetic energy given to fragment motion, in [0,1]. Default 0.5. */
  ejectaShare?: number
  /** Lattice cells across a radius (odd or even), integer in [3,25]. Default 11. */
  resolution?: number
  /** Tangential load coupling at normal incidence. Default 0.035. */
  tangentialCoupling?: number
}

export const DEFAULT_RESOLUTION = 11
export const DEFAULT_EJECTA_SHARE = 0.5
export const DEFAULT_RESTITUTION = 0.4
export const DEFAULT_TANGENTIAL_COUPLING = 0.035

const axpy = (a: Vec3, b: Vec3, k: number): Vec3 => add(a, scale(b, k))
const planar = (v: Vec3): Vec3 => [v[0], v[1], 0]

/** Moment of inertia (kg·m²) about the spin axis of an ellipsoid-like body of axis ratio `aspect`, volume-equivalent radius. */
export function bodyInertia(body: Pick<ImpactBody, 'mass' | 'radius' | 'aspect'>): number {
  const q = body.aspect ?? 1
  return 0.2 * body.mass * body.radius ** 2 * (q ** (4 / 3) + q ** (-2 / 3))
}

/**
 * Relative closure error of the z angular momentum in the pair rest frame: |L_after − L_before| over the larger of the
 * summed magnitudes. Spin contributes `bodyInertia·spin`. 0 means exact closure.
 */
export function angularClosure(a: ImpactBody, b: ImpactBody, parts: readonly ImpactBody[]): number {
  const share = b.mass / (a.mass + b.mass)
  const c = [a.position[0] + (b.position[0] - a.position[0]) * share, a.position[1] + (b.position[1] - a.position[1]) * share]
  const v = [a.velocity[0] + (b.velocity[0] - a.velocity[0]) * share, a.velocity[1] + (b.velocity[1] - a.velocity[1]) * share]
  const momentum = (p: ImpactBody) => p.mass * ((p.position[0] - c[0]) * (p.velocity[1] - v[1]) - (p.position[1] - c[1]) * (p.velocity[0] - v[0])) +
    bodyInertia(p) * p.spin
  const before = momentum(a) + momentum(b), after = parts.reduce((s, p) => s + momentum(p), 0)
  return Math.abs(after - before) / Math.max(1e-12, Math.abs(momentum(a)) + Math.abs(momentum(b)), parts.reduce((s, p) => s + Math.abs(momentum(p)), 0))
}

const lattices = new Map<number, readonly Vec3[]>()
/**
 * Equal-volume quadrature of a homogeneous unit sphere: cell centres of an n-per-radius cubic grid inside |p| ≤ 1.
 * Cached per `n`, so ./stress reuses one geometry per resolution. The returned array must not be mutated.
 */
export function impactLattice(n: number = DEFAULT_RESOLUTION): readonly Vec3[] {
  if (!Number.isInteger(n) || n < 3 || n > 25) throw new RangeError(`lattice resolution must be an integer in [3,25], got ${n}`)
  const known = lattices.get(n)
  if (known) return known
  const cells: Vec3[] = []
  for (let i = 1 - n; i < n; i += 2) for (let j = 1 - n; j < n; j += 2) for (let k = 1 - n; k < n; k += 2) {
    const p: Vec3 = [i / n, j / n, k / n]
    if (dot3(p, p) <= 1) cells.push(p)
  }
  lattices.set(n, cells)
  return cells
}

export interface ContactFrame {
  /** Unit normal from a to b. Falls back to −relative velocity, then +x, when the centres coincide. */
  normal: Vec3
  /** Unit tangent along the slip velocity (or any perpendicular to the normal when there is none). */
  tangent: Vec3
  /** normal × tangent */
  binormal: Vec3
  /** Centre offset b − a (m). */
  delta: Vec3
  /** Relative velocity v_b − v_a (m/s). */
  relative: Vec3
  speed: number
  /** Relative velocity component along `normal` (negative while closing). */
  normalSpeed: number
  /** Relative velocity with the normal part removed. */
  slip: Vec3
}

/** Orthonormal contact frame of two bodies. `spatial: false` flattens both centres and velocities to z = 0 first. */
export function contactFrame(a: Pick<ImpactBody, 'position' | 'velocity'>, b: Pick<ImpactBody, 'position' | 'velocity'>, spatial = true): ContactFrame {
  let delta = axpy(b.position, a.position, -1), relative = axpy(b.velocity, a.velocity, -1)
  if (!spatial) { delta = planar(delta); relative = planar(relative) }
  const speed = length3(relative), distance = length3(delta)
  const normal: Vec3 = distance > 0 ? scale(delta, 1 / distance) : speed ? scale(relative, -1 / speed) : [1, 0, 0]
  const normalSpeed = dot3(normal, relative), slip = axpy(relative, normal, -normalSpeed)
  const inPlane = Math.hypot(normal[0], normal[1])
  const tangent: Vec3 = length3(slip) > 1e-9 ? scale(slip, 1 / length3(slip)) :
    inPlane > 0 ? scale([-normal[1], normal[0], 0], 1 / inPlane) : [1, 0, 0]
  const binormal: Vec3 = [normal[1] * tangent[2] - normal[2] * tangent[1], normal[2] * tangent[0] - normal[0] * tangent[2], normal[0] * tangent[1] - normal[1] * tangent[0]]
  return {normal, tangent, binormal, delta, relative, speed, normalSpeed, slip}
}

export interface ImpactPulse {
  /** Relative kinetic energy of the pair, ½ μ v² (J). */
  energy: number
  /** Energy that loads the lattice: ½ μ (v_n² + coupling·|slip|²) (J). */
  pulse: number
  /** Effective tangential coupling, which vanishes as the contact patch does at a tangent pass. */
  coupling: number
  /** Reduced mass (kg). */
  reducedMass: number
}

/** Loading pulse of a two-body contact. Tangential coupling is `tangentialCoupling·min(1, 4|v_n|/|v|)`. */
export function impactPulse(massA: number, massB: number, frame: Pick<ContactFrame, 'speed' | 'normalSpeed' | 'slip'>, tangentialCoupling = DEFAULT_TANGENTIAL_COUPLING): ImpactPulse {
  const reducedMass = massA * massB / (massA + massB)
  const coupling = tangentialCoupling * Math.min(1, 4 * Math.abs(frame.normalSpeed) / Math.max(frame.speed, 1e-12))
  return {energy: 0.5 * reducedMass * frame.speed ** 2, pulse: 0.5 * reducedMass * (frame.normalSpeed ** 2 + coupling * dot3(frame.slip, frame.slip)), coupling, reducedMass}
}

/**
 * Dimensionless load of a body: specific pulse energy over cohesion plus gravitational binding.
 * Cohesion is 0.35·splitSpeed²·strength·(1 − 0.55·fatigue); binding is 0.6·G·m/r and is never reduced by damage.
 */
export function impactLoad(body: Pick<ImpactBody, 'mass' | 'radius' | 'strength'>, pulse: number, splitSpeed: number, gravity = 0, fatigue = 0): number {
  return pulse / body.mass / Math.max(1e-18, 0.35 * splitSpeed ** 2 * body.strength * (1 - 0.55 * fatigue) + 0.6 * gravity * body.mass / body.radius)
}

/** Share of `budget` fragment slots (≥ 2) given to the first body, 1 … budget−1, in proportion to the loads capped at 4. */
export function splitQuota(budget: number, loadA: number, loadB: number): number {
  const a = Math.min(4, loadA), b = Math.min(4, loadB)
  return 1 + Math.round((budget - 2) * a / Math.max(1e-18, a + b))
}

export interface LatticePiece {
  /** Mass share of the parent, Σ = 1. */
  share: number
  /** Centroid in the parent's unit-sphere lattice coordinates, contact axis first. */
  centre: Vec3
  /** True for the surviving intact block holding at least 80% of the cells. */
  core: boolean
  /** Axis ratio in the contact plane, in [1,2]. */
  aspect: number
  /** Principal axis angle in the contact plane, rad (fallbackAngle for isotropic or intact pieces). */
  angle: number
}

/**
 * Partition one body's lattice into an intact block plus at most `limit − 1` failed groups by farthest-site Voronoi,
 * seeded from the cell failing farthest along the contact axis. No random weights and no hidden dust mass: shares sum
 * to 1. `resolution` must be the n that built `cells`. `sign` is +1 for the first body of the pair and −1 for the second (the contact axis points away from it).
 */
export function partitionBody(cells: readonly Vec3[], load: number, limit: number, seed: number, spatial: boolean,
  frame: Pick<ContactFrame, 'normal' | 'tangent' | 'binormal'>, sign: number, fallbackAngle = 0, resolution = DEFAULT_RESOLUTION): LatticePiece[] {
  const broken: number[] = [], intact: number[] = []
  let farthest = 0
  const failed = stressDamage(cells, load, seed)
  cells.forEach(([x], i) => {
    if (failed[i]) {
      broken.push(i)
      if (x > cells[farthest][0] || broken.length === 1) farthest = i
    } else intact.push(i)
  })
  if (limit < 2 || !broken.length) return [{share: 1, centre: [0, 0, 0], core: intact.length >= 0.8 * cells.length, aspect: 1, angle: fallbackAngle}]
  const distance = new Float64Array(cells.length).fill(Infinity)
  const groups: number[][] = intact.length ? [intact] : []
  const owners = new Int32Array(cells.length)
  const count = Math.min(limit - groups.length, broken.length)
  for (let k = 0; k < count; k++) {
    const site = cells[farthest]
    let max = -1
    for (const i of broken) {
      const p = cells[i]
      const d = (p[0] - site[0]) ** 2 + (p[1] - site[1]) ** 2 + (spatial ? (p[2] - site[2]) ** 2 : 0)
      if (d < distance[i]) { distance[i] = d; owners[i] = groups.length }
      if (distance[i] > max) { max = distance[i]; farthest = i }
    }
    groups.push([])
    if (max === 0) break
  }
  for (const i of broken) groups[owners[i]].push(i)
  // Cell width: a cube of side 2/n has variance 1/(3n²) per axis; `resolution` is the n of `impactLattice`.
  const width = 1 / (3 * resolution * resolution)
  return groups.map(group => {
    const sum = group.reduce<Vec3>((v, i) => add(v, cells[i]), [0, 0, 0])
    const centre = scale(sum, 1 / group.length)
    let xx = group.length * width, yy = xx, xy = 0
    for (const i of group) {
      const u = sign * (cells[i][0] - centre[0]), v = cells[i][1] - centre[1], w = cells[i][2] - centre[2]
      const x = u * frame.normal[0] + v * frame.tangent[0] + w * frame.binormal[0]
      const y = u * frame.normal[1] + v * frame.tangent[1] + w * frame.binormal[1]
      xx += x * x; yy += y * y; xy += x * y
    }
    const delta = Math.hypot(xx - yy, 2 * xy)
    return {share: group.length / cells.length, centre, aspect: Math.min(2, Math.sqrt((xx + yy + delta) / (xx + yy - delta))),
      angle: delta > 1e-10 ? 0.5 * Math.atan2(2 * xy, xx - yy) : fallbackAngle, core: group === intact && group.length >= 0.8 * cells.length}
  })
}

/**
 * Distance to slide a fragment of `radius` at `position` along unit `axis` so it clears every sphere in `cores` by 1%.
 * Volume-equivalent spheres overshoot their voxel hulls, so detached rubble is pushed out along its release direction.
 * 0 when it already clears them all.
 */
export function separateFromCores(position: Vec3, radius: number, axis: Vec3, cores: readonly {position: Vec3, radius: number}[]): number {
  let travel = 0
  for (const core of cores) {
    const r = axpy(position, core.position, -1)
    const separation = (radius + core.radius) * 1.01
    const proj = dot3(r, axis), disc = proj * proj + separation ** 2 - dot3(r, r)
    if (disc > 0 && dot3(r, r) < separation ** 2) travel = Math.max(travel, Math.sqrt(disc) - proj)
  }
  return travel
}

function check(body: ImpactBody, name: string): void {
  const finite = (v: readonly number[]) => v.every(Number.isFinite)
  if (!(body.mass > 0) || !Number.isFinite(body.mass)) throw new RangeError(`${name}.mass must be positive and finite`)
  if (!(body.radius > 0) || !Number.isFinite(body.radius)) throw new RangeError(`${name}.radius must be positive and finite`)
  if (!(body.strength > 0) || !Number.isFinite(body.strength)) throw new RangeError(`${name}.strength must be positive and finite`)
  if (!finite(body.position) || !finite(body.velocity) || !Number.isFinite(body.angle) || !Number.isFinite(body.spin)) throw new RangeError(`${name} has a non-finite state`)
  if (body.aspect !== undefined && !(body.aspect >= 1 && Number.isFinite(body.aspect))) throw new RangeError(`${name}.aspect must be ≥ 1`)
}

/**
 * Fracture a pair of bodies in one contact. `ids` are the fragment ids and their count is the fragment budget (≥ 2);
 * at most that many fragments are returned, at least one per body. A contact that breaks no bond returns the two bodies
 * as cores with a restitution bounce along the normal and tangential velocity kept. Otherwise fragment velocities are
 * mean + factor·kick, with factor chosen so the translational energy about the barycentre is `ejectaShare·½μv²`, and
 * the residual z angular momentum is spread over the fragments as extra spin (isotropic shift, so it closes exactly).
 * Deterministic in its inputs and the seed.
 */
export function voxelImpact(a: ImpactBody, b: ImpactBody, ids: readonly number[], options: VoxelImpactOptions): ImpactFragment[] {
  check(a, 'a'); check(b, 'b')
  const {splitSpeed, gravity = 0, spatial = true, seed = 0, restitution = DEFAULT_RESTITUTION, ejectaShare = DEFAULT_EJECTA_SHARE,
    resolution = DEFAULT_RESOLUTION, tangentialCoupling = DEFAULT_TANGENTIAL_COUPLING} = options
  if (!(splitSpeed > 0) || !Number.isFinite(splitSpeed)) throw new RangeError('splitSpeed must be positive and finite')
  if (!(ejectaShare >= 0 && ejectaShare <= 1)) throw new RangeError('ejectaShare must be in [0,1]')
  if (!(restitution >= 0 && restitution <= 1)) throw new RangeError('restitution must be in [0,1]')
  if (!(gravity >= 0) || !Number.isFinite(gravity)) throw new RangeError('gravity must be ≥ 0 and finite')
  if (ids.length < 2) throw new RangeError('ids must hold at least two fragment ids')
  if (new Set(ids).size !== ids.length) throw new RangeError('fragment ids must be distinct')
  const cells = impactLattice(resolution)
  const pos = (body: ImpactBody) => spatial ? body.position : planar(body.position)
  const vel = (body: ImpactBody) => spatial ? body.velocity : planar(body.velocity)
  const frame = contactFrame(a, b, spatial)
  const {normal: n, tangent, binormal, delta, relative: dv, slip, normalSpeed: normal} = frame
  const total = a.mass + b.mass
  const mean = axpy(vel(a), dv, b.mass / total)
  const {energy, pulse, reducedMass: mu} = impactPulse(a.mass, b.mass, frame, tangentialCoupling)
  const faceA = footprint(n, a.angle, 1), faceB = footprint(n, b.angle, -1)
  const face = (body: ImpactBody) => body === a ? faceA : faceB
  const load = (body: ImpactBody) => impactLoad(body, pulse, splitSpeed, gravity, localDamage(body.scars, face(body)))
  const left = load(a), right = load(b)
  const quota = splitQuota(ids.length, left, right)
  const chunks: ImpactFragment[] = []
  for (const body of [a, b]) {
    const sign = body === a ? 1 : -1
    const parts = partitionBody(cells, body === a ? left : right, body === a ? quota : ids.length - quota, seed + body.id, spatial, frame, sign, body.angle, resolution)
    for (const part of parts) {
      const [u, v, w] = part.centre
      const offset = scale(add(add(scale(n, sign * u), scale(tangent, v)), scale(binormal, w)), body.radius)
      if (!spatial) offset[2] = 0
      const mass = body.mass * part.share
      const side = body === a ? -b.mass / total : a.mass / total
      // Transverse release from the compressed interface, recoil along the contact normal and retained tangential flow.
      const radial = axpy(offset, n, -dot3(offset, n))
      const direction = length3(radial) > 1e-8 ? scale(radial, 1 / length3(radial)) : scale(tangent, sign)
      const kick = add(scale(axpy(slip, n, Math.abs(normal) * 0.38), side),
        scale(direction, part.core ? 0 : Math.abs(normal) * (0.35 + 0.65 * length3(radial) / body.radius)))
      const fragment: ImpactFragment = {id: ids[chunks.length], mass, radius: body.radius * Math.cbrt(part.share),
        position: add(pos(body), offset), velocity: [0, 0, 0], angle: part.core ? body.angle : part.angle, strength: body.strength,
        spin: body.spin + (offset[0] * kick[1] - offset[1] * kick[0]) / body.radius ** 2, parent: body.id, core: part.core, kick}
      if (part.core) {
        if (body.aspect !== undefined) fragment.aspect = body.aspect
        const marks = scarAfterStrike(body.scars, face(body), body === a ? left : right, 1 - part.share)
        if (marks) fragment.scars = marks
      } else {
        fragment.aspect = part.aspect
        // Detached rubble tumbles in a new frame. An isotropic weakness keeps fallback from returning a pristine crust.
        fragment.scars = Array(6).fill(0.35 + 0.65 * localDamage(body.scars, face(body)))
      }
      chunks.push(fragment)
    }
  }
  const cores = chunks.filter(c => c.core)
  if (cores.length === 2 && chunks.length === 2) {
    // No bond failed: reflect only the normal component.
    for (const c of cores) c.velocity = axpy(mean, add(slip, scale(n, -restitution * normal)), c.parent === a.id ? -b.mass / total : a.mass / total)
    return chunks
  }
  for (const c of chunks) {
    if (c.core || !cores.length) continue
    const radial = axpy(c.kick, n, -dot3(c.kick, n))
    const axis = length3(radial) > 1e-9 ? scale(radial, 1 / length3(radial)) : tangent
    c.position = axpy(c.position, axis, separateFromCores(c.position, c.radius, axis, cores))
  }
  // Restore the pair barycentre, remove the kick drift, then scale the kicks to the energy budget.
  const centre = axpy(pos(a), delta, b.mass / total)
  const shift = chunks.reduce<Vec3>((v, c) => axpy(v, c.position, -c.mass / total), centre)
  const drift = chunks.reduce<Vec3>((sum, c) => axpy(sum, c.kick, c.mass / total), [0, 0, 0])
  let kinetic = 0
  for (const c of chunks) {
    c.kick = axpy(c.kick, drift, -1)
    kinetic += 0.5 * c.mass * dot3(c.kick, c.kick)
  }
  const factor = kinetic > 0 ? Math.sqrt(ejectaShare * energy / kinetic) : 0
  for (const c of chunks) {
    c.position = add(c.position, spatial ? shift : planar(shift))
    c.velocity = axpy(mean, c.kick, factor)
  }
  // One spin axis: account for the orbital angular momentum of each displaced centroid, then share the residual spin.
  let residual = mu * (delta[0] * dv[1] - delta[1] * dv[0]) + bodyInertia(a) * a.spin + bodyInertia(b) * b.spin
  let moment = 0
  for (const p of chunks) {
    moment += bodyInertia(p)
    residual -= p.mass * ((p.position[0] - centre[0]) * (p.velocity[1] - mean[1]) - (p.position[1] - centre[1]) * (p.velocity[0] - mean[0])) + bodyInertia(p) * p.spin
  }
  for (const p of chunks) p.spin += residual / moment
  return chunks
}
