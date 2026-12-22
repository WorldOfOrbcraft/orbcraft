import {expect, test} from 'bun:test'
import {collisionFrame} from '../../src/agent/collisionFrame'
import {AgentFault} from '../../src/agent/contracts'
import {prepareSystem} from '../../src/agent/system'
import type {SystemScene} from '../../src/agent/systemTypes'

const body = (id: number, x = 1) => ({id, massKg: 2, radius: 1, x, y: 2, z: 3, vx: 4, vy: 5, vz: 6})
const initial = [{...body(0), name: 'Fragment 2', color: '#abcdef'}, {...body(1), name: 'B', color: '#123456'}]

test('converts snapshots without mutation and preserves original identities by id', async () => {
  const snapshot = {timeS: 3, bodies: [body(1), body(0)]}
  const copy = structuredClone({snapshot, initial})
  const scene = collisionFrame(snapshot, initial, 40, 'realtime')
  expect({snapshot, initial}).toEqual(copy)
  const prepared = prepareSystem(scene)
  expect(prepared.scene).toMatchObject({profile: 'realtime', span: 40, bodies: [
    {name: 'B', color: '#123456', x: 1, y: 2, z: 3, vx: 0, vy: 0, vz: 0},
    {name: 'Fragment 2', color: '#abcdef', vx: 0, vy: 0, vz: 0},
  ]})
  const timeline = await prepared.timeline!()
  const samples = timeline.samples as {bodies: {position: number[]}[]}[]
  expect(samples.at(-1)?.bodies[0].position).toEqual(samples[0].bodies[0].position)
})

test('assigns deterministic unique fragment identities including collisions with original names', () => {
  const snapshot = {timeS: 2, bodies: [body(2), body(3), body(0)]}
  const scene = collisionFrame(snapshot, initial, 40, 'offline')
  expect(scene).toEqual(collisionFrame(snapshot, initial, 40, 'offline'))
  const bodies = (prepareSystem(scene).scene as SystemScene).bodies
  expect(bodies.map(b => b.name)).toEqual(['Fragment 2 (1)', 'Fragment 3', 'Fragment 2'])
  expect(bodies[0].color).toMatch(/^#[0-9a-f]{6}$/)
  expect(bodies[0].color).not.toBe(bodies[1].color)
})

test('rejects scenes outside system limits without truncating', () => {
  for (const snapshot of [
    {bodies: []}, {bodies: Array.from({length: 65}, (_, i) => body(i))},
    {bodies: [body(2, 1e18 + 1024)]}, {bodies: [{...body(2), radius: 0}]},
    {bodies: [body(2), body(2)]},
  ]) expect(() => collisionFrame(snapshot, initial, 40, 'offline')).toThrow(AgentFault)
  expect(() => collisionFrame({bodies: [body(0)]}, initial, 0, 'offline')).toThrow(AgentFault)
})
