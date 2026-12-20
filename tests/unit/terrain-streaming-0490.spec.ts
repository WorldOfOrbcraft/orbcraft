import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {backoffDelay, fetchBytesResilient, HttpStatusError, navigationSignal, NetworkStatus, resilientFetch, waitUntilOnline, watchOnline} from '../../src/data/network'
import {TileRequestQueue} from '../../src/data/tileQueue'
import {createTilePersistence, memoryTilePersistence, TileCache} from '../../src/data/tileStore'
import {fetchWithRetry} from '../../src/data/verified'
import {
  geographicTiling, parseTileKey, selectTiles, streamingViewAt, TerrainStreamer, tileChildren, tileKey, tileParent, webMercatorTiling,
  type TerrainTileSource, type TileAddress,
} from '../../src/terrain/streaming'
import {cogTileSource, quantizedMeshTileSource, rgbDemTileSource, streamedTileBytes, tileUrl} from '../../src/terrain/streamSources'

const R = 6_371_000
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle(rounds = 8) {for (let i = 0; i < rounds; i++) await tick()}

describe('tiling schemes', () => {
  test('geographic TMS, geographic from the north, Web Mercator', () => {
    const tms = geographicTiling()
    expect(tms.bounds({level: 0, x: 0, y: 0})).toEqual([-180, -90, 0, 90])
    expect(tms.bounds({level: 1, x: 2, y: 0})).toEqual([0, -90, 90, 0])
    expect(geographicTiling({yUp: false}).bounds({level: 1, x: 2, y: 0})).toEqual([0, 0, 90, 90])
    const mercator = webMercatorTiling().bounds({level: 0, x: 0, y: 0})
    expect(mercator[1]).toBeCloseTo(-85.0511287798, 9)
    expect(mercator[3]).toBeCloseTo(85.0511287798, 9)
    expect(webMercatorTiling().bounds({level: 1, x: 1, y: 0})).toEqual([0, 0, 180, mercator[3]])
    expect(tileChildren({level: 2, x: 1, y: 3}).map(tileKey)).toEqual(['3/2/6', '3/3/6', '3/2/7', '3/3/7'])
    expect(tileParent({level: 3, x: 3, y: 7})).toEqual({level: 2, x: 1, y: 3})
    expect(parseTileKey('4/5/6')).toEqual({level: 4, x: 5, y: 6})
    expect(tileUrl('https://{s}.t/{z}/{x}/{y}-{-y}.png', {level: 2, x: 1, y: 0}, webMercatorTiling(), ['a', 'b'])).toBe('https://b.t/2/1/0-3.png')
  })
})

describe('level-of-detail selection', () => {
  const options = {tiling: geographicTiling(), radiusM: R, maxLevel: 14, maxTiles: 400}

  test('finer near the camera, coarser far away, and covers the view without overlaps', () => {
    const view = streamingViewAt(R, 10, 45, 20_000, 1000)
    const {tiles, budgetLimited} = selectTiles(view, options)
    expect(budgetLimited).toBe(false)
    const nearest = tiles.reduce((a, b) => a.distance < b.distance ? a : b)
    const farthest = tiles.reduce((a, b) => a.distance > b.distance ? a : b)
    expect(nearest.tile.level).toBeGreaterThan(farthest.tile.level)
    const [w, s, e, n] = nearest.bounds
    expect(10 >= w && 10 <= e && 45 >= s && 45 <= n).toBe(true)
    // Leaves never contain one another.
    const keys = new Set(tiles.map(t => t.key))
    for (const t of tiles) for (let p = tileParent(t.tile); p; p = tileParent(p)) expect(keys.has(tileKey(p))).toBe(false)
    for (const t of tiles) if (t.tile.level < 14) expect(t.screenError).toBeLessThanOrEqual(2)
  })

  test('lower altitude needs more detail; the error threshold and budget are honoured', () => {
    const high = selectTiles(streamingViewAt(R, 0, 0, 2_000_000, 800), options)
    const low = selectTiles(streamingViewAt(R, 0, 0, 5_000, 800), options)
    expect(Math.max(...low.tiles.map(t => t.tile.level))).toBeGreaterThan(Math.max(...high.tiles.map(t => t.tile.level)))
    const loose = selectTiles(streamingViewAt(R, 0, 0, 5_000, 800), {...options, maxScreenError: 16})
    expect(loose.tiles.length).toBeLessThan(low.tiles.length)
    const capped = selectTiles(streamingViewAt(R, 0, 0, 5_000, 800), {...options, maxTiles: 20})
    expect(capped.tiles.length).toBeLessThanOrEqual(20)
    expect(capped.budgetLimited).toBe(true)
    expect(selectTiles(streamingViewAt(R, 0, 0, 1e7, 800), {...options, minLevel: 3}).tiles.every(t => t.tile.level >= 3)).toBe(true)
  })

  test('horizon culling drops the far side of the planet; a frustum test drops more', () => {
    const view = streamingViewAt(R, 0, 0, 10_000, 800)
    const culled = selectTiles(view, {...options, maxTiles: 2000})
    const all = selectTiles(view, {...options, maxTiles: 2000, horizonCulling: false})
    expect(culled.culled).toBeGreaterThan(0)
    expect(culled.tiles.every(t => Math.abs(t.bounds[0] + t.bounds[2]) / 2 < 120)).toBe(true)
    expect(all.tiles.some(t => (t.bounds[0] + t.bounds[2]) / 2 > 150)).toBe(true)
    const east = selectTiles({...view, cull: bounds => bounds[2] <= 0}, options)
    expect(east.tiles.every(t => t.bounds[2] > 0)).toBe(true)
  })

  test('deterministic', () => {
    const view = streamingViewAt(R, 33, -12, 40_000, 900)
    expect(selectTiles(view, options)).toEqual(selectTiles(view, options))
  })
})

describe('request queue', () => {
  test('priority order, concurrency, joins and re-prioritising', async () => {
    const queue = new TileRequestQueue<string>({concurrency: 1})
    const order: string[] = []
    const gates = new Map<string, () => void>()
    const load = (key: string) => () => new Promise<string>(resolve => {order.push(key); gates.set(key, () => resolve(key))})
    const results = [queue.request('a', load('a'), {priority: 0}), queue.request('b', load('b'), {priority: 1}),
      queue.request('c', load('c'), {priority: 5}), queue.request('d', load('d'), {priority: 2})]
    const joined = queue.request('b', load('b-again'), {priority: 0})
    queue.prioritize('d', 10)
    expect(queue.diagnostics).toMatchObject({active: 1, queued: 3, joined: 1})
    for (let i = 0; i < 4; i++) {await tick(); gates.get(order.at(-1)!)!()}
    expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd'])
    expect(await joined).toBe('b')
    expect(order).toEqual(['a', 'd', 'c', 'b'])
    expect(queue.diagnostics).toMatchObject({completed: 4, queued: 0, active: 0})
  })

  test('retain cancels unwanted loads, queued and running, and aborts their signals', async () => {
    const queue = new TileRequestQueue({concurrency: 1})
    const signals: AbortSignal[] = []
    const never = (signal: AbortSignal) => {signals.push(signal); return new Promise<void>(() => {})}
    const running = queue.request('run', never)
    const waiting = queue.request('wait', never)
    const kept = queue.request('keep', never)
    await tick()
    expect(queue.retain(['keep'])).toBe(2)
    await expect(running).rejects.toMatchObject({name: 'AbortError'})
    await expect(waiting).rejects.toMatchObject({name: 'AbortError'})
    expect(signals[0].aborted).toBe(true)
    await tick()
    expect(queue.isActive('keep')).toBe(true)
    const navigation = new AbortController()
    queue.abortOn(navigation.signal)
    navigation.abort(new DOMException('Navigated away', 'AbortError'))
    await expect(kept).rejects.toMatchObject({message: 'Navigated away'})
    expect(queue.size).toBe(0)
  })

  test('a caller leaving aborts the load only when it was the last', async () => {
    const queue = new TileRequestQueue<number>({concurrency: 2})
    let aborted = false
    const load = (signal: AbortSignal) => new Promise<number>((resolve, reject) => {
      signal.addEventListener('abort', () => {aborted = true; reject(signal.reason)})
      setTimeout(() => resolve(7), 20)
    })
    const one = new AbortController(), two = new AbortController()
    const first = queue.request('x', load, {signal: one.signal}), second = queue.request('x', load, {signal: two.signal})
    one.abort()
    await expect(first).rejects.toBeDefined()
    expect(aborted).toBe(false)
    expect(await second).toBe(7)
    const three = new AbortController()
    const lone = queue.request('y', load, {signal: three.signal})
    three.abort()
    await expect(lone).rejects.toBeDefined()
    expect(aborted).toBe(true)
  })
})

describe('tile cache and persistence', () => {
  test('soft budget: LRU eviction, pinned tiles kept over budget, budget change trims', () => {
    const evicted: string[] = []
    const cache = new TileCache<Uint8Array>({budgetBytes: 300, sizeOf: v => v.byteLength, onEvict: (_, key) => evicted.push(key)})
    for (const key of ['a', 'b', 'c']) cache.set(key, new Uint8Array(100))
    cache.get('a')
    cache.set('d', new Uint8Array(100))
    expect(evicted).toEqual(['b'])
    cache.pin(['a', 'c', 'd'])
    // The value just stored survives its own set, even unpinned and over budget; the next trim takes it.
    cache.set('e', new Uint8Array(100))
    expect(evicted).toEqual(['b'])
    expect(cache.bytes).toBe(400)
    cache.set('big', new Uint8Array(500))
    cache.pin(['a', 'c', 'd', 'big'])
    cache.trim()
    expect(cache.diagnostics).toMatchObject({bytes: 800, overBudgetBytes: 500, pinned: 4, pinnedBytes: 800})
    cache.pin(['big'])
    cache.trim()
    expect(cache.keys()).toEqual(['big'])
    cache.budgetBytes = 0
    expect(cache.size).toBe(1)
    cache.pin([])
    cache.trim()
    expect(cache.size).toBe(0)
  })

  test('Node falls back to memory persistence; bytes are copied', async () => {
    const persistence = createTilePersistence({database: 'orbcraft-test', budgetBytes: 1024})
    expect(persistence.kind).toBe('memory')
    const bytes = Uint8Array.of(1, 2, 3)
    persistence.put('k', bytes)
    bytes[0] = 9
    expect([...(await persistence.get('k'))!]).toEqual([1, 2, 3])
    expect(await persistence.get('missing')).toBeNull()
    expect(persistence.diagnostics).toMatchObject({kind: 'memory', reads: 2, hits: 1, writes: 1})
    const tiny = memoryTilePersistence({budgetBytes: 2})
    tiny.put('k', bytes)
    expect(tiny.diagnostics.skippedWrites).toBe(1)
  })
})

describe('network robustness', () => {
  test('backoff grows, caps and jitters', () => {
    expect([0, 1, 2, 3, 10].map(a => backoffDelay(a, {jitter: 'none', baseMs: 100, maxMs: 1000}))).toEqual([100, 200, 400, 800, 1000])
    expect(backoffDelay(2, {jitter: 'full', baseMs: 100, random: () => 0.5})).toBe(200)
    expect(backoffDelay(2, {jitter: 'equal', baseMs: 100, random: () => 0})).toBe(200)
  })

  test('fetchWithRetry: the default fixed delay is unchanged, a function gives a backoff, retries are reported', async () => {
    let calls = 0
    const flaky = async () => ++calls < 3 ? new Response('busy', {status: 503}) : new Response('ok')
    const events: unknown[] = []
    const waits: number[] = []
    const response = await fetchWithRetry('x', {}, {fetch: flaky, attempts: 3, delayMs: a => 10 * 2 ** a, onRetry: e => events.push(e), wait: async ms => {waits.push(ms)}})
    expect(await response.text()).toBe('ok')
    expect(waits).toEqual([10, 20])
    expect(events).toEqual([{attempt: 0, delayMs: 10, status: 503}, {attempt: 1, delayMs: 20, status: 503}])
  })

  test('status store: states, counts, snapshot identity and microtask notifications', async () => {
    const status = new NetworkStatus({online: true, degradedAfter: 2, now: () => 1000})
    let notified = 0
    status.subscribe(() => notified++)
    const first = status.getSnapshot()
    expect(first.state).toBe('idle')
    expect(status.getSnapshot()).toBe(first)
    const a = status.begin('a'), b = status.begin('b')
    expect(status.snapshot.state).toBe('loading')
    a.retry({delayMs: 50, status: 503})
    expect(status.snapshot).toMatchObject({state: 'retrying', retrying: 1, retries: 1, lastError: {label: 'a', status: 503, message: 'HTTP 503; retrying in 50 ms', at: 1000}})
    a.resume()
    a.fail(new Error('boom'))
    b.fail(new HttpStatusError(500, 'b'), 500)
    expect(status.snapshot).toMatchObject({state: 'degraded', failed: 2, active: 0, consecutiveFailures: 2})
    await tick()
    expect(notified).toBe(1)
    const c = status.begin()
    c.done(1234)
    c.fail('ignored after done')
    expect(status.snapshot).toMatchObject({state: 'idle', completed: 1, bytes: 1234, consecutiveFailures: 0, failed: 2})
    status.setOnline(false)
    expect(status.snapshot.state).toBe('offline')
    status.setQueued(status, 3)
    expect(status.snapshot.queued).toBe(3)
  })

  test('resilientFetch waits for the connection to return before retrying', async () => {
    const status = new NetworkStatus({online: true})
    let calls = 0
    const fetcher = async () => {
      calls++
      if (calls === 1) {status.setOnline(false); throw new TypeError('Failed to fetch')}
      return new Response(new Uint8Array(5))
    }
    const pending = fetchBytesResilient('https://tiles/1', {fetch: fetcher, status, backoff: {baseMs: 1, jitter: 'none'}})
    await settle()
    expect(calls).toBe(1)
    expect(status.snapshot.state).toBe('offline')
    status.setOnline(true)
    expect((await pending)!.byteLength).toBe(5)
    expect(status.snapshot).toMatchObject({completed: 1, bytes: 5, retries: 1, retrying: 0, active: 0})
  })

  test('404 is a missing tile, other failures throw HttpStatusError, aborts are not failures', async () => {
    const status = new NetworkStatus({online: true})
    expect(await fetchBytesResilient('u', {fetch: async () => new Response(null, {status: 404}), status})).toBeNull()
    await expect(fetchBytesResilient('u', {fetch: async () => new Response('no', {status: 403}), status})).rejects.toBeInstanceOf(HttpStatusError)
    const controller = new AbortController()
    const hanging = fetchBytesResilient('u', {signal: controller.signal, status, fetch: (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))})
    controller.abort()
    await expect(hanging).rejects.toBeDefined()
    expect(status.snapshot).toMatchObject({completed: 1, failed: 1, aborted: 1})
    // A stalled attempt times out and is retried.
    let attempt = 0
    const stalled = await resilientFetch('u', {}, {attemptTimeoutMs: 10, backoff: {baseMs: 1}, fetch: (_, init) => ++attempt === 1
      ? new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))) : Promise.resolve(new Response('ok'))})
    expect(await stalled.text()).toBe('ok')
  })

  test('navigation signal, online events and waiting', async () => {
    const target = new EventTarget()
    const navigation = navigationSignal({target})
    target.dispatchEvent(new Event('pagehide'))
    expect(navigation.signal.aborted).toBe(true)
    const status = new NetworkStatus({online: true})
    const stop = watchOnline(status, target)
    target.dispatchEvent(new Event('offline'))
    expect(status.snapshot.online).toBe(false)
    const back = waitUntilOnline(status)
    target.dispatchEvent(new Event('online'))
    await back
    stop()
    target.dispatchEvent(new Event('offline'))
    expect(status.snapshot.online).toBe(true)
  })
})

/** A fake tile source: each tile's bytes say its key; loads take one macrotask and can be made to fail. */
function fakeSource(options: {maxLevel?: number; fail?: (tile: TileAddress) => boolean; absent?: (tile: TileAddress) => boolean} = {}) {
  const fetched: string[] = []
  const source: TerrainTileSource<{key: string; level: number}> = {
    id: 'fake', tiling: geographicTiling(), maxLevel: options.maxLevel,
    async fetch(tile, signal) {
      fetched.push(tileKey(tile))
      await new Promise(resolve => setTimeout(resolve, 1))
      signal.throwIfAborted()
      if (options.fail?.(tile)) throw new Error('server down')
      if (options.absent?.(tile)) return null
      return new TextEncoder().encode(tileKey(tile))
    },
    decode: bytes => ({key: new TextDecoder().decode(bytes), level: Number(new TextDecoder().decode(bytes).split('/')[0])}),
    heights: () => [0, 0],
  }
  return {source, fetched}
}

describe('terrain streamer', () => {
  const view = streamingViewAt(R, 8, 46, 30_000, 720)

  test('cold start draws ancestors first, then reaches the wanted detail with no overlaps', async () => {
    const {source} = fakeSource()
    const loaded: string[] = []
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: () => 1000, concurrency: 8, onTile: tile => loaded.push(tileKey(tile)), lod: {maxLevel: 12}})
    const first = streamer.update(view)
    expect(first.tiles).toEqual([])
    expect(first.requested).toBeGreaterThan(first.wanted)
    let frame = first
    for (let i = 0; i < 200 && !frame.complete; i++) {await settle(2); frame = streamer.update(view)}
    expect(frame.complete).toBe(true)
    expect(frame.ready).toBe(frame.wanted)
    expect(frame.tiles.every(t => !t.fallback)).toBe(true)
    expect(frame.tiles.length).toBe(frame.wanted)
    // Coarse tiles were loaded before fine ones.
    expect(Number(loaded[0].split('/')[0])).toBeLessThanOrEqual(1)
    expect(frame.updateMs).toBeGreaterThanOrEqual(0)
  })

  test('fallback tiles never overlap; moving away cancels stale loads', async () => {
    const {source} = fakeSource()
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: () => 1000, concurrency: 2, lod: {maxLevel: 12}})
    streamer.update(view)
    let frame = streamer.update(view)
    for (let i = 0; i < 30 && !frame.tiles.length; i++) {await settle(2); frame = streamer.update(view)}
    const keys = new Set(frame.tiles.map(t => t.key))
    for (const t of frame.tiles) for (let p = tileParent(t.tile); p; p = tileParent(p)) expect(keys.has(tileKey(p))).toBe(false)
    expect(frame.tiles.some(t => t.fallback)).toBe(true)
    const elsewhere = streamer.update(streamingViewAt(R, -120, -30, 30_000, 720))
    expect(elsewhere.cancelled).toBeGreaterThan(0)
    expect(streamer.diagnostics.queue.cancelled).toBeGreaterThan(0)
  })

  test('a second streamer over the same persistence reads no network', async () => {
    const persistence = memoryTilePersistence()
    const one = fakeSource()
    const a = new TerrainStreamer({source: one.source, radiusM: R, sizeOf: () => 1, persistence, lod: {maxLevel: 10}})
    let frame = a.update(view)
    for (let i = 0; i < 200 && !frame.complete; i++) {await settle(2); frame = a.update(view)}
    const two = fakeSource()
    const b = new TerrainStreamer({source: two.source, radiusM: R, sizeOf: () => 1, persistence, lod: {maxLevel: 10}})
    frame = b.update(view)
    for (let i = 0; i < 200 && !frame.complete; i++) {await settle(2); frame = b.update(view)}
    expect(frame.complete).toBe(true)
    expect(two.fetched).toEqual([])
    expect(b.diagnostics.loadedFromPersistence).toBeGreaterThan(0)
    expect(b.diagnostics.loadedFromNetwork).toBe(0)
  })

  test('absent tiles fall back to the deepest existing ancestor; failing tiles back off', async () => {
    let clock = 0
    const errors: string[] = []
    const {source, fetched} = fakeSource({absent: tile => tile.level > 3, fail: tile => tile.level === 3 && tile.x % 2 === 0})
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: () => 1, lod: {maxLevel: 12}, now: () => clock, onError: tile => errors.push(tileKey(tile))})
    let frame = streamer.update(view)
    for (let i = 0; i < 100; i++) {await settle(2); frame = streamer.update(view)}
    expect(frame.missing).toBeGreaterThan(0)
    expect(frame.tiles.every(t => t.tile.level <= 3)).toBe(true)
    expect(errors.length).toBeGreaterThan(0)
    const before = fetched.length
    for (let i = 0; i < 10; i++) {await settle(2); streamer.update(view)}
    // Within the backoff window nothing is fetched again.
    expect(fetched.length).toBe(before)
    clock += 120_000
    streamer.update(view)
    expect(fetched.length).toBeGreaterThan(before)
    streamer.dispose()
  })

  test('the memory budget is soft: the visible set stays, other tiles go', async () => {
    const {source} = fakeSource()
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: () => 10_000, memoryBudgetBytes: 50_000, lod: {maxLevel: 12}})
    let frame = streamer.update(view)
    for (let i = 0; i < 200 && !frame.complete; i++) {await settle(2); frame = streamer.update(view)}
    expect(frame.complete).toBe(true)
    expect(streamer.cache.bytes).toBeGreaterThan(50_000)
    expect(streamer.cache.diagnostics.overBudgetBytes).toBe(streamer.cache.bytes - 50_000)
    expect(streamer.cache.size).toBe(frame.wanted)
    streamer.update(streamingViewAt(R, -120, -30, 30_000, 720))
    expect(streamer.cache.size).toBeLessThan(frame.wanted)
  })
})

describe('stream sources', () => {
  const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/terrain-formats/${name}`, import.meta.url))))

  test('RGB DEM tiles through the network layer, with the URL filled per tile', async () => {
    const urls: string[] = []
    const status = new NetworkStatus({online: true})
    const source = rgbDemTileSource({url: 'https://dem/{z}/{x}/{y}.png', encoding: 'terrarium', maxLevel: 2, status,
      fetch: async input => {urls.push(String(input)); return new Response(fixture('terrarium-6x5.png'))}})
    const bytes = await source.fetch!({level: 2, x: 1, y: 3}, new AbortController().signal)
    expect(urls).toEqual(['https://dem/2/1/3.png'])
    const data = await source.decode!(bytes!, {level: 2, x: 1, y: 3}, new AbortController().signal)
    expect([data.width, data.height, data.tiling]).toEqual([6, 5, 'web-mercator'])
    expect(source.heights!(data)).toEqual([Math.min(...data.values), Math.max(...data.values)])
    expect(status.snapshot).toMatchObject({completed: 1, bytes: bytes!.byteLength})
  })

  test('quantized-mesh tiles ask for extensions and decode gzip', async () => {
    let accept = ''
    const source = quantizedMeshTileSource({url: 'https://qm/{z}/{x}/{y}.terrain', extensions: ['octvertexnormals', 'metadata'],
      fetch: async (_, init) => {accept = new Headers(init?.headers).get('accept')!; return new Response(gzipSync(fixture('mesh-1-2-0.terrain')))}})
    const signal = new AbortController().signal
    const data = await source.decode!((await source.fetch!({level: 1, x: 2, y: 0}, signal))!, {level: 1, x: 2, y: 0}, signal)
    expect(accept).toBe('application/vnd.quantized-mesh;extensions=octvertexnormals-metadata,application/octet-stream;q=0.9')
    expect(data.bounds).toEqual([0, -90, 90, 0])
    expect(source.heights!(data)).toEqual([-100, 900])
    expect(streamedTileBytes(data)).toBeGreaterThan(0)
  })

  test('a streamer over COG tiles reaches full detail; tiles off the raster do not exist', async () => {
    const source = cogTileSource({input: fixture('cog-int16-deflate.tif'), tileSize: 17, maxLevel: 9})
    const streamer = new TerrainStreamer({source, radiusM: R, sizeOf: streamedTileBytes, lod: {maxLevel: 9, tileSamples: 17}})
    const view = streamingViewAt(R, 12, 41.2, 60_000, 600)
    let frame = streamer.update(view)
    for (let i = 0; i < 300 && !frame.complete; i++) {await settle(2); frame = streamer.update(view)}
    expect(frame.complete).toBe(true)
    expect(frame.missing).toBeGreaterThan(0)
    const drawn = frame.tiles.filter(t => Number.isFinite(t.data.min))
    expect(drawn.length).toBeGreaterThan(0)
    for (const t of drawn) {
      expect(t.data.min).toBeGreaterThan(-32768 * 0.3048)
      expect(t.data.max).toBeLessThan(3000)
    }
  })
})
