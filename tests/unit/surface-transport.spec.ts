import {expect, test} from 'bun:test'
import {EARTH_RADIUS_M} from '../../src/core/physicalConstants'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {
  createAdvectedForces, createSurfaceTransport, SURFACE_TRANSPORT_TUNING, surfaceTransportOf, surfaceTransportOrigin,
  type SurfaceTransport, type SurfaceTransportEngine, type SurfaceTransportOptions,
} from '../../src/simulation/surfaceTransport'

const RAD = Math.PI / 180
const R = EARTH_RADIUS_M
const AIR = SURFACE_TRANSPORT_TUNING.timeScale
type V3 = [number, number, number]

const lonOf = (x: number, w: number) => -180 + (x + .5) * 360 / w
const latOf = (y: number, h: number) => 90 - (y + .5) * 180 / h
const unit = (lon: number, lat: number): V3 => {const l = lon * RAD, p = lat * RAD; return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)]}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const angle = (a: V3, b: V3) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b))
const rotate = (p: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a), s = Math.sin(a), d = dot(k, p), x = cross(k, p)
  return [p[0] * c + x[0] * s + k[0] * d * (1 - c), p[1] * c + x[1] * s + k[1] * d * (1 - c), p[2] * c + x[2] * s + k[2] * d * (1 - c)]
}
const origin = (t: Pick<SurfaceTransport, 'width' | 'height' | 'east' | 'north'>, x: number, y: number) => {const o = surfaceTransportOrigin(t, x, y); return unit(o.lon, o.lat)}
const engine = (width: number, height: number, extra: Partial<SurfaceTransportOptions> = {}) =>
  createSurfaceTransport({width, height, maxFrameSeconds: 100, ...extra})
/** Engine without any mixing or limit: pure advection. */
const pure = (width: number, height: number, extra: Partial<SurfaceTransportOptions> = {}) =>
  engine(width, height, {mixTimeS: Infinity, maxStrain: Infinity, maxDisplacementRad: 2, ...extra})
const uniform = (n: number, east: number, north = 0) => [new Float32Array(n).fill(east), new Float32Array(n).fill(north)] as const
/** East and north components of the wind of a solid-body rotation by `omega` rad per model second about `axis`. */
function rotationWind(w: number, h: number, axis: V3, omega: number) {
  const u = new Float32Array(w * h), v = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lon = lonOf(x, w), lat = latOf(y, h), p = unit(lon, lat), l = lon * RAD, f = lat * RAD
    const vel = cross([axis[0] * omega, axis[1] * omega, axis[2] * omega], p)
    const east: V3 = [-Math.sin(l), Math.cos(l), 0], north: V3 = [-Math.sin(f) * Math.cos(l), -Math.sin(f) * Math.sin(l), Math.cos(f)]
    u[y * w + x] = R * dot(vel, east); v[y * w + x] = R * dot(vel, north)
  }
  return [u, v] as const
}
const finite = (t: SurfaceTransport) => [t.east, t.north].every(a => a.every(Number.isFinite))

test('constant wind moves the pattern by speed x time / radius, east wind giving a negative east displacement', () => {
  const w = 256, h = 128, [u, v] = uniform(w * h, 20)
  const t = pure(w, h)
  for (let k = 0; k < 4; k++) t.advance(u, v, .25)
  const a = 20 * AIR / R
  for (const y of [h / 2 - 1, h / 2]) expect(t.east[y * w + 100]).toBeCloseTo(-a, 4)
  expect(Math.abs(t.north[(h / 2) * w + 100])).toBeLessThan(2e-4) // the chord of a parallel leans toward the nearer pole
  // westward, northward and southward winds mirror it
  const west = pure(w, h), [uw, vw] = uniform(w * h, -20)
  for (let k = 0; k < 4; k++) west.advance(uw, vw, .25)
  expect(west.east[(h / 2) * w + 100]).toBeCloseTo(a, 5)
  const north = pure(w, h), [un, vn] = uniform(w * h, 0, 20)
  for (let k = 0; k < 4; k++) north.advance(un, vn, .25)
  expect(north.north[(h / 2) * w + 100]).toBeCloseTo(-a, 5)
  expect(Math.abs(north.east[(h / 2) * w + 100])).toBeLessThan(1e-6)
  const south = pure(w, h), [us, vs] = uniform(w * h, 0, -20)
  south.advance(us, vs, 1)
  expect(south.north[(h / 2) * w + 100]).toBeCloseTo(a, 5)
})

test('an east wind of constant speed carries the pattern along its own parallel by the longitude u t / (R cos lat)', () => {
  const w = 256, h = 128, [u, v] = uniform(w * h, 10)
  const t = pure(w, h)
  for (let k = 0; k < 8; k++) t.advance(u, v, .25)
  const a = 10 * AIR * 2 / R
  for (const lat of [0, 30, 60, -45]) {
    const y = Math.floor((90 - lat) / (180 / h)), x = 40
    const o = surfaceTransportOrigin(t, x, y), here = {lon: lonOf(x, w), lat: latOf(y, h)}
    expect(Math.abs(o.lat - here.lat)).toBeLessThan(.02)
    expect(Math.abs(o.lon - (here.lon - a / Math.cos(here.lat * RAD) / RAD))).toBeLessThan(.03)
  }
})

test('solid-body rotation about any axis, across the antimeridian and over both poles, matches the exact rotation', () => {
  const w = 256, h = 128
  for (const axis of [unit(0, 90), unit(30, 60), unit(179, 0), unit(-100, -20)]) {
    const omega = .4 / AIR // rad per model second: .4 rad per animation second
    const [u, v] = rotationWind(w, h, axis, omega)
    const t = pure(w, h)
    for (let k = 0; k < 8; k++) t.advance(u, v, .25)
    const alpha = omega * AIR * 2
    let max = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) max = Math.max(max, angle(rotate(unit(lonOf(x, w), latOf(y, h)), axis, -alpha), origin(t, x, y)))
    // less than a twentieth of a cell after .8 rad (a cell is .0245 rad); the exact displacement is 0 .. .8 rad
    expect(max).toBeLessThan(.0245 / 20)
    expect(finite(t)).toBe(true)
  }
})

test('refining the substeps converges toward the exact flow', () => {
  const w = 256, h = 128, axis = unit(30, 60), omega = .4 / AIR, [u, v] = rotationWind(w, h, axis, omega)
  const errors = [3, 1.5, .75, .375].map(maxArcCells => {
    const t = pure(w, h, {maxArcCells, maxSubsteps: 1024})
    for (let k = 0; k < 8; k++) t.advance(u, v, .25)
    let sum = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum += angle(rotate(unit(lonOf(x, w), latOf(y, h)), axis, -omega * AIR * 2), origin(t, x, y))
    return sum / (w * h)
  })
  for (let i = 1; i < errors.length; i++) expect(errors[i]).toBeLessThan(errors[i - 1])
  expect(errors[3]).toBeLessThan(errors[0] / 4)
})

test('splitting a frame into more steps converges to the analytic mixing law', () => {
  // uniform east wind and background mixing: d(disp)/dt = -a - disp / tau, disp(t) = -a tau (1 - exp(-t / tau))
  const w = 128, h = 64, speed = 12, tau = 4, total = 3, a = speed * AIR / R
  const exact = -a * tau * (1 - Math.exp(-total / tau)), [u, v] = uniform(w * h, speed)
  const errors = [1, 2, 4, 8, 16].map(frames => {
    const t = engine(w, h, {mixTimeS: tau, maxStrain: Infinity, maxDisplacementRad: 2})
    for (let k = 0; k < frames; k++) t.advance(u, v, total / frames)
    return Math.abs(t.east[(h / 2) * w + 50] - exact)
  })
  for (let i = 1; i < errors.length; i++) expect(errors[i]).toBeLessThan(errors[i - 1])
  expect(errors[2] / errors[3]).toBeGreaterThan(1.6) // first order in the frame length
  expect(errors[4]).toBeLessThan(.035 * Math.abs(exact))
})

test('the pattern is continuous across the 360 degree seam and from pole to pole', () => {
  const w = 256, h = 128
  const axis = unit(179, 10), omega = .3 / AIR, [u, v] = rotationWind(w, h, axis, omega)
  const t = engine(w, h)
  for (let k = 0; k < 12; k++) t.advance(u, v, .25)
  expect(finite(t)).toBe(true)
  // uniform wind: the same displacement in every column, seam included
  const [ue, ve] = uniform(w * h, 15, 3), s = engine(w, h)
  for (let k = 0; k < 12; k++) s.advance(ue, ve, .25)
  const row = (h / 2 + 7) * w
  const rowValues = Array.from({length: w}, (_, x) => s.east[row + x])
  expect(Math.max(...rowValues) - Math.min(...rowValues)).toBeLessThan(1e-4)
  // the origin map is continuous over the seam: the step from the last column to the first is as small as any other
  let across = 0, worst = 0
  for (let y = 4; y < h - 4; y++) {
    for (let x = 0; x < w; x++) {
      const step = angle(origin(t, x, y), origin(t, (x + 1) % w, y))
      if (x === w - 1) across = Math.max(across, step); else worst = Math.max(worst, step)
    }
  }
  expect(across).toBeLessThanOrEqual(worst * 1.05 + 1e-9)
  // next to the poles, cells 180 degrees of longitude apart are half a cell apart on the sphere, and so are their origins
  for (const y of [0, h - 1]) for (let x = 0; x < w; x += 9)
    expect(angle(origin(t, x, y), origin(t, (x + w / 2) % w, y))).toBeLessThan(.15)
})

test('a vortex at the pole carries every parallel round the axis by its own angle, with no seam or pole artefact', () => {
  const w = 256, h = 128, u = new Float32Array(w * h), v = new Float32Array(w * h), pole = unit(0, 90)
  // differential rotation about the pole, fastest at 25 degrees from it: counter-clockwise seen from above the north pole
  for (let y = 0; y < h; y++) {
    const co = (90 - latOf(y, h)) * RAD
    if (co < 1.2) for (let x = 0; x < w; x++) u[y * w + x] = 80 * Math.sin(co * Math.PI / 2.4) ** .5 * Math.cos(co * Math.PI / 2.4)
  }
  const t = pure(w, h)
  for (let k = 0; k < 12; k++) t.advance(u, v, .25)
  let max = 0, turned = 0
  for (let y = 0; y < h; y++) {
    const co = (90 - latOf(y, h)) * RAD, alpha = u[y * w] * AIR * 3 / (R * Math.sin(co))
    if (alpha > 3) turned++
    for (let x = 0; x < w; x += 5) max = Math.max(max, angle(rotate(unit(lonOf(x, w), latOf(y, h)), pole, -alpha), origin(t, x, y)))
    if (u[y * w] > 1 && alpha < 1.5) expect(t.east[y * w + 7]).toBeLessThan(0)
  }
  expect(turned).toBeGreaterThan(2) // some parallels turned more than a half circle: the winding is not wrapped back
  expect(max).toBeLessThan(.0245 / 4) // strongly sheared, windings beyond a half turn: a quarter of a cell at worst
  expect(finite(t)).toBe(true)
})

test('storm winds wind the pattern up in the sense of the vortex, in both hemispheres and across the seam', () => {
  const w = 256, h = 128
  for (const {lon, lat, spin} of [{lon: 20, lat: 25, spin: 1}, {lon: 179, lat: -30, spin: -1}, {lon: -179, lat: 70, spin: 1}, {lon: 10, lat: 87, spin: -1}]) {
    const f = createAdvectedForces({width: w, height: h})
    f.apply({kind: 'storm', lon, lat, radiusDeg: 14, strength: 1, spin})
    for (let k = 0; k < 4; k++) f.step(.25)
    const t = f.transport, centre = unit(lon, lat)
    let opposed = 0, strong = 0, rotating = 0
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, speed = Math.hypot(f.windEast[i], f.windNorth[i])
      if (speed < 10) continue
      strong++
      // the displacement points upstream, against the wind in the cell's own frame
      if (t.east[i] * f.windEast[i] + t.north[i] * f.windNorth[i] < 0) opposed++
      // and the origin lies behind the cell around the vortex: opposite to the spin
      const p = unit(lonOf(x, w), latOf(y, h)), o = origin(t, x, y)
      if (dot(cross(p, o), centre) * spin < 0) rotating++
    }
    expect(strong).toBeGreaterThan(200)
    expect(opposed / strong).toBeGreaterThan(.98)
    expect(rotating / strong).toBeGreaterThan(.95)
    expect(finite(t)).toBe(true)
  }
})

test('calm wind accumulates nothing and never republishes; reset zeroes and keeps the arrays', () => {
  const w = 128, h = 64
  const t = engine(w, h)
  const [z1, z2] = uniform(w * h, 0), [tiny1, tiny2] = uniform(w * h, 5e-4, -5e-4)
  const east = t.east, north = t.north
  for (let k = 0; k < 50; k++) {t.advance(z1, z2, .25); t.advance(tiny1, tiny2, .25)}
  expect(t.revision).toBe(0)
  expect(t.active).toBe(false)
  expect(t.east.every(v => v === 0) && t.north.every(v => v === 0)).toBe(true)
  const [u, v] = uniform(w * h, 10)
  t.advance(u, v, .25)
  expect(t.revision).toBeGreaterThan(0)
  expect(t.active).toBe(true)
  expect(t.east.some(value => value < 0)).toBe(true)
  const before = t.revision
  t.reset()
  expect(t.revision).toBe(before + 1)
  expect(t.active).toBe(false)
  expect(t.east === east && t.north === north).toBe(true)
  expect(t.east.every(value => value === 0) && t.north.every(value => value === 0)).toBe(true)
  t.advance(z1, z2, .25)
  expect(t.revision).toBe(before + 1)
})

test('after the wind stops the displacement relaxes at the mixing time and settles to exactly zero', () => {
  const w = 128, h = 64, tau = 3, [u, v] = uniform(w * h, 8), [z1, z2] = uniform(w * h, 0)
  const t = engine(w, h, {mixTimeS: tau, maxStrain: Infinity})
  for (let k = 0; k < 8; k++) t.advance(u, v, .25)
  const i = (h / 2) * w + 30, d0 = t.east[i]
  expect(d0).toBeLessThan(0)
  for (let k = 0; k < 12; k++) t.advance(z1, z2, .25) // 3 s, one mixing time
  expect(t.east[i] / d0).toBeCloseTo(Math.exp(-1), 1)
  for (let k = 0; k < 400; k++) t.advance(z1, z2, .25)
  expect(t.east.every(value => value === 0) && t.north.every(value => value === 0)).toBe(true)
  expect(t.active).toBe(false)
  const settled = t.revision
  for (let k = 0; k < 40; k++) t.advance(z1, z2, .25)
  expect(t.revision).toBe(settled)
})

test('steady wind reaches a steady displacement and stops republishing; pure drift never exceeds the limit', () => {
  const w = 128, h = 64, [u, v] = uniform(w * h, 6)
  const t = engine(w, h)
  for (let k = 0; k < 400; k++) t.advance(u, v, .25)
  const settled = t.revision
  expect(t.active).toBe(true)
  for (let k = 0; k < 40; k++) t.advance(u, v, .25)
  expect(t.revision).toBe(settled)
  const steady = 6 * AIR * SURFACE_TRANSPORT_TUNING.mixTimeS / R
  expect(Math.abs(t.east[(h / 2) * w + 3] + steady)).toBeLessThan(.06 * steady)
  // no mixing at all: a strong wind drives the displacement to the limit without a jump, and never beyond it
  const cap = pure(w, h, {maxDisplacementRad: .6}), [fast, none] = uniform(w * h, 80)
  let last = 0
  for (let k = 0; k < 120; k++) {
    cap.advance(fast, none, .25)
    const d = Math.hypot(cap.east[(h / 2) * w + 9], cap.north[(h / 2) * w + 9])
    expect(d).toBeGreaterThanOrEqual(last - 1e-6)
    expect(d - last).toBeLessThan(.12) // a frame of this wind moves the pattern .094 rad
    last = d
  }
  expect(last).toBeCloseTo(.6, 3)
  expect(cap.east.every((value, i) => Math.hypot(value, cap.north[i]) <= .6 + 1e-5)).toBe(true)
  // saturating winds with the default mixing: bounded, finite, no frame moves any cell by much more than the wind does
  const hard = engine(w, h), [gale, calm] = uniform(w * h, 160)
  let biggest = 0, before = hard.east.slice()
  for (let k = 0; k < 400; k++) {
    hard.advance(gale, calm, .25)
    for (let i = 0; i < w * h; i++) biggest = Math.max(biggest, Math.abs(hard.east[i] - before[i]))
    before = hard.east.slice()
  }
  expect(biggest).toBeLessThan(.25) // the wind moves it .19 rad per frame
  expect(hard.east.every((value, i) => Number.isFinite(value) && Math.hypot(value, hard.north[i]) <= SURFACE_TRANSPORT_TUNING.maxDisplacementRad + 1e-5)).toBe(true)
})

test('non-finite and absurd winds are ignored, wind arrays are only read, bad frame lengths do nothing', () => {
  const w = 64, h = 32, [u, v] = uniform(w * h, 10)
  u[5] = NaN; v[9] = Infinity; u[100] = 1e30; v[200] = -Infinity
  const copyU = u.slice(), copyV = v.slice()
  const t = engine(w, h)
  for (const s of [NaN, -1, 0, Infinity]) expect(t.advance(u, v, s)).toBe(false)
  expect(t.revision).toBe(0)
  for (let k = 0; k < 6; k++) t.advance(u, v, .25)
  expect(finite(t)).toBe(true)
  expect(u.every((value, i) => Object.is(value, copyU[i]))).toBe(true)
  expect(v.every((value, i) => Object.is(value, copyV[i]))).toBe(true)
  expect(t.east[5]).toBe(0)
  expect(() => t.advance(new Float32Array(3), v, .25)).toThrow(RangeError)
  expect(() => createSurfaceTransport({width: 3, height: 3})).toThrow(RangeError)
  expect(() => createSurfaceTransport({width: 8, height: 4, radiusM: -1})).toThrow(RangeError)
})

test('a frame is capped at maxFrameSeconds, and the body radius sets the angular speed', () => {
  const w = 64, h = 32, [u, v] = uniform(w * h, 10)
  const a = pure(w, h, {maxFrameSeconds: .25}), b = pure(w, h, {maxFrameSeconds: .25})
  a.advance(u, v, 100); b.advance(u, v, .25)
  expect(a.east).toEqual(b.east)
  const moon = 1_737_400
  const small = pure(w, h, {radiusM: moon}), earth = pure(w, h, {radiusM: R})
  small.advance(u, v, .25); earth.advance(u, v, .25)
  const i = (h / 2) * w + 10
  expect(small.east[i] / earth.east[i]).toBeCloseTo(R / moon, 3)
})

test('the render clock includes advected texture relaxation after the underlying solver stops', () => {
  const f = createAdvectedForces({width: 64, height: 32, material: 'gas', transport: {mixTimeS: 1}})
  const transport = f.transport as SurfaceTransportEngine
  const east = new Float32Array(64 * 32).fill(40), north = new Float32Array(east.length)
  expect(f.changing).toBe(false)
  transport.advance(east, north, .25)
  f.step(.25)
  expect(transport.active).toBe(true)
  expect(f.changing).toBe(true)
  expect(f.motion().changing).toBe(true)
  expect(f.motion().active).toBe(true)
  const restore = f.checkpoint()
  let frames = 0
  while (f.changing && frames++ < 150) f.step(.25)
  expect(frames).toBeLessThan(150)
  expect(transport.east.every(v => v === 0)).toBe(true)
  expect(f.motion().changing).toBe(false)
  restore()
  expect(f.changing).toBe(true)
  f.reset()
  expect(f.motion().active).toBe(false)
})

test('advanced forces keep every behaviour of the planet forces and add the transport', () => {
  const w = 128, h = 64, elevation = new Float32Array(w * h).fill(-3000)
  const plain = createPlanetForces({width: w, height: h, elevation}), adv = createAdvectedForces({width: w, height: h, elevation})
  expect(Object.keys(plain).every(key => key in adv)).toBe(true)
  expect(adv.width).toBe(w); expect(adv.height).toBe(h); expect(adv.radiusM).toBe(plain.radiusM)
  const events = [
    {kind: 'storm', lon: 10, lat: 20, radiusDeg: 12, strength: 1},
    {kind: 'impact', lon: -120, lat: -10, radiusDeg: 6, strength: 1},
    {kind: 'volcano', lon: 60, lat: 0, radiusDeg: 4, strength: 1}, {kind: 'quake', lon: 150, lat: 30, radiusDeg: 5, strength: 1, bearingDeg: 20},
  ] as const
  for (const e of events) expect(adv.apply(e)).toBe(plain.apply(e))
  expect(adv.apply({kind: 'nope'} as never)).toBe(false)
  for (let k = 0; k < 40; k++) {
    plain.step(.1); adv.step(.1)
    expect(adv.active).toBe(plain.active || adv.transport.active)
    expect(adv.changing).toBe(plain.changing || adv.transport.active)
    expect(adv.motion()).toEqual({...plain.motion(), active: adv.active, changing: adv.changing})
  }
  for (const key of ['heightDelta', 'wave', 'windEast', 'windNorth', 'heat', 'shake'] as const) expect(adv[key]).toEqual(plain[key])
  expect(adv.revision).toEqual(plain.revision)
  expect(adv.storms()).toEqual(plain.storms())
  expect(adv.sample(10, 20)).toEqual(plain.sample(10, 20))
  expect(adv.transport.revision).toBeGreaterThan(0)
  expect(adv.transport.east.some(value => value !== 0)).toBe(true)
  // the frame cap and the time scales follow the forces' tuning, and the radius is the body's
  const slow = createAdvectedForces({width: w, height: h, radiusM: 1_737_400, tuning: {airTimeScale: 0, maxFrameSeconds: 2}})
  slow.apply({kind: 'storm', lon: 0, lat: 20, radiusDeg: 12, strength: 1})
  slow.step(1)
  expect(slow.radiusM).toBe(1_737_400)
  expect(slow.transport.east.every(value => value === 0)).toBe(true)
})

test('step, reset and active: a storm moves the pattern, dies away, and the pattern returns to the reference exactly', () => {
  const w = 128, h = 64, f = createAdvectedForces({width: w, height: h}), t = f.transport
  const refs = [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake, t.east, t.north]
  expect(f.active).toBe(false)
  for (let k = 0; k < 20; k++) f.step(.25)
  expect(t.revision).toBe(0)
  expect(f.active).toBe(false)
  f.apply({kind: 'storm', lon: 40, lat: 15, radiusDeg: 16, strength: 1.2})
  f.step(.25)
  expect(f.active).toBe(true)
  expect(t.active).toBe(true)
  const afterOne = t.revision
  expect(afterOne).toBeGreaterThan(0)
  f.step(.25)
  expect(t.revision).toBeGreaterThan(afterOne)
  expect(Math.max(...t.east.map(Math.abs))).toBeGreaterThan(.05)
  f.reset()
  expect(f.active).toBe(false)
  expect(refs.every((a, i) => a === [f.heightDelta, f.wave, f.windEast, f.windNorth, f.heat, f.shake, t.east, t.north][i])).toBe(true)
  expect(t.east.every(value => value === 0) && t.north.every(value => value === 0)).toBe(true)
  f.step(.25)
  expect(f.active).toBe(false)
  // a second storm left alone: it decays, the winds stop, and the displacement settles to exactly zero
  f.apply({kind: 'storm', lon: -150, lat: -20, radiusDeg: 12, strength: 1})
  let steps = 0
  f.step(.25)
  while (t.active && steps < 3000) {f.step(.25); steps++}
  expect(steps).toBeLessThan(3000)
  expect(t.active).toBe(false) // whatever else keeps the forces' own `active` on, the transport no longer does
  expect([f.windEast, f.windNorth].every(array => array.every(value => value === 0))).toBe(true)
  expect(t.east.every(value => value === 0) && t.north.every(value => value === 0)).toBe(true)
  const settled = t.revision
  for (let k = 0; k < 20; k++) f.step(.25)
  expect(t.revision).toBe(settled)
  expect([f.windEast, f.windNorth].every(a => a.every(value => value === 0))).toBe(true)
})

test('checkpoint captures the transport with the forces, and a restore repeats the following steps bit for bit', () => {
  const f = createAdvectedForces({width: 128, height: 64}), t = f.transport
  f.apply({kind: 'storm', lon: 170, lat: 20, radiusDeg: 14, strength: 1.3})
  for (let k = 0; k < 8; k++) f.step(.25)
  const restore = f.checkpoint(), saved = t.east.slice(), savedNorth = t.north.slice()
  const run = () => {for (let k = 0; k < 12; k++) f.step(.25); return [t.east.slice(), t.north.slice()]}
  const first = run()
  expect(first[0]).not.toEqual(saved)
  const before = t.revision
  restore()
  expect(t.east).toEqual(saved)
  expect(t.north).toEqual(savedNorth)
  expect(t.revision).toBeGreaterThan(before) // a restore bumps; revisions are never rolled back
  const again = run()
  expect(again[0]).toEqual(first[0])
  expect(again[1]).toEqual(first[1])
  f.reset()
  expect(t.east.every(value => value === 0)).toBe(true)
  restore() // also after a reset
  expect(t.east).toEqual(saved)
  const idle = createAdvectedForces({width: 32, height: 16}), back = idle.checkpoint()
  idle.apply({kind: 'storm', lon: 0, lat: 20, radiusDeg: 20, strength: 1})
  for (let k = 0; k < 4; k++) idle.step(.25)
  expect(idle.transport.east.some(value => value !== 0)).toBe(true)
  back() // from a state that never had wind: everything is the reference again
  expect(idle.transport.east.every(value => value === 0) && idle.transport.north.every(value => value === 0)).toBe(true)
  expect(idle.transport.active).toBe(false)
})

test('the transport follows the forces\' effective air time scale and frame cap, and the caller may override it', () => {
  const tuningOf = (f: {transport: unknown}) => (f.transport as {tuning: {timeScale: number; maxFrameSeconds: number}}).tuning
  expect(tuningOf(createAdvectedForces({width: 32, height: 16})).timeScale).toBe(AIR)
  const moon = 1_737_400
  expect(tuningOf(createAdvectedForces({width: 32, height: 16, radiusM: moon})).timeScale).toBeCloseTo(AIR * moon / R, 6)
  const given = tuningOf(createAdvectedForces({width: 32, height: 16, radiusM: moon, tuning: {airTimeScale: 1234, maxFrameSeconds: 1}}))
  expect(given.timeScale).toBe(1234)
  expect(given.maxFrameSeconds).toBe(1)
  expect(tuningOf(createAdvectedForces({width: 32, height: 16, transport: {timeScale: 99, mixTimeS: 5}})).timeScale).toBe(99)
})

test('surfaceTransportOf reads the transport by structure and rejects anything else', () => {
  const f = createAdvectedForces({width: 32, height: 16})
  expect(surfaceTransportOf(f)).toBe(f.transport)
  expect(surfaceTransportOf({...f})).toBe(f.transport) // a copy or a wrapper that keeps the field
  expect(surfaceTransportOf(createPlanetForces({width: 32, height: 16}))).toBeUndefined()
  expect(surfaceTransportOf(undefined)).toBeUndefined()
  expect(surfaceTransportOf(null)).toBeUndefined()
  const fake = (transport: unknown) => ({...createPlanetForces({width: 32, height: 16}), transport}) as never
  expect(surfaceTransportOf(fake({east: new Float32Array(512), north: new Float32Array(512), revision: 3, width: 32, height: 16}))).toBeDefined()
  expect(surfaceTransportOf(fake({east: new Float32Array(512), north: new Float32Array(511), revision: 3, width: 32, height: 16}))).toBeUndefined()
  expect(surfaceTransportOf(fake({east: new Float32Array(512), north: new Float32Array(512), revision: '3', width: 32, height: 16}))).toBeUndefined()
  expect(surfaceTransportOf(fake({east: new Float32Array(512), north: new Float32Array(512), revision: 3, width: 31, height: 16}))).toBeUndefined()
  expect(surfaceTransportOf(fake({east: [], north: [], revision: 0, width: 0, height: 0}))).toBeUndefined()
})

test('steady-state work allocates no buffers: only the first wind allocates', () => {
  const w = 256, h = 128, f = createAdvectedForces({width: w, height: h})
  f.apply({kind: 'storm', lon: 0, lat: 25, radiusDeg: 20, strength: 1})
  for (let k = 0; k < 20; k++) f.step(1 / 30)
  const before = process.memoryUsage().arrayBuffers
  for (let k = 0; k < 300; k++) f.step(1 / 30)
  const growth = process.memoryUsage().arrayBuffers - before
  expect(growth).toBeLessThan(256 * 1024)
})

test('the two practical grid sizes run storms, an impact blast and zonal jets without a non-finite value', () => {
  for (const [w, h] of [[256, 128], [512, 256]] as const) {
    const f = createAdvectedForces({width: w, height: h})
    f.apply({kind: 'storm', lon: 150, lat: 20, radiusDeg: 18, strength: 1.5})
    f.apply({kind: 'storm', lon: -40, lat: -25, radiusDeg: 14, strength: 1})
    f.apply({kind: 'impact', lon: 179, lat: 5, radiusDeg: 8, strength: 1})
    for (let k = 0; k < 40; k++) f.step(.1)
    expect(finite(f.transport)).toBe(true)
    expect(f.transport.east.some(value => value !== 0)).toBe(true)
    expect(Math.max(...f.transport.east.map(Math.abs), ...f.transport.north.map(Math.abs))).toBeLessThanOrEqual(SURFACE_TRANSPORT_TUNING.maxDisplacementRad + 1e-5)
  }
  // a planet-wide zonal jet system, the heaviest input: every row has wind
  const w = 256, h = 128, jets = engine(w, h), u = new Float32Array(w * h), v = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) u[y * w + x] = 60 * Math.cos(4 * latOf(y, h) * RAD) * Math.cos(latOf(y, h) * RAD)
  for (let k = 0; k < 60; k++) jets.advance(u, v, 1 / 30)
  expect(finite(jets)).toBe(true)
})
