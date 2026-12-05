import {test, expect} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {fetchVerified, fetchVerifiedJson, sha256Hex, assertSha256, isGzip, IntegrityError, resolveFileUrl} from '../../dist/data-verified.js'
import {Admission, mapBounded, raceAbort, abortableDelay} from '../../dist/data-concurrency.js'
import {hashShardPrefix, prefixShardKey, findRangeShard, nearestIndex} from '../../dist/data-shards.js'
import {LatestFrameScheduler} from '../../dist/render-worker.js'
import {readOnlyHandler, sendCached, parseOffsetPage, parseBbox, HttpError} from '../../dist/server.js'

const hex = bytes => createHash('sha256').update(bytes).digest('hex')
const respond = body => async () => new Response(body)

test('sha256Hex matches node:crypto for bytes, views and strings', async () => {
  const bytes = new TextEncoder().encode('Tiktaalik roseae')
  expect(await sha256Hex(bytes)).toBe(hex(bytes))
  expect(await sha256Hex(bytes.buffer)).toBe(hex(bytes))
  expect(await sha256Hex('Tiktaalik roseae')).toBe(hex(bytes))
  expect(await sha256Hex(new Uint8Array(bytes.buffer, 2, 4))).toBe(hex(bytes.subarray(2, 6)))
  await expect(assertSha256(bytes, '0'.repeat(64), 'sample')).rejects.toBeInstanceOf(IntegrityError)
})

test('fetchVerified checks the transmitted hash, decodes gzip and checks the decoded hash', async () => {
  const source = Buffer.from(JSON.stringify({id: 'txn:1', name: 'Pan'}))
  const encoded = gzipSync(source)
  expect(isGzip(encoded)).toBe(true)
  const file = {url: 'a.json.gz', sha256: hex(encoded), sourceSha256: hex(source)}
  expect(await fetchVerifiedJson(file, {maximumBytes: 1 << 20, fetch: respond(encoded)})).toEqual({id: 'txn:1', name: 'Pan'})
  await expect(fetchVerified({...file, sourceSha256: hex(Buffer.from('other'))}, {maximumBytes: 1 << 20, fetch: respond(encoded)})).rejects.toThrow('decoded')
  await expect(fetchVerified({url: 'b.json', sha256: hex(Buffer.from('x'))}, {maximumBytes: 1 << 20, fetch: respond(source)})).rejects.toBeInstanceOf(IntegrityError)
  // Plain bodies are checked against sourceSha256 when it is present.
  expect(new Uint8Array(await fetchVerified({url: 'c.json', sha256: hex(encoded), sourceSha256: hex(source)}, {maximumBytes: 1 << 20, fetch: respond(source)}))).toEqual(new Uint8Array(source))
  await expect(fetchVerified({url: 'd'}, {maximumBytes: 4, fetch: respond(source)})).rejects.toThrow()
  expect(await fetchVerifiedJson({url: 'e.ndjson', mediaType: 'application/x-ndjson'}, {maximumBytes: 99, fetch: respond('{"a":1}\n{"a":2}\n')})).toEqual([{a: 1}, {a: 2}])
  expect(resolveFileUrl('/releases/x.json', '/evo/data/')).toBe('/evo/data/releases/x.json')
  expect(resolveFileUrl('https://h/x.json', '/evo/data/')).toBe('https://h/x.json')
})

test('Admission grants slots in order, skips aborted waiters and releases once', async () => {
  const admission = new Admission(1)
  const order = []
  const first = await admission.acquire()
  const aborted = new AbortController()
  const skipped = admission.acquire(aborted.signal)
  const second = admission.acquire().then(release => { order.push('second'); return release })
  aborted.abort(new Error('gone'))
  await expect(skipped).rejects.toThrow('gone')
  first(); first()
  ;(await second)()
  expect(order).toEqual(['second'])
  expect(admission.diagnostics).toEqual({active: 0, waiting: 0})
  const blocker = await admission.acquire()
  await expect(admission.acquire(undefined, 5)).rejects.toThrow('deadline')
  blocker()
})

test('mapBounded keeps order, bounds concurrency and aborts siblings on failure', async () => {
  let active = 0, peak = 0
  const result = await mapBounded([5, 1, 3, 2], 2, async (value, index) => {
    active++; peak = Math.max(peak, active)
    await abortableDelay(value)
    active--
    return value * 10 + index
  })
  expect(result).toEqual([50, 11, 32, 23])
  expect(peak).toBe(2)
  const seen = []
  await expect(mapBounded([1, 2, 3, 4], 2, async (value, _index, signal) => {
    if (value === 1) throw new Error('first failed')
    await abortableDelay(20, signal)
    seen.push(value)
  })).rejects.toThrow('first failed')
  expect(seen).toEqual([])
  const controller = new AbortController()
  const pending = raceAbort(new Promise(() => {}), controller.signal)
  controller.abort(new Error('stop'))
  await expect(pending).rejects.toThrow('stop')
})

test('shard helpers route by hash prefix, text prefix, range and nearest key', async () => {
  expect(await hashShardPrefix('CS5HF')).toBe(hex('CS5HF').slice(0, 2))
  expect(await hashShardPrefix('CS5HF', 2)).toBe(hex('CS5HF').slice(0, 4))
  expect(prefixShardKey('p')).toBe('p_')
  const shards = [{min: 'A', max: 'F'}, {min: 'G', max: 'M'}]
  expect(findRangeShard(shards, 'H', shard => shard)).toBe(shards[1])
  expect(findRangeShard(shards, 'Z', shard => shard)).toBeNull()
  expect(() => findRangeShard([{min: 'A', max: 'H'}, {min: 'G', max: 'M'}], 'B', shard => shard)).toThrow('overlapping')
  expect(nearestIndex([0, 10, 20], 14)).toBe(1)
  expect(nearestIndex([0, 10, 20], 15)).toBe(1)
  expect(nearestIndex([0, 10, 20], 16)).toBe(2)
  expect(nearestIndex([0, 10, 20], -5)).toBe(0)
  expect(nearestIndex([0, 10, 20], 99)).toBe(2)
  expect(nearestIndex([], 1)).toBe(-1)
})

test('LatestFrameScheduler skips a request equal to the newest accepted one', () => {
  const sent = []
  const scheduler = new LatestFrameScheduler({send: (id, request) => sent.push([id, request]), present() {}, same: (a, b) => a.key === b.key})
  scheduler.request({key: 'a'})
  scheduler.request({key: 'a'})
  scheduler.request({key: 'b'})
  scheduler.request({key: 'b'})
  scheduler.complete(1, 'done')
  expect(sent).toEqual([[1, {key: 'a'}], [2, {key: 'b'}]])
  scheduler.cancel()
  scheduler.complete(2, 'late')
  scheduler.request({key: 'b'})
  expect(sent.at(-1)).toEqual([3, {key: 'b'}])
})

function fakeResponse() {
  const headers = {}
  return {headers, statusCode: 0, body: undefined, setHeader(name, value) { headers[name.toLowerCase()] = value }, end(body) { this.body = body }}
}

test('readOnlyHandler guards methods and turns errors into a JSON envelope', async () => {
  const handler = readOnlyHandler(({url}) => { if (url.pathname === '/boom') throw new Error('secret'); throw new HttpError(404, 'missing') })
  const post = fakeResponse(); await handler({method: 'POST', url: '/', headers: {}}, post)
  expect([post.statusCode, post.headers.allow]).toEqual([405, 'GET, HEAD'])
  const missing = fakeResponse(); await handler({method: 'GET', url: '/x', headers: {}}, missing)
  expect([missing.statusCode, JSON.parse(missing.body).error.message]).toEqual([404, 'missing'])
  const error = console.error; console.error = () => {}
  const boom = fakeResponse(); await handler({method: 'GET', url: '/boom', headers: {}}, boom)
  console.error = error
  expect(boom.statusCode).toBe(500)
  expect(boom.body).not.toContain('secret')
})

test('sendCached answers 304, passes gzip through and decodes for clients without gzip', () => {
  const body = gzipSync(Buffer.from('{"ok":true}'))
  const fresh = fakeResponse(); sendCached({headers: {'accept-encoding': 'gzip, br'}}, fresh, {etag: 'abc', body, gzip: true})
  expect([fresh.statusCode, fresh.headers['content-encoding'], fresh.headers.etag]).toEqual([200, 'gzip', '"abc"'])
  const plain = fakeResponse(); sendCached({headers: {}}, plain, {etag: 'abc', body, gzip: true})
  expect(plain.body.toString()).toBe('{"ok":true}')
  const same = fakeResponse(); sendCached({headers: {'if-none-match': 'W/"abc"'}}, same, {etag: 'abc', body, gzip: true})
  expect(same.statusCode).toBe(304)
})

test('parseOffsetPage and parseBbox validate query parameters', () => {
  const page = parseOffsetPage(new URLSearchParams('limit=2&cursor=4'), {limit: 10, max: 50})
  expect([page.limit, page.offset, page.probe]).toEqual([2, 4, 3])
  expect(page.page(['a', 'b', 'c'])).toEqual({records: ['a', 'b'], nextCursor: '6'})
  expect(page.page(['a'])).toEqual({records: ['a']})
  expect(parseOffsetPage(new URLSearchParams('limit=999'), {limit: 10, max: 50}).limit).toBe(50)
  expect(() => parseOffsetPage(new URLSearchParams('cursor=-1'), {limit: 10, max: 50})).toThrow('cursor')
  expect(parseBbox('170,-10,-170,10')).toEqual([170, -10, -170, 10])
  expect(() => parseBbox('0,10,5,5')).toThrow()
  expect(() => parseBbox('0,0,40,10', 30)).toThrow('30')
})

test('ByteCache peeks, deletes, clears and bounds its entry count', async () => {
  const {ByteCache} = await import('../../dist/data-cache.js')
  const cache = new ByteCache(1000, value => value.length, {maxEntries: 2})
  const key = part => ({resource: 'r', version: '1', part})
  await cache.get(key('a'), async () => 'aa')
  await cache.get(key('b'), async () => 'bb')
  expect(cache.peek(key('a'))).toBe('aa')
  await cache.get(key('c'), async () => 'cc')
  // peek did not refresh "a", so it was the least recent entry.
  expect([cache.has(key('a')), cache.has(key('b')), cache.has(key('c'))]).toEqual([false, true, true])
  expect(cache.delete(key('b'))).toBe(true)
  expect(cache.diagnostics.bytes).toBe(2)
  let finish
  const loading = cache.get(key('d'), () => new Promise(resolve => { finish = resolve }))
  while (!finish) await new Promise(resolve => setTimeout(resolve, 0))
  expect(cache.delete(key('d'))).toBe(true)
  finish('dd')
  expect(await loading).toBe('dd')
  expect(cache.has(key('d'))).toBe(false)
  const aborted = cache.get(key('e'), signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
  cache.clear({abort: true, reason: new Error('cleared')})
  await expect(aborted).rejects.toThrow('cleared')
  expect(cache.diagnostics).toMatchObject({entries: 0, bytes: 0, inFlight: 0})
})

test('Admission bounds its queue and expires late waiters at grant time', async () => {
  const admission = new Admission(1, {maxWaiting: 1})
  const release = await admission.acquire()
  const waiting = admission.acquire(undefined, 5)
  await expect(admission.acquire()).rejects.toThrow('full')
  await expect(waiting).rejects.toThrow('deadline')
  const next = admission.acquire()
  release()
  ;(await next)()
  expect(admission.diagnostics).toEqual({active: 0, waiting: 0})
  const controller = new AbortController()
  const delay = abortableDelay(1, controller.signal)
  await delay
  controller.abort(new Error('late'))
  await expect(abortableDelay(1000, AbortSignal.abort(new Error('now')))).rejects.toThrow('now')
  await expect(assertSha256('x', '0'.repeat(64), 'x', actual => new Error(`custom ${actual.length}`))).rejects.toThrow('custom 64')
})

test('mapBounded can wait for running tasks, keep siblings alive and pause between tasks', async () => {
  const settled = []
  const failing = mapBounded([0, 1], 2, async (item, _, signal) => {
    if (item === 0) throw new Error('first')
    await new Promise(resolve => setTimeout(resolve, 10))
    settled.push(signal.aborted)
  }, undefined, {waitForRunning: true, abortOnFailure: false})
  await expect(failing).rejects.toThrow('first')
  expect(settled).toEqual([false])
  let pauses = 0
  expect(await mapBounded([1, 2, 3], 1, async item => item * 2, undefined, {between: async () => { pauses++ }})).toEqual([2, 4, 6])
  expect(pauses).toBe(2)
})

test('LatestFrameScheduler preempts running work and allows a retry after failure', () => {
  const sent = [], aborted = [], presented = []
  const scheduler = new LatestFrameScheduler({send: (id, request) => sent.push(id), present: (response) => presented.push(response),
    discard() {}, same: (a, b) => a === b, preempt: true, abort: id => aborted.push(id)})
  scheduler.request('a')
  scheduler.request('b')
  expect([sent, aborted]).toEqual([[1, 2], [1]])
  scheduler.complete(1, 'stale')
  scheduler.complete(2, 'fresh')
  expect(presented).toEqual(['fresh'])
  const serial = new LatestFrameScheduler({send: id => sent.push(id), present() {}, same: (a, b) => a === b})
  serial.request('x')
  serial.fail(3)
  serial.request('x')
  expect(sent.slice(2)).toEqual([1])
  serial.fail(1)
  serial.request('x')
  expect(sent.slice(2)).toEqual([1, 2])
})

test('readOnlyHandler and parseBbox accept options', async () => {
  const handler = readOnlyHandler(() => { throw new HttpError(404, 'gone') }, {methods: ['GET'], errorBody: (status, message) => ({status, message})})
  const head = fakeResponse(); await handler({method: 'HEAD', url: '/', headers: {}}, head)
  expect([head.statusCode, head.headers.allow]).toEqual([405, 'GET'])
  const missing = fakeResponse(); await handler({method: 'GET', url: '/', headers: {}}, missing)
  expect(JSON.parse(missing.body)).toEqual({status: 404, message: 'gone'})
  expect(() => parseBbox('170,-10,-170,10', {antimeridian: false})).toThrow()
  expect(parseBbox('190,-10,350,10'.replace('190', '170'), {maximumEast: 360})).toEqual([170, -10, 350, 10])
  expect(() => parseBbox('0,,5,5')).toThrow('west,south')
  expect(() => parseBbox('0,0,40,10', {maximumSpanDegrees: 30, messages: {span: 'too wide'}})).toThrow('too wide')
})

test('floodFill fills open cells, wraps longitude and skips invalid seeds', async () => {
  const {floodFill, connectedOcean} = await import('../../dist/terrain.js')
  // 4x2 grid; column 1 is a wall, so only wrapping joins column 0 to columns 2-3.
  const open = i => i % 4 !== 1
  expect(floodFill(4, 2, open, [0, -1, 99, 1]).cells).toBe(2)
  expect(floodFill(4, 2, open, [0], {wrapX: true}).cells).toBe(6)
  const elevation = [-5, 3, -2, -1]
  expect(Array.from(connectedOcean(elevation, 4, 1, 0, [0]).ocean)).toEqual([1, 0, 0, 0])
  expect(() => connectedOcean(elevation, 4, 1, 0, [1])).toThrow('seed')
})
