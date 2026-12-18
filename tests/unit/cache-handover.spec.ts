import {expect, test} from 'bun:test'
import {ByteCache} from '../../src/data/cache'

test('the same tile can pass between two viewport requests without another download', async () => {
  const cache = new ByteCache<number, string>(20, () => 4)
  const a = new AbortController()
  let complete!: (n: number) => void
  const load = (signal: AbortSignal) => new Promise<number>((resolve, reject) => {
    complete = resolve
    signal.addEventListener('abort', () => reject(signal.reason))
  })
  const first = cache.get('A', load, {signal: a.signal, abandon: 'defer'})
  await Promise.resolve()
  a.abort()
  await expect(first).rejects.toMatchObject({name: 'AbortError'})
  const next = cache.get('A', load)
  await new Promise(r => setTimeout(r, 5))
  complete(25)
  expect(await next).toBe(25)
  expect(cache.diagnostics).toMatchObject({joins: 1, misses: 1, abortedLoads: 0, entries: 1})
})

test('abandoned loads are cancelled once, including eviction and immediate reuse', async () => {
  for (const clear of [false, true]) {
    const cache = ByteCache.count<number>(1)
    const controller = new AbortController()
    let stops = 0
    const lost = cache.get('A', signal => new Promise<number>((_, reject) => {
      signal.addEventListener('abort', () => { stops++; reject(signal.reason) })
    }), {signal: controller.signal, abandon: 'defer'})
    await Promise.resolve()
    controller.abort()
    await expect(lost).rejects.toMatchObject({name: 'AbortError'})
    if (clear) cache.clear({abort: true})
    if (clear) expect(await cache.get('A', async () => 11)).toBe(11)
    await new Promise(r => setTimeout(r, 5))
    expect(stops).toBe(1)
    expect(cache.peek('A')).toBe(clear ? 11 : undefined)
    expect(cache.diagnostics).toMatchObject({abortedLoads: clear ? 0 : 1, inFlight: 0})
  }
})
