import {describe, expect, test} from 'bun:test'
import {defineElevationGrid} from '../../src/core/elevationGrid'
import {countMask, fillGridVoids, fillVoids, missingMask} from '../../src/terrain/missing'

const W = 24, H = 18
const plane = (x: number, y: number) => 120 + 3.5 * x - 2.25 * y

function grid(hole: (x: number, y: number) => boolean, value = plane) {
  return Float32Array.from({length: W * H}, (_, i) => {
    const x = i % W, y = Math.floor(i / W)
    return hole(x, y) ? Number.NaN : value(x, y)
  })
}

describe('missing masks', () => {
  test('non-finite, nodata (also as float32) and out-of-range values', () => {
    const values = Float32Array.of(1, Number.NaN, -9999, Math.fround(-3.4e38), 5000, Number.POSITIVE_INFINITY)
    expect([...missingMask(values, {nodata: -9999})]).toEqual([0, 1, 1, 0, 0, 1])
    expect([...missingMask(values, {nodata: -3.4e38, validRange: [-100, 1000]})]).toEqual([0, 1, 1, 1, 1, 1])
    expect(countMask(missingMask(values))).toBe(2)
  })
})

describe('void filling', () => {
  const hole = (x: number, y: number) => x >= 8 && x < 14 && y >= 6 && y < 11

  test('Laplacian fill reproduces a plane (harmonic) and labels what it invented', () => {
    const values = grid(hole)
    const before = values.slice()
    const result = fillVoids(values, W, H, {method: 'laplacian', tolerance: 1e-5})
    // Byte equality: NaN cells compare equal only as bits.
    expect(new Uint8Array(values.buffer)).toEqual(new Uint8Array(before.buffer))
    expect(result.values).not.toBe(values)
    expect([result.missingCount, result.filledCount, result.unfilledCount]).toEqual([30, 30, 0])
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x
      expect(result.filled[i]).toBe(hole(x, y) ? 1 : 0)
      expect(result.values[i]).toBeCloseTo(plane(x, y), 2)
    }
    expect(result.iterations).toBeGreaterThan(0)
    expect(result.residual!).toBeLessThan(1e-5)
    expect(result.label).toMatch(/^30 of 30 missing cells estimated by a Laplacian/)
    expect(result.label).toMatch(/interpolated, not measured/)
    expect(result.provenance).toEqual({kind: 'interpolated', method: 'laplacian', parameters: {tolerance: 1e-5, maxIterations: 5000}})
  })

  test('IDW reproduces a constant exactly and stays within the edge values', () => {
    const constant = fillVoids(grid(hole, () => 42), W, H)
    for (const i of constant.filled.keys()) if (constant.filled[i]) expect(constant.values[i]).toBeCloseTo(42, 4)
    const sloped = fillVoids(grid(hole), W, H, {power: 2, neighbours: 8})
    let min = Infinity, max = -Infinity
    for (let y = 5; y <= 11; y++) for (let x = 7; x <= 14; x++) if (!hole(x, y)) {min = Math.min(min, plane(x, y)); max = Math.max(max, plane(x, y))}
    for (let i = 0; i < W * H; i++) if (sloped.filled[i]) {
      expect(sloped.values[i]).toBeGreaterThanOrEqual(min - 1e-3)
      expect(sloped.values[i]).toBeLessThanOrEqual(max + 1e-3)
    }
    expect(sloped.label).toBe('30 of 30 missing cells estimated by inverse-distance weighting (power 2, 8 nearest edge samples); these values are interpolated, not measured.')
  })

  test('maxDistance leaves the centre of a large void missing', () => {
    const big = (x: number, y: number) => x >= 4 && x < 20 && y >= 3 && y < 15
    for (const method of ['idw', 'laplacian'] as const) {
      const result = fillVoids(grid(big), W, H, {method, maxDistance: 3})
      expect(result.filledCount + result.unfilledCount).toBe(16 * 12)
      // Cells more than 3 steps from data: columns 7..16, rows 6..11.
      expect(result.unfilledCount).toBe(10 * 6)
      expect(Number.isNaN(result.values[8 * W + 12])).toBe(true)
      expect(result.filled[8 * W + 12]).toBe(0)
      expect(result.filled[3 * W + 4]).toBe(1)
      expect(result.label).toMatch(/within 3 cells of data\); these values are interpolated, not measured\. 60 remain missing\.$/)
    }
  })

  test('a grid with no data fills nothing; a full grid reports no interpolation', () => {
    const empty = fillVoids(new Float32Array(12).fill(Number.NaN), 4, 3)
    expect([empty.filledCount, empty.unfilledCount]).toEqual([0, 12])
    const full = fillVoids(Float32Array.of(1, 2, 3, 4), 2, 2, {method: 'laplacian'})
    expect(full.label).toBe('No missing cells; nothing was interpolated.')
    expect([...full.values]).toEqual([1, 2, 3, 4])
    expect(() => fillVoids(Float32Array.of(1, 2, 3), 2, 2)).toThrow(RangeError)
  })

  test('grid wrapper honours noData and keeps the bounds', () => {
    const values = grid(hole)
    for (let i = 0; i < values.length; i++) if (Number.isNaN(values[i])) values[i] = -32768
    const source = Object.assign(defineElevationGrid({bounds: [0, 0, 23, 17], width: W, height: H, values}), {noData: -32768})
    const result = fillGridVoids(source, {method: 'laplacian'})
    expect(result.grid.bounds).toEqual([0, 0, 23, 17])
    expect(result.filledCount).toBe(30)
    expect(source.values[6 * W + 8]).toBe(-32768)
  })
})
