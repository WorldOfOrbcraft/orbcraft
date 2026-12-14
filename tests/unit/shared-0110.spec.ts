import {test, expect} from 'bun:test'
import {retry, linkSignals, throttle, VectorAdmission} from '../../dist/data-concurrency.js'
import {validateRangeResponse} from '../../dist/data-cache.js'
import {fetchJson} from '../../dist/data-verified.js'
import {partitionPoint} from '../../dist/data-shards.js'
import {countSetBits} from '../../dist/terrain-grid.js'
import {WorkerRpc, LatestRequestGate, serveWorkerRpc} from '../../dist/render-worker.js'
import {setHeaders} from '../../dist/server.js'
import {wrapAngle, wrapSigned, LatestRequest} from '../../dist/orbcraft.js'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('retry gives every attempt its own deadline', async () => {
  const signals: AbortSignal[] = []
  const value = await retry(async (attempt: number, signal?: AbortSignal) => {
    if (!signal) throw Error("Expected timeout signal")
    signals.push(signal)
    if (attempt === 0) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    return attempt
  }, {attempts: 2, attemptTimeoutMs: 10})
  expect(value).toBe(1)
  expect(signals[0].aborted).toBe(true)
  expect(signals[0].reason.name).toBe('TimeoutError')
  expect(signals[1].aborted).toBe(false)
  await expect(retry(() => new Promise(() => {}), {attempts: 1, attemptTimeoutMs: 5, timeoutError: () => new Error('slow')})).rejects.toThrow('slow')
})

test('linkSignals follows any input and unlinks', () => {
  const a = new AbortController(), b = new AbortController()
  const link = linkSignals([a.signal, undefined, b.signal])
  b.abort('b')
  expect(link.signal.reason).toBe('b')
  const c = new AbortController()
  const other = linkSignals([c.signal])
  other.unlink()
  c.abort()
  expect(other.signal.aborted).toBe(false)
  const pre = new AbortController(); pre.abort('x')
  expect(linkSignals([pre.signal]).signal.reason).toBe('x')
})

test('throttle runs leading and one trailing call with the latest arguments', async () => {
  const calls: unknown[] = [], at: number[] = []
  const fn = throttle(v => {calls.push(v); at.push(Date.now())}, 20)
  fn(1); fn(2); fn(3)
  expect(calls).toEqual([1])
  expect(fn.pending).toBe(true)
  await sleep(60)
  expect(calls).toEqual([1, 3])
  // On a busy machine the trailing call may have run late: let the interval pass since it did.
  while (Date.now() - at[1] < 25) await sleep(5)
  fn(4); fn(5); fn.flush()
  expect(calls).toEqual([1, 3, 4, 5])
  fn(6); fn(7); fn.cancel()
  await sleep(30)
  expect(calls).toEqual([1, 3, 4, 5])
})

test('VectorAdmission waits until a demand fits every limit', async () => {
  const admission = new VectorAdmission<string>({bytes: 100, rows: 10})
  const a = await admission.acquire({bytes: 60, rows: 2})
  let granted = false
  const pending = admission.acquire({bytes: 50, rows: 1}).then(release => { granted = true; return release })
  await sleep(1)
  expect(granted).toBe(false)
  const controller = new AbortController()
  const aborted = admission.acquire({rows: 1}, controller.signal)
  controller.abort('gone')
  await expect(aborted).rejects.toBe('gone')
  a()
  const b = await pending
  expect(granted).toBe(true)
  b()
  const huge = await admission.acquire({bytes: 500})
  expect(admission.diagnostics.used.bytes).toBe(500)
  huge()
  await expect(admission.acquire({other: 1})).rejects.toThrow('Unknown')
})

test('validateRangeResponse checks status, Content-Range, total and ETag', async () => {
  const range = (status: number, headers: HeadersInit) => new Response('x', {status, headers})
  expect(await validateRangeResponse(range(206, {'content-range': 'bytes 0-9/100', etag: '"a"'}), {start: 0, end: 9, etag: '"a"', total: 100}))
    .toEqual({start: 0, end: 9, total: 100, etag: '"a"', full: false})
  expect((await validateRangeResponse(range(200, {'content-length': '1'}), {start: 0, allowFull: true})).full).toBe(true)
  await expect(validateRangeResponse(range(200, {}), {start: 5, allowFull: true})).rejects.toThrow('200')
  await expect(validateRangeResponse(range(206, {'content-range': 'bytes 1-9/100'}), {start: 0})).rejects.toThrow('other bytes')
  await expect(validateRangeResponse(range(206, {'content-range': 'bytes 0-9/100', etag: '"b"'}), {start: 0, etag: '"a"'})).rejects.toThrow('ETag')
  expect((await validateRangeResponse(range(206, {'content-range': 'bytes 90-99/100'}), {start: 90, end: 120})).end).toBe(99)
})

test('fetchJson requires 2xx, bounds the body and validates', async () => {
  const fetch: import("../../src/data/stream").FetchRequest = async url => url === '/bad' ? new Response('no', {status: 503}) : url === '/big' ? new Response('[1,2,3,4,5,6]') : new Response('{"a":1}')
  expect(await fetchJson('/ok', {fetch})).toEqual({a: 1})
  await expect(fetchJson('/bad', {fetch})).rejects.toThrow('503')
  await expect(fetchJson('/big', {fetch, maximumBytes: 4})).rejects.toThrow('exceeds')
  await expect(fetchJson('/ok', {fetch, validate: value => { if (!Array.isArray(value)) throw new Error('x') }, createError: failure => new Error(failure.kind)})).rejects.toThrow('invalid')
})

test('partitionPoint, countSetBits, wrapAngle precision and wrapSigned', () => {
  expect(partitionPoint(10, i => i < 4)).toBe(4)
  expect(partitionPoint(0, () => true)).toBe(0)
  expect(partitionPoint(5, () => true)).toBe(5)
  expect(countSetBits(Uint8Array.of(0xff, 0x0f, 0x01))).toBe(13)
  expect(countSetBits(Uint8Array.of(0xff, 0xff), 12)).toBe(12)
  expect(countSetBits(Uint8Array.of(0x0f), 4)).toBe(4)
  expect(countSetBits(Uint8Array.of(0x0f), 4, 'msb')).toBe(0)
  expect(countSetBits(Uint8Array.of(0xf0), 4, 'msb')).toBe(4)
  expect(wrapAngle(123.456)).toBe(123.456)
  expect(wrapAngle(-10)).toBe(350)
  expect([wrapSigned(190), wrapSigned(-190), wrapSigned(180), wrapSigned(-180), wrapSigned(720)]).toEqual([-170, 170, 180, 180, 0])
})

test('LatestRequest discards superseded results; LatestRequestGate can defer the abort', async () => {
  const published: unknown[] = [], discarded: unknown[] = []
  const latest = new LatestRequest()
  const first = latest.run(async () => { await sleep(10); return 'old' }, v => published.push(v), v => discarded.push(v))
  const second = latest.run(async () => 'new', v => published.push(v), v => discarded.push(v))
  await Promise.all([first, second])
  expect(published).toEqual(['new'])
  expect(discarded).toEqual(['old'])

  const gate = new LatestRequestGate()
  const a = gate.begin()
  const b = gate.begin({deferAbort: true})
  expect(a.controller.signal.aborted).toBe(false)
  expect(gate.isCurrent(a)).toBe(false)
  b.abortPrevious()
  expect(a.controller.signal.aborted).toBe(true)
})

test('serveWorkerRpc and WorkerRpc talk over a MessageChannel with progress and cancel', async () => {
  const channel = new MessageChannel()
  const seen: string[] = []
  const dispose = serveWorkerRpc(async (request: {n: number; slow?: boolean; fail?: boolean}, context) => {
    if (request.slow) { await new Promise((_, reject) => context.signal.addEventListener('abort', () => { seen.push('cancelled'); reject(context.signal.reason) })) }
    if (request.fail) throw new Error('nope')
    context.progress(0.5)
    return request.n * 2
  }, {scope: channel.port2})
  const terminated = []
  const rpc = new WorkerRpc<{n?: number; slow?: boolean; fail?: boolean}, number>({create: () => channel.port1, terminated: reason => terminated.push(reason)})
  const progress: unknown[] = []
  expect(await rpc.call({n: 21}, {onProgress: p => progress.push(p)})).toBe(42)
  expect(progress).toEqual([0.5])
  // bun's expect().rejects does not wait for MessagePort deliveries; await the promise directly.
  expect((await rpc.call({fail: true}).catch(error => error)).message).toBe('nope')
  const controller = new AbortController()
  const slow = rpc.call({slow: true}, {signal: controller.signal})
  await sleep(5)
  controller.abort('stop')
  expect(await slow.catch(error => error)).toBe('stop')
  await sleep(5)
  expect(seen).toEqual(['cancelled'])
  rpc.fail(new Error('bye'))
  expect(terminated.length).toBe(1)
  dispose()
  channel.port1.close()
  channel.port2.close()

  const headers: Record<string, unknown> = {}
  setHeaders({setHeader(name: string, value: unknown) { headers[name] = value; return this as import('node:http').ServerResponse }}, {'Cache-Control': 'no-store', 'X-A': '1'})
  expect(headers).toEqual({'Cache-Control': 'no-store', 'X-A': '1'})
})
