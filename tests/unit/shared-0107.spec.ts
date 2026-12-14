import {test, expect} from 'bun:test'
import {mapBounded, deadlineSignal, singleFlight} from '../../dist/data-concurrency.js'
import {ByteCache} from '../../dist/data-cache.js'
import {lowerBound, upperBound, nearestIndexLinear} from '../../dist/data-shards.js'
import {readDeclaredBody} from '../../dist/data-stream.js'
import {LatestFrameScheduler, Generation} from '../../dist/render-worker.js'
import {antimeridianOffset} from '../../dist/orbcraft.js'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('mapBounded reports the first failure in time with waitForRunning, and a custom abort reason', async () => {
  const reasons: unknown[] = []
  const error = await mapBounded([0, 1, 2], 3, async (item, _index, signal) => {
    if (item === 2) { await sleep(5); throw new Error('first') }
    await new Promise((_, reject) => signal.addEventListener('abort', () => { reasons.push(signal.reason); reject(new Error(`peer ${item}`)) }))
  }, undefined, {waitForRunning: true, abortReason: () => undefined}).catch(e => e)
  expect(error.message).toBe('first')
  expect(reasons.every(reason => reason instanceof DOMException && reason.name === 'AbortError')).toBe(true)
})

test('deadlineSignal restarts after a pause and can abort a shared controller', async () => {
  const deadline = deadlineSignal(20, {reason: () => new Error('late')})
  deadline.clear()
  await sleep(30)
  expect(deadline.signal.aborted).toBe(false)
  deadline.restart(5)
  await sleep(15)
  expect(() => deadline.check()).toThrow('late')
  const shared = new AbortController()
  const setup = deadlineSignal(0, {controller: shared, reason: () => new Error('setup')})
  await sleep(1)
  expect(setup.signal).toBe(shared.signal)
  expect(() => setup.check()).toThrow('setup')
  expect(shared.signal.aborted).toBe(true)
})

test('singleFlight joins overlapping calls and starts again after settling', async () => {
  let runs = 0
  const run = singleFlight(async () => { runs++; await sleep(2); return runs })
  const [a, b] = await Promise.all([run(), run()])
  expect([a, b, runs]).toEqual([1, 1, 1])
  expect(await run()).toBe(2)
})

test('ByteCache.get rejects an aborted subscriber with abortError', async () => {
  const cache = new ByteCache(10, () => 1)
  const controller = new AbortController()
  const pending = cache.get({resource: 'r', version: '1', part: 'p'}, () => new Promise(() => {}), {signal: controller.signal, abortError: () => new Error('Search cancelled')})
  controller.abort()
  await expect(pending).rejects.toThrow('Search cancelled')
})

test('bounds with key accessors, linear nearest and antimeridian offset', () => {
  const chunks = [{start: 0}, {start: 10}, {start: 10}, {start: 20}]
  const start = (chunk: {start: number}) => chunk.start
  expect([upperBound(chunks, 10, start), lowerBound(chunks, 10, start), upperBound(chunks, -1, start), upperBound(chunks, 99, start)]).toEqual([3, 1, 0, 4])
  expect(upperBound([1, 2, 3], 2)).toBe(2)
  expect([nearestIndexLinear([30, 10, 20], 15), nearestIndexLinear([5, 15], 10), nearestIndexLinear([], 1)]).toEqual([1, 0, -1])
  expect([antimeridianOffset(-180), antimeridianOffset(180), antimeridianOffset(0), antimeridianOffset(-190)]).toEqual([0, 0, 180, 350])
})

test('readDeclaredBody requires and matches the declared length', async () => {
  const response = (body: BodyInit | null | undefined, headers?: HeadersInit) => new Response(body, {headers})
  const json = {'content-type': 'application/json; charset=utf-8'}
  expect(new TextDecoder().decode(await readDeclaredBody(response('{}', {...json, 'content-length': '2'}), {maximumBytes: 10, contentType: 'application/json'}))).toBe('{}')
  const kinds: unknown[] = []
  const createError = (failure: {kind: string}) => { kinds.push(failure.kind); return new Error(failure.kind) }
  await expect(readDeclaredBody(response('{}', {'content-type': 'text/plain', 'content-length': '2'}), {maximumBytes: 10, contentType: 'application/json', createError})).rejects.toThrow('content-type')
  await expect(readDeclaredBody(response('{}', json), {maximumBytes: 10, createError})).rejects.toThrow('length')
  await expect(readDeclaredBody(response('{}', {'content-length': '20'}), {maximumBytes: 10, createError})).rejects.toThrow('length')
  await expect(readDeclaredBody(response('{"a":1}', {'content-length': '2'}), {maximumBytes: 10, createError})).rejects.toThrow('exceeds')
  await expect(readDeclaredBody(response('{', {'content-length': '2'}), {maximumBytes: 10, createError})).rejects.toThrow('mismatch')
  expect(kinds).toEqual(['content-type', 'length', 'length', 'exceeds', 'mismatch'])
})

test('scheduler reports replaced and cancelled waiting requests; generation tokens', () => {
  const replaced: unknown[][] = []
  const scheduler = new LatestFrameScheduler({send() {}, present() {}, replaced: (request, id) => replaced.push([request, id])})
  scheduler.request('a'); scheduler.request('b'); scheduler.request('c')
  scheduler.cancel()
  scheduler.request('d'); scheduler.dispose()
  expect(replaced).toEqual([['b', 2], ['c', 3], ['d', 4]])
  const generation = new Generation()
  const token = generation.current
  expect(generation.isCurrent(token)).toBe(true)
  expect(generation.bump()).toBe(1)
  expect(generation.isCurrent(token)).toBe(false)
})
