import {afterEach, expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {advanceCollisions, createCollisionStepper, predictTrajectory, type CollisionOptions, type OrbitalBody} from '../../src/simulation/collisions'
import {contactSweep} from '../../src/simulation/contactSweep'
import {layoutLabels, type LabelRequest} from '../../src/labels/layout'
import {shrinkOrShift, withFallbacks} from '../../src/labels/fallback'

// 0.35 performance line (docs/releases.md, 0.35.0): every shortcut gives the results of the path it replaces, bit
// for bit. tools/perf/collisions-0350.ts and tools/perf/labels-0350.ts also compare with the 0.34 source.

// JSON keeps -0 apart from 0 only through a replacer.
const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const saved = {...contactSweep}
afterEach(() => Object.assign(contactSweep, saved))

function scene(count: number, seed: number, {depth = 0, scale = 1, offset = 0, touching = 0} = {}): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  const width = 400 * Math.sqrt(count), height = width * 0.6
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (4 + 9 * random()) * scale
    let x = offset + random() * width * scale, y = offset + random() * height * scale
    const z = depth ? random() * depth * scale : undefined
    // Some bodies start touching or overlapping a previous one.
    if (out.length && random() < touching) {
      const other = out[Math.floor(random() * out.length)], angle = 2 * Math.PI * random(), d = (other.radius + radius) * (0.7 + 0.35 * random())
      x = other.x + d * Math.cos(angle); y = other.y + d * Math.sin(angle)
    }
    const speed = (20 + 200 * random()) * scale, angle = 2 * Math.PI * random()
    const body: OrbitalBody = {id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / scale / 5) ** 3, radius}
    if (z !== undefined) {body.z = z; body.vz = speed * Math.sin(3 * angle) / 2}
    out.push(body)
  }
  return out
}

// Runs `run` on the pairwise loop with the plain `separate`, then with the sweep for every scene of 2 solids up and
// the squared-distance test, and asks for the same JSON.
function same(run: () => unknown) {
  Object.assign(contactSweep, {min: Infinity, square: false})
  const reference = exact(run())
  Object.assign(contactSweep, {min: 2, square: true})
  const fast = exact(run())
  Object.assign(contactSweep, saved)
  expect(fast).toBe(reference)
  return reference
}

const variants: [string, CollisionOptions][] = [
  ['bounce', {gravity: 4000, seed: 7}],
  ['shatter', {gravity: 4000, seed: 3, splitSpeed: 60, maxFragments: 5}],
  ['merge', {gravity: 9000, merge: true, splitSpeed: 1e9}],
  ['soft', {gravity: 2500, softening: 3, restitution: 1, splitSpeed: 1e9}],
  ['no gravity', {gravity: 0, splitSpeed: 120}],
]

test('the sweep and the squared-distance test give the pairwise results, planar and in three dimensions', () => {
  let impacts = 0
  for (const depth of [0, 300]) for (const [name, options] of variants) for (const count of [3, 30, 90]) {
    const bodies = scene(count, count * 31 + depth + name.length, {depth, touching: 0.25})
    const out = same(() => {
      let state = bodies, all: unknown[] = []
      for (let k = 0; k < 40; k++) {const step = advanceCollisions(state, 1 / 60, options); state = step.bodies; all = all.concat(step.impacts)}
      return [state, all]
    })
    impacts += (JSON.parse(out)[1] as unknown[]).length
    same(() => predictTrajectory(bodies, bodies[0].id, 1 / 60, 120, options))
  }
  // The scenes collide: the comparison covers bounces, shatters and merges, not only empty steps.
  expect(impacts).toBeGreaterThan(100)
})

test('the stepper runs the same with fixed, passive and absorbing bodies', () => {
  for (const depth of [0, 200]) {
    const bodies = scene(80, 11 + depth, {depth, touching: 0.2})
    same(() => {
      const stepper = createCollisionStepper(bodies.slice(0, 70), {gravity: 3000, seed: 5, splitSpeed: 400, maxFragments: 3, passiveIds: bodies.slice(50, 70).map(b => b.id), passiveContact: 'merge'})
      stepper.add(bodies.slice(76), {fixed: true})
      const first = stepper.run(1, {dt: 1 / 60, limit: false})
      stepper.add(bodies.slice(70, 76))
      return [first, stepper.run(1, {dt: 1 / 60, limit: false}), stepper.bodies()]
    })
  }
})

test('far from the origin, at small and large scales, and with bodies at one point', () => {
  for (const [scale, offset] of [[1e-6, 0], [1e-3, 1e4], [1, 1e9], [1e6, 1e12], [1e-150, 0], [1e150, 0]]) {
    const bodies = scene(40, 19, {scale, offset, touching: 0.3})
    // Two bodies at the same place: `separate` pushes them apart along x.
    bodies.push({...bodies[3], id: 999})
    same(() => {
      let state = bodies
      for (let k = 0; k < 20; k++) state = advanceCollisions(state, 1 / 60, {gravity: 0, splitSpeed: Infinity}).bodies
      return state
    })
  }
})

test('a label layout without markers or a cost function places the same labels as with a neutral cost', () => {
  const random = mulberry32(42)
  for (let round = 0; round < 40; round++) {
    const requests: LabelRequest<number>[] = []
    for (let i = 0; i < 120; i++) {
      const width = 20 + 60 * random(), height = 8 + 10 * random(), candidates: number[] = []
      const cx = -50 + 700 * random(), cy = -30 + 460 * random()
      for (let c = 0; c < 1 + Math.floor(5 * random()); c++) {
        const r = random()
        // Equal costs, costs out of order, a few that never place, NaN.
        candidates.push(cx + 30 * (random() - .5), cy + 20 * (random() - .5), r < .1 ? Infinity : r < .15 ? NaN : r < .3 ? 1 : Math.floor(10 * random()))
      }
      let request: LabelRequest<number> = {kind: random() < .5 ? 'region' : 'point', priority: Math.floor(3 * random()), width, height, candidates, data: i}
      const pick = random()
      if (pick < .5) request = withFallbacks(request, shrinkOrShift(height, {shiftScaled: pick < .2}))
      else if (pick < .6) request = {...request, parts: c => [candidates[3 * c] - width / 2, candidates[3 * c + 1] - height / 2, candidates[3 * c], candidates[3 * c + 1] + height / 2,
        candidates[3 * c], candidates[3 * c + 1] - height / 2, candidates[3 * c] + width / 2, candidates[3 * c + 1] + height / 2]}
      requests.push(request)
    }
    const options = {width: 600, height: 400, order: ['point', 'region'], keepOut: [[100, 100, 180, 150] as const], gap: round % 3}
    const plain = layoutLabels(requests, options), neutral = layoutLabels(requests, {...options, cost: (_x: number, _y: number, value: number) => value})
    const view = (placed: typeof plain) => placed.map(({index, candidate, x, y, box}) => [index, candidate, x, y, ...box])
    expect(view(plain)).toEqual(view(neutral))
    expect(plain.length).toBeGreaterThan(20)
  }
})
