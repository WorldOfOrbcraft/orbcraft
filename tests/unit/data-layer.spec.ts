import {test, expect} from 'bun:test'
import {brotliCompressSync, gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {fetchVerified, fetchVerifiedJson, verifyResponse, sha256Hex, assertSha256, isGzip, IntegrityError, resolveFileUrl} from '../../dist/data-verified.js'
import {Admission, mapBounded, raceAbort, abortableDelay, lazyOnce, SharedFlights} from '../../dist/data-concurrency.js'
import {ByteLimitError, readBoundedStream} from '../../dist/data-stream.js'
import {hashShardPrefix, prefixShardKey, findRangeShard, nearestIndex} from '../../dist/data-shards.js'
import {LatestFrameScheduler, NewestResultGate} from '../../dist/render-worker.js'
import {acceptsEncoding, readOnlyHandler, sendCached, parseOffsetPage, parseBbox, HttpError} from '../../dist/server.js'

const hex = (bytes: import('node:crypto').BinaryLike) => createHash('sha256').update(bytes).digest('hex')
const respond = (body: BodyInit | null | undefined) => async () => new Response(body)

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
  const order: string[] = []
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
  const seen: number[] = []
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
  const sent: [number, {key: string}][] = []
  const scheduler = new LatestFrameScheduler<{key: string}, string>({send: (id, request) => sent.push([id, request]), present() {}, same: (a, b) => a.key === b.key})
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
  const headers: Record<string, string | number | readonly string[] | undefined> = {}
  const response = {
    headers, statusCode: 0, body: undefined as string | Uint8Array | undefined,
    setHeader(name: string, value: string | number | readonly string[]) { headers[name.toLowerCase()] = value; return this },
    end(body?: string | Uint8Array) { this.body = body; return this },
  }
  return response as typeof response & import('../../src/server/http').ResponseLike
}

test('readOnlyHandler guards methods and turns errors into a JSON envelope', async () => {
  const handler = readOnlyHandler(({url}) => { if (url.pathname === '/boom') throw new Error('secret'); throw new HttpError(404, 'missing') })
  const post = fakeResponse(); await handler({method: 'POST', url: '/', headers: {}}, post)
  expect([post.statusCode, post.headers.allow]).toEqual([405, 'GET, HEAD'])
  const missing = fakeResponse(); await handler({method: 'GET', url: '/x', headers: {}}, missing)
  expect([missing.statusCode, JSON.parse(String(missing.body)).error.message]).toEqual([404, 'missing'])
  const error = console.error; console.error = () => {}
  const boom = fakeResponse(); await handler({method: 'GET', url: '/boom', headers: {}}, boom)
  console.error = error
  expect(boom.statusCode).toBe(500)
  expect(boom.body).not.toContain('secret')
})

test('sendCached answers 304, passes gzip through under an entity tag of its own and decodes for clients without gzip', () => {
  const body = gzipSync(Buffer.from('{"ok":true}'))
  const send = (headers: import('node:http').IncomingHttpHeaders) => {const response = fakeResponse(); sendCached({headers}, response, {etag: 'abc', body, gzip: true}); return response}
  const fresh = send({'accept-encoding': 'gzip, br'})
  expect([fresh.statusCode, fresh.headers['content-encoding'], fresh.headers.etag, fresh.headers.vary]).toEqual([200, 'gzip', '"abc-gzip"', 'Accept-Encoding'])
  expect(fresh.body).toBe(body)
  const plain = send({})
  expect([plain.statusCode, plain.headers['content-encoding'], plain.headers.etag, String(plain.body)]).toEqual([200, undefined, '"abc"', '{"ok":true}'])
  // Each tag is matched only for a client that would get the answer it names.
  expect(send({'accept-encoding': 'gzip', 'if-none-match': 'W/"abc-gzip"'}).statusCode).toBe(304)
  expect(send({'if-none-match': '"abc"'}).statusCode).toBe(304)
  const other = send({'accept-encoding': 'gzip;q=0, identity', 'if-none-match': '"abc-gzip"'})
  expect([other.statusCode, other.headers['content-encoding'], other.body!.toString()]).toEqual([200, undefined, '{"ok":true}'])
  expect(send({'accept-encoding': 'gzip', 'if-none-match': '"abc"'}).statusCode).toBe(200)
})

test('sendCached passes a Brotli body through under an entity tag of its own and decodes it for the rest', () => {
  const text = JSON.stringify({ok: true, rows: Array.from({length: 40}, (_, i) => i)}), body = brotliCompressSync(Buffer.from(text))
  const send = (headers: import('node:http').IncomingHttpHeaders, cached: Parameters<typeof sendCached>[2] = {etag: 'abc', body, encoding: 'br'}) => {const response = fakeResponse(); sendCached({headers}, response, cached); return response}
  const fresh = send({'accept-encoding': 'gzip, deflate, br'})
  expect([fresh.statusCode, fresh.headers['content-encoding'], fresh.headers.etag, fresh.headers.vary]).toEqual([200, 'br', '"abc-br"', 'Accept-Encoding'])
  expect(fresh.body).toBe(body)
  // The answer says how many bytes it sends, which Node leaves out of an answer to HEAD: the coded ones passed
  // through, the decoded ones for the rest, and none with a 304.
  expect(fresh.headers['content-length']).toBe(String(body.byteLength))
  expect(send({'accept-encoding': 'gzip'}).headers['content-length']).toBe(String(Buffer.byteLength(text)))
  expect(send({'accept-encoding': 'br', 'if-none-match': '"abc-br"'}).headers['content-length']).toBe(undefined)
  // A tag that comes quoted keeps its quotes.
  expect(send({'accept-encoding': 'br'}, {etag: '"abc"', body, encoding: 'br'}).headers.etag).toBe('"abc-br"')
  // A client that does not read Brotli gets the content itself under the plain tag, and is still told that the answer varies.
  for (const accept of [undefined, 'gzip', 'gzip, deflate', 'br;q=0, gzip', 'br; q=0.0', 'br;q=none', '*', 'brotli', 'x-br']) {
    const plain = send(accept === undefined ? {} : {'accept-encoding': accept})
    expect([plain.statusCode, plain.headers['content-encoding'], plain.headers.etag, plain.headers.vary, String(plain.body)]).toEqual([200, undefined, '"abc"', 'Accept-Encoding', text])
  }
  for (const accept of ['br', 'BR', 'gzip;q=0.5, br;q=1', 'gzip, br; q=0.001', ' br ', 'br;level=4']) expect(send({'accept-encoding': accept}).headers['content-encoding']).toBe('br')
  // The tag of the Brotli answer is matched for a client that would get that answer, and for no other.
  const unchanged = send({'accept-encoding': 'br', 'if-none-match': '"abc-br"'})
  expect([unchanged.statusCode, unchanged.body, unchanged.headers['content-encoding'], unchanged.headers.etag]).toEqual([304, undefined, undefined, '"abc-br"'])
  expect(send({'accept-encoding': 'br', 'if-none-match': 'W/"abc-br", "other"'}).statusCode).toBe(304)
  expect(send({'accept-encoding': 'br', 'if-none-match': '"abc"'}).statusCode).toBe(200)
  expect(send({'accept-encoding': 'gzip', 'if-none-match': '"abc-br"'}).statusCode).toBe(200)
  expect(send({'accept-encoding': 'gzip', 'if-none-match': '"abc"'}).statusCode).toBe(304)
  // gzip named as the encoding is the gzip of before, under its own tag; a weight of zero is not taken for acceptance.
  const zip = gzipSync(Buffer.from(text))
  const zipped = send({'accept-encoding': 'gzip, br'}, {etag: 'abc', body: zip, encoding: 'gzip'})
  expect([zipped.headers['content-encoding'], zipped.headers.etag, zipped.body]).toEqual(['gzip', '"abc-gzip"', zip])
  const refused = send({'accept-encoding': 'gzip;q=0, br'}, {etag: 'abc', body: zip, gzip: true})
  expect([refused.headers['content-encoding'], refused.body!.toString()]).toEqual([undefined, text])
  expect(send({'accept-encoding': 'x-gzip'}, {etag: 'abc', body: zip, gzip: true}).headers['content-encoding']).toBe('gzip')
  // What `encoding` says of the body counts where both are given.
  expect(send({'accept-encoding': 'gzip, br'}, {etag: 'abc', body, gzip: true, encoding: 'br'}).headers['content-encoding']).toBe('br')
  // A body without a coding is sent as it is, and the answer does not vary.
  const bare = send({'accept-encoding': 'gzip, br'}, {etag: 'abc', body: Buffer.from(text)})
  expect([bare.headers['content-encoding'], bare.headers.vary, bare.headers.etag, bare.body!.toString()]).toEqual([undefined, undefined, '"abc"', text])
  expect([acceptsEncoding({headers: {'accept-encoding': 'gzip, br'}}, 'br'), acceptsEncoding({headers: {'accept-encoding': 'gzip'}}, 'br'), acceptsEncoding({headers: {}}, 'gzip'),
    acceptsEncoding({headers: {'accept-encoding': ['gzip', 'br']} as Record<string, string[]>}, 'br'), acceptsEncoding({headers: {'accept-encoding': 'br'}}, 'gzip')]).toEqual([true, false, false, true, false])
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
  const cache = new ByteCache<string>(1000, value => value.length, {maxEntries: 2})
  const key = (part: string) => ({resource: 'r', version: '1' as const, part})
  await cache.get(key('a'), async () => 'aa')
  await cache.get(key('b'), async () => 'bb')
  expect(cache.peek(key('a'))).toBe('aa')
  await cache.get(key('c'), async () => 'cc')
  // peek did not refresh "a", so it was the least recent entry.
  expect([cache.has(key('a')), cache.has(key('b')), cache.has(key('c'))]).toEqual([false, true, true])
  expect(cache.delete(key('b'))).toBe(true)
  expect(cache.diagnostics.bytes).toBe(2)
  let finish: ((value: string) => void) | undefined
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
  const settled: boolean[] = []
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
  const sent: number[] = [], aborted: number[] = [], presented: string[] = []
  const scheduler = new LatestFrameScheduler<string, string>({send: (id, request) => sent.push(id), present: (response) => presented.push(response),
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
  expect(JSON.parse(String(missing.body))).toEqual({status: 404, message: 'gone'})
  expect(() => parseBbox('170,-10,-170,10', {antimeridian: false})).toThrow()
  expect(parseBbox('190,-10,350,10'.replace('190', '170'), {maximumEast: 360})).toEqual([170, -10, 350, 10])
  expect(() => parseBbox('0,,5,5')).toThrow('west,south')
  expect(() => parseBbox('0,0,40,10', {maximumSpanDegrees: 30, messages: {span: 'too wide'}})).toThrow('too wide')
})

test('floodFill fills open cells, wraps longitude and skips invalid seeds', async () => {
  const {floodFill, connectedOcean} = await import('../../dist/terrain.js')
  // 4x2 grid; column 1 is a wall, so only wrapping joins column 0 to columns 2-3.
  const open = (i: number) => i % 4 !== 1
  expect(floodFill(4, 2, open, [0, -1, 99, 1]).cells).toBe(2)
  expect(floodFill(4, 2, open, [0], {wrapX: true}).cells).toBe(6)
  const elevation = [-5, 3, -2, -1]
  expect(Array.from(connectedOcean(elevation, 4, 1, 0, [0]).ocean)).toEqual([1, 0, 0, 0])
  expect(() => connectedOcean(elevation, 4, 1, 0, [1])).toThrow('seed')
})

test('0.10.2: count-only ByteCache with set, digest-returning assertSha256 and Admission errors', async () => {
  const {ByteCache} = await import('../../dist/data-cache.js')
  const cache = new ByteCache(Number.POSITIVE_INFINITY, () => 0, {maxEntries: 2})
  const key = (part: string) => ({resource: 'r', version: '1' as const, part})
  cache.set(key('a'), 'A'); cache.set(key('b'), 'B'); cache.set(key('c'), 'C')
  expect([cache.has(key('a')), cache.peek(key('c'))]).toEqual([false, 'C'])
  expect(await cache.get(key('b'), async () => 'loaded')).toBe('B')
  expect(await assertSha256('x', hex(Buffer.from('x')))).toBe(hex(Buffer.from('x')))
  const admission = new Admission(1, {maxWaiting: 0, queueFullError: () => new Error('busy'), timeoutError: () => new Error('slow')})
  const release = await admission.acquire()
  await expect(admission.acquire()).rejects.toThrow('busy')
  release()
  const timed = new Admission(1, {timeoutError: () => new Error('slow')})
  const held = await timed.acquire()
  await expect(timed.acquire(undefined, 1)).rejects.toThrow('slow')
  held()
})

test('0.10.2: verifyResponse checks hashes and returns an unread copy', async () => {
  const {verifyResponse} = await import('../../dist/data-verified.js')
  const source = Buffer.from('{"ok":1}'), encoded = gzipSync(source)
  const result = await verifyResponse(new Response(encoded, {headers: {'x-a': '1'}}), {sha256: hex(encoded), sourceSha256: hex(source)}, {maximumBytes: 1 << 20})
  expect(new TextDecoder().decode(result.decoded)).toBe('{"ok":1}')
  expect(result.response.headers.get('x-a')).toBe('1')
  expect(hex(Buffer.from(await result.response.arrayBuffer()))).toBe(hex(encoded))
  await expect(verifyResponse(new Response(source), {sha256: '0'.repeat(64)}, {maximumBytes: 99})).rejects.toBeInstanceOf(IntegrityError)
})

test('0.10.2: scheduler partial replies and fail result', () => {
  const presented: string[] = []
  const scheduler = new LatestFrameScheduler<string, string, number>({send() {}, present: response => presented.push(response), discard() {}})
  scheduler.request('a')
  expect(scheduler.runningId).toBe(1)
  expect(scheduler.partial(1, 'coarse')).toBe(true)
  expect(scheduler.partial(9, 'stray')).toBe(false)
  scheduler.complete(1, 'fine')
  expect(presented).toEqual(['coarse', 'fine'])
  scheduler.request('b')
  expect(scheduler.fail(2)).toBe(true)
  expect(scheduler.fail(2)).toBe(false)
})

test('0.10.2: server paging names, west limit and error cache policy', async () => {
  const page = parseOffsetPage(new URLSearchParams('offset=10'), {limit: 5, max: 5, cursorParam: 'offset'})
  expect(page.nextOffset([1, 2, 3, 4, 5, 6])).toBe(15)
  expect(page.nextOffset([1])).toBe(null)
  expect(() => parseOffsetPage(new URLSearchParams('offset=x'), {limit: 5, max: 5, cursorParam: 'offset'})).toThrow('offset')
  expect(parseBbox('190,-10,200,10', {maximumWest: 360, maximumEast: 360})).toEqual([190, -10, 200, 10])
  expect(() => parseBbox('190,-10,200,10')).toThrow()
  const handler = readOnlyHandler(() => { throw new HttpError(400, 'bad') }, {errorCacheControl: 'no-store, max-age=0'})
  const response = fakeResponse(); await handler({method: 'GET', url: '/', headers: {}}, response)
  expect(response.headers['cache-control']).toBe('no-store, max-age=0')
})

test('0.10.3: recorded sizes and custom verification errors', async () => {
  const source = Buffer.from('{"ok":1}'), encoded = gzipSync(source)
  const file = {url: 'a.gz', sha256: hex(encoded), sourceSha256: hex(source), bytes: encoded.length, sourceBytes: source.length}
  expect(await fetchVerifiedJson(file, {maximumBytes: 99, fetch: respond(encoded)})).toEqual({ok: 1})
  await expect(fetchVerified({...file, sourceBytes: 3}, {maximumBytes: 99, fetch: respond(encoded)})).rejects.toBeInstanceOf(RangeError)
  await expect(fetchVerified({url: 'p', sourceBytes: 2}, {maximumBytes: 99, fetch: respond(source)})).rejects.toThrow('expected 2')
  const kinds: string[] = []
  const createError = (f: import('../../src/data/verified').VerificationFailure) => { kinds.push(`${f.kind}:${('decoded' in f ? f.decoded : undefined)}`); return new Error('grid checksum mismatch') }
  await expect(fetchVerified({...file, sourceSha256: '0'.repeat(64)}, {maximumBytes: 99, fetch: respond(encoded), createError})).rejects.toThrow('grid checksum')
  await expect(fetchVerified({...file, bytes: 1}, {maximumBytes: 99, fetch: respond(encoded), createError})).rejects.toThrow('grid checksum')
  expect(kinds).toEqual(['sha256:true', 'size:false'])
})

test('0.10.3: lazyOnce shares a load and retries after failure', async () => {
  let calls = 0
  const load = lazyOnce(async () => { calls++; if (calls === 1) throw new Error('first'); return calls })
  await expect(load()).rejects.toThrow('first')
  expect(await Promise.all([load(), load()])).toEqual([2, 2])
  expect(calls).toBe(2)
  load.reset()
  expect(await load()).toBe(3)
})

test('0.10.3: offset paging with trimmed pages and fixed limits', () => {
  const page = parseOffsetPage(new URLSearchParams('offset=100&limit=7'), {limit: 100, max: 100, cursorParam: 'offset', limitParam: null, invalidCursorMessage: 'Invalid boundary offset'})
  expect(page.limit).toBe(100)
  const rows = Array.from({length: 101}, (_, i) => i)
  expect(page.nextOffset(rows, 40)).toBe(140)
  expect(page.nextOffset(rows)).toBe(200)
  expect(page.nextOffset(rows.slice(0, 40), 40)).toBe(null)
  expect(() => parseOffsetPage(new URLSearchParams('offset=-1'), {limit: 1, max: 1, cursorParam: 'offset', invalidCursorMessage: 'Invalid boundary offset'})).toThrow('Invalid boundary offset')
})

test('0.10.3: scheduler failure replies, progress and abort on cancel; newest result gate', () => {
  const presented: string[] = [], aborted: number[] = [], progress: number[][] = []
  const scheduler = new LatestFrameScheduler<string, string, number>({send() {}, present: r => presented.push(r), discard() {},
    abort: id => aborted.push(id), abortOnCancel: true, progress: (value, request, id) => progress.push([id, value])})
  scheduler.request('a')
  expect(scheduler.report(1, 0.5)).toBe(true)
  expect(scheduler.fail(1, 'error shown')).toBe(true)
  scheduler.request('b')
  scheduler.cancel()
  expect(scheduler.report(2, 0.1)).toBe(false)
  expect(aborted).toEqual([2])
  expect(scheduler.fail(2, 'late error')).toBe(false)
  expect([presented, progress]).toEqual([['error shown'], [[1, 0.5]]])
  const gate = new NewestResultGate()
  const one = gate.next(), two = gate.next(), three = gate.next()
  expect(gate.accept(two)).toBe(true)
  expect(gate.accept(one)).toBe(false)
  expect(gate.isLatest(three)).toBe(true)
  gate.cancel()
  expect(gate.accept(three)).toBe(false)
  expect(gate.accept(gate.next())).toBe(true)
})

test('0.10.4: a body the browser already decoded is checked against source values only', async () => {
  const source = Buffer.from('{"ok":1}'), encoded = gzipSync(source)
  const file = {url: 'a.gz', sha256: hex(encoded), sourceSha256: hex(source), bytes: encoded.length, sourceBytes: source.length}
  // Served with Content-Encoding: gzip, the fetch body is already plain.
  expect(await fetchVerifiedJson(file, {maximumBytes: 99, fetch: respond(source)})).toEqual({ok: 1})
  const seen: import('../../src/data/verified').VerificationFailure[] = []
  const createError = (f: import('../../src/data/verified').VerificationFailure) => { seen.push(f); return new Error(`${f.kind}`) }
  await expect(fetchVerified({...file, sourceBytes: 1}, {maximumBytes: 99, fetch: respond(source), createError})).rejects.toThrow('size')
  await expect(fetchVerified(file, {maximumBytes: 99, fetch: async () => new Response('x', {status: 404}), createError})).rejects.toThrow('http')
  expect(seen.map(f => [f.kind, ('encoded' in f ? f.encoded : null), ('status' in f ? f.status : null)])).toEqual([['size', false, null], ['http', null, 404]])
  const lazy = lazyOnce(async () => 1)
  expect(lazy.peek()).toBe(undefined)
  const started = lazy()
  expect(lazy.peek()).toBe(started)
})

test('0.10.5: byte limits reach createError; defaults keep their messages', async () => {
  const big = Buffer.alloc(64, 1), file = {url: 'big.bin'}
  const seen: import('../../src/data/verified').VerificationFailure[] = []
  const createError = (f: import('../../src/data/verified').VerificationFailure) => { seen.push(f); return new Error(`custom ${f.kind}`) }
  await expect(fetchVerified(file, {maximumBytes: 8, fetch: respond(big), createError})).rejects.toThrow('custom limit')
  const announced = async () => new Response(big, {headers: {'content-length': '64'}})
  await expect(fetchVerified(file, {maximumBytes: 8, fetch: announced, createError})).rejects.toThrow('custom limit')
  const bomb = gzipSync(Buffer.alloc(4096))
  await expect(verifyResponse(new Response(bomb), {}, {maximumBytes: 1024, createError})).rejects.toThrow('custom limit')
  expect(seen.map(f => [f.label, ('maximum' in f ? f.maximum : undefined), ('decoded' in f ? f.decoded : undefined)])).toEqual([['big.bin', 8, false], ['big.bin', 8, false], ['response (decoded)', 1024, true]])
  const plain = await fetchVerified(file, {maximumBytes: 8, fetch: respond(big)}).catch(error => error)
  expect(plain).toBeInstanceOf(ByteLimitError)
  expect([plain.name, plain.message]).toEqual(['Error', 'Artifact exceeds 8 bytes'])
  const header = await fetchVerified(file, {maximumBytes: 8, fetch: announced}).catch(error => error)
  expect(header.message).toBe('big.bin exceeds 8 bytes')
  await expect(readBoundedStream(new Response(big).body!, 8)).rejects.toBeInstanceOf(ByteLimitError)
})

test('0.10.5: shared flights hold cleanups until settled and released, abort when abandoned', async () => {
  const flights = new SharedFlights()
  const log: string[] = []
  let finish!: (value: number) => void
  const load = (signal: AbortSignal, onDone: (fn: () => void) => void) => { onDone(() => log.push('lease')); signal.addEventListener('abort', () => log.push('abort')); return new Promise(resolve => { finish = resolve }) }
  const a = flights.join('k', load), b = flights.join('k', () => { throw new Error('second load') })
  expect(b.promise).toBe(a.promise)
  await Promise.resolve(); await Promise.resolve()
  finish(7)
  expect(await a.promise).toBe(7)
  a.release(); a.release()
  expect(log).toEqual([])
  const late = flights.join('k', () => { throw new Error('no reload while held') })
  expect(await late.promise).toBe(7)
  b.release(); expect(log).toEqual([])
  late.release()
  expect(log).toEqual(['lease'])
  expect(flights.size).toBe(0)
  // Every holder leaves before the load settles: abort, then clean up once it settles.
  log.length = 0
  let reject!: (error: unknown) => void
  const c = flights.join('k', (signal, onDone) => { onDone(() => log.push('lease')); signal.addEventListener('abort', () => { log.push('abort'); reject(signal.reason) }); return new Promise((_, r) => { reject = r }) })
  c.promise.catch(() => undefined)
  await Promise.resolve(); await Promise.resolve()
  c.release()
  await c.promise.catch(() => undefined)
  expect(log).toEqual(['abort', 'lease'])
  expect(flights.has('k')).toBe(false)
  expect(() => flights.join('k', load, AbortSignal.abort())).toThrow()
})

test('0.10.5: newest result gate exposes newest id and a non-consuming check; ByteCache peek can touch', async () => {
  const gate = new NewestResultGate()
  expect(gate.newest).toBe(0)
  const one = gate.next(), two = gate.next()
  expect([gate.newest, gate.canAccept(one), gate.canAccept(3)]).toEqual([2, true, false])
  expect(gate.accept(two)).toBe(true)
  expect(gate.canAccept(one)).toBe(false)
  const {ByteCache} = await import('../../dist/data-cache.js')
  const cache = new ByteCache(Infinity, () => 1, {maxEntries: 2})
  const key = (part: string) => ({resource: 'r', version: '1' as const, part})
  cache.set(key('a'), 1); cache.set(key('b'), 2)
  expect(cache.peek(key('a'), {touch: true})).toBe(1)
  cache.set(key('c'), 3)
  expect([cache.has(key('a')), cache.has(key('b'))]).toEqual([true, false])
})
