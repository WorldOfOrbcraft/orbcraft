import {createProjection} from '../../src/core/projection'
import type {ElevationGrid} from '../../src/core/types'
import {renderElevationPalette} from '../../src/terrain/palette'
import {RasterProjectionCache} from '../../src/terrain/projectedPixels'
import {shadeTerrainPoints} from '../../src/terrain/render'

const width = 720, height = 360
const grid: ElevationGrid = {width, height, bounds: [-180, -90, 180, 90],
  values: Float32Array.from({length: width * height}, (_, i) => i % 199 === 0 ? NaN : 3800 * Math.sin(i / 53))}
const shade = {...grid, values: Float32Array.from(grid.values, h => .8 + h / 10000)}
const viewport = {width, height}
const projection = createProjection('equal-earth', {longitude: 170, latitude: 25, zoom: 1}, viewport)
const cache = new RasterProjectionCache()
const request = {width, height, viewport, projection, projectionId: 'equal-earth' as const, shade}
const points = Float64Array.from({length: 2 * width * height}, (_, i) => i % 2
  ? 89 - 178 * Math.floor(i / (2 * width)) / height : -180 + 360 * (i / 2 % width) / width)

function measure(label: string, paint: () => Uint8ClampedArray) {
  let pixels = paint()
  for (let i = 0; i < 8; i++) pixels = paint()
  const times = Array.from({length: 17}, () => {
    const start = performance.now()
    pixels = paint()
    return performance.now() - start
  }).sort((a, b) => a - b)
  let checksum = 2166136261
  for (const byte of pixels) checksum = Math.imul(checksum ^ byte, 16777619)
  console.log(`${label}: ${times[8].toFixed(2)} ms median; checksum ${checksum >>> 0}`)
}

measure('cached projection with aligned shade grid', () => renderElevationPalette(grid, request, 'relief', cache, 'view'))
measure('TS point shading with hillshade', () => shadeTerrainPoints(grid, points, {radiusM: 6371000}, 'ts'))
