import {afterAll, beforeAll, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {brotliDecompressSync, gunzipSync, gzipSync} from 'node:zlib'
import {lcg, mulberry32, mulberry32Next, mulberry32Value} from '../../src/core/random'
import {mulberry32 as kernelMulberry} from '../../src/content/kernel'
import {GZIP_MIN_BYTES, inflateBytes, isGzip, startsAsGzip} from '../../src/data/gzip'
import {decodeStoredBytes, isGzip as bytesIsGzip} from '../../src/data/bytes'
import {decodeGzipBytes, readMaybeGzip} from '../../src/data/stream'
import {isGzip as verifiedIsGzip} from '../../src/data/verified'
import {acceptsEncoding, findPrecompressed, findSibling, precompressedPathOf, precompressedPaths} from '../../src/bundler/layout'
import {compressChecked, compressCheckedSync, compressedSize, compressedSizes} from '../../src/bundler/size'
import {blockingTime, median, quantile, spread} from '../../src/perf/stats'
import {serveStatic, serveVercel, type ServedSite} from '../../src/site/serve'
import {WorkerPool, WorkerRpc, serveWorkerRpc, type RpcEndpoint} from '../../src/render/workerRpc'
import {findDuplicates, RULES} from '../../tools/check-duplicates'

// 0.23.0 lib-runtime (docs/runtime-0230.md): one implementation per runtime concept, and its contract.

test('core/random: mulberry32 and lcg give the sequences of the copies they replaced', () => {
  // The copies, as they were written in content/kernel, geodesy/locate, three/stellarisGeometry and tools/perf.
  const oldMulberry = (seed: number) => {let s = seed >>> 0; return () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}}
  const oldLcg = (seed: number) => {let s = seed; return () => {s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296}}
  for (const seed of [0, 1, 7, 31, 0xffffffff, 123456789]) {
    const [a, b, c] = [mulberry32(seed), oldMulberry(seed), kernelMulberry(seed)]
    const [d, e] = [lcg(seed), oldLcg(seed >>> 0)]
    let state = seed >>> 0
    for (let i = 0; i < 1000; i++) {
      const x = a()
      expect(x).toBe(b()); expect(x).toBe(c())
      state = mulberry32Next(state); expect(mulberry32Value(state)).toBe(x)
      expect(d()).toBe(e())
    }
  }
})

test('data/gzip: one test (whole member: 18 bytes, 1f 8b 08) and one inflation for every module', async () => {
  const zipped = new Uint8Array(gzipSync(Buffer.from('hello orbcraft')))
  expect(isGzip(zipped)).toBe(true)
  expect(isGzip(zipped.buffer)).toBe(true)
  expect(bytesIsGzip).toBe(isGzip)
  expect(verifiedIsGzip).toBe(isGzip)
  // 0.23.0 behaviour change: two bytes 1f 8b are not gzip unless a whole member could follow.
  expect(isGzip(Uint8Array.of(0x1f, 0x8b, 8, 0))).toBe(false)
  expect(isGzip(Uint8Array.of(0x1f, 0x8b, 9, ...new Array(20).fill(0)))).toBe(false)
  expect(isGzip(new Uint8Array(gzipSync(new Uint8Array(0))))).toBe(true)
  expect(gzipSync(new Uint8Array(0)).length).toBeGreaterThanOrEqual(GZIP_MIN_BYTES)
  // A file head of two bytes is judged as a head.
  expect(startsAsGzip(Uint8Array.of(0x1f, 0x8b))).toBe(true)
  expect(startsAsGzip(Uint8Array.of(0x1f, 0x8b, 9))).toBe(false)
  expect(new TextDecoder().decode(await inflateBytes(zipped))).toBe('hello orbcraft')
  expect(new TextDecoder().decode(new Uint8Array(await decodeGzipBytes(zipped, 100)))).toBe('hello orbcraft')
  await expect(decodeGzipBytes(zipped, 4)).rejects.toThrow('exceeds 4 bytes')
  expect(new TextDecoder().decode(await decodeStoredBytes(zipped, {maximumBytes: 100}))).toBe('hello orbcraft')
  const plain = Uint8Array.of(0x1f, 0x8b, 1, 2)
  expect(new Uint8Array(await readMaybeGzip(new Blob([plain]).stream(), {maximumEncodedBytes: 10}))).toEqual(plain)
  // A view into a larger buffer inflates its own bytes only.
  const padded = new Uint8Array(zipped.length + 8); padded.set(zipped, 4)
  expect(new TextDecoder().decode(await inflateBytes(padded.subarray(4, 4 + zipped.length)))).toBe('hello orbcraft')
})

test('bundler/layout: the precompressed layout in one place', () => {
  expect(precompressedPaths('dist/assets/')).toEqual({br: 'dist/assets-br', identity: 'dist/assets-identity'})
  expect(precompressedPaths('/evo/assets')).toEqual({br: '/evo/assets-br', identity: '/evo/assets-identity'})
  expect(precompressedPathOf('/assets', '/assets/a/b.js', 'br')).toBe('/assets-br/a/b.js')
  expect(precompressedPathOf('/assets', '/other/b.js', 'br')).toBeNull()
  const files = new Set(['/assets-br/a/b.js', '/assets-identity/a/b.js', '/x/y.css', '/x/y.css.gz', '/x/y.css.br'])
  const exists = (path: string) => files.has(path)
  expect(findPrecompressed('/assets/a/b.js', true, exists)).toEqual({path: '/assets-br/a/b.js', encoding: 'br'})
  expect(findPrecompressed('/assets/a/b.js', false, exists)).toEqual({path: '/assets-identity/a/b.js', encoding: null})
  expect(findPrecompressed('/nope/a.js', true, exists)).toBeNull()
  expect(findSibling('/x/y.css', {br: true, gzip: true}, exists)).toEqual({path: '/x/y.css.br', encoding: 'br'})
  expect(findSibling('/x/y.css', {gzip: true}, exists)).toEqual({path: '/x/y.css.gz', encoding: 'gzip'})
  expect(findSibling('/x/y.css', {}, exists)).toBeNull()
  expect(acceptsEncoding('gzip, deflate, br', 'br')).toBe(true)
  expect(acceptsEncoding('gzip, br;q=0', 'br')).toBe(false)
  expect(acceptsEncoding('gzip;q=0.5', 'gzip')).toBe(true)
  expect(acceptsEncoding('*', 'br')).toBe(true)
  expect(acceptsEncoding('identity', 'gzip')).toBe(false)
})

test('bundler/size: Brotli 11 and gzip 9 everywhere, and checked copies', async () => {
  const text = 'orbcraft '.repeat(500)
  const sizes = compressedSizes(text)
  expect(sizes.bytes).toBe(4500)
  expect(sizes.gzip).toBe(gzipSync(text, {level: 9}).length)
  expect(sizes.brotli).toBeLessThanOrEqual(sizes.gzip)
  expect(compressedSize(text, {encoding: 'identity'})).toBe(4500)
  const bytes = new TextEncoder().encode(text)
  expect(new TextDecoder().decode(brotliDecompressSync(await compressChecked(bytes, 'br')))).toBe(text)
  expect(new TextDecoder().decode(gunzipSync(compressCheckedSync(bytes, 'gzip', 9)))).toBe(text)
  expect(() => compressedSize(text, {encoding: 'br', level: 12})).toThrow(RangeError)
})

test('perf/stats: the nearest-rank median (lower middle) and blocking time', () => {
  expect(median([4, 1, 3, 2])).toBe(2)
  expect(median([5, 1, 3])).toBe(3)
  expect(median([null, undefined, NaN, 7])).toBe(7)
  expect(median([])).toBeNull()
  const input = [3, 1, 2]
  quantile(input, 0.95)
  expect(input).toEqual([3, 1, 2])
  expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10)
  expect(spread([10, 20, 30])).toEqual({p50: 20, p95: 30, max: 30})
  expect(blockingTime([40, 60, 150])).toBe(110)
  // Lighthouse TBT counts from first contentful paint: a task across it counts its part after it.
  expect(blockingTime([[0, 200], [300, 40], [500, 80]], {from: 100})).toBe(50 + 30)
})

let dir: string, served: ServedSite[] = []
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'orbcraft-runtime-0230-'))
  writeFileSync(join(dir, 'index.html'), '<canvas></canvas>')
  mkdirSync(join(dir, 'assets-br')); mkdirSync(join(dir, 'assets-identity'))
  writeFileSync(join(dir, 'assets-br', 'a.js'), 'brotli bytes')
  writeFileSync(join(dir, 'assets-identity', 'a.js'), 'export {}')
  writeFileSync(join(dir, 'style.css'), 'body{}')
  writeFileSync(join(dir, 'style.css.gz'), gzipSync('body{}'))
})
afterAll(async () => {
  for (const site of served) await site.close()
  rmSync(dir, {recursive: true, force: true})
})

test('site/serve: one server, a vercel router and a static router, one content-type table', async () => {
  const site = await serveStatic(dir); served.push(site)
  const get = (path: string, headers: Record<string, string> = {}) => fetch(site.origin + path, {headers, decompress: false} as RequestInit)
  const moved = await get('/assets/a.js', {'accept-encoding': 'br'})
  expect(moved.headers.get('content-encoding')).toBe('br')
  expect(moved.headers.get('content-type')).toBe('application/javascript; charset=utf-8')
  expect(moved.headers.get('cache-control')).toBe('no-store')
  expect(await (await get('/assets/a.js', {'accept-encoding': 'gzip'})).text()).toBe('export {}')
  const css = await get('/style.css', {'accept-encoding': 'gzip'})
  expect(css.headers.get('content-encoding')).toBe('gzip')
  expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8')
  expect(await (await get('/some/route')).text()).toBe('<canvas></canvas>')
  expect((await get('/missing.js')).status).toBe(404)
  expect((await get('/..%2f..%2fetc%2fpasswd')).status).toBe(403)
  const vercel = await serveVercel({dir, config: {rewrites: [{source: '/(.*)', destination: '/index.html'}]}}); served.push(vercel)
  const page = await fetch(vercel.origin + '/anything')
  expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8')
  // serveVercel answers a climbing path as Vercel does (no such file: the rules decide), and never serves outside.
  expect(await (await fetch(vercel.origin + '/..%2f..%2fetc%2fpasswd')).text()).toBe('<canvas></canvas>')
})

/** A worker double: a MessageChannel whose far end runs serveWorkerRpc; counts how many were made and ended. */
function workers<Request, Response>(handle: (request: Request) => Response | Promise<Response>) {
  const made: {terminated: boolean}[] = []
  const create = (): RpcEndpoint => {
    const channel = new MessageChannel(), record = {terminated: false}
    made.push(record)
    const dispose = serveWorkerRpc(handle, {scope: channel.port2})
    const port = channel.port1 as unknown as RpcEndpoint
    port.terminate = () => {record.terminated = true; dispose(); channel.port1.close(); channel.port2.close()}
    return port
  }
  return {made, create}
}

test('WorkerPool: workers are reused, calls queue past the size, an abort ends its own worker only', async () => {
  const fake = workers(async (request: {n: number; wait?: number}) => {
    if (request.wait) await new Promise(done => setTimeout(done, request.wait))
    return request.n * 2
  })
  const pool = new WorkerPool<{n: number; wait?: number}, number>({create: fake.create, size: 2, idleMs: Infinity})
  // Sequential jobs: one worker, made once (before 0.23.0 runSimulation made one per job).
  for (let i = 0; i < 5; i++) expect(await pool.call({n: i})).toBe(i * 2)
  expect(fake.made.length).toBe(1)
  // Four at once on two workers: two run, two wait, all answer.
  expect(await Promise.all([1, 2, 3, 4].map(n => pool.call({n, wait: 10})))).toEqual([2, 4, 6, 8])
  expect(fake.made.length).toBe(2)
  // An aborted running call terminates its worker; the other call goes on, and the next call gets a fresh worker.
  const controller = new AbortController()
  const aborted = pool.call({n: 1, wait: 50}, {signal: controller.signal, terminateOnAbort: true})
  const other = pool.call({n: 5, wait: 20})
  controller.abort(new Error('stop'))
  await expect(aborted).rejects.toThrow('stop')
  expect(await other).toBe(10)
  expect(fake.made.filter(worker => worker.terminated).length).toBe(1)
  expect(await pool.call({n: 6})).toBe(12)
  // A queued call aborted before it starts never reaches a worker.
  const busy = [pool.call({n: 1, wait: 20}), pool.call({n: 2, wait: 20})]
  const queued = new AbortController()
  const waiting = pool.call({n: 9}, {signal: queued.signal})
  queued.abort(new Error('left the queue'))
  await expect(waiting).rejects.toThrow('left the queue')
  await Promise.all(busy)
  pool.dispose()
  await expect(pool.call({n: 1})).rejects.toThrow('disposed')
  expect(fake.made.every(worker => worker.terminated)).toBe(true)
})

test('WorkerRpc: listener mode leaves the port\'s own handler, and terminate: false leaves the port open', async () => {
  const channel = new MessageChannel()
  serveWorkerRpc(async (request: {n: number}) => request.n + 1, {scope: channel.port2})
  let own = 0
  const port = channel.port1 as unknown as RpcEndpoint & MessagePort
  port.onmessage = () => {own++}
  const rpc = new WorkerRpc<{n: number}, number>({create: () => port, listen: 'listener', terminate: false})
  expect(await rpc.call({n: 1})).toBe(2)
  expect(own).toBe(1)
  rpc.fail(new Error('done'))
  expect(port.onmessage).not.toBeNull()
  channel.port1.close(); channel.port2.close()
})

test('check-duplicates: no concept of this line is defined outside its module', () => {
  expect(findDuplicates()).toEqual([])
  expect(RULES.length).toBeGreaterThanOrEqual(8)
})
