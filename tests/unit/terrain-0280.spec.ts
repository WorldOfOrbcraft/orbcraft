import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import type {ElevationGrid} from '../../src/core/types'
import {packElevationPalette, packedElevationColor, renderElevationPalette, renderElevationPaletteSliced,
  shadedChannel, writeShadedElevationColor, type ElevationPaletteRequest} from '../../src/terrain/palette'

test('RGB interpolation preserves channel arithmetic, rounding and saturation', () => {
  for (const stops of [packElevationPalette([[0, [1.5, 2.5, 255]]]),
    packElevationPalette([[-7, [19, 251, 2]], [0, [250, 45, 62]], [13, [7, 93, 255]]])]) {
    for (const h of [-Infinity, -10, -7, -3.25, 0, 1.5, 13, 21, Infinity, NaN]) {
      const color = packedElevationColor(stops, h, new Float64Array(3))
      expect([...color]).toEqual([1, 2, 3].map(channel => shadedChannel(stops, h, channel, 1)))
      for (const shade of [-Infinity, -1, 0, .5, 1, 1.71, Infinity, NaN]) {
        const channels = [1, 2, 3].map(channel => shadedChannel(stops, h, channel, shade))
        const rounded = new Uint8ClampedArray(6), truncated = new Uint8Array(6)
        writeShadedElevationColor(stops, h, shade, rounded, 1)
        writeShadedElevationColor(stops, h, shade, truncated, 1)
        expect(rounded).toEqual(new Uint8ClampedArray([0, ...channels, 255, 0]))
        expect(truncated).toEqual(new Uint8Array([0, ...channels.map(c => Math.max(0, Math.min(255, c))), 255, 0]))
      }
    }
  }
})

test('sliced palette raster matches synchronous limb and no-data pixels, and honors abort', async () => {
  const grid: ElevationGrid = {width: 3, height: 3, bounds: [-180, -90, 180, 90], noData: -9999,
    values: Float32Array.of(-3000, 500, 2500, -900, 500, 1800, 0, -9999, 300)}
  const viewport = {width: 80, height: 48}
  const projectionId = 'orthographic', projection = createProjection(projectionId, {longitude: 155, latitude: 10, zoom: 1}, viewport).scale(20)
  const request: ElevationPaletteRequest = {...viewport, viewport, projectionId, projection, shade: (lon: number) => (lon + 180) / 180}
  const expected = renderElevationPalette(grid, request, 'relief')
  expect(expected.some((value, i) => i % 4 === 3 && value === 255)).toBe(true)
  expect(expected.some((value, i) => i % 4 === 3 && value === 0)).toBe(true)
  expect(await renderElevationPaletteSliced(grid, request, 'relief', {rows: 3})).toEqual(expected)
  const controller = new AbortController(), reason = new Error('new raster requested')
  const cancelled = renderElevationPaletteSliced(grid, {...request, shade: () => {
    controller.abort(reason)
    return 1
  }}, 'relief', {rows: 3, signal: controller.signal})
  await expect(cancelled).rejects.toBe(reason)
})
