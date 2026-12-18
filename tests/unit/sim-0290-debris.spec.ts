import {expect, test} from 'bun:test'
import {advanceCollisions, createCollisionStepper, type OrbitalBody} from '../../src/simulation/collisions'
import {createImpactDebris, FRACTURE_FRONT, fractureLife} from '../../src/simulation/impactMotion'

// docs/sim-0290.md, section 5: fracture shells that follow a host trajectory, and two-ended tears.
const G = 6.674e-11, ME = 5.972e24, MM = 7.346e22, RM = 1.737e6

/** The Moon on an e = 0.5 orbit with perigee 9,000 km, sampled every second for 6 h starting 3 h before perigee,
 * relative to Earth. */
function rochePass() {
  const rp = 9e6, e = .5, vp = Math.sqrt(G * (ME + MM) * (1 + e) / rp)
  const back = createCollisionStepper([{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: 6.371e6},
    {id: 2, x: rp, y: 0, z: 0, vx: 0, vy: -vp, vz: 0, mass: MM, radius: RM}], {gravity: G})
  for (let i = 0; i < 3 * 3600; i++) back.advance(1)
  const run = createCollisionStepper(back.bodies().map(b => ({...b, vx: -b.vx, vy: -b.vy, vz: -(b.vz ?? 0)})), {gravity: G})
  const track: OrbitalBody[] = []
  for (let t = 0; t <= 6 * 3600; t++) {
    const m = run.get(2)!, p = run.get(1)!
    track.push({...m, x: m.x - p.x, y: m.y - p.y, z: (m.z ?? 0) - (p.z ?? 0), vx: m.vx - p.vx, vy: m.vy - p.vy, vz: 0})
    run.advance(1)
  }
  return track
}

test('a tidal tear follows the orbit; the straight drift leaves it by more than 10,000 km', () => {
  const track = rochePass(), at = (t: number) => track[Math.round(t)]
  const life = fractureLife(RM, Math.sqrt(2 * G * MM / RM), 0)
  expect(life / 60).toBeCloseTo(47.5, 1)
  const perigee = track.reduce((a, p, i) => Math.hypot(p.x, p.y) < Math.hypot(track[a].x, track[a].y) ? i : a, 0)
  const start = perigee - Math.round(life / 2), moon = track[start]
  const drift = createImpactDebris<OrbitalBody>(), orbit = createImpactDebris<OrbitalBody>({locate: (id, t) => id === 2 ? at(t) : undefined})
  drift.sync(start); orbit.sync(start)
  expect(drift.tear(moon, [1, 0, 0], 1, {life})).toBe(true)
  expect(orbit.tear(moon, [1, 0, 0], 1, {life, follow: 2})).toBe(true)
  let straight = 0, followed = 0
  for (let t = start; t < start + life; t += 60) {
    drift.sync(t); orbit.sync(t)
    const truth = at(t)
    drift.draw(q => q, p => {straight = Math.max(straight, Math.hypot(p.body.x - truth.x, p.body.y - truth.y))})
    orbit.draw(q => q, p => {
      followed = Math.max(followed, Math.hypot(p.body.x - truth.x, p.body.y - truth.y))
      expect(p.fracture.ends).toBe(2)
    })
  }
  expect(straight).toBeGreaterThan(1e7)
  expect(followed).toBeLessThan(1e-6)
})

test('contact shells follow a function or per-body tracks, and fall back to the drift without one', () => {
  const left: OrbitalBody = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 1, radius: 10}
  const right: OrbitalBody = {id: 2, x: 30, y: 0, z: 0, vx: -110, vy: 0, vz: 0, mass: 1, radius: 10}
  const hit = advanceCollisions([left, {...right, x: 20.5}], 1 / 120, {gravity: 0, splitSpeed: 1, captureContact: true}).impacts[0]
  expect(hit.kind).toBe('shatter')
  const circle = (t: number) => ({x: 1000 * Math.cos(t), y: 1000 * Math.sin(t), z: 0})
  const bodies = () => {const out: OrbitalBody[] = []; return {out, visit: (p: {body: OrbitalBody}) => out.push(p.body)}}
  // Default: unchanged drift with the pair's centre of mass.
  const plain = createImpactDebris<OrbitalBody>(); plain.add(hit, left, right, 1, 0); plain.sync(.05)
  const a = bodies(); plain.draw(q => q, a.visit)
  const [l, r] = hit.incoming!, cvx = (l.vx + r.vx) / 2
  expect(a.out[0].x).toBeCloseTo(l.x + cvx * .05, 12)
  // One function for both shells.
  const both = createImpactDebris<OrbitalBody>(); both.add(hit, left, right, 1, 0, circle); both.sync(.05)
  const b = bodies(); both.draw(q => q, b.visit)
  expect(b.out[0].x).toBeCloseTo(l.x + circle(.05).x - circle(0).x, 9)
  expect(b.out[1].y).toBeCloseTo(r.y + circle(.05).y - circle(0).y, 9)
  // Per body, with an unknown id falling back to the drift.
  const per = createImpactDebris<OrbitalBody>({locate: () => undefined}); per.add(hit, left, right, 1, 0, [circle, 7]); per.sync(.05)
  const c = bodies(); per.draw(q => q, c.visit)
  expect(c.out[0].y).toBeCloseTo(l.y + circle(.05).y, 9)
  expect(c.out[1].x).toBeCloseTo(r.x + cvx * .05, 12)
})

test('a tear reveals fragments from the nearer end and refuses invalid input', () => {
  const body: OrbitalBody = {id: 5, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 1, radius: 10}
  const debris = createImpactDebris<OrbitalBody>()
  expect(debris.tear(body, [0, 0, 0], 1, {life: 10})).toBe(false)
  expect(debris.tear(body, [1, 0, 0], 1, {})).toBe(false)
  expect(debris.tear(body, [1, 0, 0], 1, {speed: 2, fragments: [{id: 1, x: 9, y: 0}, {id: 2, x: -9, y: 0}, {id: 3, x: 0, y: 9}]})).toBe(true)
  const life = FRACTURE_FRONT * 10 / 2
  debris.sync(life * .3)
  const [plus, minus, side] = [1, 2, 3].map(id => debris.fragment(id)!)
  expect(plus.opacity).toBe(minus.opacity)
  expect(plus.opacity).toBeGreaterThan(side.opacity)
  debris.sync(life * 1.01)
  const poses: unknown[] = []; debris.draw(q => q, p => poses.push(p))
  expect(poses).toEqual([])
})
