import {expect, test} from 'bun:test'
import type {RpcEndpoint} from '../../src/render/workerRpc'
import {createAdvectedForces, createForceHistory, createForcePublisher, createForceReader, forceTransfers,
  createForceChannel, serveForceChannel, surfaceTransportOf, type ForceFrame, type ForceHistoryFactory, type PlanetForceEvent, type PlanetForces} from '../../src/simulation/forces'

const wave = {kind: 'tsunami', lon: 172, lat: 5, radiusDeg: 18, strength: .7} as const
const storm = {...wave, kind: 'storm', lat: 22, spin: 1} as const
const hit = {...wave, kind: 'impact', lon: 5, lat: 30} as const
const vent = {...wave, kind: 'volcano', lon: 45, lat: 42} as const
const bed = Float32Array.from({length: 64 * 32}, (_, i) => i % 64 > 28 && i % 64 < 50 ? 1000 : -2000)
const create: ForceHistoryFactory = initialBed => createForceHistory({
  initialBed, create: elevation => createAdvectedForces({width: elevation ? 64 : 48, height: elevation ? 32 : 24, elevation}),
  checkpoints: 1, syncMs: 0, frameMs: 0, activity: f => f.changing,
})
function compare(a: ForceFrame, b: ForceFrame) {
  expect([a.width, a.height, a.radiusM, a.gravityMps2, a.heatScaleK, a.material]).toEqual(
    [b.width, b.height, b.radiusM, b.gravityMps2, b.heatScaleK, b.material])
  for (const key of ['water','wave','waterSpeedMps','waterJumpMps','heightDelta','groundElevationM','waterDatumM','heat','windEast','windNorth','shake'] as const) {
    expect(a[key]).toEqual(b[key])
  }
  expect(a.shoreline?.cells).toEqual(b.shoreline?.cells)
  expect(a.shoreline?.count).toBe(b.shoreline?.count)
  for (const k of ['east', 'north', 'active'] as const) expect(a.transport?.[k]).toEqual(surfaceTransportOf(b)?.[k])
}
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))
function harness(factory = create, capacity?: number, recoveryBedBytes?: number) {
  let requests = 0, ends = 0, wakes = 0, allocated = 0, crashed = false, hold = false
  const replies: (() => void)[] = [], faults: boolean[] = [], refused: string[] = []
  const server: RpcEndpoint = {
    postMessage(message, transfer) {
      const data = structuredClone(message, {transfer})
      const receive = client.onmessage
      const deliver = () => receive?.({type:'message', data} as MessageEvent)
      if (hold) replies.push(deliver)
      else deliver()
    },
  }
  const client: RpcEndpoint = {
    postMessage(message, transfer) {
      requests++
      if (crashed) throw Error('worker stopped')
      const data = structuredClone(message, {transfer})
      server.onmessage!({type:'message', data} as MessageEvent)
    },
    terminate() {ends++},
  }
  const channel = createForceChannel({create: factory, capacity, recoveryBedBytes,
    worker: () => {allocated++; serveForceChannel(factory, server); return client},
    wake() {wakes++}, onRefusal(which) {refused.push(which)}, onFailure(_, ok) {faults.push(ok)},
  })
  return {channel, faults, refused, hold: () => {hold = true}, crash: () => {crashed = true},
    deliver() {hold = false; for (const f of replies.splice(0)) f()},
    stats: () => ({allocated, requests, ends, wakes})}
}

test('only changed planes cross the boundary, and only displaced buffers can be recycled', () => {
  const f = create(bed).field, publish = createForcePublisher(), read = createForceReader()
  const initial = publish(f)
  const first = read.read(structuredClone(initial, {transfer: forceTransfers(initial)}))
  expect(initial.planes.heat!.byteLength).toBe(0)
  compare(first, f)
  expect(f.water.byteLength).toBe(4 * 64 * 32)
  expect(read.recycle()).toHaveLength(0)
  const quiet = publish(f)
  expect(forceTransfers(quiet)).toHaveLength(0)
  expect(read.read(quiet)).toBe(first)
  const old = first.shake, held = first.water, transport = first.transport
  f.shake[7] = .25; f.revision.shake++
  const change = publish(f)
  expect(Object.keys(change.planes)).toEqual(['shake'])
  expect(read.read(change)).toBe(first)
  expect(first.transport).toBe(transport)
  expect(first.shake[7]).toBe(.25)
  expect(first.water).toBe(held)
  const spare = read.recycle()
  expect(spare).toHaveLength(1)
  expect(spare[0]).toBe(old.buffer as ArrayBuffer)
  f.revision.heat++
  const next = publish(f, spare)
  expect(next.planes.heat!.buffer).toBe(old.buffer)
  first.shake[7] = 0
  expect(f.shake[7]).toBe(.25)
})

test('a fresh solver resets the cache even with the same dimensions, and missing deltas are rejected', () => {
  const publish = createForcePublisher(), read = createForceReader()
  const f = create(bed).field
  const snapshot = publish(f)
  const first = read.read(snapshot)
  expect(() => read.read(snapshot)).toThrow('sequence')
  publish(f)
  expect(() => read.read(publish(f))).toThrow('sequence')
  const next = create(bed).field
  expect(read.read(publish(next))).not.toBe(first)
  expect(() => read.read(snapshot)).toThrow('sequence')
  compare(read.frame!, next)
  const packet = publish(create().field)
  delete packet.planes.wave
  expect(() => read.read(packet)).toThrow('wave')
})

test('incomplete deltas are rejected atomically and can be resent', () => {
  const f = create(bed).field, publish = createForcePublisher(), reader = createForceReader()
  const first = reader.read(publish(f)), water = first.water, air = first.transport
  f.revision.wave++; f.revision.wind++; f.revision.terrain++
  f.water[1] += 2
  const p = publish(f)
  for (const key of ['water','wave','waterSpeedMps','waterJumpMps','heightDelta','groundElevationM','windNorth','windEast'] as const) {
    const planes = {...p.planes}
    delete planes[key]
    expect(() => reader.read({...p, planes})).toThrow(key)
  }
  for (const key of ['east','north'] as const) {
    expect(() => reader.read({...p, air:{active:true,revision:air!.revision+1},
      planes:{...p.planes, east:air!.east.slice(), [key]:undefined}})).toThrow(key)
  }
  expect(() => reader.read({...p, shore:{revision:first.shoreline!.revision+1,count:0}})).toThrow('shore')
  expect(() => reader.read({...p, sequence:NaN})).toThrow('sequence')
  expect(() => reader.read({...p, width:p.height, height:p.width})).toThrow('dimensions')
  expect(() => reader.read({...p, planes:{...p.planes,groundElevationM:new Float32Array(1)}})).toThrow('groundElevationM')
  expect(reader.frame!.water).toBe(water)
  expect(reader.frame!.transport).toBe(air)
  expect(reader.recycle()).toHaveLength(0)
  expect(reader.read(p)).toBe(first)
  compare(first, f)
})

test('a lazy worker keeps the same late bed, gestures, deep undo and fields as the local solver', async () => {
  const h = harness(), w = h.channel, s = createForceChannel({create, wake() {}})
  w.begin(); s.begin()
  expect(w.tick(.01)).toBe(false)
  expect(h.stats().allocated).toBe(0)
  for (let i = 0; i < 35; i++) {
    for (const c of [s,w]) {
      if (i === 0) c.add(wave)
      if (i === 3) {c.begin(); c.add(storm)}
      if (i === 6) c.base(bed)
      if (i === 7) {c.begin(); c.add(hit); c.add(vent)}
      if (i === 12 || i === 16) c.undo()
      c.tick((1 + i % 3) / 90)
    }
    await flush()
    expect(w.waiting).toBe(false)
    expect(w.count).toBe(s.count)
    expect(w.busy).toBe(s.busy)
    compare(w.field!, s.field!)
  }
  expect(w.backend).toBe('worker')
  expect(w.count).toBe(1)
  w.undo()
  expect(w.field).toBeUndefined()
  expect(w.active).toBe(false)
  expect(h.stats().ends).toBe(1)
  expect(h.faults).toHaveLength(0)
})

test('while computing the host can queue input but cannot build a step backlog', async () => {
  const h = harness(), c = h.channel, s = create(bed)
  c.base(bed); h.hold()
  c.begin(); c.add(wave); c.tick(.02)
  s.begin(); s.add(wave); s.step(.02)
  await flush()
  c.begin(); c.add(storm)
  for (let i = 0; i < 50; i++) c.tick(.03)
  expect(c.waiting).toBe(true)
  expect(h.stats().requests).toBe(1)
  h.deliver(); await flush()
  compare(c.field!, s.field)
  c.tick(.01); await flush()
  s.begin(); s.add(storm); s.step(.1)
  compare(c.field!, s.field)
  expect(h.stats().requests).toBe(2)
})

test('clear and disposal ignore replies from a retired worker even after starting another one', async () => {
  const h = harness(), c = h.channel
  c.base(bed); h.hold(); c.add(wave); c.tick(.01); await flush()
  c.clear()
  expect(c.field).toBeUndefined()
  c.add(storm); c.tick(.05); await flush()
  h.deliver(); await flush()
  const s = create(bed)
  s.add(storm); s.step(.05)
  compare(c.field!, s.field)
  expect(h.stats().wakes).toBe(1)
  h.hold(); c.tick(.04); await flush()
  c.dispose(); h.deliver(); await flush()
  expect(c.active).toBe(false)
  expect(c.add(wave)).toBe(false)
  expect(h.stats()).toEqual({requests: 3, allocated: 2, wakes: 1, ends: 2})
  expect(h.faults).toHaveLength(0)
})

test('worker failure during integration reconstructs the same bed, undo and pending step', async () => {
  const h = harness(), w = h.channel, s = createForceChannel({create, wake() {}})
  for (let i = 0; i < 14; i++) {
    if (i === 13) h.crash()
    for (const c of [s,w]) {
      if (i === 0) c.add(wave)
      if (i === 2) c.base(bed)
      if (i === 4 || i === 7 || i === 13) {c.begin(); c.add(storm)}
      if (i === 9) c.undo()
      c.tick(.016 + i / 1000)
    }
    await flush()
  }
  expect(h.faults).toEqual([true])
  expect(w.backend).toBe('recovering')
  for (let i = 0; i < 10 && w.backend === 'recovering'; i++) w.tick(.05)
  expect(w.backend).toBe('local')
  compare(w.field!, s.field!)
  for (const c of [s,w]) {c.undo(); c.tick(.025)}
  compare(w.field!, s.field!)
  expect(h.stats().allocated).toBe(1)
})

test('overflow holds the last complete frame after a crash, then clear enables local use', async () => {
  const h = harness(create, 2), c = h.channel
  c.base(bed); c.add(wave); c.tick(.02); await flush()
  c.tick(.02); await flush()
  const before = c.field!.wave.slice()
  h.crash(); c.tick(.02); await flush()
  expect(c.backend).toBe('failed')
  expect(c.active).toBe(false)
  expect(c.field!.wave).toEqual(before)
  expect(h.faults).toEqual([false])
  c.clear(); c.add(wave); c.tick(.02)
  expect(c.backend).toBe('local')
})

test('blocked worker creation falls back once and input limits are reported by the real solver', async () => {
  const refused: string[] = []
  const c = createForceChannel({
    create: b => createForceHistory<PlanetForceEvent, Float32Array, PlanetForces>({
      initialBed: b, create: elevation => createAdvectedForces({width: 64, height: 32, elevation}), strokes: 1,
    }),
    worker: () => {throw Error('unavailable')}, wake() {}, onRefusal: which => {refused.push(which)},
  })
  c.base(bed); c.begin(); c.add(hit); c.tick(.01)
  await flush()
  expect(c.backend).toBe('recovering')
  c.tick(.01)
  expect(c.backend).toBe('local')
  c.begin(); c.add(storm); c.tick(.02)
  expect(refused).toEqual(['add'])
  expect(c.count).toBe(1)
})

test('journal counts distinct backing stores and never recovers from a suffix after overflow', async () => {
  const pair = new Float32Array(bed.length * 2)
  pair.set(bed); pair.set(bed, bed.length)
  const h = harness(create, 64, pair.byteLength), c = h.channel
  c.base(pair.subarray(0, bed.length)); c.add(wave); c.tick(.02); await flush()
  c.base(pair.subarray(bed.length)); c.tick(0); await flush()
  expect(c.recoverable).toBe(true)
  c.base(bed); c.tick(.02); await flush()
  expect(c.recoverable).toBe(false)
  c.tick(.02); await flush()
  expect(c.backend).toBe('worker')
  expect(c.recoverable).toBe(false)
  const held = c.field!.wave.slice()
  h.crash(); c.tick(.02); await flush()
  expect(c.field!.wave).toEqual(held)
  expect(c.backend).toBe('failed')
  expect(h.faults).toEqual([false])
  c.clear()
  expect(c.recoverable).toBe(true)
  expect(c.count).toBe(0)
})

test('an oversized first dispatch that fails still enables the host reset control', async () => {
  const h = harness(create, 1), c = h.channel
  h.crash(); c.add(wave); c.add(vent); c.tick(.02); await flush()
  expect(c.backend).toBe('failed')
  expect(c.count).toBeGreaterThan(0)
  expect(c.field).toBeUndefined()
  c.clear(); c.add(wave); c.tick(.02)
  expect(c.backend).toBe('local')
  expect(c.field).toBeDefined()
})
