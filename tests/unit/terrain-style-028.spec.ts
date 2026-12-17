import {expect, test} from 'bun:test'
import type {ElevationGrid} from '../../src/core/types'
import {renderTerrain, shadeTerrainPoints, type TerrainFrame, type TerrainStyle} from '../../src/terrain/render'
import {createSurfaceMaterial, MAX_GPU_PALETTE_STOPS} from '../../src/three/material'
import type {ElevationPalette} from '../../src/terrain/palette'

const grid: ElevationGrid = {width: 5, height: 5, bounds: [-2, -2, 2, 2],
  values: Float32Array.from({length: 25}, (_, i) => -1000 + (i % 5) * 500), noData: -9999}
const style: TerrainStyle = {seaLevelM: 250, exaggeration: 20, hillshade: true, palette: [[0, [200, 160, 100]]]}
const planet = {id: 'style', name: 'Style', radiusM: 1000000, coordinates: 'body-fixed-east-north-degrees'} as const
const points = [0, 0, 1, 0, 3, 0]

test('CPU shading uses the sea level and keeps slope, no-data and explicit backend semantics', () => {
  const options = {...style, radiusM: planet.radiusM}
  const dry = shadeTerrainPoints(grid, points, options, 'ts')
  const wet = shadeTerrainPoints(grid, points, {...options, shadeSea: true}, 'ts')
  expect(dry.slice(0, 4)).toEqual(Uint8ClampedArray.of(200, 160, 100, 255))
  expect(wet[0]).toBeLessThan(dry[0])
  expect(wet.slice(4, 8)).toEqual(dry.slice(4, 8))
  expect(wet.slice(8)).toEqual(new Uint8ClampedArray(4))
  expect(shadeTerrainPoints(grid, points, {...options, shadeSea: true})).toEqual(wet)
  expect(() => shadeTerrainPoints(grid, points, {...options, shadeSea: true}, 'wasm')).toThrow('does not support underwater hillshade')
  expect(shadeTerrainPoints(grid, points, {...options, shadeSea: true, hillshade: false}, 'wasm'))
    .toEqual(shadeTerrainPoints(grid, points, {...options, hillshade: false}, 'wasm'))
  const hole = {...grid, values: grid.values.slice()}
  hole.values[12] = grid.noData!
  expect(shadeTerrainPoints(hole, points, {...options, shadeSea: true}).slice(0, 4)).toEqual(new Uint8ClampedArray(4))
})

test('the normal projected raster honors the underwater style and restores land-only shading', () => {
  const viewport = {width: 41, height: 41}
  const frame: TerrainFrame = {...viewport, viewport, id: 1, planet, projection: 'mercator',
    camera: {longitude: 0, latitude: 0, zoom: 5}, style}
  const center = 4 * (20 * frame.width + 20)
  const dry = renderTerrain(grid, frame), wet = renderTerrain(grid, {...frame, style: {...style, shadeSea: true}})
  expect(wet[center]).toBeLessThan(dry[center])
  expect(wet[center + 3]).toBe(255)
  expect(renderTerrain(grid, {...frame, style: {...style, shadeSea: false}})).toEqual(dry)
})

test('palette capacity differences are explicit between the CPU and GLSL', () => {
  const palette: ElevationPalette = Array.from({length: MAX_GPU_PALETTE_STOPS + 1}, (_, i) => [i, [i, 0, 0]])
  const surface = createSurfaceMaterial()
  try {
    surface.setTerrainStyle({palette: palette.slice(0, MAX_GPU_PALETTE_STOPS)})
    expect(() => surface.setTerrainStyle({palette})).toThrow(`up to ${MAX_GPU_PALETTE_STOPS} palette stops`)
    expect(shadeTerrainPoints(grid, [1, 0], {radiusM: planet.radiusM, palette, hillshade: false})).toEqual(Uint8ClampedArray.of(MAX_GPU_PALETTE_STOPS, 0, 0, 255))
  } finally {surface.dispose()}
})
