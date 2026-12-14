import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

async function open(page: import('@playwright/test').Page, fixture: string) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL(`/${fixture}`, server.resolvedUrls!.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    `<!doctype html><body style="margin:0"><script type="module" src="/tests/fixtures/${fixture}.ts"></script></body>`}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

test('viewport: the size of the host is read when it has changed, not for every frame', async ({page}) => {
  test.setTimeout(60000)
  const {server, errors} = await open(page, 'viewport')
  try {
    const out = await page.evaluate(() => window.viewportFixture.run())
    console.log('viewport:', JSON.stringify(out))
    // Mounted: drawn, at the size of the host, from no more readings than frames.
    expect(out.mounted.frames).toBeGreaterThanOrEqual(1)
    expect(out.mounted.frames).toBeLessThanOrEqual(3)
    expect(out.mounted.reads).toBeGreaterThanOrEqual(1)
    expect(out.mounted.reads).toBeLessThanOrEqual(out.mounted.frames)
    expect(out.mounted.last).toEqual({width: 400, height: 300})
    expect(out.resizes[0]).toEqual({width: 400, height: 300})
    expect(out.mounted.resizes).toBe(1)
    // Twenty frames: twenty draws and not one reading.
    expect(out.still.frames - out.mounted.frames).toBe(20)
    expect(out.still.reads).toBe(out.mounted.reads)
    // Asked for three times, drawn once.
    expect(out.asked.frames - out.still.frames).toBe(1)
    expect(out.asked.reads).toBe(out.mounted.reads)
    // frame() reads nothing, measure() reads each time, and both tell the same.
    expect(out.kept).toEqual({width: 400, height: 300})
    expect(out.afterFrame.reads).toBe(out.asked.reads)
    expect(out.measured).toEqual({width: 400, height: 300})
    expect(out.afterMeasure.reads - out.afterFrame.reads).toBe(2)
    expect(out.afterMeasure.frames).toBe(out.asked.frames)
    // flush(): one reading, one frame, at once.
    expect(out.flushed.frames - out.afterMeasure.frames).toBe(1)
    expect(out.flushed.reads - out.afterMeasure.reads).toBe(1)
    // Resized: read once, told once, drawn at the new size; the frames after it read nothing.
    expect(out.resized.last).toEqual({width: 520, height: 340})
    expect(out.resized.reads - out.flushed.reads).toBe(1)
    expect(out.resized.resizes).toBe(2)
    expect(out.resizes[1]).toEqual({width: 520, height: 340})
    expect(out.afterResize.frames - out.resized.frames).toBe(10)
    expect(out.afterResize.reads).toBe(out.resized.reads)
    // A transform is not a resize: the frames asked for keep the size, and flush() reads the box as it now is.
    expect(out.transformed.last).toEqual({width: 520, height: 340})
    expect(out.transformed.reads).toBe(out.afterResize.reads)
    expect(out.transformed.frames - out.afterResize.frames).toBe(1)
    expect(out.reread.last).toEqual({width: 260, height: 170})
    expect(out.reread.resizes).toBe(3)
    expect(out.restored.last).toEqual({width: 520, height: 340})
    expect(out.restored.resizes).toBe(4)
    // Disposed: no frame, no reading, whatever is asked.
    expect(out.disposed.frames).toBe(out.restored.frames)
    expect(out.disposed.reads).toBe(out.restored.reads)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
