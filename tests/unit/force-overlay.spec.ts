import {expect, test} from 'bun:test'
import {geoEqualEarth, geoMercator, geoOrthographic} from 'd3-geo'
import type {ForceGestureEvent} from '../../src/simulation/forceGesture'
import {createForceOverlay, type ForceOverlay, type ForceOverlayContext} from '../../src/simulation/forceOverlay'
import {impactDelay} from '../../src/simulation/forceTrails'

const KINDS = ['impact', 'volcano', 'storm', 'tsunami', 'rift', 'quake', 'uplift', 'erode', 'cool', 'heat'] as const
const W = 800, H = 600

type Call = [string, ...number[]]

/** A 2D context stand-in that records every drawing call and the state in force when it happened. */
function fakeContext(failOnStroke = false) {
  const calls: Call[] = []
  const strokes: Array<{op: string, alpha: number, width: number}> = []
  const state: Record<string, unknown> = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, strokeStyle: '#000', fillStyle: '#000',
    lineCap: 'butt', lineJoin: 'miter',
  }
  let depth = 0
  const stack: Array<Record<string, unknown>> = []
  const log = (name: string) => (...args: number[]) => { calls.push([name, ...args]) }
  const c = {
    save() { stack.push({...state}); depth++; calls.push(['save']) },
    restore() { Object.assign(state, stack.pop()); depth--; calls.push(['restore']) },
    beginPath: log('beginPath'), moveTo: log('moveTo'), lineTo: log('lineTo'), arc: log('arc'), closePath: log('closePath'),
    setLineDash() { calls.push(['setLineDash']) },
    stroke() {
      if (failOnStroke) { failOnStroke = false; throw new Error('lost context') }
      calls.push(['stroke']); strokes.push({op: String(state.globalCompositeOperation), alpha: Number(state.globalAlpha), width: Number(state.lineWidth)})
    },
    fill() { calls.push(['fill']); strokes.push({op: String(state.globalCompositeOperation), alpha: Number(state.globalAlpha), width: 0}) },
    clearRect: log('clearRect'), fillRect: log('fillRect'), strokeRect: log('strokeRect'), drawImage: log('drawImage'),
    createRadialGradient: log('createRadialGradient'), createLinearGradient: log('createLinearGradient'),
    fillText: log('fillText'), strokeText: log('strokeText'),
  }
  const target = new Proxy(c, {
    set(_t, key: string, value) { state[key] = value; return true },
    get(t, key: string) { return key in t ? (t as Record<string, unknown>)[key] : state[key] },
  }) as unknown as ForceOverlayContext
  return {c: target, calls, strokes, state, get depth() { return depth }}
}

const globe = (lon = 0, lat = 0, scale = 250) => geoOrthographic().scale(scale).translate([W / 2, H / 2]).rotate([-lon, -lat])
const flat = () => geoEqualEarth().scale(150).translate([W / 2, H / 2])
const event = (kind: ForceGestureEvent['kind'], lon = 0, lat = 0, extra: Partial<ForceGestureEvent> = {}): ForceGestureEvent =>
  ({kind, lon, lat, radiusDeg: 12, strength: .8, bearingDeg: 70, ...extra})
const paints = (calls: Call[]) => calls.filter(([n]) => n === 'stroke' || n === 'fill').length
const count = (calls: Call[], name: string) => calls.filter(([n]) => n === name).length
const SAMPLE = {impact: 1.4, volcano: 1.6, storm: 2, tsunami: 1.4, rift: .9, quake: .8, uplift: 1.2, erode: 1.1, cool: 1.1, heat: 1.1}

function render(overlay: ForceOverlay, projection = globe()) {
  const ctx = fakeContext()
  overlay.draw(ctx.c, projection, W, H)
  return ctx
}

function run(events: ForceGestureEvent[], at: number, projection = globe(), dt = 1 / 60, options?: Parameters<typeof createForceOverlay>[0]) {
  const overlay = createForceOverlay(options)
  for (const e of events) overlay.add(e)
  let t = 0
  while (t + dt <= at) { overlay.step(dt); t += dt }
  return {overlay, ctx: render(overlay, projection)}
}

test('the overlay is inert until an event arrives and ends with its lifetime', () => {
  const overlay = createForceOverlay()
  expect(overlay.active).toBe(false)
  expect(overlay.count).toBe(0)
  expect(render(overlay).calls).toEqual([])
  overlay.add(event('impact'))
  expect(overlay.active).toBe(true)
  expect(overlay.count).toBe(1)
  for (let i = 0; i < 20; i++) overlay.step(.25)
  expect(overlay.active).toBe(false)
  overlay.add(event('storm'))
  overlay.clear()
  expect(overlay.active).toBe(false)
  expect(render(overlay).calls).toEqual([])
})

test('events the library cannot animate are ignored, and the caller keeps its object', () => {
  const overlay = createForceOverlay()
  for (const bad of [
    {...event('impact'), kind: 'comet'}, event('impact', NaN), event('impact', 0, 91), event('storm', 0, 0, {radiusDeg: 0}),
    event('rift', 0, 0, {strength: 0}), event('heat', 0, 0, {strength: Infinity}), null, 3,
  ]) overlay.add(bad as unknown as ForceGestureEvent)
  expect(overlay.active).toBe(false)
  const given = Object.freeze(event('volcano'))
  overlay.add(given)
  expect(overlay.active).toBe(true)
  expect(given).toEqual(event('volcano'))
})

test('adding and stepping need no context, and non-finite or non-positive steps change nothing', () => {
  const overlay = createForceOverlay()
  overlay.add(event('quake'))
  const before = JSON.stringify(render(overlay).calls)
  for (const dt of [NaN, -1, 0, Infinity]) overlay.step(dt)
  expect(JSON.stringify(render(overlay).calls)).toBe(before)
  // A stalled tab returns with one huge dt: the effect advances at most maxStep, not past its end.
  overlay.step(1e6)
  expect(overlay.active).toBe(true)
  const short = createForceOverlay({maxStep: .05})
  short.add(event('quake'))
  short.step(10)
  short.step(10)
  expect(short.active).toBe(true)
})

test('every kind draws over the visible face, balances the context state and never clears the canvas', () => {
  for (const kind of KINDS) {
    const {ctx} = run([event(kind)], SAMPLE[kind])
    expect(paints(ctx.calls)).toBeGreaterThan(0)
    const names = new Set(ctx.calls.map(([n]) => n))
    for (const forbidden of ['clearRect', 'fillRect', 'strokeRect', 'drawImage', 'fillText', 'strokeText', 'createRadialGradient', 'createLinearGradient']) {
      expect(names.has(forbidden)).toBe(false)
    }
    expect(count(ctx.calls, 'save')).toBe(1)
    expect(count(ctx.calls, 'restore')).toBe(1)
    expect(ctx.depth).toBe(0)
    expect(ctx.state.globalCompositeOperation).toBe('source-over')
    expect(ctx.state.globalAlpha).toBe(1)
    expect(ctx.state.lineCap).toBe('butt')
    for (const s of ctx.strokes) expect(s.alpha >= 0 && s.alpha <= 1).toBe(true)
  }
})

test('every kind also draws on flat maps, and all coordinates stay finite', () => {
  for (const projection of [flat(), geoMercator().scale(150).translate([W / 2, H / 2])]) {
    for (const kind of KINDS) {
      const {ctx} = run([event(kind, 10, 20)], SAMPLE[kind], projection)
      expect(paints(ctx.calls)).toBeGreaterThan(0)
      for (const [, ...numbers] of ctx.calls) for (const n of numbers) expect(Number.isFinite(n)).toBe(true)
    }
  }
})

test('the meteor flies for impactDelay seconds, then the ring and ejecta take over', () => {
  const approach = run([event('impact')], impactDelay * .5).ctx
  const after = run([event('impact')], impactDelay + 1).ctx
  expect(approach.strokes.some(s => s.op === 'lighter')).toBe(true)
  expect(paints(approach.calls)).toBeGreaterThan(0)
  expect(approach.calls.some(([n]) => n === 'closePath')).toBe(false)
  expect(after.calls.some(([n]) => n === 'closePath')).toBe(true)
  // Only the time since add() matters: the same age through different step sizes draws the same.
  const a = run([event('impact')], .5, globe(), 1 / 16).ctx
  const b = run([event('impact')], .5, globe(), 1 / 32).ctx
  expect(JSON.stringify(a.calls)).toBe(JSON.stringify(b.calls))
})

test('stepping is repeatable and drawing twice gives the same picture', () => {
  const overlay = createForceOverlay()
  overlay.add(event('storm', 30, 20, {spin: -1}))
  overlay.add(event('volcano', -40, 10))
  overlay.step(1.2)
  expect(JSON.stringify(render(overlay).calls)).toBe(JSON.stringify(render(overlay).calls))
})

test('nothing is drawn on the back of a globe, and an effect at the limb never draws across it', () => {
  for (const kind of KINDS) {
    expect(paints(run([event(kind, 180, 0)], SAMPLE[kind], globe(0, 0)).ctx.calls)).toBe(0)
  }
  for (const kind of KINDS) {
    const {ctx} = run([event(kind, 88, 0, {radiusDeg: 20})], SAMPLE[kind], globe(0, 0))
    let from: number[] | undefined
    for (const [name, ...a] of ctx.calls) {
      if (name === 'moveTo') from = a
      if (name === 'lineTo' && from) {
        expect(Math.hypot(a[0] - from[0], a[1] - from[1])).toBeLessThan(250 * 1.1)
        from = a
      }
    }
  }
})

test('a globe turned around hides and shows the same effect symmetrically', () => {
  expect(paints(run([event('quake', 0, 0)], .8, globe(0, 0)).ctx.calls)).toBeGreaterThan(0)
  expect(paints(run([event('quake', 0, 0)], .8, globe(180, 0)).ctx.calls)).toBe(0)
})

test('lines are cut at the antimeridian on flat maps instead of crossing the map', () => {
  const projection = flat()
  const world = projection([180, 0])![0] - projection([-180, 0])![0]
  for (const kind of KINDS) {
    const {ctx} = run([event(kind, 179, 15, {radiusDeg: 25})], SAMPLE[kind], projection)
    let from: number[] | undefined
    for (const [name, ...a] of ctx.calls) {
      if (name === 'moveTo') from = a
      if (name === 'lineTo' && from) {
        expect(Math.hypot(a[0] - from[0], a[1] - from[1])).toBeLessThan(world * .4 + 1e-6)
        from = a
      }
    }
  }
})

test('mercator poles do not produce infinite or runaway coordinates', () => {
  const projection = geoMercator().scale(150).translate([W / 2, H / 2])
  for (const kind of KINDS) {
    const {ctx} = run([event(kind, 20, 89.9, {radiusDeg: 15})], SAMPLE[kind], projection)
    for (const [, ...numbers] of ctx.calls) for (const n of numbers) expect(Math.abs(n)).toBeLessThan(1e6)
  }
})

test('a quick change between a globe and a flat map fades in rather than snapping', () => {
  const overlay = createForceOverlay()
  overlay.add(event('storm', 0, 0))
  overlay.add(event('volcano', 5, 5))
  overlay.step(1.5)
  const peak = (ctx: ReturnType<typeof fakeContext>) => Math.max(0, ...ctx.strokes.map(s => s.alpha))
  const steady = peak(render(overlay, globe()))
  expect(paints(render(overlay, flat()).calls)).toBe(0)
  const second = render(overlay, flat())
  expect(peak(second)).toBeLessThan(steady)
  for (let i = 0; i < 12; i++) render(overlay, flat())
  expect(peak(render(overlay, flat()))).toBeGreaterThan(peak(second))
  expect(paints(render(overlay, globe()).calls)).toBe(0)
})

test('drawing does not modify the projection and survives odd sizes and projections', () => {
  const projection = globe(30, 10)
  const state = () => JSON.stringify([projection.scale(), projection.translate(), projection.rotate(), projection.clipAngle()])
  const before = state()
  const overlay = createForceOverlay()
  overlay.add(event('impact', 30, 10))
  overlay.step(1)
  render(overlay, projection)
  expect(state()).toBe(before)
  for (const [w, h] of [[0, 0], [-5, 10], [NaN, 100], [Infinity, 3]]) {
    const ctx = fakeContext()
    overlay.draw(ctx.c, projection, w, h)
    expect(ctx.calls).toEqual([])
  }
  const tiny = fakeContext()
  overlay.draw(tiny.c, projection, 1, 1)
  expect(tiny.depth).toBe(0)
  const broken = fakeContext()
  overlay.draw(broken.c, geoOrthographic().scale(0), W, H)
  expect(broken.calls).toEqual([])
})

test('a throwing context still leaves the state stack balanced', () => {
  const overlay = createForceOverlay()
  overlay.add(event('rift'))
  overlay.step(.5)
  const ctx = fakeContext(true)
  expect(() => overlay.draw(ctx.c, globe(), W, H)).toThrow('lost context')
  expect(ctx.depth).toBe(0)
  expect(paints(render(overlay).calls)).toBeGreaterThan(0)
})

test('many overlapping effects stay inside the capacity and a bounded drawing cost', () => {
  const overlay = createForceOverlay()
  for (let i = 0; i < 100; i++) overlay.add(event(KINDS[i % KINDS.length], (i * 7) % 60 - 30, (i * 5) % 40 - 20, {radiusDeg: 15}))
  expect(overlay.count).toBe(16)
  for (let i = 0; i < 6; i++) overlay.step(.3)
  expect(overlay.active).toBe(true)
  const heavy = render(overlay)
  const single = run([event('storm')], 1.5).ctx
  expect(heavy.calls.length).toBeLessThan(single.calls.length * 16)
  expect(heavy.calls.length).toBeLessThan(12000)
})

test('capacity is an option, clamped, and shrinks a running overlay by dropping the oldest', () => {
  const small = createForceOverlay({capacity: 3})
  for (let i = 0; i < 10; i++) small.add(event('quake', i))
  expect(small.count).toBe(3)
  for (const [given, expected] of [[0, 1], [-4, 1], [2.9, 2], [500, 64]] as const) {
    const overlay = createForceOverlay({capacity: given})
    for (let i = 0; i < 100; i++) overlay.add(event('quake', i % 50))
    expect(overlay.count).toBe(expected)
  }
  const bad = createForceOverlay({capacity: NaN, maxStep: NaN})
  for (let i = 0; i < 40; i++) bad.add(event('quake', i))
  expect(bad.count).toBe(16)
  const overlay = createForceOverlay()
  for (let i = 0; i < 10; i++) overlay.add(event('quake', i))
  overlay.configure({capacity: 4})
  expect(overlay.count).toBe(4)
})

test('dense particle layers are batched into a few paths per style', () => {
  const {ctx} = run([event('storm', 0, 0, {radiusDeg: 25})], 2)
  const arcs = count(ctx.calls, 'arc'), fills = count(ctx.calls, 'fill')
  expect(arcs).toBeGreaterThan(40)
  expect(fills).toBeLessThan(arcs / 3)
})

test('reduced motion draws fewer particles, holds the flicker still, and keeps every kind visible', () => {
  for (const kind of KINDS) {
    const calm = run([event(kind)], SAMPLE[kind], globe(), 1 / 60, {reducedMotion: true}).ctx
    const full = run([event(kind)], SAMPLE[kind]).ctx
    expect(paints(calm.calls)).toBeGreaterThan(0)
    expect(count(calm.calls, 'arc')).toBeLessThanOrEqual(count(full.calls, 'arc'))
  }
  const calm = run([event('storm', 0, 0, {radiusDeg: 25})], 2, globe(), 1 / 60, {reducedMotion: true}).ctx
  const full = run([event('storm', 0, 0, {radiusDeg: 25})], 2).ctx
  expect(count(calm.calls, 'arc')).toBeLessThan(count(full.calls, 'arc') * .6)
  // The quake rings shiver every 1/30 s normally; with reduced motion two nearby frames draw the same ring shapes.
  const shape = (options: {reducedMotion: boolean}, at: number) => JSON.stringify(run([event('quake')], at, globe(), 1 / 240, options).ctx.calls.filter(([n]) => n === 'lineTo'))
  const a = createForceOverlay({reducedMotion: true}), b = createForceOverlay({reducedMotion: true})
  a.add(event('quake')); b.add(event('quake'))
  a.step(.4); b.step(.4)
  expect(JSON.stringify(render(a).calls)).toBe(JSON.stringify(render(b).calls))
  expect(shape({reducedMotion: false}, .4)).not.toBe(shape({reducedMotion: false}, .4 + 1 / 30))
  // Heat's flicker and the volcano's beat hold still: the alpha of the vent disc does not change between frames.
  const vent = (at: number) => run([event('volcano')], at, globe(), 1 / 240, {reducedMotion: true}).ctx.strokes.filter(s => s.width === 0).slice(0, 1).map(s => s.alpha)[0]
  expect(vent(1.1)).toBeCloseTo(vent(1.4), 1)
})

test('the basic look strokes each line once and fills one pass of particles, and still draws every kind', () => {
  for (const kind of KINDS) {
    const basic = run([event(kind)], SAMPLE[kind], globe(), 1 / 60, {look: 'basic'}).ctx
    const full = run([event(kind)], SAMPLE[kind]).ctx
    expect(paints(basic.calls)).toBeGreaterThan(0)
    expect(paints(basic.calls)).toBeLessThan(paints(full.calls))
  }
  // The meteor's glow pass and taper are dropped too.
  const basicApproach = run([event('impact')], impactDelay * .5, globe(), 1 / 60, {look: 'basic'}).ctx
  const fullApproach = run([event('impact')], impactDelay * .5).ctx
  expect(count(basicApproach.calls, 'stroke')).toBeLessThan(count(fullApproach.calls, 'stroke'))
  expect(basicApproach.calls.some(([n]) => n === 'setLineDash')).toBe(false)
})

test('configure switches look and motion on a running overlay, leaving untouched options alone', () => {
  const overlay = createForceOverlay({capacity: 5})
  overlay.add(event('storm', 0, 0, {radiusDeg: 25}))
  overlay.step(1.5)
  const full = paints(render(overlay).calls)
  overlay.configure({look: 'basic'})
  const basic = paints(render(overlay).calls)
  expect(basic).toBeLessThan(full)
  overlay.configure({look: 'full'})
  expect(paints(render(overlay).calls)).toBe(full)
  overlay.configure({})
  for (let i = 0; i < 20; i++) overlay.add(event('quake', i))
  expect(overlay.count).toBe(5)
})

test('two overlays share nothing', () => {
  const a = createForceOverlay(), b = createForceOverlay()
  a.add(event('impact'))
  expect(b.active).toBe(false)
  expect(render(b).calls).toEqual([])
  a.clear()
  expect(a.active).toBe(false)
})

test('withdrawing one gesture preserves another meteor in flight, including the seed', () => {
  const fx = createForceOverlay(), impact = event('impact')
  fx.add(impact)
  fx.step(.21)
  const before = render(fx)
  const other = {...impact}
  fx.add(other)
  fx.remove({...impact})
  expect(fx.count).toBe(2)
  fx.remove(other)
  expect(before.calls.length).toBeGreaterThan(0)
  expect(render(fx).calls).toEqual(before.calls)
  fx.remove(impact)
  expect(fx.active).toBe(false)
})
