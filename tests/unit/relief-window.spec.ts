import {expect, test} from 'bun:test'
import {writeArrayBuffer} from 'geotiff'
import {HttpRangeReader} from '../../src/data/cache'
import {createReliefWindow, gridTiles, revealRangeHeaders, RELIEF_MISSING, type ReliefLayer} from '../../src/data/reliefWindow'

/** North-up float32 GeoTIFF. `point` places samples on the grid nodes, as Copernicus DEM does. */
function tiff(values: number[], width: number, height: number, west: number, north: number, step: number, point = false, noData?: number) {
  return new Uint8Array(writeArrayBuffer(Float32Array.from(values), {
    width, height,
    ModelPixelScale: [step, step, 0],
    ModelTiepoint: [0, 0, 0, west, north, 0],
    GeographicTypeGeoKey: 4326,
    GTModelTypeGeoKey: 2,
    GTRasterTypeGeoKey: point ? 2 : 1,
    ...(noData === undefined ? {} : {GDAL_NODATA: `${noData}\0`}),
  } as never))
}

function server(files: Record<string, Uint8Array>, options: {offline?: boolean; hideRange?: boolean} = {}) {
  const requests: string[] = []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    init?.signal?.throwIfAborted()
    requests.push(`${init?.method ?? 'GET'} ${url}`)
    if (options.offline) throw new TypeError('Failed to fetch')
    const body = files[url]
    if (!body) return new Response('missing', {status: 404})
    if (init?.method === 'HEAD') return new Response(null, {status: 200, headers: {'content-length': String(body.length)}})
    const [start, end] = new Headers(init?.headers).get('range')!.slice(6).split('-').map(Number)
    const last = Math.min(end, body.length - 1)
    const headers: Record<string, string> = {'content-length': String(last - start + 1)}
    if (!options.hideRange) headers['content-range'] = `bytes ${start}-${last}/${body.length}`
    return new Response(body.slice(start, last + 1), {status: 206, headers})
  }
  return {fetch, requests}
}

// Base: 0.5-degree area cells over [0, 0, 10, 10], all -50 m.
const bed = tiff(new Array(400).fill(-50), 20, 20, 0, 10, 0.5)
// Land: one 1-degree tile at [1, 1, 2, 2] with 0.1-degree point samples (11 x 11 nodes, shared edges).
const landValues = Array.from({length: 121}, (_, i) => 100 + i)
landValues[0] = 0     // node (lon 1.0, lat 2.0): flattened sea over negative bed
landValues[12] = 0    // node (1.1, 1.9): sea
landValues[13] = -30  // node (1.2, 1.9): below sea level on land
const land = tiff(landValues, 11, 11, 1, 2, 0.1, true)

function layers(fetch: ReturnType<typeof server>['fetch']) {
  const base: ReliefLayer = {
    id: 'bed', source: 'Bed model', datum: 'EGM2008',
    tiles: gridTiles(10, (west, south) => west === 0 && south === 0 ? 'https://bed.test/0-0.tif' : null),
    range: {fetch},
  }
  const coarse: ReliefLayer = {
    id: 'coarse', source: 'Coarse land', datum: 'EGM2008',
    tiles: gridTiles(1, (west, south) => `https://coarse.test/${west}_${south}.tif`),
    range: {fetch},
  }
  const fine: ReliefLayer = {
    id: 'fine', source: 'Fine land', datum: 'EGM2008',
    tiles: gridTiles(1, (west, south) => `https://fine.test/${west}_${south}.tif`),
    accept: (value, below) => value !== 0 || !(below < 0),
    fallback: coarse, range: {fetch},
  }
  return [base, fine]
}

test('composites exact samples north-up and cell-centred with per-cell sources', async () => {
  const {fetch} = server({'https://bed.test/0-0.tif': bed, 'https://fine.test/1_1.tif': land})
  const window = createReliefWindow({layers: layers(fetch)})
  // Cell centres fall on the 0.1-degree land nodes 1.0 .. 2.0.
  const result = await window.load([0.95, 0.95, 2.05, 2.05], 11, 11)
  const at = (row: number, column: number) => result.values[row * 11 + column]
  const from = (row: number, column: number) => result.sources[result.sourceIndex[row * 11 + column]]
  // Row 0 and column 10 sit on tile edges, where either neighbour may own the cell; assert the interior.
  // Row r is lat 2.0 - 0.1 r, i.e. land node row r; column c is node column c.
  expect(at(1, 0)).toBe(100 + 11)
  expect(at(1, 1)).toBe(-50)            // zero land over negative bed stays sea floor
  expect(at(1, 2)).toBe(-30)            // land below sea level is kept
  expect(at(10, 9)).toBe(100 + 110 + 9)
  expect(from(10, 9)).toBe('Fine land')
  expect(result.missing).toBe(0)
  expect(result.failures).toEqual([])
  expect(result.sources).toEqual(['Bed model', 'Fine land'])
  const sea = await window.load([3, 3, 4, 4], 2, 2)
  expect(Array.from(sea.values)).toEqual([-50, -50, -50, -50])
  expect(sea.sources).toEqual(['Bed model'])
  expect(result.datum).toBe('EGM2008')
  expect(result.layers.find(layer => layer.id === 'fine')!.arcSeconds[1]).toBeCloseTo(360, 6)
  expect(result.arcSeconds).toBeCloseTo(1800, 6)
  expect(result.layers.find(layer => layer.id === 'bed')!.repeated).toBe(true)
  expect(result.layers.find(layer => layer.id === 'fine')!.repeated).toBe(false)
})

test('absent tiles fall back, failures are reported, and offline windows come back empty', async () => {
  const coarseTile = tiff(new Array(4).fill(7), 2, 2, 1, 2, 0.5)
  const {fetch, requests} = server({'https://bed.test/0-0.tif': bed, 'https://coarse.test/1_1.tif': coarseTile})
  const window = createReliefWindow({layers: layers(fetch)})
  const result = await window.load([1, 1, 2, 2], 4, 4)
  expect(Array.from(result.values)).toEqual(new Array(16).fill(7))
  expect(result.sources).toEqual(['Coarse land'])
  expect(result.failures).toEqual([])
  const before = requests.filter(request => request.includes('fine.test')).length
  await window.load([1, 1, 2, 2], 4, 4)
  expect(requests.filter(request => request.includes('fine.test')).length).toBe(before)

  const offline = server({}, {offline: true})
  const empty = await createReliefWindow({layers: layers(offline.fetch)}).load([1, 1, 2, 2], 4, 4)
  expect(empty.missing).toBe(16)
  expect(Array.from(empty.sourceIndex)).toEqual(new Array(16).fill(RELIEF_MISSING))
  expect(empty.values.every(Number.isNaN)).toBe(true)
  expect(empty.failures.map(failure => failure.layer).sort()).toEqual(['bed', 'coarse', 'fine'])
  expect(Number.isNaN(empty.arcSeconds)).toBe(true)
})

test('crosses the antimeridian with east beyond 180 and honours nodata', async () => {
  const east = tiff([1, 2, 3, 4], 2, 2, 170, 0, 5)
  const west = tiff([-9999, 6, 7, 8], 2, 2, -180, 0, 5, false, -9999)
  const {fetch} = server({'https://w.test/170.tif': east, 'https://w.test/-180.tif': west})
  const window = createReliefWindow({layers: [{
    id: 'wrap', source: 'Wrap', datum: 'MSL',
    tiles: gridTiles(10, (lon, lat) => lat === -10 ? `https://w.test/${lon}.tif` : null), range: {fetch},
  }]})
  const result = await window.load([178, -1, 181, 0], 3, 1)
  expect(Array.from(result.values)).toEqual([2, 2, Number.NaN])
  const shifted = await window.load([538, -1, 541, 0], 3, 1)
  expect(Array.from(shifted.values)).toEqual(Array.from(result.values))
  const later = await window.load([179, -6, 182, -4], 3, 2)
  expect(Array.from(later.values)).toEqual([2, Number.NaN, Number.NaN, 4, 7, 7])
})

test('rejects oversized windows and honours abort', async () => {
  const {fetch} = server({'https://bed.test/0-0.tif': bed})
  const window = createReliefWindow({layers: layers(fetch)})
  await expect(window.load([0, 0, 3.5, 1], 4, 4)).rejects.toThrow('at most 3 degrees')
  await expect(window.load([0, 0, 1, 1], 1025, 4)).rejects.toThrow('1 to 1024 cells')
  await expect(window.load([0, 1, 1, 1], 4, 4)).rejects.toThrow('south < north')
  const controller = new AbortController()
  controller.abort()
  await expect(window.load([0, 0, 1, 1], 4, 4, controller.signal)).rejects.toHaveProperty('name', 'AbortError')
})

test('revealRangeHeaders restores Content-Range that CORS hides', async () => {
  const body = Uint8Array.from({length: 100}, (_, i) => i)
  const {fetch, requests} = server({'https://hidden.test/a.bin': body}, {hideRange: true})
  await expect(new HttpRangeReader('https://hidden.test/a.bin', {fetch, conditional: false}).read(10, 19)).rejects.toThrow('Invalid HTTP range response')
  const reader = new HttpRangeReader('https://hidden.test/a.bin', {fetch: revealRangeHeaders(fetch), conditional: false, chunkBytes: 8})
  const range = await reader.read(90, 120)
  expect(Array.from(range.bytes)).toEqual(Array.from(body.slice(90)))
  expect(range.total).toBe(100)
  expect(requests.filter(request => request.startsWith('HEAD')).length).toBe(1)
})

/** Float32 TIFF with one strip per row, its strip tables and pixels past the first kilobyte, so geotiff reads them lazily. */
function stripedTiff(width: number, height: number) {
  const SHORT = 3, LONG = 4, DOUBLE = 12
  const offsetsAt = 4096, countsAt = offsetsAt + 4 * height, scaleAt = countsAt + 4 * height, tieAt = scaleAt + 24, keysAt = tieAt + 48
  const keys = [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326]
  const dataAt = keysAt + 2 * keys.length + 8, rowBytes = 4 * width
  const tags: Array<[number, number, number[]]> = [[256, LONG, [width]], [257, LONG, [height]], [258, SHORT, [32]], [259, SHORT, [1]],
    [262, SHORT, [1]], [273, LONG, Array.from({length: height}, (_, y) => dataAt + y * rowBytes)], [277, SHORT, [1]], [278, LONG, [1]],
    [279, LONG, new Array(height).fill(rowBytes)], [339, SHORT, [3]], [33550, DOUBLE, [1 / width, 1 / height, 0]],
    [33922, DOUBLE, [0, 0, 0, 0, 1, 0]], [34735, SHORT, keys]]
  const external: Record<number, number> = {273: offsetsAt, 279: countsAt, 33550: scaleAt, 33922: tieAt, 34735: keysAt}
  const out = new ArrayBuffer(dataAt + height * rowBytes), view = new DataView(out)
  view.setUint16(0, 0x4949, true); view.setUint16(2, 42, true); view.setUint32(4, 8, true); view.setUint16(8, tags.length, true)
  tags.forEach(([tag, type, list], i) => {
    const at = 10 + 12 * i, size = type === DOUBLE ? 8 : type === LONG ? 4 : 2, target = list.length * size <= 4 ? at + 8 : external[tag]
    view.setUint16(at, tag, true); view.setUint16(at + 2, type, true); view.setUint32(at + 4, list.length, true)
    if (target !== at + 8) view.setUint32(at + 8, target, true)
    list.forEach((value, j) => type === DOUBLE ? view.setFloat64(target + j * size, value, true)
      : type === LONG ? view.setUint32(target + j * size, value, true) : view.setUint16(target + j * size, value, true))
  })
  new Float32Array(out, dataAt, width * height).set(Float32Array.from({length: width * height}, (_, i) => i))
  return new Uint8Array(out)
}

test('cancelled stale loads leave the readers that still need the tile and leak no rejection', async () => {
  const body = stripedTiff(40, 40)
  let delay = 0
  const ranges: string[] = []
  const fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range')!
    ranges.push(range)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, delay)
      init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason) }, {once: true})
    })
    const [start, end] = range.slice(6).split('-').map(Number), last = Math.min(end, body.length - 1)
    return new Response(body.slice(start, last + 1), {status: 206, headers: {'content-range': `bytes ${start}-${last}/${body.length}`}})
  }
  const unhandled: unknown[] = []
  const onUnhandled = (error: unknown) => { unhandled.push(error) }
  process.on('unhandledRejection', onUnhandled)
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  try {
    // 160-byte rows: shared aligned chunks at 512, exact reads at 128.
    for (const blockSize of [512, 128]) {
      const window = createReliefWindow({blockSize, layers: [{
        id: 'rows', source: 'Rows', datum: 'MSL', range: {fetch}, overviews: false,
        tiles: gridTiles(1, (west, south) => west === 0 && south === 0 ? 'https://rows.test/0_0.tif' : null),
      }]})
      await window.load([0, 0.975, 0.025, 1], 1, 1)  // warm handle, no pixel rows yet
      delay = 100
      // A stale level shares rows with a kept one; a second stale level starts after the first was cancelled.
      const first = new AbortController(), second = new AbortController()
      const outcome = (load: Promise<unknown>) => load.then(() => 'resolved', (error: Error) => error.name)
      const stale = outcome(window.load([0, 0.5, 1, 1], 40, 20, first.signal))
      const kept = window.load([0, 0, 1, 1], 40, 40)
      await sleep(10)
      first.abort()
      const next = outcome(window.load([0, 0.25, 1, 0.5], 40, 10, second.signal))
      await sleep(10)
      second.abort()
      expect(await stale).toBe('AbortError')
      expect(await next).toBe('AbortError')
      const result = await kept
      expect(result.failures).toEqual([])
      expect(result.missing).toBe(0)
      expect(Array.from(result.values)).toEqual(Array.from({length: 1600}, (_, i) => i))
      // Warm reads come from the shared range cache.
      delay = 0
      const before = ranges.length
      expect(Array.from((await window.load([0, 0, 1, 1], 40, 40)).values)).toEqual(Array.from(result.values))
      expect(ranges.length).toBe(before)
    }
    await sleep(50)
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
  expect(unhandled).toEqual([])
})

test('revealRangeHeaders shares one HEAD that a cancelled reader does not cancel', async () => {
  const body = Uint8Array.from({length: 100}, (_, i) => i)
  const {fetch, requests} = server({'https://hidden.test/b.bin': body}, {hideRange: true})
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const slowHead: typeof fetch = async (input, init) => {
    if (init?.method === 'HEAD') await gate
    return fetch(input, init)
  }
  const revealed = revealRangeHeaders(slowHead)
  const reader = (signal?: AbortSignal) => new HttpRangeReader('https://hidden.test/b.bin', {fetch: revealed, conditional: false}).read(10, 19, signal)
  const controller = new AbortController()
  const cancelled = reader(controller.signal).then(() => 'resolved', (error: Error) => error.name), kept = reader()
  await new Promise(resolve => setTimeout(resolve, 5))
  controller.abort()
  expect(await cancelled).toBe('AbortError')
  release()
  expect(Array.from((await kept).bytes)).toEqual(Array.from(body.slice(10, 20)))
  expect(requests.filter(request => request.startsWith('HEAD')).length).toBe(1)
})
