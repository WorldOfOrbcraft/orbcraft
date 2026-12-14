import {describe, expect, test} from 'bun:test'
import {Admission, frameLoop, poll} from '../../src/data/concurrency.ts'
import {fetchJson, fetchText} from '../../src/data/verified.ts'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('frameLoop', () => {
  test('passes elapsed time and stops when tick returns false', () => {
    const frames: ((time: number) => void)[] = []
    const seen: number[][] = []
    const loop = frameLoop((elapsed, now) => { seen.push([elapsed, now]); return now < 30 }, {request: cb => frames.push(cb), cancel: () => {}})
    for (const t of [10, 20, 30, 40]) if (frames.length) frames.shift()!(t)
    expect(seen).toEqual([[0, 10], [10, 20], [10, 30]])
    expect(loop.running).toBe(false)
  })
  test('stop and abort end the loop', () => {
    const frames: ((time: number) => void)[] = []
    const controller = new AbortController()
    let ticks = 0
    const loop = frameLoop(() => { ticks++ }, {request: cb => frames.push(cb), cancel: () => {}, signal: controller.signal})
    frames.shift()!(1)
    controller.abort()
    frames.shift()?.(2)
    expect([ticks, loop.running]).toEqual([1, false])
  })
})

describe('poll', () => {
  test('runs immediately, on the interval, joins overlaps and stops', async () => {
    let runs = 0
    let signal
    const poller = poll(async s => { signal = s; runs++; await sleep(5) }, 30)
    const joined = poller.refresh()
    await joined
    expect(runs).toBe(1)
    await sleep(45)
    expect(runs).toBe(2)
    poller.stop()
    await sleep(40)
    expect([runs, poller.stopped, signal!.aborted]).toEqual([2, true, true])
  })
  test('refreshOn events, errors and immediate: false', async () => {
    const target = new EventTarget()
    const errors: unknown[] = []
    let runs = 0
    const poller = poll(() => { runs++; throw new Error('x') }, 1000, {immediate: false, refreshOn: [[target, 'focus']], onError: e => errors.push(e instanceof Error ? e.message : String(e))})
    await sleep(5)
    expect(runs).toBe(0)
    target.dispatchEvent(new Event('focus'))
    await sleep(5)
    expect([runs, errors]).toEqual([1, ['x']])
    poller.stop()
    target.dispatchEvent(new Event('focus'))
    await sleep(5)
    expect(runs).toBe(1)
  })
})

describe('bounded fetches', () => {
  test('fetchText decodes strict UTF-8 and validates', async () => {
    const ok = async () => new Response('a\tb\n')
    expect(await fetchText('x', {fetch: ok})).toBe('a\tb\n')
    const bad = async () => new Response(new Uint8Array([0xff, 0xfe]))
    expect((await fetchText('x', {fetch: bad, createError: f => new Error(f.kind)}).catch(e => e)).message).toBe('parse')
    expect((await fetchText('x', {fetch: ok, validate: t => { if (!t.startsWith('z')) throw new Error() }, createError: f => new Error(f.kind)}).catch(e => e)).message).toBe('invalid')
  })
  test('retry, admission, content type and declared length', async () => {
    let calls = 0
    const flaky = async () => ++calls === 1 ? new Response('busy', {status: 503}) : new Response('{"a":1}', {headers: {'content-type': 'application/json; charset=utf-8', 'content-length': '7'}})
    const admission = new Admission(1)
    let acquired = 0
    const acquire = async (signal?: AbortSignal) => { acquired++; return admission.acquire(signal) }
    expect(await fetchJson('x', {fetch: flaky, retry: {attempts: 2, delayMs: 0}, acquire, contentType: 'application/json', requireContentLength: true})).toEqual({a: 1})
    expect([calls, acquired, admission.diagnostics.active]).toEqual([2, 1, 0])
    const kind = (f: {kind: string}) => new Error(f.kind)
    const html = async () => new Response('{}', {headers: {'content-type': 'text/html'}})
    expect((await fetchJson<never>('x', {fetch: html, contentType: ['application/json'], createError: kind}).catch(e => e)).message).toBe('contentType')
    const stream = async () => new Response(new ReadableStream({start(c) { c.enqueue(new TextEncoder().encode('{}')); c.close() }}))
    expect((await fetchJson<never>('x', {fetch: stream, requireContentLength: true, createError: kind}).catch(e => e)).message).toBe('length')
  })
})
