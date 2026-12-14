import {test, expect} from 'bun:test'
import {ByteCache, CacheGroup, ByteBudget, memoLast, ConditionalResource} from '../../dist/data-cache.js'
import {cacheControl, cacheHeaders} from '../../dist/server.js'
import {PersistentByteStore, cacheVerified, networkFirst, pruneCacheStorage} from '../../dist/data-persistent.js'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('ByteCache accepts string and number keys and keeps structured keys apart', async () => {
  const cache = ByteCache.count(4)
  cache.set('1', 'string')
  cache.set(1, 'number')
  cache.set({resource: '1', version: '', part: ''}, 'triple')
  expect([cache.peek('1'), cache.peek(1), cache.peek({resource: '1', version: '', part: ''})]).toEqual(['string', 'number', 'triple'])
  expect(cache.keys()).toEqual(['1', 1, {resource: '1', version: '', part: ''}])
  expect(await cache.get(2, async () => 'two')).toBe('two')
  expect(cache.has(2)).toBe(true)
})

test('fifo policy evicts in insertion order despite hits; lru refreshes', async () => {
  for (const [policy, survivor] of [['fifo', 'b'], ['lru', 'a']] as const) {
    const cache = ByteCache.count(2, {policy})
    await cache.get('a', async () => 1)
    await cache.get('b', async () => 2)
    await cache.get('a', async () => 0)
    cache.set('c', 3)
    expect(cache.keys()).toEqual([survivor, 'c'])
  }
})

test('admit transforms or refuses stored values, and onEvict sees every departure', async () => {
  const evicted: ((string | number | import('../../src/data/cache').ByteCacheKey)[])[] = []
  const cache = ByteCache.count<{n?: number; skip?: boolean}>(2, {
    admit: value => value.skip ? undefined : Object.freeze({...value}),
    onEvict: (value, key, reason) => evicted.push([key, reason]),
  })
  const loaded = {n: 1}
  const value = await cache.get('a', async () => loaded)
  expect(value).toBe(loaded)
  expect(cache.peek('a')).not.toBe(loaded)
  expect(Object.isFrozen(cache.peek('a'))).toBe(true)
  expect(cache.set('skip', {skip: true})).toBe(false)
  expect(cache.has('skip')).toBe(false)
  cache.set('a', {n: 2})
  cache.set('b', {n: 3})
  cache.set('c', {n: 4})
  cache.delete('b')
  cache.clear()
  expect(evicted).toEqual([['a', 'replace'], ['a', 'evict'], ['b', 'delete'], ['c', 'clear']])
})

test('expired entries are reported to onEvict', () => {
  let now = 0
  const reasons: string[] = []
  const cache = ByteCache.count(2, {maxAgeMs: 10, now: () => now, onEvict: (_v, _k, reason) => reasons.push(reason)})
  cache.set('a', 1)
  now = 11
  expect(cache.peek('a')).toBeUndefined()
  expect(reasons).toEqual(['expire'])
})

test('verify drops a rejected stored value and loads again; failures are not cached', async () => {
  const cache = ByteCache.count<number>(2)
  let loads = 0
  const load = async () => ++loads
  expect(await cache.get('a', load)).toBe(1)
  expect(await cache.get('a', load, {verify: value => value > 1})).toBe(2)
  expect(await cache.get('a', load, {verify: async () => { throw new Error('bad') }})).toBe(3)
  expect(await cache.get('a', load, {verify: () => true})).toBe(3)
  expect(cache.diagnostics.rejectedHits).toBe(2)
  await expect(cache.get('b', async () => { throw new Error('boom') })).rejects.toThrow('boom')
  expect(cache.has('b')).toBe(false)
})

test('detach rejects the caller promptly while the load continues and is stored', async () => {
  const cache = ByteCache.count(2)
  const controller = new AbortController()
  let loadSignal
  const promise = cache.get('a', async signal => { loadSignal = signal; await sleep(20); return 'late' }, {signal: controller.signal, abandon: 'detach', abortError: () => new Error('left')})
  await sleep(1)
  controller.abort()
  await expect(promise).rejects.toThrow('left')
  expect(cache.loading('a')).toBe(true)
  await sleep(30)
  expect(loadSignal!.aborted).toBe(false)
  expect(cache.peek('a')).toBe('late')

  const abort = new AbortController()
  const aborted = cache.get('b', async signal => { await sleep(20); signal.throwIfAborted(); return 'never' }, {signal: abort.signal})
  await sleep(1)
  abort.abort()
  await expect(aborted).rejects.toBeDefined()
  await sleep(30)
  expect(cache.has('b')).toBe(false)
})

test('invalidate removes matching stored values and detaches matching loads', async () => {
  const cache = ByteCache.count(8)
  cache.set('pbdb:a', 1)
  cache.set('pbdb:b', 2)
  cache.set('wiki:a', 3)
  const pending = cache.get('pbdb:c', async () => { await sleep(5); return 4 })
  expect(cache.invalidate(key => String(key).startsWith('pbdb:'))).toBe(2)
  expect(await pending).toBe(4)
  expect(cache.keys()).toEqual(['wiki:a'])
})

test('CacheGroup clears every member, aborts its signal and bumps the generation', async () => {
  const group = new CacheGroup('runtime')
  const a = group.add('a', ByteCache.count(2))
  const b = group.add('b', ByteCache.count(2))
  a.set('x', 1)
  b.set('y', 2)
  const signal = group.signal
  const generation = group.generation
  const cleared = []
  group.onClear(reason => cleared.push(reason))
  let loadSignal
  const loading = a.get('z', async s => { loadSignal = s; await sleep(20); return 3 }).catch(error => error)
  await sleep(1)
  group.clear()
  expect(signal.aborted).toBe(true)
  expect(group.signal.aborted).toBe(false)
  expect(group.isCurrent(generation)).toBe(false)
  expect(a.keys()).toEqual([])
  expect(b.keys()).toEqual([])
  expect(loadSignal!.aborted).toBe(true)
  expect(cleared.length).toBe(1)
  expect(Object.keys(group.diagnostics)).toEqual(['a', 'b'])
  expect(await loading).toBeInstanceOf(DOMException)
  expect(() => group.add('a', ByteCache.count(1))).toThrow()
  group.dispose()
})

test('CacheGroup with a channel clears the same group in another realm', async () => {
  const first = new CacheGroup('runtime', {channel: 'orbcraft-test-cache'})
  const second = new CacheGroup('runtime', {channel: 'orbcraft-test-cache'})
  const other = new CacheGroup('other', {channel: 'orbcraft-test-cache'})
  const cache = second.add('c', ByteCache.count(2))
  const kept = other.add('c', ByteCache.count(2))
  cache.set('k', 1)
  kept.set('k', 1)
  first.clear()
  await sleep(30)
  expect(cache.has('k')).toBe(false)
  expect(kept.has('k')).toBe(true)
  expect(second.generation).toBe(1)
  for (const group of [first, second, other]) group.dispose()
})

test('ByteBudget refuses reservations that do not fit and releases once', () => {
  const budget = new ByteBudget(100)
  const a = budget.reserve(60)
  expect(budget.tryReserve(50)).toBeNull()
  expect(() => budget.reserve(50, () => new Error('full'))).toThrow('full')
  a.release()
  a.release()
  expect(budget.used).toBe(0)
  expect(budget.tryReserve(100)!.bytes).toBe(100)
  expect(budget.available).toBe(0)
})

test('memoLast remembers only the latest arguments', () => {
  let calls = 0
  const memo = memoLast((a, b) => { calls++; return {a, b} })
  const key = {}
  const first = memo(key, 1)
  expect(memo(key, 1)).toBe(first)
  expect(memo(key, 2)).not.toBe(first)
  expect(memo(key, 1)).not.toBe(first)
  memo.clear()
  memo(key, 1)
  expect(calls).toBe(4)
})

test('ConditionalResource sends If-None-Match and keeps identity on 304 or an equal body', async () => {
  const seen: (string | null)[] = []
  let body = '{"v":1}'
  let status = 200
  const fetch: import("../../src/data/stream").FetchRequest = async (_url, init = {}) => {
    seen.push(new Headers(init.headers).get('if-none-match'))
    return new Response(status === 304 ? null : body, {status, headers: {etag: '"e1"'}})
  }
  const resource = new ConditionalResource('/x', {fetch, parse: response => response.json(), equals: (a, b) => JSON.stringify(a) === JSON.stringify(b)})
  const first = await resource.refresh()
  expect(first.changed).toBe(true)
  status = 304
  const second = await resource.refresh()
  expect(second).toEqual({value: first.value, changed: false})
  expect(second.value).toBe(first.value)
  status = 200
  expect((await resource.refresh()).value).toBe(first.value)
  body = '{"v":2}'
  expect(await resource.refresh()).toEqual({value: {v: 2}, changed: true})
  expect(seen).toEqual([null, '"e1"', '"e1"', '"e1"'])
  status = 500
  await expect(resource.refresh()).rejects.toThrow('500')
  expect(resource.value).toEqual({v: 2})
})

test('cacheControl and cacheHeaders build browser and CDN policies', () => {
  expect(cacheControl({noStore: true, maxAge: 0})).toBe('no-store, max-age=0')
  expect(cacheControl({public: true, maxAge: 3600, staleWhileRevalidate: 86400})).toBe('public, max-age=3600, stale-while-revalidate=86400')
  expect(cacheControl({maxAge: 86400})).toBe('private, max-age=86400')
  expect(cacheControl({public: true, maxAge: 31536000, immutable: true})).toBe('public, max-age=31536000, immutable')
  expect(() => cacheControl({maxAge: -1})).toThrow(RangeError)
  expect(cacheHeaders({noStore: true}, {public: true, sMaxAge: 60})).toEqual({'Cache-Control': 'no-store', 'Vercel-CDN-Cache-Control': 'public, s-maxage=60'})
  expect(cacheHeaders('no-store')).toEqual({'Cache-Control': 'no-store'})
})

test('PersistentByteStore fails open without IndexedDB', async () => {
  const store = new PersistentByteStore({database: 'x'})
  expect(await store.read('k')).toBeNull()
  expect(await store.write('k', new ArrayBuffer(4))).toBe(false)
  let loads = 0
  const result = await store.load('k', async () => { loads++; return new ArrayBuffer(8) }, {validate: buffer => { if (buffer.byteLength !== 8) throw new Error('bad') }})
  expect(result.cached).toBe(false)
  expect(loads).toBe(1)
  await store.flush()
  expect(() => new PersistentByteStore({database: 'x', quotaFraction: 2})).toThrow(RangeError)
})

test('Cache Storage helpers verify, refetch, fall back and prune', async () => {
  const stores = new Map()
  const open = (name: string) => {
    if (!stores.has(name)) {
      const entries = new Map()
      stores.set(name, {
        match: async (url: string) => entries.get(url)?.clone(),
        put: async (url: string, response: Response) => { entries.set(url, response) },
        delete: async (url: string) => entries.delete(url),
        entries,
      })
    }
    return stores.get(name)
  }
  const storage: Partial<CacheStorage> = {
    open: async name => open(name),
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
    match: async url => { for (const cache of stores.values()) { const hit = await cache.match(url); if (hit) return hit } },
  }
  Object.assign(globalThis, {caches: storage})
  try {
    const cache = open('offline-v1')
    cache.entries.set('/a', new Response('bad'))
    let fetches = 0
    const fetch = async () => { fetches++; return new Response('good') }
    const verify = async (response: Response) => { if (await response.clone().text() !== 'good') throw new Error('mismatch'); return response }
    expect(await cacheVerified(cache, '/a', {fetch, verify})).toBe('fetched')
    expect(await cacheVerified(cache, '/a', {fetch, verify})).toBe('cached')
    expect(fetches).toBe(1)
    await expect(cacheVerified(cache, '/b', {fetch: async () => new Response('', {status: 404}), verify})).rejects.toThrow('404')

    open('bootstrap').entries.set('/boot', new Response('stored'))
    const offline = async () => { throw new TypeError('offline') }
    expect(await (await networkFirst('/boot', {fetch: offline, cacheNames: ['bootstrap']})).text()).toBe('stored')
    expect(await (await networkFirst('/boot', {fetch: async () => new Response('fresh')})).text()).toBe('fresh')
    await expect(networkFirst('/none', {fetch: offline})).rejects.toThrow('/none')

    open('runtime-v1')
    expect(await pruneCacheStorage(['offline-', 'runtime-'], ['runtime-v1'])).toEqual(['offline-v1'])
    expect([...stores.keys()].sort()).toEqual(['bootstrap', 'runtime-v1'])
  } finally {
    Reflect.deleteProperty(globalThis, 'caches')
  }
})
