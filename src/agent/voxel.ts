import {GRAVITATIONAL_CONSTANT as G} from '../core/physicalConstants'
import {dot3} from '../core/sphereMath'
import {bodyInertia, DEFAULT_EJECTA_SHARE, DEFAULT_RESOLUTION, voxelImpact,
  type ImpactBody, type Vec3} from '../physics/impact/voxelImpact'
import {add, scale, sub} from '../physics/math'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile} from './profile'

function invalid(message: string): never {
  throw new AgentFault('invalid_input', message)
}

function finite(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(`${key} must be finite`)
  return value
}

function positive(value: unknown, key: string): number {
  const number = finite(value, key)
  if (number <= 0) invalid(`${key} must be positive`)
  return number
}

function integer(value: unknown, min: number, max: number, key: string): number {
  const number = finite(value, key)
  if (!Number.isInteger(number) || number < min || number > max)
    invalid(`${key} must be an integer in ${min}..${max}`)
  return number
}

function bodyState(value: unknown, strength: number, index: number): ImpactBody {
  const label = `incoming[${index}]`
  record(value, label)
  const get = (key: string) => finite(value[key], `${label}.${key}`)
  const id = get('id')
  if (!Number.isSafeInteger(id)) invalid(`${label}.id must be a safe integer`)
  return {id, mass: positive(value.massKg, `${label}.massKg`), radius: positive(value.radius, `${label}.radius`),
    position: [get('x'), get('y'), get('z')], velocity: [get('vx'), get('vy'), get('vz')], angle: 0, spin: 0, strength}
}

function measure(bodies: readonly ImpactBody[], meanVelocity: Vec3) {
  let massKg = 0, volumeM3 = 0, translationalEnergyJ = 0, spinEnergyJ = 0
  let momentumKgMps: Vec3 = [0, 0, 0]
  for (const body of bodies) {
    const relativeVelocity = sub(body.velocity, meanVelocity)
    massKg += body.mass
    volumeM3 += (4 * Math.PI / 3) * body.radius ** 3
    momentumKgMps = add(momentumKgMps, scale(body.velocity, body.mass))
    translationalEnergyJ += 0.5 * body.mass * dot3(relativeVelocity, relativeVelocity)
    spinEnergyJ += 0.5 * bodyInertia(body) * body.spin ** 2
  }
  if (![massKg, volumeM3, ...momentumKgMps, translationalEnergyJ, spinEnergyJ].every(Number.isFinite))
    invalid('Voxel diagnostics exceed the numeric range')
  return {massKg, volumeM3, momentumKgMps, translationalEnergyJ, spinEnergyJ}
}

/** Re-solve one captured contact with illustrative lattice fracture in SI units. */
export function inspectVoxel(input: unknown, incoming: unknown): AgentData {
  record(input, 'voxel')
  fields(input, ['splitSpeedMps', 'profile', 'strengthA', 'strengthB', 'resolution', 'maxFragments', 'ejectaShare'], 'voxel')
  const {mode: profile} = agentProfile(input.profile)
  const {splitSpeedMps: speed, strengthA: left = 1, strengthB: right = 1,
    resolution: lattice = profile === 'offline' ? DEFAULT_RESOLUTION : 7,
    maxFragments: budget = profile === 'offline' ? 16 : 8, ejectaShare: share = DEFAULT_EJECTA_SHARE} = input
  const splitSpeedMps = positive(speed, 'splitSpeedMps')
  const strengthA = positive(left, 'strengthA'), strengthB = positive(right, 'strengthB')
  const resolution = integer(lattice, 3, 25, 'resolution'), maxFragments = integer(budget, 2, 64, 'maxFragments')
  const ejectaShare = finite(share, 'ejectaShare')
  if (ejectaShare < 0 || ejectaShare > 1) invalid('ejectaShare must be in 0..1')
  if (!Array.isArray(incoming) || incoming.length !== 2) invalid('Expected two incoming collision states')
  const a = bodyState(incoming[0], strengthA, 0), b = bodyState(incoming[1], strengthB, 1)
  if (a.id === b.id) invalid('Incoming collision states must have distinct IDs')

  // IDs are local to this contact. Normally allocate above both parents.
  const highestParent = Math.max(a.id, b.id, -1)
  let nextId = highestParent <= Number.MAX_SAFE_INTEGER - maxFragments ? highestParent + 1 : 0
  const ids = Array.from({length: maxFragments}, () => {
    while (nextId === a.id || nextId === b.id) nextId++
    return nextId++
  })
  const meanVelocity = add(a.velocity, scale(sub(b.velocity, a.velocity), b.mass / (a.mass + b.mass)))
  const before = measure([a, b], meanVelocity)
  const parts = voxelImpact(a, b, ids, {splitSpeed: splitSpeedMps, gravity: G, resolution, ejectaShare})
  const fragments = parts.map(({mass, position: [x, y, z], velocity: [vx, vy, vz], kick, spin, angle, ...part}) => {
    if (!(mass > 0 && part.radius > 0 && [mass, part.radius, x, y, z, vx, vy, vz, ...kick, spin, angle,
      part.aspect ?? 1, ...(part.scars ?? [])].every(Number.isFinite))) invalid('Voxel solver produced an invalid fragment')
    return {...part, massKg: mass, x, y, z, vx, vy, vz, spinRadps: spin, angleRad: angle}
  })
  const after = measure(parts, meanVelocity)
  const diagnostics = {before, after, massDeltaKg: after.massKg - before.massKg,
    volumeDeltaM3: after.volumeM3 - before.volumeM3, momentumDeltaKgMps: sub(after.momentumKgMps, before.momentumKgMps)}
  return {voxel: {profile, splitSpeedMps, strengthA, strengthB, resolution, maxFragments, ejectaShare, fragments, diagnostics,
    limitations: [
      'Illustrative single-contact lattice fracture with authored cohesion, spherical parents and zero incoming spin.',
      'Volume uses equivalent spheres. The model approximates each fragment by a centroid and a spin about z.',
      'Translational energy is measured in the incoming centre-of-mass frame. Ejecta share applies to fracture; intact contacts use restitution.',
      'Spin energy is separate. Heat, deformation energy, subsequent debris motion and reaccumulation are outside this calculation.',
    ]}}
}
