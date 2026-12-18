import {expect, test} from 'bun:test'
import {createOcclusionScene, type OccludingSphere, type OcclusionProjection} from '../../src/simulation/impactVisibility'
import {createImpactOverlay, type ImpactDepth, type ImpactVisual} from '../../src/simulation/impactOverlay'
import {planImpact} from '../../src/simulation/impactArt/plan'
import {placeDepth} from '../../src/simulation/impactArt/depth'
import {paintBodies, paintChunks, paintEmbers, paintFlash, paintPlumes, paintSparks, type Placement, type Quality} from '../../src/simulation/impactArt/paint'

// A recording 2D context: calls with their arguments, plus the clip state at each call.
function recorder(width = 1280, height = 720) {
  const calls: [string, ...number[]][] = []
  let clipped = 0
  const stack: number[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy({
    canvas: {width, height},
    getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    createRadialGradient: (...a: number[]) => { calls.push(['gradient', ...a]); return {addColorStop() {}} },
    save: () => { stack.push(clipped); calls.push(['save']) },
    restore: () => { clipped = stack.pop() ?? 0; calls.push(['restore']) },
    clip: () => { clipped++; calls.push(['clip']) },
  } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key in state) return state[key]
      return (...args: number[]) => {
        if (args.some(a => typeof a === 'number' && !Number.isFinite(a))) throw new Error(`${key} got a non-finite argument`)
        calls.push([clipped ? key + '@clip' : key, ...args])
      }
    },
    set(_t, key: string, value) { state[key] = value; calls.push([key + '=' + String(value)]); return true },
  })
  return {ctx: ctx as unknown as CanvasRenderingContext2D, calls}
}

const W = 1280, H = 720
const event = (over: Partial<ImpactVisual> = {}): ImpactVisual => ({x: 640, y: 360, z: 0, vx: 1, vy: 0, vz: 0, radius: 60, speed: 900,
  kind: 'shatter', colorA: '#a88a6a', colorB: '#6a5a4a', materialA: 'rock', materialB: 'rock', seed: 7, strength: .9, ...over})

// Orthographic test world: screen = world x, y; depth = world z (positive away from the viewer).
const ortho: OcclusionProjection = {kind: 'orthographic', x: 640, y: 360, scale: 1}
const toView = (s: OccludingSphere) => ({...s, x: s.x - 640, y: s.y - 360})
const local = (q: {x: number, y: number, z?: number}) => ({x: q.x - 640, y: q.y - 360, depth: q.z ?? 0})
const depthView = (spheres: OccludingSphere[]): ImpactDepth => ({scene: createOcclusionScene(ortho, spheres.map(toView)), local})
const screenView = {x: 0, y: 0, k: 1, screen: (q: {x: number, y: number}) => ({x: q.x, y: q.y})}

function quality(): Quality {
  return {sparks: 1, chunks: 1, embers: 1, glows: 1, glowsLeft: 1e4, puffsLeft: 1e4, areaLeft: 1e12, dustLeft: 1e12, plumeLeft: 1e12,
    flash: 1, exposure: 1, drawn: 0}
}
function placement(plan: ReturnType<typeof planImpact>, depth?: ImpactDepth, P = 30): Placement {
  const ux = plan.ux, uy = plan.uy, du = Math.hypot(ux, uy)
  const Ux = du > 1e-6 ? ux / du : 1, Uy = du > 1e-6 ? uy / du : 0, fu = Math.max(.18, du)
  return {ox: plan.x, oy: plan.y, Ux, Uy, Tx: -Uy, Ty: Ux, fu, P, contact: P, minor: .4, flashCap: 100, short: H,
    depth: depth ? placeDepth(depth, plan, P) : undefined}
}
/** Segments (sparks), squares (grains, embers) and their clip state from a recording. */
function marks(calls: [string, ...number[]][]) {
  const out: {x: number, y: number, clipped: boolean}[] = []
  for (const [k, ...a] of calls) {
    const clipped = k.endsWith('@clip'), name = clipped ? k.slice(0, -5) : k
    if (name === 'moveTo' || name === 'lineTo') out.push({x: a[0], y: a[1], clipped})
    else if (name === 'fillRect' || name === 'rect') out.push({x: a[0] + a[2] / 2, y: a[1] + a[3] / 2, clipped})
  }
  return out
}
const count = (calls: [string, ...number[]][], name: string) => calls.filter(c => c[0] === name || c[0] === name + '@clip').length

test('point samples follow the ray order, the embedded midpoint rule and a soft edge for volumes', () => {
  const scene = createOcclusionScene(ortho, [toView({x: 640, y: 360, depth: 0, radius: 100})])
  // In front of the near surface and behind the far one.
  expect(scene.point(640, 360, -150)).toBe(1)
  expect(scene.point(640, 360, 150)).toBe(0)
  // Inside the sphere: in front of it until the chord midpoint (the ejecta's own parent does not swallow it).
  expect(scene.point(640, 360, -20)).toBe(1)
  expect(scene.point(640, 360, 20)).toBe(0)
  // Far outside the silhouette, nothing covers it; a hard grain gets under a pixel of antialiasing at the limb.
  expect(scene.point(760, 360, 150)).toBe(1)
  expect(scene.point(741, 360, 150)).toBeGreaterThan(.9)
  expect(scene.point(739, 360, 150)).toBeLessThan(.1)
  // A soft volume centred on the limb is half covered, and fades continuously with its covered share.
  expect(scene.point(740, 360, 150, 20)).toBeCloseTo(.5, 2)
  expect(scene.point(720, 360, 150, 20)).toBeLessThan(.2)
  expect(scene.point(760, 360, 150, 20)).toBeGreaterThan(.8)
  // Perspective: a particle on its own ray at the given view depth.
  const p: OcclusionProjection = {kind: 'perspective', x: 640, y: 360, focal: 800}
  const s = createOcclusionScene(p, [{x: 0, y: 0, depth: 1000, radius: 100}])
  expect(s.point(640 + 800 * 50 / 1200, 360, 1200)).toBe(0)
  expect(s.point(640 + 800 * 50 / 800, 360, 800)).toBe(1)
  expect(s.unproject(640 + 80, 360, 1000)).toEqual({x: 100, y: 0, depth: 1000})
  expect(s.pixels(1000)).toBeCloseTo(.8, 9)
  expect(s.stats.points).toBe(2)
})

test('a streak crossing a limb is cut at the limb, a hidden one is dropped', () => {
  const scene = createOcclusionScene(ortho, [toView({x: 640, y: 360, depth: -50, radius: 100})])
  const out = [0, 0, 0, 0]
  // From outside the disc to its centre, behind it: the visible part ends on the limb at x = 740.
  expect(scene.segment(780, 360, 0, 700, 360, 0, out)).toBe(1)
  expect(out[0]).toBe(780)
  expect(Math.abs(out[2] - 740)).toBeLessThan(80 / 32 + 1e-9)
  expect(scene.segment(700, 360, 0, 660, 360, 0, out)).toBe(0)
  // In front of the sphere, nothing is cut.
  expect(scene.segment(780, 360, -200, 700, 360, -200, out)).toBe(1)
  expect(out).toEqual([780, 360, 700, 360])
})

test('without depth or with an empty scene the overlay paints exactly as a screen-only host', () => {
  const run = (view: object) => {
    const o = createImpactOverlay(), r = recorder()
    o.add(event(), {time: 0})
    for (const t of [.02, .15, .4, .9]) o.drawAt(r.ctx, t, view as typeof screenView, false)
    return r.calls
  }
  const plain = run(screenView)
  expect(run({...screenView, depth: depthView([])})).toEqual(plain)
  // A sphere far from the effect changes nothing either.
  expect(run({...screenView, depth: depthView([{x: -4000, y: 360, depth: -100, radius: 50}])})).toEqual(plain)
})

test('a body in front hides solid particles where it covers them and never paints them inside its disc', () => {
  // A sphere in front of the contact whose limb runs through it along U: it covers the upper half of the effect.
  const sphere = {x: 640, y: 360 - 2000, depth: -500, radius: 2000}
  const plan = planImpact(event()), Q = quality()
  plan.age = .25
  const inside = (m: {x: number, y: number}) => Math.hypot(m.x - sphere.x, m.y - sphere.y) < sphere.radius - 1.5
  const draw = (paint: typeof paintSparks, depth?: ImpactDepth) => {
    const r = recorder(); paint(r.ctx, plan, placement(plan, depth), {...Q}, false); return marks(r.calls)
  }
  for (const [paint, age] of [[paintSparks, .25], [paintEmbers, 1.2]] as const) {
    plan.age = age
    const all = draw(paint), cut = draw(paint, depthView([sphere]))
    expect(all.filter(inside).length).toBeGreaterThan(10)
    expect(cut.filter(m => inside(m) && !m.clipped)).toHaveLength(0)
    expect(cut.length).toBeGreaterThan(.2 * all.length)
  }
  // Blocks straddling the limb are clipped (one grid, no per-block scene), the rest drawn or skipped whole.
  plan.age = .25
  const r = recorder(), scene = depthView([sphere])
  paintChunks(r.ctx, plan, placement(plan, scene), {...Q}, false)
  const m = marks(r.calls)
  expect(m.filter(q => inside(q) && !q.clipped)).toHaveLength(0)
  expect(m.length).toBeGreaterThan(0)
})

test('ejecta stays in front of its own parent where the contact faces the viewer', () => {
  // The struck body sits behind the contact, which is its pole facing the viewer.
  const parent = {x: 640, y: 360, depth: 100, radius: 100}
  // Its surface passes through the contact: the contact axis is its normal there, toward the viewer.
  expect(placement(planImpact(event()), depthView([parent])).depth!.plane).toMatchObject({nz: expect.closeTo(-1, 9)})
  expect(placement(planImpact(event()), depthView([{x: 640, y: 360, depth: -500, radius: 50}])).depth!.plane).toBeUndefined()
  for (const vz of [0, -1, 1]) {
    const plan = planImpact(event({vx: 1, vz}))
    plan.age = .3
    for (const paint of [paintSparks, paintEmbers, paintChunks]) {
      const a = recorder(), b = recorder()
      paint(a.ctx, plan, placement(plan), quality(), false)
      paint(b.ctx, plan, placement(plan, depthView([parent])), quality(), false)
      const all = marks(a.calls).length, kept = marks(b.calls).length
      // Lateral ejecta is all in the tangent plane; ejecta thrown toward the viewer keeps its downrange half too.
      expect(kept).toBeGreaterThan((vz === 0 ? .97 : .45) * all)
    }
  }
  // Two parents side by side, their contact plane edge on: the depth falls back to the contact's, and the ejecta over
  // either disc stays mostly in front of the near halves of both bodies.
  const left = {x: 540, y: 360, depth: 0, radius: 100}, right = {x: 700, y: 360, depth: 0, radius: 60}
  const edge = planImpact(event({vx: 1, vz: .3})); edge.age = .3
  const pair = depthView([left, right])
  expect(placement(edge, pair).depth!.plane).toMatchObject({nx: expect.closeTo(-1, 9), nz: expect.closeTo(0, 9)})
  for (const paint of [paintSparks, paintChunks]) {
    const a = recorder(), b = recorder()
    paint(a.ctx, edge, placement(edge), quality(), false)
    paint(b.ctx, edge, placement(edge, pair), quality(), false)
    expect(marks(b.calls).length).toBeGreaterThan(.45 * marks(a.calls).length)
  }
  // The same contact on the far pole of a body in front is behind it: only what leaves its silhouette shows.
  const front = {x: 640, y: 360, depth: -100, radius: 100}
  const plan = planImpact(event()); plan.age = .3
  const a = recorder(), b = recorder()
  paintSparks(a.ctx, plan, placement(plan), quality(), false)
  paintSparks(b.ctx, plan, placement(plan, depthView([front])), quality(), false)
  expect(marks(b.calls).length).toBeLessThan(.8 * marks(a.calls).length)
  expect(marks(b.calls).every(m => Math.hypot(m.x - 640, m.y - 360) > 98.5)).toBe(true)
})

test('the flash and contact face are never depth tested; plume puffs fade, not vanish wholesale', () => {
  const plan = planImpact(event()); plan.age = .05
  const cover = depthView([{x: 640, y: 360, depth: -800, radius: 2000}])
  const a0 = recorder(), b0 = recorder()
  paintFlash(a0.ctx, plan, placement(plan), quality(), false)
  paintFlash(b0.ctx, plan, placement(plan, cover), quality(), false)
  expect(b0.calls).toEqual(a0.calls)
  expect(count(a0.calls, 'fillRect')).toBe(1)
  // The light bodies keep every glow (one gradient each); only the shock sheet's dust lumps at the contact depth fade.
  const a1 = recorder(), b1 = recorder()
  paintBodies(a1.ctx, plan, placement(plan), quality(), false)
  paintBodies(b1.ctx, plan, placement(plan, cover), quality(), false)
  expect(count(b1.calls, 'gradient')).toBe(count(a1.calls, 'gradient'))
  expect(count(b1.calls, 'gradient')).toBeGreaterThan(4)
  // A limb crossing the plumes: some puffs fade, at least one is unaffected, none of the columns' gradients change.
  plan.age = .6
  const limb = depthView([{x: 640 - 900, y: 360, depth: -500, radius: 900}])
  const a = recorder(), b = recorder()
  paintPlumes(a.ctx, plan, placement(plan), quality(), false)
  paintPlumes(b.ctx, plan, placement(plan, limb), quality(), false)
  expect(count(b.calls, 'gradient')).toBe(count(a.calls, 'gradient'))
  const puffs = (c: typeof a.calls) => count(c, 'fillRect')
  expect(puffs(a.calls)).toBeGreaterThan(0)
  expect(puffs(b.calls)).toBeGreaterThan(0)
  expect(puffs(b.calls)).toBeLessThanOrEqual(puffs(a.calls))
})

test('holds and redraws at one instant give the same picture with depth', () => {
  const depth = depthView([{x: 600, y: 330, depth: -300, radius: 120}, {x: 700, y: 400, depth: 200, radius: 150, fracture: {direction: [0, 0, 1], progress: .4}}])
  const o = createImpactOverlay()
  o.add(event({vz: -.6}), {time: 3, duration: .5, drift: {x: 20, y: 0, z: 0}})
  const shot = () => { const r = recorder(); o.drawAt(r.ctx, 3.2, {...screenView, depth}, false); return r.calls }
  const first = shot()
  o.drawAt(recorder().ctx, 3.2, {...screenView, depth}, false)
  expect(shot()).toEqual(first)
})

test('cost: particle depth is a small share of the overlay frame', () => {
  const spheres = [{x: 560, y: 360, depth: -200, radius: 160}, {x: 760, y: 380, depth: 120, radius: 140, fracture: {direction: [.3, 0, .9] as const, progress: .5}},
    {x: 300, y: 200, depth: -50, radius: 60}]
  const time = (depth?: ImpactDepth) => {
    const o = createImpactOverlay({capacity: 12})
    for (let i = 0; i < 6; i++) o.add(event({seed: 3 + i, x: 520 + 50 * i, vz: (i % 3 - 1) * .5}), {time: i * .03})
    const r = recorder()
    let points = 0
    const t0 = performance.now()
    for (let f = 0; f < 40; f++) {
      const scene = depth && createOcclusionScene(ortho, spheres.map(toView))
      r.calls.length = 0
      o.drawAt(r.ctx, .2 + f / 60, {...screenView, ...(scene ? {depth: {scene, local}} : {})}, false)
      points += scene?.stats.points ?? 0
    }
    return {ms: (performance.now() - t0) / 40, points: points / 40}
  }
  time(); time({} as ImpactDepth)
  const plain = time(), deep = time({} as ImpactDepth)
  console.log(`particle depth: ${deep.points.toFixed(0)} point samples/frame, ${plain.ms.toFixed(2)} ms -> ${deep.ms.toFixed(2)} ms per overlay frame (recording context)`)
  expect(deep.points).toBeGreaterThan(100)
  expect(deep.ms).toBeLessThan(plain.ms * 2 + 4)
})
