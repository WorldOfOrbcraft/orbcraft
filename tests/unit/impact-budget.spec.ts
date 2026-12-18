import {expect, test} from 'bun:test'
import {createImpactRockPainter, heatPixels, rockField, rockLook, rockShape, type ImpactRockBody} from '../../src/simulation/impactRock'
import {createStillSpriteBudget} from '../../src/simulation/impactRock/still'
import {createBakeBudget, heatJob} from '../../src/simulation/impactRock/budget'

// A job of `steps` steps, each advancing the fake clock by `ms` and reporting `units`.
function* fake(clock: {t: number}, steps: number, ms: number | ((i: number) => number), units = 1): Generator<number, number> {
  for (let i = 0; i < steps; i++) { clock.t += typeof ms === 'number' ? ms : ms(i); yield units }
  return steps
}
// Drives one job like the painter's advance(): admit, then steps while there is room.
const finished = new Set<string>()
function drive(b: ReturnType<typeof createBakeBudget>, id: string, job: Generator<number, number>) {
  if (!b.admit(id)) return 0
  let n = 0
  for (;;) { const r = b.step(id, job); n++; if (r.done) { b.done(id); finished.add(id); return n } if (!b.more(id)) return n }
}

test('the time bound stops a window at its share, and the first step of a window always runs', () => {
  const clock = {t: 0}, live = new Set(['a'])
  const b = createBakeBudget(Infinity, 4, () => clock.t, id => live.has(id))
  const job = fake(clock, 40, 1)
  b.open(); const t0 = clock.t
  expect(drive(b, 'a', job)).toBe(4)
  expect(clock.t - t0).toBe(4)
  // No refill inside the window however long it lasts: only open() starts a new one.
  clock.t += 500
  expect(b.admit('a')).toBe(false)
  // A step dearer than the whole bound still advances once per window.
  b.done('a')
  const big = fake(clock, 3, 10)
  live.add('big')
  for (let w = 0; w < 3; w++) { b.open(); expect(drive(b, 'big', big)).toBe(1) }
})

test('the estimate keeps a costly step out of a window that already did work', () => {
  const clock = {t: 0}
  const b = createBakeBudget(Infinity, 4, () => clock.t, () => true)
  const cheap = fake(clock, 100, .5), dear = fake(clock, 100, 3.8)
  b.open(); drive(b, 'dear', dear)                 // learns a 3.8 ms step
  b.open(); expect(drive(b, 'cheap', cheap)).toBe(8) // 4 ms of 0.5 ms steps
  b.open(); drive(b, 'cheap', fake(clock, 1, .5))
  // 0.5 ms used: the next 3.8 ms step would pass 4 ms, so it waits for the next window's first slot.
  expect(drive(b, 'dear', dear)).toBe(0)
  b.open(); expect(drive(b, 'dear', dear)).toBe(1)
})

test('units still bound a window, and infinite budgets never refuse', () => {
  const clock = {t: 0}
  const b = createBakeBudget(10, Infinity, () => clock.t, () => true)
  b.open(); expect(drive(b, 'a', fake(clock, 100, 0, 3))).toBe(4)
  const off = createBakeBudget(Infinity, Infinity, () => clock.t, () => true)
  off.open()
  for (const id of ['x', 'y', 'z']) expect(drive(off, id, fake(clock, 50, 7))).toBe(51)
})

test('competing jobs are served in turn whatever the draw order: none starves', () => {
  for (const k of [2, 3, 5]) {
    const clock = {t: 0}, ids = Array.from({length: k}, (_, i) => 'j' + i), jobs = new Map<string, Generator<number, number>>()
    const b = createBakeBudget(Infinity, 4, () => clock.t, id => jobs.has(id))
    for (const id of ids) jobs.set(id, fake(clock, 1e6, 3))
    const last = new Map<string, number>(), gaps: number[] = []
    for (let w = 0; w < 60; w++) {
      b.open()
      // Always the same draw order: j0 first.
      for (const id of ids) if (drive(b, id, jobs.get(id)!) > 0) { if (last.has(id)) gaps.push(w - last.get(id)!); last.set(id, w) }
    }
    expect(last.size).toBe(k)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(k)
  }
})

test('a stream of new jobs from the first fragment does not starve a later one', () => {
  const clock = {t: 0}, jobs = new Map<string, Generator<number, number>>()
  const b = createBakeBudget(Infinity, 4, () => clock.t, id => jobs.has(id))
  let made = 0, current = '', laterWindows = 0
  jobs.set('later', fake(clock, 1e6, 2))
  for (let w = 0; w < 40; w++) {
    b.open()
    // The first fragment always wants a job (a new bearing as soon as the last one is done); each step fills the window.
    if (!jobs.has(current)) { current = 'first' + made++; jobs.set(current, fake(clock, 3, 4)) }
    drive(b, current, jobs.get(current)!)
    if (finished.has(current)) jobs.delete(current)
    if (drive(b, 'later', jobs.get('later')!)) laterWindows++
  }
  expect(laterWindows).toBeGreaterThanOrEqual(19)
  // The first fragment keeps advancing too: it finished several of its jobs.
  expect(made).toBeGreaterThan(5)
})

test('chunked heat layers are bit-identical to heatPixels and report the same work', () => {
  const glow = (t: number): [number, number, number] => [255, Math.round(80 + 150 * t) & 255, Math.round(40 * t)]
  for (const [material, R, seed] of [['rock', 40, 7], ['magma', 150, 186], ['ice', 90, 3], ['magma', 220, 42]] as const) {
    const look = rockLook({material, color: '#7a6a5a'}), F = rockField(rockShape(seed, 3, 3), look, seed, R)
    for (const [from, gain] of [[.5, 1], [.22, .4]] as const) {
      const want = heatPixels(F, glow, from, gain)
      const job = heatJob(F, glow, from, gain)
      let units = 0, steps = 0, r = job.next()
      for (; !r.done; r = job.next()) { units += r.value; steps++ }
      expect(units).toBe(F.idx.length)
      if (R >= 150) expect(steps).toBeGreaterThan(1)
      expect(Buffer.from(r.value).equals(Buffer.from(want))).toBe(true)
    }
  }
})

// ---- the painter ----
function surfaces() {
  const images: Uint8ClampedArray[] = []
  const make = (w: number, h: number) => {
    const ctx = new Proxy({}, {get: (_t, key) => key === 'getTransform' ? () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})
      : key === 'createImageData' ? (iw: number, ih: number) => ({data: new Uint8ClampedArray(iw * ih * 4)})
      : key === 'putImageData' ? (img: {data: Uint8ClampedArray}) => { images.push(img.data.slice()) }
      : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({addColorStop() {}})
      : key === 'globalAlpha' ? 1 : () => {}, set: () => true})
    return {width: w, height: h, getContext: () => ctx} as unknown as OffscreenCanvas
  }
  return {make, images}
}
const hash = (d: Uint8ClampedArray) => { let h = 2166136261; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619); return (h >>> 0) + ':' + d.length }
const BODIES: [ImpactRockBody, number][] = [[{id: 1, seed: 186, material: 'magma', color: '#d24a2a'}, 150], [{id: 2, seed: 77, material: 'rock', color: '#7a6a5a'}, 120], [{id: 3, seed: 5, material: 'ice', color: '#cfe8ff'}, 60]]
const POSE = {heat: .7, light: {x: -.5, y: -.6, z: .62}}

test('a tightly timed painter ends with exactly the sprites of the offline painter', () => {
  const offline = surfaces(), timed = surfaces()
  const a = createImpactRockPainter({createCanvas: offline.make, bakesPerFrame: Infinity, bakeBudget: Infinity, previewLimit: 0})
  const target = offline.make(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D
  a.beginFrame()
  for (const [b, r] of BODIES) a.draw(target, b, 0, 0, r, POSE)
  expect(a.pending).toBe(false)
  expect(a.stats.deferred).toBe(0)
  // Fake clock: every reading costs 0.7 ms, so the 4 ms bound trips after a handful of steps.
  let t = 0
  const b = createImpactRockPainter({createCanvas: timed.make, previewLimit: 0, now: () => (t += .7)})
  let frames = 0
  do { b.beginFrame(); for (const [body, r] of BODIES) b.draw(target, body, 0, 0, r, POSE); frames++ } while (b.pending && frames < 2000)
  expect(b.pending).toBe(false)
  expect(frames).toBeGreaterThan(10)
  // One last frame draws from the cache only.
  b.beginFrame(); for (const [body, r] of BODIES) b.draw(target, body, 0, 0, r, POSE)
  expect(b.stats.fields).toBe(a.stats.fields)
  expect(b.stats.bakes).toBe(a.stats.bakes)
  expect(timed.images.map(hash).sort()).toEqual(offline.images.map(hash).sort())
})

test('every fragment of a burst advances under the timed budget, and the offline options stay one-frame', () => {
  const s = surfaces()
  const target = s.make(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D
  let t = 0
  const p = createImpactRockPainter({createCanvas: s.make, previewLimit: 0, bakesPerFrame: 6, now: () => (t += 1.1)})
  const fieldsAt: number[] = []
  for (let frame = 0; frame < 400 && (frame < 2 || p.pending); frame++) {
    p.beginFrame()
    for (const [b, r] of BODIES) p.draw(target, b, 0, 0, r, POSE)
    fieldsAt.push(p.stats.fields)
  }
  expect(p.pending).toBe(false)
  expect(p.stats.fields).toBe(BODIES.length)
  // A clock that jumps 100 ms per reading changes nothing for the offline options: one frame, nothing deferred.
  let u = 0
  const off = createImpactRockPainter({createCanvas: s.make, bakesPerFrame: Infinity, bakeBudget: Infinity, previewLimit: 0, now: () => (u += 100)})
  off.beginFrame()
  for (const [b, r] of BODIES) off.draw(target, b, 0, 0, r, POSE)
  expect(off.pending).toBe(false)
  expect(off.stats.fields).toBe(BODIES.length)
  expect(off.stats.deferred).toBe(0)
  // A host's explicit bakeTime: Infinity leaves the unit budget alone in charge.
  let v = 0
  const units = createImpactRockPainter({createCanvas: s.make, previewLimit: 0, bakeTime: Infinity, now: () => (v += 100)})
  let n = 0
  do { units.beginFrame(); for (const [b, r] of BODIES) units.draw(target, b, 0, 0, r, POSE); n++ } while (units.pending && n < 400)
  expect(units.pending).toBe(false)
  expect(n).toBeLessThan(fieldsAt.length)
})

test('still draws reserve a layer once and lower only the largest requested sizes under pressure', () => {
  const s = createStillSpriteBudget(3, 100, 1, step => step ** 2)
  s.begin(true)
  expect(s.reserve('first', 8)).toBe(true)
  expect(s.reserve('first', 8)).toBe(true) // a second shell clip
  expect(s.reserve('second', 6)).toBe(true)
  expect(s.reserve('third', 2)).toBe(false)
  expect(s.retry).toBe(true)
  s.begin(true)
  expect(s.step(8)).toBe(7)
  expect(s.step(6)).toBe(6)
  for (const n of [7,6,2]) expect(s.reserve(String(n), n)).toBe(true)
  expect(s.reserve('fourth', 1)).toBe(false)
  expect(s.retry).toBe(false)
  s.begin(false)
  expect(s.step(8)).toBe(8)
})

test('a stationary frame finishes every requested bearing, however many windows it takes', () => {
  const live = surfaces(), target = live.make(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D
  let t = 0
  const painter = createImpactRockPainter({createCanvas:live.make, now:()=>++t, bakeTime:.25, previewLimit:0})
  const frame = (same: boolean) => {
    painter.beginFrame(same)
    for (const [b,r] of BODIES) painter.draw(target,b,0,0,r,POSE)
  }
  frame(false)
  let n = 1
  while (painter.pending && n < 3000) { frame(true); n++ }
  expect(n).toBeGreaterThan(55)
  expect(painter.pending).toBe(false)
  const final = live.images.map(hash).sort()
  const ref = surfaces()
  const off = createImpactRockPainter({createCanvas:ref.make, bakesPerFrame:Infinity, bakeBudget:Infinity})
  off.beginFrame()
  for (const [b,r] of BODIES) off.draw(target,b,0,0,r,POSE)
  expect(final).toEqual(ref.images.map(hash).sort())
  frame(true)
  expect(painter.pending).toBe(false)
  expect(live.images.length).toBe(final.length)
})

test('a stationary view larger than the cache stops without retrying unusable layers', () => {
  for (const options of [{maxPixels:90000}, {maxEntries:2}, {maxPixels:100, maxEntries:1}, {bakesPerFrame:0}, {bakeBudget:0}, {maxEntries:0}]) {
    const view = surfaces(), target = view.make(1, 1).getContext('2d') as unknown as CanvasRenderingContext2D
    const painter = createImpactRockPainter({createCanvas:view.make, bakeTime:Infinity, bakeBudget:24000, ...options})
    function frame(same: boolean) {
      painter.beginFrame(same)
      for (const [b,r] of BODIES) painter.draw(target,b,0,0,r,POSE)
    }
    frame(false)
    for (let i = 0; i < 400 && painter.pending; i++) frame(true)
    expect(painter.pending).toBe(false)
    const bakes = painter.stats.bakes
    // Unrelated forced redraws must preserve the settled size and never wake a new bake.
    for (let i = 0; i < 4; i++) frame(i % 2 === 0)
    expect(painter.pending).toBe(false)
    expect(painter.stats.bakes).toBe(bakes)
    expect(painter.stats.entries).toBeLessThanOrEqual(options.maxEntries ?? 2048)
    if (painter.stats.entries > 1) expect(painter.stats.pixels).toBeLessThanOrEqual(options.maxPixels ?? 6e6)
    painter.clear()
  }
})
