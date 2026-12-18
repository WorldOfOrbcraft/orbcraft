import {expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection'
import {mapCameras} from '../../src/view/mapCameras'
import {packElevationPalette, renderElevationPalette, renderElevationPaletteSliced, writeShadedElevationColor} from '../../src/terrain/palette'
import {RasterProjectionCache, visitProjectedPixels} from '../../src/terrain/projectedPixels'
import {sampleElevation} from '../../src/terrain/grid'
import type {ProjectionId} from '../../src/core/types'

// 0.30 terrain and performance (docs/terrain-perf-0300.md): a page that paints a palette with its own lookup cache and
// a shade function, on the projection its camera view made, gets the bytes of the per-pixel reference.

let seed = 3000
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const grid = {width: 73, height: 37, bounds: [-180, -90, 180, 90] as [number, number, number, number],
  values: Float32Array.from({length: 73 * 37}, (_, i) => i % 17 === 0 ? NaN : Math.sin(i / 7) * 9000 + Math.cos(i / 61) * 4000)}
const shadeGrid = {...grid, values: Float32Array.from({length: 73 * 37}, (_, i) => (i * 37 % 101) / 60)}
const stops: [number, [number, number, number]][] = [[-8000, [62, 24, 16]], [-2000, [156, 70, 36]], [0, [190, 104, 54]], [4000, [222, 158, 98]], [9000, [252, 238, 222]]]

/** The reference: every visited pixel through the shared writer (`writeShadedElevationColor`). */
function reference(projection: ReturnType<typeof createProjection>, kind: ProjectionId, frame: {viewport: {width: number, height: number}, width: number, height: number}, shade: (lon: number, lat: number) => number) {
  const rgba = new Uint8ClampedArray(frame.width * frame.height * 4), packed = packElevationPalette(stops)
  visitProjectedPixels(projection, kind, frame, (offset, p) => {
    const elevation = sampleElevation(grid, p[0], p[1])
    if (elevation !== null) writeShadedElevationColor(packed, elevation, shade(p[0], p[1]), rgba, offset)
  })
  return rgba
}

test('the palette render keeps the bytes of the shared writer, with page caches, shades past 0–1 and slices (0.30)', async () => {
  const kinds: ProjectionId[] = ['orthographic', 'equal-earth', 'equirectangular', 'natural-earth', 'mercator']
  for (let i = 0; i < 15; i++) {
    const kind = kinds[i % kinds.length], viewport = {width: 400 + i, height: 240 + 2 * i}
    const camera = {longitude: random() * 360 - 180, latitude: random() * 140 - 70, zoom: random() * 3}
    const frame = {viewport, width: 140 + i, height: 84 + i}
    // Shades below 0, above 1 (clamped by the array), a NaN (stored as 0) and the grid's own.
    const shade = (lon: number, lat: number) => {const s = sampleElevation(shadeGrid, lon, lat); return s === null ? 0.7 : s > 1.6 ? NaN : s * 1.8 - 0.3}
    const expected = reference(createProjection(kind, camera, viewport), kind, frame, shade)
    const projection = mapCameras(kind).project(camera, viewport), cache = new RasterProjectionCache(1 << 20)
    const request = {projection, projectionId: kind, ...frame, shade}
    for (let pass = 0; pass < 3; pass++) {
      // A new key scans, the second retains, the third reads the lookup.
      expect({kind, pass, equal: Buffer.from(renderElevationPalette(grid, request, stops, cache, 'k' + i).buffer).equals(Buffer.from(expected.buffer))}).toEqual({kind, pass, equal: true})
    }
    const sliced = await renderElevationPaletteSliced(grid, request, stops, {budgetMs: 0, rows: 5})
    expect(Buffer.from(sliced.buffer).equals(Buffer.from(expected.buffer))).toBe(true)
  }
})
