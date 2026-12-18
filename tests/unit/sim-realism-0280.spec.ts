// Realism checks of the 0.28 simulation round (docs/sim-realism-0280.md): seismic sources set by moment and impact
// energy, conservation bounds of the wave solvers, and collision outcomes by the scaling laws of Leinhardt and Stewart.
import {expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createForceGrid, forCap} from '../../src/simulation/planetForces/grid'
import {createSeismicField} from '../../src/simulation/planetForces/seismic'
import {createFluidLayer, rowAreas} from '../../src/simulation/planetForces/fluid'
import {elasticLimitMs, faultRupture, impactorForCrater, removeMean, scaleSources} from '../../src/simulation/planetForces/seismicSource'
import {advanceCollisions, debrisShares, disruptionOutcome, type OrbitalBody} from '../../src/simulation/collisions'

const R = 6371008.8, RAD = Math.PI / 180, G = 6.674e-11
const rock = {density: 2700, speedMs: 3500}

/** Largest ground speed (m/s) at 40 degrees east and west of a north-striking quake at (0, 0), over 5 animation s. */
function farField(width: number, half: number) {
  const f = createPlanetForces({width, height: width / 2, material: 'rock'})
  f.apply({kind: 'quake', lon: 0, lat: 0, radiusDeg: half, strength: 1, bearingDeg: 0})
  let peak = 0
  for (let k = 0; k < 300; k++) {
    f.step(1 / 60)
    for (const lon of [40, -40]) peak = Math.max(peak, f.sample(lon, 0)!.shake)
  }
  return peak
}
/** Peak ground velocity 2 pi A / T of the IASPEI surface-wave magnitude, log10(A / T) = Ms - 3.3 - 1.66 log10(delta). */
const prague = (ms: number, deltaDeg: number) => 2 * Math.PI * 10 ** (ms - 3.3 - 1.66 * Math.log10(deltaDeg)) * 1e-6

test('fault and impact sources reproduce known events', () => {
  // Tohoku 2011: about 500 km of rupture with 15 m mean slip, Mw 9.0 to 9.1
  expect(faultRupture(rock, 5e5, 3e-5 * 5e5).magnitude).toBeGreaterThan(8.9)
  expect(faultRupture(rock, 5e5, 3e-5 * 5e5).magnitude).toBeLessThan(9.2)
  // Meteor Crater (1.19 km): a ~50 m iron-stony body of ~2.5e16 J; Chicxulub (180 km): 10 to 20 km, 1e23 to 1e24 J
  const meteor = impactorForCrater(1190, 9.81, R, 2700, 3200), chicxulub = impactorForCrater(1.8e5, 9.81, R, 2700, 3200)
  expect(meteor.diameterM).toBeGreaterThan(30); expect(meteor.diameterM).toBeLessThan(80)
  expect(meteor.energyJ).toBeGreaterThan(5e15); expect(meteor.energyJ).toBeLessThan(1e17)
  expect(chicxulub.diameterM).toBeGreaterThan(1e4); expect(chicxulub.diameterM).toBeLessThan(2.5e4)
  expect(chicxulub.energyJ).toBeGreaterThan(1e23); expect(chicxulub.energyJ).toBeLessThan(3e24)
  expect(meteor.seismicJ / meteor.energyJ).toBeCloseTo(1e-4, 12)
})

test('the far field of a quake grows with its moment, near the surface-wave magnitude, the same on two grids', () => {
  // before this round: 2.5x from Mw 8.6 to Mw 9.8 at 40 degrees, 9.3x the Prague level, and 43 % apart on 256 and 512
  // (after: 6.2x, 1.4x and 9 %)
  const small = farField(512, 1.1), large = farField(512, 8)
  const mw = (half: number) => faultRupture(rock, 2 * half * RAD * R, 3e-5 * 2 * half * RAD * R).magnitude
  expect(mw(1.1)).toBeCloseTo(8.56, 1)
  expect(large / small).toBeGreaterThan(4)
  const ratio = small / prague(mw(1.1), 40)
  expect(ratio).toBeGreaterThan(.5); expect(ratio).toBeLessThan(3)
  const coarse = farField(256, 4), fine = farField(512, 4)
  expect(Math.abs(coarse - fine) / fine).toBeLessThan(.2)
}, 60000)

test('source velocities stop at the elastic limit and the degree-0 mode is removed', () => {
  expect(elasticLimitMs(rock, 2.5e8)).toBeCloseTo(26.5, 0)
  const g = createForceGrid(64, 32, R), area = rowAreas(g)
  const src: {i: number; dv: number}[] = []
  forCap(g, 10, 20, 5 * RAD, (i, d) => src.push({i, dv: Math.exp(-((d / (3 * RAD)) ** 2))}))
  scaleSources(src, 1e30, area, 64, 26.5)
  expect(Math.max(...src.map(s => s.dv))).toBeCloseTo(26.5, 6)
  const field = new Float32Array(64 * 32)
  for (const s of src) field[s.i] = s.dv
  removeMean(field, area, 64)
  let mean = 0, total = 0
  for (let i = 0; i < field.length; i++) {mean += field[i] * area[(i / 64) | 0]; total += area[(i / 64) | 0]}
  expect(Math.abs(mean / total)).toBeLessThan(1e-6)
})

test('seismic energy without attenuation is conserved to within 1 % of the Q = 150 loss', () => {
  const lossRate = (W: number) => {
    const g = createForceGrid(W, W / 2, R), c = 3500, f = createSeismicField(g, c, 1e12, 'ts')
    const src: {i: number; atS: number; dv: number}[] = []
    forCap(g, 70, 10, 10 * RAD, (i, d) => src.push({i, atS: 0, dv: Math.exp(-((d / (5 * RAD)) ** 2))}))
    f.add(src)
    const {H, stride, dxE, northM, faceCos, meanCos} = g
    const energy = () => {
      let E = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, e = y * W + (x + stride[y]) % W
        E += meanCos[y] * .5 * (f.wt[i] ** 2 + c * c * ((f.w[e] - f.w[i]) / dxE[y]) ** 2)
        if (y > 0) E += faceCos[y] * .5 * c * c * ((f.w[i - W] - f.w[i]) / northM) ** 2
      }
      return E
    }
    const E0 = energy()
    for (let s = 0; s < 400; s++) f.step(500, 64)
    return -Math.log(energy() / E0) / 2e5
  }
  const physical = 2 * Math.PI * .01 / 150 // energy e-fold rate of Q = 150 at 100 s
  const coarse = lossRate(128), fine = lossRate(256)
  expect(coarse).toBeLessThan(.01 * physical) // measured 0.41 %
  expect(fine).toBeLessThan(.5 * coarse)       // first order or better with resolution
  expect(fine).toBeGreaterThanOrEqual(0)
}, 60000)

test('shallow-water energy without drag is conserved to within 5 % of the one-day damping, volume to rounding', () => {
  const run = (W: number) => {
    const g = createForceGrid(W, W / 2, R), area = rowAreas(g)
    const fl = createFluidLayer(g, {backend: 'ts', gravity: 9.81, rotation: 7.2921e-5, density: 1025, drag: 0, dampingS: 0})
    const bed = new Float32Array(g.N).fill(-4000)
    fl.rest(bed, 0)
    forCap(g, 60, 0, 15 * RAD, (i, d) => {fl.h[i] += Math.exp(-((d / (6 * RAD)) ** 2))})
    const energy = () => {
      let E = 0
      for (let y = 0; y < g.H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, eta = fl.h[i] - 4000
        E += (.5 * 9.81 * eta * eta + .5 * 4000 * fl.u[i] ** 2) * area[y]
        if (y > 0) E += .5 * 4000 * fl.v[i] ** 2 * area[y] * g.faceCos[y] / g.meanCos[y]
      }
      return E
    }
    const E0 = energy(), V0 = fl.volume()
    for (let s = 0; s < 200; s++) fl.step(1000, bed, null, 1000)
    return {rate: -Math.log(energy() / E0) / 2e5, volume: Math.abs(fl.volume() - V0) / V0}
  }
  const physical = 2 / 86400, coarse = run(128), fine = run(256)
  expect(coarse.rate).toBeLessThan(.05 * physical) // measured 3.2 %
  expect(fine.rate).toBeLessThan(.6 * coarse.rate)
  expect(Math.max(coarse.volume, fine.volume)).toBeLessThan(1e-12)
}, 60000)

const EARTH = {m: 5.972e24, r: 6.371e6}
function pair(gamma: number, v: number, b = 0): OrbitalBody[] {
  const mp = EARTH.m * gamma, rp = EARTH.r * Math.cbrt(gamma), d = EARTH.r + rp
  return [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: EARTH.m, radius: EARTH.r},
    {id: 2, x: -Math.sqrt(1 - b * b) * d - 5e3, y: b * d, vx: v, vy: 0, mass: mp, radius: rp}]
}

test('collision outcomes follow the largest-remnant law of gravity-dominated bodies', () => {
  // Earth and a Mars-mass body head-on at 10 km/s: Q_R / Q*_RD = 0.042, so the Earth keeps 97.9 % of the mass. The
  // speed rule shattered the pair into 5 to 12 comparable pieces (largest 14 %).
  const mars = disruptionOutcome(G, EARTH.m, EARTH.r, EARTH.m * .1075, EARTH.r * Math.cbrt(.1075), 1e4, 1e4, {density: 1000})
  expect(mars.regime).toBe('partial')
  expect(mars.largestFraction).toBeCloseTo(.979, 3)
  // equal Earth masses: Q*_RD = 6.4e7 J/kg (c* = 1.9, rho_1 = 1 g/cm^3), super-catastrophic above 1.8 Q*
  const equal = disruptionOutcome(G, EARTH.m, EARTH.r, EARTH.m, EARTH.r, 4e4, 4e4, {density: 1000})
  expect(equal.threshold).toBeGreaterThan(6.2e7); expect(equal.threshold).toBeLessThan(6.6e7)
  expect(equal.regime).toBe('supercatastrophic')
  expect(equal.largestFraction).toBeCloseTo(.1 * (equal.specificEnergy / equal.threshold / 1.8) ** -1.5, 12)
  expect(disruptionOutcome(G, EARTH.m, EARTH.r, 7.3e22, 1.737e6, 5e3, 5e3).regime).toBe('merge')
  expect(disruptionOutcome(G, EARTH.m, EARTH.r, EARTH.m * .1, EARTH.r * Math.cbrt(.1), 1.5e4, 1.5e4 * .3).regime).toBe('hit-and-run')
  // debris never outweighs the remnant and the shares sum to 1
  for (const lr of [.99, .6, .2, .05]) {
    const s = debrisShares(lr, 24)
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12)
    expect(s[0]).toBeCloseTo(lr, 12)
    expect(Math.max(...s.slice(1))).toBeLessThanOrEqual(lr + 1e-12)
  }
})

test('the scaling outcome in the collision step keeps mass and momentum and leaves the predicted remnant', () => {
  const bodies = pair(.1075, 1e4)
  const out = advanceCollisions(bodies, 2, {gravity: G, disruption: {density: 1000}, maxFragments: 16})
  const hit = out.impacts[0]
  expect(hit.kind).toBe('shatter')
  const M = bodies[0].mass + bodies[1].mass, lr = hit.disruption!.largestFraction
  expect(lr).toBeGreaterThan(.97); expect(lr).toBeLessThan(.99)
  const masses = hit.fragments.map(f => f.mass).sort((a, b) => b - a)
  expect(masses[0] / M).toBeCloseTo(lr, 10)
  expect(masses.reduce((a, b) => a + b, 0) / M).toBeCloseTo(1, 12)
  const p0 = bodies.reduce((p, b) => p + b.mass * b.vx, 0)
  const p1 = hit.fragments.reduce((p, f) => p + f.mass * f.vx, 0)
  expect(Math.abs(p1 - p0) / Math.abs(p0)).toBeLessThan(1e-6)
  // debris leaves at no more than about twice the escape speed
  const cvx = p0 / M
  for (const f of hit.fragments) expect(Math.hypot(f.vx - cvx, f.vy)).toBeLessThan(3 * hit.disruption!.escapeSpeed)
  // without gravity the speed rules decide, exactly as without the option
  const plain = advanceCollisions(bodies, 2, {gravity: 0}), off = advanceCollisions(bodies, 2, {gravity: 0, disruption: true})
  expect(off).toEqual(plain)
})
