import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runSmoke, settledScreenshot, type SmokeBrowser, type SmokePage} from '../../src/site/smoke'

// 0.32: screenshots wait for the render to settle (two equal captures a few frames apart) before they are kept.

/** A page whose captures are `frames` in turn (the last repeats); `evaluate` only counts what it was asked to wait. */
function fakePage(frames: (number[] | null)[] | ((at: number) => number[])) {
  let at = 0
  const calls = {evaluate: 0, screenshot: [] as Record<string, unknown>[]}
  const page = {
    on() {}, async goto() { return {status: () => 200} }, async close() {}, async waitForTimeout() {},
    async evaluate() { calls.evaluate++ },
    async screenshot(options: Record<string, unknown>) {
      calls.screenshot.push(options)
      const frame = typeof frames === 'function' ? frames(at++) : frames[Math.min(at++, frames.length - 1)]
      return frame ? Uint8Array.from(frame) : undefined
    },
  } as unknown as SmokePage
  return {page, calls}
}

test('a capture is kept once two in a row are equal', async () => {
  const {page, calls} = fakePage([[1], [2], [3], [3], [4]])
  const shot = await settledScreenshot(page, {animations: 'disabled'}, {timeoutMs: 5000, frames: 3})
  expect(shot).toEqual({bytes: Uint8Array.from([3]), settled: true})
  // Four captures with the shot's own options; fonts and images first, then frames between captures.
  expect(calls.screenshot).toHaveLength(4)
  expect(calls.screenshot.every(options => options.animations === 'disabled' && !('path' in options))).toBe(true)
  expect(calls.evaluate).toBeGreaterThanOrEqual(5)
})

test('a render that never holds still is shot when the time is up', async () => {
  const {page} = fakePage(at => [at % 256, at >> 8])
  const started = Date.now()
  const shot = await settledScreenshot(page, {}, {timeoutMs: 60})
  expect(shot?.settled).toBe(false)
  expect(Date.now() - started).toBeLessThan(2000)
})

test('a page without screenshot bytes is left to the caller', async () => {
  expect(await settledScreenshot(fakePage([null]).page, {})).toBeUndefined()
})

test('runSmoke writes the settled capture, lists unsettled shots, and settle: false shoots at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oc-settle-'))
  try {
    const run = async (frames: Parameters<typeof fakePage>[0], settle?: false | {timeoutMs: number}) => {
      const {page, calls} = fakePage(frames)
      const browser: SmokeBrowser = {async newContext() { return {async newPage() { return page }, async close() {}} }, async close() {}}
      const report = await runSmoke({origin: 'http://localhost:1', browser, routes: ['/'], screenshots: dir, settleMs: 0,
        viewports: {desktop: {width: 100, height: 100}}, ...(settle !== undefined ? {settle} : {})})
      return {report, calls}
    }
    const steady = await run([[7], [8], [8]])
    expect(steady.report.ok).toBe(true)
    expect([...readFileSync(join(dir, 'desktop-home.png'))]).toEqual([8])
    expect(steady.report.pages[0].unsettled).toBeUndefined()

    const moving = await run(at => [at % 256, at >> 8], {timeoutMs: 30})
    expect(moving.report.pages[0].unsettled).toEqual([join(dir, 'desktop-home.png')])

    const once = await run([[5], [6]], false)
    expect(once.calls.screenshot).toEqual([{path: join(dir, 'desktop-home.png')}])
    expect(once.calls.evaluate).toBe(0)
  } finally { rmSync(dir, {recursive: true, force: true}) }
})
