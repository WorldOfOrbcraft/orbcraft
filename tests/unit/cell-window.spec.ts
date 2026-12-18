import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {
  centreIndices, cropCells, fitCells, globalBounds, normalizeRange, pickCells, snapWindow, spanExtent, visibleGeographicWindow,
} from '../../src/terrain/cellWindow'
import {exportRequest} from '../../src/paleo/export'
import type {EarthRaster} from '../../src/paleo/atlas'

const sha = (view: ArrayBufferView) => createHash('sha256').update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)).digest('hex')

describe('typed ranges', () => {
  test('wrap, cross the antimeridian and are checked', () => {
    expect(normalizeRange(10, -20, 50, 30)).toEqual({ok: true, bounds: [10, -20, 50, 30]})
    expect(normalizeRange(170, 0, -170, 10)).toEqual({ok: true, bounds: [170, 0, 190, 10]})
    expect(normalizeRange(190, 0, 200, 10)).toEqual({ok: true, bounds: [-170, 0, -160, 10]})
    expect(normalizeRange(-90, 0, 270, 10)).toEqual({ok: true, bounds: [-180, 0, 180, 10]})
    expect(normalizeRange(180, 0, 190, 10)).toEqual({ok: true, bounds: [-180, 0, -170, 10]})
    expect(normalizeRange(0, 10, 10, 10)).toEqual({ok: false, error: 'latitude-order'})
    expect(normalizeRange(0, -91, 10, 10)).toEqual({ok: false, error: 'latitude-range'})
    expect(normalizeRange(5, 0, 5, 10)).toEqual({ok: false, error: 'longitude-empty'})
    expect(normalizeRange(Number.NaN, 0, 5, 10)).toEqual({ok: false, error: 'not-finite'})
  })
})

describe('visible window', () => {
  // An equirectangular view centred on `centre`, 40° wide and 20° tall in a 400 × 200 viewport.
  const equirectangular = (centre: number) => (longitude: number, latitude: number) => {
    const offset = ((longitude - centre + 540) % 360) - 180
    return [(offset + 20) / 40 * 400, (10 - latitude) / 20 * 200] as const
  }
  const viewport = {width: 400, height: 200}

  test('is the longitude/latitude box of the view, across the antimeridian too', () => {
    const plain = visibleGeographicWindow(equirectangular(30), viewport)!
    expect(plain.poles).toEqual({north: false, south: false})
    expect(plain.bounds[1]).toBeCloseTo(-11, 9)
    expect(plain.bounds[3]).toBeCloseTo(11, 9)
    expect(plain.bounds[0]).toBeGreaterThanOrEqual(8); expect(plain.bounds[0]).toBeLessThanOrEqual(10)
    expect(plain.bounds[2]).toBeGreaterThanOrEqual(50); expect(plain.bounds[2]).toBeLessThanOrEqual(52)
    const crossing = visibleGeographicWindow(equirectangular(180), viewport)!
    expect(crossing.bounds[0]).toBeGreaterThanOrEqual(158); expect(crossing.bounds[0]).toBeLessThanOrEqual(160)
    expect(crossing.bounds[2]).toBeGreaterThan(200); expect(crossing.bounds[2]).toBeLessThanOrEqual(202)
  })

  test('a view holding a pole spans every longitude; an empty view has no window', () => {
    const polar = (longitude: number, latitude: number) => {
      const radius = (90 - latitude) / 45 * 100, angle = longitude * Math.PI / 180
      return radius > 100 ? null : [200 + radius * Math.sin(angle), 100 - radius * Math.cos(angle)] as const
    }
    const view = visibleGeographicWindow(polar, viewport)!
    expect(view.poles.north).toBe(true)
    expect([view.bounds[0], view.bounds[2]]).toEqual([-180, 180])
    expect(view.bounds[3]).toBe(90)
    expect(view.bounds[1]).toBeGreaterThan(40); expect(view.bounds[1]).toBeLessThan(60)
    expect(visibleGeographicWindow(() => null, viewport)).toBeNull()
  })
})

describe('snapping and cutting', () => {
  // 12 × 6 cells of 30°: value = row * 100 + column.
  const values = Int16Array.from({length: 72}, (_, index) => Math.floor(index / 12) * 100 + index % 12)

  test('whole-cell edges, wrap-around, the raster untouched and its type kept', () => {
    const before = sha(values)
    const whole = cropCells({width: 12, height: 6, values}, globalBounds())
    expect(whole.bounds).toEqual([-180, -90, 180, 90])
    expect([whole.width, whole.height, whole.step, whole.sampled]).toEqual([12, 6, 1, false])
    expect(whole.heights).toBeInstanceOf(Int16Array)
    expect([...whole.heights]).toEqual([...values])
    expect(whole.heights).not.toBe(values)
    expect(whole.edges).toEqual({west: true, east: true})
    expect([whole.sourceColumns[0], whole.sourceColumns[11]]).toEqual([0, 11])
    const across = cropCells({width: 12, height: 6, values}, [150, -30, 210, 30], {minCells: 2})
    expect(across.bounds).toEqual([150, -30, 210, 30])
    expect(across.wraps).toBe(true)
    expect([...across.sourceColumns]).toEqual([11, 0])
    expect([...across.heights.slice(0, 2)]).toEqual([211, 200])
    expect(across.edges).toEqual({west: true, east: true})
    // A typed range across the dateline gives the same cut.
    const typed = normalizeRange(150, -30, -150, 30)
    expect(typed.ok && cropCells({width: 12, height: 6, values}, typed.bounds, {minCells: 2}).heights).toEqual(across.heights)
    expect(sha(values)).toBe(before)
  })

  test('a request inside a cell grows to the cell edges, never shrinks past the request', () => {
    expect(snapWindow(12, 6, [-170, -20, -140, 20], {minCells: 1}).bounds).toEqual([-180, -30, -120, 30])
    const tiny = snapWindow(1200, 600, [10, 20, 10.5, 20.4])
    expect([tiny.width, tiny.height, tiny.widened]).toEqual([4, 4, true])
    expect(tiny.bounds[0]).toBeLessThanOrEqual(10); expect(tiny.bounds[2]).toBeGreaterThanOrEqual(10.5)
    expect(tiny.bounds[1]).toBeLessThanOrEqual(20); expect(tiny.bounds[3]).toBeGreaterThanOrEqual(20.4)
  })

  test('widening stops at the poles and wraps west of 180°W', () => {
    const polar = snapWindow(1200, 600, [0, 89.95, 0.3, 90])
    expect(polar.top).toBe(0); expect(polar.depth).toBe(4); expect(polar.bounds[3]).toBe(90)
    const south = snapWindow(1200, 600, [0, -90, 0.3, -89.95])
    expect(south.top + south.depth).toBe(600); expect(south.bounds[1]).toBe(-90)
    const seam = snapWindow(1200, 600, [-180, 0, -179.7, 1])
    // One cell grows to four, one of them west of 180°W: the window starts at 179.7°E and runs past 180.
    expect(seam.bounds).toEqual([179.7, 0, 180.9, 1.2])
    expect(seam.wraps).toBe(true)
    expect(seam.edges).toEqual({west: true, east: true})
    expect(seam.first).toBeGreaterThanOrEqual(0)
  })

  test('rejects an unnormalised or inverted range and a short raster', () => {
    expect(() => snapWindow(12, 6, [10, 0, 5, 10])).toThrow(RangeError)
    expect(() => snapWindow(12, 6, [0, 10, 5, 0])).toThrow(RangeError)
    expect(() => snapWindow(12, 6, [0, 0, 400, 10])).toThrow(RangeError)
    expect(() => snapWindow(0, 6, globalBounds())).toThrow(RangeError)
    expect(() => cropCells({width: 12, height: 6, values: values.slice(1)}, globalBounds())).toThrow(RangeError)
  })
})

describe('output budget', () => {
  test('beyond the budget each output cell reads the source cell at its centre', () => {
    const columns = 60, rows = 30, values = Float32Array.from({length: columns * rows}, (_, index) => index)
    const cut = cropCells({width: columns, height: rows, values}, globalBounds(), {maxCells: 450})
    expect([cut.step, cut.width, cut.height, cut.sampled]).toEqual([2, 30, 15, true])
    expect(cut.bounds).toEqual([-180, -90, 180, 90])
    expect(cut.heights[0]).toBe(values[1 * columns + 1])
    expect(cut.heights[1]).toBe(values[1 * columns + 3])
    expect(cut.outputCellDeg).toEqual([12, 12])
  })

  test('an uneven reduction keeps the right and the south edge and the full bounds', () => {
    for (const maxCells of [100_003, 99_999, 777, 7]) {
      const snap = snapWindow(1199, 601, globalBounds(), {maxCells, minCells: 1})
      expect(snap.width * snap.height).toBeLessThanOrEqual(maxCells)
      expect(snap.bounds).toEqual([-180, -90, 180, 90])
      // The last output column and row read within one stride of the last source column and row.
      expect(1198 - snap.sourceColumns[snap.width - 1]).toBeLessThan(snap.stride[0])
      expect(600 - snap.sourceRows[snap.height - 1]).toBeLessThan(snap.stride[1])
      expect(snap.sourceColumns[0]).toBeLessThan(snap.stride[0])
      expect(snap.sourceRows[0]).toBeLessThan(snap.stride[1])
      expect(snap.outputCellDeg[0] * snap.width).toBeCloseTo(360, 9)
      expect(snap.outputCellDeg[1] * snap.height).toBeCloseTo(180, 9)
    }
  })

  test('any shape and odd budget: never above it, never empty, never more than the source', () => {
    for (let count = 1; count <= 40; count++) for (let depth = 1; depth <= 40; depth++) for (let budget = 1; budget <= 45; budget += 2) {
      const {width, height} = fitCells(count, depth, budget)
      if (!(width * height <= Math.max(budget, 1) && width >= 1 && height >= 1 && width <= count && height <= depth)) {
        throw new Error(`fitCells(${count}, ${depth}, ${budget}) = ${width} × ${height}`)
      }
      if (count * depth <= budget && (width !== count || height !== depth)) throw new Error(`fitCells reduced ${count} × ${depth} under ${budget}`)
    }
    expect(fitCells(3, 3, 0)).toEqual({width: 1, height: 1})
    expect(fitCells(3, 3, Number.NaN)).toEqual({width: 1, height: 1})
  })

  test('thin strips: 1 × N and N × 1 stay one cell thick under any budget', () => {
    const tall = snapWindow(3600, 1800, [0, -90, 0.1, 90], {minCells: 1, maxCells: 7})
    expect([tall.width, tall.height, tall.count, tall.depth]).toEqual([1, 7, 1, 1800])
    expect(tall.bounds).toEqual([0, -90, 0.1, 90])
    expect(tall.sourceRows[6]).toBeGreaterThan(1800 - 1800 / 7)
    const wide = snapWindow(3600, 1800, [-180, 0, 180, 0.1], {minCells: 1, maxCells: 1001})
    expect([wide.width, wide.height]).toEqual([1001, 1])
    expect(wide.bounds).toEqual([-180, 0, 180, 0.1])
    const values = new Float32Array(3600 * 1800).fill(1)
    expect(cropCells({width: 3600, height: 1800, values}, [170, 10, 190, 10.1], {minCells: 1, maxCells: 5}).heights.length).toBeLessThanOrEqual(5)
  })

  test('selection never averages across a narrow ridge', () => {
    const columns = 400, rows = 200, values = new Int16Array(columns * rows).fill(-3000)
    for (let row = 0; row < rows; row++) values[row * columns + 137] = 812 // a one-cell sill
    const cut = cropCells({width: columns, height: rows, values}, globalBounds(), {maxCells: 5000})
    expect(cut.sampled).toBe(true)
    expect(new Set(cut.heights)).toEqual(new Set(cut.sourceColumns.includes(137) ? [-3000, 812] : [-3000]))
    // The source extent still states the sill whether or not the selection drew it.
    expect(spanExtent(values, columns, cut)).toEqual({minimum: -3000, maximum: 812, missing: 0})
  })

  test('centre indices are exact, in range and wrap by the period', () => {
    for (const [count, out] of [[1199, 1000], [7, 3], [1800, 7], [5, 5]] as const) {
      const indices = centreIndices(0, count, out)
      for (let i = 0; i < out; i++) {
        const centre = (i + 0.5) * count / out
        expect(indices[i]).toBe(Math.floor(centre + 1e-12))
        if (i) expect(indices[i]).toBeGreaterThan(indices[i - 1])
        const mirror = indices[i] + indices[out - 1 - i]
        expect(mirror === count - 1 || mirror === count).toBe(true)
      }
    }
    expect([...centreIndices(10, 4, 4, 12)]).toEqual([10, 11, 0, 1])
    expect(() => centreIndices(0, 3, 4)).toThrow(RangeError)
    expect([...pickCells([1, 2, 3, 4, 5, 6], 3, [2, 0], [1])]).toEqual([6, 4])
  })

  test('the extent counts every source cell of a wrapped span and skips missing values', () => {
    const values = Float32Array.from([1, 2, 3, Number.NaN, -32768, 9])
    expect(spanExtent(values, 3, {first: 2, count: 2, top: 0, depth: 2}, -32768)).toEqual({minimum: 1, maximum: 9, missing: 1})
  })
})

describe('paleo atlas export uses the same selection', () => {
  test('a large regional raster is reduced under budget with its bounds and types kept', () => {
    const width = 1501, height = 999, count = width * height
    const heights = Int16Array.from({length: count}, (_, i) => (i * 7919) % 6000 - 3000)
    const water = Uint8Array.from({length: count}, (_, i) => i % 3 === 0 ? 1 : 0)
    const raster = {width, height, bounds: [100, -10, 140, 20], heights, water, pixels: new Uint8Array(0)} as unknown as EarthRaster
    const before = [sha(heights), sha(water)]
    const request = exportRequest(raster, 't', 'c', 'b')
    const input = request.input
    expect(input.width * input.height).toBeLessThanOrEqual(1_150_000)
    expect(input.bounds).toEqual([100, -10, 140, 20])
    expect(input.heights).toBeInstanceOf(Int16Array)
    expect(input.water).toBeInstanceOf(Uint8Array)
    const columns = centreIndices(0, width, input.width), rows = centreIndices(0, height, input.height)
    const last = (input.height - 1) * input.width + input.width - 1
    expect(input.heights[last]).toBe(heights[rows[input.height - 1] * width + columns[input.width - 1]])
    expect(input.water![last]).toBe(water[rows[input.height - 1] * width + columns[input.width - 1]])
    expect(request.basis).toContain(`${width} × ${height} → ${input.width} × ${input.height} (source cell at each output cell centre)`)
    expect([sha(heights), sha(water)]).toEqual(before)
  })

  test('a raster within budget is passed through unchanged', () => {
    const heights = new Int16Array(20), water = new Uint8Array(20)
    const raster = {width: 5, height: 4, bounds: [-180, -90, 180, 90], heights, water, pixels: new Uint8Array(0)} as unknown as EarthRaster
    const request = exportRequest(raster, 't', 'c', 'b')
    expect(request.input.heights).toBe(heights)
    expect(request.basis).toBe('b · 5 × 4')
  })
})

describe('performance', () => {
  test('a 0.1° global lattice: snap, cut and extent', () => {
    const columns = 3600, rows = 1800
    const values = new Float32Array(columns * rows)
    for (let i = 0; i < values.length; i++) values[i] = (i % 9973) - 4000
    const time = (run: () => unknown) => { const started = performance.now(); run(); return performance.now() - started }
    cropCells({width: columns, height: rows, values}, globalBounds()) // warm
    const snapMs = time(() => snapWindow(columns, rows, globalBounds()))
    let cut!: ReturnType<typeof cropCells>
    const globalMs = time(() => { cut = cropCells({width: columns, height: rows, values}, globalBounds()) })
    expect(cut.width * cut.height).toBeLessThanOrEqual(1_200_000)
    const crossMs = time(() => cropCells({width: columns, height: rows, values}, [150, -60, 230, 60]))
    const extentMs = time(() => spanExtent(values, columns, cut))
    console.log(`cell-window 3600×1800 Float32: snap ${snapMs.toFixed(2)} ms, global cut → ${cut.width}×${cut.height} ${globalMs.toFixed(1)} ms, `
      + `dateline cut 800×1200 ${crossMs.toFixed(1)} ms, extent of 6.48 M cells ${extentMs.toFixed(1)} ms`)
  })
})
