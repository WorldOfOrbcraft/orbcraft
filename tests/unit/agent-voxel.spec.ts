import {expect, test} from 'bun:test'
import {inspectCollision} from '../../src/agent/collision'
import {AgentFault, record} from '../../src/agent/contracts'
import {inspectVoxel} from '../../src/agent/voxel'

const a = {id: 0, massKg: 10, radius: 1, x: 4, y: -3, z: -1, vx: 2, vy: 1, vz: 150}
const b = {...a, id: 1, massKg: 20, z: 1, vz: -100}
const input = {splitSpeedMps: 25}

function inspect(options: unknown, incoming: unknown = [a, b]) {
  const {voxel} = inspectVoxel(options, incoming)
  record(voxel, 'voxel result')
  return voxel
}

test('voxel visualizes a real captured 3D contact and balances mass, volume, momentum and ejecta energy', async () => {
  const {collision} = await inspectCollision({
    bodies: [a, {...b, z: 5}].map(({id, ...body}) => ({...body, name: `Body ${id}`, color: '#fffddd'})),
    snapshots: true, durationS: 0.05, samples: 2, span: 20,
  })
  record(collision, 'collision result')
  const [event] = collision.events as {incoming: [typeof a, typeof b]}[]
  const prior = structuredClone(event.incoming)
  const options = {...input, maxFragments: 8, ejectaShare: 0.25}
  const voxel = inspect(options, event.incoming)
  expect(voxel).toEqual(inspect(options, event.incoming))
  expect(event.incoming).toEqual(prior)
  const fragments = voxel.fragments as (typeof a & {parent: number; core: boolean})[]
  expect(fragments.length).toBeGreaterThan(2)
  expect(fragments.length).toBeLessThanOrEqual(8)
  expect(new Set(fragments.map(({id}) => id)).size).toBe(fragments.length)
  expect(fragments.some(({core}) => !core)).toBe(true)
  for (const {id, parent, core, massKg, radius, x, y, z, vx, vy, vz} of fragments) {
    expect([0, 1]).not.toContain(id)
    expect([0, 1]).toContain(parent)
    expect(typeof core).toBe('boolean')
    expect([massKg, radius, x, y, z, vx, vy, vz].every(Number.isFinite)).toBe(true)
  }
  for (const body of event.incoming) {
    const children = fragments.filter(({parent}) => parent === body.id)
    expect(children.reduce((mass, child) => mass + child.massKg, 0)).toBeCloseTo(body.massKg, 10)
  }
  const diagnostics = voxel.diagnostics as {massDeltaKg: number; volumeDeltaM3: number; momentumDeltaKgMps: number[];
    before: {translationalEnergyJ: number}; after: {translationalEnergyJ: number}}
  expect(diagnostics.massDeltaKg).toBeCloseTo(0, 10)
  expect(diagnostics.volumeDeltaM3).toBeCloseTo(0, 10)
  for (const delta of diagnostics.momentumDeltaKgMps) expect(delta).toBeCloseTo(0, 10)
  expect(diagnostics.before.translationalEnergyJ).toBeGreaterThan(0)
  expect(diagnostics.after.translationalEnergyJ / diagnostics.before.translationalEnergyJ).toBeCloseTo(0.25, 10)
})

test('voxel exposes profile defaults and accepts explicit budget and cohesion overrides', () => {
  expect(inspect(input)).toMatchObject({profile: 'offline', resolution: 11, maxFragments: 16,
    ejectaShare: 0.5, strengthA: 1, strengthB: 1})
  expect(inspect({...input, profile: 'realtime'})).toMatchObject({profile: 'realtime', resolution: 7, maxFragments: 8})
  expect(inspect({...input, profile: 'realtime', resolution: 25, maxFragments: 64, strengthA: 0.5, strengthB: 2, ejectaShare: 0}))
    .toMatchObject({resolution: 25, maxFragments: 64, strengthA: 0.5, strengthB: 2, ejectaShare: 0})
})

test('voxel uses SI gravity for binding and safe fragment IDs for an intact bounce', () => {
  const massive = [{...a, massKg: 1e18, id: Number.MAX_SAFE_INTEGER}, {...b, massKg: 1e18, id: 0}]
  const voxel = inspect(input, massive)
  expect(voxel.fragments).toMatchObject([
    {id: 1, parent: Number.MAX_SAFE_INTEGER, core: true, massKg: 1e18, radius: 1, vz: -25},
    {id: 2, parent: 0, core: true, massKg: 1e18, radius: 1, vz: 75},
  ])
})

test('voxel rejects invalid settings and missing or malformed incoming states', () => {
  for (const options of [null, {}, ...[
    {splitSpeedMps: 0}, {splitSpeedMps: Infinity}, {splitSpeedMps: '25'}, {profile: 'preview'},
    {strengthA: 0}, {strengthB: null}, {resolution: 2}, {resolution: 26}, {resolution: 3.5},
    {maxFragments: 1}, {maxFragments: 65}, {maxFragments: 3.5}, {ejectaShare: -1}, {ejectaShare: 1.1},
    {ref: 'collision:1'}, {event: 0},
  ].map(overrides => ({...input, ...overrides}))]) {
    expect(() => inspect(options)).toThrow(AgentFault)
  }
  for (const incoming of [null, [a], [a, a], [a, b, b], [a, {...b, vz: NaN}], [a, {...b, massKg: 0}]])
    expect(() => inspect(input, incoming)).toThrow(AgentFault)
})
