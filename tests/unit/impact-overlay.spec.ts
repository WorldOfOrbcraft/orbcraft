import {expect, test} from 'bun:test'
import {createImpactOverlay, IMPACT_LIMITS, materialKind, type ImpactVisual} from '../../src/simulation/impactOverlay'
import {planImpact, CHUNK, PLUME, SPARK} from '../../src/simulation/impactArt/plan'

// A recording 2D context: every call lands in `log`, gradients remember their geometry and stops.
function mockContext(width = 1280, height = 720) {
  const log: string[] = []
  const gradients: {r: number, stops: string[]}[] = []
  let ops = 0
  const state: Record<string, unknown> = {}
  const ctx = new Proxy({
    canvas: {width, height},
    getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    createRadialGradient: (_x0: number, _y0: number, _r0: number, _x1: number, _y1: number, r: number) => {
      const g = {r, stops: [] as string[], addColorStop: (_o: number, c: string) => { g.stops.push(c) }}
      gradients.push(g)
      return g
    },
  } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key in state) return state[key]
      return (...args: number[]) => {
        if (args.some(a => typeof a === 'number' && !Number.isFinite(a))) throw new Error(`${key} got a non-finite argument`)
        if (key === 'stroke' || key === 'fill' || key === 'fillRect') ops++
        log.push(key)
      }
    },
    set(_t, key: string, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${key} = ${value}`)
      state[key] = value; log.push(`${key}=${value}`); return true
    },
  })
  return {ctx: ctx as unknown as CanvasRenderingContext2D, log, gradients, ops: () => ops}
}

const view = {x: 0, y: 0, k: 1}
const hit = (over: Partial<ImpactVisual> = {}): ImpactVisual => ({x: 640, y: 360, vx: 1, vy: 0, radius: 60, speed: 500,
  kind: 'shatter', colorA: '#a88a6a', colorB: '#3a78c0', seed: 11, ...over})

test('invalid events are ignored and the overlay goes idle after its lifetime', () => {
  const o = createImpactOverlay()
  for (const bad of [{radius: 0}, {radius: -1}, {x: NaN}, {speed: -2}, {seed: Infinity}, {vx: NaN}]) o.add(hit(bad))
  expect(o.active).toBe(false)
  o.add(hit())
  expect(o.active).toBe(true)
  const {ctx} = mockContext()
  for (let i = 0; i < 60 * 12; i++) o.draw(ctx, 1 / 60, view, false)
  expect(o.active).toBe(false)
  o.add(hit()); o.clear()
  expect(o.active).toBe(false)
})

test('the picture depends on age only, not on how the time was stepped', () => {
  const a = createImpactOverlay(), b = createImpactOverlay()
  a.add(hit()); b.add(hit())
  const A = mockContext(), B = mockContext()
  for (let i = 0; i < 30; i++) a.draw(mockContext().ctx, 1 / 60, view, false)
  a.draw(A.ctx, 0, view, false)
  b.draw(B.ctx, .5, view, false)
  // Thirty additions of 1/60 differ from 0.5 in the last bits only.
  const round = (log: string[]) => log.map(l => l.replace(/\d+\.\d+/g, n => Number(n).toPrecision(6)))
  expect(round(A.log)).toEqual(round(B.log))
})

test('absolute contacts hold and follow the pair drift on all three axes, regardless of paint rate',()=>{
  const o=createImpactOverlay(), event=hit({z:4})
  const start={time:10,duration:.5,drift:{x:-120,y:12,z:8}}
  o.add(event,start)
  const points:number[][]=[]
  const screen=(p:{x:number,y:number,z?:number})=>{points.push([p.x,p.y,p.z??0]);return p}
  const draw=(at:number)=>{
    points.length=0
    const m=mockContext()
    o.drawAt(m.ctx,at,{...view,screen},false)
    return {log:m.log,stops:m.gradients.map(g=>g.stops),origin:points[0]}
  }
  expect(draw(9.9).log).toHaveLength(0)
  expect(o.stats.drawn).toBe(0)
  draw(10);draw(10.125)
  const held=draw(10.25)
  expect(held.origin).toEqual([610,363,6])
  expect(held.log.length).toBeGreaterThan(10)
  expect(draw(10.25)).toEqual(held)
  const b=createImpactOverlay(), ref=mockContext()
  b.add(hit({x:610,y:363,z:6}));b.draw(ref.ctx,.5,{...view,screen},false)
  expect(held.log).toEqual(ref.log)
  expect(held.stops).toEqual(ref.gradients.map(g=>g.stops))
  draw(10.375);expect(draw(10.25)).toEqual(held)
  draw(9.5);expect(o.active).toBe(false)
  o.add(event,start);expect(draw(10.25)).toEqual(held)
  draw(100)
  expect(o.stats).toEqual({drawn:0,glows:0,quality:1,live:0})
  expect(event).toEqual(hit({z:4}))
})

test('rapid contacts share exposure even with a paint between the expiry of one and birth of another',()=>{
  function record(intermediate:boolean){
    const o=createImpactOverlay()
    o.add(hit(),{time:8,duration:.001})
    if(intermediate){o.drawAt(mockContext().ctx,8.1,view,false);expect(o.active).toBe(false)}
    for(const time of [8.2,8.2,8.215])o.add(hit({seed:7}),{time})
    const m=mockContext()
    o.drawAt(m.ctx,8.25,view,false)
    return m.gradients.map(g=>g.stops)
  }
  const one=record(false)
  expect(one.length).toBeGreaterThan(0)
  expect(record(true)).toEqual(one)
})

test('invalid timing cannot poison the contact clock',()=>{
  const o=createImpactOverlay()
  for (const timing of [{time:NaN},{time:5,duration:0},{time:5,duration:-.3},{time:5,duration:Infinity},{time:5,drift:{x:0,y:NaN}}])
    o.add(hit(),timing)
  expect(o.active).toBe(false)
  o.add(hit(),{time:1})
  const m=mockContext()
  o.drawAt(m.ctx,1.2,view,false)
  const held=mockContext()
  o.drawAt(held.ctx,NaN,view,false)
  expect(held.log).toEqual(m.log)
})

test('the same seed repeats exactly and a different seed changes the picture', () => {
  const draw = (seed: number) => { const o = createImpactOverlay(), m = mockContext(); o.add(hit({seed})); o.draw(m.ctx, .3, view, false); return m.log.join('|') }
  expect(draw(5)).toBe(draw(5))
  expect(draw(5)).not.toBe(draw(6))
})

test('the event object is read, never written', () => {
  const e = Object.freeze(hit({materialA: 'ice', vz: .5, energy: 1e9}))
  const o = createImpactOverlay()
  o.add(e)
  o.draw(mockContext().ctx, .2, view, false)
  expect(e).toEqual(hit({materialA: 'ice', vz: .5, energy: 1e9}))
})

test('many stacked impacts stay inside the hard per-frame budgets', () => {
  const o = createImpactOverlay()
  const kinds = ['merge', 'shatter', 'bounce'] as const
  let worst = 0, worstGlows = 0
  for (let i = 0; i < 40; i++) {
    o.add(hit({seed: i, kind: kinds[i % 3], x: 100 + (i * 97) % 1000, y: 80 + (i * 61) % 560, speed: 900, intensity: 1, materialA: ['rock', 'ice', 'gas', 'star'][i % 4]}))
    const m = mockContext()
    o.draw(m.ctx, 1 / 30, view, false)
    worst = Math.max(worst, m.ops()); worstGlows = Math.max(worstGlows, m.gradients.length)
    expect(o.stats.live).toBeLessThanOrEqual(12)
  }
  expect(worstGlows).toBeLessThanOrEqual(IMPACT_LIMITS.glows)
  // Spark strokes are batched; everything else is bounded by the particle, glow and puff budgets.
  expect(worst).toBeLessThan(IMPACT_LIMITS.chunks * 5 + IMPACT_LIMITS.glows + IMPACT_LIMITS.puffs + 600)
  expect(o.stats.quality).toBeLessThan(1)
})

test('reduced motion has no white flash and no filaments; the full look caps the flash radius', () => {
  const white = (m: ReturnType<typeof mockContext>) => m.gradients.filter(g => g.stops[0].startsWith('rgba(255,250,242'))
  const reduced = createImpactOverlay(), full = createImpactOverlay()
  reduced.add(hit({intensity: 1})); full.add(hit({intensity: 1, radius: 400}))
  const R = mockContext(), F = mockContext()
  reduced.draw(R.ctx, .04, view, true); full.draw(F.ctx, .04, view, false)
  expect(white(R)).toHaveLength(0)
  const flashes = white(F)
  expect(flashes.length).toBeGreaterThan(0)
  // The round flash stays under its fraction of the short side; the thin glint may be longer but not wider.
  expect(Math.min(...flashes.map(g => g.r))).toBeLessThanOrEqual(IMPACT_LIMITS.flashRadius * 720 + 1e-9)
})

test('rapid hits dim each new flash instead of strobing', () => {
  const o = createImpactOverlay()
  const peaks: number[] = []
  for (let i = 0; i < 6; i++) {
    o.add(hit({seed: i, intensity: 1, x: 200 + i * 150}))
    const m = mockContext()
    o.draw(m.ctx, .04, view, false)
    const alpha = m.gradients.filter(g => g.stops[0].startsWith('rgba(255,250,242')).map(g => Number(g.stops[0].split(',')[3].slice(0, -1)))
    peaks.push(Math.max(0, ...alpha))
  }
  expect(peaks[5]).toBeLessThan(peaks[0] * .6)
})

test('kinds, incidence, mass ratio and materials shape the plan', () => {
  const chunks = (e: Partial<ImpactVisual>) => planImpact(hit(e)).chunks.length / CHUNK
  expect(chunks({kind: 'shatter'})).toBeGreaterThan(chunks({kind: 'merge'}))
  expect(chunks({kind: 'merge'})).toBeGreaterThan(chunks({kind: 'bounce'}))
  // Gas and plasma throw no solid fragments.
  expect(planImpact(hit({materialA: 'gas giant', materialB: 'yellow star'})).chunks.every((v, i) => i % CHUNK !== 10 || v >= 1)).toBe(true)
  const grazing = planImpact(hit({normalSpeed: 40})), headOn = planImpact(hit({normalSpeed: 500}))
  expect(grazing.oblique).toBeGreaterThan(.99)
  expect(headOn.oblique).toBeLessThan(.01)
  expect(grazing.lobe).toBeLessThan(headOn.lobe)
  // A small impactor into a big body throws a cone back toward itself, wider in reach.
  const small = planImpact(hit({radius: 10, radiusA: 10, radiusB: 100, intensity: .7})), equal = planImpact(hit({intensity: .7}))
  expect(small.lobe).toBeGreaterThan(Math.PI / 2)
  expect(small.reach).toBeGreaterThan(equal.reach)
  expect(planImpact(hit({intensity: 1})).sparks.length / SPARK).toBeGreaterThan(planImpact(hit({intensity: .1})).sparks.length / SPARK)
  expect(materialKind('forest')).toBe('rock')
  expect(materialKind('ore vein')).toBe('metal')
  expect([materialKind('Ice moon'), materialKind('ocean world'), materialKind('Gas Giant'), materialKind('red dwarf star'), materialKind('molten'), materialKind('iron core'), materialKind('???')])
    .toEqual(['ice', 'ocean', 'gas', 'star', 'lava', 'metal', 'rock'])
})

test('a 3D view projects through view.screen and foreshortens hits along the line of sight', () => {
  const calls: unknown[] = []
  const screen = (q: {x: number, y: number, z?: number}) => { calls.push(q); return {x: 640 + q.x * .5, y: 360 + q.y * .5} }
  const o = createImpactOverlay()
  o.add(hit({x: 0, y: 0, z: 10, vx: 0, vy: .1, vz: 1}))
  const m = mockContext()
  o.draw(m.ctx, .2, {x: 0, y: 0, k: 1, screen}, false)
  expect(calls.length).toBeGreaterThanOrEqual(3)
  expect(m.ops()).toBeGreaterThan(10)
  // Off-screen impacts are culled.
  const far = createImpactOverlay(), n = mockContext()
  far.add(hit({x: 1e6}))
  far.draw(n.ctx, .2, view, false)
  expect(n.ops()).toBe(0)
})

// A pinhole view at close range: one contact unit spans `P` px around the screen centre.
const pov = (P: number) => ({x: 0, y: 0, k: 1, screen: (q: {x: number, y: number}) => ({x: 640 + q.x * P, y: 360 + q.y * P}),
  perspective: {project: () => ({x: 640, y: 360, k: P, depth: 1}), vector: (v: {x: number, y: number, z?: number}) => ({x: v.x * .7, y: v.y * .7, z: v.z ?? 0})}})

// Records every straight segment (moveTo/lineTo pairs) of the frame.
function segmentContext() {
  const segs: number[] = []
  let last: number[] | null = null
  const ctx = new Proxy({canvas: {width: 1280, height: 720}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1}),
    createRadialGradient: () => ({addColorStop() {}}),
    moveTo: (x: number, y: number) => { last = [x, y] },
    lineTo: (x: number, y: number) => { if (last) segs.push(Math.hypot(x - last[0], y - last[1])); last = [x, y] },
  } as Record<string, unknown>, {get: (t, k: string) => k in t ? t[k] : () => {}, set: () => true})
  return {ctx: ctx as unknown as CanvasRenderingContext2D, segs}
}

test('close up, spray and fragment wakes are short drops, not needles across the frame', () => {
  for (const age of [.03, .08, .15, .4]) {
    const o = createImpactOverlay(), m = segmentContext()
    o.add(hit({x: 0, y: 0, vz: .6, intensity: 1, radius: 1, materialA: 'iron core'}))
    o.draw(m.ctx, age, pov(400), false)
    expect(m.segs.length).toBeGreaterThan(20)
    // 720 px short side: no straight streak longer than about a tenth of it.
    expect(Math.max(...m.segs)).toBeLessThan(.1 * 720)
  }
})

test('projected chips borrow a bounded set of parent fragments, including ice with no orange emission',()=>{
  const ids=new Set<number>()
  let icy=0, hot=0, acquired=0
  const o=createImpactOverlay({fragmentPainter:()=>{
    acquired++
    return {draw(_ctx,body,x,y,r,pose) {
      ids.add(body.id)
      expect([x,y,r,pose!.angle,pose!.heat,...Object.values(pose!.light!)].every(Number.isFinite)).toBe(true)
      expect(r).toBeGreaterThan(0)
      if(body.material==='ice'){icy++;expect(pose!.heat).toBe(0)}
      else if(pose!.heat!>0)hot++
    }}
  }})
  const {ctx}=mockContext()
  o.add(hit({x:0,y:0,radius:1,intensity:1,materialA:'rock',materialB:'ice'}))
  for(let i=0;i<8;i++)o.draw(ctx,.04,pov(180),false)
  expect(acquired).toBe(8)
  expect(icy).toBeGreaterThan(0)
  expect(hot).toBeGreaterThan(0)
  expect(ids.size).toBeLessThanOrEqual(12)
})

test('plumes follow the strongest fingers, and their colour tells the materials apart', () => {
  const shatter = planImpact(hit({intensity: .8})), bounce = planImpact(hit({intensity: .8, kind: 'bounce'}))
  expect(shatter.plumes.length / PLUME).toBeGreaterThan(bounce.plumes.length / PLUME)
  expect(shatter.plumes.length / PLUME).toBeGreaterThanOrEqual(3)
  expect(shatter.life).toBeGreaterThan(1.5)
  // Unit-radius gradients are the reusable plume and shock volumes; read their inner colours.
  const tone = (material: string) => {
    const o = createImpactOverlay(), m = mockContext()
    o.add(hit({materialA: material, materialB: material, intensity: .8, seed: 3}))
    o.draw(m.ctx, .5, view, false)
    const inner = m.gradients.filter(g => g.r === 1).map(g => g.stops[0].slice(5).split(',').map(Number))
    expect(inner.length).toBeGreaterThan(3)
    return inner.reduce((s, c) => s + (c[2] - c[0]), 0) / inner.length
  }
  // Ice throws blue-white steam, rock brown smoke and orange-lit rock vapour.
  expect(tone('ice')).toBeGreaterThan(10)
  expect(tone('rock')).toBeLessThan(-20)
})

test('overlapping fresh hits share one exposure instead of adding up to white', () => {
  const light = (n: number) => {
    const o = createImpactOverlay(), m = mockContext()
    for (let i = 0; i < n; i++) o.add(hit({seed: 30 + i, intensity: 1}))
    o.draw(m.ctx, .25, view, false)
    let sum = 0
    for (const l of m.log) {
      const c = /^strokeStyle=rgba\(.*,([\d.]+)\)$/.exec(l)
      if (c) sum += Number(c[1])
    }
    return sum
  }
  expect(light(4)).toBeLessThan(light(1) * 4 * .65)
})

test('reduced motion keeps the plumes but stills their roll and dims them', () => {
  const run = (reduced: boolean, age: number) => {
    const o = createImpactOverlay(), m = mockContext()
    o.add(hit({intensity: .8, materialA: 'ocean', materialB: 'rock'}))
    o.draw(m.ctx, age, view, reduced)
    return m.log.filter(l => l.startsWith('globalAlpha=')).map(l => Number(l.slice(12))).filter(a => a < 1)
  }
  const full = run(false, .6), calm = run(true, .6)
  expect(calm.length).toBeGreaterThan(0)
  expect(calm.length).toBeLessThan(full.length)
  expect(Math.max(...calm)).toBeLessThan(Math.max(...full))
})

// Records polylines (moveTo, lineTo…, optional closePath), and how closed paths are filled or outlined.
function pathContext() {
  const lines: {pts: number[][], closed: boolean}[] = []
  const closedFills: string[] = []
  let outlined = 0, composite = 'source-over'
  let cur: {pts: number[][], closed: boolean} | null = null
  const ctx = new Proxy({canvas: {width: 1280, height: 720}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1}),
    createRadialGradient: () => ({addColorStop() {}}),
    beginPath: () => { cur = null },
    moveTo: (x: number, y: number) => { cur = {pts: [[x, y]], closed: false}; lines.push(cur) },
    lineTo: (x: number, y: number) => { cur?.pts.push([x, y]) },
    closePath: () => { if (cur) cur.closed = true },
    fill: () => { if (cur?.closed) closedFills.push(composite) },
    stroke: () => { if (cur?.closed) outlined++ },
  } as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : () => {},
    set: (_t, k: string, v) => { if (k === 'globalCompositeOperation') composite = v; return true },
  })
  return {ctx: ctx as unknown as CanvasRenderingContext2D, lines, closedFills, outlined: () => outlined}
}

test('the shock front and ejecta sheet are never drawn as a ring or a long arc around the contact', () => {
  for (const kind of ['shatter', 'merge', 'bounce'] as const) for (const age of [.08, .2, .45]) {
    const o = createImpactOverlay(), m = pathContext()
    o.add(hit({kind, intensity: 1, seed: 4}))
    o.draw(m.ctx, age, view, false)
    for (const line of m.lines) {
      if (line.closed || line.pts.length < 3) continue
      let sweep = 0
      for (let i = 1; i < line.pts.length; i++) {
        const a0 = Math.atan2(line.pts[i - 1][1] - 360, line.pts[i - 1][0] - 640), a1 = Math.atan2(line.pts[i][1] - 360, line.pts[i][0] - 640)
        sweep += Math.abs(Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)))
      }
      expect(sweep).toBeLessThan(Math.PI / 2)
    }
  }
})

test('no branching discharge filaments are drawn, at any severity', () => {
  for (const age of [.03, .1, .25]) {
    const o = createImpactOverlay(), m = pathContext()
    o.add(hit({intensity: 1, materialA: 'iron core', materialB: 'rock'}))
    o.draw(m.ctx, age, view, false)
    // Filaments were open polylines of up to ten points out of the contact; everything open now is a two-point streak.
    expect(m.lines.filter(l => !l.closed && l.pts.length > 2)).toHaveLength(0)
  }
})

test('fragments are solid blocks without outlines, and ice never turns into translucent light', () => {
  for (const material of ['ice moon', 'rock', 'iron core']) {
    const o = createImpactOverlay(), m = pathContext()
    o.add(hit({intensity: 1, materialA: material, materialB: material, seed: 9}))
    o.draw(m.ctx, .35, {x: 0, y: 0, k: 1}, false)
    expect(m.closedFills.length).toBeGreaterThan(6)
    expect(m.outlined()).toBe(0)
    expect(m.closedFills.filter(c => c === 'screen')).toHaveLength(0)
    // Every fragment body occludes: most closed fills are opaque paint, not added light.
    expect(m.closedFills.filter(c => c === 'source-over').length).toBeGreaterThanOrEqual(m.closedFills.length * .6)
  }
})
