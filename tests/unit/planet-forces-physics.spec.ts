// Directed physics checks of src/simulation/planetForces (docs/planet-forces.md): conservation, propagation speed
// against sqrt(g h), convergence with resolution, terrain blocking and flooding, materials and gravity, seismic
// speed and directivity, heat budget, poles and coarse grids.
import {expect, test} from 'bun:test'
import {createPlanetForces, surfaceGravity, type PlanetForces, type PlanetForcesOptions} from '../../src/simulation/planetForces'

const run = (f: PlanetForces, seconds: number, fps = 30) => {for (let i = 0; i < Math.round(seconds * fps); i++) f.step(1 / fps)}
const lonOf = (f: PlanetForces, x: number) => -180 + (x + .5) * 360 / f.width
const latOf = (f: PlanetForces, y: number) => 90 - (y + .5) * 180 / f.height
const cell = (f: PlanetForces, lon: number, lat: number) => {
  const x = ((Math.floor((lon + 180) / (360 / f.width)) % f.width) + f.width) % f.width
  return Math.min(f.height - 1, Math.max(0, Math.floor((90 - lat) / (180 / f.height)))) * f.width + x
}
const at = (f: PlanetForces, a: ArrayLike<number>, lon: number, lat: number) => a[cell(f, lon, lat)]
const finite = (f: PlanetForces) => [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake, f.water].every(a => a.every(Number.isFinite))
const areaOf = (f: PlanetForces, i: number) => Math.cos(latOf(f, Math.floor(i / f.width)) * Math.PI / 180)
/** Longitude of the leading crest along the equator, scanning from the east: the first local maximum above `floor`. */
function leading(f: PlanetForces, field: ArrayLike<number>, floor: number) {
  const W = f.width, y = f.height >> 1
  for (let x = W - 2; x > W / 2; x--) {
    const v = .5 * (field[y * W + x] + field[(y - 1) * W + x])
    const l = .5 * (field[y * W + x - 1] + field[(y - 1) * W + x - 1]), r = .5 * (field[y * W + x + 1] + field[(y - 1) * W + x + 1])
    // sub-cell position of the maximum from the parabola through the three samples
    if (v > floor && v >= l && v >= r) {const c = l - 2 * v + r; return lonOf(f, x) + (c < 0 ? .5 * (l - r) / c : 0) * 360 / W}
  }
  return NaN
}
/** Eastward speed of a pushed tsunami front between 1 and 4 animation seconds, degrees per animation second. */
function frontSpeed(options: PlanetForcesOptions) {
  const f = createPlanetForces(options)
  f.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 15, strength: 1, bearingDeg: 90})
  run(f, 1); const a = leading(f, f.wave, .3)
  run(f, 3); const b = leading(f, f.wave, .3)
  return (b - a) / 3
}
const DEG_PER_S = Math.sqrt(9.81 * 4000) * 5000 / 6371008.8 * 180 / Math.PI // 8.91

test('gravity follows the radius and the material, and an explicit value wins', () => {
  expect(createPlanetForces({width: 8, height: 4}).gravityMps2).toBe(9.81)
  expect(surfaceGravity('ocean', 6371008.8)).toBeCloseTo(9.81, 10)
  expect(surfaceGravity('ice', 2634100)).toBeCloseTo(1.43, 2)     // Ganymede
  expect(surfaceGravity('gas', 69911e3)).toBeCloseTo(25.9, 1)    // Jupiter, GM / R^2
  expect(surfaceGravity('star', 695700e3)).toBeCloseTo(274, 0)   // the Sun
  const moon = surfaceGravity('rock', 1737400), mars = surfaceGravity('rock', 3389500)
  expect(moon).toBeGreaterThan(1.5); expect(moon).toBeLessThan(1.9)
  expect(mars).toBeGreaterThan(3.5); expect(mars).toBeLessThan(4.1)
  const f = createPlanetForces({width: 8, height: 4, material: 'rock', radiusM: 3389500, tuning: {gravity: 3.721}})
  expect(f.gravityMps2).toBe(3.721)
  expect(f.material).toBe('rock')
  expect(() => createPlanetForces({width: 8, height: 4, material: 'lava' as never})).toThrow(RangeError)
})

test('fluid volume is conserved exactly through impacts, pushes, quakes, storms, flooding and erosion', () => {
  const W = 128, H = 64, e = new Float32Array(W * H).fill(-4000)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lon = -180 + (x + .5) * 360 / W, lat = 90 - (y + .5) * 180 / H
    if (Math.abs(lon) < 30 && Math.abs(lat) < 50) e[y * W + x] = 5 + 40 * Math.abs(lon) / 30 // a low coastal plain
  }
  const f = createPlanetForces({width: W, height: H, elevation: e})
  const v0 = f.fluidVolume()
  f.apply({kind: 'impact', lon: -50, lat: 10, radiusDeg: 6, strength: 1.5})
  f.apply({kind: 'tsunami', lon: 60, lat: -10, radiusDeg: 10, strength: 2, bearingDeg: 270})
  f.apply({kind: 'tsunami', lon: -100, lat: 30, radiusDeg: 8, strength: 1})
  f.apply({kind: 'quake', lon: 40, lat: 20, radiusDeg: 8, strength: 1, bearingDeg: 10})
  f.apply({kind: 'storm', lon: -60, lat: 18, radiusDeg: 8, strength: 1})
  f.apply({kind: 'volcano', lon: 120, lat: 0, radiusDeg: 3, strength: 1})
  f.apply({kind: 'erode', lon: 28, lat: 0, radiusDeg: 8, strength: 1})
  expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
  run(f, 10, 15)
  expect(finite(f)).toBe(true)
  expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
  // the push and the impact threw water onto the plain: some land cells are wet
  let flooded = 0
  for (let i = 0; i < e.length; i++) if (e[i] > 0 && f.water[i] > .01) flooded++
  expect(flooded).toBeGreaterThan(0)
})

test('waves run at sqrt(g h): a quarter of the depth or of the gravity halves the speed', () => {
  const deep = frontSpeed({width: 256, height: 128})
  const shallow = frontSpeed({width: 256, height: 128, tuning: {defaultDepthM: 1000, waveTimeScale: 5000}})
  const light = frontSpeed({width: 256, height: 128, tuning: {gravity: 9.81 / 4, waveTimeScale: 5000}})
  expect(deep / DEG_PER_S).toBeGreaterThan(.93); expect(deep / DEG_PER_S).toBeLessThan(1.07)
  expect(deep / shallow).toBeGreaterThan(1.8); expect(deep / shallow).toBeLessThan(2.2)
  expect(Math.abs(light - shallow)).toBeLessThan(.05 * shallow)
})

test('front speed converges toward sqrt(g h) as the grid is refined', () => {
  const errors = [64, 128, 256].map(W => Math.abs(frontSpeed({width: W, height: W / 2}) / DEG_PER_S - 1))
  // 64 x 32 resolves the front with 3 cells; the error falls as the grid is refined and is a few percent by 256 x 128
  expect(errors[0]).toBeLessThan(.15)
  expect(errors[1]).toBeLessThan(errors[0])
  expect(errors[2]).toBeLessThan(.05)
})

test('land walls off a wave, a submerged ridge slows and thins it, and a low plain floods while a cliff stays dry', () => {
  const W = 256, H = 128
  const world = (ridge: number, plain: number) => {
    const e = new Float32Array(W * H).fill(-4000)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const lon = -180 + (x + .5) * 360 / W
      if (lon > 20 && lon < 24) e[y * W + x] = ridge
      if (lon > 60 && lon < 90) e[y * W + x] = plain
    }
    return e
  }
  const beyond = (ridge: number) => {
    const f = createPlanetForces({width: W, height: H, elevation: world(ridge, 500)})
    f.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 15, strength: 1, bearingDeg: 90})
    run(f, 4)
    let far = 0
    for (let lon = 28; lon < 55; lon += 1) far = Math.max(far, Math.abs(at(f, f.wave, lon, 0)))
    return far
  }
  const open = beyond(-4000), submerged = beyond(-150), wall = beyond(500)
  expect(wall).toBe(0)
  expect(submerged).toBeGreaterThan(.02 * open); expect(submerged).toBeLessThan(.7 * open)
  // a plain 1 m above the sea floods where the wave comes ashore; a 500 m plateau stays dry
  const wet = (plain: number) => {
    const f = createPlanetForces({width: W, height: H, elevation: world(-4000, plain)})
    f.apply({kind: 'tsunami', lon: 30, lat: 0, radiusDeg: 20, strength: 3, bearingDeg: 90})
    let most = 0
    for (let k = 0; k < 8; k++) {
      run(f, .5)
      let n = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {const lon = lonOf(f, x); if (lon > 60 && lon < 90 && f.water[y * W + x] > .01) n++}
      most = Math.max(most, n)
    }
    return most
  }
  expect(wet(1)).toBeGreaterThan(5)
  expect(wet(500)).toBe(0)
})

test('a gas giant or a star has no crust: terrain never changes, impacts ring in the fluid layer at sqrt(g H)', () => {
  for (const [material, radiusM, depth] of [['gas', 69911e3, 8000], ['star', 695700e3, 3.3e6]] as const) {
    const f = createPlanetForces({width: 256, height: 128, material, radiusM})
    const v0 = f.fluidVolume()
    for (const kind of ['impact', 'rift', 'volcano', 'uplift', 'erode', 'quake'] as const)
      f.apply({kind, lon: kind === 'impact' ? 0 : 120, lat: kind === 'impact' ? 0 : 30, radiusDeg: 4, strength: 1, bearingDeg: 20})
    run(f, 1)
    const a = leading(f, f.wave, .001 * depth)
    run(f, 1)
    const b = leading(f, f.wave, .001 * depth)
    expect(f.heightDelta.every(v => v === 0)).toBe(true)
    expect(f.shake.every(v => v === 0)).toBe(true)
    expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
    // ring speed against sqrt(g H) on this body's clock (degrees per animation second)
    const scale = 5000 * (radiusM / 6371008.8) * Math.sqrt(9.81 * 4000) / Math.sqrt(f.gravityMps2 * depth)
    const expected = Math.sqrt(f.gravityMps2 * depth) * scale / radiusM * 180 / Math.PI
    expect((b - a) / expected).toBeGreaterThan(.75); expect((b - a) / expected).toBeLessThan(1.25)
    expect(finite(f)).toBe(true)
  }
})

test('airless and dry bodies: no storms or blasts without air, no waves without a liquid', () => {
  const ice = createPlanetForces({width: 128, height: 64, material: 'ice', radiusM: 1560800})
  expect(ice.apply({kind: 'storm', lon: 0, lat: 20, radiusDeg: 8, strength: 1})).toBe(true)
  expect(ice.storms()).toEqual([])
  ice.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 5, strength: 1})
  ice.apply({kind: 'tsunami', lon: 90, lat: 0, radiusDeg: 10, strength: 1, bearingDeg: 90})
  run(ice, 2)
  expect(ice.windEast.every(v => v === 0) && ice.windNorth.every(v => v === 0)).toBe(true)
  expect(ice.wave.every(v => v === 0) && ice.water.every(v => v === 0)).toBe(true)
  expect(Math.min(...ice.heightDelta)).toBeLessThan(0)
  // a dry rocky world with thin air keeps storms, but nothing feeds them: they only spin down
  const mars = createPlanetForces({width: 128, height: 64, material: 'rock', radiusM: 3389500, elevation: new Float32Array(128 * 64).fill(-2000)})
  mars.apply({kind: 'storm', lon: 0, lat: 20, radiusDeg: 8, strength: 1})
  const v0 = mars.storms()[0].windMs
  run(mars, 1)
  expect(mars.storms()[0].windMs).toBeLessThan(v0)
  expect(mars.water.every(v => v === 0)).toBe(true) // ground below the datum stays dry
})

test('crater depth follows gravity and material: deeper under weak gravity, capped by ice strength, rock conserved', () => {
  const depthOf = (material: 'rock' | 'ice', radiusM: number, gravity?: number, W = 1024) => {
    const f = createPlanetForces({width: W, height: W / 2, material, radiusM, elevation: new Float32Array(W * W / 2), tuning: gravity ? {gravity} : {}})
    f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 50e3 / radiusM * 180 / Math.PI, strength: 1}) // D = 100 km
    let deepest = 0, net = 0, moved = 0
    for (let i = 0; i < f.heightDelta.length; i++) {
      const v = f.heightDelta[i], a = areaOf(f, i)
      deepest = Math.min(deepest, v); net += v * a; moved += Math.abs(v) * a
    }
    return {depth: -deepest, balance: Math.abs(net) / moved}
  }
  const earth = depthOf('rock', 6371008.8), moon = depthOf('rock', 1737400)
  expect(earth.depth).toBeGreaterThan(1200); expect(earth.depth).toBeLessThan(2200)  // complex crater, Earth
  expect(moon.depth / earth.depth).toBeGreaterThan(2.5)                               // transition scales as 1 / g
  const ice = depthOf('ice', 1737400, 1.62), rock = depthOf('rock', 1737400, 1.62)
  expect(ice.depth).toBeLessThan(.5 * rock.depth)                                     // weak ice, low transition
  expect(ice.depth).toBeLessThanOrEqual(3e6 / (920 * 1.62) + 1)                      // relief limit of ice
  for (const r of [earth, moon, ice, rock]) expect(r.balance).toBeLessThan(1e-5)
  // and on a coarse grid the excavated rock still lands as ejecta
  expect(depthOf('rock', 1737400, undefined, 64).balance).toBeLessThan(1e-5)
})

test('seismic waves run at the material speed, from the fault toward its rupture, and die out', () => {
  const reachAt = (material: 'ocean' | 'ice', fps: number, seconds: number) => {
    const f = createPlanetForces({width: 256, height: 128, material, elevation: new Float32Array(256 * 128).fill(100)})
    f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 2, strength: 1})
    run(f, seconds, fps)
    // outermost cell along the equator where the ground moves faster than 2 % of the peak
    let peak = 0, reach = 0
    for (let x = 128; x < 256; x++) peak = Math.max(peak, f.shake[64 * 256 + x])
    for (let x = 128; x < 256; x++) if (f.shake[64 * 256 + x] > .02 * peak) reach = lonOf(f, x)
    return reach
  }
  // the front's advance between 0.3 s and 0.6 s, so the width of the source (at least half the reference wavelength,
  // see seismicSource.ts) does not count as distance travelled
  const front = (material: 'ocean' | 'ice', fps: number) => reachAt(material, fps, .6) - reachAt(material, fps, .3)
  const rock = front('ocean', 30), ice = front('ice', 30)
  expect(rock).toBeGreaterThan(.6 * 28 * .3); expect(rock).toBeLessThan(1.3 * 28 * .3) // 28 deg/s for 3.5 km/s
  expect(ice / rock).toBeGreaterThan(1700 / 3500 - .15); expect(ice / rock).toBeLessThan(1700 / 3500 + .2)
  expect(Math.abs(front('ocean', 10) - rock)).toBeLessThan(3)
  // directivity: a rupture running east sends stronger shaking east than west
  const f = createPlanetForces({width: 256, height: 128, elevation: new Float32Array(256 * 128).fill(100)})
  f.apply({kind: 'quake', lon: 0, lat: 0, radiusDeg: 15, strength: 1, bearingDeg: 90})
  let east = 0, west = 0
  for (let k = 0; k < 90; k++) {
    f.step(1 / 30)
    east = Math.max(east, at(f, f.shake, 35, 0)); west = Math.max(west, at(f, f.shake, -35, 0))
  }
  expect(east).toBeGreaterThan(1.3 * west)
  run(f, 120, 10)
  expect(f.shake.every(v => v === 0)).toBe(true)
}, 30000)

test('heat is never created by transport or cooling, water stops at boiling, hot ground cools fastest', () => {
  const budget = (f: PlanetForces) => {let s = 0; for (let i = 0; i < f.heat.length; i++) s += Math.max(0, f.heat[i]) * areaOf(f, i); return s}
  for (const options of [{material: 'gas' as const, radiusM: 69911e3}, {}]) {
    const f = createPlanetForces({width: 128, height: 64, ...options})
    f.apply({kind: 'heat', lon: 0, lat: 20, radiusDeg: 8, strength: 2})
    f.apply({kind: 'storm', lon: 5, lat: 22, radiusDeg: 10, strength: 1})
    f.apply({kind: 'tsunami', lon: -10, lat: 20, radiusDeg: 10, strength: 2, bearingDeg: 60})
    let last = budget(f)
    for (let k = 0; k < 60; k++) {f.step(1 / 15); const b = budget(f); expect(b).toBeLessThanOrEqual(last * (1 + 1e-6)); last = b}
  }
  const sea = createPlanetForces({width: 64, height: 32})
  sea.apply({kind: 'heat', lon: 0, lat: 0, radiusDeg: 10, strength: 4})
  expect(Math.max(...sea.heat) * sea.heatScaleK).toBeCloseTo(373.15 - 288, 3)
  // radiative cooling (T^4): in one step a cell at heat 1 loses a larger share than a cell at heat 0.1
  const land = createPlanetForces({width: 128, height: 64, elevation: new Float32Array(128 * 64).fill(100)})
  land.apply({kind: 'heat', lon: 0, lat: 0, radiusDeg: 10, strength: 1.25})
  land.apply({kind: 'heat', lon: 90, lat: 0, radiusDeg: 10, strength: .125})
  const hot = at(land, land.heat, 0, 0), warm = at(land, land.heat, 90, 0)
  land.step(1 / 30)
  expect(1 - at(land, land.heat, 0, 0) / hot).toBeGreaterThan(2 * (1 - at(land, land.heat, 90, 0) / warm))
})

test('a thermal low draws air in at the equator and turns it cyclonically with latitude', () => {
  // over dry ground (the sea surface would stop at boiling and give a flat-topped, weaker low)
  const f = createPlanetForces({width: 256, height: 128, elevation: new Float32Array(256 * 128).fill(100)})
  const still = createPlanetForces({width: 64, height: 32})
  run(still, 2)
  expect(still.windEast.every(v => v === 0) && still.windNorth.every(v => v === 0)).toBe(true) // nothing blows by itself
  f.apply({kind: 'heat', lon: 0, lat: 0, radiusDeg: 6, strength: 1})
  f.apply({kind: 'heat', lon: 90, lat: 40, radiusDeg: 6, strength: 1})
  f.step(1 / 30)
  // equator: almost straight inflow (the residual turn is the half-cell offset of the row from the low's centre)
  expect(at(f, f.windEast, -6, 0)).toBeGreaterThan(.5)
  expect(Math.abs(at(f, f.windNorth, -6, 0))).toBeLessThan(.35 * at(f, f.windEast, -6, 0))
  // 40 N: Coriolis turns it anticlockwise around the low, mostly along the isobars: north on its east side
  expect(at(f, f.windNorth, 96, 40)).toBeGreaterThan(.5)
  expect(at(f, f.windNorth, 84, 40)).toBeLessThan(-.5)
  expect(at(f, f.windNorth, 96, 40)).toBeGreaterThan(Math.abs(at(f, f.windEast, 96, 40)))
  let fastest = 0
  for (let i = 0; i < f.windEast.length; i++) fastest = Math.max(fastest, Math.hypot(f.windEast[i], f.windNorth[i]))
  expect(fastest).toBeLessThanOrEqual(40 + 1e-6) // tuning.thermalWindMs
})

test('a storm lowers the pressure under it and the sea rises there, without changing the volume', () => {
  const f = createPlanetForces({width: 128, height: 64})
  const v0 = f.fluidVolume()
  f.apply({kind: 'storm', lon: -40, lat: 20, radiusDeg: 8, strength: 1})
  run(f, 1)
  const st = f.storms()[0]
  // inverse barometer: dp = rho e v^2 / B ~ 4.5 kPa at 45 m/s, about 0.45 m of sea
  expect(at(f, f.wave, st.lon, st.lat)).toBeGreaterThan(.05)
  expect(at(f, f.wave, st.lon, st.lat)).toBeLessThan(2)
  expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
})

test('a pushed front adds no water and travels only along its bearing', () => {
  const f = createPlanetForces({width: 256, height: 128})
  const v0 = f.fluidVolume()
  f.apply({kind: 'tsunami', lon: 0, lat: -10, radiusDeg: 15, strength: 1, bearingDeg: 0})
  expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
  run(f, 3)
  let north = 0, south = 0
  for (let lat = 2; lat < 30; lat++) north = Math.max(north, Math.abs(at(f, f.wave, 0, -10 + lat))), south = Math.max(south, Math.abs(at(f, f.wave, 0, -10 - lat)))
  expect(north).toBeGreaterThan(4 * south)
})

test('poles: events on and across a pole stay finite and conserve the fluid', () => {
  const f = createPlanetForces({width: 128, height: 64})
  const v0 = f.fluidVolume()
  f.apply({kind: 'impact', lon: 0, lat: 90, radiusDeg: 6, strength: 1})
  f.apply({kind: 'tsunami', lon: 30, lat: 78, radiusDeg: 8, strength: 2, bearingDeg: 0})
  f.apply({kind: 'quake', lon: 0, lat: -88, radiusDeg: 10, strength: 1, bearingDeg: 45})
  f.apply({kind: 'heat', lon: 0, lat: -90, radiusDeg: 10, strength: 1})
  run(f, 6, 15)
  expect(finite(f)).toBe(true)
  expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
  // the push from 78 N crosses the pole and arrives on the far side
  let far = 0
  for (let lon = -170; lon < -120; lon += 5) far = Math.max(far, Math.abs(at(f, f.wave, lon, 75)))
  expect(far).toBeGreaterThan(.01)
})

test('coarse grids and long frames stay stable, bounded and conservative', () => {
  for (const [W, H] of [[16, 8], [32, 16]]) {
    const f = createPlanetForces({width: W, height: H, elevation: Float32Array.from({length: W * H}, (_, i) => (i * 7919 % 13) > 8 ? 300 : -3000)})
    const v0 = f.fluidVolume()
    let seed = 11
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const kinds = ['impact', 'rift', 'tsunami', 'storm', 'volcano', 'uplift', 'erode', 'cool', 'heat', 'quake'] as const
    for (let i = 0; i < 60; i++) {
      f.apply({kind: kinds[i % 10], lon: rnd() * 360 - 180, lat: rnd() * 180 - 90, radiusDeg: 2 + rnd() * 40, strength: rnd() * 3, bearingDeg: rnd() * 360})
      f.step(.25)
    }
    run(f, 20, 4)
    expect(finite(f)).toBe(true)
    expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-9)
    expect(f.heat.every(v => v <= 1 && v >= -1)).toBe(true)
    expect(f.shake.every(v => v <= 1 && v >= 0)).toBe(true)
  }
})
