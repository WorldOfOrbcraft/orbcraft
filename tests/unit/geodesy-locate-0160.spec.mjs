import {expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {locateOnSphere} from '../../src/geodesy/locate.ts'
import {initialBearing, sphereDistance} from '../../src/geodesy/sphere.ts'

// #100 locateOnSphere (docs/data-0160.md).
const MARS = 3389500
const arcDeg = (a, b) => sphereDistance(a, b, 180 / Math.PI)

test('exact statements give back the true positions', () => {
  const truth = {A: [10, 20], B: [30, 25], C: [25, -5], D: [-10, 0], E: [0, 40], F: [170, -60]}
  const constraints = []
  for (const [a, b] of [['A', 'C'], ['B', 'C'], ['C', 'D'], ['A', 'D'], ['D', 'E'], ['B', 'E'], ['A', 'E'], ['F', 'C'], ['F', 'B']]) constraints.push({kind: 'distance', from: a, to: b, metres: sphereDistance(truth[a], truth[b], MARS), sd: 1000})
  for (const [a, b] of [['A', 'C'], ['D', 'E'], ['F', 'D']]) constraints.push({kind: 'bearing', from: a, to: b, degrees: initialBearing(truth[a], truth[b]), sd: 1})
  const input = JSON.stringify(constraints)
  const result = locateOnSphere(constraints, {radius: MARS, fixed: {A: truth.A, B: truth.B}})
  expect(JSON.stringify(constraints)).toBe(input)
  expect(result.free).toEqual(['C', 'D', 'E', 'F'])
  for (const name of Object.keys(truth)) expect(arcDeg(result.positions[name], truth[name])).toBeLessThan(1e-9)
  expect(result.rms).toBeLessThan(1e-9)
  expect(result.converged).toBe(true)
  for (const r of result.residuals) expect(Math.abs(r.z)).toBeLessThan(1e-8)
  for (const name of result.free) expect(result.sigma[name].east).toBeGreaterThan(0)
  // The same input gives the same result.
  expect(locateOnSphere(constraints, {radius: MARS, fixed: {A: truth.A, B: truth.B}})).toEqual(result)
})

test('a contradiction shows as one large residual; robust keeps the rest in place', () => {
  const truth = {H: [0, 0], T: [-20, 30], K: [40, 50], P: [60, -10], G: [-50, -20]}
  const names = Object.keys(truth), constraints = []
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    constraints.push({kind: 'distance', from: names[i], to: names[j], metres: sphereDistance(truth[names[i]], truth[names[j]], MARS), sd: 20000, id: `${names[i]}-${names[j]}`})
  }
  // A bearing tells the true layout from its mirror image across the line H–T (distances alone cannot).
  constraints.push({kind: 'bearing', from: 'H', to: 'K', degrees: initialBearing(truth.H, truth.K), sd: 1, id: 'H-K bearing'})
  // "T lies due south of H", which the distances deny.
  constraints.push({kind: 'bearing', from: 'H', to: 'T', degrees: 180, sd: 5, id: 'contradiction'})
  const fixed = {H: truth.H, T: truth.T}
  const plain = locateOnSphere(constraints, {radius: MARS, fixed})
  const robust = locateOnSphere(constraints, {radius: MARS, fixed, robust: 3})
  const worst = result => result.residuals.reduce((m, r) => Math.abs(r.z) > Math.abs(m.z) ? r : m)
  expect(worst(plain).id).toBe('contradiction')
  expect(worst(robust).id).toBe('contradiction')
  // Fixed points cannot honour it at all: the bearing misses by the true bearing's difference from 180.
  expect(Math.abs(worst(robust).miss)).toBeCloseTo(Math.abs(((initialBearing(truth.H, truth.T) - 180 + 540) % 360) - 180), 6)
  for (const name of ['K', 'P', 'G']) expect(arcDeg(robust.positions[name], truth[name])).toBeLessThan(1e-6)
})

test('bounds, a longitude difference, a position prior and equal distances', () => {
  const R = 1000
  const constraints = [
    {kind: 'latitude', at: 'N', min: 60, sd: 0.1},
    {kind: 'longitude', at: 'N', min: 170, max: -170, sd: 0.1},
    {kind: 'longitude-difference', from: 'O', to: 'N', degrees: 180, sd: 0.1},
    {kind: 'position', at: 'O', position: [0, 10], sd: 1},
    {kind: 'same-distance', from: 'O', to: 'Q', as: ['O', 'N'], sd: 0.001},
    {kind: 'bearing', from: 'O', to: 'Q', degrees: 90, sd: 0.01},
    {kind: 'latitude', at: 'Q', min: -1, max: 1, sd: 0.1},
  ]
  const result = locateOnSphere(constraints, {radius: R})
  const {N, O, Q} = result.positions
  expect(N[1]).toBeGreaterThanOrEqual(60 - 1e-6)
  expect(Math.abs(Math.abs(N[0]) - 180)).toBeLessThan(10 + 1e-6)
  expect(arcDeg(O, [0, 10])).toBeLessThan(1e-6)
  expect(Math.abs(((N[0] - O[0] + 360) % 360) - 180)).toBeLessThan(1e-4)
  expect(Math.abs(sphereDistance(O, Q, R) - sphereDistance(O, N, R))).toBeLessThan(1e-3)
  expect(Math.abs(Q[1])).toBeLessThanOrEqual(1 + 1e-6)
  for (const r of result.residuals) expect(Math.abs(r.z)).toBeLessThan(1e-3)
  expect(result.residuals.find(r => r.kind === 'latitude').target).toBeCloseTo(N[1], 9)
  expect(() => locateOnSphere([{kind: 'latitude', at: 'x', min: 0, sd: 0}], {radius: R})).toThrow(/sd/)
  expect(() => locateOnSphere([], {radius: 0})).toThrow(/radius/)
  expect(locateOnSphere([], {radius: R})).toMatchObject({positions: {}, residuals: [], free: [], cost: 0, rms: 0})
})

// ochre-atlas scripts/place.ts fits its novels' statements with a pattern search (only where that checkout exists):
// the same statements here reach a misfit no larger, by ochre's own cost function (robust beyond 4 sd).
const OCHRE = 'D:/repo/ochre-atlas/content'
test.skipIf(!existsSync(`${OCHRE}/placement.json`) || !existsSync(`${OCHRE}/placed.json`))('ochre-atlas placements: no worse than its own fit', () => {
  const spec = JSON.parse(readFileSync(`${OCHRE}/placement.json`, 'utf8')), placed = JSON.parse(readFileSync(`${OCHRE}/placed.json`, 'utf8'))
  const RAD = Math.PI / 180, wrap = x => ((((x + 180) % 360) + 360) % 360) - 180, turn = (a, b) => Math.abs(wrap(a - b))
  const arc = (p, q) => {const s = Math.sin((q.lat - p.lat) * RAD / 2) ** 2 + Math.cos(p.lat * RAD) * Math.cos(q.lat * RAD) * Math.sin((q.lon - p.lon) * RAD / 2) ** 2; return 2 * Math.asin(Math.min(1, Math.sqrt(s))) / RAD}
  const bearing = (p, q) => {const y = Math.sin((q.lon - p.lon) * RAD) * Math.cos(q.lat * RAD), x = Math.cos(p.lat * RAD) * Math.sin(q.lat * RAD) - Math.sin(p.lat * RAD) * Math.cos(q.lat * RAD) * Math.cos((q.lon - p.lon) * RAD); return (Math.atan2(y, x) / RAD + 360) % 360}
  // ochre's cost, as scripts/place.ts computes it.
  const cost = pos => {
    let s = 0
    for (const c of spec.constraints) {
      const a = pos[c.a], b = c.b ? pos[c.b] : undefined
      const miss = c.latMin !== undefined ? Math.abs(a.lat - Math.max(c.latMin, Math.min(c.latMax, a.lat))) : c.lonHorz !== undefined ? turn(a.lon, c.lonHorz)
        : c.equalTo ? Math.abs(arc(a, b) - arc(pos[c.equalTo[0]], pos[c.equalTo[1]])) : c.deg !== undefined ? Math.abs(arc(a, b) - c.deg)
        : c.bearing !== undefined ? (arc(a, b) < 0.5 || Math.abs(a.lat) > 88 ? 0 : turn(bearing(a, b), c.bearing)) : turn((wrap(b.lon - a.lon + 360) + 360) % 360, c.lonDiff)
      const z = miss / c.sd
      s += (c.weak ? 0.5 : 1) * Math.min(z * z, 16 + Math.abs(z))
    }
    for (const [k, p] of Object.entries(spec.priors)) s += ((pos[k].lat - p.lat) / p.sigma) ** 2
    return s
  }
  const constraints = spec.constraints.map(c => {
    const common = {sd: c.sd, weight: c.weak ? 0.5 : 1, id: c.ref}
    if (c.latMin !== undefined) return {kind: 'latitude', at: c.a, min: c.latMin, max: c.latMax, ...common}
    if (c.lonHorz !== undefined) return {kind: 'longitude', at: c.a, min: c.lonHorz, max: c.lonHorz, ...common}
    if (c.equalTo) return {kind: 'same-distance', from: c.a, to: c.b, as: c.equalTo, ...common}
    if (c.deg !== undefined) return {kind: 'distance', from: c.a, to: c.b, metres: c.deg, ...common}
    if (c.bearing !== undefined) return {kind: 'bearing', from: c.a, to: c.b, degrees: c.bearing, ...common}
    return {kind: 'longitude-difference', from: c.a, to: c.b, degrees: c.lonDiff, ...common}
  })
  for (const [k, p] of Object.entries(spec.priors)) constraints.push({kind: 'latitude', at: k, min: p.lat, max: p.lat, sd: p.sigma})
  // A sphere whose metres are degrees of arc.
  const result = locateOnSphere(constraints, {radius: 180 / Math.PI, fixed: Object.fromEntries(Object.entries(spec.fixed).map(([k, f]) => [k, [f.lonHorz, f.lat]])), robust: 4, starts: 40})
  const mine = Object.fromEntries(Object.entries(result.positions).map(([k, p]) => [k, {lat: p[1], lon: p[0]}]))
  const theirs = {...mine}
  for (const [k, f] of Object.entries(spec.fixed)) theirs[k] = {lat: f.lat, lon: f.lonHorz}
  for (const [k, p] of Object.entries(placed.places)) theirs[k] = {lat: p.barsoom.lat, lon: p.barsoom.lonHorz}
  expect(cost(mine)).toBeLessThanOrEqual(cost(theirs) + 1e-9)
}, 60000)
