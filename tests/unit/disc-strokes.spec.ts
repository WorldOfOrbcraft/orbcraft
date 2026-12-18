import {describe, expect, test} from 'bun:test'
import {StrokeHistory, StrokeLedger, StrokeUniforms, strokePasses, strokeRect} from '../../src/gpu/discs/strokes'
import type {PlanetDiscStroke} from '../../src/gpu/planetDiscs'

const stroke = (i: number, extra: Partial<PlanetDiscStroke> = {}): PlanetDiscStroke => ({
  lon: (i * 37) % 360 - 180, lat: ((i * 23) % 150) - 75, radius: .03, color: '#ff8800', strength: 1, mode: 'paint', ...extra,
})
const list = (n: number) => Array.from({length: n}, (_, i) => stroke(i))

function history(idle = 3) {
  const live = new Set<number>()
  let next = 0
  const released: number[] = []
  const cache = new StrokeHistory<number>({
    create: () => { live.add(next); return next++ },
    release: handle => { live.delete(handle); released.push(handle) },
  }, {idle})
  return {cache, live, released}
}

describe('stroke texel bounds', () => {
  test('a small cap stays local and covers its own centre', () => {
    const rect = strokeRect(stroke(0, {lon: 10, lat: 20}), 1024, 512)!
    const x = (10 / 360 + .5) * 1024
    const y = (20 / 180 + .5) * 512
    expect(rect.x0).toBeLessThan(x)
    expect(rect.x1).toBeGreaterThan(x)
    expect(rect.y0).toBeLessThan(y)
    expect(rect.y1).toBeGreaterThan(y)
    expect(rect.x1 - rect.x0).toBeLessThan(40)
  })
  test('pole caps and antimeridian caps take whole rows', () => {
    for (const s of [stroke(0, {lat: 89}), stroke(0, {lat: -90}), stroke(0, {lon: 179.5, lat: 0}), stroke(0, {lon: -180, lat: 10})]) {
      const rect = strokeRect(s, 1024, 512)!
      expect(rect.x0).toBe(0)
      expect(rect.x1).toBe(1024)
    }
    expect(strokeRect(stroke(0, {lat: 89}), 1024, 512)!.y1).toBe(512)
    expect(strokeRect(stroke(0, {lat: -90}), 1024, 512)!.y0).toBe(0)
  })
  test('longitude beyond a turn maps to the same texels', () => {
    expect(strokeRect(stroke(0, {lon: 370, lat: 5}), 1024, 512)).toEqual(strokeRect(stroke(0, {lon: 10, lat: 5}), 1024, 512))
  })
  test('every texel a cap touches lies inside its rectangle', () => {
    for (const s of [stroke(0, {lon: 33, lat: 61, radius: .2}), stroke(0, {lon: -120, lat: -40, radius: .4})]) {
      const rect = strokeRect(s, 256, 128)!
      const cosR = Math.cos(2 * s.radius)
      const c = [Math.sin(s.lon * Math.PI / 180) * Math.cos(s.lat * Math.PI / 180), Math.sin(s.lat * Math.PI / 180),
        Math.cos(s.lon * Math.PI / 180) * Math.cos(s.lat * Math.PI / 180)]
      for (let y = 0; y < 128; y++) for (let x = 0; x < 256; x++) {
        const lon = ((x + .5) / 256 - .5) * 2 * Math.PI
        const lat = ((y + .5) / 128 - .5) * Math.PI
        const dot = Math.sin(lon) * Math.cos(lat) * c[0] + Math.sin(lat) * c[1] + Math.cos(lon) * Math.cos(lat) * c[2]
        if (dot > cosR) expect(x >= rect.x0 && x < rect.x1 && y >= rect.y0 && y < rect.y1).toBe(true)
      }
    }
  })
  test('invalid strokes have no bounds and are not packed', () => {
    expect(strokeRect(stroke(0, {lat: 91}), 64, 32)).toBeUndefined()
    expect(strokeRect(stroke(0, {strength: 0}), 64, 32)).toBeUndefined()
    expect(strokeRect(stroke(0, {mode: 'melt' as never}), 64, 32)).toBeUndefined()
    const uniforms = new StrokeUniforms()
    expect(uniforms.fill([stroke(0, {lon: NaN}), stroke(1), stroke(2, {strength: -1})], 0, 3)).toBe(1)
  })
})

describe('bake passes', () => {
  test('cover every stroke once, in order, at most 32 per pass', () => {
    const strokes = list(1024)
    const passes = strokePasses(strokes, 0, strokes.length, 1024, 512)
    expect(passes[0].from).toBe(0)
    expect(passes.at(-1)!.to).toBe(1024)
    for (let i = 1; i < passes.length; i++) expect(passes[i].from).toBe(passes[i - 1].to)
    for (const pass of passes) expect(new StrokeUniforms().fill(strokes, pass.from, pass.to)).toBeLessThanOrEqual(32)
  })
  test('nearby strokes share a pass with a small rectangle', () => {
    const strokes = Array.from({length: 32}, (_, i) => stroke(i, {lon: 10 + i * .2, lat: 5}))
    const passes = strokePasses(strokes, 0, 32, 1024, 512)
    expect(passes).toHaveLength(1)
    const {x0, x1, y0, y1} = passes[0].rect
    expect((x1 - x0) * (y1 - y0)).toBeLessThan(1024 * 512 / 50)
  })
  test('scattered strokes split instead of sweeping the whole texture', () => {
    const strokes = [stroke(0, {lon: -150, lat: -60}), stroke(1, {lon: 150, lat: 60})]
    expect(strokePasses(strokes, 0, 2, 1024, 512)).toHaveLength(2)
  })
})

describe('stroke ledger', () => {
  test('notices push, splice, replacement and field edits on a reused array', () => {
    const strokes = list(40)
    const ledger = new StrokeLedger()
    ledger.record(strokes, 30)
    expect(ledger.matches(strokes)).toBe(true)
    strokes.push(stroke(99))
    expect(ledger.matches(strokes)).toBe(true)
    strokes.splice(35, 1)
    expect(ledger.matches(strokes)).toBe(true)
    strokes.splice(10, 1)
    expect(ledger.matches(strokes)).toBe(false)
    strokes.splice(10, 0, stroke(10))
    expect(ledger.matches(strokes)).toBe(true)
    strokes[3] = {...strokes[3]}
    expect(ledger.matches(strokes)).toBe(true)
    ;(strokes[3] as {color: string}).color = '#00ff00'
    expect(ledger.matches(strokes)).toBe(false)
    strokes[3] = stroke(3)
    expect(ledger.matches(strokes.slice(0, 29))).toBe(false)
    expect(ledger.matches(JSON.parse(JSON.stringify(strokes)))).toBe(true)
  })
})

describe('stroke history policy', () => {
  test('short lists stay live and allocate nothing', () => {
    const {cache, live} = history()
    cache.begin()
    expect(cache.plan(list(32))).toEqual({live: 0})
    expect(live.size).toBe(0)
  })
  test('continuous drawing bakes in batches and keeps at most 32 strokes live', () => {
    const {cache, live} = history()
    const strokes: PlanetDiscStroke[] = []
    let bakes = 0
    for (let i = 0; i < 1024; i++) {
      strokes.push(stroke(i))
      cache.begin()
      const plan = cache.plan(strokes)
      if (plan.bake) {
        bakes++
        expect(plan.bake.from).toBe(plan.entry!.ledger.count)
        plan.entry!.ledger.record(strokes, plan.bake.to)
      }
      expect(strokes.length - plan.live).toBeLessThanOrEqual(32)
      expect(plan.live).toBe(plan.entry?.ledger.count ?? 0)
      cache.end()
    }
    expect(live.size).toBe(1)
    expect(bakes).toBeLessThan(70)
  })
  test('undo above the baked prefix reuses it; undo into it rebakes; clearing releases it', () => {
    const {cache, live, released} = history()
    const strokes = list(100)
    cache.begin()
    let plan = cache.plan(strokes)
    expect(plan.bake).toEqual({reset: true, from: 0, to: 84})
    plan.entry!.ledger.record(strokes, 84)
    strokes.pop()
    cache.begin()
    plan = cache.plan(strokes)
    expect(plan.bake).toBeUndefined()
    expect(plan.live).toBe(84)
    strokes.splice(50, 1)
    cache.begin()
    plan = cache.plan(strokes)
    expect(plan.bake).toEqual({reset: true, from: 0, to: 82})
    plan.entry!.ledger.record(strokes, 82)
    strokes.length = 0
    cache.begin()
    expect(cache.plan(strokes)).toEqual({live: 0})
    expect(live.size).toBe(0)
    expect(released).toHaveLength(1)
  })
  test('a reloaded copy of the same history adopts the baked entry', () => {
    const {cache, live} = history()
    const strokes = list(200)
    cache.begin()
    const first = cache.plan(strokes)
    first.entry!.ledger.record(strokes, first.bake!.to)
    cache.end()
    cache.begin()
    const copy = JSON.parse(JSON.stringify(strokes)) as PlanetDiscStroke[]
    const second = cache.plan(copy)
    expect(second.entry).toBe(first.entry)
    expect(second.bake).toBeUndefined()
    expect(second.entry!.source).toBe(copy)
    expect(live.size).toBe(1)
  })
  test('entries unused for the idle limit are released, touched ones are kept', () => {
    const {cache, live} = history(3)
    const a = list(64)
    const b = list(70)
    cache.begin()
    for (const strokes of [a, b]) {
      const plan = cache.plan(strokes)
      plan.entry!.ledger.record(strokes, plan.bake!.to)
    }
    cache.end()
    for (let i = 0; i < 5; i++) {
      cache.begin()
      cache.touch(a)
      cache.end()
    }
    expect(cache.entries.map(entry => entry.source)).toEqual([a])
    expect(live.size).toBe(1)
    cache.clear()
    expect(live.size).toBe(0)
  })
  test('without bake support only the newest 32 strokes stay live', () => {
    const cache = new StrokeHistory<number>({create: () => undefined, release: () => {}})
    cache.begin()
    expect(cache.plan(list(100))).toEqual({live: 68})
  })
})
