import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {chromium, type Page} from 'playwright'
import {createProjection, invertPoint, normalizeCamera} from '../../src/core/projection.ts'
import {bundleLayers, chromiumArgs} from '../../tools/perf/gpu-0280.ts'

// src/gpu/layers.ts on a real WebGL 2 (headless Chromium on SwiftShader: a software simulation of a GPU, 32-bit
// floats as a GPU has them): the pixels it draws against the pixels the CPU says, batched against one layer per pass,
// a rectangle update, the loss and restoring of the context. Like the other GPU specs it fails, not skips, without a
// Chromium that Playwright can launch (`bunx playwright install chromium-headless-shell`). The behaviour counted on a
// stand-in context is gpu-0280.spec.ts; what it costs on the machine's GPU is tools/perf/gpu-0280.ts.
let browser: Awaited<ReturnType<typeof chromium.launch>>, page: Page
beforeAll(async () => {
  try {
    browser = await chromium.launch({args: chromiumArgs(true)})
  } catch (error) {
    throw new Error(`gpu-0280 browser tests need headless Chromium with WebGL 2 (bunx playwright install chromium-headless-shell). Playwright said: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`)
  }
  page = await browser.newPage()
  await page.setContent('<!doctype html><body></body>')
  await page.addScriptTag({content: await bundleLayers()})
  // Helpers in the page: a canvas with layers on it, its pixels top row first, and a context that is let go afterwards.
  await page.evaluate(() => {
    const w = window as any
    w.open = (width: number, height: number, id: string, options: object = {}) => {
      const canvas = Object.assign(document.createElement('canvas'), {width, height})
      const layers = w.orbcraftGpu.createGpuMapLayers(canvas, w.orbcraftGpu.inverses[id], {filter: 'nearest', ...options})
      return {canvas, layers, gl: canvas.getContext('webgl2') as WebGL2RenderingContext}
    }
    w.pixels = (gl: WebGL2RenderingContext, width: number, height: number) => {
      const raw = new Uint8Array(width * height * 4), out = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw)
      for (let row = 0; row < height; row++) out.set(raw.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4)
      return Array.from(out)
    }
    w.close = (gl: WebGL2RenderingContext) => gl.getExtension('WEBGL_lose_context')?.loseContext()
    w.solid = (width: number, height: number, [r, g, b, a]: number[]) => {
      const data = new Uint8Array(width * height * 4)
      for (let i = 0; i < data.length; i += 4) data.set([r, g, b, a], i)
      return {width, height, data}
    }
  })
}, 90000)
afterAll(async () => {await browser?.close()})

const at = (pixels: number[], width: number, col: number, row: number) => pixels.slice((row * width + col) * 4, (row * width + col) * 4 + 4)
const near = (a: number[], b: number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance)

describe('the pixels are the CPU\'s', () => {
  test('equirectangular: every pixel is the texel under it', async () => {
    const pixels = await page.evaluate(() => {
      const w = window as any, {canvas, layers, gl} = w.open(256, 128, 'equirectangular')
      const data = new Uint8Array(32 * 16 * 4)
      for (let j = 0; j < 16; j++) for (let i = 0; i < 32; i++) data.set([i * 8, j * 16, 128, 255], (j * 32 + i) * 4)
      layers.setLayers([{id: 'a', raster: {width: 32, height: 16, data}, bounds: [-180, -90, 180, 90]}])
      const drew = layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 128})
      const result = {drew, pixels: w.pixels(gl, 256, 128), error: gl.getError()}
      layers.dispose(); w.close(gl); void canvas
      return result
    })
    expect(pixels.drew).toBe(true)
    expect(pixels.error).toBe(0)
    let wrong = 0
    for (let row = 0; row < 128; row++) for (let col = 0; col < 256; col++) {
      if (!near(at(pixels.pixels, 256, col, row), [(col >> 3) * 8, (row >> 3) * 16, 128, 255], 1)) wrong++
    }
    expect(wrong).toBe(0)
  }, 60000)

  test('equal-earth with a camera: the texel d3 puts under each pixel, transparent outside the outline', async () => {
    const width = 400, height = 240, camera = {longitude: 30, latitude: 20, zoom: 0}
    const pixels = await page.evaluate(({width, height, camera}) => {
      const w = window as any, {layers, gl} = w.open(width, height, 'equal-earth')
      const data = new Uint8Array(64 * 32 * 4)
      for (let j = 0; j < 32; j++) for (let i = 0; i < 64; i++) data.set([i * 4, j * 8, 77, 255], (j * 64 + i) * 4)
      layers.setLayers([{id: 'a', raster: {width: 64, height: 32, data}, bounds: [-180, -90, 180, 90]}])
      layers.render(camera, {width, height})
      const result = {pixels: w.pixels(gl, width, height), error: gl.getError()}
      layers.dispose(); w.close(gl)
      return result
    }, {width, height, camera})
    expect(pixels.error).toBe(0)
    const view = normalizeCamera(camera, 'equal-earth', {min: -10, max: 40}), projection = createProjection('equal-earth', view, {width, height})
    let compared = 0, wrong = 0, transparent = 0
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
      const got = at(pixels.pixels, width, col, row), point = invertPoint(projection, 'equal-earth', [col + .5, row + .5])
      if (!point) {if (got[3] === 0) transparent++; else wrong++; continue}
      const i = Math.min(63, Math.floor((point[0] + 180) / 360 * 64)), j = Math.min(31, Math.floor((90 - point[1]) / 180 * 32))
      compared++
      if (!near(got, [i * 4, j * 8, 77, 255], 1)) wrong++
    }
    expect(compared).toBeGreaterThan(8000)
    expect(transparent).toBeGreaterThan(2000)
    // Where a pixel's centre is within float error of a texel edge or of the outline the two may differ by one texel.
    expect(wrong / (compared + transparent)).toBeLessThan(.01)
  }, 60000)
})

describe('batching and compositing', () => {
  test('opacity over a layer, a layer across the antimeridian, and batched equal to one pass per layer', async () => {
    const run = (batchSize: number) => page.evaluate((batchSize: number) => {
      const w = window as any, {layers, gl} = w.open(256, 128, 'equirectangular', {batchSize})
      layers.setLayers([
        {id: 'base', raster: w.solid(4, 4, [200, 0, 0, 255]), bounds: [-180, -90, 180, 90]},
        {id: 'patch', raster: w.solid(4, 4, [0, 0, 200, 255]), bounds: [-90, -45, 90, 45], opacity: .5},
        {id: 'wrap', raster: w.solid(4, 4, [0, 200, 0, 255]), bounds: [170, -20, 190, 20]},
        {id: 'hidden', raster: w.solid(4, 4, [255, 255, 255, 255]), bounds: [-180, -90, 180, 90], visible: false},
      ])
      layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 128})
      const result = {pixels: w.pixels(gl, 256, 128), draws: layers.stats.draws, error: gl.getError()}
      layers.dispose(); w.close(gl)
      return result
    }, batchSize)
    const batched = await run(8), single = await run(1)
    expect(batched.error + single.error).toBe(0)
    expect([batched.draws, single.draws]).toEqual([1, 3])
    const col = (lon: number) => Math.floor((lon + 180) / 360 * 256), row = (lat: number) => Math.floor((90 - lat) / 180 * 128)
    expect(near(at(batched.pixels, 256, col(0), row(0)), [100, 0, 100, 255], 2)).toBe(true)
    expect(near(at(batched.pixels, 256, col(150), row(0)), [200, 0, 0, 255], 1)).toBe(true)
    expect(near(at(batched.pixels, 256, col(175), row(0)), [0, 200, 0, 255], 1)).toBe(true)
    expect(near(at(batched.pixels, 256, col(-175), row(0)), [0, 200, 0, 255], 1)).toBe(true)
    expect(near(at(batched.pixels, 256, col(175), row(30)), [200, 0, 0, 255], 1)).toBe(true)
    let worst = 0
    for (let i = 0; i < batched.pixels.length; i++) worst = Math.max(worst, Math.abs(batched.pixels[i] - single.pixels[i]))
    expect(worst).toBeLessThanOrEqual(2)
  }, 60000)

  test('a map of more layers than a pass holds is the same map', async () => {
    const run = (batchSize: number) => page.evaluate((batchSize: number) => {
      const w = window as any, {layers, gl} = w.open(128, 64, 'equirectangular', {batchSize})
      layers.setLayers(Array.from({length: 11}, (_, i) => ({id: 'l' + i, raster: w.solid(2, 2, [i * 20, 255 - i * 20, 60, 255]), bounds: [-180 + i * 20, -60, -100 + i * 25, 60], opacity: .4})))
      layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 128, height: 64})
      const result = {pixels: w.pixels(gl, 128, 64), draws: layers.stats.draws, error: gl.getError()}
      layers.dispose(); w.close(gl)
      return result
    }, batchSize)
    const [eight, three, one] = [await run(8), await run(3), await run(1)]
    expect([eight.error, three.error, one.error]).toEqual([0, 0, 0])
    expect([eight.draws, three.draws, one.draws]).toEqual([2, 4, 11])
    for (const other of [three, one]) {
      let worst = 0
      for (let i = 0; i < eight.pixels.length; i++) worst = Math.max(worst, Math.abs(eight.pixels[i] - other.pixels[i]))
      expect(worst).toBeLessThanOrEqual(3)
    }
  }, 60000)
})

describe('updates, loss and disposal', () => {
  test('a rectangle edited in place and invalidated changes those pixels and uploads those bytes only', async () => {
    const result = await page.evaluate(() => {
      const w = window as any, {layers, gl} = w.open(256, 128, 'equirectangular')
      const raster = w.solid(64, 32, [10, 10, 10, 255])
      layers.setLayers([{id: 'a', raster, bounds: [-180, -90, 180, 90]}])
      const camera = {longitude: 0, latitude: 0, zoom: 0}, viewport = {width: 256, height: 128}
      layers.render(camera, viewport)
      const before = w.pixels(gl, 256, 128)
      layers.resetStats()
      for (let y = 4; y < 8; y++) for (let x = 8; x < 16; x++) raster.data.set([250, 0, 0, 255], (y * 64 + x) * 4)
      layers.invalidate('a', {x: 8, y: 4, width: 8, height: 4})
      const drew = layers.render(camera, viewport)
      const result = {drew, before, after: w.pixels(gl, 256, 128), bytes: layers.stats.uploadedBytes, uploads: layers.stats.uploads, error: gl.getError()}
      layers.dispose(); w.close(gl)
      return result
    })
    expect(result.error).toBe(0)
    expect(result.drew).toBe(true)
    expect([result.uploads, result.bytes]).toEqual([1, 8 * 4 * 4])
    // A texel is 4 × 4 canvas pixels: the edit covers canvas columns 32 … 63 and rows 16 … 31.
    expect(near(at(result.after, 256, 40, 20), [250, 0, 0, 255], 1)).toBe(true)
    expect(near(at(result.before, 256, 40, 20), [10, 10, 10, 255], 1)).toBe(true)
    let changed = 0
    for (let row = 0; row < 128; row++) for (let col = 0; col < 256; col++) if (!near(at(result.after, 256, col, row), at(result.before, 256, col, row), 0)) changed++
    expect(changed).toBe(32 * 16)
  }, 60000)

  test('a lost context is restored and the map comes back from the rasters held; no GL error after', async () => {
    const result = await page.evaluate(async () => {
      const w = window as any
      let restored: () => void
      const back = new Promise<void>(resolve => {restored = resolve})
      const {canvas, layers, gl} = w.open(128, 64, 'equirectangular', {onRestored: () => restored()})
      const data = new Uint8Array(8 * 4 * 4)
      for (let i = 0; i < 32; i++) data.set([i * 8, 255 - i * 8, 90, 255], i * 4)
      layers.setLayers([{id: 'a', raster: {width: 8, height: 4, data}, bounds: [-180, -90, 180, 90]}, {id: 'b', raster: w.solid(2, 2, [0, 0, 255, 255]), bounds: [0, 0, 90, 45], opacity: .5}])
      const camera = {longitude: 0, latitude: 0, zoom: 0}, viewport = {width: 128, height: 64}
      layers.render(camera, viewport)
      const before = w.pixels(gl, 128, 64)
      const extension = gl.getExtension('WEBGL_lose_context')
      const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, {once: true}))
      extension.loseContext()
      await lost
      // The browser allows the restore once the event has been dispatched, not in the microtask that follows its listener.
      await new Promise(resolve => setTimeout(resolve, 0))
      const duringStatus = layers.status, duringDrew = layers.render(camera, viewport)
      extension.restoreContext()
      await back
      const afterStatus = layers.status, drew = layers.render(camera, viewport)
      const result = {before, after: w.pixels(gl, 128, 64), duringStatus, duringDrew, afterStatus, drew, error: gl.getError(), uploads: layers.stats.uploads}
      layers.dispose()
      result.error ||= gl.getError()
      extension.loseContext()
      return result
    })
    expect([result.duringStatus, result.duringDrew, result.afterStatus, result.drew]).toEqual(['lost', false, 'ready', true])
    expect(result.error).toBe(0)
    expect(result.uploads).toBe(4) // each of the two rasters twice: before the loss and after the restore
    expect(result.after).toEqual(result.before)
  }, 60000)

  test('dispose leaves the context clean, and a canvas without WebGL 2 reports the fallback', async () => {
    const result = await page.evaluate(() => {
      const w = window as any, {layers, gl} = w.open(64, 32, 'equirectangular')
      layers.setLayers([{id: 'a', raster: w.solid(8, 8, [1, 2, 3, 255]), bounds: [-180, -90, 180, 90]}, {id: 'b', raster: w.solid(8, 8, [1, 2, 3, 255]), bounds: [-90, -45, 90, 45], visible: false}])
      layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 64, height: 32})
      layers.dispose(); layers.dispose()
      const clean = gl.getError() === 0
      w.close(gl)
      const reasons: string[] = []
      const flat = document.createElement('canvas'); flat.getContext('2d')
      const none = w.orbcraftGpu.createGpuMapLayers(flat, w.orbcraftGpu.inverses.equirectangular, {onFallback: (reason: string) => reasons.push(reason)})
      return {clean, status: layers.status, none: none === undefined, reasons}
    })
    expect(result).toEqual({clean: true, status: 'disposed', none: true, reasons: ['no-webgl2']})
  }, 60000)
})

test('canvas resize in either direction replaces storage, and only one renderer owns the canvas at a time', async () => {
  const result = await page.evaluate(() => {
    const w = window as any, {layers, gl, canvas} = w.open(64, 32, 'equirectangular')
    const failures: string[] = []
    const another = () => w.orbcraftGpu.createGpuMapLayers(canvas, w.orbcraftGpu.inverses.equirectangular,
      {onFallback: (reason: string) => failures.push(reason)})
    const blocked = another() === undefined
    const image = document.createElement('canvas'), ctx = image.getContext('2d')!
    const spec = {id: 'a', raster: image, bounds: [-180, -90, 180, 90]}
    const frames = [4, 8, 2].map((size, i) => {
      image.width = image.height = size
      ctx.fillStyle = ['#f00', '#00f', '#0f0'][i]
      ctx.fillRect(0, 0, size, size)
      if (i === 1) layers.invalidate('a')
      else layers.setLayers([spec])
      const drew = layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 64, height: 32})
      return {drew, pixel: w.pixels(gl, 64, 32).slice(0, 4), error: gl.getError()}
    })
    layers.dispose()
    const replacement = another()
    replacement.dispose()
    w.close(gl)
    return {blocked, failures, frames}
  })
  expect(result.blocked).toBe(true)
  expect(result.failures).toEqual(['canvas-in-use'])
  expect(result.frames).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 255, 0, 255]].map(pixel => ({drew: true, pixel, error: 0})))
}, 60000)

test('upload resets unpack state and targets the first texture after drawing two layers', async () => {
  const result = await page.evaluate(() => {
    const w = window as any, {layers, gl} = w.open(256, 128, 'equirectangular')
    const a = w.solid(2, 2, [255, 0, 0, 255])
    a.data.set([0, 0, 255, 255, 0, 0, 255, 255], 8)
    const bounds = [-180, -90, 180, 90], camera = {longitude: 0, latitude: 0, zoom: 0}, view = {width: 256, height: 128}
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 2)
    const pbo = gl.createBuffer()
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pbo)
    layers.setLayers([{id: 'a', raster: a, bounds}, {id: 'b', raster: w.solid(1, 1, [0, 255, 0, 255]), bounds, opacity: .5}])
    layers.render(camera, view)
    const first = w.pixels(gl, 256, 128).slice(0, 4)
    a.data.set([0, 0, 255, 255], 0)
    layers.invalidate('a', {x: 0, y: 0, width: 1, height: 1})
    layers.render(camera, view)
    const second = w.pixels(gl, 256, 128).slice(0, 4)
    const error = gl.getError()
    gl.deleteBuffer(pbo)
    layers.dispose(); w.close(gl)
    return {first, second, error}
  })
  expect(result.error).toBe(0)
  expect(near(result.first, [128, 128, 0, 255], 1)).toBe(true)
  expect(near(result.second, [0, 128, 128, 255], 1)).toBe(true)
}, 60000)

test('linear filtering wraps a global raster but clamps the same raster on regional bounds', async () => {
  const result = await page.evaluate(() => {
    const w = window as any, {gl, layers} = w.open(256, 128, 'equirectangular', {filter: 'linear'})
    const raster = w.solid(4, 1, [0, 0, 0, 255])
    raster.data[12] = 250
    const draw = (bounds: number[]) => {
      layers.setLayers([{id: 'same', raster, bounds}])
      layers.render({longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 128})
      const pixels = w.pixels(gl, 256, 128)
      return [pixels[0], pixels[255 * 4]]
    }
    const global = draw([-180, -90, 180, 90]), region = draw([-180, -90, 0, 90])
    const error = gl.getError()
    layers.dispose(); w.close(gl)
    return {global, region, error}
  })
  expect(result.error).toBe(0)
  expect(near(result.global, [125, 125], 3)).toBe(true)
  expect(result.region).toEqual([0, 0])
}, 60000)
