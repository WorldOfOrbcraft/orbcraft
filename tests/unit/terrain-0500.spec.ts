import {describe, expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {shadeElevationGrid} from '../../src/terrain/shade'
import {releaseShadeWorkers, shadeElevationGridAsync, shadeElevationGridReport} from '../../src/terrain/shadeAsync'
import {geographicTiling, geometricErrorTable, levelGeometricError, measureGeometricError, selectTiles, streamingViewAt, webMercatorTiling} from '../../src/terrain/streaming'
import {visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {fastInverse, registerRowInverse} from '../../src/terrain/fastInverse'
import {cylinderRowInverse, cylinderRowInverseIds, cylinderRowInverseWith} from '../../src/projections/rowInverse'

const R = 6_371_000

function grid(width: number, height: number, plain = false) {
  const values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    values[y * width + x] = 3000 * Math.sin(x / 7) * Math.cos(y / 5) + 900 * Math.sin((x + 2 * y) / 31) - 300
  values[17] = NaN
  values[width * 9 + 3] = -9999
  return {width, height, values: plain ? Array.from(values) : values, bounds: [-180, -90, 180, 90] as [number, number, number, number], noData: -9999}
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

describe('shadeElevationGridAsync (0.50)', () => {
  const options = {radiusM: R, registration: 'cell' as const, seaLevelM: 10, shadeSea: true}

  test('page bands give the pixels of shadeElevationGrid, for any band height and a plain array', async () => {
    for (const plain of [false, true]) {
      const g = grid(97, 61, plain), reference = shadeElevationGrid(g, options)
      for (const bandRows of [1, 2, 7, 60, 61, 500]) {
        const {pixels, report} = await shadeElevationGridReport(g, options, {workers: false, bandRows})
        expect(report.mode).toBe('page')
        expect(report.bands).toBe(Math.ceil(61 / Math.min(61, bandRows)))
        expect(same(pixels, reference)).toBe(true)
      }
    }
  })

  test('Worker bands give the same pixels', async () => {
    const g = grid(128, 90), reference = shadeElevationGrid(g, {...options, hillshade: true})
    try {
      const {pixels, report} = await shadeElevationGridReport(g, options, {workers: 2, bandRows: 13})
      expect(same(pixels, reference)).toBe(true)
      if (typeof Worker === 'function') expect(report.mode).toBe('workers')
    } finally {
      releaseShadeWorkers()
    }
  })

  test('a Worker that does not start falls back to the page', async () => {
    const g = grid(40, 30), reference = shadeElevationGrid(g, options)
    const {pixels, report} = await shadeElevationGridReport(g, options, {workers: 2, createWorker: () => null})
    releaseShadeWorkers()
    expect(report.mode).toBe('page')
    expect(same(pixels, reference)).toBe(true)
  })

  test('an aborted signal rejects with its reason', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await expect(shadeElevationGridAsync(grid(20, 20), options, {signal: controller.signal})).rejects.toThrow('stop')
    const late = new AbortController()
    const pending = shadeElevationGridAsync(grid(64, 256), options, {workers: false, bandRows: 1, signal: late.signal})
    late.abort(new Error('late'))
    await expect(pending).rejects.toThrow('late')
  })
})

describe('per-dataset geometric error (0.50)', () => {
  test('levelGeometricError with the defaults is the error selectTiles uses', () => {
    for (const tiling of [geographicTiling(), webMercatorTiling()]) {
      const options = {tiling, radiusM: R, maxLevel: 14, maxTiles: 400}
      const view = streamingViewAt(R, 10, 45, 20_000, 1000)
      const plain = selectTiles(view, options)
      const explicit = selectTiles(view, {...options, geometricError: levelGeometricError({radiusM: R, rootColumns: tiling.rootColumns})})
      expect(explicit).toEqual(plain)
    }
  })

  test('a coarser dataset (larger error) selects finer tiles; a table halves past its end', () => {
    const tiling = geographicTiling(), view = streamingViewAt(R, 10, 45, 50_000, 1000)
    const base = selectTiles(view, {tiling, radiusM: R, maxLevel: 16})
    const terrarium = selectTiles(view, {tiling, radiusM: R, maxLevel: 16, geometricError: levelGeometricError({radiusM: R, rootColumns: 2, tileSamples: 256})})
    expect(Math.max(...terrarium.tiles.map(t => t.tile.level))).toBeLessThan(Math.max(...base.tiles.map(t => t.tile.level)))
    const table = geometricErrorTable([1000, 400, 120])
    expect([0, 1, 2, 3, 4].map(table)).toEqual([1000, 400, 120, 60, 30])
    expect(() => geometricErrorTable([])).toThrow()
    expect(() => geometricErrorTable([1, NaN])).toThrow()
  })

  test('measureGeometricError: zero for a plane, the bump for a peak the coarse grid misses', () => {
    const plane = (w: number, h: number) => ({width: w, height: h, values: Float64Array.from({length: w * h}, (_, i) => 2 * (i % w) + 3 * Math.floor(i / w) * (w - 1) / (h - 1))})
    const coarse = plane(5, 5)
    const fine = {width: 9, height: 9, values: Float64Array.from({length: 81}, (_, i) => 2 * (i % 9) / 2 + 3 * Math.floor(i / 9) / 2)}
    expect(measureGeometricError(coarse, fine)).toBeLessThan(1e-12)
    fine.values[4 * 9 + 5] += 37
    expect(measureGeometricError(coarse, fine)).toBeCloseTo(37, 9)
  })
})

describe('row inverse skips the outside of the map (0.50)', () => {
  const viewport = {width: 320, height: 180}
  const scan = (id: string, camera: {longitude: number; latitude: number; zoom: number}) => {
    const projection = createProjection(id as never, camera, viewport)
    const out: number[] = []
    visitProjectedPixels(projection, id as never, {camera, viewport, width: viewport.width, height: viewport.height, inverse: fastInverse}, (offset, p) => { out.push(offset, p[0], p[1]) })
    return out
  }
  const withFactory = (factory: typeof cylinderRowInverse, run: () => number[]) => {
    const removals = cylinderRowInverseIds.map(id => registerRowInverse(id, factory))
    try { return run() } finally { for (const remove of removals) remove() }
  }

  test('the default plan visits the same pixels with the same coordinates as the 0.49 plan', async () => {
    for (const id of cylinderRowInverseIds) (await import(`../../src/projections/by-id/${id}.ts`)).register()
    for (const id of cylinderRowInverseIds) for (const camera of [{longitude: 0, latitude: 0, zoom: 0.6}, {longitude: 40, latitude: 10, zoom: 1.2}, {longitude: -120, latitude: 0, zoom: 2.5}]) {
      const old = withFactory(cylinderRowInverseWith({skipOutside: false}), () => scan(id, camera))
      const now = withFactory(cylinderRowInverse, () => scan(id, camera))
      expect(now.length).toBe(old.length)
      expect(same(now, old)).toBe(true)
    }
  })
})
