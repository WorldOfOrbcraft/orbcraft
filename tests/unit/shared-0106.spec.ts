import {EventEmitter} from 'node:events'
import {test, expect} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {fetchVerified, isSha256Hex, safeRelativePath, retryAfterMs, fetchWithRetry} from '../../dist/data-verified.js'
import {deadlineSignal, retry, WeightedAdmission} from '../../dist/data-concurrency.js'
import {readBoundedStream, readMaybeGzip, readNdjsonLines} from '../../dist/data-stream.js'
import {ByteCache} from '../../dist/data-cache.js'
import {nearestIndex, floorIndex} from '../../dist/data-shards.js'
import {WorkerRpc, LatestRequestGate} from '../../dist/render-worker.js'
import {abortOnClose, parseByteRange, rangeRequestHeaders, relayValidator, sendJson} from '../../dist/server.js'
import {nearestLongitude, circularMeanLongitude, equalAreaCell, rewindForD3, ringWinding} from '../../dist/orbcraft.js'
import {unpackBitmask, bitmaskBit, decodeInt16Grid} from '../../dist/terrain.js'

const body = (bytes: BodyInit | null | undefined) => new Response(bytes).body
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

test('streams: expected size, maybe-gzip and NDJSON lines', async () => {
  expect(new Uint8Array(await readBoundedStream(body(Buffer.from('abcd'))!, 10, undefined, {expectedBytes: 4}))).toEqual(new Uint8Array(Buffer.from('abcd')))
  const source = Buffer.from('hello hello hello')
  expect(Buffer.from(await readMaybeGzip(body(gzipSync(source)), {maximumEncodedBytes: 100, maximumBytes: 100})).toString()).toBe(source.toString())
  expect(Buffer.from(await readMaybeGzip(body(source), {maximumEncodedBytes: 100})).toString()).toBe(source.toString())
  await expect(readMaybeGzip(body(gzipSync(Buffer.alloc(500))), {maximumEncodedBytes: 100, maximumBytes: 100})).rejects.toThrow('exceeds 100')
  const lines = []
  for await (const line of readNdjsonLines(body(Buffer.from('{"a":1}\n\n{"b":"é"}\n{"c":3}'))!, {maxLineBytes: 16})) lines.push(line)
  expect(lines).toEqual(['{"a":1}', '{"b":"é"}', '{"c":3}'])
  const long = readNdjsonLines(body(Buffer.from('x'.repeat(20)))!, {maxLineBytes: 16, lineTooLong: () => new Error('line too long')})
  await expect(long.next()).rejects.toThrow('line too long')
  await expect(readNdjsonLines(body(Buffer.from('ééééééé\n'))!, {maxLineBytes: 12}).next()).rejects.toThrow('Line exceeds 12 bytes')
})

test('verified: digests, relative paths, timeout and media type', async () => {
  expect([isSha256Hex('a'.repeat(64)), isSha256Hex('A'.repeat(64)), isSha256Hex(1)]).toEqual([true, false, false])
  expect(['data/a/b.json', 'data/../x', 'data//x', 'other/x', 'data/a?b', 'data/a\\b', 'data/a\u0001'].map(path => safeRelativePath(path, 'data/'))).toEqual([true, false, false, false, false, false, false])
  const slow: import('../../src/data/stream').FetchRequest = async (_url, init = {}) => new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
  const timeout = await fetchVerified({url: 'x'}, {maximumBytes: 10, fetch: slow, timeoutMs: 10}).catch(error => error)
  expect(timeout.name).toBe('TimeoutError')
  const json = async () => new Response('{}', {headers: {'content-type': 'text/html; charset=utf-8'}})
  const seen: import('../../src/data/verified').VerificationFailure[] = []
  await expect(fetchVerified({url: 'x'}, {maximumBytes: 10, fetch: json, contentType: 'application/json', createError: f => { seen.push(f); return new Error('media') }})).rejects.toThrow('media')
  expect(seen[0]).toEqual({kind: 'content-type', label: 'x', expected: 'application/json', actual: 'text/html'})
  const ok = async () => new Response('{}', {headers: {'content-type': 'Application/JSON'}})
  expect(new Uint8Array(await fetchVerified({url: 'x'}, {maximumBytes: 10, fetch: ok, contentType: 'application/json'})).length).toBe(2)
})

test('fetchWithRetry and retryAfterMs follow the advertised delay and policy', async () => {
  expect(retryAfterMs(new Response('', {headers: {'retry-after': '2'}}))).toBe(2000)
  expect(retryAfterMs(new Response('', {headers: {'retry-after': '99999'}}))).toBe(30000)
  expect(retryAfterMs(new Response(''))).toBe(undefined)
  let calls = 0
  const flaky = async () => ++calls === 1 ? new Response('busy', {status: 503, headers: {'retry-after': '0'}}) : new Response('ok')
  expect(await (await fetchWithRetry('u', {}, {fetch: flaky})).text()).toBe('ok')
  calls = 0
  const queue = async () => { calls++; return new Response('', {status: 429}) }
  expect((await fetchWithRetry('u', {}, {fetch: queue, retryStatus: s => s === 429, requireRetryAfter: true})).status).toBe(429)
  expect(calls).toBe(1)
  calls = 0
  const broken = async () => { calls++; throw new TypeError('network') }
  await expect(fetchWithRetry('u', {}, {fetch: broken, retryNetworkErrors: false})).rejects.toThrow('network')
  expect(calls).toBe(1)
  await expect(fetchWithRetry('u', {}, {fetch: broken, delayMs: 0})).rejects.toThrow('network')
  expect(calls).toBe(3)
})

test('concurrency: deadline, retry and weighted admission', async () => {
  const outer = new AbortController()
  const deadline = deadlineSignal(1000, {signal: outer.signal})
  outer.abort(new Error('left'))
  expect(() => deadline.check()).toThrow('left')
  const expired = deadlineSignal(0, {reason: () => new Error('late')})
  await tick()
  expect(() => expired.check()).toThrow('late')
  const cleared = deadlineSignal(5); cleared.clear(); await new Promise(r => setTimeout(r, 15)); expect(cleared.signal.aborted).toBe(false)
  let attempts = 0
  expect(await retry(async attempt => { attempts++; if (attempt < 2) throw new Error('again'); return 'done' }, {attempts: 3})).toBe('done')
  await expect(retry(async () => { throw new Error('fatal') }, {attempts: 3, retryIf: e => e instanceof Error && e.message !== 'fatal'})).rejects.toThrow('fatal')
  const admission = new WeightedAdmission<string>(1, {schedule: ['a', 'a', 'b'], maxWaiting: 4})
  const first = await admission.acquire('a')
  const order: string[] = []
  const wait = (name: string) => admission.acquire(name).then(release => { order.push(name); release() })
  const all = [wait('b'), wait('b'), wait('a'), wait('a')]
  await expect(admission.acquire('b')).rejects.toThrow('Admission queue is full')
  expect(admission.diagnostics.rejected).toBe(1)
  first()
  await Promise.all(all)
  expect(order).toEqual(['a', 'b', 'a', 'b'])
  const blocker = await admission.acquire('a')
  const controller = new AbortController()
  const aborted = admission.acquire('b', controller.signal)
  controller.abort(new Error('gone'))
  await expect(aborted).rejects.toThrow('gone')
  blocker()
  expect(admission.diagnostics.active).toBe(0)
  await expect(admission.acquire('c')).rejects.toThrow('Unknown admission class')
})

test('ByteCache: maximum age and count factory', async () => {
  let now = 0
  const cache = ByteCache.count(2, {maxAgeMs: 100, now: () => now})
  const key = (part: string) => ({resource: 'r', version: '1' as const, part})
  cache.set(key('a'), 1)
  now = 99; expect(cache.peek(key('a'))).toBe(1)
  now = 100; expect(cache.has(key('a'))).toBe(false)
  cache.set(key('b'), 2, {maxAgeMs: 10})
  now = 105; expect(await cache.get(key('b'), async () => 3)).toBe(2)
  now = 111; expect(await cache.get(key('b'), async () => 3)).toBe(3)
  expect(cache.diagnostics.entries).toBe(1)
})

test('search: descending nearest and floor index', () => {
  expect(nearestIndex([30, 20, 10], 15, {descending: true})).toBe(1)
  expect(nearestIndex([30, 20, 10], 26, {descending: true})).toBe(0)
  expect(nearestIndex([30, 20, 10], 5, {descending: true})).toBe(2)
  expect(nearestIndex([10, 20, 30], 15)).toBe(0)
  expect([floorIndex([1, 3, 5], 0), floorIndex([1, 3, 5], 3), floorIndex([1, 3, 5], 4), floorIndex([1, 3, 5], 9)]).toEqual([-1, 1, 1, 2])
})

test('worker calls: replies, errors, abort, deadline and crash', async () => {
  const posted: unknown[] = []
  let fake: import('../../src/render/workerRpc').RpcEndpoint | undefined
  const rpc = new WorkerRpc({create: () => (fake = {onmessage: null, postMessage: (m: unknown) => posted.push(m), terminate: () => posted.push('terminated')})})
  const one = rpc.call({url: 'a'})
  expect(posted[0]).toEqual({id: 1, url: 'a'})
  fake!.onmessage!(new MessageEvent('message', {data: {id: 1, data: 'A'}}))
  expect(await one).toBe('A')
  const failing = rpc.call({url: 'b'}); fake!.onmessage!(new MessageEvent('message', {data: {id: 2, error: 'bad'}}))
  await expect(failing).rejects.toThrow('bad')
  const controller = new AbortController()
  const aborted = rpc.call({url: 'c'}, {signal: controller.signal, abortError: () => new Error('cancelled')})
  controller.abort(); await expect(aborted).rejects.toThrow('cancelled')
  expect(posted.at(-1)).toEqual({id: 3, cancel: true})
  await expect(rpc.call({url: 'd'}, {timeoutMs: 1, timeoutError: () => new Error('slow')})).rejects.toThrow('slow')
  const pending = rpc.call({url: 'e'}); const first = fake
  first!.onerror!(new ErrorEvent('error', {message: 'crash'}))
  await expect(pending).rejects.toThrow('crash')
  expect(posted.at(-1)).toBe('terminated')
  rpc.call({url: 'f'}).catch(() => undefined)
  expect(fake).not.toBe(first)
  expect(new WorkerRpc({create: () => null}).worker).toBe(null)
  const gate = new LatestRequestGate()
  const a = gate.begin(), b = gate.begin()
  expect([a.controller.signal.aborted, gate.isCurrent(a), gate.isCurrent(b)]).toEqual([true, false, true])
  gate.cancel(b); expect(gate.isCurrent(b)).toBe(false)
})

test('server: range parsing, forwarding, validators, close and JSON headers', () => {
  expect(parseByteRange('bytes=10-20', 100)).toEqual({start: 10, end: 20, header: 'bytes=10-20'})
  expect([parseByteRange('bytes=20-10'), parseByteRange('bytes=0-200', 100), parseByteRange('bytes=5-'), parseByteRange(undefined)]).toEqual([null, null, null, null])
  expect(rangeRequestHeaders('bytes=0-1', '"abc"')).toEqual({Range: 'bytes=0-1', 'If-Match': '"abc"'})
  expect(rangeRequestHeaders('bytes=0-1', 'W/"abc"')).toEqual({Range: 'bytes=0-1'})
  const headers: Record<string, unknown> = {}
  const res = Object.assign(new EventEmitter(), {
    statusCode: 0, setHeader(k: string, v: unknown) { headers[k] = v; return this },
    end() {return this}, writableEnded: false,
  }) as import('node:http').ServerResponse
  relayValidator(new Response('', {headers: {etag: '"v1"'}}), res)
  sendJson(res, 200, {}, 'no-store', {'Vercel-CDN-Cache-Control': 'max-age=1'})
  expect([headers.ETag, headers['Vercel-CDN-Cache-Control'], headers['Cache-Control']]).toEqual(['"v1"', 'max-age=1', 'no-store'])
  const close = abortOnClose(res)
  res.emit('close')
  expect(close.signal.aborted).toBe(true)
  close.dispose(); expect(res.listenerCount('close')).toBe(0)
})

test('geometry: longitudes, equal-area cells, winding, bitmasks and int16 grids', () => {
  expect([nearestLongitude(170, -170), nearestLongitude(-170, 170), nearestLongitude(10, 0), nearestLongitude(540, 0), nearestLongitude(-540, 0), nearestLongitude(541, 0)]).toEqual([-190, 190, 10, 180, -180, -179])
  expect(circularMeanLongitude([179, -179])).toBeCloseTo(180, 9)
  expect(Number.isNaN(circularMeanLongitude([]))).toBe(true)
  expect(equalAreaCell(179.9, 0, 360, 180)).toMatchObject({x: 0, y: 90, longitude: -180})
  const ccw = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]
  expect(ringWinding(ccw)).toBe(1)
  const rewound = rewindForD3({type: 'Polygon', coordinates: [ccw]})
  expect(ringWinding(rewound.coordinates[0])).toBe(-1)
  expect(ccw[1]).toEqual([1, 0])
  const bits = new Uint8Array([0b10100000])
  expect([bitmaskBit(bits, 0), bitmaskBit(bits, 1), bitmaskBit(bits, 2)]).toEqual([true, false, true])
  expect([...unpackBitmask(bits, 3, 1)]).toEqual([255, 0, 255])
  expect([...unpackBitmask(new Uint8Array([0b10000000]), 1, 2, {flipY: true, on: 1})]).toEqual([0, 1])
  const raw = new ArrayBuffer(4); new DataView(raw).setInt16(0, -5, true); new DataView(raw).setInt16(2, 300, true)
  expect([...decodeInt16Grid(raw, 2, 1)]).toEqual([-5, 300])
})
