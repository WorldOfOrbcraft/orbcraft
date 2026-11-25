import {geoDistance} from 'd3-geo'
import {expect, it} from 'vitest'
import {paintTerrain, type TerrainBrush} from '../../src/editor/brush'
import {gridEditRuns, sampleElevation, type ElevationGrid} from '../../src/terrain/grid'
import type {LonLat, Planet} from '../../src/core/types'

const planet: Planet = {id: 'brush-test', name: 'Brush test', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'}
const brush: TerrainBrush = {mode: 'raise', radiusM: 400000, strengthM: 100}

it('samples exact nodes and edges without consulting zero-weight missing neighbors', () => {
  const grid: ElevationGrid = {width: 3, height: 3, bounds: [-1, -1, 1, 1], noData: -999,
    values: new Float32Array([10, 20, NaN, 30, 40, -999, NaN, -999, -999])}
  expect(sampleElevation(grid, 0, 0)).toBe(40)
  expect(sampleElevation(grid, -0.5, 0)).toBe(35)
  expect(sampleElevation(grid, 0, 0.5)).toBe(30)
  expect(sampleElevation(grid, 0.5, 0)).toBeNull()
})

function reference(grid: ElevationGrid, center: LonLat, brush: TerrainBrush) {
  const values = grid.values.slice(), [west, south, east, north] = grid.bounds
  const latitudeRadius = brush.radiusM / planet.radiusM * 180 / Math.PI
  for (let y = 0; y < grid.height; y++) {
    const latitude = north - y / (grid.height - 1) * (north - south)
    if (Math.abs(latitude - center[1]) > latitudeRadius) continue
    for (let x = 0; x < grid.width; x++) {
      const i = y * grid.width + x, value = values[i]
      if (!Number.isFinite(value) || value === grid.noData) continue
      const distance = geoDistance(center, [west + x / (grid.width - 1) * (east - west), latitude]) * planet.radiusM
      if (distance >= brush.radiusM) continue
      const delta = brush.strengthM * (1 - distance / brush.radiusM) ** 2, target = (brush.targetM ?? 0) - value
      values[i] = value + (brush.mode === 'flatten' ? Math.sign(target) * Math.min(Math.abs(target), delta) : brush.mode === 'raise' ? delta : -delta)
    }
  }
  return values
}

it('matches a geodesic reference across seams, poles, regional bounds and brush modes', () => {
  const global: ElevationGrid = {width: 129, height: 65, values: new Float32Array(129 * 65).fill(30), bounds: [-180, -90, 180, 90], noData: -999}
  global.values[0] = NaN
  global.values[64 * 129] = -999
  const regional: ElevationGrid = {...global, bounds: [160, -35, 210, 50]}
  for (const grid of [global, regional]) {
    for (const center of [[0, 0], [179, 0], [-179, 3], [-80, 89], [0, -90]] as LonLat[]) {
      for (const mode of ['raise', 'lower', 'flatten'] as const) {
        for (const radiusM of [1, 400000, 21000000]) {
          const settings = {...brush, mode, radiusM}
          expect(paintTerrain(grid, planet, center, settings).values).toEqual(reference(grid, center, settings))
        }
      }
    }
  }
  expect(paintTerrain(global, planet, [0, 0], {...brush, strengthM: 0})).toBe(global)
})

it('describes only changed texels and binds a patch to its exact source snapshot', () => {
  const base: ElevationGrid = {width: 2049, height: 1025, values: new Float32Array(2049 * 1025).fill(30), bounds: [-180, -90, 180, 90]}
  const next = paintTerrain(base, planet, [179, 0], brush)
  const patched = base.values.slice()
  const runs = gridEditRuns(base, next)!
  for (const {start, count} of runs) patched.set(next.values.subarray(start, start + count), start)
  expect(Buffer.from(patched.buffer).equals(Buffer.from(next.values.buffer))).toBe(true)
  expect(runs.every(({start, count}) => start % base.width + count <= base.width)).toBe(true)
  expect(runs.reduce((sum, run) => sum + run.count, 0)).toBeLessThan(1500)
  expect(next.dirtyRegion).toMatchObject({x: 0, width: base.width})
  expect(base.values[512 * base.width]).toBe(30)
  expect(gridEditRuns({...base}, next)).toBeUndefined()
  expect(gridEditRuns(next, base)).toBeUndefined()
  expect(gridEditRuns(base, paintTerrain(next, planet, [0, 10], brush))).toBeUndefined()
})

it('measures small-brush edits on a 4097 × 2049 grid', () => {
  const grid: ElevationGrid = {width: 4097, height: 2049, values: new Float32Array(4097 * 2049).fill(30), bounds: [-180, -90, 180, 90]}
  const center: LonLat = [179, 0], settings = {...brush, radiusM: 200000}
  const before: number[] = [], after: number[] = []
  for (let i = 0; i < 8; i++) {
    let start = performance.now()
    const expected = reference(grid, center, settings)
    if (i) before.push(performance.now() - start)
    start = performance.now()
    const result = paintTerrain(grid, planet, center, settings)
    if (i) after.push(performance.now() - start)
    expect(Buffer.from(result.values.buffer).equals(Buffer.from(expected.buffer))).toBe(true)
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[3].toFixed(2)
  console.log(`4097 × 2049, 200 km at 179°E, median over 7 runs: latitude scan ${median(before)} ms; spherical cap ${median(after)} ms`)
})
