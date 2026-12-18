import {expect, test} from 'bun:test'
import {createPlanetForces, type PlanetForces} from '../../src/simulation/planetForces'

const W = 256, H = 128
const at = (f: PlanetForces, a: Float32Array, lon: number, lat: number) => {
  const x = Math.floor((lon + 180) / (360 / f.width)), y = Math.floor((90 - lat) / (180 / f.height))
  return a[Math.min(f.height - 1, y) * f.width + ((x % f.width) + f.width) % f.width]
}
const finite = (f: PlanetForces) => [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake].every(a => a.every(Number.isFinite))
const run = (f: PlanetForces, seconds: number, fps = 30) => {for (let i = 0; i < Math.round(seconds * fps); i++) f.step(1 / fps)}
/** A continent of 600 m between longitudes -30 and 30 in a 4 km deep ocean. */
function continent(w = W, h = H) {
  const e = new Float32Array(w * h).fill(-4000)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lon = -180 + (x + .5) * 360 / w, lat = 90 - (y + .5) * 180 / h
    if (Math.abs(lon) < 30 && Math.abs(lat) < 50) e[y * w + x] = 600
  }
  return e
}

test('array references stay fixed and the source elevation is never written', () => {
  const elevation = continent(), copy = elevation.slice()
  const f = createPlanetForces({width: W, height: H, elevation})
  const refs = [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake]
  for (const kind of ['impact', 'rift', 'tsunami', 'storm', 'volcano', 'uplift', 'erode', 'cool', 'heat', 'quake'] as const)
    expect(f.apply({kind, lon: kind === 'tsunami' ? -60 : 0, lat: 10, radiusDeg: 5, strength: 1, bearingDeg: 30})).toBe(true)
  run(f, 2)
  f.reset()
  expect([f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake]).toEqual(refs)
  expect(refs.every((a, i) => a === [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake][i])).toBe(true)
  expect(elevation).toEqual(copy)
  expect(refs.every(a => a.every(v => v === 0))).toBe(true)
  expect(f.storms()).toEqual([])
})

test('a land impact digs a bowl with a raised rim, heats the floor and sends a seismic ring', () => {
  const f = createPlanetForces({width: W, height: H, elevation: continent()})
  f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 8, strength: 1})
  expect(at(f, f.heightDelta, 0, 0)).toBeLessThan(-1500)
  expect(at(f, f.heightDelta, 8, 0)).toBeGreaterThan(300)  // rim at one radius
  expect(at(f, f.heightDelta, 25, 0)).toBeLessThan(at(f, f.heightDelta, 8, 0))
  expect(at(f, f.heat, 0, 0)).toBeGreaterThan(.9)
  expect(Math.hypot(at(f, f.windEast, 12, 0), at(f, f.windNorth, 12, 0))).toBe(0) // the blast is applied on the next step
  f.step(1 / 30)
  expect(at(f, f.windEast, 12, 0)).toBeGreaterThan(5) // outward blast
  run(f, 1)
  expect(Math.max(...f.shake)).toBeGreaterThan(.1)
  expect(at(f, f.wave, 0, 0)).toBe(0) // dry ground carries no water wave
})

test('an ocean impact excavates the floor only when the water is shallow next to the crater, and launches a ring', () => {
  // Gault and Sonett: a 4 km ocean barely shields an 890 km crater, but it keeps a 30 km one off the floor
  const f = createPlanetForces({width: W, height: H}), land = createPlanetForces({width: W, height: H, elevation: new Float32Array(W * H).fill(10)})
  f.apply({kind: 'impact', lon: -120, lat: 0, radiusDeg: 4, strength: 1})
  land.apply({kind: 'impact', lon: -120, lat: 0, radiusDeg: 4, strength: 1})
  expect(at(f, f.heightDelta, -120, 0)).toBeCloseTo(at(land, land.heightDelta, -120, 0), -2)
  const small = createPlanetForces({width: 2048, height: 1024})
  small.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: .135, strength: 1})
  let deepest = 0
  for (const v of small.heightDelta) deepest = Math.min(deepest, v)
  expect(deepest).toBeGreaterThan(-.05 * 3000)
  run(f, 4)
  const ring = Math.max(...Array.from({length: 40}, (_, k) => Math.abs(at(f, f.wave, -120 + 20 + k, 0))))
  expect(ring).toBeGreaterThan(.2)
})

test('a tsunami front travels at a steady speed independent of frame rate', () => {
  const front = (fps: number, seconds: number) => {
    const f = createPlanetForces({width: W, height: H})
    f.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 15, strength: 1, bearingDeg: 90})
    run(f, seconds, fps)
    // the leading crest: the first local maximum above 0.5 m met from the east (a 2-D front grows a trailing
    // trough and crest as it spreads, so the global maximum can switch to the trailing one)
    const y = H / 2
    let best = 0, lon = 0
    for (let x = W - 2; x > W / 2; x--) {
      const v = f.wave[y * W + x]
      if (v > .5 && v >= f.wave[y * W + x - 1] && v >= f.wave[y * W + x + 1]) {best = v; lon = -180 + (x + .5) * 360 / W; break}
    }
    return {lon, best, f}
  }
  const a = front(30, 5), b = front(15, 5), c = front(60, 5), d = front(30, 10)
  // 4 km deep: 198 m/s * 5000 s/s = 8.9 degrees per animation second
  expect(a.lon).toBeGreaterThan(35); expect(a.lon).toBeLessThan(55)
  expect(Math.abs(a.lon - b.lon)).toBeLessThan(3); expect(Math.abs(a.lon - c.lon)).toBeLessThan(3)
  expect(Math.abs(d.lon - 2 * a.lon)).toBeLessThan(8)
  // directed: far more energy ahead (east) than behind
  const ahead = at(a.f, a.f.wave, a.lon, 0), behind = Math.abs(at(a.f, a.f.wave, -a.lon, 0))
  expect(behind).toBeLessThan(.2 * ahead)
})

test('the antimeridian is seamless: an event at 180 is the event at 0 rolled by half a turn', () => {
  const f = createPlanetForces({width: W, height: H}), g = createPlanetForces({width: W, height: H})
  for (const [k, kind] of (['impact', 'storm', 'rift', 'heat'] as const).entries()) {
    f.apply({kind, lon: 0, lat: 20 - 15 * k, radiusDeg: 6, strength: 1, bearingDeg: 60})
    g.apply({kind, lon: 180, lat: 20 - 15 * k, radiusDeg: 6, strength: 1, bearingDeg: 60})
  }
  run(f, 2); run(g, 2)
  let worst = 0
  for (const name of ['heightDelta', 'wave', 'windEast', 'windNorth', 'heat'] as const) {
    let scale = 0
    for (const v of f[name]) scale = Math.max(scale, Math.abs(v))
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
      worst = Math.max(worst, Math.abs(f[name][y * W + x] - g[name][y * W + (x + W / 2) % W]) / (scale || 1))
  }
  // storms drift by whole degrees, so a few float rounding differences remain
  expect(worst).toBeLessThan(2e-3)
  // and a crater straddling the seam is symmetric across it
  const h = createPlanetForces({width: W, height: H})
  h.apply({kind: 'impact', lon: 180, lat: 0, radiusDeg: 5, strength: 1})
  expect(at(h, h.heightDelta, 177, 0)).toBeCloseTo(at(h, h.heightDelta, -177.1, 0), 0)
})

test('poles stay finite and bounded under repeated polar events', () => {
  const f = createPlanetForces({width: W, height: H})
  for (let k = 0; k < 6; k++) {
    f.apply({kind: 'impact', lon: k * 60, lat: 89.9, radiusDeg: 10, strength: 2})
    f.apply({kind: 'storm', lon: k * 60, lat: -88, radiusDeg: 12, strength: 2, spin: 1})
    f.apply({kind: 'tsunami', lon: 0, lat: 90, radiusDeg: 20, strength: 2})
    run(f, .5)
  }
  // stacked craters wall off a deep polar basin; its water sloshes but must lose energy, never gain it, and the
  // fluid volume is exactly what it was (the surface there lies far below sea level, so `wave` is not bounded by 120)
  const volume = f.fluidVolume()
  const motion = () => {const before = f.wave.slice(); f.step(1 / 30); let p = 0; for (let i = 0; i < before.length; i++) p = Math.max(p, Math.abs(f.wave[i] - before[i])); return p}
  run(f, 5)
  const early = motion()
  expect(finite(f)).toBe(true)
  run(f, 40, 10)
  expect(finite(f)).toBe(true)
  expect(motion()).toBeLessThan(.25 * early)
  expect(Math.abs(f.fluidVolume() - volume) / volume).toBeLessThan(1e-9)
}, 30000)

test('long random sessions decay to rest without non-finite values', () => {
  const f = createPlanetForces({width: 128, height: 64, elevation: continent(128, 64)})
  let seed = 7
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const kinds = ['impact', 'rift', 'tsunami', 'storm', 'volcano', 'uplift', 'erode', 'cool', 'heat', 'quake'] as const
  for (let i = 0; i < 300; i++) {
    f.apply({kind: kinds[i % kinds.length], lon: rnd() * 400 - 200, lat: rnd() * 180 - 90, radiusDeg: rnd() * 30, strength: rnd() * 2, bearingDeg: rnd() * 720 - 360, spin: rnd() < .5 ? -1 : 1})
    f.step(rnd() * .1)
  }
  expect(finite(f)).toBe(true)
  run(f, 120, 10)
  expect(finite(f)).toBe(true)
  // at rest: the surface no longer moves (crater lakes keep their own level, so |wave| is not 0 there), dry land
  // has cooled back, the ground is still and the storms have died; only a warm sea-surface anomaly lingers (its
  // mixed layer cools over weeks: thousands of animation seconds)
  const before = f.wave.slice()
  f.step(.1)
  let rate = 0, wind = 0, landHeat = 0, seaHeat = 0
  for (let i = 0; i < f.wave.length; i++) {
    rate = Math.max(rate, Math.abs(f.wave[i] - before[i])); wind = Math.max(wind, Math.hypot(f.windEast[i], f.windNorth[i]))
    if (f.water[i] > .01) seaHeat = Math.max(seaHeat, Math.abs(f.heat[i])); else landHeat = Math.max(landHeat, Math.abs(f.heat[i]))
  }
  expect(rate).toBeLessThan(1)
  expect(landHeat * f.heatScaleK).toBeLessThan(2) // dry ground within 2 K of normal (radiative tail)
  expect(seaHeat * f.heatScaleK).toBeLessThan(85) // never above boiling
  expect(Math.max(...f.shake)).toBe(0)
  expect(wind).toBeLessThan(20)
}, 30000)

test('non-finite input is rejected and does not pollute any field', () => {
  const elevation = continent()
  elevation[5] = NaN; elevation[6] = Infinity; elevation[7] = -Infinity
  const f = createPlanetForces({width: W, height: H, elevation})
  expect(f.sample(-180 + 5.5 * 360 / W, 90 - 180 / H / 2)!.elevationM).toBe(0)
  for (const bad of [NaN, Infinity]) {
    expect(f.apply({kind: 'impact', lon: bad, lat: 0, radiusDeg: 5, strength: 1})).toBe(false)
    expect(f.apply({kind: 'impact', lon: 0, lat: bad, radiusDeg: 5, strength: 1})).toBe(false)
    expect(f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: bad, strength: 1})).toBe(false)
    expect(f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 5, strength: bad})).toBe(false)
    expect(f.apply({kind: 'rift', lon: 0, lat: 0, radiusDeg: 5, strength: 1, bearingDeg: bad})).toBe(false)
    f.step(bad)
  }
  expect(f.apply({kind: 'meteor' as never, lon: 0, lat: 0, radiusDeg: 5, strength: 1})).toBe(false)
  expect(f.apply({kind: 'impact', lon: 0, lat: 0, radiusDeg: 5, strength: -1})).toBe(true) // clamped to zero: no effect
  f.step(-1); f.step(0)
  expect(f.heightDelta.every(v => v === 0) && f.wave.every(v => v === 0)).toBe(true)
  expect(f.sample(NaN, 0)).toBeNull()
  expect(() => createPlanetForces({width: W, height: H, elevation: new Float32Array(3)})).toThrow(RangeError)
  expect(() => createPlanetForces({width: W, height: H, radiusM: 0})).toThrow(RangeError)
  // out-of-range coordinates wrap and clamp
  expect(f.apply({kind: 'heat', lon: 540, lat: 120, radiusDeg: 500, strength: 99})).toBe(true)
  run(f, 1)
  expect(finite(f)).toBe(true)
  expect(Math.max(...f.heat)).toBeLessThanOrEqual(1)
})

test('a rift across a continent opens a channel that a tsunami passes through', () => {
  const pass = (cut: boolean) => {
    const f = createPlanetForces({width: W, height: H, elevation: continent()})
    if (cut) f.apply({kind: 'rift', lon: 0, lat: 0, radiusDeg: 40, strength: 1.5, bearingDeg: 90})
    f.apply({kind: 'tsunami', lon: -45, lat: 0, radiusDeg: 6, strength: 2, bearingDeg: 90})
    run(f, 8)
    let far = 0
    for (let lat = -3; lat <= 3; lat += 1) for (let lon = 35; lon <= 60; lon += 1) far = Math.max(far, Math.abs(at(f, f.wave, lon, lat)))
    return {far, f}
  }
  const open = pass(true), closed = pass(false)
  expect(open.f.sample(0, 0)!.ocean).toBe(true)
  expect(open.f.sample(0, 10)!.ocean).toBe(false)
  expect(open.far).toBeGreaterThan(5 * closed.far + .01)
})

test('a storm turns counter-clockwise in the north, clockwise in the south, drifts and dies over land', () => {
  const f = createPlanetForces({width: W, height: H, elevation: continent()})
  f.apply({kind: 'storm', lon: -90, lat: 20, radiusDeg: 8, strength: 1})
  f.apply({kind: 'storm', lon: 90, lat: -20, radiusDeg: 8, strength: 1})
  f.step(1 / 30)
  expect(at(f, f.windNorth, -86, 20)).toBeGreaterThan(10)  // east of a northern cyclone: wind toward north
  expect(at(f, f.windNorth, 94, -20)).toBeLessThan(-10)    // east of a southern cyclone: toward south
  const peak = Math.max(...Array.from({length: f.wave.length}, (_, i) => Math.hypot(f.windEast[i], f.windNorth[i])))
  expect(peak).toBeGreaterThan(35); expect(peak).toBeLessThan(50)
  expect(f.sample(-90, 20)!.wave).toBeGreaterThanOrEqual(0)
  const start = f.storms()[0]
  run(f, 2)
  const moved = f.storms()[0]
  expect(Math.hypot(moved.lon - start.lon, moved.lat - start.lat)).toBeGreaterThan(2)
  // stirring the same storm strengthens it instead of adding another
  f.apply({kind: 'storm', lon: moved.lon, lat: moved.lat, radiusDeg: 8, strength: 1})
  expect(f.storms().length).toBe(2)
  expect(f.storms()[0].windMs).toBeGreaterThan(moved.windMs)
  // a storm put on land decays within a few seconds
  const g = createPlanetForces({width: W, height: H, elevation: continent()})
  g.apply({kind: 'storm', lon: 0, lat: 20, radiusDeg: 6, strength: 1})
  run(g, 8)
  expect(g.storms().length).toBe(0)
})

test('warm water draws inflow and feeds a storm; cooling the sea starves it', () => {
  const scene = (cooled: boolean) => {
    const f = createPlanetForces({width: W, height: H})
    f.apply({kind: 'heat', lon: 0, lat: 15, radiusDeg: 6, strength: 1})
    f.step(1 / 30)
    expect(at(f, f.windEast, -8, 15)).toBeGreaterThan(.5) // west of the hot spot, inflow blows east
    f.apply({kind: 'storm', lon: 0, lat: 15, radiusDeg: 10, strength: 1})
    run(f, .5)
    expect(f.storms()[0].windMs).toBeGreaterThan(45) // warm water feeds it
    const fed = f.storms()[0].windMs
    if (cooled) {
      f.apply({kind: 'cool', lon: f.storms()[0].lon, lat: f.storms()[0].lat, radiusDeg: 10, strength: 1})
      expect(at(f, f.heat, 0, 15)).toBeLessThan(.05)
      // the storm loses its fuel, and spins down over its own time scale rather than at once
      expect(f.storms()[0].windMs).toBeCloseTo(fed, 6)
    }
    run(f, 3)
    return f.storms()[0].windMs
  }
  const warm = scene(false), cool = scene(true)
  expect(warm).toBeGreaterThan(60)
  expect(cool).toBeLessThan(.6 * warm)
})

test('volcano builds a hot cone that keeps growing; uplift, erode and quake shape terrain', () => {
  const f = createPlanetForces({width: W, height: H, elevation: continent()})
  f.apply({kind: 'volcano', lon: 10, lat: 10, radiusDeg: 4, strength: 1})
  const first = at(f, f.heightDelta, 10, 10)
  run(f, 3)
  expect(at(f, f.heightDelta, 11.5, 10)).toBeGreaterThan(0)
  expect(at(f, f.heat, 10, 10)).toBeGreaterThan(.5) // the vent keeps the summit hot after 3 s
  expect(at(f, f.heightDelta, 12, 10)).toBeGreaterThan(0)
  expect(first).toBeLessThan(at(f, f.heightDelta, 11.5, 10) + 2500)
  f.apply({kind: 'uplift', lon: -10, lat: -20, radiusDeg: 8, strength: 1, bearingDeg: 0})
  expect(at(f, f.heightDelta, -10, -16)).toBeGreaterThan(700)  // along the ridge
  expect(at(f, f.heightDelta, -18, -20)).toBeLessThan(100)     // across it
  const before = at(f, f.heightDelta, -10, -20)
  f.apply({kind: 'erode', lon: -10, lat: -20, radiusDeg: 8, strength: 1})
  expect(at(f, f.heightDelta, -10, -20)).toBeLessThan(before)
  const ocean = createPlanetForces({width: W, height: H})
  ocean.apply({kind: 'quake', lon: 100, lat: 0, radiusDeg: 10, strength: 1, bearingDeg: 0})
  // a 2 220 km rupture slips 3e-5 L = 67 m: the hanging wall (west, left of a northward strike) rises up to 0.4 of
  // the slip and the footwall sinks up to 0.2 of it
  const row = Array.from({length: 40}, (_, k) => at(ocean, ocean.heightDelta, 90 + k * .5, 0))
  expect(Math.max(...row)).toBeGreaterThan(.3 * 67); expect(Math.max(...row)).toBeLessThan(.45 * 67)
  expect(Math.min(...row)).toBeLessThan(-.12 * 67); expect(Math.min(...row)).toBeGreaterThan(-.25 * 67)
  expect(at(ocean, ocean.heightDelta, 97, 0)).toBeGreaterThan(0); expect(at(ocean, ocean.heightDelta, 103, 0)).toBeLessThan(0)
  expect(Math.max(...ocean.wave)).toBeCloseTo(Math.max(...row), 0)   // the sea rides up with its floor (volume kept)
})

test('revisions move only with changes and sample reads bilinear values', () => {
  const f = createPlanetForces({width: W, height: H})
  const r0 = {...f.revision}
  f.step(1 / 30)
  expect(f.revision.terrain).toBe(r0.terrain)
  expect(f.active).toBe(false)
  f.apply({kind: 'uplift', lon: 0, lat: 0, radiusDeg: 5, strength: 1})
  expect(f.revision.terrain).toBeGreaterThan(r0.terrain)
  const s = f.sample(0, 0)!
  expect(s.heightDelta).toBeGreaterThan(1000)
  expect(s.elevationM).toBeCloseTo(-4000 + s.heightDelta, 3)
})
