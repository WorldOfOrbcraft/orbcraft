import {expect, test} from 'bun:test'
import {areaMean, cellOverlap} from '../../src/data/cellOverlap'
import {cellBathymetry, coastDistance, greenLawAmplitude, solitaryRunup} from '../../src/terrain/cellBathymetry'
import {mulberry32} from '../../src/core/random'

const R = 6371008.8
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s }

test('overlap weights cover the sphere once for area and node grids, on any target', () => {
  for (const source of [
    {width: 360, height: 180, bounds: [-180, -90, 180, 90] as [number, number, number, number], registration: 'cell' as const},
    {width: 361, height: 181, bounds: [-180, -90, 180, 90] as [number, number, number, number]},
    {width: 97, height: 53, bounds: [-180, -90, 180, 90] as [number, number, number, number], registration: 'cell' as const},
  ]) for (const W of [128, 7, 300]) {
    const o = cellOverlap(source, {width: W, height: Math.max(1, W >> 1)})
    const H = o.target.height, area = new Float64Array(W * H)
    for (let j = 0; j < source.height; j++) for (let q = o.rows.start[j]; q < o.rows.start[j + 1]; q++)
      for (let i = 0; i < source.width; i++) for (let p = o.columns.start[i]; p < o.columns.start[i + 1]; p++)
        area[o.rows.index[q] * W + o.columns.index[p]] += o.rows.weight[q] * o.columns.weight[p]
    expect(Math.abs(sum(area) / (4 * Math.PI) - 1)).toBeLessThan(1e-12)
    let worst = 0
    for (let t = 0; t < W * H; t++) worst = Math.max(worst, Math.abs(area[t] / o.cellArea[(t / W) | 0] - 1))
    expect(worst).toBeLessThan(1e-9)
  }
})

test('the area mean keeps constants and reports partial coverage', () => {
  const values = new Float32Array(40 * 20).fill(-321.5)
  const global = areaMean({width: 40, height: 20, bounds: [-180, -90, 180, 90], registration: 'cell', values}, {width: 16, height: 8})
  expect(global.values.every(v => Math.abs(v + 321.5) < 1e-4)).toBe(true)
  expect(global.known.every(v => Math.abs(v - 1) < 1e-9)).toBe(true)
  // A regional source over 0..45° E, 0..45° N on 90° cells: a quarter (by longitude) of the northern cell's band.
  const regional = areaMean({width: 10, height: 10, bounds: [0, 0, 45, 45], registration: 'cell', values: new Float32Array(100).fill(7)}, {width: 4, height: 2})
  expect(regional.values[2]).toBeCloseTo(7, 5)
  expect(Number.isNaN(regional.values[0])).toBe(true)
  expect(regional.known[2]).toBeCloseTo(.5 * Math.sin(Math.PI / 4), 6)
})

// The coast of docs/sim-realism-0280.md finding 4, on a 0.05° source band about the equator.
const profile = (lon: number) => lon < 28 ? -4000 : lon < 29 ? -4000 + (lon - 28) * 3850 : lon < 30 ? -150 + (lon - 29) * 150 : lon < 150 ? 100 : -4000
function shelfSource() {
  const width = 7200, height = 36, values = new Float32Array(width * height)
  for (let i = 0; i < width; i++) { const v = profile(-180 + (i + .5) * .05); for (let j = 0; j < height; j++) values[j * width + i] = v }
  return {width, height, bounds: [-180, -0.9, 180, 0.9] as [number, number, number, number], registration: 'cell' as const, values}
}

test('shelf width, depth and slope do not depend on the cell size', () => {
  const source = shelfSource(), before = source.values.slice()
  const widths: number[] = [], depths: number[] = [], slopes: number[] = []
  for (const W of [128, 256, 512, 1024]) {
    const stats = cellBathymetry(source, {width: W, height: 1, bounds: [-180, -0.7, 180, 0.7]}, {radiusM: R})
    const cellM = 2 * Math.PI * R / W
    let width = 0, depth = 0, distance = 0
    for (let x = 0; x < W; x++) {
      const s = stats.shelfFraction[x]
      if (s > 0) { width += s * cellM; depth += s * cellM * stats.shelfDepthM[x]; distance += s * cellM * stats.shelfCoastDistanceM[x] }
      expect(stats.wetFraction[x]).toBeGreaterThanOrEqual(0)
    }
    widths.push(width); depths.push(depth / width); slopes.push(depth / distance)
  }
  // The shelf (≤ 200 m) is 1 + 50/3850 degrees wide, 76.3 m deep on average, and its slope is 150 m per degree.
  const km = (1 + 50 / 3850) * Math.PI * R / 180
  for (const w of widths) expect(Math.abs(w / widths[0] - 1)).toBeLessThan(1e-6)
  // Within one 0.05° source sample of the analytic width.
  expect(Math.abs(widths[0] / km - 1)).toBeLessThan(.05 / 1.013)
  for (const d of depths) expect(Math.abs(d / depths[0] - 1)).toBeLessThan(1e-5)
  expect(depths[0]).toBeGreaterThan(74); expect(depths[0]).toBeLessThan(78)
  for (const s of slopes) expect(Math.abs(s / (150 / (Math.PI * R / 180)) - 1)).toBeLessThan(.01)
  expect(source.values).toEqual(before)
})

test('the coarse coastal cell reports the shelf the solver cannot see', () => {
  const stats = cellBathymetry(shelfSource(), {width: 128, height: 1, bounds: [-180, -0.7, 180, 0.7]}, {radiusM: R})
  // Cell 74 spans 28.125–30.9375° E: slope, shelf and land.
  const t = 74
  expect(stats.wetFraction[t]).toBeCloseTo(1.875 / 2.8125, 2)
  expect(stats.shelfFraction[t] * 2.8125).toBeCloseTo(1 + 50 / 3850, 1)
  // The shallowest 0.05° sample centre lies 0.025° off the coast: 3.75 m.
  expect(stats.shallowestDepthM[t]).toBeCloseTo(3.75, 3)
  expect(stats.shelfWidthM[t] / 1000).toBeGreaterThan(108)
  expect(stats.shelfWidthM[t] / 1000).toBeLessThan(114)
  expect(Number.isNaN(stats.shelfDepthM[10])).toBe(true)
  expect(stats.meanDepthM[10]).toBeCloseTo(4000, 3)
})

test('the coast distance transform equals brute force in its metric and stays near the great-circle distance', () => {
  const width = 120, height = 60, random = mulberry32(29), values = new Float32Array(width * height)
  for (let k = 0; k < values.length; k++) values[k] = random() < .02 ? 50 : -100
  const source = {width, height, bounds: [-180, -90, 180, 90] as [number, number, number, number], registration: 'cell' as const, values}
  const d = coastDistance(source, {radiusM: R})
  const rad = Math.PI / 180, dl = 3 * rad, dy = R * 3 * rad
  const lat = (j: number) => (90 - (j + .5) * 3) * rad
  let worst = 0, worstArc = 0
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    if (values[j * width + i] >= 0) { expect(d[j * width + i]).toBe(0); continue }
    let best = Infinity, arc = Infinity
    for (let q = 0; q < height; q++) for (let p = 0; p < width; p++) {
      if (values[q * width + p] < 0) continue
      const di = Math.min(Math.abs(p - i), width - Math.abs(p - i)), dx = R * dl * Math.cos(lat(q))
      best = Math.min(best, Math.hypot(di * dx, (q - j) * dy))
      const c = Math.sin(lat(j)) * Math.sin(lat(q)) + Math.cos(lat(j)) * Math.cos(lat(q)) * Math.cos((p - i) * dl)
      arc = Math.min(arc, R * Math.acos(Math.max(-1, Math.min(1, c))))
    }
    const expected = Math.max(0, best - .5 * Math.min(R * dl * Math.cos(lat(j)), dy))
    worst = Math.max(worst, Math.abs(d[j * width + i] - expected) / Math.max(1, expected))
    if (arc < 1e6 && Math.abs(lat(j)) < 60 * rad) worstArc = Math.max(worstArc, Math.abs(d[j * width + i] + .5 * Math.min(R * dl * Math.cos(lat(j)), dy) - arc) / arc)
  }
  expect(worst).toBeLessThan(1e-6)
  // Within 1000 km and 60° of latitude, the local plane is within 5 % of the great circle on this coarse grid.
  expect(worstArc).toBeLessThan(.05)
})

test('a water mask leaves enclosed depressions out of the marine statistics', () => {
  const values = new Float32Array(8 * 4).fill(-500), wet = new Uint8Array(32).fill(1)
  values[9] = -30; wet[9] = 0
  const source = {width: 8, height: 4, bounds: [-180, -90, 180, 90] as [number, number, number, number], registration: 'cell' as const, values}
  const masked = cellBathymetry(source, {width: 8, height: 4}, {radiusM: R, wet})
  expect(masked.wetFraction[9]).toBe(0)
  expect(masked.shelfFraction[9]).toBe(0)
  expect(cellBathymetry(source, {width: 8, height: 4}, {radiusM: R}).shelfFraction[9]).toBe(1)
})

test('Green and Synolakis', () => {
  expect(greenLawAmplitude(1, 4000, 150)).toBeCloseTo(2.272439, 6)
  expect(Number.isNaN(greenLawAmplitude(1, 0, 10))).toBe(true)
  const r = solitaryRunup(1, 10, .02)
  expect(r.runupM).toBeCloseTo(2.831 * 10 * Math.sqrt(50) * .1 ** 1.25, 9)
  expect(r.breaking).toBe(true)
  expect(solitaryRunup(.001, 10, .1).breaking).toBe(false)
})
