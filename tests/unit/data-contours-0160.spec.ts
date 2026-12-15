import {expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {contourAreas, contourBands, contourLines} from '../../src/data/contours.ts'
import {checkRegionTopology} from '../../src/content/regions.ts'

// #100 contours (docs/data-0160.md).
function gridOf(w: number, h: number, f: (i: number, j: number) => number, bounds: [number, number, number, number] = [0, 0, w - 1, h - 1], noData?: number) {
  const values = new Float32Array(w * h)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) values[j * w + i] = f(i, j)
  return {width: w, height: h, values, bounds, ...(noData === undefined ? {} : {noData})}
}
const twice = (ring: number[][]) => {let s = 0; for (let i = 0; i < ring.length - 1; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return s}
const area = (g: GeoJSON.MultiPolygon) => g.coordinates.reduce((s, polygon) => s + polygon.reduce((t: number, ring: number[][]) => t + twice(ring) / 2, 0), 0)
function inside(g: GeoJSON.MultiPolygon, x: number, y: number) {
  let ins = false
  for (const polygon of g.coordinates) for (const ring of polygon) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins
  }
  return ins
}

test('a cone: one closed line, a disc, a peak small enough to fit inside a cell', () => {
  const grid = gridOf(101, 81, (i: number, j: number) => 100 - Math.hypot(i - 50, j - 40), [0, 0, 100, 80])
  const frozen = Float32Array.from(grid.values)
  const [line] = contourLines(grid, [70])
  expect(line.lines.length).toBe(1)
  const ring = line.lines[0]
  expect(ring[0]).toEqual(ring[ring.length - 1])
  for (const [x, y] of ring) expect(Math.abs(Math.hypot(x - 50, (80 - y) - 40) - 30)).toBeLessThan(0.05)
  const [disc, peak, all] = contourAreas(grid, [70, 95, -1e9])
  expect(area(disc.geometry)).toBeGreaterThan(Math.PI * 900 * 0.995)
  expect(area(disc.geometry)).toBeLessThan(Math.PI * 900)
  expect(disc.geometry.coordinates[0][0].length).toBeGreaterThan(100)
  expect(twice(disc.geometry.coordinates[0][0])).toBeGreaterThan(0)
  // Radius 5 drawn with chords across unit cells: within 1 %.
  expect(Math.abs(area(peak.geometry) / (Math.PI * 25) - 1)).toBeLessThan(0.01)
  expect(area(all.geometry)).toBe(8000)
  expect(grid.values).toEqual(frozen)
  // Clipped by the grid's edge, the line is open and the area closes along the edge.
  const [cut] = contourLines(grid, [55])
  expect(cut.lines.every(l => l[0] !== l[l.length - 1])).toBe(true)
  expect(cut.lines.length).toBe(2)
})

test('a pit is a hole; missing nodes count as below every threshold', () => {
  const pit = gridOf(41, 41, (i: number, j: number) => Math.hypot(i - 20, j - 20))
  const [ring] = contourAreas(pit, [10]).map(a => a.geometry)
  expect(ring.coordinates.length).toBe(1)
  expect(ring.coordinates[0].length).toBe(2)
  expect(twice(ring.coordinates[0][1])).toBeLessThan(0)
  expect(area(ring)).toBeCloseTo(1600 - Math.PI * 100, -1)
  const flat = gridOf(11, 11, (i: number, j: number) => (i >= 4 && i <= 6 && j >= 4 && j <= 6 ? -9999 : 5), undefined, -9999)
  const [hole] = contourAreas(flat, [0])
  // The 3 × 3 missing nodes and the cells round them: a 4 × 4 square less its four corner half cells.
  expect(area(hole.geometry)).toBeCloseTo(100 - 14, 9)
  expect(hole.geometry.coordinates[0].length).toBe(2)
  expect(contourLines(flat, [0])[0].lines).toEqual([])
  expect(() => contourAreas({width: 1, height: 1, values: [0], bounds: [0, 0, 1, 1] as [number, number, number, number]}, [0])).toThrow(RangeError)
})

test('bands partition the grid: shared boundaries, every node in its band', () => {
  const w = 90, h = 60
  const f = (i: number, j: number) => 400 * Math.sin(i / 9) * Math.cos(j / 7) + 3 * i - 2 * j + 150 * Math.sin((i + j) / 13)
  const grid = gridOf(w, h, (i: number, j: number) => (i > 60 && i < 66 && j > 10 && j < 20 ? NaN : f(i, j)), [-30, -10, 59, 49])
  const thresholds = [-1e9, -300, -100, 0, 100, 300]
  const bands = contourBands(grid, thresholds)
  expect(bands.map(b => [b.lower, b.upper])).toEqual(thresholds.map((t, i) => [t, thresholds[i + 1] ?? null]))
  const layer = {id: 'bands', title: {en: 'bands'}, claims: [], regions: bands.map((b, i) => ({id: `b${i}`, name: {en: `b${i}`}, geometry: b.geometry}))}
  expect(checkRegionTopology(layer)).toEqual([])
  const total = bands.reduce((s, b) => s + area(b.geometry), 0), areas = contourAreas(grid, thresholds)
  expect(total).toBeCloseTo(area(areas[0].geometry), 6)
  // Each band is the area at its lower threshold less the one at its upper threshold.
  bands.forEach((b, i) => expect(area(b.geometry)).toBeCloseTo(area(areas[i].geometry) - (areas[i + 1] ? area(areas[i + 1].geometry) : 0), 6))
  // A node clearly inside a band's range lies in that band and in no other.
  const x = (i: number) => -30 + 89 * i / (w - 1), y = (j: number) => 49 - 59 * j / (h - 1)
  let checked = 0
  for (let j = 1; j < h - 1; j += 3) for (let i = 1; i < w - 1; i += 3) {
    const v = grid.values[j * w + i]
    if (!Number.isFinite(v)) continue
    const k = thresholds.findLastIndex(t => v >= t)
    if (v - thresholds[k] < 1 || (thresholds[k + 1] !== undefined && thresholds[k + 1] - v < 1)) continue
    bands.forEach((b, n) => expect(inside(b.geometry, x(i), y(j))).toBe(n === k))
    checked++
  }
  expect(checked).toBeGreaterThan(400)
  expect(() => contourBands(grid, [0, 0])).toThrow(/increase/)
})

// MOLA at 0.5° as ochre-atlas ships it (only where that checkout exists): bands make a clean partition of Mars.
const MOLA = 'D:/repo/ochre-atlas/src/map/data/mola-0p5.bin'
test.skipIf(!existsSync(MOLA))('Mars at 0.5°: bands from MOLA', () => {
  const W = 721, H = 361, d = new Int16Array(gunzipSync(readFileSync(MOLA)).buffer.slice(0)), values = new Float32Array(W * H)
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {const k = j * W + i; values[k] = (i ? values[k - 1] : 0) + d[k] * 20}
  const grid = {width: W, height: H, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
  const thresholds = [-1e9, -4000, -2000, 0, 2000, 4000]
  const started = performance.now()
  const bands = contourBands(grid, thresholds)
  const ms = performance.now() - started
  const layer = {id: 'mola', title: {en: 'mola'}, claims: [], regions: bands.map((b, i) => ({id: `b${i}`, name: {en: `b${i}`}, geometry: b.geometry}))}
  expect(checkRegionTopology(layer)).toEqual([])
  expect(bands.reduce((s, b) => s + area(b.geometry), 0)).toBeCloseTo(360 * 180, 6)
  console.log(`contourBands of MOLA 0.5°: ${ms.toFixed(0)} ms`)
}, 60000)
