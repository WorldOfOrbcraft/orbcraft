import {mkdirSync, writeFileSync} from 'node:fs'
import {expect, test} from '@playwright/test'

const engines = ['maplibre', 'cesium', 'openglobus', 'itowns', 'itowns-planar', 'three-globe', 'procedural']
const viewport = {width: 1280, height: 800}
const observationMs = 750
const quietWindowMs = 150

interface EngineProbe {
  readyMs: number | null
  mountStartMs: number | null
  cameraStartMs: number | null
  draws: {first: number | null; last: number | null; count: number}
}
declare global {interface Window {orbcraftEngineProbe: EngineProbe}}

test('records optional bridge navigation, readiness and camera draw timings', {tag: '@benchmark'}, async ({browser, baseURL, browserName}) => {
  test.setTimeout(120_000)
  const results = []
  for (const engine of engines) {
    const context = await browser.newContext({baseURL, viewport, deviceScaleFactor: 1})
    try {
      await context.addInitScript(() => {
        const probe: EngineProbe = window.orbcraftEngineProbe = {
          readyMs: null, mountStartMs: null, cameraStartMs: null,
          draws: {first: null, last: null, count: 0},
        }
        const observer = new MutationObserver(records => {
          const host = records.find(record => (record.target as HTMLElement).id === 'engine-host')?.target as HTMLElement | undefined
          if (!host) return
          if (host.dataset.ready === 'false') probe.mountStartMs ??= performance.now()
          if (host.dataset.ready === 'true') {
            probe.readyMs = performance.now()
            observer.disconnect()
          }
        })
        observer.observe(document, {subtree: true, attributes: true, attributeFilter: ['data-ready']})

        for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
          for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const) {
            const draw = Object.getOwnPropertyDescriptor(prototype, key)
            if (typeof draw?.value !== 'function') continue
            Object.defineProperty(prototype, key, {...draw, value: function (this: WebGLRenderingContext, ...args: unknown[]) {
              if (probe.cameraStartMs !== null && this.canvas instanceof HTMLCanvasElement && this.canvas.closest('#engine-host')) {
                const now = performance.now()
                probe.draws.first ??= now
                probe.draws.last = now
                probe.draws.count++
              }
              return Reflect.apply(draw.value, this, args)
            }})
          }
        }
      })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(`/engines.html?engine=${engine}`, {waitUntil: 'domcontentloaded'})
      const host = page.locator('#engine-host')
      await expect(host).toHaveAttribute('data-backend', engine, {timeout: 45_000})
      await expect(host).toHaveAttribute('data-ready', 'true')
      await expect(host.locator('canvas').first()).toBeVisible()
      const measured = await page.evaluate(async ({observationMs, quietWindowMs}) => {
        const probe = window.orbcraftEngineProbe
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
        const button = document.querySelector<HTMLButtonElement>('#camera')!
        const status = document.querySelector('#status')!
        const before = status.textContent
        probe.cameraStartMs = performance.now()
        button.click()
        const cameraHandlerMs = performance.now() - probe.cameraStartMs
        const after = status.textContent
        await new Promise(resolve => setTimeout(resolve, observationMs))
        const end = performance.now()
        const {first, last, count} = probe.draws
        return {
          responseStartMs: nav.responseStart,
          domContentLoadedMs: nav.domContentLoadedEventEnd,
          adapterReadyMs: probe.readyMs,
          adapterMountMs: probe.readyMs === null || probe.mountStartMs === null ? null : probe.readyMs - probe.mountStartMs,
          cameraHandlerMs,
          cameraFirstDrawMs: first === null ? null : first - probe.cameraStartMs,
          cameraLastDrawBeforeQuietMs: last === null || end - last < quietWindowMs ? null : last - probe.cameraStartMs,
          cameraDrawCalls: count,
          statusBefore: before,
          statusAfter: after,
        }
      }, {observationMs, quietWindowMs})
      expect(measured.adapterReadyMs, engine).toBeGreaterThan(0)
      expect(measured.statusAfter, engine).toBe('相机已更新')
      expect(errors, engine).toEqual([])
      results.push({engine, ...measured})
    } finally {await context.close()}
  }
  mkdirSync('artifacts/perf', {recursive: true})
  writeFileSync('artifacts/perf/engines.json', JSON.stringify({
    timestamp: new Date().toISOString(),
    browser: {name: browserName, version: browser.version()},
    viewport,
    deviceScaleFactor: 1,
    quality: 'balanced',
    observationMs,
    quietWindowMs,
    methodology: [
      'One navigation per adapter in a fresh browser context with empty context caches. Browser process, host OS, and development server are shared across runs.',
      'Navigation and ready times use the browser navigation clock. Ready records the demo adapter mount flag, which precedes some engines’ first draw or later resource loading.',
      'Camera handler time measures synchronous DOM click dispatch and status publication. First draw records the first subsequent WebGL draw command on a host canvas.',
      'Last draw is reported only if no subsequent draw is seen for at least the quiet window. Null indicates continued drawing or no observed draw. Command timing measures CPU submission and does not establish GPU completion, visual settlement, or frame rate.',
    ],
    results,
  }, null, 2) + '\n')
})
