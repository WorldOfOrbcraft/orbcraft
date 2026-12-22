import {expect, test} from 'bun:test'
import {inspectGravity} from '../../src/agent/gravity'
import {record, type AgentData} from '../../src/agent/contracts'
import {createOrbcraftAgent} from '../../src/agent'
import {prepareSystem} from '../../src/agent/system'
import type {SystemScene} from '../../src/agent/systemTypes'
import {GRAVITATIONAL_CONSTANT as G} from '../../src/core/physicalConstants'

const body = {name: 'A', color: '#ffddaa', radius: 1, massKg: 1}
const defaults = {bodies: [body], durationS: 100, samples: 3, span: 1000}

async function inspect(input: AgentData) {
  const {gravity} = await inspectGravity(input)
  record(gravity, 'gravity result')
  record(gravity.scene, 'system scene result')
  const prepared = prepareSystem(gravity.scene)
  return {gravity, scene: prepared.scene as SystemScene, prepared}
}

test('simulates physical seconds and produces a replayable system scene without mutating input', async () => {
  const input = {...defaults, bodies: [{...body, x: 1, vy: 2, vz: -1}]}
  const original = structuredClone(input)
  const {gravity, scene, prepared} = await inspect(input)
  expect(input).toEqual(original)
  expect(gravity).toMatchObject({kind: 'system', profile: 'offline', durationS: 100, samples: 3, steps: 32, stepsPerSample: 16})
  expect(scene.bodies[0].track).toEqual([[0, 1, 0, 0], [2, 1, 100, -50], [4, 1, 200, -100]])
  expect(prepared.summary).toMatchObject({motion: 'sampled', frames: 96})
  expect(gravity.diagnostics).toMatchObject({
    initial: {energyJ: 2.5, linearMomentumKgMps: [0, 2, -1]},
    final: {energyJ: 2.5, angularMomentumKgM2ps: [0, 1, 2]},
    maxSampledEnergyDriftJ: 0, minSampledSeparationM: null,
  })
  const agent = createOrbcraftAgent()
  expect(await agent.call('eval', {kind: gravity.kind, scene: JSON.parse(JSON.stringify(gravity.scene))}))
    .toMatchObject({ok: true, kind: 'system', summary: {motion: 'sampled'}})
})

test('equal masses approximately complete a circular orbit and conserve energy and momentum', async () => {
  const massKg = 1e24, separation = 1e7, radius = separation / 2
  const speed = Math.sqrt(G * massKg / (2 * separation))
  const durationS = 2 * Math.PI * radius / speed
  const input = {...defaults, durationS, samples: 33, span: 3 * separation,
    bodies: [{...body, massKg, x: radius, vy: speed},
      {...body, name: 'B', massKg, x: -radius, vy: -speed}]}
  const {gravity, scene} = await inspect(input)
  const track = scene.bodies[0].track!
  expect(track[8][2] / radius).toBeCloseTo(1, 4)
  expect(track[32][1] / radius).toBeCloseTo(1, 4)
  expect(Math.abs(track[32][2]) / radius).toBeLessThan(0.001)
  const diagnostics = gravity.diagnostics as AgentData
  expect(diagnostics.maxSampledRelativeEnergyDrift as number).toBeLessThan(1e-6)
  expect(diagnostics.final).toMatchObject({linearMomentumKgMps: [0, 0, 0]})
  expect(diagnostics.sampledOverlap).toBe(false)
})

test('keeps massless tracers passive and handles zero reference energy', async () => {
  const source = {...body, massKg: 1e20}
  const tracer = {...body, name: 'Tracer', massKg: 0, x: 1e5}
  const {gravity, scene} = await inspect({...defaults, profile: 'realtime', bodies: [source, tracer]})
  expect(gravity).toMatchObject({profile: 'realtime', stepsPerSample: 4, collisions: false, softening: false})
  expect(scene.bodies[0].track).toEqual([[0, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0]])
  expect(scene.bodies[1].track![2][1]).toBeLessThan(tracer.x)
  expect(gravity.diagnostics).toMatchObject({maxSampledEnergyDriftJ: 0, maxSampledRelativeEnergyDrift: null})
})

test('supports the solver native path and reports overlaps without collision response', async () => {
  const bodies = Array.from({length: 32}, (_, i) => ({...body, name: String(i), massKg: 0, x: i, vz: 1}))
  bodies[0].massKg = 1
  const {gravity, scene} = await inspect({...defaults, bodies})
  expect(scene.bodies[31].track![2][3]).toBeCloseTo(100, 5)
  expect(gravity.diagnostics).toMatchObject({sampledOverlap: true})
})

test('rejects invalid inputs, solver singularities, and unrenderable trajectories', async () => {
  for (const patch of [
    {samples: 257}, {samples: 2.5}, {durationS: 0}, {durationS: Number.MIN_VALUE}, {durationS: Infinity},
    {span: 0}, {profile: 'auto'}, {knob: 1}, {bodies: []}, {bodies: Array(65).fill(body)},
    {bodies: [body, body]}, {bodies: [body, {...body, name: 'B'}]}, {bodies: [{...body, massKg: -1}]},
    {bodies: [{...body, radius: 0}]}, {bodies: [{...body, color: '#fff'}]},
    {bodies: [{...body, x: NaN}]}, {bodies: [{...body, x: null}]}, {bodies: [{...body, track: []}]},
    {bodies: [{...body, x: 1, vx: 1e18}]},
  ]) {
    await expect(inspectGravity({...defaults, ...patch})).rejects.toMatchObject({code: 'invalid_input'})
  }
  // The source's kick is below floating-point precision for the moving tracer.
  const crossing = [{...body, massKg: 0, x: 2, vx: -1}, {...body, name: 'B', massKg: 1e-100}]
  await expect(inspectGravity({...defaults, durationS: 8, samples: 2, profile: 'realtime', bodies: crossing}))
    .rejects.toMatchObject({code: 'invalid_input', message: 'Gravity integration failed: Coincident bodies or invalid separation'})
})
