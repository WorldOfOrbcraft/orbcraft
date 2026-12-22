import {GRAVITATIONAL_CONSTANT as G} from '../core/physicalConstants'
import {createCollisionStepper, type OrbitalBody, type OrbitalImpact} from '../simulation/collisions'
import {AgentFault, fields, record, type AgentData} from './contracts'
import {agentProfile,trajectorySubsteps} from './profile'
import type {SystemBody} from './systemTypes'

const coordinateLimit = 1e18
const playbackDuration = 4
const maxEvents = 512
const maxLiveBodies = 128
const maxSnapshotBodies = 32768
const bodyFields = ['name', 'color', 'radius', 'massKg', 'x', 'y', 'z', 'vx', 'vy', 'vz']
const shatterFields = ['fragments', 'splitSpeedMps', 'minFragmentMassKg', 'maxFragments']

function invalid(message: string): never {
  throw new AgentFault('invalid_input', message)
}

function bounded(value: unknown, min: number, max: number, key: string) {
  if (typeof value !== 'number' || !(value >= min && value <= max))
    invalid(key + ' must be in ' + min + '..' + max)
  return value
}

function bodyState({id, mass, radius, x, y, z = 0, vx, vy, vz = 0}: OrbitalBody) {
  if (!(mass > 0 && radius > 0 && [mass, radius, x, y, z, vx, vy, vz].every(Number.isFinite)))
    invalid('Collision integration produced an invalid body')
  return {id, massKg: mass, radius, x, y, z, vx, vy, vz}
}

function eventAt(impact: OrbitalImpact, startS: number, sample: number) {
  const {kind, a, b, x, y, z = 0, speed, normalSpeed, energy, merged, fragments, fragmentFloor, incoming, outgoing} = impact
  const timeS = startS + impact.time
  if (![timeS, x, y, z, speed, normalSpeed, energy].every(Number.isFinite))
    invalid('Collision integration produced an invalid event')
  return {kind, a, b, timeS, positionM: [x, y, z], speedMps: speed, normalSpeedMps: normalSpeed,
    energyJ: energy, fragments: fragments.map(bodyState), ...(merged === undefined ? {} : {merged}),
    ...(fragmentFloor === undefined ? {} : {fragmentFloor}),
    ...(incoming && {beforeSample:sample, incoming: incoming.map(bodyState)}), ...(outgoing && {outgoing: outgoing.map(bodyState)})}
}

function measure(bodies: readonly OrbitalBody[]) {
  const linearMomentumKgMps = [0, 0, 0]
  const angularMomentumKgM2ps = [0, 0, 0]
  let massKg = 0, kineticEnergyJ = 0, potentialEnergyJ = 0, minSeparationM = Infinity
  for (const [i, body] of bodies.entries()) {
    const {mass, radius, x, y, z = 0, vx, vy, vz = 0} = body
    massKg += mass
    const px = mass * vx, py = mass * vy, pz = mass * vz
    kineticEnergyJ += (px * vx + py * vy + pz * vz) / 2
    linearMomentumKgMps[0] += px
    linearMomentumKgMps[1] += py
    linearMomentumKgMps[2] += pz
    angularMomentumKgM2ps[0] += y * pz - z * py
    angularMomentumKgM2ps[1] += z * px - x * pz
    angularMomentumKgM2ps[2] += x * py - y * px
    for (let j = i + 1; j < bodies.length; j++) {
      const other = bodies[j]
      const distance = Math.hypot(x - other.x, y - other.y, z - (other.z ?? 0))
      minSeparationM = Math.min(minSeparationM, distance)
      const touch = radius + other.radius
      // The solver clamps the force denominator at contact. Continue the potential quadratically inside.
      const inverseLength = distance >= touch ? 1 / distance : (3 - (distance / touch) ** 2) / (2 * touch)
      potentialEnergyJ -= G * mass * other.mass * inverseLength
    }
  }
  const energyJ = kineticEnergyJ + potentialEnergyJ
  if (![massKg, energyJ, ...linearMomentumKgMps, ...angularMomentumKgM2ps].every(Number.isFinite))
    invalid('Collision diagnostics overflow')
  return {massKg, energyJ, kineticEnergyJ, potentialEnergyJ, linearMomentumKgMps, angularMomentumKgM2ps,
    minSeparationM: Number.isFinite(minSeparationM) ? minSeparationM : null}
}

/** Integrate spatial contacts in SI units. Renderable tracks use four seconds of playback. */
export async function inspectCollision(input: unknown): Promise<AgentData> {
  record(input, 'collision')
  fields(input, ['bodies', 'durationS', 'samples', 'span', 'profile', 'stepsPerSample', 'mode', 'snapshots', ...shatterFields], 'collision')
  const {mode: profile} = agentProfile(input.profile)
  const {mode = 'bounce', fragments = 'passive', snapshots: captureSnapshots = false} = input
  if (mode !== 'bounce' && mode !== 'merge' && mode !== 'shatter') invalid('mode must be bounce, merge or shatter')
  if (mode !== 'shatter' && shatterFields.some(key => Object.hasOwn(input, key)))
    invalid('Fragment settings require shatter mode')
  if (fragments !== 'passive' && fragments !== 'keep') invalid('fragments must be passive or keep')
  if (typeof captureSnapshots !== 'boolean') invalid('snapshots must be a boolean')
  const splitSpeed = input.splitSpeedMps === undefined ? 0 : bounded(input.splitSpeedMps, 0, coordinateLimit, 'splitSpeedMps')
  const minFragmentMass = input.minFragmentMassKg === undefined ? 'lineage' : bounded(input.minFragmentMassKg, 0, 1e40, 'minFragmentMassKg')
  const maxFragments = input.maxFragments === undefined ? 4 : bounded(input.maxFragments, 2, 16, 'maxFragments')
  if (!Number.isInteger(maxFragments)) invalid('maxFragments must be an integer')
  const durationS = bounded(input.durationS, Number.MIN_VALUE, 1e15, 'durationS')
  const samples = bounded(input.samples, 2, 256, 'samples')
  if (!Number.isInteger(samples)) invalid('samples must be an integer')
  const span = bounded(input.span, 1e-6, coordinateLimit, 'span')
  const stepsPerSample = trajectorySubsteps(profile,input.stepsPerSample)
  const steps = (samples - 1) * stepsPerSample
  const stepS = durationS / steps
  if (stepS / 2 === 0) invalid('durationS is too small for the requested integration steps')
  if (!Array.isArray(input.bodies) || input.bodies.length < 1 || input.bodies.length > 64)
    invalid('Provide 1..64 bodies')

  const names = new Set<string>()
  const bodies = Array.from(input.bodies, (body: unknown, id) => {
    record(body, 'collision body')
    fields(body, bodyFields, 'collision body')
    const {name, color} = body
    if (typeof name !== 'string' || !name.trim() || name.length > 96 || names.has(name))
      invalid('Use unique body names of 1..96 characters')
    names.add(name)
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) invalid('Expected #rrggbb')
    const radius = bounded(body.radius, 1e-6, coordinateLimit, 'radius')
    const mass = bounded(body.massKg, Number.MIN_VALUE, 1e40, 'massKg')
    const component = (key: string) => bounded(body[key] === undefined ? 0 : body[key], -coordinateLimit, coordinateLimit, key)
    const x = component('x'), y = component('y'), z = component('z')
    const initial = {id, x, y, z, vx: component('vx'), vy: component('vy'), vz: component('vz'), mass, radius}
    const track: NonNullable<SystemBody['track']> = [[0, x, y, z]]
    return {name, color, radius, initial, track}
  })

  let state: OrbitalBody[] = bodies.map(body => body.initial)
  const initialBodies = state.map(body => ({...bodyState(body), name: bodies[body.id].name, color: bodies[body.id].color}))
  const initial = measure(state)
  const stepper = createCollisionStepper(state, {gravity: G, restitution: 1, merge: mode === 'merge',
    splitSpeed: mode === 'shatter' ? splitSpeed : Infinity, minFragmentMass, maxFragments, fragments,
    captureContact: captureSnapshots, captureOutgoing: captureSnapshots})
  const events: ReturnType<typeof eventAt>[] = []
  const snapshots = captureSnapshots ? [{timeS: 0, bodies: state.map(bodyState)}] : undefined
  let snapshotBodies = snapshots ? state.length : 0
  let stableIdentities = true, withinSceneBounds = true
  for (let sample = 1; sample < samples; sample++) {
    for (let substep = 0; substep < stepsPerSample; substep++) {
      // Match the solver's per-step guard so an exhausted contact queue can't pass as a complete run.
      const solverContactLimit = 64 + 16 * stepper.size
      let impacts: OrbitalImpact[]
      try {
        impacts = stepper.advance(stepS)
      } catch (error) {
        if (error instanceof RangeError) invalid('Collision integration failed: ' + error.message)
        throw error
      }
      if (impacts.length >= solverContactLimit || events.length + impacts.length > maxEvents)
        invalid('Collision event budget exceeded')
      if (impacts.length && stepper.size > maxLiveBodies) invalid('Collision live body budget exceeded')
      const startS = ((sample - 1) * stepsPerSample + substep) * stepS
      for (const impact of impacts) {
        events.push(eventAt(impact, startS, sample))
        stableIdentities &&= impact.kind === 'bounce'
      }
    }
    const lastSample = sample === samples - 1
    if (snapshots || lastSample || (stableIdentities && withinSceneBounds)) state = stepper.bodies()
    if (snapshots) {
      snapshotBodies += state.length
      if (snapshotBodies > maxSnapshotBodies) invalid('Collision snapshot body budget exceeded')
      const timeS = lastSample ? durationS : sample * stepsPerSample * stepS
      snapshots.push({timeS, bodies: state.map(bodyState)})
    }
    if (stableIdentities && withinSceneBounds) {
      const t = playbackDuration * sample / (samples - 1)
      for (const {id, x, y, z = 0} of state) {
        withinSceneBounds &&= [x, y, z].every(value => Math.abs(value) <= coordinateLimit)
        bodies[id].track.push([t, x, y, z])
      }
    }
  }

  const finalBodies = state.map(body => {
    const source = bodies[body.id]
    return {...bodyState(body), ...(source && {name: source.name, color: source.color})}
  })
  const final = measure(state)
  const scene = stableIdentities && withinSceneBounds
    ? {profile, span, duration: playbackDuration, fps: 24,
      bodies: bodies.map(({name, color, radius, track}) => ({name, color, radius, track}))}
    : undefined
  const sceneOmitted = !stableIdentities ? 'body identities changed' : !withinSceneBounds ? 'track exceeds system coordinate limits' : undefined
  return {collision: {kind: 'system', mode, profile, durationS, samples, stepS, steps, stepsPerSample,
    model: 'Newtonian gravity with contact-clamped forces and illustrative spherical collisions',
    integrator: 'fixed-step velocity Verlet with swept-sphere contacts',
    initialBodies, finalBodies, events, diagnostics: {initial, final, stableIdentities, ...(sceneOmitted && {sceneOmitted})},
    ...(scene && {scene}), ...(snapshots && {snapshots})}}
}
