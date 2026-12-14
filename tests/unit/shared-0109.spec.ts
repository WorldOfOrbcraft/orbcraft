import {test, expect} from 'bun:test'
import {memoLastReuse, memoWeak, memoMap, memoLastAsync, IdleResource} from '../../dist/data-cache.js'
import {checkContentLength} from '../../dist/data-stream.js'
import {KeyedGenerations} from '../../dist/render-worker.js'
import {wrapAngle} from '../../dist/orbcraft.js'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('memoLastReuse hands the previous result to the next computation', () => {
  const seen: (number | null)[] = []
  const memo = memoLastReuse<[number], unknown[]>((previous, n) => { seen.push(previous?.length ?? null); return new Array(n) })
  memo(2); memo(2); memo(3)
  memo.clear(); memo(4)
  expect(seen).toEqual([null, 2, null])
})

test('memoWeak keeps one result per key object; memoMap per key', () => {
  let calls = 0
  const memo = memoWeak((key, n) => { calls++; return {key, n} })
  const a = {}, b = {}
  const first = memo(a, 1)
  expect(memo(a, 1)).toBe(first)
  memo(b, 1)
  expect(memo(a, 2)).not.toBe(first)
  expect(calls).toBe(3)
  expect(memo.delete(a)).toBe(true)

  const fib: ReturnType<typeof memoMap<number, number>> = memoMap((n: number): number => n < 2 ? n : fib(n - 1) + fib(n - 2))
  expect(fib(60)).toBe(1548008755920)
  expect(fib.size).toBe(61)
  fib.clear()
  expect(fib.size).toBe(0)
})

test('memoLastAsync joins equal calls, aborts superseded ones and forgets failures', async () => {
  let runs = 0
  const memo = memoLastAsync(async (signal: AbortSignal, n: number) => { runs++; await sleep(10); signal.throwIfAborted(); if (n < 0) throw new Error('neg'); return n * 2 })
  const a = memo(1), b = memo(1)
  expect(a).toBe(b)
  const c = memo(2)
  await expect(a).rejects.toBeInstanceOf(DOMException)
  expect(await c).toBe(4)
  expect(await memo(2)).toBe(4)
  await expect(memo(-1)).rejects.toThrow('neg')
  await expect(memo(-1)).rejects.toThrow('neg')
  expect(runs).toBe(3) // the superseded call aborted before computing
})

test('IdleResource shares one instance and disposes it after idling', async () => {
  const events: string[] = []
  let n = 0
  const resource = new IdleResource({create: async () => { events.push('create'); return ++n }, dispose: value => { events.push(`dispose ${value}`) }, idleMs: 15})
  const [x, y] = await Promise.all([resource.acquire(), resource.acquire()])
  expect([x.value, y.value]).toEqual([1, 1])
  x.release(); x.release()
  await sleep(25)
  expect(events).toEqual(['create'])
  y.release()
  expect(await resource.use(v => v)).toBe(1)
  await sleep(25)
  expect(events).toEqual(['create', 'dispose 1'])
  expect(await resource.use(v => v)).toBe(2)
  await resource.dispose()
  expect(resource.active).toBe(false)
})

test('KeyedGenerations, wrapAngle and checkContentLength', async () => {
  const generations = new KeyedGenerations()
  const token = generations.bump('a')
  generations.bump('b')
  expect(generations.isCurrent('a', token)).toBe(true)
  generations.bump('a')
  expect(generations.isCurrent('a', token)).toBe(false)
  generations.clear('a')
  expect(generations.current('a')).toBe(0)
  expect(generations.current('b')).toBe(1)

  expect([wrapAngle(-10), wrapAngle(360), wrapAngle(725), wrapAngle(-1e-15)]).toEqual([350, 0, 5, 0])
  expect(wrapAngle(-Math.PI / 2, 2 * Math.PI)).toBeCloseTo(1.5 * Math.PI)
  expect(wrapAngle(190, 360, -180)).toBe(-170)

  expect(await checkContentLength(new Response('abc', {headers: {'content-length': '3'}}), 3)).toBe(3)
  expect(await checkContentLength(new Response('abc'), 1)).toBeNull()
  await expect(checkContentLength(new Response('abcd', {headers: {'content-length': '4'}}), 3, n => new Error(`big ${n}`))).rejects.toThrow('big 4')
})
