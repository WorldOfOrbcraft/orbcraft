import {packAvailable} from './packAvailable'
const hasPack = packAvailable('paleo/mediterranean/basins.bin.gz')
import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {gunzipSync, gzipSync} from 'node:zlib'
import {
  basinCell, basinCurves, basinZones, loadBasinGrid, type BasinAsset, type BasinGrid, type BasinPoint, type BasinWindow,
} from '../../src/terrain/basins'
import {IntegrityError} from '../../src/data/verified'
import {lcg} from '../fixtures/random'

const R = 6371008.8
const DEG = Math.PI / 180
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
type Gate = readonly [BasinPoint, BasinPoint]

/** Area of one cell of a lon/lat window on a sphere: R^2 * dLon * (sin north - sin south), computed from the edges. */
const cellArea = (dLonDeg: number, south: number, north: number, radius = R) => radius * radius * dLonDeg * DEG * (Math.sin(north * DEG) - Math.sin(south * DEG))

/** Independent reference: 4-connected search with explicit blocked cell edges and cell-centre rules for gate extents. */
function referenceZones(win: BasinWindow, wet: ArrayLike<number>, seeds: readonly BasinPoint[], gates: readonly Gate[] = []) {
  const {width: w, height: h, bounds: [west, south, east, north]} = win, dx = (east - west) / w, dy = (north - south) / h
  const blocked = new Set<string>()
  const key = (a: number, b: number) => a < b ? `${a}|${b}` : `${b}|${a}`
  for (const [[x0, y0], [x1, y1]] of gates) {
    if (x0 === x1) {
      const column = Math.round((x0 - west) / dx)
      if (column > 0 && column < w) for (let r = 0; r < h; r++) {
        const lat = north - (r + .5) * dy
        if (lat >= Math.min(y0, y1) && lat <= Math.max(y0, y1)) blocked.add(key(r * w + column - 1, r * w + column))
      }
    } else {
      const row = Math.round((north - y0) / dy)
      if (row > 0 && row < h) for (let c = 0; c < w; c++) {
        const lon = west + (c + .5) * dx
        if (lon >= Math.min(x0, x1) && lon <= Math.max(x0, x1)) blocked.add(key((row - 1) * w + c, row * w + c))
      }
    }
  }
  const zones = new Uint8Array(w * h)
  for (let z = 0; z < seeds.length; z++) {
    const [lon, lat] = seeds[z], x = Math.floor((lon - west) / dx), y = Math.floor((north - lat) / dy), start = y * w + x
    if (!wet[start] || zones[start]) return {zones, error: true}
    const stack = [start]
    zones[start] = z + 1
    while (stack.length) {
      const i = stack.pop()!, cx = i % w, cy = (i - cx) / w
      const near = [cx > 0 ? i - 1 : -1, cx + 1 < w ? i + 1 : -1, cy > 0 ? i - w : -1, cy + 1 < h ? i + w : -1]
      for (const j of near) if (j >= 0 && wet[j] && !zones[j] && !blocked.has(key(i, j))) { zones[j] = z + 1; stack.push(j) }
    }
  }
  return {zones, error: false}
}

/** Brute-force drawdown measures: a cell holds water only where the bed is strictly below the surface. */
function referenceMeasure(grid: BasinGrid, radius: number, levels: readonly number[]) {
  const {width, height, bounds: [west, south, east, north], heights, zones} = grid
  const dLon = (east - west) / width, dLat = (north - south) / height
  const totals = levels.map(() => ({areaM2: 0, volumeM3: 0, exposedM2: 0}))
  for (let y = 0; y < height; y++) {
    const a = cellArea(dLon, north - (y + 1) * dLat, north - y * dLat, radius)
    for (let x = 0; x < width; x++) {
      const i = y * width + x, z = zones[i]
      if (!z) continue
      const t = totals[z - 1], depth = levels[z - 1] - heights[i]
      if (depth > 0) { t.areaM2 += a; t.volumeM3 += a * depth } else t.exposedM2 += a
    }
  }
  return totals.map((t, i) => ({...t, levelM: levels[i]}))
}
const near = (actual: number, expected: number, relative = 1e-9) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * relative + 1e-3)

describe('cell lookup', () => {
  const win: BasinWindow = {width: 4, height: 2, bounds: [0, 0, 4, 2]}
  test('cells are north-first and west-first, edges belong to the east/south cell, the far edges to the last', () => {
    expect(basinCell(win, 0.5, 1.5)).toBe(0)
    expect(basinCell(win, 3.5, 1.5)).toBe(3)
    expect(basinCell(win, 0.5, 0.5)).toBe(4)
    expect(basinCell(win, 3.5, 0.5)).toBe(7)
    expect(basinCell(win, 1, 1.5)).toBe(1)
    expect(basinCell(win, 0.5, 1)).toBe(4)
    expect(basinCell(win, 4, 2)).toBe(3)
    expect(basinCell(win, 4, 0)).toBe(7)
    expect(basinCell(win, 0, 0)).toBe(4)
  })
  test('points outside the window or without a position are -1', () => {
    for (const [lon, lat] of [[-0.001, 1], [4.001, 1], [2, -0.001], [2, 2.001], [NaN, 1], [2, NaN], [Infinity, 1], [2, Infinity]]) expect(basinCell(win, lon, lat)).toBe(-1)
  })
  test('longitudes are matched by wrapping, so a window east of 180 accepts both spellings of a point', () => {
    const cross: BasinWindow = {width: 20, height: 1, bounds: [170, 0, 190, 1]}
    expect(basinCell(cross, 185.5, .5)).toBe(15)
    expect(basinCell(cross, -174.5, .5)).toBe(15)
    expect(basinCell(cross, 175.5, .5)).toBe(5)
    expect(basinCell(cross, -170, .5)).toBe(19)
    expect(basinCell(cross, 190, .5)).toBe(19)
    expect(basinCell(cross, 169.99, .5)).toBe(-1)
    expect(basinCell(cross, -169.99, .5)).toBe(-1)
    expect(basinCell(cross, 720 + 175.5, .5)).toBe(5)
    const whole: BasinWindow = {width: 360, height: 180, bounds: [-180, -90, 180, 90]}
    expect(basinCell(whole, 360, 0)).toBe(basinCell(whole, 0, 0))
    expect(basinCell(whole, 180, 0)).toBe(90 * 360 + 359)
    expect(basinCell(whole, -180, 90)).toBe(0)
  })
})

test('a gate on the global seam can isolate water, including on a two-column globe',()=>{
  for (const width of [2,4,8]){
    const grid={width,height:1,bounds:[-180,-90,180,90] as const}
    const wet=new Uint8Array(width).fill(1)
    const gates=[[[0,-90],[0,90]],[[-180,-90],[180,90]]] as const
    expect(()=>basinZones(grid,wet,[[-135,0],[135,0]],gates.slice(0,1))).toThrow()
    const zones=basinZones(grid,wet,[[-135,0],[135,0]],gates)
    expect([...zones]).toEqual(Array.from({length:width},(_,i)=>i<width/2?1:2))
  }
})

describe('separating water bodies', () => {
  const win: BasinWindow = {width: 5, height: 3, bounds: [0, 0, 5, 3]}
  const grid = (rows: string) => Uint8Array.from(rows.replace(/\s/g, ''), c => c === 'W' ? 1 : 0)
  const rowsOf = (zones: Uint8Array, w = 5) => Array.from({length: zones.length / w}, (_, y) => Array.from(zones.subarray(y * w, y * w + w)).join(''))

  test('two seeds separated by land get their own zones; land and unreached water stay 0', () => {
    const wet = grid(`WW.WW  WW.WW  WW.WW`)
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5], [4.5, .5]]))).toEqual(['11022', '11022', '11022'])
    // Swapping the seed order swaps the ids.
    expect(rowsOf(basinZones(win, wet, [[4.5, .5], [.5, 2.5]]))).toEqual(['22011', '22011', '22011'])
    // One seed leaves the other lake outside the managed water.
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5]]))).toEqual(['11000', '11000', '11000'])
  })
  test('a land bridge missing at the bottom needs a gate on the water crossing, and the gate must reach land', () => {
    const wet = grid(`WW.WW  WW.WW  WWWWW`)
    expect(() => basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]])).toThrow('connected to another seed')
    // Meridian gate at lon 2 over the bottom row (lat 0..1) cuts the edge between columns 1 and 2.
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[2, 0], [2, 1]]]))).toEqual(['11022', '11022', '11222'])
    // Written the other way round or taller than the window, the same cut.
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[2, 1], [2, 0]]]))).toEqual(['11022', '11022', '11222'])
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[2, -5], [2, 50]]]))).toEqual(['11022', '11022', '11222'])
    // A gate that stops short of the bottom row leaves the connection open.
    expect(() => basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[2, 1], [2, 2]]])).toThrow('connected to another seed')
    // A gate at another meridian cuts the same bottom row, but a gate over the middle row leaves it open.
    expect(rowsOf(basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[3, 0], [3, 1]]]))).toEqual(['11022', '11022', '11122'])
    expect(() => basinZones(win, wet, [[.5, 2.5], [4.5, 2.5]], [[[3, 1], [3, 2]]])).toThrow('connected to another seed')
  })
  test('a parallel gate closes the edge between two rows only', () => {
    const all = new Uint8Array(12).fill(1), tall: BasinWindow = {width: 3, height: 4, bounds: [0, 0, 3, 4]}
    expect(rowsOf(basinZones(tall, all, [[1.5, 3.5], [1.5, .5]], [[[0, 2], [3, 2]]]), 3)).toEqual(['111', '111', '222', '222'])
    expect(rowsOf(basinZones(tall, all, [[1.5, .5], [1.5, 3.5]], [[[3, 2], [0, 2]]]), 3)).toEqual(['222', '222', '111', '111'])
    // One cell of gap lets the water through again, and a gate crossing only part of the width does not separate.
    expect(() => basinZones(tall, all, [[1.5, 3.5], [1.5, .5]], [[[0, 2], [2, 2]]])).toThrow('connected to another seed')
  })
  test('gates on or outside the window edge never cut anything, and a gate is not a diagonal', () => {
    const all = new Uint8Array(12).fill(1), tall: BasinWindow = {width: 3, height: 4, bounds: [0, 0, 3, 4]}
    expect(Array.from(basinZones(tall, all, [[1.5, 1.5]], [[[0, 0], [0, 4]], [[3, 0], [3, 4]], [[0, 4], [3, 4]], [[0, 0], [3, 0]], [[-5, 0], [-5, 4]], [[0, 9], [3, 9]]]))).toEqual(Array(12).fill(1))
    expect(() => basinZones(tall, all, [[1.5, 1.5]], [[[0, 0], [1, 1]]])).toThrow('meridian or parallel')
    expect(() => basinZones(tall, all, [[1.5, 1.5]], [[[1, 1], [1, 1]]])).toThrow('meridian or parallel')
    expect(() => basinZones(tall, all, [[1.5, 1.5]], [[[NaN, 0], [1, 0]]])).toThrow('Invalid basin gate')
  })
  test('seeds must be real water of their own: land, outside the window, none, too many, and a mask of the wrong size are errors', () => {
    const wet = grid(`WW.WW  WW.WW  WW.WW`)
    expect(() => basinZones(win, wet, [[2.5, 1.5]])).toThrow('seed outside water')
    expect(() => basinZones(win, wet, [[9, 1.5]])).toThrow('seed outside water')
    expect(() => basinZones(win, wet, [[NaN, 1.5]])).toThrow('seed outside water')
    expect(() => basinZones(win, wet, [[.5, .5], [1.5, 1.5]])).toThrow('connected to another seed')
    expect(() => basinZones(win, wet, [])).toThrow('Invalid basin mask or seed count')
    expect(() => basinZones(win, wet.subarray(1), [[.5, .5]])).toThrow('Invalid basin mask or seed count')
    expect(() => basinZones({width: 300, height: 1, bounds: [0, 0, 300, 1]}, new Uint8Array(300).fill(1), Array.from({length: 256}, (_, i) => [i + .5, .5] as BasinPoint))).toThrow('Invalid basin mask or seed count')
  })
  test('rejects windows that are not a registration of the sphere', () => {
    const wet = new Uint8Array(4).fill(1)
    for (const bad of [
      {width: 0, height: 4, bounds: [0, 0, 1, 1]}, {width: 2, height: 2.5, bounds: [0, 0, 1, 1]}, {width: 2, height: 2, bounds: [1, 0, 1, 1]},
      {width: 2, height: 2, bounds: [0, 1, 1, 1]}, {width: 2, height: 2, bounds: [0, 0, 361, 1]}, {width: 2, height: 2, bounds: [0, 0, 1, 91]},
      {width: 2, height: 2, bounds: [0, -91, 1, 1]}, {width: 2, height: 2, bounds: [NaN, 0, 1, 1]}, {width: 2, height: 2, bounds: [0, 0, Infinity, 1]},
      {width: 2 ** 20, height: 2 ** 12, bounds: [0, 0, 1, 1]},
    ] as BasinWindow[]) expect(() => basinZones(bad, wet, [[.5, .5]])).toThrow('Invalid basin registration')
  })
  test('does not modify the mask, seeds or gates and returns fresh zones', () => {
    const wet = grid(`WW.WW  WW.WW  WWWWW`), copy = wet.slice()
    const seeds = Object.freeze([Object.freeze([.5, 2.5] as const), Object.freeze([4.5, 2.5] as const)])
    const gates = Object.freeze([Object.freeze([Object.freeze([2, 0] as const), Object.freeze([2, 1] as const)] as const)])
    const a = basinZones(win, wet, seeds, gates), b = basinZones(win, wet, seeds, gates)
    expect(wet).toEqual(copy)
    expect(a).toEqual(b)
    expect(a).not.toBe(b)
    expect(a.buffer).not.toBe(wet.buffer)
  })

  test('agrees with an independent edge-blocking search on random lakes, gates and seeds, in plain and antimeridian windows', () => {
    const random = lcg(20261217)
    let accepted = 0, refused = 0
    for (let trial = 0; trial < 120; trial++) {
      const w = 6 + trial % 7, h = 5 + trial % 5, west = trial % 3 === 0 ? 0 : trial % 3 === 1 ? 176 : -3
      const window: BasinWindow = {width: w, height: h, bounds: [west, 10, west + w, 10 + h]}
      const wet = Uint8Array.from({length: w * h}, () => random() < .72 ? 1 : 0)
      const wetCells = [...wet.keys()].filter(i => wet[i])
      if (wetCells.length < 2) continue
      const centre = (i: number): BasinPoint => [west + (i % w) + .5, 10 + h - Math.floor(i / w) - .5]
      const gates: Gate[] = []
      // Every other trial gets a full-height wall of water gate, which usually splits the lake in two.
      if (trial % 2) { const x = west + 1 + Math.floor(random() * (w - 1)); gates.push([[x, 10], [x, 10 + h]]) }
      for (let g = Math.floor(random() * 4); g > 0; g--) {
        if (random() < .5) {
          const x = west + Math.floor(random() * (w + 2)) - 1, a = 10 + Math.floor(random() * (h + 1)), b = 10 + Math.floor(random() * (h + 1))
          if (a !== b) gates.push([[x, a], [x, b]])
        } else {
          const y = 10 + Math.floor(random() * (h + 2)) - 1, a = west + Math.floor(random() * (w + 1)), b = west + Math.floor(random() * (w + 1))
          if (a !== b) gates.push([[a, y], [b, y]])
        }
      }
      const picks = [wetCells[Math.floor(random() * wetCells.length)], wetCells[Math.floor(random() * wetCells.length)]]
      const seeds = picks.map(centre)
      // Half the seeds are written with a wrapped longitude.
      const spelled = seeds.map(([lon, lat], i) => (i && lon > 180 ? [lon - 360, lat] : [lon, lat]) as BasinPoint)
      const want = referenceZones(window, wet, seeds, gates)
      if (want.error) {
        refused++
        expect(() => basinZones(window, wet, spelled, gates)).toThrow('Basin seed outside water or still connected to another seed')
      } else {
        accepted++
        expect(Array.from(basinZones(window, wet, spelled, gates))).toEqual(Array.from(want.zones))
      }
    }
    expect(accepted).toBeGreaterThan(15)
    expect(refused).toBeGreaterThan(15)
  })

  test('a gate cuts the same on both sides of the antimeridian in a window that crosses it', () => {
    const cross: BasinWindow = {width: 8, height: 3, bounds: [176, 0, 184, 3]}
    const wet = new Uint8Array(24).fill(1)
    for (let y = 0; y < 2; y++) wet[y * 8 + 4] = 0 // a land wall at 180..181 over the northern two rows
    const seeds: BasinPoint[] = [[177.5, 2.5], [182.5, 2.5]]
    // Unconnected only if the bottom row is cut: lon 180 is the unwrapped east side of the antimeridian.
    expect(() => basinZones(cross, wet, seeds)).toThrow('connected to another seed')
    const cut = basinZones(cross, wet, seeds, [[[180, 0], [180, 1]]]), cutOther = basinZones(cross, wet, seeds, [[[181, 0], [181, 1]]])
    const want = referenceZones(cross, wet, seeds, [[[180, 0], [180, 1]]])
    expect(Array.from(cut)).toEqual(Array.from(want.zones))
    expect(cut[2 * 8 + 3]).toBe(1)
    expect(cut[2 * 8 + 4]).toBe(2)
    expect(cutOther[2 * 8 + 4]).toBe(1)
    expect(cutOther[2 * 8 + 5]).toBe(2)
  })
  test('a gate written with the wrapped longitude (-178 = 182) cuts like the unwrapped one, as seeds do', () => {
    const cross: BasinWindow = {width: 8, height: 3, bounds: [176, 0, 184, 3]}
    const wet = new Uint8Array(24).fill(1)
    for (let y = 0; y < 2; y++) wet[y * 8 + 4] = 0
    const seeds: BasinPoint[] = [[177.5, 2.5], [-177.5, 2.5]]
    const unwrapped = basinZones(cross, wet, seeds, [[[180, 0], [180, 1]]])
    expect(unwrapped[2 * 8 + 4]).toBe(2)
    const wrapped = () => basinZones(cross, wet, seeds, [[[-180, 0], [-180, 1]]])
    expect(wrapped).not.toThrow()
    expect(Array.from(wrapped())).toEqual(Array.from(unwrapped))
  })
  test('a window that spans a full turn joins water across its own seam', () => {
    const global: BasinWindow = {width: 36, height: 2, bounds: [-180, -10, 180, 10]}
    const wet = new Uint8Array(72)
    for (const x of [0, 1, 34, 35]) wet[x] = 1 // one sea straddling the antimeridian, in the northern row
    // The first and last columns are neighbours on the sphere, so the second seed is already in the first sea.
    expect(() => basinZones(global, wet, [[-175, 5], [175, 5]])).toThrow('connected to another seed')
  })
})

describe('area and volume of a drawdown', () => {
  const grid = (win: BasinWindow, heights: number[], zones: number[]): BasinGrid => ({...win, heights: Int16Array.from(heights), zones: Uint8Array.from(zones)})

  test('hand values: one row of two 1-degree cells at the equator', () => {
    const win: BasinWindow = {width: 2, height: 1, bounds: [0, 0, 2, 1]}
    const a = R * R * DEG * Math.sin(DEG)
    const curves = basinCurves(grid(win, [-10, 5], [1, 1]), R)
    expect(curves.zoneCount).toBe(1)
    const [m] = curves.measure([0])
    near(m.areaM2, a)
    near(m.volumeM3, a * 10)
    near(m.exposedM2, a)
    expect(m.levelM).toBe(0)
    const [deep] = curves.measure([-4])
    near(deep.areaM2, a); near(deep.volumeM3, a * 6); near(deep.exposedM2, a)
    const [full] = curves.measure([5.5])
    near(full.areaM2, 2 * a); near(full.volumeM3, a * 15.5 + a * .5); expect(full.exposedM2).toBe(0)
  })

  test('latitude weights follow the exact spherical band areas, not a cosine of the cell centre', () => {
    const win: BasinWindow = {width: 1, height: 3, bounds: [10, 60, 12, 90]}
    const curves = basinCurves(grid(win, [-3, -3, -3], [1, 1, 1]), R)
    const [m] = curves.measure([0])
    near(m.areaM2, R * R * 2 * DEG * (1 - Math.sin(60 * DEG)))
    near(m.volumeM3, 3 * m.areaM2)
    // And the whole sphere: 4 pi R^2 with each metre of depth adding that many cubic metres.
    const sphere = basinCurves(grid({width: 24, height: 12, bounds: [-180, -90, 180, 90]}, Array(288).fill(-7), Array(288).fill(1)), R).measure([0])[0]
    near(sphere.areaM2, 4 * Math.PI * R * R, 1e-12)
    near(sphere.volumeM3, 7 * 4 * Math.PI * R * R, 1e-12)
    const other = basinCurves(grid({width: 24, height: 12, bounds: [-180, -90, 180, 90]}, Array(288).fill(-7), Array(288).fill(1)), 3389500).measure([0])[0]
    near(other.areaM2, 4 * Math.PI * 3389500 ** 2, 1e-12)
  })

  test('the surface at exactly the bed is dry; just above it the cell holds a film; fractional levels count fractionally', () => {
    const win: BasinWindow = {width: 1, height: 1, bounds: [0, 0, 1, 1]}
    const a = cellArea(1, 0, 1)
    const one = basinCurves(grid(win, [-100], [1]), R)
    for (const level of [-100, -101, -1000, -32768]) {
      const [m] = one.measure([level])
      expect(m.areaM2).toBe(0)
      expect(m.volumeM3).toBe(0)
      near(m.exposedM2, a)
    }
    const [film] = one.measure([-99.999])
    near(film.areaM2, a)
    near(film.volumeM3, a * .001, 1e-6)
    expect(film.exposedM2).toBe(0)
    const [half] = one.measure([-99.5])
    near(half.volumeM3, a * .5)
    // The same for a bed at 0 and for the extreme ends of the Int16 range.
    const zero = basinCurves(grid(win, [0], [1]), R)
    expect(zero.measure([0])[0].areaM2).toBe(0)
    near(zero.measure([1e-7])[0].areaM2, a)
    const top = basinCurves(grid(win, [32767], [1]), R)
    expect(top.measure([32767])[0].areaM2).toBe(0)
    near(top.measure([32768])[0].areaM2, a)
    near(top.measure([32768])[0].volumeM3, a)
    const bottom = basinCurves(grid(win, [-32767], [1]), R)
    near(bottom.measure([-32766])[0].areaM2, a)
    expect(bottom.measure([-32767])[0].areaM2).toBe(0)
  })

  test('zones are independent: each has its own level, and curves match a brute-force sum on a random seabed', () => {
    const random = lcg(99)
    const win: BasinWindow = {width: 17, height: 11, bounds: [-6, 33, 11, 44]}
    const heights = Array.from({length: 17 * 11}, () => Math.floor(random() * 3000) - 2500)
    const zones = Array.from({length: 17 * 11}, () => Math.floor(random() * 4))
    const g = grid(win, heights, zones), curves = basinCurves(g, R)
    expect(curves.zoneCount).toBe(3)
    for (let trial = 0; trial < 25; trial++) {
      const levels = [0, 1, 2].map(() => random() < .3 ? Math.floor(random() * 3000) - 2500 : random() * 3000 - 2500)
      const want = referenceMeasure(g, R, levels), got = curves.measure(levels)
      for (let z = 0; z < 3; z++) {
        near(got[z].areaM2, want[z].areaM2)
        near(got[z].volumeM3, want[z].volumeM3)
        near(got[z].exposedM2, want[z].exposedM2)
        near(got[z].areaM2 + got[z].exposedM2, want[z].areaM2 + want[z].exposedM2)
        expect(got[z].levelM).toBe(levels[z])
      }
    }
    // Lowering one zone does not touch another.
    const a = curves.measure([-500, -500, -500]), b = curves.measure([-500, -1500, -500])
    expect(b[0]).toEqual(a[0])
    expect(b[2]).toEqual(a[2])
    expect(b[1].areaM2).toBeLessThanOrEqual(a[1].areaM2)
  })

  test('areas and volumes never grow when the surface drops and the zone footprint stays fixed', () => {
    const random = lcg(5)
    const win: BasinWindow = {width: 30, height: 20, bounds: [0, 20, 15, 30]}
    const g = grid(win, Array.from({length: 600}, () => Math.floor(random() * 400) - 350), Array(600).fill(1))
    const curves = basinCurves(g, R)
    const total = curves.measure([1000])[0]
    expect(total.exposedM2).toBe(0)
    let last = total
    for (let level = 100; level >= -400; level -= 7.5) {
      const m = curves.measure([level])[0]
      expect(m.areaM2).toBeLessThanOrEqual(last.areaM2)
      expect(m.volumeM3).toBeLessThanOrEqual(last.volumeM3)
      near(m.areaM2 + m.exposedM2, total.areaM2)
      last = m
    }
    expect(last.areaM2).toBe(0)
  })

  test('area and volume depend on latitude only, so a window across the antimeridian equals the same window moved', () => {
    const random = lcg(7)
    const heights = Array.from({length: 40}, () => Math.floor(random() * 200) - 150), zones = Array(40).fill(1)
    const a = basinCurves(grid({width: 8, height: 5, bounds: [176, 10, 184, 15]}, heights, zones), R)
    const b = basinCurves(grid({width: 8, height: 5, bounds: [0, 10, 8, 15]}, heights, zones), R)
    for (const level of [-150, -75.5, -3, 0, 49]) expect(a.measure([level])[0]).toEqual(b.measure([level])[0])
  })

  test('rejects missing elevation inside a basin, gaps in the ids, wrong sizes and bad radii or levels', () => {
    const win: BasinWindow = {width: 2, height: 1, bounds: [0, 0, 2, 1]}
    expect(() => basinCurves(grid(win, [-32768, -1], [1, 1]), R)).toThrow('Missing elevation inside basin')
    // Missing data outside every zone is not read.
    expect(basinCurves(grid(win, [-32768, -1], [0, 1]), R).zoneCount).toBe(1)
    expect(() => basinCurves(grid(win, [-1, -1], [2, 2]), R)).toThrow('contiguous')
    expect(() => basinCurves(grid(win, [-1], [1]), R)).toThrow('Invalid basin fields or radius')
    expect(() => basinCurves(grid(win, [-1, -1], [1]), R)).toThrow('Invalid basin fields or radius')
    for (const radius of [0, -1, NaN, Infinity]) expect(() => basinCurves(grid(win, [-1, -1], [1, 1]), radius)).toThrow('Invalid basin fields or radius')
    const curves = basinCurves(grid(win, [-1, -1], [1, 1]), R)
    expect(() => curves.measure([])).toThrow('one level for each zone')
    expect(() => curves.measure([0, 0])).toThrow('one level for each zone')
    for (const level of [NaN, Infinity, -Infinity, 32768.5, -32769]) expect(() => curves.measure([level])).toThrow('Invalid local level')
    expect(basinCurves(grid(win, [-1, -1], [0, 0]), R).zoneCount).toBe(0)
    expect(basinCurves(grid(win, [-1, -1], [0, 0]), R).measure([])).toEqual([])
  })
  test('does not change the heights or zones it is given', () => {
    const win: BasinWindow = {width: 2, height: 1, bounds: [0, 0, 2, 1]}
    const g = grid(win, [-10, 5], [1, 1]), heights = g.heights.slice(), zones = g.zones.slice()
    basinCurves(g, R).measure([-3])
    expect(g.heights).toEqual(heights)
    expect(g.zones).toEqual(zones)
  })
})

describe('loading a checksum-pinned basin atlas', () => {
  const BASE = 'https://basins.test/'
  const win = {width: 4, height: 3, bounds: [10, 20, 14, 23] as const}
  const heights = [-32768, -1, 0, 1, 32767, -300, 255, 256, -256, 4000, -5000, 12]
  const zones = [0, 1, 2, 255, 0, 1, 2, 3, 4, 5, 6, 7]
  function body() {
    const bytes = Buffer.alloc(12 * 3)
    heights.forEach((v, i) => bytes.writeInt16LE(v, 2 * i))
    zones.forEach((v, i) => bytes.writeUInt8(v, 24 + i))
    return bytes
  }
  function asset(stored: Buffer, decoded?: Buffer, extra: Partial<BasinAsset> = {}): BasinAsset {
    return {...win, version: 1, registration: 'north-first-cell', radiusM: R, file: 'basins.bin', bytes: stored.length, sha256: sha(stored),
      ...(decoded ? {decodedSha256: sha(decoded)} : {}), ...extra}
  }
  const fetchOf = (files: Record<string, Buffer>, calls: string[] = []) => ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input))
    init?.signal?.throwIfAborted()
    const found = files[String(input).slice(BASE.length)]
    return Promise.resolve(found ? new Response(new Uint8Array(found)) : new Response('missing', {status: 404}))
  }) as typeof globalThis.fetch

  test('reads little-endian Int16 heights then Uint8 zones, from plain and gzip files alike', async () => {
    const plain = body(), gz = gzipSync(plain)
    for (const [stored, decoded, name] of [[plain, undefined, 'basins.bin'], [gz, plain, 'basins.bin.gz']] as const) {
      const grid = await loadBasinGrid(asset(stored, decoded, {file: name}), {baseUrl: BASE, fetch: fetchOf({[name]: stored})})
      expect(grid.width).toBe(4)
      expect(grid.height).toBe(3)
      expect(Array.from(grid.bounds)).toEqual([10, 20, 14, 23])
      expect(Array.from(grid.heights)).toEqual(heights)
      expect(Array.from(grid.zones)).toEqual(zones)
      expect(grid.heights).toBeInstanceOf(Int16Array)
      expect(grid.zones).toBeInstanceOf(Uint8Array)
    }
  })
  test('refuses a changed byte, a wrong hash, a wrong decoded size and a body that is too short', async () => {
    const plain = body(), gz = gzipSync(plain)
    const flipped = Buffer.from(plain); flipped[5] ^= 1
    await expect(loadBasinGrid(asset(plain), {baseUrl: BASE, fetch: fetchOf({'basins.bin': flipped})})).rejects.toBeInstanceOf(IntegrityError)
    const flippedGz = Buffer.from(gz); flippedGz[12] ^= 1
    await expect(loadBasinGrid(asset(gz, plain, {file: 'b.gz'}), {baseUrl: BASE, fetch: fetchOf({'b.gz': flippedGz})})).rejects.toBeDefined()
    await expect(loadBasinGrid(asset(gz, plain, {file: 'b.gz', decodedSha256: '0'.repeat(64)}), {baseUrl: BASE, fetch: fetchOf({'b.gz': gz})})).rejects.toBeInstanceOf(IntegrityError)
    const short = plain.subarray(0, 35)
    await expect(loadBasinGrid(asset(short), {baseUrl: BASE, fetch: fetchOf({'basins.bin': Buffer.from(short)})})).rejects.toThrow()
    const longer = Buffer.concat([plain, Buffer.from([0])])
    await expect(loadBasinGrid(asset(longer), {baseUrl: BASE, fetch: fetchOf({'basins.bin': longer})})).rejects.toThrow()
  })
  test('a missing file, an HTTP error and an aborted request fail without a result', async () => {
    const plain = body()
    await expect(loadBasinGrid(asset(plain), {baseUrl: BASE, fetch: fetchOf({})})).rejects.toThrow('404')
    const controller = new AbortController()
    controller.abort()
    const calls: string[] = []
    await expect(loadBasinGrid(asset(plain), {baseUrl: BASE, fetch: fetchOf({'basins.bin': plain}, calls), signal: controller.signal})).rejects.toBeDefined()
    expect(calls).toEqual([])
  })
  test('refuses an atlas description before any request', async () => {
    const plain = body(), calls: string[] = []
    const options = {baseUrl: BASE, fetch: fetchOf({'basins.bin': plain}, calls)}
    const good = asset(plain)
    const bad = (extra: Record<string, unknown>) => loadBasinGrid({...good, ...extra} as BasinAsset, options)
    await expect(bad({version: 2})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({registration: 'north-first-node'})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({file: '../basins.bin'})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({file: '/abs'})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({sha256: 'XYZ'})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({radiusM: 0})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({radiusM: NaN})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({bytes: 0})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({bytes: 128 * 1024 * 1024 + 1})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({bytes: 1.5})).rejects.toThrow('Invalid basin atlas')
    await expect(bad({width: 0})).rejects.toThrow('Invalid basin registration')
    await expect(bad({bounds: [14, 20, 10, 23]})).rejects.toThrow('Invalid basin registration')
    expect(calls).toEqual([])
  })
})

// --- The published Mediterranean scenario, checked against the source it was cut from ---
const packRoot = resolve(import.meta.dir, '../../public/packs/paleo/mediterranean')
const sourceRoot = resolve(import.meta.dir, '../../public/packs/solar/surfaces')
describe.skipIf(!hasPack)('Mediterranean drawdown asset', () => {
  if (!hasPack) return test.skip('requires the published dataset', () => {})
  interface Manifest extends BasinAsset {
    gates: Gate[]; seeds: BasinPoint[]; checks: [number, number, number][]
    cases: {areaM2: number; volumeM3: number; exposedM2: number; levelM: number}[][]
    title: string; credit: string; sourceUrl: string; scenarioUrl: string; warning: string
  }
  const manifest = JSON.parse(readFileSync(resolve(packRoot, 'manifest.json'), 'utf8')) as Manifest
  const stored = readFileSync(resolve(packRoot, manifest.file))
  const decoded = gunzipSync(stored)
  const W = manifest.width, H = manifest.height, size = W * H
  // Parsed here by hand, never through the library, so the library output has something to be compared with.
  const view = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength)
  const heights = Int16Array.from({length: size}, (_, i) => view.getInt16(2 * i, true))
  const zones = decoded.subarray(2 * size, 3 * size)
  const [west, south, east, north] = manifest.bounds, dx = (east - west) / W, dy = (north - south) / H
  const at = (lon: number, lat: number) => Math.floor((north - lat) / dy) * W + Math.floor((lon - west) / dx)

  test('files match their pinned size and hashes and the library reads the same cells as the by-hand parse', async () => {
    expect(stored.length).toBe(manifest.bytes)
    expect(sha(stored)).toBe(manifest.sha256)
    expect(decoded.length).toBe(3 * size)
    expect(sha(decoded)).toBe(manifest.decodedSha256 as string)
    const fetch = ((input: RequestInfo | URL) => Promise.resolve(new Response(new Uint8Array(readFileSync(resolve(packRoot, String(input).slice('https://m.test/'.length))))))) as typeof globalThis.fetch
    const grid = await loadBasinGrid(manifest, {baseUrl: 'https://m.test/', fetch})
    expect(grid.heights).toEqual(heights)
    expect(Buffer.from(grid.zones).equals(zones)).toBe(true)
    expect([grid.width, grid.height]).toEqual([W, H])
    expect(manifest.credit).toContain('ETOPO')
    expect(manifest.warning).toMatch(/illustrative|not a reconstruction/i)
  })
  test('the window sits exactly on the 1-arc-minute ETOPO cell edges with centre registration', () => {
    for (const [value, edge] of [[west + 180, 60], [east + 180, 60], [90 - north, 60], [90 - south, 60]] as const) expect(Math.abs(value * edge - Math.round(value * edge))).toBeLessThan(1e-6)
    expect(Math.abs(dx - 1 / 60)).toBeLessThan(1e-12)
    expect(Math.abs(dy - 1 / 60)).toBeLessThan(1e-12)
    expect(manifest.radiusM).toBe(6371008.8)
  })

  const sourceFile = resolve(sourceRoot, 'earth/8192.i16.gz')
  const surfaces = existsSync(resolve(sourceRoot, 'manifest.json')) ? JSON.parse(readFileSync(resolve(sourceRoot, 'manifest.json'), 'utf8')) : undefined
  test.skipIf(!existsSync(sourceFile) || !surfaces)('elevations are the ETOPO 2022 60 arc-second source: their area means reproduce the pinned 8192-wide Earth level within rounding', () => {
    const earth = surfaces.bodies.find((b: {elevation?: {levels: {file: string}[]}}) => b.elevation?.levels.some(l => l.file === 'earth/8192.i16.gz')).elevation.levels.find((l: {file: string}) => l.file === 'earth/8192.i16.gz')
    const bytes = readFileSync(sourceFile)
    expect(sha(bytes)).toBe(earth.sha256)
    const raw = gunzipSync(bytes), source = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
    expect(raw.length).toBe(8192 * 4096 * 2)
    const lonStep = 360 / 8192, latStep = 180 / 4096
    let compared = 0, exact = 0, worst = 0, signed = 0
    for (let j = 0; j < 4096; j += 3) {
      const top = 90 - j * latStep, bottom = top - latStep
      if (bottom < south || top > north) continue
      const r0 = Math.floor((north - top) / dy + 1e-9), r1 = Math.ceil((north - bottom) / dy - 1e-9)
      for (let i = 0; i < 8192; i += 3) {
        const left = -180 + i * lonStep, right = left + lonStep
        if (left < west || right > east) continue
        const c0 = Math.floor((left - west) / dx + 1e-9), c1 = Math.ceil((right - west) / dx - 1e-9)
        let weight = 0, sum = 0
        for (let r = r0; r < r1; r++) {
          const wy = Math.sin(Math.min(top, north - r * dy) * DEG) - Math.sin(Math.max(bottom, north - (r + 1) * dy) * DEG)
          for (let c = c0; c < c1; c++) {
            const wx = Math.min(right, west + (c + 1) * dx) - Math.max(left, west + c * dx)
            weight += wx * wy
            sum += wx * wy * heights[r * W + c]
          }
        }
        const d = Math.round(sum / weight) - source.getInt16(2 * (j * 8192 + i), true)
        compared++; signed += d; worst = Math.max(worst, Math.abs(d))
        if (!d) exact++
      }
    }
    expect(compared).toBeGreaterThan(40000)
    expect(worst).toBeLessThanOrEqual(1)
    expect(exact / compared).toBeGreaterThan(.9)
    expect(Math.abs(signed / compared)).toBeLessThan(.01)
  })

  test('the stored cell heights are the real shape of the sea: sentinel-free, the known extremes and known landmarks', () => {
    expect(heights.includes(-32768)).toBe(false)
    let lowest = Infinity, highest = -Infinity
    for (const h of heights) { if (h < lowest) lowest = h; if (h > highest) highest = h }
    expect(lowest).toBeGreaterThan(-6000)
    expect(lowest).toBeLessThan(-4500) // Calypso Deep, about -5100 m
    expect(highest).toBeLessThan(5000)
    expect(highest).toBeGreaterThan(3000) // Alps / Mount Etna region
    const deepest = heights.indexOf(lowest)
    const lon = west + (deepest % W + .5) * dx, lat = north - (Math.floor(deepest / W) + .5) * dy
    expect(lon).toBeGreaterThan(20); expect(lon).toBeLessThan(23)
    expect(lat).toBeGreaterThan(36); expect(lat).toBeLessThan(37.5)
    // Mount Etna is the highest cell near (14.99 E, 37.75 N), around 3300 m.
    const etna = Math.max(...[-1, 0, 1].flatMap(r => [-1, 0, 1].map(c => heights[at(14.99, 37.75) + r * W + c])))
    expect(etna).toBeGreaterThan(3000); expect(etna).toBeLessThan(3500)
  })

  const mask = Uint8Array.from(heights, h => h < 0 ? 1 : 0)
  const win: BasinWindow = {width: W, height: H, bounds: manifest.bounds}

  test('the stored zones are exactly the water reached from each seed when the gates are closed, found by an independent search', () => {
    const ref = referenceZones(win, mask, manifest.seeds, manifest.gates)
    expect(ref.error).toBe(false)
    let diffs = 0
    for (let i = 0; i < size; i++) if (ref.zones[i] !== zones[i]) diffs++
    expect(diffs).toBe(0)
    const counts = [0, 0, 0, 0]
    for (let i = 0; i < size; i++) counts[zones[i]]++
    expect(counts[3]).toBe(0)
    expect(counts[1]).toBeGreaterThan(250000)
    expect(counts[2]).toBeGreaterThan(500000)
    // Only water: every managed cell is below the sea surface of the modern grid.
    for (let i = 0; i < size; i++) if (zones[i]) expect(heights[i]).toBeLessThan(0)
  })
  test('the gates are what separates the western and eastern seas: without them one search reaches both seeds', () => {
    const none = referenceZones(win, mask, [manifest.seeds[0]], [])
    expect(none.error).toBe(false)
    const [lon, lat] = manifest.seeds[1]
    expect(none.zones[at(lon, lat)]).toBe(1)
    // The library refuses the two seeds without gates and accepts them with.
    expect(() => basinZones(win, mask, manifest.seeds, [])).toThrow('connected to another seed')
  })
  test('basinZones recomputes the stored atlas from the elevations, seeds and gates', () => {
    const recomputed = basinZones(win, mask, manifest.seeds, manifest.gates)
    expect(Buffer.from(recomputed).equals(zones)).toBe(true)
  })
  test('geographic landmarks are in the intended basin and the lakes and neighbouring seas are not', () => {
    const expectations: [string, number, number, number][] = [
      ['Gulf of Cadiz (Atlantic)', -8, 36, 0], ['Alboran Sea', -4, 36, 1], ['Balearic Sea', 3, 38, 1], ['Ligurian Sea', 8, 41.8, 1], ['Tyrrhenian Sea', 12.3, 40.7, 1],
      ['Adriatic Sea', 17.7, 41.5, 2], ['Ionian Sea', 20, 35, 2], ['Libyan Sea', 24.2, 33, 2], ['Aegean Sea', 26.4, 37.9, 2], ['Levantine Sea', 33, 34, 2],
      ['Sea of Marmara', 28.2, 40.7, 2], ['Gulf of Suez', 32.8, 28.9, 0], ['Black Sea', 34, 44, 0], ['Dead Sea', 35.5, 31.5, 0], ['Port Said approach', 32.4, 31.6, 2],
    ]
    for (const [name, lon, lat, zone] of expectations) {
      const i = at(lon, lat)
      expect({name, zone: zones[i], water: heights[i] < 0}).toEqual({name, zone, water: true})
    }
    for (const [lon, lat, zone] of manifest.checks) expect(zones[at(lon, lat)]).toBe(zone)
    // Land inside the window is never a zone.
    for (const [lon, lat] of [[2.3, 44], [12.5, 42], [-3.7, 40.4], [32, 30.1]]) expect(zones[at(lon, lat)]).toBe(0)
  })
  test('every zone is one connected body of water and the seed cells belong to their own zone', () => {
    manifest.seeds.forEach(([lon, lat], index) => expect(zones[at(lon, lat)]).toBe(index + 1))
    for (const zone of [1, 2]) {
      const [lon, lat] = manifest.seeds[zone - 1], seen = new Uint8Array(size), stack = [at(lon, lat)]
      seen[stack[0]] = 1
      let reached = 0
      while (stack.length) {
        const i = stack.pop()!, x = i % W
        reached++
        for (const j of [x > 0 ? i - 1 : -1, x + 1 < W ? i + 1 : -1, i >= W ? i - W : -1, i + W < size ? i + W : -1]) {
          if (j >= 0 && !seen[j] && zones[j] === zone) { seen[j] = 1; stack.push(j) }
        }
      }
      let total = 0
      for (let i = 0; i < size; i++) if (zones[i] === zone) total++
      expect(reached).toBe(total)
    }
  })

  const curves = basinCurves({width: W, height: H, bounds: manifest.bounds, heights, zones: Uint8Array.from(zones)}, manifest.radiusM)
  test('area and volume at each published scenario level equal a brute-force sum over the cells and the stored results', () => {
    const grid: BasinGrid = {width: W, height: H, bounds: manifest.bounds, heights, zones: Uint8Array.from(zones)}
    for (const scenario of manifest.cases) {
      const levels = scenario.map(c => c.levelM), want = referenceMeasure(grid, manifest.radiusM, levels), got = curves.measure(levels)
      for (let z = 0; z < 2; z++) {
        near(got[z].areaM2, want[z].areaM2); near(got[z].volumeM3, want[z].volumeM3); near(got[z].exposedM2, want[z].exposedM2)
        near(scenario[z].areaM2, want[z].areaM2); near(scenario[z].volumeM3, want[z].volumeM3); near(scenario[z].exposedM2, want[z].exposedM2)
      }
    }
    // Fully drained basins hold nothing, and every cell is exposed.
    const [west5500, east5500] = curves.measure([-5500, -5500])
    expect(west5500.areaM2).toBe(0); expect(east5500.volumeM3).toBe(0)
    near(west5500.exposedM2, curves.measure([0, 0])[0].areaM2)
  })
  test('modern-sea totals are the size of the real Mediterranean and the ocean volume equals the integrated depth', () => {
    const [west0, east0] = curves.measure([0, 0])
    const totalArea = west0.areaM2 + east0.areaM2, totalVolume = west0.volumeM3 + east0.volumeM3
    // The sea of 2.5 million km2 and about 3.7 million km3, as quoted by standard references, to within 12 %.
    expect(totalArea).toBeGreaterThan(2.2e12); expect(totalArea).toBeLessThan(2.8e12)
    expect(totalVolume).toBeGreaterThan(3.3e15); expect(totalVolume).toBeLessThan(4.2e15)
    expect(west0.exposedM2).toBe(0); expect(east0.exposedM2).toBe(0)
    // The western sea is the smaller one by area and by volume.
    expect(west0.areaM2).toBeLessThan(east0.areaM2)
    expect(west0.volumeM3).toBeLessThan(east0.volumeM3)
  })
  test('drawdown thresholds: a level at the deepest bed leaves dry basins, a level one metre above leaves only the deepest cells', () => {
    const deepest = [1, 2].map(z => { let m = 0; for (let i = 0; i < size; i++) if (zones[i] === z) m = Math.min(m, heights[i]); return m })
    const atBed = curves.measure(deepest), above = curves.measure(deepest.map(v => v + .5)), shallow = curves.measure(deepest.map(v => v + 1.5))
    const grid: BasinGrid = {width: W, height: H, bounds: manifest.bounds, heights, zones: Uint8Array.from(zones)}
    for (let z = 0; z < 2; z++) {
      expect(atBed[z].areaM2).toBe(0)
      expect(atBed[z].volumeM3).toBe(0)
      expect(above[z].areaM2).toBeGreaterThan(0)
      near(above[z].areaM2, referenceMeasure(grid, manifest.radiusM, deepest.map(v => v + .5))[z].areaM2)
      expect(shallow[z].areaM2).toBeGreaterThanOrEqual(above[z].areaM2)
    }
    // The 0.5 m film sits over the cells of the lowest integer bed only.
    let cells = 0
    for (let i = 0; i < size; i++) if (zones[i] === 2 && heights[i] === deepest[1]) cells++
    expect(cells).toBeGreaterThan(0)
    expect(above[1].areaM2).toBeLessThan(cells * cellArea(dx, 36, 37.5, manifest.radiusM) * 1.05)
  })
  test('sampling the surface of each zone separately sweeps a monotone curve to zero', () => {
    let previous = [Infinity, Infinity]
    for (let level = 0; level >= -5600; level -= 175) {
      const m = curves.measure([level, level])
      for (let z = 0; z < 2; z++) {
        expect(m[z].areaM2).toBeLessThanOrEqual(previous[z])
        previous[z] = m[z].areaM2
      }
    }
    expect(previous).toEqual([0, 0])
  })
})
