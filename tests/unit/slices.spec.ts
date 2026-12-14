import {describe, expect, test} from 'bun:test'
import {eachInSlices, runInSlices, runToEnd, timeSlicer, yieldToEventLoop} from '../../src/data/slices.ts'

const busy = (ms: number) => {const end = performance.now() + ms; while (performance.now() < end);}

describe('time slices', () => {
  test('yieldToEventLoop gives a timer that is due its turn', async () => {
    let fired = false
    setTimeout(() => {fired = true}, 0)
    busy(20)
    // The first turn may come before the timers of this round; the timer has run a few turns on.
    let turns = 0
    while (!fired && turns < 20) {await yieldToEventLoop(); turns++}
    expect(fired).toBe(true)
  })

  test('a pause is nothing while the slice has time left and a promise once it is used up', async () => {
    expect(timeSlicer({budgetMs: 1e9})()).toBe(undefined)
    // No budget, a negative one and NaN mean the default of 8 ms, which has not passed yet.
    expect(timeSlicer()()).toBe(undefined)
    expect(timeSlicer({budgetMs: -1})()).toBe(undefined)
    expect(timeSlicer({budgetMs: NaN})()).toBe(undefined)
    const turn = timeSlicer({budgetMs: 0})()
    expect(turn).toBeInstanceOf(Promise)
    expect(await turn).toBe(undefined)
  })

  test('a new slice starts after each turn of the event loop', async () => {
    const pause = timeSlicer({budgetMs: 5})
    busy(7)
    const turn = pause()
    expect(turn).toBeInstanceOf(Promise)
    await turn
    expect(pause()).toBe(undefined)
    busy(7)
    expect(pause()).toBeInstanceOf(Promise)
  })

  test('an aborted signal stops the work at the next pause, also one that is waiting', async () => {
    const controller = new AbortController()
    const pause = timeSlicer({budgetMs: 0, signal: controller.signal})
    const turn = pause()
    controller.abort(new Error('stop'))
    await expect(turn).rejects.toThrow('stop')
    expect(() => pause()).toThrow('stop')
    // Also with time left in the slice.
    expect(() => timeSlicer({budgetMs: 1e9, signal: controller.signal})()).toThrow('stop')
  })

  test('eachInSlices visits every item in order and gives way when a slice is used up', async () => {
    const seen: number[][] = []
    let firedAfter = -1
    setTimeout(() => {firedAfter = seen.length}, 0)
    await eachInSlices([...Array(60).keys()], (item, index) => {seen.push([item, index]); busy(1)}, {budgetMs: 0})
    expect(seen).toEqual(Array.from({length: 60}, (_, i) => [i, i]))
    // The timer ran in a pause: after some items, before the last.
    expect(firedAfter).toBeGreaterThan(0)
    expect(firedAfter).toBeLessThan(60)

    // With time to spare nothing else runs in between.
    let fired = false
    setTimeout(() => {fired = true}, 0)
    let sum = 0
    await eachInSlices([1, 2, 3], item => {sum += item; busy(8)}, {budgetMs: 1e9})
    expect(sum).toBe(6)
    expect(fired).toBe(false)
    await eachInSlices([], () => {throw new Error('never')})
  })

  test('eachInSlices stops at an abort and passes on what the visit throws', async () => {
    const controller = new AbortController()
    const seen: number[] = []
    await expect(eachInSlices([1, 2, 3, 4, 5], item => {seen.push(item); if (item === 3) controller.abort(new Error('enough'))}, {budgetMs: 0, signal: controller.signal})).rejects.toThrow('enough')
    expect(seen).toEqual([1, 2, 3])
    await expect(eachInSlices([1, 2], () => {throw new Error('broken')})).rejects.toThrow('broken')
  })

  test('runToEnd and runInSlices give what the generator returns', async () => {
    function* work(n: number) {let sum = 0; for (let i = 1; i <= n; i++) {sum += i; yield} return sum}
    expect(runToEnd(work(100))).toBe(5050)
    expect(await runInSlices(work(100))).toBe(5050)
    expect(await runInSlices(work(30), {budgetMs: 0})).toBe(465)
    expect(await runInSlices(work(0))).toBe(0)
    expect(runToEnd(work(0))).toBe(0)
  })

  test('runInSlices closes the generator when aborted or when the work throws', async () => {
    const controller = new AbortController()
    let closed = 0, steps = 0
    function* work() {try {for (;;) {steps++; if (steps === 3) controller.abort(new Error('enough')); yield}} finally {closed++}}
    await expect(runInSlices(work(), {budgetMs: 0, signal: controller.signal})).rejects.toThrow('enough')
    expect([steps, closed]).toEqual([3, 1])
    function* failing() {try {yield; throw new Error('broken')} finally {closed++}}
    await expect(runInSlices(failing(), {budgetMs: 0})).rejects.toThrow('broken')
    expect(closed).toBe(2)
    expect(() => runToEnd(failing())).toThrow('broken')
    expect(closed).toBe(3)
  })
})
