import {createHash} from 'node:crypto'
import {lcg} from '../fixtures/random'
import {yieldToEventLoop} from '../../src/data/slices'
import {describe, expect, test} from 'bun:test'
import {
  createImageWindowLoader, imageWindowTileKey, ImageWindowError, METRES_PER_DEGREE, planImageWindow, resampleImageWindow,
  type GeographicPyramid, type ImageWindowBounds, type ImageWindowSource, type TilePixels,
} from '../../src/data/imageWindow.ts'

// A small-tile copy of the GIBS EPSG:4326 layout (origin 180°W/90°N, level 0 = 288°, edge-aligned pixels).
const T = 16
const pyramid: GeographicPyramid = {tilePixels: T, level0Degrees: 288, maxLevel: 11}

interface Spec {level: number; row: number; column: number}
const specOf = (url: string): Spec & {mode: string} => {
  const [, mode, level, row, column] = /tiles\/(\w+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url)!.map((part, index) => (index > 1 ? Number(part) : part)) as unknown as [string, string, number, number, number]
  return {mode, level, row, column}
}
const sourceFor = (mode: string, extra: Partial<ImageWindowSource> = {}): ImageWindowSource => ({
  id: `test-${mode}`, pyramid, time: '2016-01-01', timeHeader: 'layer-time-actual',
  tileUrl: (level, row, column) => `https://tiles.example/tiles/${mode}/${level}/${row}/${column}`, ...extra,
})

/** Pixel centres of tile (level,row,column): the coordinates the layout promises. */
function centres(level: number, row: number, column: number) {
  const degrees = 288 / 2 ** level / T
  return {lon: (k: number) => -180 + (column * T + k + .5) * degrees, lat: (k: number) => 90 - (row * T + k + .5) * degrees}
}
/** `lon`/`lat` tiles store the true coordinate of each pixel centre as a 16-bit value over 360°/180° in R and G. */
function coordinateTile(mode: string, spec: Spec): TilePixels {
  const c = centres(spec.level, spec.row, spec.column)
  const data = new Uint8ClampedArray(T * T * 4)
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const value = mode === 'lon' ? Math.round((c.lon(x) + 180) / 360 * 65535) : Math.round((90 - c.lat(y)) / 180 * 65535)
    const o = (y * T + x) * 4
    data[o] = value >> 8; data[o + 1] = value & 255; data[o + 3] = 255
  }
  return {width: T, height: T, data}
}
const solid = (r: number, g: number, b: number, a: number): TilePixels => {
  const data = new Uint8ClampedArray(T * T * 4)
  for (let i = 0; i < T * T; i++) data.set([r, g, b, a], i * 4)
  return {width: T, height: T, data}
}

interface Harness {
  fetch: typeof fetch
  calls: string[]
  active: {now: number; max: number}
}
function harness(options: {
  tile?: (mode: string, spec: Spec) => TilePixels
  status?: (url: string) => number
  delay?: number
  headers?: Record<string, string>
  fail?: (url: string) => boolean
} = {}): Harness & {decode: (blob: Blob) => Promise<TilePixels>} {
  const calls: string[] = []
  const active = {now: 0, max: 0}
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    active.now++; active.max = Math.max(active.max, active.now)
    try {
      if (options.delay) await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, options.delay)
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason) }, {once: true})
      })
      if (options.fail?.(url)) throw new TypeError('Failed to fetch')
      const status = options.status?.(url) ?? 200
      return new Response(status === 200 ? url : '', {status, headers: {'content-type': status === 200 ? 'image/png' : 'text/xml', ...options.headers}})
    } finally { active.now-- }
  }) as typeof fetch
  const decode = async (blob: Blob) => {
    const url = await blob.text()
    const spec = specOf(url)
    return (options.tile ?? coordinateTile)(spec.mode, spec)
  }
  return {fetch: fetcher, calls, active, decode}
}
const loaderOf = (h: ReturnType<typeof harness>, mode: string, source: Partial<ImageWindowSource> = {}, options: Parameters<typeof createImageWindowLoader>[1] = {}) =>
  createImageWindowLoader(sourceFor(mode, source), {fetch: h.fetch, decode: h.decode, maxTiles: 64, ...options})

function decoded(pixels: Uint8ClampedArray, index: number, mode: 'lon' | 'lat') {
  const value = pixels[index * 4] * 256 + pixels[index * 4 + 1]
  return mode === 'lon' ? value / 65535 * 360 - 180 : 90 - value / 65535 * 180
}
const wrap = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180

describe('planning', () => {
  test('takes the coarsest level no coarser than the output pixels, with a bounded tile count', () => {
    const gibs: GeographicPyramid = {tilePixels: 512, level0Degrees: 288, maxLevel: 11}
    // 16° into 1024 px = 0.0156°/px: level 6 (4.5°/512 = 0.0088°) is the coarsest that is fine enough.
    const wide = planImageWindow(gibs, [10, 40, 26, 56], 1024, 1024)
    expect(wide.level).toBe(6)
    expect(wide.tiles.length).toBeLessThanOrEqual(25)
    expect(wide.metres).toBeCloseTo(4.5 / 512 * METRES_PER_DEGREE, 6)
    // 1°: 0.00098°/px → level 10 (0.28125°/512 = 0.00055°); the finest level 11 is never taken needlessly.
    const near = planImageWindow(gibs, [2, 48, 3, 49], 1024, 1024)
    expect(near.level).toBe(10)
    expect(near.tiles.length).toBeLessThanOrEqual(25)
    // Output finer than the data: the finest level, which is 30.5 m.
    const deep = planImageWindow(gibs, [2, 48, 2.05, 48.05], 1024, 1024)
    expect(deep.level).toBe(11)
    expect(deep.metres).toBeCloseTo(30.5, 0)
    // A pyramid capped at level 7 (500 m night lights) never asks for more.
    expect(planImageWindow({...gibs, maxLevel: 7}, [2, 48, 2.05, 48.05], 1024, 1024).level).toBe(7)
  })

  test('coarsens before exceeding the tile limit and refuses what cannot fit', () => {
    const gibs: GeographicPyramid = {tilePixels: 512, level0Degrees: 288, maxLevel: 11}
    const bounds: ImageWindowBounds = [-20, 30, 20, 60]
    const plan = planImageWindow(gibs, bounds, 4096, 4096, 9)
    expect(plan.tiles.length).toBeLessThanOrEqual(9)
    expect(plan.level).toBeLessThan(planImageWindow(gibs, bounds, 4096, 4096, 10_000).level)
    // Levels 0 and 1 do not tile 360° exactly (2 x 288°, 3 x 144°); level 2 is 5 x 3 tiles of 72°.
    expect(() => planImageWindow(gibs, [-180, -90, 180, 90], 1024, 512, 10)).toThrow(ImageWindowError)
    expect(planImageWindow(gibs, [-180, -90, 180, 90], 1024, 512, 15).level).toBe(2)
  })

  test('crossing the antimeridian wraps columns and does not double-request tiles', () => {
    const level = 8
    const columns = Math.round(360 / (288 / 2 ** level))
    const plan = planImageWindow({tilePixels: 512, level0Degrees: 288, maxLevel: level}, [179.6, 10, 180.4, 10.5], 1024, 512)
    const used = new Set(plan.tiles.map(tile => tile.column))
    expect(used.has(0)).toBe(true)
    expect(used.has(columns - 1)).toBe(true)
    expect(plan.tiles.length).toBe(new Set(plan.tiles.map(tile => `${tile.row}/${tile.column}`)).size)
    // The same window expressed west of -180 asks for the same tiles.
    const west = planImageWindow({tilePixels: 512, level0Degrees: 288, maxLevel: level}, [-180.4, 10, -179.6, 10.5], 1024, 512)
    expect(new Set(west.tiles.map(tile => `${tile.row}/${tile.column}`))).toEqual(new Set(plan.tiles.map(tile => `${tile.row}/${tile.column}`)))
  })

  test('a narrow global strip fits its budget even when the starting level spans 655360 columns', () => {
    const bounds: ImageWindowBounds = [-180, 22, 180, 22.000001]
    const tall = {...pyramid, maxLevel: 19}
    expect(planImageWindow(tall, bounds, 32, 32, 25)).toEqual(planImageWindow(pyramid, bounds, 32, 32, 25))
    expect(() => planImageWindow({...tall, minLevel: 19}, bounds, 32, 32, 25)).toThrow('655360 tiles')
  })

  test('starts with the two central tiles on opposite sides of the date line', async () => {
    for (const west of [172, -188, 532]) {
      const h = harness(), loader = loaderOf(h, 'lon', {}, {concurrency: 1})
      const {level} = await loader.load({bounds: [west, 1, west + 16, 3], width: 48, height: 6})
      const last = Math.round(360 / (288 / 2 ** level)) - 1
      expect(h.calls.length).toBeGreaterThan(2)
      expect(new Set(h.calls.slice(0, 2).map(url => specOf(url).column))).toEqual(new Set([0, last]))
      loader.dispose()
    }
  })

  test('polar windows start at row 0 or end at the last row and never ask for rows that do not exist', () => {
    const gibs: GeographicPyramid = {tilePixels: 512, level0Degrees: 288, maxLevel: 9}
    const north = planImageWindow(gibs, [-8, 82, 8, 90], 1024, 512)
    const south = planImageWindow(gibs, [-8, -90, 8, -82], 1024, 512)
    const rows = 180 / (288 / 2 ** north.level)
    expect(Math.min(...north.tiles.map(tile => tile.row))).toBe(0)
    expect(Math.max(...south.tiles.map(tile => tile.row))).toBe(rows - 1)
    expect(north.tiles.every(tile => tile.row >= 0 && tile.row < rows)).toBe(true)
  })

  test('rejects windows the loader must not serve', () => {
    const bad = (bounds: ImageWindowBounds, w = 64, h = 64) => () => planImageWindow(pyramid, bounds, w, h)
    expect(bad([10, 10, 10, 11])).toThrow(ImageWindowError)
    expect(bad([10, 10, 11, 10])).toThrow(ImageWindowError)
    expect(bad([10, -91, 11, 10])).toThrow(ImageWindowError)
    expect(bad([10, 80, 11, 91])).toThrow(ImageWindowError)
    expect(bad([0, 0, 361, 1])).toThrow(ImageWindowError)
    expect(bad([Number.NaN, 0, 1, 1])).toThrow(ImageWindowError)
    expect(bad([0, 0, 1, 1], 0, 10)).toThrow(ImageWindowError)
    expect(bad([0, 0, 1, 1], 10.5, 10)).toThrow(ImageWindowError)
    expect(bad([0, 0, 1, 1], 5000, 5000)).toThrow(ImageWindowError)
  })
})

const PX = 288 / 2 ** 11 / T // 0.0087890625°: exactly representable, so the grids below align exactly

describe('registration', () => {
  // Output pixel centres on source pixel centres: no interpolation, so the 16-bit coordinate must be recovered exactly.
  async function aligned(mode: 'lon' | 'lat', westPixels: number, northPixels: number, width: number, height: number) {
    const west = -180 + westPixels * PX, north = 90 - northPixels * PX
    const bounds: ImageWindowBounds = [west, north - height * PX, west + width * PX, north]
    const result = await loaderOf(harness(), mode).load({bounds, width, height})
    expect(result.level).toBe(11)
    let worst = 0
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      expect(result.pixels[(j * width + i) * 4 + 3]).toBe(255)
      const lon = west + (i + .5) * PX, lat = north - (j + .5) * PX
      const got = decoded(result.pixels, j * width + i, mode)
      worst = Math.max(worst, Math.abs(mode === 'lon' ? wrap(got - lon) : got - lat))
    }
    return {worst, result}
  }
  // One 16-bit step is 360/65535 = 0.0055° of longitude and 0.0027° of latitude; a half-pixel shift would be 0.0044°.
  const LON_STEP = 360 / 65535 / 2 + 1e-9, LAT_STEP = 180 / 65535 / 2 + 1e-9

  test('every pixel centre carries its own longitude and latitude (mid latitude, no interpolation)', async () => {
    expect((await aligned('lon', 20480 + 77, 5120 + 41, 48, 24)).worst).toBeLessThan(LON_STEP)
    expect((await aligned('lat', 20480 + 77, 5120 + 41, 48, 24)).worst).toBeLessThan(LAT_STEP)
  })

  test('across the antimeridian the window runs on to east > 180 and the stored longitudes wrap', async () => {
    // 20 source pixels west of 180° to 28 east of it; level 11 has 2560 tile columns of 16 px = 40960 pixel columns.
    const lon = await aligned('lon', 40960 - 20, 5120, 48, 8)
    expect(lon.worst).toBeLessThan(LON_STEP)
    // The same pixels, asked for as west < -180 on the other side of the seam.
    const west = await aligned('lon', -28, 5120, 48, 8)
    expect(west.worst).toBeLessThan(LON_STEP)
  })

  test('polar windows: row 0 and the last row sit at the pole, all pixels covered', async () => {
    const north = await aligned('lat', 20480 - 32, 0, 64, 12)
    expect(north.worst).toBeLessThan(LAT_STEP)
    expect(north.result.coverage).toBe(1)
    const south = await aligned('lat', 20480 - 32, 20480 - 12, 64, 12)
    expect(south.worst).toBeLessThan(LAT_STEP)
    expect(south.result.coverage).toBe(1)
  })

  test('off-grid windows are unbiased: no half-pixel shift in either axis, up or down sampled', async () => {
    // Fields stored as one 8-bit channel over 2°, so bilinear blending of neighbours stays meaningful.
    const field = (mode: string, spec: Spec): TilePixels => {
      const c = centres(spec.level, spec.row, spec.column)
      const data = new Uint8ClampedArray(T * T * 4)
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
        data.set([Math.round(((mode === 'lonL' ? c.lon(x) - 9 : c.lat(y) - 39) / 2) * 255), 0, 0, 255], (y * T + x) * 4)
      }
      return {width: T, height: T, data}
    }
    const cases: Array<[ImageWindowBounds, number, number]> = [[[10.013, 40.007, 10.813, 40.407], 64, 32], [[10.013, 40.007, 10.813, 40.407], 16, 8]]
    for (const [bounds, width, height] of cases) {
      const loader = loaderOf(harness({tile: field}), 'lonL', {}, {maxTiles: 200})
      const lonResult = await loader.load({bounds, width, height})
      const latResult = await loaderOf(harness({tile: field}), 'latL', {}, {maxTiles: 200}).load({bounds, width, height})
      const [west, south, east, north] = bounds
      let lonBias = 0, latBias = 0
      for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        const lon = west + (i + .5) / width * (east - west), lat = north - (j + .5) / height * (north - south)
        lonBias += (lonResult.pixels[(j * width + i) * 4] / 255 * 2 + 9 - lon) / ((east - west) / width)
        latBias += (latResult.pixels[(j * width + i) * 4] / 255 * 2 + 39 - lat) / ((north - south) / height)
      }
      expect(Math.abs(lonBias / (width * height))).toBeLessThan(0.05)
      expect(Math.abs(latBias / (width * height))).toBeLessThan(0.05)
    }
  })

  test('upsampled windows interpolate at the right places (half-pixel offsets, exact on a linear ramp)', async () => {
    // R = 8 · (global pixel column) mod 256, G = 8 · (global pixel row) mod 256: bilinear blending of a ramp is exact.
    const ramp = (_mode: string, spec: Spec): TilePixels => {
      const data = new Uint8ClampedArray(T * T * 4)
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) data.set([(8 * (spec.column * T + x)) % 256, (8 * (spec.row * T + y)) % 256, 0, 255], (y * T + x) * 4)
      return {width: T, height: T, data}
    }
    // West and north edges half a source pixel off the grid; output pixels half the size of source pixels.
    const west = -180 + (20480 + 77.5) * PX, north = 90 - (5120 + 41.5) * PX
    const width = 32, height = 16
    const bounds: ImageWindowBounds = [west, north - height * PX / 2, west + width * PX / 2, north]
    const result = await loaderOf(harness({tile: ramp}), 'ramp').load({bounds, width, height})
    expect(result.level).toBe(11)
    let checked = 0
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const gx = (bounds[0] + (i + .5) * PX / 2 + 180) / PX - .5, gy = (90 - (north - (j + .5) * PX / 2)) / PX - .5
      const o = (j * width + i) * 4
      if ((8 * Math.floor(gx)) % 256 <= 240) { expect(Math.abs(result.pixels[o] - (8 * gx) % 256)).toBeLessThanOrEqual(0.5); checked++ }
      if ((8 * Math.floor(gy)) % 256 <= 240) expect(Math.abs(result.pixels[o + 1] - (8 * gy) % 256)).toBeLessThanOrEqual(0.5)
    }
    expect(checked).toBeGreaterThan(width * height * 0.8)
  })

  test('downsampling averages instead of aliasing (output pixel larger than a source pixel)', () => {
    // Level 11 pixels are 0.00879°; a 4x4-pixel window of 0.2° has 0.05° output pixels, ~5.7 source pixels each.
    const bounds: ImageWindowBounds = [10, 40, 10.2, 40.2]
    const plan = planImageWindow(pyramid, bounds, 4, 4, 64)
    const tiles = new Map<number, Uint8ClampedArray | null>()
    for (const tile of plan.tiles) {
      const data = new Uint8ClampedArray(T * T * 4)
      // Alternating columns of 0 and 254: the mean over any whole footprint is near 127.
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) data.set([x % 2 ? 254 : 0, 0, 0, 255], (y * T + x) * 4)
      tiles.set(imageWindowTileKey(tile.row, tile.column), data)
    }
    const {pixels} = resampleImageWindow(pyramid, plan.level, bounds, 4, 4, tiles)
    for (let i = 0; i < 16; i++) expect(Math.abs(pixels[i * 4] - 127)).toBeLessThan(40)
  })
})

describe('transparency', () => {
  const bounds: ImageWindowBounds = [10, 40, 10.8, 40.4]

  test('a missing tile (404 or 400) leaves its pixels transparent and is not an error', async () => {
    const plan = planImageWindow(pyramid, bounds, 64, 32, 64)
    const gone = plan.tiles[0]
    const h = harness({tile: () => solid(10, 20, 30, 255), status: url => (url.endsWith(`/${gone.level}/${gone.row}/${gone.column}`) ? 404 : 200)})
    const result = await loaderOf(h, 'solid').load({bounds, width: 64, height: 32})
    expect(result.tiles.blank).toBe(1)
    expect(result.tiles.failed).toBe(0)
    expect(result.coverage).toBeGreaterThan(0)
    expect(result.coverage).toBeLessThan(1)
    // Nothing was painted where there is no data, and colours elsewhere are the source's.
    let transparent = 0, opaque = 0
    for (let i = 0; i < 64 * 32; i++) {
      if (result.pixels[i * 4 + 3] === 0) { transparent++; expect([result.pixels[i * 4], result.pixels[i * 4 + 1], result.pixels[i * 4 + 2]]).toEqual([0, 0, 0]) }
      else { opaque++; expect(Array.from(result.pixels.slice(i * 4, i * 4 + 3))).toEqual([10, 20, 30]) }
    }
    expect(transparent + opaque).toBe(64 * 32)
    expect(transparent).toBeGreaterThan(0)
    const everything = await loaderOf(harness({status: () => 404}), 'lon').load({bounds, width: 64, height: 32})
    expect(everything.coverage).toBe(0)
    expect(everything.pixels.every(value => value === 0)).toBe(true)
  })

  test('fill colour is no data and never bleeds into neighbours', async () => {
    // Left half of every tile is data (a mid grey), right half is the white fill of a JPEG that has no alpha.
    const half = (): TilePixels => {
      const data = new Uint8ClampedArray(T * T * 4)
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) data.set(x < T / 2 ? [90, 120, 60, 255] : [255, 255, 255, 255], (y * T + x) * 4)
      return {width: T, height: T, data}
    }
    const result = await loaderOf(harness({tile: half}), 'half', {noDataMinChannel: 250}).load({bounds, width: 64, height: 32})
    let any = 0
    for (let i = 0; i < 64 * 32; i++) {
      if (!result.pixels[i * 4 + 3]) continue
      any++
      // Straight colour stays the data colour however partial the alpha is.
      expect(Math.abs(result.pixels[i * 4] - 90)).toBeLessThanOrEqual(1)
      expect(Math.abs(result.pixels[i * 4 + 1] - 120)).toBeLessThanOrEqual(1)
      expect(Math.abs(result.pixels[i * 4 + 2] - 60)).toBeLessThanOrEqual(1)
    }
    expect(any).toBeGreaterThan(0)
    expect(result.coverage).toBeLessThan(1)
    // Without the threshold the same tiles are opaque everywhere (nothing is guessed).
    const raw = await loaderOf(harness({tile: half}), 'half').load({bounds, width: 64, height: 32})
    expect(raw.coverage).toBe(1)
  })

  test('black fill is no data too, and dark but real pixels survive', async () => {
    const tiles = (): TilePixels => {
      const data = new Uint8ClampedArray(T * T * 4)
      // Left half black fill (with JPEG-like noise up to 2), right half deep water (0, 7, 36).
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) data.set(x < T / 2 ? [x % 3, 0, 1, 255] : [0, 7, 36, 255], (y * T + x) * 4)
      return {width: T, height: T, data}
    }
    const result = await loaderOf(harness({tile: tiles}), 'dark', {noDataMinChannel: 250, noDataMaxChannel: 2}).load({bounds, width: 64, height: 32})
    let kept = 0
    for (let i = 0; i < 64 * 32; i++) if (result.pixels[i * 4 + 3]) { kept++; expect(Array.from(result.pixels.slice(i * 4, i * 4 + 3))).toEqual([0, 7, 36]) }
    expect(kept).toBeGreaterThan(0)
    expect(result.coverage).toBeLessThan(1)
    const allBlack = await loaderOf(harness({tile: () => solid(0, 0, 0, 255)}), 'black', {noDataMaxChannel: 2}).load({bounds, width: 64, height: 32})
    expect(allBlack.coverage).toBe(0)
  })

  test('a fully filled tile is stored as blank and costs one request', async () => {
    const h = harness({tile: () => solid(255, 255, 255, 255)})
    const loader = loaderOf(h, 'white', {noDataMinChannel: 250})
    const first = await loader.load({bounds, width: 64, height: 32})
    expect(first.tiles.blank).toBe(first.tiles.needed)
    expect(first.coverage).toBe(0)
    const calls = h.calls.length
    await loader.load({bounds, width: 64, height: 32})
    expect(h.calls.length).toBe(calls)
  })
})

describe('request discipline', () => {
  const bounds: ImageWindowBounds = [10, 40, 10.8, 40.4]

  test('limits requests in flight', async () => {
    const h = harness({delay: 3})
    const loader = loaderOf(h, 'lon', {}, {concurrency: 2})
    const result = await loader.load({bounds, width: 64, height: 32})
    expect(result.tiles.needed).toBeGreaterThan(4)
    expect(h.active.max).toBe(2)
    expect(h.calls.length).toBe(result.tiles.needed)
  })

  test('decoded tiles are reused, and overlapping loads share requests', async () => {
    const h = harness({delay: 3})
    const loader = loaderOf(h, 'lon')
    const [a, b] = await Promise.all([loader.load({bounds, width: 64, height: 32}), loader.load({bounds: [10.1, 40.05, 10.9, 40.45], width: 64, height: 32})])
    // The second window overlaps the first: tiles in flight are joined, never requested twice.
    expect(new Set(h.calls).size).toBe(h.calls.length)
    expect(h.calls.length).toBeLessThan(a.tiles.needed + b.tiles.needed)
    expect(h.calls.length).toBeGreaterThanOrEqual(a.tiles.needed)
    const total = h.calls.length
    const again = await loader.load({bounds, width: 64, height: 32})
    expect(h.calls.length).toBe(total)
    expect(again.tiles).toMatchObject({fetched: 0, cached: again.tiles.needed})
    expect(Array.from(again.pixels)).toEqual(Array.from(a.pixels))
    loader.clear()
    await loader.load({bounds, width: 64, height: 32})
    expect(h.calls.length).toBe(total + a.tiles.needed)
  })

  test('different sources never share cached tiles', async () => {
    const h = harness()
    const a = loaderOf(h, 'lon'), b = loaderOf(h, 'lat')
    await a.load({bounds, width: 16, height: 8})
    const before = h.calls.length
    await b.load({bounds, width: 16, height: 8})
    expect(h.calls.length).toBeGreaterThan(before)
  })

  test('aborting rejects at once, releases the requests and leaves the loader usable', async () => {
    const h = harness({delay: 5000})
    const loader = loaderOf(h, 'lon')
    const controller = new AbortController()
    const pending = loader.load({bounds, width: 64, height: 32, signal: controller.signal})
    await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort(new DOMException('moved on', 'AbortError'))
    await expect(pending).rejects.toMatchObject({name: 'AbortError'})
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(h.active.now).toBe(0)
    await expect(loader.load({bounds, width: 8, height: 8, signal: AbortSignal.abort()})).rejects.toBeDefined()
    // A signal that was already aborted never reaches the network.
    const calls = h.calls.length
    await expect(loader.load({bounds, width: 8, height: 8, signal: AbortSignal.abort()})).rejects.toBeDefined()
    expect(h.calls.length).toBe(calls)
  })

  test('a second load keeps a shared request alive when the first one is aborted', async () => {
    const h = harness({delay: 15})
    const loader = loaderOf(h, 'lon')
    const first = new AbortController()
    const a = loader.load({bounds, width: 64, height: 32, signal: first.signal})
    const b = loader.load({bounds, width: 64, height: 32})
    first.abort()
    await expect(a).rejects.toBeDefined()
    const result = await b
    expect(result.tiles.failed).toBe(0)
    expect(result.coverage).toBe(1)
    expect(h.calls.length).toBe(result.tiles.needed)
  })

  test('a rolling budget refuses a load before any request is made, and frees up with time', async () => {
    let clock = 0
    const h = harness()
    const needed = planImageWindow(pyramid, bounds, 64, 32, 64).tiles.length
    const loader = loaderOf(h, 'lon', {}, {budget: {tiles: needed + 2, windowMs: 1000}, now: () => clock})
    expect(needed).toBeGreaterThan(4)
    await loader.load({bounds, width: 64, height: 32})
    expect(h.calls.length).toBe(needed)
    // A different window that needs more fresh tiles than remain.
    const other: ImageWindowBounds = [20, 40, 20.8, 40.4]
    await expect(loader.load({bounds: other, width: 64, height: 32})).rejects.toMatchObject({code: 'budget'})
    expect(h.calls.length).toBe(needed)
    clock = 1001
    await loader.load({bounds: other, width: 64, height: 32})
    expect(h.calls.length).toBe(2 * needed)
  })

  test('a window is held to maxTiles', async () => {
    const h = harness()
    const loader = loaderOf(h, 'lon', {}, {maxTiles: 6})
    const result = await loader.load({bounds, width: 64, height: 32})
    expect(result.tiles.needed).toBeLessThanOrEqual(6)
    expect(h.calls.length).toBeLessThanOrEqual(6)
    expect(result.level).toBeLessThan(11)
  })

  test('requests carry no credentials and no stray headers', async () => {
    const seen: RequestInit[] = []
    const h = harness()
    const loader = createImageWindowLoader(sourceFor('lon'), {fetch: ((input: RequestInfo | URL, init?: RequestInit) => { seen.push(init!); return h.fetch(input, init) }) as typeof fetch, decode: h.decode, maxTiles: 64})
    await loader.load({bounds, width: 16, height: 8})
    expect(seen.length).toBeGreaterThan(0)
    for (const init of seen) { expect(init.credentials).toBe('omit'); expect(init.mode).toBe('cors'); expect(init.headers).toBeUndefined() }
  })
})

describe('failure and reporting', () => {
  const bounds: ImageWindowBounds = [10, 40, 10.8, 40.4]

  test('offline: every request fails, the load rejects with a typed error, nothing is cached', async () => {
    const h = harness({fail: () => true})
    const loader = loaderOf(h, 'lon')
    await expect(loader.load({bounds, width: 64, height: 32})).rejects.toMatchObject({name: 'ImageWindowError', code: 'unavailable'})
    const failed = h.calls.length
    await expect(loader.load({bounds, width: 64, height: 32})).rejects.toMatchObject({code: 'unavailable'})
    expect(h.calls.length).toBe(2 * failed)
  })

  test('HTTP errors and non-image answers are failures, not tiles', async () => {
    await expect(loaderOf(harness({status: () => 503}), 'lon').load({bounds, width: 64, height: 32})).rejects.toMatchObject({code: 'unavailable'})
    const html = harness()
    const wrong = createImageWindowLoader(sourceFor('lon'), {fetch: (async () => new Response('<html>', {headers: {'content-type': 'text/html'}})) as unknown as typeof fetch, decode: html.decode, maxTiles: 64})
    await expect(wrong.load({bounds, width: 64, height: 32})).rejects.toMatchObject({code: 'unavailable'})
  })

  test('some tiles failing gives a partial, transparent window and retries only those next time', async () => {
    const plan = planImageWindow(pyramid, bounds, 64, 32, 64)
    const bad = plan.tiles[1]
    let broken = true
    const h = harness({fail: url => broken && url.endsWith(`/${bad.level}/${bad.row}/${bad.column}`)})
    const loader = loaderOf(h, 'lon')
    const partial = await loader.load({bounds, width: 64, height: 32})
    expect(partial.tiles.failed).toBe(1)
    expect(partial.coverage).toBeLessThan(1)
    expect(partial.coverage).toBeGreaterThan(0)
    const calls = h.calls.length
    broken = false
    const whole = await loader.load({bounds, width: 64, height: 32})
    expect(h.calls.length).toBe(calls + 1)
    expect(whole.coverage).toBe(1)
  })

  test('a tile that times out fails on its own deadline', async () => {
    const h = harness({delay: 5000})
    const loader = loaderOf(h, 'lon', {}, {timeoutMs: 20})
    await expect(loader.load({bounds, width: 16, height: 8})).rejects.toMatchObject({code: 'unavailable'})
  })

  test('date comes from the server when it says, else the nominal one; metres is the source spacing', async () => {
    const served = await loaderOf(harness({headers: {'layer-time-actual': '2016-01-01T00:00:00Z'}}), 'lon', {time: '1999-12-01'}).load({bounds, width: 64, height: 32})
    expect(served.date).toBe('2016-01-01')
    const nominal = await loaderOf(harness(), 'lon', {time: '2000-12-01'}).load({bounds, width: 64, height: 32})
    expect(nominal.date).toBe('2000-12-01')
    expect(nominal.metres).toBeCloseTo(288 / 2 ** nominal.level / T * METRES_PER_DEGREE, 6)
  })

  test('a decoder that returns the wrong size is refused', async () => {
    const loader = createImageWindowLoader(sourceFor('lon'), {fetch: harness().fetch, decode: async () => ({width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4)}), maxTiles: 64})
    await expect(loader.load({bounds, width: 16, height: 8})).rejects.toMatchObject({code: 'unavailable'})
  })

  test('dispose aborts what is in flight and refuses later loads', async () => {
    const h = harness({delay: 5000})
    const loader = loaderOf(h, 'lon')
    const pending = loader.load({bounds, width: 64, height: 32})
    await new Promise(resolve => setTimeout(resolve, 10))
    loader.dispose()
    await expect(pending).rejects.toMatchObject({code: 'disposed'})
    await expect(loader.load({bounds, width: 8, height: 8})).rejects.toMatchObject({code: 'disposed'})
    expect(h.active.now).toBe(0)
  })

  test('the input pixels from a decoder are not kept or modified', async () => {
    const data = new Uint8ClampedArray(T * T * 4)
    for (let i = 0; i < T * T; i++) data.set([255, 255, 255, 255], i * 4)
    const before = Array.from(data)
    const loader = createImageWindowLoader(sourceFor('x', {noDataMinChannel: 250}), {fetch: harness().fetch, decode: async () => ({width: T, height: T, data}), maxTiles: 64})
    await loader.load({bounds, width: 8, height: 8})
    expect(Array.from(data)).toEqual(before)
  })
})

test('the original RGBA and coverage survive the seam, poles, holes and wide strips', () => {
  // Exact fixtures from the pre-sliced, four-neighbour premultiplied sampler.
  const g = {tilePixels: 7, level0Degrees: 90, maxLevel: 2}
  const tiles = new Map<number, Uint8ClampedArray | null>()
  const random = lcg(328)
  for (let row = 0; row < 8; row++) for (let column = 0; column < 16; column++) {
    const key = imageWindowTileKey(row, column)
    if ((3 * row + column) % 11 === 3) continue
    const tile = new Uint8ClampedArray(7 * 7 * 4)
    for (let i = 0; i < tile.length; i++) tile[i] = Math.floor(random() * 256)
    tiles.set(key, (row + column) % 9 ? tile : null)
  }
  const cases: [ImageWindowBounds,number,number][] = [
    [[-180,-90,180,90], 23, 12], [[-200,-74,160,90], 2049, 4],
    [[160,-90,195,90], 57, 151], [[-541,-90,-181,-22], 36, 14],
    [[-18.32,-51.48,25.31,29.87], 7, 17], [[-180,-90,180,90], 4097, 1],
  ]
  const actual = cases.map(([bounds,w,h]) => {
    const {pixels,coverage} = resampleImageWindow(g, 2, bounds, w, h, tiles)
    return [Math.round(coverage * w * h),createHash('sha256').update(pixels).digest('hex').slice(0,24)]
  })
  expect(actual).toEqual([
    [257, 'bc0fc5c89690497332af33fd'],
    [8086, '0154df65cd4fa5ed5f246008'],
    [6795, 'c148ec8a42561d71cfaa2718'],
    [450, '20b9b045e2ff193ad79f90ac'],
    [111, '686a9b9938941dc46d1f8d21'],
    [4097, 'baf081a20a12c742829be128'],
  ])
})

test('a warm resample can be cancelled after decoding without invalidating the tile cache', async () => {
  const h = harness()
  const loader = loaderOf(h, 'lon', {}, {budgetMs: 0})
  const request = {bounds: [179, 0, 181, 1] as const, width: 96, height: 32}
  const first = await loader.load(request)
  const fetched = h.calls.length
  const ctl = new AbortController(), reason = new Error('camera moved')
  const work = loader.load({...request, signal: ctl.signal})
  // All tile reads are now cache hits. A synchronous sampler would have
  // published by the next task, leaving no way to discard the stale view.
  await yieldToEventLoop()
  ctl.abort(reason)
  expect(await work.catch(error => error)).toBe(reason)
  const next = await loader.load(request)
  expect(next.pixels).toEqual(first.pixels)
  expect(next.coverage).toBe(first.coverage)
  expect(h.calls.length).toBe(fetched)
  loader.dispose()
})
