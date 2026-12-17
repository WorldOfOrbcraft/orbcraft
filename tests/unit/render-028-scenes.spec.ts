import {expect, test} from 'bun:test'
import {LatestFrameScheduler, WorkerSceneDecoder, WorkerSceneEncoder, type WorkerScenePatch} from '../../src/render/frameScheduler'
import {lcg} from '../../src/core/random'

type Shape = {geometry: {id: number}; fill: string; width?: number}
const shapes = (n: number): Shape[] => Array.from({length: n}, (_, id) => ({geometry: {id}, fill: 'blue', width: 1}))

test('sparse updates replace whole styles and preserve the displayed frame and geometry identity', () => {
  const sender = new WorkerSceneEncoder<Shape>(), receiver = new WorkerSceneDecoder<Shape>()
  const source = shapes(6)
  const first = receiver.decode(structuredClone(sender.encodeDelta(source)))
  expect(sender.encodeDelta([...source])).toBeUndefined()
  expect(receiver.decode(undefined)).toBe(first)
  const selected = [...source]
  selected[4] = {geometry: source[4].geometry, fill: 'red'}
  const delta = sender.encodeDelta(selected)
  expect(delta).toEqual({base: 1, changes: [{index: 4, style: {fill: 'red'}}]})
  const next = receiver.decode(structuredClone(delta))
  expect(next).toEqual(selected)
  expect(next[4].geometry).toBe(first[4].geometry)
  expect(next[0]).toBe(first[0])
  expect(first[4].width).toBe(1)
  expect(next[4]).not.toHaveProperty('width')
  expect(() => receiver.decode(delta)).toThrow(/out of order/)
  expect(() => new WorkerSceneDecoder<Shape>().decode(delta)).toThrow(/out of order/)
  const invalid: WorkerScenePatch<Shape> = {base: 2, changes: [{index: 1, style: {fill: 'bad'}}, {index: 9, style: {fill: 'bad'}}]}
  expect(() => receiver.decode(invalid)).toThrow(RangeError)
  expect(receiver.decode(undefined)).toBe(next)
  expect(receiver.decode(sender.encodeDelta(source))).toEqual(source)
})

test('full updates and patches share one bounded history through recolours, eviction and reordering', () => {
  const sender = new WorkerSceneEncoder<Shape>({maxScenes: 2, maxWeight: 8})
  const receiver = new WorkerSceneDecoder<Shape>()
  const a = shapes(4), b = shapes(4), c = shapes(4)
  const first = receiver.decode(structuredClone(sender.encode(a)))
  receiver.decode(structuredClone(sender.encode(b)))
  const recolour = a.map(s => ({...s, fill: 'white'}))
  const revisit = sender.encodeDelta(recolour)
  if (!revisit || !('shapes' in revisit)) throw new Error('Expected full recolour')
  expect(revisit.shapes.every(s => 'sceneId' in s.geometry)).toBe(true)
  expect(receiver.decode(structuredClone(revisit))[0].geometry).toBe(first[0].geometry)
  const third = sender.encode(c)!
  expect(third.evicted).toEqual([2])
  receiver.decode(structuredClone(third))
  const reordered = [...a].reverse()
  expect(receiver.decode(structuredClone(sender.encodeDelta(reordered)))[0].geometry).toBe(first[3].geometry)
  const full = sender.encode(b)!
  expect(full.shapes.every(s => 'value' in s.geometry)).toBe(true)
  expect(receiver.decode(structuredClone(full))).toEqual(b)
})

test('mixed full and sparse updates round trip with and without retained geometry', () => {
  for (const maxScenes of [0, 1, 3]) {
    const sender = new WorkerSceneEncoder<Shape>({maxScenes, maxWeight: 20}), receiver = new WorkerSceneDecoder<Shape>()
    const rnd = lcg(23), groups = [shapes(10), shapes(14), shapes(28)]
    let frame = groups[0]
    for (let i = 0; i < 150; i++) {
      if (rnd() < 0.25) frame = groups[Math.floor(rnd() * groups.length)]
      else {
        const j = Math.floor(rnd() * frame.length)
        frame = frame.slice()
        frame[j] = {geometry: frame[j].geometry, fill: String(i)}
      }
      const message = i % 7 ? sender.encodeDelta(frame) : sender.encode(frame)
      expect(receiver.decode(structuredClone(message))).toEqual(frame)
    }
  }
})

test('a reentrant presentation keeps the next preempting frame alive', () => {
  const shown: number[] = [], aborted: number[] = []
  const s = new LatestFrameScheduler<number, number>({
    preempt: true, send() {}, abort: id => aborted.push(id),
    present(value) {shown.push(value); if (value === 1) s.request(2)},
  })
  s.request(1)
  s.complete(1, 1)
  expect(s.runningId).toBe(2)
  s.complete(2, 2)
  expect(shown).toEqual([1, 2])
  expect(aborted).toEqual([])
})

test('an abort completing inline is discarded and a failure handler may retry immediately', () => {
  const shown: string[] = [], dropped: string[] = []
  const s = new LatestFrameScheduler<string, string>({
    send() {}, same: (a, b) => a === b, abortOnCancel: true,
    abort: id => s.complete(id, 'cancelled'), discard: value => dropped.push(value),
    present(value) {shown.push(value); if (value === 'failed') s.request('A')},
  })
  s.request('A')
  s.cancel()
  expect(dropped).toEqual(['cancelled'])
  s.request('A')
  expect(s.fail(2, 'failed')).toBe(true)
  expect(s.runningId).toBe(3)
  s.complete(3, 'ok')
  expect(shown).toEqual(['failed', 'ok'])
})

test('a synchronous send failure clears deduplication and a throwing discard cannot strand queued work', () => {
  const s = new LatestFrameScheduler<string, string>({
    send(id) {if (id === 1) throw new Error('offline')}, same: (a, b) => a === b,
    present() {}, discard() {throw new Error('discard failed')},
  })
  expect(() => s.request('A')).toThrow('offline')
  s.request('A')
  expect(s.runningId).toBe(2)
  s.request('B')
  expect(() => s.fail(2, 'error')).toThrow('discard failed')
  expect(s.runningId).toBe(3)
})

test('a full reset repairs a lost patch and a new worker with no retained scenes', () => {
  const encoder = new WorkerSceneEncoder<Shape>(), decoder = new WorkerSceneDecoder<Shape>()
  const a = shapes(5)
  decoder.decode(encoder.encode(a))
  const b = a.slice()
  b[1] = {...a[1], fill: 'green'}
  encoder.encodeDelta(b) // lost
  const c = b.slice()
  c[2] = {...a[2], fill: 'violet'}
  expect(() => decoder.decode(encoder.encodeDelta(c))).toThrow(/out of order/)
  const fresh = new WorkerSceneDecoder<Shape>()
  expect(() => fresh.decode(encoder.encode([...c]))).toThrow(/Reset the encoder/)
  encoder.reset()
  const snapshot = encoder.encodeDelta(c)
  expect(decoder.decode(snapshot)).toEqual(c)
  expect(fresh.decode(snapshot)).toEqual(c)
  const patch = encoder.encodeDelta(b)
  expect(decoder.decode(patch)).toEqual(b)
  expect(fresh.decode(patch)).toEqual(b)
})

test('clearing the canvas does not evict geometry', () => {
  const encoder = new WorkerSceneEncoder<Shape>({maxScenes: 1})
  const source = shapes(4)
  const first = encoder.encode(source)!
  expect(encoder.encode([])).toMatchObject({evicted: [], retain: false})
  expect(encoder.encode(source)?.id).toBe(first.id)
})

test('invalidating a frame and aborting its work are independent and idempotent', () => {
  for (const abortAfterSend of [false, true]) {
    const aborted: number[] = []
    const f = new LatestFrameScheduler<number, number>({send() {}, present() {}, preempt: true, abortOnCancel: true, abortAfterSend, abort: id => aborted.push(id)})
    f.request(1)
    f.cancel()
    f.request(2)
    f.cancel({abort: false})
    expect(aborted).toEqual([1])
    f.dispose()
    f.dispose()
    expect(aborted).toEqual([1, 2])
  }
})

test('a lost restart snapshot cannot apply a new style to the previous geometry at the same revision', () => {
  const encoder = new WorkerSceneEncoder<Shape>(), decoder = new WorkerSceneDecoder<Shape>()
  const a = shapes(6), b = shapes(6)
  b[0].geometry.id = 100
  const original = decoder.decode(encoder.encode(a))
  encoder.reset()
  encoder.encode(b) // dropped
  const selected = b.slice()
  selected[0] = {...b[0], fill: 'red'}
  expect(() => decoder.decode(encoder.encodeDelta(selected))).toThrow(/out of order/)
  expect(decoder.decode(undefined)).toBe(original)
  encoder.reset()
  expect(decoder.decode(encoder.encodeDelta(selected))).toEqual(selected)
  expect(decoder.decode(encoder.encodeDelta(b))).toEqual(b)
})

test('invalid scene weights are never retained and leave the cache usable', () => {
  for (const bad of [NaN, Infinity, -1, -Infinity]) {
    const encoder = new WorkerSceneEncoder<Shape>({maxScenes: 1, weight: g => g.id === 2 ? bad : 1})
    const a = shapes(2)
    const first = encoder.encode(a)!
    expect(encoder.encode(shapes(3))).toMatchObject({evicted: [], retain: false})
    expect(encoder.encode(a)?.id).toBe(first.id)
    expect(encoder.encode(shapes(2))).toMatchObject({evicted: [first.id], retain: true})
  }
})
