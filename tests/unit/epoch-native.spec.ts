// The epoch kernel (native/compute/epoch.rs) against the TypeScript reference (terrainCells, paintEpochCells,
// shadeTerrainCells): the same bytes for node registration, missing cells, the sea datum, connected sea across the
// date line, ice, blends of adjacent ages, poles and custom styles, with inputs left untouched.
import {beforeAll, describe, expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {decodeIceGrid, EPOCH_WASM_MIN_CELLS, loadEpochKernel, paintEpochCells, paintTerrainEpoch, terrainCells, type EpochPaintOptions} from '../../src/terrain/epochs'
import {decodeInt16Grid} from '../../src/terrain/grid'
import {hillshadeLight} from '../../src/terrain/hillshade'
import {epochKernelStats, runEpochKernel, setEpochKernelMemory} from '../../src/native/epoch'
import type {AtlasLevel} from '../../src/data/atlasLevel'
import {lcg} from '../fixtures/random'

const lon = (x: number, w: number) => -180 + (x + .5) * 360 / w
const lat = (y: number, h: number) => 90 - (y + .5) * 180 / h
const same = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) => {
  expect(a === undefined).toBe(b === undefined)
  if (!a || !b) return
  expect(a.length).toBe(b.length)
  let first = -1
  for (let i = 0; i < a.length; ++i) if (!Object.is(a[i], b[i])) {first = i; break}
  expect(first).toBe(-1)
}
function both(grid: Parameters<typeof paintEpochCells>[0], options: EpochPaintOptions) {
  const ts = paintEpochCells(grid, {...options, backend: 'ts'}), wasm = paintEpochCells(grid, {...options, backend: 'wasm'})
  same(wasm.pixels, ts.pixels)
  same(wasm.ocean, ts.ocean)
  expect(wasm.oceanCells).toBe(ts.oceanCells)
  return ts
}
/** A rough random relief on nodes, seam column equal to the first, one value per pole row. */
function relief(w: number, h: number, seed: number, scale = 4000, ice = false) {
  const r = lcg(seed), n = w * h, out = new Float32Array(ice ? 2 * n : n)
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
    const i = y * w + x
    out[i] = y === 0 || y === h - 1 ? (y ? -300 : 1200) : x === w - 1 ? out[y * w] :
      scale * Math.sin(x * .31 + y * .17) * Math.cos(y * .23) + (r() - .5) * scale * .3
    if (ice) out[n + i] = y === 0 || y === h - 1 ? 2500 : x === w - 1 ? out[n + y * w] : Math.max(0, (r() - .6) * 3000)
  }
  return out
}
const toI16 = (f: Float32Array) => Int16Array.from(f, v => Math.round(v))
/** The kernel's cells (0.41: terrainCells is TypeScript only; the kernel stays its reference). */
function kernelCells(a: Int16Array | Float32Array, b: Int16Array | Float32Array, mix: number, width: number, height: number, waterOffset: number) {
  const r = runEpochKernel({nodes: {a, b, width, height, mix, waterOffset}})
  return {width: r.width, height: r.height, elevations: r.elevations!, ice: r.ice}
}

describe('epoch kernel', () => {
  // 0.42: the kernel is imported on demand; 'wasm' paints with the reference until it is loaded.
  beforeAll(async () => {expect(await loadEpochKernel()).toBe(true)})

  test('cells: node registration, blends of adjacent ages, water offset and ice match terrainCells bit for bit', () => {
    for (const [w, h] of [[2, 2], [5, 3], [37, 19], [73, 37]]) {
      const a = relief(w, h, w), b = relief(w, h, w + 1), ia = toI16(a), ib = toI16(b)
      const ai = relief(w, h, 3 * w, 4000, true), bi = relief(w, h, 3 * w + 1, 4000, true)
      for (const [mix, offset] of [[0, 0], [1, 0], [.37, 12.5], [.5, -80.25]]) {
        for (const [x, y] of [[ia, ib], [a, b], [ai, bi], [ia, ia], [ai, ai]] as const) {
          const ts = terrainCells(x, y, mix, w, h, offset), wasm = kernelCells(x, y, mix, w, h, offset)
          expect([wasm.width, wasm.height]).toEqual([w - 1, h - 1])
          same(wasm.elevations, ts.elevations)
          same(wasm.ice, ts.ice)
        }
      }
    }
  })

  test('cells: negative and NaN ice keep Math.max semantics; mixed array types use the reference', () => {
    const w = 3, h = 2, n = w * h
    const nodes = Float32Array.from([0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, -1])
    same(kernelCells(nodes, nodes, 0, w, h, 0).ice, terrainCells(nodes, nodes, 0, w, h, 0).ice)
    expect(Object.is(terrainCells(nodes, nodes, 0, w, h, 0).ice![0], 0)).toBe(true)
    nodes[n] = NaN
    const nan = kernelCells(nodes, nodes, 0, w, h, 0)
    expect(nan.ice![0]).toBeNaN()
    same(nan.ice, terrainCells(nodes, nodes, 0, w, h, 0).ice)
    // Mixed array types, which the kernel does not take: the mean of the four corners of each, blended.
    const i16 = Int16Array.from([1, 2, 3, 4, 5, 6]), f32 = Float32Array.from([1, 2, 3, 4, 5, 6])
    same(terrainCells(i16, f32, .5, w, h, 0).elevations, [3, 4])
  })

  test('paint: sea datum, missing cells, basins, ice and seeds across the date line and poles', () => {
    const w = 24, h = 12, r = lcg(5)
    const elevations = new Float32Array(w * h), ice = new Float32Array(w * h)
    for (let i = 0; i < elevations.length; ++i) {
      elevations[i] = (r() - .55) * 3000
      ice[i] = r() < .15 ? r() * 2 : 0
    }
    elevations[3] = 0; elevations[4] = -0; ice[5] = 1; ice[6] = .999
    elevations[7] = NaN; elevations[30] = Infinity; elevations[31] = -Infinity
    const before = [elevations.slice(), ice.slice()]
    const options: EpochPaintOptions = {radiusM: 6371008.8, exaggeration: 8}
    const seeds = [[lon(0, w), lat(5, h)], [lon(w - 1, w), lat(5, h)], [179.9, 89.9], [-180, -90], [180, 0]] as const
    for (const withIce of [false, true]) {
      const grid = {width: w, height: h, elevations, ice: withIce ? ice : undefined}
      both(grid, options)
      const seeded = both(grid, {...options, oceanSeeds: seeds})
      // Missing cells stay transparent on both backends.
      for (const i of [7, 30, 31]) expect(Array.from(seeded.pixels.subarray(4 * i, 4 * i + 4))).toEqual([0, 0, 0, 0])
    }
    same(elevations, before[0])
    same(ice, before[1])
  })

  test('paint: the date line joins a sea that only crosses it, the poles stay rows of their own', () => {
    const w = 8, h = 4, elevations = new Float32Array(w * h).fill(50)
    for (const x of [0, 1, w - 2, w - 1]) elevations[w + x] = -100
    const grid = {width: w, height: h, elevations, ice: undefined}
    const painted = both(grid, {oceanSeeds: [[lon(1, w), lat(1, h)]]})
    expect(painted.oceanCells).toBe(4)
    expect(painted.ocean[w + w - 1]).toBe(1)
  })

  test('paint: custom palettes, basin, light, east-west slopes and radius are data, not compiled in', () => {
    const w = 36, h = 18, cells = new Float32Array(w * h), r = lcg(11)
    for (let i = 0; i < cells.length; ++i) cells[i] = (r() - .5) * 9000
    const grid = {width: w, height: h, elevations: cells, ice: undefined}
    both(grid, {})
    both(grid, {radiusM: 1737400, exaggeration: 3, basin: [250.7, 3.2, 300], hillshade: {light: hillshadeLight(315, 30, 1.4), clamp: [.2, 2], slope: 'east-west'},
      palettes: {land: [[-100, [10, 20, 30]], [0, [200, 100, 50]], [1200.5, [0, 255, 0]], [4000, [255, 255, 255]]], ocean: [[0, [0, 0, 255]]], ice: [[1, [255, 0, 0]]]}})
    both(grid, {hillshade: {light: [NaN, 0, 1], clamp: [.55, 1.2]}})
    both(grid, {hillshade: {light: [1, 1, 1], clamp: [NaN, 1.2]}})
    // An empty palette has no colour: the reference decides, on every backend.
    both(grid, {palettes: {land: []}})
    expect(() => paintEpochCells(grid, {radiusM: 0, backend: 'wasm'})).toThrow('positive radiusM')
    expect(() => paintEpochCells({...grid, ice: new Float32Array(3)}, {backend: 'wasm'})).toThrow('Invalid terrain cell count')
    expect(() => paintEpochCells(grid, {oceanSeeds: [[0, 91]], backend: 'wasm'})).toThrow('Invalid coordinate')
  })

  test('paintTerrainEpoch: the fused pass equals the reference for i16 and ice frames, with water offset and seeds', () => {
    for (const ice of [false, true]) {
      const w = 145, h = 73, f = relief(w, h, 21, 3000, ice), nodes = ice ? f : toI16(f)
      const level = {file: 'x', width: w, height: h, bytes: 0, sha256: ''} as AtlasLevel
      for (const waterOffset of [0, 37.5]) {
        const options: EpochPaintOptions = {waterOffset, radiusM: 6371008.8, exaggeration: 8, oceanSeeds: [[-30, 0], [150, 80]]}
        const grid = {frame: undefined as never, level, nodes}
        const ts = paintTerrainEpoch(grid, {...options, backend: 'ts'}), wasm = paintTerrainEpoch(grid, {...options, backend: 'wasm'})
        expect(Object.keys(wasm).sort()).toEqual(Object.keys(ts).sort())
        for (const key of ['elevations', 'ice', 'pixels', 'ocean'] as const) same(wasm[key], ts[key])
        expect([wasm.width, wasm.height, wasm.oceanCells]).toEqual([ts.width, ts.height, ts.oceanCells])
      }
    }
  })

  test('auto compiles the kernel only from the measured cold crossover, then keeps using it', () => {
    const previous = setEpochKernelMemory(0)
    setEpochKernelMemory(previous)
    expect(epochKernelStats().resident).toBe(false)
    const small = {width: 64, height: 32, elevations: new Float32Array(64 * 32), ice: undefined}, runs = epochKernelStats().runs
    paintEpochCells(small, {})
    expect(epochKernelStats().runs).toBe(runs)
    const w = 1024, h = Math.ceil(EPOCH_WASM_MIN_CELLS / w)
    paintEpochCells({width: w, height: h, elevations: new Float32Array(w * h), ice: undefined}, {})
    expect(epochKernelStats().runs).toBe(runs + 1)
    // Resident: no compile left to pay, and the kernel is faster at every size.
    paintEpochCells(small, {})
    expect(epochKernelStats().runs).toBe(runs + 2)
    paintEpochCells(small, {backend: 'ts'})
    expect(epochKernelStats().runs).toBe(runs + 2)
  })

  test('without WebAssembly auto runs the reference and gives the same bytes', () => {
    const w = 256, h = 160, grid = {width: w, height: h, elevations: relief(w, h, 8), ice: undefined}
    const expected = paintEpochCells(grid, {backend: 'wasm'}), previous = setEpochKernelMemory(0), saved = globalThis.WebAssembly
    try {
      // @ts-expect-error a realm without WebAssembly
      delete globalThis.WebAssembly
      const runs = epochKernelStats().runs, painted = paintEpochCells(grid, {})
      expect(epochKernelStats().runs).toBe(runs)
      same(painted.pixels, expected.pixels)
    } finally {globalThis.WebAssembly = saved; setEpochKernelMemory(previous)}
  })

  test('memory: slots are reused at one size; above the retained limit the instance is dropped', () => {
    const w = 360, h = 180, grid = {width: w, height: h, elevations: relief(w, h, 3), ice: undefined}
    const previous = setEpochKernelMemory(512 * 1024 * 1024)
    try {
      paintEpochCells(grid, {backend: 'wasm'})
      const bytes = epochKernelStats().memoryBytes
      for (let i = 0; i < 5; ++i) paintEpochCells(grid, {backend: 'wasm'})
      expect(epochKernelStats().memoryBytes).toBe(bytes)
      const released = epochKernelStats().released
      setEpochKernelMemory(0)
      expect(epochKernelStats().resident).toBe(false)
      both(grid, {})
      expect(epochKernelStats().resident).toBe(false)
      expect(epochKernelStats().released).toBe(released + 2)
    } finally {setEpochKernelMemory(previous)}
    expect(() => setEpochKernelMemory(-1)).toThrow()
    expect(() => runEpochKernel({})).toThrow('needs nodes or cells')
  })

  const root = 'public/packs/paleo/epochs/'
  test.skipIf(!existsSync(root + 'manifest.json'))('real PALEOMAP and PaleoMIST preview levels: every frame and adjacent-age blend, byte for byte', () => {
    const manifest = JSON.parse(readFileSync(root + 'manifest.json', 'utf8')) as {frames: {id: string; series: string; encoding: string; levels: AtlasLevel[]}[]}
    const load = (f: (typeof manifest.frames)[number]) => {
      const level = f.levels.reduce((a, b) => a.width < b.width ? a : b), data = gunzipSync(readFileSync(root + level.file))
      const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer
      return {level, nodes: f.encoding === 'i16' ? decodeInt16Grid(bytes, level.width, level.height) : decodeIceGrid(bytes, level.width, level.height)}
    }
    let compared = 0
    for (const series of ['scotese', 'paleomist']) {
      const frames = manifest.frames.filter(f => f.series === series)
      const seeds = series === 'paleomist' ? [[-30, 0], [-150, 0], [-110, -40], [80, -30], [0, -60], [-150, 80], [150, 80]] as const : undefined
      for (let k = 0; k < frames.length; ++k) {
        const {level, nodes} = load(frames[k]), copy = nodes.slice()
        const next = k + 1 < frames.length ? load(frames[k + 1]).nodes : nodes
        const ts = terrainCells(nodes, next, .4, level.width, level.height, 20), wasm = nodes.constructor === next.constructor ? kernelCells(nodes, next, .4, level.width, level.height, 20) : ts
        same(wasm.elevations, ts.elevations)
        same(wasm.ice, ts.ice)
        both(ts, {radiusM: 6371008.8, exaggeration: 8, oceanSeeds: seeds})
        same(nodes, copy)
        ++compared
      }
    }
    expect(compared).toBe(manifest.frames.length)
  })
})
