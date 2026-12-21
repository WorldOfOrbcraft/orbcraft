import {packAvailable} from './packAvailable'
const hasPack = packAvailable('paleo/epochs/manifest.json')
import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {gunzipSync, gzipSync} from 'node:zlib'
import type {AtlasLevel} from '../../src/data/atlasLevel'
import {IntegrityError} from '../../src/data/verified'
import {
  createEpochReader, decodeIceGrid, nearestTerrainEpoch, paintEpochCells, paintTerrainEpoch, terrainBracket, terrainCells,
  terrainWaterOffset, type TerrainEpoch,
} from '../../src/terrain/epochs'
import {globalCellIndex} from '../../src/terrain/spill'
import {lcg} from '../fixtures/random'

const BASE = 'https://epochs.test/'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

// --- Little-endian bodies built by hand, so no production decoder is used to make the expectations ---
function int16Body(values: readonly number[]) {
  const body = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => body.writeInt16LE(value, 2 * i))
  return body
}
function floatBody(values: readonly number[]) {
  const body = Buffer.alloc(values.length * 4)
  values.forEach((value, i) => body.writeFloatLE(value, 4 * i))
  return body
}
/** A level entry for a file whose stored bytes are `stored`; a gzip body also pins its decoded hash. */
function level(file: string, width: number, height: number, stored: Buffer, decoded?: Buffer): AtlasLevel {
  return {file, width, height, bytes: stored.length, sha256: sha(stored), ...(decoded ? {decodedSha256: sha(decoded)} : {})}
}
function frame(id: string, yearsBP: number, encoding: 'i16' | 'f32-ice', levels: AtlasLevel[], series = 'test'): TerrainEpoch {
  return {id, series, yearsBP, ageNote: 'test', credit: 'test', sourceUrl: 'https://example.test/', license: 'CC0-1.0', encoding, levels}
}

interface Hooks {
  (path: string, init: RequestInit | undefined, call: number): Promise<Response | void> | Response | void
}
function server(files: Record<string, Buffer>, hook?: Hooks) {
  const calls: string[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).slice(BASE.length)
    calls.push(path)
    init?.signal?.throwIfAborted()
    const early = await hook?.(path, init, calls.filter(each => each === path).length)
    if (early) return early
    const body = files[path]
    return body ? new Response(new Uint8Array(body)) : new Response('missing', {status: 404})
  }) as typeof globalThis.fetch
  return {fetch, calls}
}

// A 5 x 3 node grid (4 x 2 cells) and a 9 x 5 one (8 x 4 cells): width = 2 * height - 1 with both seam nodes kept.
const node5 = Array.from({length: 15}, (_, i) => i * 10 - 40)
const node9 = Array.from({length: 45}, (_, i) => i * 3 - 60)
const rawSmall = int16Body(node5)
const rawBig = int16Body(node9)
const gzBig = gzipSync(rawBig)
const ice5 = [...Array.from({length: 15}, (_, i) => i * 4 - 10), ...Array.from({length: 15}, (_, i) => (i % 5) * 2 - 1)]

function fixtures() {
  const files: Record<string, Buffer> = {'a-5.i16': rawSmall, 'a-9.i16.gz': gzBig, 'b-5.f32': floatBody(ice5), 'c-5.i16': int16Body(node5.map(v => v + 1))}
  const frames = [
    frame('a', 100, 'i16', [level('a-5.i16', 5, 3, rawSmall), level('a-9.i16.gz', 9, 5, gzBig, rawBig)]),
    frame('b', 200, 'f32-ice', [level('b-5.f32', 5, 3, files['b-5.f32'])]),
    frame('c', 300, 'i16', [level('c-5.i16', 5, 3, files['c-5.i16'])]),
  ]
  return {files, frames}
}
function reader(hook?: Hooks, maxBytes?: number, files = fixtures().files) {
  const s = server(files, hook)
  return {s, frames: fixtures().frames, reader: createEpochReader({version: 1, frames: fixtures().frames}, {baseUrl: BASE, fetch: s.fetch, maxBytes})}
}

describe('time bracket and water level', () => {
  const epochs = [0, 2500, 5000, 80000]
  test('inside the range it names both neighbours and the exact mix; epoch ages are exact', () => {
    expect(terrainBracket(1250, epochs)).toEqual([0, 2500, .5])
    expect(terrainBracket(3750, epochs)).toEqual([2500, 5000, .5])
    expect(terrainBracket(5000 + 75000 / 4, epochs)).toEqual([5000, 80000, .25])
    for (const age of epochs) expect(terrainBracket(age, epochs)).toEqual([age, age, 0])
  })
  test('outside the covered range, non-finite ages and empty lists have no bracket', () => {
    for (const age of [-0.001, -1, 80000.001, 1e9, NaN, Infinity, -Infinity]) expect(terrainBracket(age, epochs)).toBeNull()
    expect(terrainBracket(0, [])).toBeNull()
    expect(terrainBracket(7, [7])).toEqual([7, 7, 0])
    expect(terrainBracket(7.5, [7])).toBeNull()
  })
  test('a repeated epoch time does not produce a division by zero', () => {
    const bracket = terrainBracket(15, [0, 10, 10, 20])!
    expect(bracket).toEqual([10, 20, .5])
  })

  const curve = [[0, 0], [10, -20], [30, -60]] as const
  test('the water offset is the difference of linearly interpolated curve values, never an extrapolation', () => {
    expect(terrainWaterOffset(5, 0, curve)).toBeCloseTo(-10, 12)
    expect(terrainWaterOffset(20, 5, curve)).toBeCloseTo(-30, 12)
    expect(terrainWaterOffset(10, 30, curve)).toBeCloseTo(40, 12)
    expect(terrainWaterOffset(7, 7, curve)).toBe(0)
    expect(terrainWaterOffset(31, 0, curve)).toBeNull()
    expect(terrainWaterOffset(0, -1, curve)).toBeNull()
    expect(terrainWaterOffset(NaN, 0, curve)).toBeNull()
    expect(terrainWaterOffset(0, Infinity, curve)).toBeNull()
    expect(terrainWaterOffset(0, 0, [])).toBeNull()
  })
})

describe('nearest snapshot', () => {
  const frames = [
    frame('a0', 0, 'i16', [], 'a'), frame('a100', 100, 'i16', [], 'a'),
    frame('b40', 40, 'i16', [], 'b'), frame('b60', 60, 'i16', [], 'b'),
  ]
  test('stays within the requested series, even when another series is closer', () => {
    expect(nearestTerrainEpoch(frames, 'b', 55)?.id).toBe('b60')
    expect(nearestTerrainEpoch(frames, 'a', 55)?.id).toBe('a100')
    expect(nearestTerrainEpoch(frames, 'a', 45)?.id).toBe('a0')
  })
  test('never fills a gap outside the series coverage from another series', () => {
    expect(nearestTerrainEpoch(frames, 'b', 10)).toBeUndefined()
    expect(nearestTerrainEpoch(frames, 'b', 61)).toBeUndefined()
    expect(nearestTerrainEpoch(frames, 'missing', 50)).toBeUndefined()
    expect(nearestTerrainEpoch([], 'a', 50)).toBeUndefined()
  })
  test('ties choose the younger frame whatever the input order, and invalid ages find nothing', () => {
    expect(nearestTerrainEpoch(frames, 'b', 50)?.id).toBe('b40')
    expect(nearestTerrainEpoch([...frames].reverse(), 'b', 50)?.id).toBe('b40')
    expect(nearestTerrainEpoch(frames, 'a', 50)?.id).toBe('a0')
    for (const age of [-1, NaN, Infinity]) expect(nearestTerrainEpoch(frames, 'a', age)).toBeUndefined()
    expect(nearestTerrainEpoch(frames, 'a', 100)?.id).toBe('a100')
    expect(nearestTerrainEpoch(frames, 'a', 0)?.id).toBe('a0')
  })
})

describe('Float32 elevation + ice bytes', () => {
  test('decode two little-endian planes at the stated byte offsets', () => {
    const values = [1.5, -2.25, 3, 4, 5, 6, 7, 8, /* ice */ 0, 10.5, 20, 30, 40, 50, 60, 70]
    const bytes = new ArrayBuffer(values.length * 4), view = new DataView(bytes)
    values.forEach((value, i) => view.setFloat32(4 * i, value, true))
    const decoded = decodeIceGrid(bytes, 4, 2)
    expect(Array.from(decoded)).toEqual(values)
    expect(decoded).toBeInstanceOf(Float32Array)
  })
  test('rejects sizes that do not match, tiny grids and non-finite nodes', () => {
    expect(() => decodeIceGrid(new ArrayBuffer(8 * 6 - 4), 3, 2)).toThrow('dimensions mismatch')
    expect(() => decodeIceGrid(new ArrayBuffer(8 * 6 + 4), 3, 2)).toThrow('dimensions mismatch')
    expect(() => decodeIceGrid(new ArrayBuffer(8), 1, 1)).toThrow('dimensions mismatch')
    expect(() => decodeIceGrid(new ArrayBuffer(8 * 6), 3.5, 2)).toThrow('dimensions mismatch')
    for (const bad of [NaN, Infinity, -Infinity]) for (const plane of [0, 1]) {
      const bytes = new ArrayBuffer(8 * 6), view = new DataView(bytes)
      view.setFloat32(4 * (plane * 6 + 4), bad, true)
      expect(() => decodeIceGrid(bytes, 3, 2)).toThrow('Non-finite terrain node')
    }
  })
})

describe('node corners to cell centres', () => {
  // Node (x, y) holds 100 * y + x * x, a deliberately non-linear field, north row first.
  const W = 4, H = 3
  const f = (x: number, y: number) => 100 * y + x * x
  const nodes = Int16Array.from({length: W * H}, (_, i) => f(i % W, Math.floor(i / W)))

  test('a cell is the plain mean of its four corner nodes, row 0 being the northern cells', () => {
    const grid = terrainCells(nodes, nodes, 0, W, H)
    expect([grid.width, grid.height]).toEqual([3, 2])
    expect(grid.ice).toBeUndefined()
    for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++)
      expect(grid.elevations[y * 3 + x]).toBeCloseTo((f(x, y) + f(x + 1, y) + f(x, y + 1) + f(x + 1, y + 1)) / 4, 5)
    // The north-west cell by hand: (0 + 1 + 100 + 101) / 4.
    expect(grid.elevations[0]).toBe(50.5)
    // The south-east cell: (104 + 109 + 204 + 209) / 4.
    expect(grid.elevations[5]).toBe(156.5)
  })
  test('time interpolation blends the cell means, mix 0 and 1 give the endpoints and the water offset only lowers relative elevation', () => {
    const later = Int16Array.from(nodes, v => v + 100)
    const a = terrainCells(nodes, later, 0, W, H), b = terrainCells(nodes, later, 1, W, H), q = terrainCells(nodes, later, .25, W, H)
    for (let i = 0; i < 6; i++) {
      expect(b.elevations[i]).toBeCloseTo(a.elevations[i] + 100, 5)
      expect(q.elevations[i]).toBeCloseTo(a.elevations[i] + 25, 5)
    }
    const raised = terrainCells(nodes, nodes, 0, W, H, 12.5)
    for (let i = 0; i < 6; i++) expect(raised.elevations[i]).toBeCloseTo(a.elevations[i] - 12.5, 5)
    // A rise of the water equal to the cell height puts the cell exactly at sea level.
    expect(terrainCells(nodes, nodes, 0, W, H, 50.5).elevations[0]).toBe(0)
  })
  test('the elevation plane never changes with the ice plane and ice is a clamped second-plane mean', () => {
    const cells = 6
    const elevation = Float32Array.from({length: W * H}, (_, i) => f(i % W, Math.floor(i / W)))
    const iceNodes = Float32Array.from({length: W * H}, (_, i) => (i === 5 ? 10 : i === 6 ? 14 : i === 10 ? -40 : 0))
    const both = new Float32Array(2 * W * H)
    both.set(elevation); both.set(iceNodes, W * H)
    const grid = terrainCells(both, both, 0, W, H)
    expect(grid.ice).toBeInstanceOf(Float32Array)
    expect(grid.ice!.length).toBe(cells)
    for (let i = 0; i < cells; i++) {
      const x = i % 3, y = Math.floor(i / 3), at = (xx: number, yy: number) => iceNodes[yy * W + xx]
      expect(grid.ice![i]).toBeCloseTo(Math.max(0, (at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1)) / 4), 6)
      expect(grid.elevations[i]).toBeCloseTo((f(x, y) + f(x + 1, y) + f(x, y + 1) + f(x + 1, y + 1)) / 4, 4)
    }
    // Node 10 is (x 2, y 2): it only touches cell (1, 1), where the mean is -10 and clamps to no ice.
    expect(grid.ice![4]).toBe(0)
    expect(grid.ice![0]).toBeCloseTo(2.5, 6)
    // Blending a and b blends the ice planes too.
    const doubled = both.slice(); for (let i = W * H; i < doubled.length; i++) doubled[i] *= 2
    expect(terrainCells(both, doubled, .5, W, H).ice![0]).toBeCloseTo(3.75, 6)
  })
  test('does not modify the input nodes or return views of them, and a === b with no mix is a pure copy', () => {
    const copy = nodes.slice()
    const grid = terrainCells(nodes, nodes, 0, W, H, 3)
    expect(nodes).toEqual(copy)
    expect(grid.elevations.buffer).not.toBe(nodes.buffer)
    grid.elevations.fill(0)
    expect(nodes).toEqual(copy)
  })
  test('rejects impossible grids, plane counts, mixes and offsets', () => {
    expect(() => terrainCells(nodes, nodes, 0, 1, 12)).toThrow('Invalid epoch grid')
    expect(() => terrainCells(nodes, nodes, 0, 12, 1)).toThrow('Invalid epoch grid')
    expect(() => terrainCells(nodes, nodes, 0, W, H + 1)).toThrow('Invalid epoch grid')
    expect(() => terrainCells(nodes, nodes.slice(1), 0, W, H)).toThrow('Invalid epoch grid')
    expect(() => terrainCells(nodes, new Float32Array(2 * W * H), 0, W, H)).toThrow('Invalid epoch grid')
    for (const mix of [-0.001, 1.001, NaN, Infinity]) expect(() => terrainCells(nodes, nodes, mix, W, H)).toThrow('Invalid epoch grid')
    for (const offset of [NaN, Infinity]) expect(() => terrainCells(nodes, nodes, 0, W, H, offset)).toThrow('Invalid epoch grid')
    expect(() => terrainCells(nodes, nodes, 0, 2.5, H)).toThrow('Invalid epoch grid')
  })
})

describe('painting cells', () => {
  // One primary channel per class, so the class is read off the pixel whatever the hillshade factor is.
  const palettes = {land: [[0, [0, 100, 0]]], ocean: [[0, [0, 0, 100]]], ice: [[0, [100, 0, 0]]]} as const
  const options = {palettes: palettes as never, basin: [100, 100, 0] as [number, number, number], radiusM: 6371e3}
  type Kind = 'transparent' | 'land' | 'ocean' | 'ice' | 'basin'
  function kind(pixels: Uint8Array, i: number): Kind {
    const [r, g, b, a] = pixels.subarray(4 * i, 4 * i + 4)
    if (!a) return 'transparent'
    if (b && !r && !g) return 'ocean'
    if (g && !r && !b) return 'land'
    if (r && !g && !b) return 'ice'
    if (r && g && !b) return 'basin'
    throw new Error(`unclassified pixel ${[r, g, b, a]}`)
  }
  const lon = (col: number, width: number) => -180 + (col + .5) * 360 / width
  const lat = (row: number, height: number) => 90 - (row + .5) * 180 / height

  function independentOcean(w: number, h: number, open: (i: number) => boolean, seeds: number[]) {
    const mask = new Uint8Array(w * h), stack = seeds.filter(open)
    for (const s of stack) mask[s] = 1
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w
      for (const [nx, ny] of [[(x + w - 1) % w, y], [(x + 1) % w, y], [x, y - 1], [x, y + 1]]) {
        if (ny < 0 || ny >= h) continue
        const j = ny * w + nx
        if (!mask[j] && open(j)) { mask[j] = 1; stack.push(j) }
      }
    }
    return mask
  }

  test('open sea needs negative terrain and less than 1 m of ice; without seeds every such cell is sea', () => {
    const w = 4, h = 3
    const elevations = Float32Array.from([
      -5, -5, 10, -0.5,
      10, -5, 0, -5,
      -5, 3, 0.25, -5,
    ])
    const ice = Float32Array.from([
      0, 0.99, 0, 0,
      5, 1, 0, 40,
      0, 0, 0, 0,
    ])
    const before = {elevations: elevations.slice(), ice: ice.slice()}
    const painted = paintEpochCells({width: w, height: h, elevations, ice}, options)
    const want = elevations.map((e, i) => e < 0 && ice[i] < 1 ? 1 : 0)
    expect(Array.from(painted.ocean)).toEqual(Array.from(want))
    expect(painted.oceanCells).toBe(want.reduce((n, v) => n + v, 0))
    // Thin ice (0.99 m) is still water; 1 m of ice over a negative cell is ice, not water.
    expect(painted.ocean[1]).toBe(1)
    expect(painted.ocean[5]).toBe(0)
    expect(kind(painted.pixels, 5)).toBe('ice')
    expect(kind(painted.pixels, 4)).toBe('ice')
    expect(kind(painted.pixels, 7)).toBe('ice')
    expect(kind(painted.pixels, 0)).toBe('ocean')
    expect(kind(painted.pixels, 2)).toBe('land')
    // Zero elevation is land, as is anything above.
    expect(kind(painted.pixels, 6)).toBe('land')
    expect(kind(painted.pixels, 10)).toBe('land')
    // Inputs are only read.
    expect(elevations).toEqual(before.elevations)
    expect(ice).toEqual(before.ice)
    expect(painted.pixels).toHaveLength(w * h * 4)
  })

  test('with seeds only connected sea is sea; the rest of the negative relief is a dry basin', () => {
    const w = 6, h = 3
    const elevations = Float32Array.from([
      -9, -9, 5, -9, -9, 5,
      5, 5, 5, 5, -9, 5,
      -9, -9, 5, 5, 5, 5,
    ])
    const grid = {width: w, height: h, elevations, ice: undefined}
    const seeded = paintEpochCells(grid, {...options, oceanSeeds: [[lon(0, w), lat(0, h)]]})
    // Columns 0-1 of row 0 are the seeded sea. Columns 3-4 would only join them across the antimeridian,
    // which is blocked by the land in column 5 (and by column 2), so they are dry basin.
    expect(Array.from(seeded.ocean)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(seeded.oceanCells).toBe(2)
    expect(kind(seeded.pixels, 3)).toBe('basin')
    expect(kind(seeded.pixels, 12)).toBe('basin')
    expect(kind(seeded.pixels, 0)).toBe('ocean')
  })

  test('sea joins across the antimeridian, east and west columns being neighbours', () => {
    const w = 6, h = 2
    const elevations = Float32Array.from([
      -9, 5, 5, 5, -8, -7,
      5, 5, 5, 5, 5, 5,
    ])
    const grid = {width: w, height: h, elevations}
    for (const seed of [[lon(0, w), lat(0, h)], [lon(5, w), lat(0, h)], [180, lat(0, h)], [-180, lat(0, h)]] as const) {
      const painted = paintEpochCells(grid as never, {...options, oceanSeeds: [seed]})
      expect(Array.from(painted.ocean.slice(0, w))).toEqual([1, 0, 0, 0, 1, 1])
      expect(painted.oceanCells).toBe(3)
    }
    // Not joined across the poles.
    const poles = paintEpochCells({width: 2, height: 2, elevations: Float32Array.from([-1, 4, 4, -1])} as never, {...options, oceanSeeds: [[-90, 45]]})
    expect(Array.from(poles.ocean)).toEqual([1, 0, 0, 0])
  })

  test('matches an independent flood fill on random grids with ice, wrapped columns and several seeds', () => {
    const random = lcg(1217)
    for (let trial = 0; trial < 30; trial++) {
      const w = 5 + trial % 7, h = 3 + trial % 5
      const elevations = Float32Array.from({length: w * h}, () => Math.round(random() * 20 - 12))
      const ice = Float32Array.from({length: w * h}, () => random() < .2 ? random() * 3 : 0)
      const open = (i: number) => elevations[i] < 0 && ice[i] < 1
      const cells = [Math.floor(random() * w * h), Math.floor(random() * w * h)]
      const seeds = cells.map(i => [lon(i % w, w), lat(Math.floor(i / w), h)] as [number, number])
      const painted = paintEpochCells({width: w, height: h, elevations, ice}, {...options, oceanSeeds: seeds})
      const want = independentOcean(w, h, open, cells)
      expect(Array.from(painted.ocean)).toEqual(Array.from(want))
      expect(painted.oceanCells).toBe(want.reduce((n, v) => n + v, 0))
      for (let i = 0; i < w * h; i++) expect(kind(painted.pixels, i)).toBe(
        ice[i] >= 1 ? 'ice' : want[i] ? 'ocean' : elevations[i] < 0 ? 'basin' : 'land')
    }
  })

  test('no-data nodes are transparent, never water and never block the other cells; seeds need real coordinates', () => {
    const w = 3, h = 2
    const elevations = Float32Array.from([-4, NaN, -4, 6, 6, 6])
    const painted = paintEpochCells({width: w, height: h, elevations} as never, options)
    expect(Array.from(painted.ocean)).toEqual([1, 0, 1, 0, 0, 0])
    expect(Array.from(painted.pixels.subarray(4, 8))).toEqual([0, 0, 0, 0])
    expect(() => paintEpochCells({width: w, height: h, elevations} as never, {...options, oceanSeeds: [[0, 91]]})).toThrow('Invalid coordinate')
    expect(() => paintEpochCells({width: w, height: h, elevations} as never, {...options, oceanSeeds: [[NaN, 0]]})).toThrow('Invalid coordinate')
    expect(() => paintEpochCells({width: w, height: h, elevations, ice: new Float32Array(2)} as never, options)).toThrow('Invalid terrain cell count')
  })

  test('slope exaggeration only changes the shading, never the cell values', () => {
    const w = 4, h = 4
    const elevations = Float32Array.from({length: w * h}, (_, i) => 2000 + (i % w) * 3000 + Math.floor(i / w) * 1000)
    const grid = {width: w, height: h, elevations}
    const before = elevations.slice()
    const flat = paintEpochCells(grid as never, {...options, radiusM: 1e4})
    const steep = paintEpochCells(grid as never, {...options, radiusM: 1e4, exaggeration: 6})
    expect(elevations).toEqual(before)
    expect(Array.from(steep.pixels)).not.toEqual(Array.from(flat.pixels))
    expect(Array.from(steep.ocean)).toEqual(Array.from(flat.ocean))
  })

  test('a water rise turns exactly the cells below it into sea, from the node grid', () => {
    // Nodes 10 * index - 40 on a 5 x 3 grid: the cell whose top-left node is `i` has mean 10 * (i + 3) - 40,
    // so the 4 x 2 cell means are -10, 0, 10, 20 (north row) and 40, 50, 60, 70 (south row).
    const level: AtlasLevel = {file: 'x', width: 5, height: 3, bytes: 1, sha256: '0'.repeat(64)}
    const nodes = Int16Array.from(node5)
    const grid = {frame: undefined as never, level, nodes}
    const sea = (waterOffset: number) => Array.from(paintTerrainEpoch(grid, {waterOffset}).ocean)
    expect(paintTerrainEpoch(grid).elevations).toEqual(Float32Array.from([-10, 0, 10, 20, 40, 50, 60, 70]))
    expect(sea(0)).toEqual([1, 0, 0, 0, 0, 0, 0, 0])
    // A cell exactly at the water surface is land; anything below is sea.
    expect(sea(10)).toEqual([1, 1, 0, 0, 0, 0, 0, 0])
    expect(sea(10.5)).toEqual([1, 1, 1, 0, 0, 0, 0, 0])
    expect(sea(-10)).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
    expect(sea(1000)).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
    expect(paintTerrainEpoch(grid, {waterOffset: 10.5}).oceanCells).toBe(3)
    expect(Array.from(nodes)).toEqual(node5)
  })
})

describe('reader', () => {
  test('rejects manifests whose frames cannot be trusted', () => {
    const good = fixtures().frames
    const options = {baseUrl: BASE}
    expect(() => createEpochReader({version: 2, frames: good}, options)).toThrow('Unsupported epoch manifest')
    expect(() => createEpochReader({version: 1, frames: {} as never}, options)).toThrow('Unsupported epoch manifest')
    const bad = (patch: Partial<TerrainEpoch>) => () => createEpochReader({version: 1, frames: [{...good[0], ...patch}]}, options)
    expect(bad({id: ''})).toThrow('Invalid terrain epoch')
    expect(bad({series: ''})).toThrow('Invalid terrain epoch')
    expect(bad({yearsBP: -1})).toThrow('Invalid terrain epoch')
    expect(bad({yearsBP: NaN})).toThrow('Invalid terrain epoch')
    expect(bad({encoding: 'f64' as never})).toThrow('Invalid terrain epoch')
    expect(bad({levels: []})).toThrow('Invalid terrain epoch')
    expect(() => createEpochReader({version: 1, frames: [good[0], {...good[1], id: 'a'}]}, options)).toThrow('Invalid terrain epoch')
    // Level geometry: node grids need width = 2 * height - 1, safe paths and real digests.
    expect(bad({levels: [{...good[0].levels[0], width: 6}]})).toThrow('Invalid global atlas level')
    expect(bad({levels: [{...good[0].levels[0], file: '../escape'}]})).toThrow('Invalid global atlas level')
    expect(bad({levels: [{...good[0].levels[0], sha256: 'ABC'}]})).toThrow('Invalid global atlas level')
    expect(bad({levels: [{...good[0].levels[0], bytes: 0}]})).toThrow('Invalid global atlas level')
    expect(bad({levels: [{...good[0].levels[0], decodedSha256: 'nope'}]})).toThrow('Invalid global atlas level')
    // Cell-registered widths (2 * height) are not accepted for node snapshots.
    expect(bad({levels: [{...good[0].levels[0], width: 6}]})).toThrow()
    expect(createEpochReader({version: 1, frames: good}, options).frame('b')).toBe(good[1])
    expect(createEpochReader({version: 1, frames: good}, options).frame('zzz')).toBeUndefined()
  })

  test('decodes both encodings with the stored values and chooses the smallest sufficient level', async () => {
    const {reader: r, s} = reader()
    const small = await r.load('a', 5)
    expect(small.level.width).toBe(5)
    expect(small.nodes).toBeInstanceOf(Int16Array)
    expect(Array.from(small.nodes)).toEqual(node5)
    expect(small.frame.id).toBe('a')
    // Any width up to the smallest level gets it; a wider target steps up; the default is the finest.
    expect((await r.load('a', 1)).level.width).toBe(5)
    expect((await r.load('a', 6)).level.width).toBe(9)
    const fine = await r.load('a')
    expect(Array.from(fine.nodes)).toEqual(node9)
    expect(fine.nodes).toBeInstanceOf(Int16Array)
    const ice = await r.load('b')
    expect(ice.nodes).toBeInstanceOf(Float32Array)
    expect(Array.from(ice.nodes)).toEqual(ice5)
    // Gzip stored and decoded hashes both applied: the gzip body was fetched once.
    expect(s.calls.filter(path => path === 'a-9.i16.gz')).toHaveLength(1)
    r.dispose()
  })

  test('caches by frame and level content, not by request, and counts hits', async () => {
    const {reader: r, s} = reader()
    const first = await r.load('a', 5), second = await r.load('a', 3)
    expect(second).toBe(first)
    await r.load('c', 5)
    expect(s.calls).toEqual(['a-5.i16', 'c-5.i16'])
    expect(r.stats.entries).toBe(2)
    expect(r.stats.hits).toBeGreaterThanOrEqual(1)
    expect(r.stats.bytes).toBe(first.nodes.byteLength * 2)
    r.dispose()
  })

  test('evicts under the byte budget and refetches the evicted frame', async () => {
    const {reader: r, s} = reader(undefined, 45)
    await r.load('a', 5)
    await r.load('c', 5)
    expect(r.stats.entries).toBe(1)
    expect(r.stats.evictions).toBe(1)
    await r.load('a', 5)
    expect(s.calls).toEqual(['a-5.i16', 'c-5.i16', 'a-5.i16'])
    r.dispose()
  })

  test('unknown frames and impossible target widths fail clearly', async () => {
    const {reader: r} = reader()
    await expect(r.load('nope')).rejects.toThrow('Missing terrain epoch or level')
    await expect(r.load('a', 0)).rejects.toThrow('Missing terrain epoch or level')
    await expect(r.load('a', NaN)).rejects.toThrow('Missing terrain epoch or level')
    r.dispose()
  })

  test('a failed or corrupt download is reported and is never cached', async () => {
    const files = fixtures().files
    let broken = true
    const {reader: r, s} = reader((path, _init, call) => {
      if (path === 'a-5.i16' && broken && call === 1) return new Response('boom', {status: 500})
      if (path === 'c-5.i16' && broken) { const bytes = new Uint8Array(files['c-5.i16']); bytes[3] ^= 1; return new Response(bytes) }
    })
    await expect(r.load('a', 5)).rejects.toThrow('500')
    const good = await r.load('a', 5)
    expect(Array.from(good.nodes)).toEqual(node5)
    await expect(r.load('c', 5)).rejects.toBeInstanceOf(IntegrityError)
    broken = false
    expect(Array.from((await r.load('c', 5)).nodes)).toEqual(node5.map(v => v + 1))
    expect(s.calls.filter(path => path === 'c-5.i16')).toHaveLength(2)
    r.dispose()
  })

  test('a body of the wrong size is rejected even when its digest is the pinned one', async () => {
    const files = fixtures().files
    const trimmed = int16Body(node5.slice(0, 14))
    const frames = [frame('t', 1, 'i16', [level('t.i16', 5, 3, trimmed)])]
    const s = server({...files, 't.i16': trimmed})
    const r = createEpochReader({version: 1, frames}, {baseUrl: BASE, fetch: s.fetch})
    await expect(r.load('t')).rejects.toThrow()
    // A gzip file that inflates to a different length than its level promises.
    const short = int16Body(node9.slice(0, 44)), gz = gzipSync(short)
    const frames2 = [frame('g', 1, 'i16', [level('g.i16.gz', 9, 5, gz, short)])]
    const r2 = createEpochReader({version: 1, frames: frames2}, {baseUrl: BASE, fetch: server({'g.i16.gz': gz}).fetch})
    await expect(r2.load('g')).rejects.toThrow()
  })

  test('gzip with a wrong decoded hash is rejected', async () => {
    const wrong: AtlasLevel = {...fixtures().frames[0].levels[1], decodedSha256: '0'.repeat(64)}
    const r = createEpochReader({version: 1, frames: [frame('a', 1, 'i16', [wrong])]}, {baseUrl: BASE, fetch: server(fixtures().files).fetch})
    await expect(r.load('a')).rejects.toBeInstanceOf(IntegrityError)
  })

  test('an aborted caller rejects and aborts the download once nobody is left; the next load is clean', async () => {
    const signals: AbortSignal[] = []
    let hold = true
    const {reader: r} = reader((path, init) => {
      if (path === 'a-5.i16' && hold) {
        signals.push(init!.signal!)
        return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true}))
      }
    })
    const controller = new AbortController()
    const pending = r.load('a', 5, controller.signal)
    await Bun.sleep(0)
    controller.abort()
    await expect(pending).rejects.toBeDefined()
    expect(signals).toHaveLength(1)
    expect(signals[0].aborted).toBe(true)
    expect(r.stats.entries).toBe(0)
    hold = false
    expect(Array.from((await r.load('a', 5)).nodes)).toEqual(node5)
    r.dispose()
  })

  test('callers joining one download share it; the download survives while one of them still waits', async () => {
    let release!: (response: Response) => void
    const gate = new Promise<Response>(resolve => { release = resolve })
    const signals: AbortSignal[] = []
    const {reader: r, s} = reader((path, init) => { if (path === 'a-5.i16') { signals.push(init!.signal!); return gate } })
    const first = new AbortController()
    const a = r.load('a', 5, first.signal), b = r.load('a', 5)
    await Bun.sleep(0)
    first.abort()
    await expect(a).rejects.toBeDefined()
    expect(signals[0].aborted).toBe(false)
    release(new Response(new Uint8Array(rawSmall)))
    const grid = await b
    expect(Array.from(grid.nodes)).toEqual(node5)
    expect(s.calls.filter(path => path === 'a-5.i16')).toHaveLength(1)
    expect(r.stats.joins).toBe(1)
    r.dispose()
  })

  test('dispose aborts running downloads, empties the cache and refuses further loads', async () => {
    const signals: AbortSignal[] = []
    const {reader: r} = reader((path, init) => {
      if (path === 'c-5.i16') {
        signals.push(init!.signal!)
        return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), {once: true}))
      }
    })
    await r.load('a', 5)
    const running = r.load('c', 5)
    await Bun.sleep(0)
    r.dispose()
    // A download that dispose forgot to abort would stay pending forever; fail instead of hanging the suite.
    expect(await Promise.race([running.then(() => 'resolved', () => 'rejected'), Bun.sleep(1000).then(() => 'still pending')])).toBe('rejected')
    expect(signals[0].aborted).toBe(true)
    expect(r.stats.entries).toBe(0)
    await expect(r.load('a', 5)).rejects.toThrow('disposed')
  })

  test('loaded grids feed the cell and paint functions without being rewritten', async () => {
    const {reader: r} = reader()
    const loaded = await r.load('a', 5)
    const before = loaded.nodes.slice()
    const painted = paintTerrainEpoch(loaded, {waterOffset: 100})
    expect(loaded.nodes).toEqual(before)
    expect([painted.width, painted.height]).toEqual([4, 2])
    // Cell (0, 0) is the mean of nodes 0, 1, 5, 6 (values -40, -30, 10, 20) = -10.
    expect(painted.elevations[0]).toBe(-10 - 100)
    r.dispose()
  })
})

// --- Published data: the smallest level of every frame is checked, independently of the library code ---
const epochRoot = resolve(import.meta.dir, '../../public/packs/paleo/epochs')
describe.skipIf(!hasPack)('published epoch pack', () => {
  if (!hasPack) return test.skip('requires the published dataset', () => {})
  const manifest = JSON.parse(readFileSync(resolve(epochRoot, 'manifest.json'), 'utf8')) as {version: number; frames: TerrainEpoch[]}
  const smallest = (f: TerrainEpoch) => f.levels.reduce((a, b) => (b.width < a.width ? b : a))
  const fileFetch = ((input: RequestInfo | URL) => {
    const path = resolve(epochRoot, String(input).slice(BASE.length))
    return Promise.resolve(existsSync(path) ? new Response(new Uint8Array(readFileSync(path))) : new Response('missing', {status: 404}))
  }) as typeof globalThis.fetch

  test('the manifest passes the reader checks, series ages ascend and every snapshot has a stored hash', () => {
    const r = createEpochReader(manifest, {baseUrl: BASE, fetch: fileFetch})
    expect(manifest.frames.length).toBeGreaterThan(100)
    for (const series of new Set(manifest.frames.map(f => f.series))) {
      const ages = manifest.frames.filter(f => f.series === series).map(f => f.yearsBP)
      expect(ages).toEqual([...ages].sort((a, b) => a - b))
      expect(new Set(ages).size).toBe(ages.length)
    }
    for (const f of manifest.frames) {
      expect(r.frame(f.id)).toBe(f)
      expect(f.credit.length).toBeGreaterThan(10)
      expect(f.license).toBeTruthy()
      expect(f.sourceUrl).toMatch(/^https:\/\//)
    }
  })

  test('every smallest level matches its pinned size and hash on disk and decodes to its grid size', () => {
    for (const f of manifest.frames) {
      const l = smallest(f), stored = readFileSync(resolve(epochRoot, l.file))
      expect(stored.length).toBe(l.bytes)
      expect(sha(stored)).toBe(l.sha256)
      expect(gunzipSync(stored).length).toBe(l.width * l.height * (f.encoding === 'i16' ? 2 : 8))
    }
  })

  test('the reader returns exactly the decoded file for a Scotese and a PaleoMIST frame', async () => {
    const r = createEpochReader(manifest, {baseUrl: BASE, fetch: fileFetch})
    const scotese = manifest.frames.find(f => f.id === 'scotese-0')!, ice = manifest.frames.find(f => f.id === 'paleomist-0')!
    const a = await r.load(scotese.id, 1), b = await r.load(ice.id, 1)
    const rawA = gunzipSync(readFileSync(resolve(epochRoot, smallest(scotese).file))), rawB = gunzipSync(readFileSync(resolve(epochRoot, smallest(ice).file)))
    const viewA = new DataView(rawA.buffer, rawA.byteOffset, rawA.byteLength), viewB = new DataView(rawB.buffer, rawB.byteOffset, rawB.byteLength)
    expect(a.nodes.length).toBe(361 * 181)
    for (let i = 0; i < a.nodes.length; i += 97) expect(a.nodes[i]).toBe(viewA.getInt16(2 * i, true))
    expect(b.nodes.length).toBe(2 * 361 * 181)
    for (let i = 0; i < b.nodes.length; i += 97) expect(b.nodes[i]).toBe(viewB.getFloat32(4 * i, true))
    r.dispose()
  })

  test('PaleoMIST: dateline columns and pole rows agree, nodes are finite, and ice overrides water in the painted map', async () => {
    const r = createEpochReader(manifest, {baseUrl: BASE, fetch: fileFetch})
    for (const id of ['paleomist-0', 'paleomist-20000']) {
      const grid = await r.load(id, 1), {width: w, height: h} = grid.level, n = w * h, nodes = grid.nodes as Float32Array
      for (let y = 0; y < h; y++) {
        expect(nodes[y * w]).toBe(nodes[y * w + w - 1])
        expect(nodes[n + y * w]).toBe(nodes[n + y * w + w - 1])
      }
      for (const row of [0, h - 1]) for (let x = 1; x < w; x++) expect(nodes[row * w + x]).toBe(nodes[row * w])
      // Independent classification of the unseeded sea straight from the corner means.
      const cw = w - 1, ch = h - 1
      let sea = 0, iceCells = 0
      const mean = (plane: number, x: number, y: number) => (nodes[plane * n + y * w + x] + nodes[plane * n + y * w + x + 1] + nodes[plane * n + (y + 1) * w + x] + nodes[plane * n + (y + 1) * w + x + 1]) / 4
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const ice = Math.max(0, Math.fround(mean(1, x, y)))
        if (Math.fround(mean(0, x, y)) < 0 && ice < 1) sea++
        if (ice >= 1) iceCells++
      }
      const painted = paintTerrainEpoch(grid, {})
      expect([painted.width, painted.height]).toEqual([cw, ch])
      expect(painted.oceanCells).toBeGreaterThan(cw * ch * .4)
      expect(Math.abs(painted.oceanCells - sea)).toBeLessThanOrEqual(Math.ceil(cw * ch * 1e-4))
      expect(iceCells).toBeGreaterThan(0)
      for (let i = 0; i < cw * ch; i++) if (painted.ice![i] >= 1) expect(painted.ocean[i]).toBe(0)
    }
    r.dispose()
  })

  test('Scotese: out-of-range ages find no frame and in-series ages choose an actual Scotese frame', () => {
    expect(nearestTerrainEpoch(manifest.frames, 'scotese', -1)).toBeUndefined()
    expect(nearestTerrainEpoch(manifest.frames, 'scotese', 3_000_000_000)).toBeUndefined()
    expect(nearestTerrainEpoch(manifest.frames, 'scotese', 2_400_000)?.id).toBe('scotese-0')
    expect(nearestTerrainEpoch(manifest.frames, 'scotese', 2_600_000)?.id).toBe('scotese-5')
    expect(nearestTerrainEpoch(manifest.frames, 'scotese', 2_500_000)?.id).toBe('scotese-0')
    expect(nearestTerrainEpoch(manifest.frames, 'paleomist', 100_000)).toBeUndefined()
    expect(nearestTerrainEpoch(manifest.frames, 'paleomist', 1250)?.id).toBe('paleomist-0')
  })
})

// Seeds are given as longitude and latitude; the cell they pick must be the one holding that point.
test('seed coordinates map points and the seam to the intended cell', () => {
  expect(globalCellIndex(-179.9, 89.9, 8, 4)).toBe(0)
  expect(globalCellIndex(180, -90, 8, 4)).toBe(3 * 8)
  expect(globalCellIndex(179.9, 0.1, 8, 4)).toBe(1 * 8 + 7)
})
