import {afterEach, describe, expect, test} from 'bun:test'
import {afterFirstPaint, runAfterFirstPaint} from '../../src/view/index.ts'

// 0.16.0 lib-render (docs/render-0160.md, #91): starting work after the first screen. The page's timing is stood in
// for: paint entries that come when a test says, an observer of them, idle callbacks and frames.

const names = ['document', 'performance', 'PerformanceObserver', 'requestIdleCallback', 'cancelIdleCallback', 'requestAnimationFrame']
const kept = Object.fromEntries(names.map(name => [name, globalThis[name]]))
afterEach(() => {for (const name of names) globalThis[name] = kept[name]})

/** A page whose paint and marks happen when `emit` is called; idle callbacks wait for `idle()`. */
function page({idle = true, observer = true} = {}) {
  const entries = [], observers = [], idles = []
  globalThis.document = {}
  globalThis.performance = {now: () => Date.now(), getEntriesByName: (name, type) => entries.filter(e => e.name === name && (!type || e.entryType === type))}
  globalThis.PerformanceObserver = observer ? class {
    constructor(callback) {this.callback = callback}
    observe({type}) {this.type = type; observers.push(this)}
    disconnect() {observers.splice(observers.indexOf(this), 1)}
  } : undefined
  globalThis.requestIdleCallback = idle ? (callback, options) => {idles.push({callback, options}); return idles.length} : undefined
  globalThis.cancelIdleCallback = handle => {if (idles[handle - 1]) idles[handle - 1].callback = () => {}}
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 16)
  return {
    observers, idles,
    emit(name, entryType) {
      const entry = {name, entryType, startTime: 1}
      entries.push(entry)
      for (const o of [...observers]) if (o.type === entryType) o.callback({getEntriesByName: n => n === name ? [entry] : []})
    },
    idle() {for (const {callback} of idles.splice(0)) callback()},
  }
}
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms))
const state = promise => {
  const s = {done: false, error: null}
  promise.then(() => {s.done = true}, error => {s.error = error})
  return s
}

describe('afterFirstPaint', () => {
  test('waits for the first contentful paint, then for idle time', async () => {
    const p = page(), s = state(afterFirstPaint({timeoutMs: 5000}))
    await tick(5)
    expect(s.done).toBe(false)
    p.emit('first-contentful-paint', 'paint')
    await tick(5)
    expect(s.done).toBe(false)
    expect(p.idles[0].options).toEqual({timeout: 500})
    p.idle()
    await tick()
    expect(s.done).toBe(true)
    expect(p.observers.length).toBe(0)
  })
  test('a paint already made, a mark, and no idle wait', async () => {
    const p = page()
    p.emit('first-contentful-paint', 'paint')
    const s = state(afterFirstPaint({idleTimeoutMs: 0}))
    expect(s.done).toBe(false)
    await tick(5)
    expect(s.done).toBe(true)
    const m = state(afterFirstPaint({mark: 'map-drawn', idleTimeoutMs: 0, timeoutMs: 5000}))
    await tick(5)
    expect(m.done).toBe(false)
    p.emit('map-drawn', 'mark')
    await tick(5)
    expect(m.done).toBe(true)
  })
  test('where paint timing never reports, after timeoutMs; without idle callbacks, after a frame', async () => {
    page({observer: false, idle: false})
    const start = Date.now()
    await afterFirstPaint({timeoutMs: 40})
    expect(Date.now() - start).toBeGreaterThanOrEqual(35)
  })
  test('in a Worker (no document), at once but not inside the caller\'s task', async () => {
    page()
    globalThis.document = undefined
    let ran = false
    const s = afterFirstPaint({idleTimeoutMs: 0}).then(() => {ran = true})
    expect(ran).toBe(false)
    await s
    expect(ran).toBe(true)
  })
  test('an abort rejects with the reason and stops waiting', async () => {
    const p = page(), controller = new AbortController()
    const s = state(afterFirstPaint({signal: controller.signal, timeoutMs: 5000}))
    controller.abort(new Error('left the page'))
    await tick()
    expect(s.error?.message).toBe('left the page')
    expect(p.observers.length).toBe(0)
    await expect(afterFirstPaint({signal: controller.signal})).rejects.toThrow('left the page')
  })
  test('runAfterFirstPaint runs tasks one by one, each in its own idle period', async () => {
    const p = page(), order = []
    p.emit('first-contentful-paint', 'paint')
    const all = runAfterFirstPaint([() => {order.push('a'); return 1}, async () => {order.push('b'); return 2}])
    await tick(5)
    expect(order).toEqual([])
    p.idle(); await tick(5)
    expect(order).toEqual(['a'])
    p.idle(); await tick(5)
    expect(await all).toEqual([1, 2])
  })
})
