import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

test('a search index built in slices is the same index, without the long task of building it whole', async ({page}) => {
  test.setTimeout(120000)
  const server = await createServer({configFile: false, publicDir: false, optimizeDeps: {noDiscovery: true, include: []}, server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => message.type() === 'error' && errors.push(message.text()))
    const url = new URL('/search-slices', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/search-slices.ts"></script>'}))
    await page.goto(url)
    await expect(page.locator('#host')).toHaveText('ready')

    // A phone: the processor four times slower.
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', {rate: 4})
    // Once each to let the engine compile both forms, then the measured runs.
    await page.evaluate(() => window.searchSlices.whole())
    await page.evaluate(() => window.searchSlices.sliced())
    const whole = await page.evaluate(() => window.searchSlices.whole())
    const sliced = []
    for (let run = 0; run < 3; run++) sliced.push(await page.evaluate(() => window.searchSlices.sliced()))
    const short = await page.evaluate(() => window.searchSlices.sliced(2))
    const aborted = await page.evaluate(() => window.searchSlices.aborted())
    await session.send('Emulation.setCPUThrottlingRate', {rate: 1})
    console.log('search index in slices:', JSON.stringify({whole, sliced, short, aborted}))

    for (const run of [whole, ...sliced, short]) expect(run.same).toBe(true)
    expect(whole.bytes).toBeGreaterThan(500000)
    // Whole: one task as long as the build; no frame and no timer while it runs.
    expect(whole.ms).toBeGreaterThan(100)
    expect(whole.longTasks).toBeGreaterThanOrEqual(1)
    expect(whole.longest).toBeGreaterThanOrEqual(whole.ms * 0.9)
    expect(whole.frames).toBeLessThanOrEqual(1)
    expect(whole.timers).toBeLessThanOrEqual(1)
    // In slices: frames and timers keep coming, and no task comes near the whole build.
    for (const run of [...sliced, short]) {
      expect(run.frames).toBeGreaterThanOrEqual(run.ms / 16.7 * 0.2)
      expect(run.timers).toBeGreaterThanOrEqual(3)
      expect(run.ms).toBeLessThan(whole.ms * 3)
      expect(run.longest).toBeLessThan(whole.longest / 2)
    }
    // Next to no blocking time in the best of three runs. On an idle machine there is no long
    // task at all; a slow runner may collect garbage inside one slice.
    expect(Math.min(...sliced.map(run => run.blocking))).toBeLessThanOrEqual(whole.blocking * 0.1)
    expect(aborted).toBe('AbortError')
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
