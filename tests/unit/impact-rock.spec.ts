import {expect, test} from 'bun:test'
import {BEARINGS, createImpactRockPainter, heatPixels, litPixels, RIM_MAX, RIM_MIN, rockField, rockLevel, rockLook, rockShape, SPRITE_PAD, type ImpactRockBody} from '../../src/simulation/impactRock'

// A recording 2D context: calls land in `log`; gradients accept stops; state is kept per save level.
function mockContext(scale = 1, pixels = false) {
  const log: string[] = []
  let depth = 0, maxDepth = 0
  const state: Record<string, unknown> = {globalAlpha: 1, globalCompositeOperation: 'source-over'}
  const stack: Record<string, unknown>[] = []
  const gradient = () => ({addColorStop() {}})
  const base: Record<string, unknown> = {
    getTransform: () => ({a: scale, b: 0, c: 0, d: scale, e: 0, f: 0}),
    createLinearGradient: gradient, createRadialGradient: gradient,
    ...(pixels ? {createImageData: (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)}), putImageData: () => { log.push('putImageData') }} : {}),
    save: () => { depth++; maxDepth = Math.max(maxDepth, depth); stack.push({...state}); log.push('save') },
    restore: () => { depth--; Object.assign(state, stack.pop()); log.push('restore') },
  }
  const ctx = new Proxy(base, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key in state) return state[key]
      return (...args: unknown[]) => { log.push(key + (key === 'drawImage' ? ':' + (args[0] as {id: number}).id : '')) }
    },
    set(_t, key: string, value) { state[key] = value; return true },
  }) as unknown as CanvasRenderingContext2D
  return {ctx, log, state, depth: () => depth, maxDepth: () => maxDepth}
}

function factory(pixels = false) {
  const made: {id: number, width: number, height: number}[] = []
  const create = (width: number, height: number) => {
    const surface = {id: made.length, width, height, getContext: () => mockContext(1, pixels).ctx}
    made.push(surface)
    return surface as unknown as OffscreenCanvas
  }
  return {made, create}
}

const BODY: ImpactRockBody = {id: 7, seed: 4242, material: 'rock', color: '#386c54', accent: '#9bcf72', shadow: '#1c4035', atmosphere: .65}

test('every outline vertex stays inside the collision radius and the fragment fills most of it', () => {
  for (let seed = 1; seed < 120; seed++) for (let level = 0; level <= 4; level++) {
    const s = rockShape(seed * 7919, seed, level)
    for (let i = 0; i < s.outline.length; i += 2) {
      const d = Math.hypot(s.outline[i], s.outline[i + 1])
      expect(d).toBeLessThanOrEqual(RIM_MAX + 1e-6)
      expect(d).toBeGreaterThanOrEqual(RIM_MIN - 1e-6)
    }
    expect(s.meanRadius).toBeGreaterThan(.72)
    expect(s.outline.length / 2).toBe(s.majors.length << level)
  }
})

test('shapes are deterministic, differ per fragment and refine instead of reshaping', () => {
  expect(rockShape(99, 3, 3).outline).toEqual(rockShape(99, 3, 3).outline)
  expect(rockShape(99, 3, 3).outline).not.toEqual(rockShape(99, 4, 3).outline)
  for (let id = 0; id < 30; id++) {
    const coarse = rockShape(5150, id, 2), fine = rockShape(5150, id, 3)
    for (let v = 0; v < coarse.outline.length / 2; v++) {
      expect(fine.outline[v * 4]).toBe(coarse.outline[v * 2])
      expect(fine.outline[v * 4 + 1]).toBe(coarse.outline[v * 2 + 1])
    }
    expect(fine.facets.length).toBe(coarse.facets.length)
  }
})

const inside = (pts: ArrayLike<number>, x: number, y: number) => {
  let c = false
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c
  }
  return c
}

test('facets face the viewer and tile the silhouette', () => {
  let covered = 0, total = 0
  for (let id = 0; id < 40; id++) {
    const s = rockShape(777, id, 3)
    for (const f of s.facets) {
      expect(Math.hypot(...f.normal)).toBeCloseTo(1, 5)
      expect(f.normal[2]).toBeGreaterThan(0)
    }
    expect(s.facets.length).toBeGreaterThanOrEqual(8)
    expect(s.facets.length).toBeLessThanOrEqual(16)
    for (let gx = -1; gx <= 1; gx += .05) for (let gy = -1; gy <= 1; gy += .05) {
      if (!inside(s.outline, gx, gy)) continue
      total++
      if (s.facets.some(f => inside(f.points, gx, gy))) covered++
    }
  }
  expect(covered / total).toBeGreaterThan(.985)
})

test('looks follow the material family', () => {
  expect(rockLook({material: 'magma magma', color: '#d24a2a'}).glowFloor).toBeGreaterThan(0)
  expect(rockLook({material: 'gas gas', color: '#c8a070'}).soft).toBe(true)
  expect(rockLook({material: 'star', color: '#ffd070'}).soft).toBe(true)
  const ice = rockLook({material: 'ice ice', color: '#cfe8ff'})
  expect(ice.gloss).toBeGreaterThan(rockLook(BODY).gloss)
  expect(ice.heatGain).toBeLessThan(1)
  expect(rockLook({material: 'rock metal', color: '#888'}).kind).toBe('metal')
  expect(rockLook({...BODY, atmosphere: undefined, material: 'rock desert'}).atmosphere).toBe(0)
  expect(rockLevel(3)).toBe(0); expect(rockLevel(200)).toBe(4)
})

test('vector fallback: a fragment bakes once and later frames only shade and blit', () => {
  const {made, create} = factory()
  const painter = createImpactRockPainter({createCanvas: create})
  const m = mockContext(2)
  painter.draw(m.ctx, BODY, 100, 100, 40, {angle: .3, heat: 0})
  expect(painter.stats.bakes).toBe(1)
  expect(made[made.length - 1].width).toBe(Math.ceil(Math.min(220, 2 ** (Math.ceil(Math.log2(80) * 3) / 3)) * SPRITE_PAD * 2))
  m.log.length = 0
  for (let f = 0; f < 30; f++) painter.draw(m.ctx, BODY, 100 + f, 100, 40, {angle: f * .2})
  expect(painter.stats.bakes).toBe(1)
  expect(painter.stats.hits).toBe(30)
  // Per frame: one blit, at most one fill per facet, a terminator and a rim, and no new path work beyond those.
  const perFrame = m.log.filter(k => k === 'fill' || k === 'stroke').length / 30
  expect(perFrame).toBeLessThanOrEqual(18)
  expect(m.log.filter(k => k.startsWith('drawImage')).length).toBe(30)
  expect(m.depth()).toBe(0)
})

test('vector fallback: heat cross-fades two baked emissive sprites without re-baking the body', () => {
  const {create} = factory()
  const painter = createImpactRockPainter({createCanvas: create})
  const m = mockContext()
  for (let i = 0; i <= 20; i++) painter.draw(m.ctx, BODY, 50, 50, 60, {heat: i / 20})
  expect(painter.stats.bakes).toBe(3)
  expect(m.state.globalAlpha).toBe(1)
  expect(m.state.globalCompositeOperation).toBe('source-over')
})

test('the caller opacity multiplies every layer and is restored', () => {
  const {create} = factory()
  const painter = createImpactRockPainter({createCanvas: create})
  const m = mockContext()
  m.state.globalAlpha = .4
  painter.draw(m.ctx, BODY, 50, 50, 60, {heat: 1})
  expect(m.state.globalAlpha).toBe(.4)
})

test('tiny fragments are flecks or chips with no sprite', () => {
  const {made, create} = factory()
  const painter = createImpactRockPainter({createCanvas: create})
  const m = mockContext()
  for (let id = 0; id < 200; id++) painter.draw(m.ctx, {...BODY, id}, id, 0, id % 2 ? 1.5 : 4, {angle: id, heat: .6})
  expect(made.length).toBe(0)
  expect(painter.stats.flecks).toBe(100)
  expect(painter.stats.chips).toBe(100)
  expect(m.log.filter(k => k === 'fill' || k === 'fillRect').length).toBeLessThanOrEqual(300)
})

test('the sprite cache stays within its pixel and entry bounds', () => {
  const {create} = factory()
  const painter = createImpactRockPainter({createCanvas: create, maxPixels: 4e5, maxEntries: 12, now: () => 0})
  const m = mockContext()
  let t = 0
  const timed = createImpactRockPainter({createCanvas: create, maxPixels: 4e5, maxEntries: 12, now: () => (t += 20)})
  for (let id = 0; id < 80; id++) {
    painter.draw(m.ctx, {...BODY, id}, 0, 0, 20 + id, {heat: .5})
    timed.draw(m.ctx, {...BODY, id}, 0, 0, 20 + id, {heat: .5})
  }
  for (const p of [painter, timed]) {
    expect(p.stats.pixels).toBeLessThanOrEqual(4e5)
    expect(p.stats.entries).toBeLessThanOrEqual(12)
  }
})

test('vector fallback: zooming within the bake budget reuses a nearby size instead of baking every step', () => {
  const {create} = factory()
  const painter = createImpactRockPainter({createCanvas: create, bakesPerFrame: 1, now: () => 0})
  const m = mockContext()
  painter.draw(m.ctx, BODY, 0, 0, 50)
  for (let r = 51; r < 100; r++) painter.draw(m.ctx, BODY, 0, 0, r)
  // Four size steps between 50 and 100 px; within one frame window only the first bakes.
  expect(painter.stats.bakes).toBe(1)
  expect(painter.stats.standIns + painter.stats.hits).toBe(49)
  expect(painter.stats.standIns).toBeGreaterThan(20)
  let t = 0
  const later = createImpactRockPainter({createCanvas: create, bakesPerFrame: 1, now: () => (t += 16)})
  for (let r = 50; r < 100; r++) later.draw(m.ctx, BODY, 0, 0, r)
  expect(later.stats.bakes).toBe(4)
})

test('without a canvas factory it draws directly and stays balanced', () => {
  const painter = createImpactRockPainter({createCanvas: () => null})
  const m = mockContext()
  painter.draw(m.ctx, {...BODY, material: 'gas', color: '#c8a070'}, 0, 0, 40, {heat: .4})
  painter.draw(m.ctx, BODY, 0, 0, 40, {heat: .4})
  painter.draw(m.ctx, BODY, 0, 0, Number.NaN)
  expect(painter.stats.direct).toBe(2)
  expect(m.depth()).toBe(0)
})

test('vector fallback: a burst of new fragments bakes over several frames and shows lit chips meanwhile', () => {
  const {create} = factory()
  let t = 0
  const painter = createImpactRockPainter({createCanvas: create, now: () => t})
  const m = mockContext()
  for (let id = 0; id < 20; id++) painter.draw(m.ctx, {...BODY, id}, 0, 0, 60)
  expect(painter.stats.bakes).toBe(3)
  expect(painter.stats.deferred).toBe(17)
  for (let frame = 1; frame < 10; frame++) {
    t += 16
    for (let id = 0; id < 20; id++) painter.draw(m.ctx, {...BODY, id}, 0, 0, 60)
  }
  expect(painter.stats.bakes).toBe(20)
  expect(m.depth()).toBe(0)
})

// ---- per-pixel path ----
const ROCK = rockLook(BODY), ICE = rockLook({material: 'ice', color: '#cfe8ff'}), LAVA = rockLook({material: 'magma', color: '#d24a2a'})
const lum = (d: Uint8ClampedArray, i: number) => .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]

test('facet planes pass through their own corners', () => {
  const s = rockShape(31, 5, 3)
  for (const f of s.facets) expect(Number.isFinite(f.offset)).toBe(true)
  // The main facets hold their first outline vertex at the major height (0.1–0.2), so the plane height there is small.
  const f = s.facets[0], [nx, ny, nz] = f.normal, z = (f.offset - nx * f.points[0] - ny * f.points[1]) / nz
  expect(z).toBeGreaterThan(-.01); expect(z).toBeLessThan(.3)
})

test('the field is deterministic and covers exactly the silhouette', () => {
  const shape = rockShape(4242, 7, 3)
  const a = rockField(shape, ROCK, 99, 48), b = rockField(shape, ROCK, 99, 48)
  expect(a.idx).toEqual(b.idx); expect(a.ar).toEqual(b.ar); expect(a.heat).toEqual(b.heat)
  const k = a.k, c0 = a.side / 2
  for (let j = 0; j < a.idx.length; j += 7) {
    const i = a.idx[j], x = i % a.side, y = (i - x) / a.side
    expect(Math.hypot((x + .5 - c0) / k, (y + .5 - c0) / k)).toBeLessThanOrEqual(RIM_MAX + 1.5 / k)
  }
  let area = 0
  for (const i of a.idx) area += a.cov[i]
  // Coverage area matches the outline polygon's area.
  let poly = 0
  const o = shape.outline
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) poly += o[j] * o[i + 1] - o[i] * o[j + 1]
  expect(area / (k * k)).toBeCloseTo(Math.abs(poly) / 2, 1)
})

test('lighting follows the light: the lit side swaps when the light turns round', () => {
  const f = rockField(rockShape(4242, 7, 3), ROCK, 99, 48)
  const left = litPixels(f, -.8, 0, .6), right = litPixels(f, .8, 0, .6)
  let l = 0, r = 0
  const c0 = f.side / 2
  for (const i of f.idx) {
    const x = i % f.side
    const d = lum(left, i * 4) - lum(right, i * 4)
    if (x < c0 - f.k * .3) l += d; else if (x > c0 + f.k * .3) r += d
  }
  expect(l).toBeGreaterThan(0); expect(r).toBeLessThan(0)
  // Real shadow: the dark side is much darker than the lit side, not a uniform wash.
  let lit = 0, dark = 0, nl = 0, nd = 0
  for (const i of f.idx) { const x = i % f.side; if (x < c0 - f.k * .4) { lit += lum(left, i * 4); nl++ } else if (x > c0 + f.k * .4) { dark += lum(left, i * 4); nd++ } }
  expect(lit / nl).toBeGreaterThan(1.6 * dark / nd)
})

test('rock surfaces carry fine relief rather than flat facets', () => {
  const f = rockField(rockShape(4242, 7, 4), ROCK, 99, 120)
  const img = litPixels(f, -.5, -.6, .62)
  // Mean absolute luminance step between horizontal neighbours inside the rock.
  let sum = 0, n = 0
  for (const i of f.idx) if (f.cov[i] === 1 && f.cov[i + 1] === 1) { sum += Math.abs(lum(img, i * 4) - lum(img, i * 4 + 4)); n++ }
  expect(sum / n).toBeGreaterThan(2)
})

test('heat stays inside the silhouette and differs by material', () => {
  for (const look of [ROCK, ICE, LAVA]) {
    const f = rockField(rockShape(77, 3, 3), look, 5, 40)
    const hot = heatPixels(f, () => [255, 200, 120], .2, 1)
    for (let i = 0; i < f.cov.length; i++) if (f.cov[i] === 0) expect(hot[i * 4 + 3]).toBe(0)
  }
  const mean = (look: typeof ROCK) => { const f = rockField(rockShape(77, 3, 3), look, 5, 40); return f.heat.reduce((a, b) => a + b, 0) / f.heat.length }
  expect(mean(LAVA)).toBeGreaterThan(mean(ROCK))
})

test('neighbouring size steps show the same rock', () => {
  const shape = rockShape(4242, 7, 3)
  const tone = (R: number) => {
    const f = rockField(shape, ROCK, 99, R), img = litPixels(f, -.5, -.6, .62)
    // Mean colour of four quadrants.
    const q = [0, 0, 0, 0], n = [0, 0, 0, 0], c0 = f.side / 2
    for (const i of f.idx) { const x = i % f.side, y = (i - x) / f.side, k = (x < c0 ? 0 : 1) + (y < c0 ? 0 : 2); q[k] += lum(img, i * 4) * f.cov[i]; n[k] += f.cov[i] }
    return q.map((v, k) => v / n[k])
  }
  const a = tone(40), b = tone(50)
  for (let k = 0; k < 4; k++) expect(Math.abs(a[k] - b[k])).toBeLessThan(12)
})

test('pixel path: a fragment bakes one field and lit bearings, then frames only blit', () => {
  const {create} = factory(true)
  const painter = createImpactRockPainter({createCanvas: create, bakeBudget: Infinity})
  const m = mockContext(2, true)
  painter.draw(m.ctx, BODY, 100, 100, 40, {angle: .3})
  expect(painter.stats.fields).toBe(1)
  for (let f = 0; f < 200; f++) painter.draw(m.ctx, BODY, 100, 100, 40, {angle: f * .05})
  expect(painter.stats.fields).toBe(1)
  expect(painter.stats.bakes).toBeLessThanOrEqual(BEARINGS)
  m.log.length = 0
  for (let f = 0; f < 50; f++) painter.draw(m.ctx, BODY, 100, 100, 40, {angle: f * .05})
  expect(m.log.filter(k => k === 'fill' || k === 'stroke' || k === 'putImageData').length).toBe(0)
  const blits = m.log.filter(k => k.startsWith('drawImage')).length
  expect(blits).toBeGreaterThanOrEqual(50); expect(blits).toBeLessThanOrEqual(100)
  expect(m.depth()).toBe(0)
})

test('pixel path: blending at partial opacity restores the caller state', () => {
  const {create} = factory(true)
  const painter = createImpactRockPainter({createCanvas: create, bakeBudget: Infinity})
  const m = mockContext(1, true)
  m.state.globalAlpha = .4
  for (let f = 0; f < 20; f++) painter.draw(m.ctx, BODY, 50, 50, 60, {angle: f * .1, heat: f / 20})
  expect(m.state.globalAlpha).toBe(.4)
  expect(m.state.globalCompositeOperation).toBe('source-over')
  expect(m.log.filter(k => k.startsWith('drawImage')).length).toBeGreaterThan(20)
})

test('pixel path: large bakes spread over frames under the work budget and stand in meanwhile', () => {
  const {create} = factory(true)
  let t = 0
  const painter = createImpactRockPainter({createCanvas: create, now: () => t})
  const m = mockContext(1, true)
  painter.draw(m.ctx, BODY, 0, 0, 200)
  let frames = 1
  while (painter.stats.bakes === 0 && frames < 60) { t += 16; painter.draw(m.ctx, BODY, 0, 0, 200); frames++ }
  expect(frames).toBeGreaterThan(1)
  expect(painter.stats.bakes).toBeGreaterThan(0)
  // Zooming to the next size step keeps showing the cached one while the new field bakes.
  const before = painter.stats.standIns
  t += 16; painter.draw(m.ctx, BODY, 0, 0, 150)
  expect(painter.stats.standIns).toBeGreaterThan(before)
  expect(m.depth()).toBe(0)
})

test('pixel path: the cache stays within its pixel and entry bounds', () => {
  const {create} = factory(true)
  let t = 0
  const painter = createImpactRockPainter({createCanvas: create, maxPixels: 4e5, maxEntries: 12, bakeBudget: Infinity, now: () => (t += 20)})
  const m = mockContext(1, true)
  for (let id = 0; id < 40; id++) painter.draw(m.ctx, {...BODY, id}, 0, 0, 20 + id * 2, {heat: .5, angle: id})
  expect(painter.stats.pixels).toBeLessThanOrEqual(4e5)
  expect(painter.stats.entries).toBeLessThanOrEqual(12)
})

test('a close first frame already has rock relief, then a paused shot settles without a size flash', () => {
  const {create} = factory(true)
  const painter = createImpactRockPainter({createCanvas: create, now: () => 0})
  const m = mockContext(1, true)
  function pass(r: number) {
    painter.beginFrame()
    for (let id = 0; id < 5; id++) painter.draw(m.ctx, {...BODY, id}, 0, 0, r, {angle: .5, heat: .7})
  }
  pass(460)
  expect(painter.pending).toBe(true)
  expect(painter.stats.previews).toBe(5)
  expect(m.log.filter(l => l.startsWith('drawImage'))).toHaveLength(5)
  expect(m.log).not.toContain('fill')
  for (let i = 0; i < 100 && painter.pending; i++) pass(460)
  expect(painter.pending).toBe(false)
  expect(painter.stats.fields).toBe(5)
  const before = painter.stats.bakes
  pass(1170)
  expect(painter.stats.bakes).toBe(before)
  expect(painter.stats.deferred).toBe(0)
  expect(m.depth()).toBe(0)
})

test('preview budget is separate, and the offline clock has no transient frames', () => {
  const {create} = factory(true)
  const m = mockContext(1, true)
  for (const full of [false, true]) {
    const limit = full ? Infinity : 1
    const painter = createImpactRockPainter({createCanvas: create, now: () => 0, previewLimit: 2, bakesPerFrame: limit, bakeBudget: limit})
    painter.beginFrame()
    for (let id = 0; id < 10; id++) painter.draw(m.ctx, {...BODY, id}, 0, 0, 64, {heat: .8})
    expect(painter.stats.previews).toBe(full ? 0 : 2)
    expect(painter.stats.deferred).toBe(full ? 0 : 8)
    expect(painter.pending).toBe(!full)
    painter.clear()
    expect(painter.pending).toBe(false)
  }
})
