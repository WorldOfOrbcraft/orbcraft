import {expect, test} from 'bun:test'
import {lcg} from '../fixtures/random'
import {gesturePath, gesturePathLimits, type GestureSample, type GestureShape} from '../../src/simulation/gesturePath'

type Curve = (u: number) => [number, number]
interface Draw {
  samples?: number
  duration?: number
  /** Maps uniform time to curve parameter, for uneven hand speed. */
  pace?: (u: number) => number
  jitter?: number
  seed?: number
  scale?: number
  rotate?: number
  shift?: [number, number]
  /** 'mouse' samples every frame; 'touch' coalesces bursts on one millisecond and drops gaps. */
  device?: 'mouse' | 'touch'
  /** Extra samples resting at the end before lift, in milliseconds. */
  rest?: number
}

const rng = (seed: number) => {
  const next = lcg(seed)
  return () => next() - 0.5
}

function draw(curve: Curve, o: Draw = {}): GestureSample[] {
  const n = o.samples ?? 80, duration = o.duration ?? 700, pace = o.pace ?? (u => u)
  const random = rng(o.seed ?? 7), jitter = o.jitter ?? 0, scale = o.scale ?? 1
  const cos = Math.cos(o.rotate ?? 0), sin = Math.sin(o.rotate ?? 0), [sx, sy] = o.shift ?? [400, 300]
  const out: GestureSample[] = []
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1)
    const [cx, cy] = curve(pace(u))
    const x = cx * scale + random() * 2 * jitter, y = cy * scale + random() * 2 * jitter
    let t = u * duration
    if (o.device === 'touch') t = Math.floor(t / 24) * 24 + (i % 3 === 0 ? 0 : 1)
    else t = Math.round(t)
    out.push({x: sx + x*cos - y*sin, y: sy + x*sin + y*cos, t})
  }
  if (o.rest) {
    const last = out[out.length - 1]
    for (let t = 16; t <= o.rest; t += 16) out.push({x: last.x + random() * 0.8, y: last.y + random() * 0.8, t: last.t + t})
  }
  return out
}

const circle = (turns = 1, r = 80, dir = 1, aspect = 1): Curve => u => {
  const a = dir * u * turns * Math.PI * 2
  return [r * Math.cos(a), r * aspect * Math.sin(a)]
}
const spiral = (turns: number, r0: number, r1: number, dir = 1): Curve => u => {
  const a = dir * u * turns * Math.PI * 2, r = r0 + (r1 - r0) * u
  return [r * Math.cos(a), r * Math.sin(a)]
}
const eight = (size = 90): Curve => u => {
  const a = u * Math.PI * 2
  return [size * Math.sin(a), size * 0.45 * Math.sin(2 * a)]
}
const polyline = (...pts: [number, number][]): Curve => u => {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]))
  let d = u * lens.reduce((a, b) => a + b, 0)
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i] || i === lens.length - 1) {
      const f = lens[i] ? Math.min(1, d / lens[i]) : 0
      return [pts[i][0] + (pts[i+1][0] - pts[i][0]) * f, pts[i][1] + (pts[i+1][1] - pts[i][1]) * f]
    }
    d -= lens[i]
  }
  return pts[pts.length - 1]
}
const arc = (deg: number, r = 120, dir = 1): Curve => u => {
  const a = dir * (u - 0.5) * deg * Math.PI / 180 - Math.PI / 2
  return [r * Math.cos(a), r * Math.sin(a) + r]
}

const easing = {
  even: (u: number) => u,
  slowStart: (u: number) => u * u,
  surge: (u: number) => u + 0.12 * Math.sin(u * Math.PI * 4) / (Math.PI * 4) * 4,
}

const variants: Draw[] = [
  {},
  {jitter: 1.5, seed: 3},
  {jitter: 2.5, seed: 11, device: 'touch', samples: 60},
  {pace: easing.slowStart, scale: 0.4, rotate: 1.1, shift: [-200, 900]},
  {pace: easing.surge, scale: 3, rotate: -2.4, device: 'touch', jitter: 2},
  {samples: 14, duration: 280},
]

function expectShape(curve: Curve, shape: GestureShape, extra: Draw[] = []) {
  for (const v of [...variants, ...extra]) {
    const result = gesturePath(draw(curve, v))
    if (result.shape !== shape) throw new Error(`${JSON.stringify(v)} gave ${result.shape} instead of ${shape} (${JSON.stringify(result)})`)
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.confidence).toBeLessThanOrEqual(1)
  }
}

test('empty and invalid input throw; backward and missing timestamps are clamped', () => {
  expect(() => gesturePath([])).toThrow(RangeError)
  expect(() => gesturePath([{x: Number.NaN, y: 0, t: 0}])).toThrow(RangeError)
  const result = gesturePath([{x: 0, y: 0, t: 100}, {x: 50, y: 0, t: 90}, {x: 100, y: 0, t: Number.NaN}, {x: 150, y: 0, t: 160}])
  expect(result.shape).toBe('line')
  expect(result.duration).toBe(60)
  expect(result.length).toBe(150)
})

test('taps and holds stay distinct under touch wobble and duplicate timestamps', () => {
  const press = (ms: number, wobble: number) => Array.from({length: 12}, (_, i) =>
    ({x: 200 + wobble * Math.sin(i), y: 120 + wobble * Math.cos(i * 1.7), t: 1000 + Math.floor(i * ms / 11 / 8) * 8}))
  const tap = gesturePath(press(90, 4))
  expect(tap.shape).toBe('tap')
  expect([tap.vx, tap.vy]).toEqual([0, 0])
  expect(Math.hypot(tap.center.x - 200, tap.center.y - 120)).toBeLessThan(4)
  expect(gesturePath(press(600, 4)).shape).toBe('hold')
  expect(gesturePath([{x: 5, y: 5, t: 0}]).shape).toBe('tap')
  expect(gesturePath([{x: 5, y: 5, t: 0}, {x: 5, y: 5, t: 0}, {x: 5, y: 5, t: 0}]).duration).toBe(0)
  expect(gesturePath(press(gesturePathLimits.holdMs + 30, 0)).shape).toBe('hold')
})

test('ordinary one-lap circles stay circles at any scale, speed, device, rotation and slight tremor', () => {
  expectShape(circle(1.05), 'circle')
  expectShape(circle(1.25, 70, -1), 'circle')
  expectShape(circle(0.92, 90, 1, 1.35), 'circle')
  expectShape(circle(2, 60), 'circle')
  const cw = gesturePath(draw(circle(1)))
  expect(cw.spin).toBe(1)
  expect(cw.turns).toBeGreaterThan(0.9)
  expect(Math.hypot(cw.center.x - 400, cw.center.y - 300)).toBeLessThan(4)
  expect(cw.radius).toBeGreaterThan(74)
  expect(cw.radius).toBeLessThan(84)
  expect(gesturePath(draw(circle(1, 80, -1))).spin).toBe(-1)
})

test('spirals report direction of radius change and spin', () => {
  for (const dir of [1, -1] as const) {
    expectShape(spiral(2.5, 110, 20, dir), 'spiral-in')
    expectShape(spiral(2.2, 15, 120, dir), 'spiral-out')
    expect(gesturePath(draw(spiral(2.5, 110, 20, dir))).spin).toBe(dir)
  }
  const inward = gesturePath(draw(spiral(3, 120, 10)))
  expect(Math.hypot(inward.center.x - 400, inward.center.y - 300)).toBeLessThan(25)
})

test('figure-eights need a crossing and two opposite lobes', () => {
  expectShape(eight(), 'figure-eight')
  expectShape(u => { const [x, y] = eight(70)(u); return [y, x] }, 'figure-eight')
  const result = gesturePath(draw(eight()))
  expect(Math.hypot(result.center.x - 400, result.center.y - 300)).toBeLessThan(8)
  expect(result.turns).toBeLessThan(0.3)
})

test('zigzags and lightning strokes need sharp alternating corners', () => {
  expectShape(polyline([0, 0], [60, -40], [20, 10], [90, -20], [40, 40], [110, 20]), 'zigzag')
  expectShape(polyline([0, -90], [-30, 0], [30, 0], [0, 90]), 'zigzag')
  expectShape(polyline([0, 0], [40, 50], [80, 0], [120, 50], [160, 0]), 'zigzag')
})

test('arcs, lines and closed polygons', () => {
  expectShape(arc(120), 'arc')
  expectShape(arc(200, 70, -1), 'arc')
  expectShape(polyline([0, 0], [240, 30]), 'line')
  expectShape(u => [u * 220, 6 * Math.sin(u * 9)], 'line')
  expectShape(polyline([0, 0], [120, 0], [120, 120], [0, 120], [0, 4]), 'loop')
  expectShape(polyline([0, 0], [100, 0], [50, 85], [-2, 3]), 'loop')
  // A hook where the pen lands and lifts does not bend a line into an arc.
  expectShape(polyline([-6, 8], [0, 0], [200, 0], [205, -7]), 'line')
  expect(gesturePath(draw(arc(120, 120, 1))).spin).toBe(1)
  expect(gesturePath(draw(arc(120, 120, -1))).spin).toBe(-1)
})

test('release velocity follows the last motion and vanishes after a pause', () => {
  const flick = draw(polyline([0, 0], [300, 0]), {duration: 300, samples: 40})
  const fast = gesturePath(flick)
  expect(fast.vx).toBeGreaterThan(900)
  expect(fast.vx).toBeLessThan(1100)
  expect(Math.abs(fast.vy)).toBeLessThan(20)
  expect(fast.speed).toBeCloseTo(1000, -1)
  const rested = gesturePath(draw(polyline([0, 0], [300, 0]), {duration: 300, samples: 40, rest: 128}))
  expect(Math.hypot(rested.vx, rested.vy)).toBeLessThan(1)
  const brief = gesturePath(draw(polyline([0, 0], [300, 0]), {duration: 300, samples: 40, rest: 32}))
  expect(brief.vx).toBeGreaterThan(800)
  // Rotation and scale carry into the release vector.
  const turned = gesturePath(draw(polyline([0, 0], [300, 0]), {duration: 300, samples: 40, rotate: Math.PI / 2, scale: 0.5}))
  expect(Math.abs(turned.vx)).toBeLessThan(20)
  expect(turned.vy).toBeGreaterThan(400)
  // Coalesced events on one millisecond and sparse samples stay finite.
  const burst = gesturePath([{x: 0, y: 0, t: 0}, {x: 30, y: 0, t: 0}, {x: 60, y: 0, t: 0}])
  expect([burst.vx, burst.vy, burst.speed]).toEqual([0, 0, 0])
  const sparse = gesturePath([{x: 0, y: 0, t: 0}, {x: 100, y: 0, t: 250}, {x: 200, y: 50, t: 500}])
  expect(sparse.vx).toBeCloseTo(400)
  expect(sparse.vy).toBeCloseTo(200)
})

test('input is untouched and live preview stays cheap', () => {
  const stroke = Object.freeze(draw(spiral(2.5, 110, 20), {samples: 900, jitter: 1}).map(p => Object.freeze(p)))
  const copy = JSON.stringify(stroke)
  gesturePath(stroke)
  expect(JSON.stringify(stroke)).toBe(copy)
  const start = performance.now()
  for (let i = 2; i <= stroke.length; i += 3) gesturePath(stroke.slice(0, i))
  const perCall = (performance.now() - start) / (stroke.length / 3)
  expect(perCall).toBeLessThan(2)
})

test('randomised hand-drawn sweep: scale 0.3–3.3×, any rotation, 20–140 samples, uneven pace, ±2.5 px tremor', () => {
  const r = lcg(42)
  const pathOf = (pts: number[][]): Curve => polyline(...pts.map(p => [p[0], p[1]] as [number, number]))
  const families: [GestureShape, () => Curve, (shape: GestureShape) => boolean][] = [
    ['circle', () => {
      const a0 = r() * 6.3, dir = r() < 0.5 ? 1 : -1, turns = 0.9 + r() * 0.4, wob = r() * 0.08, ph = r() * 6, asp = 0.75 + r() * 0.5
      return u => { const a = a0 + dir * u * turns * Math.PI * 2, rr = 80 * (1 + wob * Math.sin(3 * a + ph)); return [rr * Math.cos(a), rr * asp * Math.sin(a)] }
    }, s => s !== 'figure-eight' && !s.startsWith('spiral')],
    ['spiral-in', () => { const a0 = r() * 6.3, dir = r() < 0.5 ? 1 : -1, turns = 1.7 + r() * 1.5; return u => { const a = a0 + dir * u * turns * Math.PI * 2, rr = 110 - 90 * u; return [rr * Math.cos(a), rr * Math.sin(a)] } }, () => true],
    ['spiral-out', () => { const a0 = r() * 6.3, dir = r() < 0.5 ? 1 : -1, turns = 1.7 + r() * 1.5; return u => { const a = a0 + dir * u * turns * Math.PI * 2, rr = 15 + 100 * u; return [rr * Math.cos(a), rr * Math.sin(a)] } }, () => true],
    ['figure-eight', () => { const a0 = r() * 6.3, h = 0.3 + r() * 0.3; return u => { const a = a0 + u * Math.PI * 2; return [90 * Math.sin(a), 90 * h * Math.sin(2 * a)] } }, () => true],
    ['arc', () => arc(60 + r() * 200, 120, r() < 0.5 ? 1 : -1), s => s === 'line'],
    ['line', () => { const len = 60 + r() * 300, bow = (r() - 0.5) * 10; return u => [u * len, bow * Math.sin(u * Math.PI)] }, s => s === 'arc'],
    ['zigzag', () => { const teeth = 3 + Math.floor(r() * 5), w = 20 + r() * 40, h = 40 + r() * 60; return pathOf(Array.from({length: teeth + 1}, (_, i) => [i * w + (r() - 0.5) * 8, (i % 2 ? h : 0) + (r() - 0.5) * 10])) }, s => s === 'line' || s === 'arc'],
    ['loop', () => { const s = 60 + r() * 100; return pathOf([[0, 0], [s, 0], [s, s * (0.7 + r() * 0.6)], [0, s], [r() * 6, r() * 6]]) }, s => s === 'circle'],
  ]
  for (const [shape, make, tolerated] of families) {
    let hits = 0
    const trials = 150
    for (let i = 0; i < trials; i++) {
      const got = gesturePath(draw(make(), {
        samples: 20 + Math.floor(r() * 120), jitter: r() * 2.5, seed: i + 1, scale: 0.3 + r() * 3, rotate: r() * 6.3,
        pace: easing.surge, duration: 200 + r() * 900, device: r() < 0.5 ? 'touch' : 'mouse',
      })).shape
      if (got === shape) hits++
      else if (!tolerated(got)) throw new Error(`${shape} sample ${i} became ${got}`)
    }
    expect(hits / trials).toBeGreaterThanOrEqual(0.97)
  }
})

test('a gentle S-curve is not an arc and a V is not a zigzag', () => {
  expectShape(u => [u * 200, 25 * Math.sin(u * Math.PI * 2)], 'line')
  expect(gesturePath(draw(polyline([0, 0], [60, 90], [120, 0]))).shape).not.toBe('zigzag')
})
