import {GRAVITATIONAL_CONSTANT as G} from '../core/physicalConstants'
import {advanceGravity, type GravityBody} from '../simulation/gravity'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile,trajectorySubsteps} from './profile'
import type {SystemBody} from './systemTypes'

const coordinateLimit = 1e18
const playbackDuration = 4
const bodyFields = ['name', 'color', 'radius', 'massKg', 'x', 'y', 'z', 'vx', 'vy', 'vz']

function invalid(message: string): never {
  throw new AgentFault('invalid_input', message)
}

function bounded(value: unknown, min: number, max: number, key: string) {
  if (typeof value !== 'number' || !(value >= min && value <= max))
    invalid(key + ' must be in ' + min + '..' + max)
  return value
}

function measure(state: readonly GravityBody[], masses: readonly number[], radii: readonly number[]) {
  const linearMomentumKgMps = [0, 0, 0]
  const angularMomentumKgM2ps = [0, 0, 0]
  let kineticEnergyJ = 0, potentialEnergyJ = 0, minSeparationM = Infinity, sampledOverlap = false
  for (const [i, body] of state.entries()) {
    const mass = masses[i]
    const [x, y, z] = body.positionM
    const [vx, vy, vz] = body.velocityMps
    if (mass > 0) {
      const px = mass * vx, py = mass * vy, pz = mass * vz
      kineticEnergyJ += (px * vx + py * vy + pz * vz) / 2
      linearMomentumKgMps[0] += px
      linearMomentumKgMps[1] += py
      linearMomentumKgMps[2] += pz
      angularMomentumKgM2ps[0] += y * pz - z * py
      angularMomentumKgM2ps[1] += z * px - x * pz
      angularMomentumKgM2ps[2] += x * py - y * px
    }
    for (let j = i + 1; j < state.length; j++) {
      const [otherX, otherY, otherZ] = state[j].positionM
      const separation = Math.hypot(otherX - x, otherY - y, otherZ - z)
      if (separation === 0 && (body.mu > 0 || state[j].mu > 0))
        invalid('Coincident bodies with nonzero gravitational mass')
      minSeparationM = Math.min(minSeparationM, separation)
      sampledOverlap ||= separation < radii[i] + radii[j]
      if (mass > 0 && masses[j] > 0) potentialEnergyJ -= body.mu * masses[j] / separation
    }
  }
  const energyJ = kineticEnergyJ + potentialEnergyJ
  if (![energyJ, ...linearMomentumKgMps, ...angularMomentumKgM2ps].every(Number.isFinite))
    invalid('Gravity diagnostics overflow')
  return {kineticEnergyJ, potentialEnergyJ, energyJ, linearMomentumKgMps, angularMomentumKgM2ps,
    minSeparationM: Number.isFinite(minSeparationM) ? minSeparationM : null, sampledOverlap}
}

/** Integrate in physical seconds and map the samples to a four-second system animation. */
export async function inspectGravity(input: unknown): Promise<AgentData> {
  return (await evolveGravity(input)).result
}

// Preserve velocities from the integrator. Interpolated animation positions
// and single-precision exports cannot reconstruct the next initial state.
export async function evolveGravity(input: unknown) {
  record(input, 'gravity')
  fields(input, ['bodies', 'durationS', 'samples', 'span', 'profile', 'stepsPerSample', 'finalBodies'], 'gravity')
  const {mode} = agentProfile(input.profile)
  const durationS = bounded(input.durationS, 0, 1e15, 'durationS')
  const samples = bounded(input.samples, 2, 256, 'samples')
  if (!Number.isInteger(samples)) invalid('samples must be an integer')
  const span = bounded(input.span, 1e-6, coordinateLimit, 'span')
  const stepsPerSample=trajectorySubsteps(mode,input.stepsPerSample)
  const {finalBodies=false}=input
  if (typeof finalBodies!=='boolean') invalid('Expected boolean finalBodies')
  const steps = (samples - 1) * stepsPerSample
  const stepS = durationS / steps
  if (stepS / 2 === 0) invalid('durationS is too small for the requested integration steps')
  if (!Array.isArray(input.bodies) || input.bodies.length < 1 || input.bodies.length > 64)
    invalid('Provide 1..64 bodies')
  const names = new Set<string>()
  const bodies = Array.from(input.bodies, (body: unknown) => {
    record(body, 'gravity body')
    fields(body, bodyFields, 'gravity body')
    const {name, color} = body
    if (typeof name !== 'string' || !name.trim() || name.length > 96 || names.has(name))
      invalid('Use unique body names of 1..96 characters')
    names.add(name)
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) invalid('Expected #rrggbb')
    const radius = bounded(body.radius, 1e-6, coordinateLimit, 'radius')
    const massKg = bounded(body.massKg, 0, 1e40, 'massKg')
    const mu = G * massKg
    if (massKg > 0 && mu === 0) invalid('massKg is too small to represent gravitational mass')
    const component = (key: string) => bounded(body[key] === undefined ? 0 : body[key], -coordinateLimit, coordinateLimit, key)
    const positionM: GravityBody['positionM'] = [component('x'), component('y'), component('z')]
    const velocityMps: GravityBody['velocityMps'] = [component('vx'), component('vy'), component('vz')]
    const track: NonNullable<SystemBody['track']> = [[0, ...positionM]]
    return {name, color, radius, massKg, track, initial: {mu, positionM, velocityMps}}
  })

  const masses = bodies.map(b => b.massKg)
  const radii = bodies.map(b => b.radius)
  let state = bodies.map(b => b.initial)
  const initial = measure(state, masses, radii)
  let final = initial
  let maxSampledEnergyDriftJ = 0
  let minSampledSeparationM = initial.minSeparationM
  let sampledOverlap = initial.sampledOverlap
  for (let sample = 1; sample < samples; sample++) {
    try {
      state = advanceGravity(state, stepS, stepsPerSample)
    } catch (error) {
      if (error instanceof RangeError) invalid('Gravity integration failed: ' + error.message)
      throw error
    }
    const t = playbackDuration * sample / (samples - 1)
    state.forEach(({positionM}, i) => {
      if (positionM.some(value => Math.abs(value) > coordinateLimit))
        invalid('Integrated position exceeds system scene limits')
      bodies[i].track.push([t, ...positionM])
    })
    final = measure(state, masses, radii)
    maxSampledEnergyDriftJ = Math.max(maxSampledEnergyDriftJ, Math.abs(final.energyJ - initial.energyJ))
    if (minSampledSeparationM !== null && final.minSeparationM !== null)
      minSampledSeparationM = Math.min(minSampledSeparationM, final.minSeparationM)
    sampledOverlap ||= final.sampledOverlap
  }
  if (!Number.isFinite(maxSampledEnergyDriftJ)) invalid('Gravity diagnostics overflow')
  const relativeDrift = maxSampledEnergyDriftJ / Math.abs(initial.energyJ)
  const scene = {profile: mode, span, duration: playbackDuration, fps: 24,
    bodies: bodies.map(({name, color, radius, track}) => ({name, color, radius, track}))}
  const cursor = {profile:mode, span, samples, stepsPerSample, bodies:state.map((body,i) => {
    const {name,color,radius,massKg} = bodies[i]
    const [x,y,z] = body.positionM, [vx,vy,vz] = body.velocityMps
    return {name,color,radius,massKg,x,y,z,vx,vy,vz}
  })}
  return {cursor, result:{gravity: {
    kind: 'system', scene, profile: mode, durationS, samples, stepS, steps, stepsPerSample,
    model: 'Newtonian point masses', integrator: 'fixed-step pairwise velocity Verlet',
    ...(finalBodies && {finalBodies:cursor.bodies}),
    collisions: false, softening: false,
    diagnostics: {initial, final, maxSampledEnergyDriftJ,
      momentumDeltaKgMps:final.linearMomentumKgMps.map((v,i)=>v-initial.linearMomentumKgMps[i]),
      angularMomentumDeltaKgM2ps:final.angularMomentumKgM2ps.map((v,i)=>v-initial.angularMomentumKgM2ps[i]),
      maxSampledRelativeEnergyDrift: Number.isFinite(relativeDrift) ? relativeDrift : null,
      minSampledSeparationM, sampledOverlap},
  }}}
}
