import {expect, test} from 'bun:test'
import {inspectCollision} from '../../src/agent/collision'
import {record, type AgentData} from '../../src/agent/contracts'
import {prepareSystem} from '../../src/agent/system'
import type {SystemScene} from '../../src/agent/systemTypes'

const a = {name: 'A', color: '#ffddaa', radius: 1, massKg: 1, z: -5, vz: 5}
const b = {...a, name: 'B', color: '#99bbff', z: 5, vz: -5}
const defaults = {bodies: [a, b], durationS: 2, samples: 3, span: 40}

async function inspect(overrides: AgentData = {}) {
  const {collision} = await inspectCollision({...defaults, ...overrides})
  record(collision, 'collision result')
  return collision
}

test('detects a swept contact along Z and exports stable sampled tracks', async () => {
  const input = structuredClone({...defaults, profile: 'realtime'})
  const collision = await inspect(input)
  expect(input).toEqual({...defaults, profile: 'realtime'})
  expect(collision).toMatchObject({kind: 'system', profile: 'realtime', mode: 'bounce', steps: 8, stepS: 0.25,
    diagnostics: {stableIdentities: true, initial: {massKg: 2}, final: {massKg: 2, linearMomentumKgMps: [0, 0, 0]}}})
  const [event] = collision.events as AgentData[]
  expect(collision.events).toHaveLength(1)
  expect(event).toMatchObject({kind: 'bounce', a: 0, b: 1, fragments: []})
  expect(event.timeS as number).toBeCloseTo(0.8, 9)
  expect(event.positionM as number[]).toEqual([0, 0, 0])
  expect(event.energyJ as number).toBeCloseTo(25, 8)
  const [first, second] = collision.finalBodies as AgentData[]
  expect(first).toMatchObject({id: 0, name: 'A', massKg: 1})
  expect(first.z as number).toBeCloseTo(-7, 8)
  expect(second.vz as number).toBeCloseTo(5, 8)

  record(collision.scene, 'collision scene')
  const prepared = prepareSystem(JSON.parse(JSON.stringify(collision.scene)))
  const scene = prepared.scene as SystemScene
  expect(prepared.summary).toMatchObject({motion: 'sampled', frames: 96})
  expect(scene.bodies[0].track?.map(point => point[0])).toEqual([0, 2, 4])
  expect(scene.bodies[0].track?.at(-1)).toEqual([4, 0, 0, first.z as number])
})

test('reports the surviving id and conserves mass and momentum in a merge', async () => {
  const collision = await inspect({mode: 'merge', bodies: [{...a, x: 3}, {...b, x: 3, massKg: 2}]})
  expect(collision).not.toHaveProperty('scene')
  expect(collision.events).toMatchObject([{kind: 'merge', a: 0, b: 1, merged: 1, fragments: []}])
  expect(collision.finalBodies).toMatchObject([{id: 1, name: 'B', massKg: 3, x: 3}])
  const [merged] = collision.finalBodies as AgentData[]
  expect(merged.radius as number).toBeCloseTo(Math.cbrt(2), 12)
  expect(merged.vz as number).toBeCloseTo(-5 / 3, 12)
  expect(collision.diagnostics).toMatchObject({stableIdentities: false, sceneOmitted: 'body identities changed',
    initial: {massKg: 3, linearMomentumKgMps: [0, 0, -5]}, final: {massKg: 3}})
})

test('keeps deterministic spatial debris in the final state with distinct ids', async () => {
  const collision = await inspect({mode: 'shatter'})
  expect(collision).toEqual(await inspect({mode: 'shatter'}))
  expect(collision).not.toHaveProperty('scene')
  const [event] = collision.events as AgentData[]
  expect(collision.events).toHaveLength(1)
  expect(event).toMatchObject({kind: 'shatter', a: 0, b: 1})
  const fragments = event.fragments as AgentData[]
  const final = collision.finalBodies as AgentData[]
  expect(fragments.map(fragment => fragment.id)).toEqual([2, 3, 4, 5])
  expect(final.map(fragment => fragment.id)).toEqual([2, 3, 4, 5])
  expect(final.some((fragment, i) => fragment.z !== fragments[i].z)).toBe(true)
  expect(final.reduce((sum, fragment) => sum + (fragment.massKg as number), 0)).toBeCloseTo(2, 12)
  const diagnostics = collision.diagnostics as {final: {linearMomentumKgMps: number[]}}
  for (const component of diagnostics.final.linearMomentumKgMps) expect(component).toBeCloseTo(0, 12)
})

test('preserves tracks in merge mode when there is no contact and omits out-of-bounds tracks', async () => {
  const stable = await inspect({mode: 'merge', bodies: [a]})
  expect(stable.events).toEqual([])
  expect(stable.scene).toMatchObject({bodies: [{track: [[0, 0, 0, -5], [2, 0, 0, 0], [4, 0, 0, 5]]}]})

  const distant = await inspect({bodies: [{...a, x: 1e18, vx: 1e18}]})
  expect(distant).not.toHaveProperty('scene')
  expect(distant.finalBodies).toMatchObject([{x: 3e18}])
  expect(distant.diagnostics).toMatchObject({stableIdentities: true, sceneOmitted: 'track exceeds system coordinate limits'})
})

test('rejects invalid settings and unrepresentable time steps', async () => {
  for (const patch of [
    {mode: null}, {mode: 'pass'}, {profile: 'auto'}, {durationS: 0}, {durationS: Number.MIN_VALUE},
    {durationS: Infinity}, {samples: 2.5}, {samples: 257}, {span: 0}, {restitution: 0.5},
    {bodies: []}, {bodies: Array(65).fill(a)}, {bodies: [a, a]}, {bodies: [{...a, massKg: 0}]},
    {bodies: [{...a, massKg: 1e41}]}, {bodies: [{...a, radius: 0}]}, {bodies: [{...a, z: NaN}]},
    {bodies: [{...a, vx: 2e18}]}, {bodies: [{...a, color: '#fff'}]}, {bodies: [{...a, id: 8}]},
  ]) {
    await expect(inspect(patch)).rejects.toMatchObject({code: 'invalid_input'})
  }
})

test('rejects dense contact chains that exceed the event budget', async () => {
  const bodies = Array.from({length: 64}, (_, i) => ({...a, name: `Body ${i}`, massKg: 1e10, z: i * 2, vz: 0}))
  await expect(inspect({bodies, durationS: 60, samples: 64, span: 200}))
    .rejects.toMatchObject({code: 'invalid_input', message: 'Collision event budget exceeded'})
})
