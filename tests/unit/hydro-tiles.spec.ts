import {expect, test} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {
  createHydroTiles, decodeHydroPlanes, fetchHydroManifest, HYDRO_NODATA, HYDRO_UNREACHED, HydroDataError, HydroHttpError, HydroManifestError,
  parseHydroManifest, type HydroSpillPlane, type HydroTilesOptions,
} from '../../src/data/hydroTiles'
import {ByteLimitError} from '../../src/data/stream'

// A 0.5-degree global grid in 90-cell tiles: 8 x 4 tiles, so tile seams fall at lon -135, -90, ... and lat 45, 0, -45.
const W = 720, H = 360, TS = 90, CPD = 2

function cellAt(x: number, y: number) {
  if (x === 5 && y === 5) return {h: HYDRO_NODATA, s: HYDRO_NODATA}
  const h = ((x * 7 + y * 13) % 2001) - 1000
  if (x === 6 && y === 5) return {h, s: HYDRO_UNREACHED}
  return {h, s: h + (x * 3 + y) % 50}
}

const bytes = (planes: Int16Array[]) => Buffer.from(Int16Array.from(planes.flatMap(plane => [...plane])).buffer)

function payload(plane: HydroSpillPlane, x0: number, y0: number, w: number, h: number, step = 1) {
  const heights = new Int16Array(w * h), spill = new Int16Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const {h: height, s} = cellAt(x0 + x * step, y0 + y * step)
    heights[y * w + x] = height
    spill[y * w + x] = plane === 'excess' && s !== HYDRO_NODATA && s !== HYDRO_UNREACHED ? s - height : s
  }
  return bytes([heights, spill])
}

function manifest(plane: HydroSpillPlane, extra: Record<string, unknown> = {}) {
  return {
    format: 'orbcraft-hydro-spill', formatVersion: 1, width: W, height: H, cellSizeArcSeconds: 1800, bounds: [-180, -90, 180, 90],
    rowOrder: 'north-to-south', columnOrder: 'west-to-east', tileSize: TS, columns: 8, rows: 4, tileTemplate: '{col}-{row}.bin.gz',
    encoding: {payload: `two consecutive planes of Int16 little-endian samples, heightM then ${plane === 'excess' ? 'spillExcessM' : 'spillM'}`,
      tilePayloadBytes: 4 * TS * TS, overviewPayloadBytes: 4 * 72 * 36},
    planes: {
      ...(plane === 'excess' ? {spillExcessM: {units: 'm', nodata: HYDRO_NODATA, unreached: HYDRO_UNREACHED}} : {}),
      heightM: {units: 'm', nodata: HYDRO_NODATA},
      spillM: {units: 'm', nodata: HYDRO_NODATA, unreached: HYDRO_UNREACHED},
    },
    overview: {path: 'overview.bin.gz', width: 72, height: 36, factor: 10},
    tilesPayloadSha256: plane, build: {spillPlane: plane}, ...extra,
  }
}

function files(plane: HydroSpillPlane) {
  const out: Record<string, Uint8Array> = {}
  for (let row = 0; row < 4; row++) for (let col = 0; col < 8; col++) out[`${col}-${row}.bin.gz`] = gzipSync(payload(plane, col * TS, row * TS, TS, TS))
  out['overview.bin.gz'] = gzipSync(payload(plane, 0, 0, 72, 36, 10))
  return out
}

interface Hooks {
  /** Called for every request before it is answered. */
  before?(path: string, init: RequestInit | undefined, call: number): Promise<Response | void> | Response | void
}

function server(plane: HydroSpillPlane, hooks: Hooks = {}, overrides: Record<string, Uint8Array> = {}) {
  const store = {...files(plane), ...overrides}
  const log: string[] = []
  const state = {active: 0, peak: 0}
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const path = url.replace('https://hydro.test/data/', '')
    log.push(path)
    state.active++
    state.peak = Math.max(state.peak, state.active)
    try {
      init?.signal?.throwIfAborted()
      const early = await hooks.before?.(path, init, log.filter(each => each === path).length)
      if (early) return early
      if (path === 'manifest.json') return new Response(JSON.stringify(manifest(plane)))
      const body = store[path]
      return body ? new Response(body as BodyInit) : new Response('missing', {status: 404})
    } finally { state.active-- }
  }) as typeof globalThis.fetch
  return {fetch, log, state}
}

const options = (plane: HydroSpillPlane, extra: Partial<HydroTilesOptions> = {}, hooks: Hooks = {}) => {
  const s = server(plane, hooks)
  return {s, hydro: createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: s.fetch, retryDelayMs: 0, ...extra})}
}

/** The source cells a window holds, rebuilt from the generator; `x0` may run past the antimeridian. */
function expected(x0: number, y0: number, width: number, height: number) {
  const heights = new Int16Array(width * height), spill = new Int16Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const {h, s} = cellAt((((x0 + x) % W) + W) % W, y0 + y)
    heights[y * width + x] = h
    spill[y * width + x] = s
  }
  return {heights, spill}
}

for (const plane of ['absolute', 'excess'] as const) {
  test(`${plane}: a window is the aligned cells plus one more on every side, as source metres`, async () => {
    const {hydro, s} = options(plane)
    const window = await hydro.window([10.2, 20.3, 11.9, 21.7])
    // lon 10.2..11.9 is columns 380.4..383.8 -> 380..384, plus one each side; lat 21.7..20.3 is rows 136.6..139.4.
    expect([window.width, window.height]).toEqual([6, 6])
    expect(window.bounds[0]).toBeCloseTo(9.5, 9)
    expect(window.bounds[1]).toBeCloseTo(19.5, 9)
    expect(window.bounds[2]).toBeCloseTo(12.5, 9)
    expect(window.bounds[3]).toBeCloseTo(22.5, 9)
    const want = expected(379, 135, 6, 6)
    expect(window.heights).toEqual(want.heights)
    expect(window.spill).toEqual(want.spill)
    expect(s.log.filter(path => path !== 'manifest.json')).toEqual(['4-1.bin.gz'])
    hydro.dispose()
  })

  test(`${plane}: windows join tiles across seams, the antimeridian and the poles`, async () => {
    const {hydro} = options(plane)
    // A seam at lon -135 and lat 0 puts a window on four tiles.
    const seam = await hydro.window([-136, -1, -134, 1])
    const seamWant = expected(Math.round((seam.bounds[0] + 180) * CPD), Math.round((90 - seam.bounds[3]) * CPD), seam.width, seam.height)
    expect(seam.heights).toEqual(seamWant.heights)
    expect(seam.spill).toEqual(seamWant.spill)

    // East of 180: columns 717..719 then 0..2. The edge stays inside [-180, 180) at the west and runs past 180 at the east.
    const dateline = await hydro.window([179, 0, 181, 2])
    expect(dateline.bounds[0]).toBeCloseTo(178.5, 9)
    expect(dateline.bounds[2]).toBeCloseTo(181.5, 9)
    expect(dateline.width).toBe(6)
    const datelineWant = expected(717, Math.round((90 - dateline.bounds[3]) * CPD), 6, dateline.height)
    expect(dateline.heights).toEqual(datelineWant.heights)
    expect(dateline.spill).toEqual(datelineWant.spill)

    // The same window written west of -180 or east of 360 is the same cells.
    const west = await hydro.window([-181, 0, -179, 2])
    expect(west.bounds[0]).toBeCloseTo(178.5, 9)
    expect(west.heights).toEqual(dateline.heights)
    const far = await hydro.window([539, 0, 541, 2])
    expect(far.bounds[0]).toBeCloseTo(178.5, 9)
    expect(far.spill).toEqual(dateline.spill)

    // Poles: no padding row beyond the pole, and a bound past 90 is clipped.
    const north = await hydro.window([-1, 88, 1, 91])
    expect(north.bounds[3]).toBe(90)
    expect(north.height).toBe(Math.round((90 - north.bounds[1]) * CPD))
    expect(north.heights).toEqual(expected(Math.round((north.bounds[0] + 180) * CPD), 0, north.width, north.height).heights)
    const south = await hydro.window([-1, -90, 1, -88])
    expect(south.bounds[1]).toBe(-90)
    expect(south.heights).toEqual(expected(Math.round((south.bounds[0] + 180) * CPD), Math.round((90 - south.bounds[3]) * CPD), south.width, south.height).heights)
    hydro.dispose()
  })
}

test('absolute and excess manifests give identical windows, with sentinels intact', async () => {
  const a = options('absolute').hydro, b = options('excess').hydro
  // Cell (5, 5) has no data and cell (6, 5) is unreached: lon -177.5.., lat 87.5.
  const [wa, wb] = await Promise.all([a.window([-178, 87, -175, 89]), b.window([-178, 87, -175, 89])])
  expect(wb.heights).toEqual(wa.heights)
  expect(wb.spill).toEqual(wa.spill)
  expect(wa.heights).toContain(HYDRO_NODATA)
  expect(wa.spill).toContain(HYDRO_UNREACHED)
  a.dispose(); b.dispose()
})

test('a window is its own copy: editing it never changes what the cache serves', async () => {
  const {hydro} = options('excess')
  const first = await hydro.window([10, 20, 11, 21])
  const copy = first.heights.slice()
  first.heights.fill(7)
  first.spill.fill(7)
  const second = await hydro.window([10, 20, 11, 21])
  expect(second.heights).toEqual(copy)
  hydro.dispose()
})

test('windows beyond the span, empty or malformed are refused; the default span is 28 degrees', async () => {
  const {hydro} = options('absolute')
  await expect(hydro.window([0, 0, 28.5, 10])).rejects.toThrow(RangeError)
  await expect(hydro.window([0, 0, 10, 29])).rejects.toThrow(RangeError)
  await expect(hydro.window([10, 0, 10, 5])).rejects.toThrow(RangeError)
  await expect(hydro.window([0, 5, 5, 5])).rejects.toThrow(RangeError)
  await expect(hydro.window([0, 0, Number.NaN, 5])).rejects.toThrow(RangeError)
  await expect(hydro.window([0, 91, 5, 92])).rejects.toThrow(RangeError)
  expect((await hydro.window([0, 0, 28, 28])).width).toBeGreaterThan(28 * CPD)
  expect(() => createHydroTiles({baseUrl: 'x', maxSpan: 181})).toThrow(RangeError)
  hydro.dispose()
})

test('a window needing four tiles keeps downloads within the concurrency limit and reuses the cache', async () => {
  const {hydro, s} = options('excess', {concurrency: 2}, {before: async () => { await Bun.sleep(5) }})
  const window = await hydro.window([-150, -14, -122, 14])
  expect(window.width).toBe(58)
  expect(s.state.peak).toBeLessThanOrEqual(2)
  const tiles = s.log.filter(path => path.endsWith('.bin.gz'))
  expect(new Set(tiles).size).toBe(tiles.length)
  expect(tiles.length).toBe(4)
  const again = await hydro.window([-140, -10, -130, 10])
  expect(again.width).toBeGreaterThan(0)
  expect(s.log.filter(path => path.endsWith('.bin.gz')).length).toBe(4)
  expect(hydro.diagnostics.cachedTiles).toBe(4)
  hydro.dispose()
})

test('concurrent windows join shared downloads and assemble at most maxWindows at a time', async () => {
  const {hydro, s} = options('absolute', {maxWindows: 1, maxWaitingWindows: 1}, {before: async () => { await Bun.sleep(5) }})
  const a = hydro.window([10, 10, 12, 12]), b = hydro.window([10.5, 10.5, 12, 12])
  await expect(hydro.window([10, 10, 11, 11])).rejects.toThrow('waiting')
  await Promise.all([a, b])
  expect(s.log.filter(path => path.endsWith('.bin.gz'))).toEqual(['4-1.bin.gz'])
  hydro.dispose()
})

test('the cache stays within its byte budget while a larger window still assembles', async () => {
  const tileBytes = 2 * 2 * TS * TS
  const {hydro} = options('excess', {cacheBytes: 2 * tileBytes + 10, concurrency: 1})
  const window = await hydro.window([-150, -14, -122, 14])
  const want = expected(Math.round((window.bounds[0] + 180) * CPD), Math.round((90 - window.bounds[3]) * CPD), window.width, window.height)
  expect(window.heights).toEqual(want.heights)
  expect(window.spill).toEqual(want.spill)
  expect(hydro.diagnostics.cachedTiles).toBe(2)
  expect(hydro.diagnostics.cachedBytes).toBeLessThanOrEqual(2 * tileBytes + 10)
  hydro.dispose()
})

test('a transient failure is retried; a missing tile is not; a failed window can be asked again', async () => {
  const flaky = options('absolute', {attempts: 3}, {before: (path, _init, call) => {
    if (path === '4-1.bin.gz' && call < 3) return new Response('busy', {status: call === 1 ? 503 : 429})
  }})
  const window = await flaky.hydro.window([10, 20, 11, 21])
  expect(window.width).toBe(4)
  expect(flaky.s.log.filter(path => path === '4-1.bin.gz').length).toBe(3)
  expect(flaky.hydro.diagnostics.retries).toBe(2)
  flaky.hydro.dispose()

  const missing = options('absolute', {attempts: 3}, {before: path => path === '4-1.bin.gz' ? new Response('no', {status: 404}) : undefined})
  await expect(missing.hydro.window([10, 20, 11, 21])).rejects.toBeInstanceOf(HydroHttpError)
  expect(missing.s.log.filter(path => path === '4-1.bin.gz').length).toBe(1)
  missing.hydro.dispose()

  let down = true
  const outage = options('excess', {attempts: 2}, {before: path => { if (down && path.endsWith('.bin.gz')) return new Response('off', {status: 500}) }})
  await expect(outage.hydro.window([10, 20, 11, 21])).rejects.toBeInstanceOf(HydroHttpError)
  expect(outage.hydro.diagnostics.cachedTiles).toBe(0)
  down = false
  expect((await outage.hydro.window([10, 20, 11, 21])).width).toBe(4)
  outage.hydro.dispose()
})

test('a damaged download is retried; a size that cannot be right is not', async () => {
  const good = gzipSync(payload('absolute', 4 * TS, TS, TS, TS))
  const damaged = options('absolute', {attempts: 2}, {before: (path, _init, call) => {
    if (path === '4-1.bin.gz' && call === 1) return new Response(good.subarray(0, 100))
  }})
  expect((await damaged.hydro.window([10, 20, 11, 21])).width).toBe(4)
  expect(damaged.s.log.filter(path => path === '4-1.bin.gz').length).toBe(2)
  damaged.hydro.dispose()

  // A bomb: the file inflates to far more than a tile's two planes.
  const bomb = server('absolute', {}, {'4-1.bin.gz': gzipSync(Buffer.alloc(50 * 4 * TS * TS))})
  const hydro = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: bomb.fetch, retryDelayMs: 0, attempts: 3})
  await expect(hydro.window([10, 20, 11, 21])).rejects.toBeInstanceOf(ByteLimitError)
  expect(bomb.log.filter(path => path === '4-1.bin.gz').length).toBe(1)
  hydro.dispose()

  // Too short once inflated; an oversized body is cut off before it is read.
  const short = server('absolute', {}, {'4-1.bin.gz': gzipSync(Buffer.alloc(100))})
  const brief = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: short.fetch, retryDelayMs: 0, attempts: 3})
  await expect(brief.window([10, 20, 11, 21])).rejects.toBeInstanceOf(HydroDataError)
  expect(short.log.filter(path => path === '4-1.bin.gz').length).toBe(1)
  brief.dispose()
  const huge = server('absolute', {before: path => path === '4-1.bin.gz' ? new Response(new Uint8Array(1), {headers: {'content-length': String(5 * 2 ** 20)}}) : undefined})
  const large = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: huge.fetch, retryDelayMs: 0})
  await expect(large.window([10, 20, 11, 21])).rejects.toBeInstanceOf(ByteLimitError)
  large.dispose()
})

test('tiles whose bytes contradict the manifest are refused rather than decoded wrongly', async () => {
  // Absolute bytes read as excess: negative "excess" on ocean cells.
  const wrong = server('absolute')
  const hydro = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: wrong.fetch, manifest: manifest('excess'), retryDelayMs: 0, attempts: 3})
  await expect(hydro.window([10, 20, 11, 21])).rejects.toBeInstanceOf(HydroDataError)
  expect(wrong.log.filter(path => path === '4-1.bin.gz').length).toBe(1)
  hydro.dispose()
  // Excess bytes read as absolute: levels below their heights.
  const other = server('excess')
  const reverse = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: other.fetch, manifest: manifest('absolute'), retryDelayMs: 0})
  await expect(reverse.window([10, 20, 11, 21])).rejects.toBeInstanceOf(HydroDataError)
  reverse.dispose()
})

test('aborting stops the downloads of a window, and a joined load survives one caller leaving', async () => {
  const signals: AbortSignal[] = []
  const {hydro, s} = options('absolute', {}, {before: (path, init) => {
    if (!path.endsWith('.bin.gz')) return
    signals.push(init!.signal!)
    return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true}))
  }})
  const controller = new AbortController()
  const pending = hydro.window([-150, -14, -122, 14], controller.signal)
  await Bun.sleep(20)
  expect(signals.length).toBeGreaterThan(0)
  controller.abort(new Error('superseded'))
  await expect(pending).rejects.toThrow('superseded')
  await Bun.sleep(5)
  expect(signals.every(signal => signal.aborted)).toBe(true)
  expect(s.state.active).toBe(0)
  expect(hydro.diagnostics.tilesInFlight).toBe(0)
  hydro.dispose()

  const gate = options('absolute', {}, {before: async path => { if (path.endsWith('.bin.gz')) await Bun.sleep(30) }})
  const quit = new AbortController()
  const one = gate.hydro.window([10, 20, 11, 21], quit.signal)
  const two = gate.hydro.window([10, 20, 11, 21])
  quit.abort(new Error('left'))
  await expect(one).rejects.toThrow('left')
  expect((await two).width).toBe(4)
  expect(gate.s.log.filter(path => path === '4-1.bin.gz').length).toBe(1)
  gate.hydro.dispose()
})

test('a download slower than its deadline fails the attempt and is retried', async () => {
  const slow = options('absolute', {attempts: 2, attemptTimeoutMs: 20}, {before: (path, init) => path.endsWith('.bin.gz')
    ? new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true})) : undefined})
  await expect(slow.hydro.window([10, 20, 11, 21])).rejects.toMatchObject({name: 'TimeoutError'})
  expect(slow.s.log.filter(path => path === '4-1.bin.gz').length).toBe(2)
  slow.hydro.dispose()
})

test('dispose aborts what is in flight, empties the caches and refuses further work', async () => {
  const {hydro, s} = options('excess', {}, {before: (path, init) => path.endsWith('.bin.gz')
    ? new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true})) : undefined})
  const pending = hydro.window([10, 20, 11, 21])
  await Bun.sleep(10)
  hydro.dispose()
  await expect(pending).rejects.toMatchObject({name: 'AbortError'})
  await expect(hydro.window([10, 20, 11, 21])).rejects.toMatchObject({name: 'AbortError'})
  await expect(hydro.overview()).rejects.toMatchObject({name: 'AbortError'})
  await expect(hydro.request(10, 20)).rejects.toMatchObject({name: 'AbortError'})
  expect(hydro.sample(10, 20)).toBeUndefined()
  expect(hydro.diagnostics.cachedTiles + hydro.diagnostics.tilesInFlight).toBe(0)
  expect(s.state.active).toBe(0)
  hydro.dispose()
})

test('the overview loads once, is exact for its cells and serves sample() before a tile is cached', async () => {
  const {hydro, s} = options('excess')
  expect(hydro.sample(10, 20)).toBeUndefined()
  const overview = await hydro.overview()
  expect(overview.bounds).toEqual([-180, -90, 180, 90])
  expect([overview.width, overview.height]).toEqual([72, 36])
  const want = payload('absolute', 0, 0, 72, 36, 10)
  expect(Buffer.from(overview.heights.buffer, overview.heights.byteOffset, overview.heights.byteLength).equals(want.subarray(0, 72 * 36 * 2))).toBe(true)
  await hydro.overview()
  expect(s.log.filter(path => path === 'overview.bin.gz').length).toBe(1)
  // lon 10, lat 20 lies in overview column (190 * 2) / 10 = 38, row (70 * 2) / 10 = 14.
  const coarse = hydro.sample(10, 20)!
  expect(coarse.arcSeconds).toBe(18000)
  expect(coarse.height).toBe(cellAt(380, 140).h)
  hydro.dispose()
})

test('request() loads the tile of a point; sample() then reads the exact cell, with unreached as Infinity', async () => {
  const {hydro, s} = options('excess')
  const found = await hydro.request(10.1, 20.1)
  const cell = cellAt(380, 139)
  expect(found).toEqual({height: cell.h, spill: cell.s, arcSeconds: 1800})
  expect(hydro.sample(10.1, 20.1)).toEqual(found)
  expect(s.log.filter(path => path.endsWith('.bin.gz'))).toEqual(['4-1.bin.gz'])
  expect(hydro.sample(10.1, 20.1)!.height).toBe(cell.h)
  // Cell (6, 5): unreached; cell (5, 5): no data.
  expect((await hydro.request(-177, 87.2))!.spill).toBe(Number.POSITIVE_INFINITY)
  expect(await hydro.request(-177.4, 87.2)).toBeUndefined()
  expect(hydro.sample(-177.4, 87.2)).toBeUndefined()
  expect(hydro.sample(Number.NaN, 0)).toBeUndefined()
  await expect(hydro.request(0, 91)).rejects.toThrow(RangeError)
  // The antimeridian and the poles belong to a cell, wherever the longitude is written.
  expect((await hydro.request(180, -90))!.height).toBe(cellAt(0, H - 1).h)
  expect((await hydro.request(-180, 90))!.height).toBe(cellAt(0, 0).h)
  expect((await hydro.request(540, 0))!.height).toBe(cellAt(0, 180).h)
  hydro.dispose()
})

test('the manifest may be given, loaded lazily, or fetched, and a failed load is tried again', async () => {
  const given = server('absolute')
  const a = createHydroTiles({baseUrl: 'https://hydro.test/data/', fetch: given.fetch, manifest: manifest('absolute')})
  await a.window([10, 20, 11, 21])
  expect(given.log).not.toContain('manifest.json')
  a.dispose()

  const fetched = server('absolute')
  const b = createHydroTiles({baseUrl: new URL('https://hydro.test/data/'), fetch: fetched.fetch})
  expect(b.grid).toBeUndefined()
  await b.window([10, 20, 11, 21])
  expect(b.grid?.spillPlane).toBe('absolute')
  expect(fetched.log[0]).toBe('manifest.json')
  b.dispose()

  let calls = 0
  const c = createHydroTiles({baseUrl: 'https://hydro.test/data', fetch: given.fetch, manifest: async () => { if (++calls === 1) throw new Error('offline'); return manifest('excess') }})
  await expect(c.ready()).rejects.toThrow('offline')
  expect((await c.ready()).spillPlane).toBe('excess')
  expect(calls).toBe(2)
  c.dispose()
})

test('parseHydroManifest finds the spill plane wherever the manifest names it and refuses contradictions', () => {
  expect(parseHydroManifest(manifest('absolute')).spillPlane).toBe('absolute')
  expect(parseHydroManifest(manifest('excess')).spillPlane).toBe('excess')
  // A subset of small fields is enough.
  const small = {format: 'orbcraft-hydro-spill', formatVersion: 1, width: W, height: H, bounds: [-180, -90, 180, 90], tileSize: TS, columns: 8, rows: 4,
    tileTemplate: '{col}-{row}.bin.gz', planes: {spillExcessM: {}}}
  expect(parseHydroManifest(small).spillPlane).toBe('excess')
  expect(parseHydroManifest({...small, planes: {spillM: {}}}).spillPlane).toBe('absolute')
  expect(() => parseHydroManifest({...small, planes: {}})).toThrow('does not say')
  expect(parseHydroManifest({...small, planes: {}, build: {spillPlane: 'excess'}}).spillPlane).toBe('excess')
  const grid = parseHydroManifest(manifest('absolute'))
  expect(grid).toMatchObject({width: W, height: H, arcSeconds: 1800, cellsPerDegree: CPD, tileSize: TS, tilePayloadBytes: 4 * TS * TS, nodata: HYDRO_NODATA, unreached: HYDRO_UNREACHED})
  expect(grid.tilePath(3, 2)).toBe('3-2.bin.gz')
  expect(grid.overview).toMatchObject({path: 'overview.bin.gz', factor: 10, arcSeconds: 18000, payloadBytes: 4 * 72 * 36})
  expect(parseHydroManifest(manifest('absolute')).fingerprint).not.toBe(parseHydroManifest(manifest('excess')).fingerprint)

  const bad = (patch: Record<string, unknown>) => () => parseHydroManifest({...manifest('absolute'), ...patch})
  expect(bad({build: {spillPlane: 'excess'}})).toThrow(HydroManifestError)
  expect(bad({planes: {spillExcessM: {}, heightM: {}, spillM: {}}})).toThrow('disagrees')
  expect(bad({build: {spillPlane: 'relative'}})).toThrow(HydroManifestError)
  expect(bad({format: 'other'})).toThrow(HydroManifestError)
  expect(bad({formatVersion: 2})).toThrow(HydroManifestError)
  expect(bad({height: 300})).toThrow(HydroManifestError)
  expect(bad({bounds: [-180, -90, 180, 80]})).toThrow(HydroManifestError)
  expect(bad({columns: 7})).toThrow(HydroManifestError)
  expect(bad({rowOrder: 'south-to-north'})).toThrow(HydroManifestError)
  expect(bad({tileTemplate: '../{col}-{row}.bin.gz'})).toThrow(HydroManifestError)
  expect(bad({tileTemplate: '/{col}-{row}.bin.gz'})).toThrow(HydroManifestError)
  expect(bad({tileTemplate: 'https://evil.test/{col}-{row}'})).toThrow(HydroManifestError)
  expect(bad({tileTemplate: 'tile.bin.gz'})).toThrow(HydroManifestError)
  expect(bad({encoding: {tilePayloadBytes: 1}})).toThrow(HydroManifestError)
  expect(bad({overview: {path: 'o.bin.gz', width: 70, height: 36, factor: 10}})).toThrow(HydroManifestError)
  expect(() => parseHydroManifest(null)).toThrow(HydroManifestError)
})

test('decodeHydroPlanes restores excess levels and rejects bytes that cannot be a tile', () => {
  const grid = {nodata: HYDRO_NODATA, unreached: HYDRO_UNREACHED}
  const heights = [-5000, 12, 100, HYDRO_NODATA, 7], levels = [-5000, 40, 100, HYDRO_NODATA, HYDRO_UNREACHED]
  const stored = bytes([Int16Array.from(heights), Int16Array.from(levels.map((level, i) => level === HYDRO_NODATA || level === HYDRO_UNREACHED ? level : level - heights[i]))])
  const decoded = decodeHydroPlanes(stored, 5, {...grid, spillPlane: 'excess'})
  expect([...decoded.heights]).toEqual(heights)
  expect([...decoded.spill]).toEqual(levels)
  const absolute = decodeHydroPlanes(bytes([Int16Array.from(heights), Int16Array.from(levels)]), 5, {...grid, spillPlane: 'absolute'})
  expect([...absolute.spill]).toEqual(levels)
  expect(() => decodeHydroPlanes(stored.subarray(1), 5, {...grid, spillPlane: 'excess'})).toThrow(HydroDataError)
  expect(() => decodeHydroPlanes(bytes([Int16Array.of(0), Int16Array.of(-1)]), 1, {...grid, spillPlane: 'excess'})).toThrow('negative')
  expect(() => decodeHydroPlanes(bytes([Int16Array.of(30000), Int16Array.of(3000)]), 1, {...grid, spillPlane: 'excess'})).toThrow('beyond Int16')
  expect(() => decodeHydroPlanes(bytes([Int16Array.of(10), Int16Array.of(9)]), 1, {...grid, spillPlane: 'absolute'})).toThrow('below its height')
  // A byte offset that is not two-byte aligned decodes the same.
  const padded = new Uint8Array(stored.length + 1)
  padded.set(stored, 1)
  expect([...decodeHydroPlanes(padded.subarray(1), 5, {...grid, spillPlane: 'excess'}).spill]).toEqual(levels)
})

test('fetchHydroManifest bounds the body and reports status and JSON failures', async () => {
  const json = (body: BodyInit, init?: ResponseInit) => (async () => new Response(body, init)) as unknown as typeof fetch
  expect(await fetchHydroManifest('m', {fetch: json('{"a":1}')})).toEqual({a: 1})
  await expect(fetchHydroManifest('m', {fetch: json('x', {status: 404})})).rejects.toBeInstanceOf(HydroHttpError)
  await expect(fetchHydroManifest('m', {fetch: json('not json')})).rejects.toBeInstanceOf(HydroManifestError)
  await expect(fetchHydroManifest('m', {fetch: json('{"a":1}'), maximumBytes: 3})).rejects.toBeInstanceOf(ByteLimitError)
})
