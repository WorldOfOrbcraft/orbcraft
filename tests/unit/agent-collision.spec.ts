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
  expect(event).not.toHaveProperty('fragmentFloor')
  const fragments = event.fragments as AgentData[]
  const final = collision.finalBodies as AgentData[]
  expect(fragments.map(fragment => fragment.id)).toEqual([2, 3, 4, 5])
  expect(final.map(fragment => fragment.id)).toEqual([2, 3, 4, 5])
  expect(final.some((fragment, i) => fragment.z !== fragments[i].z)).toBe(true)
  expect(final.reduce((sum, fragment) => sum + (fragment.massKg as number), 0)).toBeCloseTo(2, 12)
  const diagnostics = collision.diagnostics as {final: {linearMomentumKgMps: number[]}}
  for (const component of diagnostics.final.linearMomentumKgMps) expect(component).toBeCloseTo(0, 12)
})

test('uses the shatter speed, count and mass floor for contact outcomes', async () => {
  const slow = await inspect({mode: 'shatter', splitSpeedMps: 11})
  expect(slow.events).toMatchObject([{kind: 'bounce', fragments: []}])
  const [slowEvent] = slow.events as AgentData[]
  expect(slowEvent).not.toHaveProperty('fragmentFloor')

  const limited = await inspect({mode: 'shatter', maxFragments: 2, minFragmentMassKg: 0})
  const [limitedEvent] = limited.events as AgentData[]
  expect(limitedEvent.kind).toBe('shatter')
  expect(limitedEvent.fragments).toHaveLength(2)

  const floored = await inspect({mode: 'shatter', minFragmentMassKg: 1})
  expect(floored.events).toMatchObject([{kind: 'bounce', fragmentFloor: 1, fragments: []}])
})

test('kept debris contacts a third body after the original shatter', async () => {
  const c = {...a, name: 'C', massKg: 1e-16, y: 3, z: 0, vz: 0}
  const input = {mode: 'shatter', bodies: [a, b, c]}
  const passive = await inspect({...input, fragments: 'passive'})
  expect(passive).toEqual(await inspect(input))
  expect(passive.events).toMatchObject([{kind: 'shatter', a: 0, b: 1}])

  const kept = await inspect({...input, fragments: 'keep'})
  const [primary, secondary] = kept.events as AgentData[]
  expect(primary).toMatchObject({kind: 'shatter', a: 0, b: 1})
  expect(secondary).toMatchObject({kind: 'bounce', a: 2})
  const primaryFragments = primary.fragments as {id: number, massKg: number}[]
  expect(primaryFragments.map(body => body.id)).toContain(secondary.b as number)
  expect(secondary.fragmentFloor).toBe(Math.min(...primaryFragments.map(body => body.massKg)))
  expect(secondary.timeS as number).toBeGreaterThan(primary.timeS as number)

  const noFloor = await inspect({...input, fragments: 'keep', minFragmentMassKg: 0})
  const [, secondShatter] = noFloor.events as AgentData[]
  expect(secondShatter).toMatchObject({kind: 'shatter', a: 2, b: secondary.b, timeS: secondary.timeS})
})

test('captures live body states at every sample only when requested', async () => {
  const bodyIds = {bounce: [[0, 1], [0, 1], [0, 1]], merge: [[0, 1], [0], [0]],
    shatter: [[0, 1], [2, 3, 4, 5], [2, 3, 4, 5]]}
  for (const [mode, expected] of Object.entries(bodyIds)) {
    const baseline = await inspect({mode})
    expect(baseline).not.toHaveProperty('snapshots')
    expect(await inspect({mode, snapshots: false})).toEqual(baseline)
    const {snapshots, ...collision} = await inspect({mode, snapshots: true})
    const events = (collision.events as AgentData[]).map(({incoming,outgoing,beforeSample,...event})=>event)
    expect(baseline).toEqual({...collision,events})
    const frames = snapshots as {timeS: number, bodies: AgentData[]}[]
    expect(frames.map(frame => frame.timeS)).toEqual([0, 1, 2])
    expect(frames.map(frame => frame.bodies.map(body => body.id))).toEqual(expected)
    const stateOnly = (bodies: AgentData[]) => bodies.map(({name, color, ...state}) => state)
    expect(frames[0].bodies).toEqual(stateOnly(collision.initialBodies as AgentData[]))
    expect(frames[2].bodies).toEqual(stateOnly(collision.finalBodies as AgentData[]))
  }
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

test('rejects invalid fragment settings and snapshot flag', async () => {
  for (const patch of [
    {fragments: 'keep'}, {mode: 'merge', splitSpeedMps: 0}, {minFragmentMassKg: 0}, {maxFragments: 4},
    {mode: 'shatter', fragments: 'drop'}, {mode: 'shatter', splitSpeedMps: -1},
    {mode: 'shatter', splitSpeedMps: 1e19}, {mode: 'shatter', minFragmentMassKg: 'lineage'},
    {mode: 'shatter', minFragmentMassKg: -1}, {mode: 'shatter', minFragmentMassKg: 1e41},
    {mode: 'shatter', maxFragments: 1}, {mode: 'shatter', maxFragments: 17},
    {mode: 'shatter', maxFragments: 2.5}, {snapshots: 1}, {snapshots: null},
  ]) await expect(inspect(patch)).rejects.toMatchObject({code: 'invalid_input'})
})

test('rejects a shatter that exceeds the live body budget', async () => {
  const bodies = Array.from({length: 64}, (_, i) => ({...(i % 2 ? b : a), name: `Body ${i}`, x: (i >> 1) * 1000}))
  await expect(inspect({mode: 'shatter', bodies, maxFragments: 16}))
    .rejects.toMatchObject({code: 'invalid_input', message: 'Collision live body budget exceeded'})
})

test('rejects dense contact chains that exceed the event budget', async () => {
  const bodies = Array.from({length: 64}, (_, i) => ({...a, name: `Body ${i}`, massKg: 1e10, z: i * 2, vz: 0}))
  await expect(inspect({bodies, durationS: 60, samples: 64, span: 200}))
    .rejects.toMatchObject({code: 'invalid_input', message: 'Collision event budget exceeded'})
})
