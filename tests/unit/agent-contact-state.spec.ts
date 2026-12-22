import {expect, test} from 'bun:test'
import {inspectCollision} from '../../src/agent/collision'
import {record} from '../../src/agent/contracts'
import {advanceCollisions} from '../../src/simulation/collisions'

type BodyState = {
  id: number; massKg: number; radius: number
  x: number; y: number; z: number; vx: number; vy: number; vz: number
}
type Impact = {
  kind: string; a: number; b: number; timeS: number; merged?: number; beforeSample:number
  incoming: [BodyState, BodyState]; outgoing: BodyState[]; fragments: BodyState[]
}

const body = {name: 'A', color: '#ffddaa', radius: 1, massKg: 1, x: 4, y: -3, z: -5, vx: 2, vy: 1, vz: 5}
const input = {bodies: [body, {...body, name: 'B', massKg: 2, z: 5, vz: -5}],
  profile: 'realtime', durationS: 2, samples: 2, span: 40}

async function inspect(mode: string, snapshots?: boolean) {
  const {collision} = await inspectCollision({...input, mode, ...(snapshots === undefined ? {} : {snapshots})})
  record(collision, 'collision result')
  return collision
}

for (const mode of ['bounce', 'merge', 'shatter']) {
  test(`reports immediate 3D ${mode} states only with snapshots`, async () => {
    const collision = await inspect(mode, true)
    const baseline = await inspect(mode)
    expect(await inspect(mode, false)).toEqual(baseline)
    const [event] = collision.events as Impact[]
    expect(collision.events).toHaveLength(1)
    const {incoming, outgoing, beforeSample, ...common} = event
    expect(beforeSample).toBe(1)
    expect(baseline.events).toEqual([common])
    expect(event).toMatchObject({kind: mode, a: 0, b: 1})
    expect(event.timeS).toBeCloseTo(0.8, 9)
    expect(incoming).toMatchObject([{id: 0, massKg: 1, radius: 1}, {id: 1, massKg: 2, radius: 1}])
    for (const [i, state] of incoming.entries()) {
      expect(state.x).toBeCloseTo(5.6, 9)
      expect(state.y).toBeCloseTo(-2.2, 9)
      expect(state.z).toBeCloseTo(i ? 1 : -1, 9)
      expect(state.vx).toBeCloseTo(2, 9)
      expect(state.vy).toBeCloseTo(1, 9)
      expect(state.vz).toBeCloseTo(i ? -5 : 5, 9)
    }

    const final = collision.finalBodies as BodyState[]
    if (mode === 'bounce') {
      expect(outgoing.map(state => state.id)).toEqual([0, 1])
      expect(outgoing.map(({x, y, z}) => [x, y, z])).toEqual(incoming.map(({x, y, z}) => [x, y, z]))
      expect(outgoing[0].vz).toBeCloseTo(-25 / 3, 9)
      expect(outgoing[1].vz).toBeCloseTo(5 / 3, 9)
      expect(final[0].z).toBeLessThan(outgoing[0].z)
    } else if (mode === 'merge') {
      expect(event.merged).toBe(1)
      expect(outgoing).toMatchObject([{id: 1, massKg: 3}])
      expect(outgoing[0].radius).toBeCloseTo(Math.cbrt(2), 12)
      expect(outgoing[0].z).toBeCloseTo(1 / 3, 9)
      expect(outgoing[0].vz).toBeCloseTo(-5 / 3, 9)
      expect(final[0].z).toBeLessThan(outgoing[0].z)
    } else {
      expect(outgoing).toEqual([])
      expect(event.fragments.map(state => state.id)).toEqual([2, 3, 4, 5])
      expect(final.map(state => state.id)).toEqual([2, 3, 4, 5])
      expect(final.some((state, i) => state.z !== event.fragments[i].z)).toBe(true)
    }
  })
}

test('solver captures independently and retains the first response across a second contact in the same step', () => {
  const bodies = [0, 5, 12].map((z, id) => ({id, x: 1, y: 2, z, radius: 1, mass: 1, vx: 0, vy: 0, vz: id ? 0 : 10}))
  const options = {gravity: 0, splitSpeed: Infinity, restitution: 1}
  const plain = advanceCollisions(bodies, 1, options)
  const contact = advanceCollisions(bodies, 1, {...options, captureContact: true})
  const response = advanceCollisions(bodies, 1, {...options, captureOutgoing: true})

  expect(contact.impacts.map(({incoming, ...impact}) => {
    expect(incoming).toHaveLength(2)
    return impact
  })).toEqual(plain.impacts)
  expect(response.impacts.map(({outgoing, ...impact}) => {
    expect(outgoing).toHaveLength(2)
    return impact
  })).toEqual(plain.impacts)
  expect(response.bodies).toEqual(plain.bodies)
  expect(response.impacts.map(hit => hit.time)).toEqual([0.3, 0.8])
  expect(response.impacts[0].outgoing).toMatchObject([{id: 0, z: 3, vz: 0}, {id: 1, z: 5, vz: 10}])
  expect(response.impacts[1].outgoing).toMatchObject([{id: 1, z: 10, vz: 0}, {id: 2, z: 12, vz: 10}])
})
