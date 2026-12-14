import {describe, expect, test} from 'bun:test'
import {debounce, frameCoalesce} from '../../src/data/concurrency.ts'
import {fetchJson, readErrorText} from '../../src/data/verified.ts'
import {LatestFrameScheduler} from '../../src/render/frameScheduler.ts'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('debounce', () => {
  test('runs once after a pause with the latest arguments', async () => {
    const calls: unknown[] = []
    const d = debounce(x => calls.push(x), 20)
    d(1); d(2); d(3)
    expect(d.pending).toBe(true)
    await sleep(40)
    expect(calls).toEqual([3])
    d(4); d.cancel(); await sleep(30)
    expect(calls).toEqual([3])
    d(5); d.flush()
    expect(calls).toEqual([3, 5])
  })
  test('maxWaitMs forces a run during a burst', async () => {
    const calls: unknown[] = []
    const d = debounce(x => calls.push(x), 30, {maxWaitMs: 50})
    for (let i = 0; i < 8; i++) { d(i); await sleep(10) }
    expect(calls.length).toBeGreaterThanOrEqual(1)
    await sleep(50)
    expect(calls.at(-1)).toBe(7)
    expect(() => debounce(() => {}, 10, {maxWaitMs: 5})).toThrow(RangeError)
  })
})

describe('frameCoalesce', () => {
  test('one run per frame with the latest arguments', () => {
    const frames: ((time: number) => void)[] = []
    const calls: unknown[] = []
    const c = frameCoalesce(x => calls.push(x), {request: cb => frames.push(cb), cancel: () => {}})
    c(1); c(2)
    expect(frames.length).toBe(1)
    frames.shift()!(0)
    expect(calls).toEqual([2])
    c(3); c.cancel(); c(4)
    expect(frames.length).toBe(2)
    frames.at(-1)!(0)
    expect(calls).toEqual([2, 4])
  })
})

describe('fetchJson errorBody', () => {
  const respond = (body: BodyInit | null | undefined, status: number) => async () => new Response(body, {status})
  test('passes a parsed JSON error body to createError', async () => {
    const error = await fetchJson('x', {fetch: respond('{"error":"bad bbox"}', 400), errorBody: 'json',
      createError: failure => new Error(failure.kind === 'status' ? `${failure.status}:${(failure.body as {error?: string} | undefined)?.error}` : failure.kind)}).catch(e => e)
    expect((error as Error).message).toBe('400:bad bbox')
  })
  test('text body, non-JSON body and the byte limit', async () => {
    const seen: unknown[] = []
    await fetchJson('x', {fetch: respond('plain failure', 502), errorBody: 'json', createError: f => { if (f.kind === 'status') seen.push([f.body, f.text]); return new Error() }}).catch(() => {})
    await fetchJson('x', {fetch: respond('abcdef', 500), errorBody: 'text', maximumErrorBytes: 3, createError: f => { if (f.kind === 'status') seen.push([f.body, f.text]); return new Error() }}).catch(() => {})
    await fetchJson('x', {fetch: respond('ignored', 500), createError: f => { if (f.kind === 'status') seen.push([f.body, f.text]); return new Error() }}).catch(() => {})
    expect(seen).toEqual([[undefined, 'plain failure'], ['abc', 'abc'], [undefined, undefined]])
    expect(await readErrorText(new Response(null, {status: 500}))).toBeUndefined()
  })
})

describe('LatestFrameScheduler', () => {
  test('abortAfterSend aborts superseded work after the newer request is sent', () => {
    const log: string[] = []
    const s = new LatestFrameScheduler({preempt: true, abortAfterSend: true,
      send: id => log.push(`send ${id}`), abort: id => log.push(`abort ${id}`), present: () => {}})
    s.request('a'); s.request('b')
    expect(log).toEqual(['send 1', 'send 2', 'abort 1'])
  })
  test('cancel({abort}) overrides abortOnCancel', () => {
    const aborted: number[] = []
    const s = new LatestFrameScheduler({send: () => {}, abort: id => aborted.push(id), present: () => {}})
    s.request('a'); s.cancel(); s.complete(1, 'r')
    s.request('b'); s.cancel({abort: true})
    expect(aborted).toEqual([2])
  })
})
