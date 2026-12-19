import type {Bounds} from '../core/types'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'
export function xyzSource(template: string) {
  return {async read(z: number, x: number, y: number, signal?: AbortSignal): Promise<ImageBitmap> {
    const response = await fetch(template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), {signal})
    if (!response.ok) throw Error(`Tile request failed: ${response.status}`)
    return createImageBitmap(await response.blob())
  }}
}
/** Terrain-RGB and Terrarium store metres, not normalized colour values. */
export function decodeElevationPixels(rgba: Uint8ClampedArray, width: number, height: number, bounds: Bounds, encoding: 'terrain-rgb' | 'terrarium'): ElevationGrid {
  if (rgba.length !== width * height * 4) throw Error('Invalid elevation image dimensions')
  const values = new Float32Array(width * height)
  for (let i = 0; i < values.length; i++) {const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2]; values[i] = !rgba[4 * i + 3] ? NaN : encoding === 'terrain-rgb' ? -10000 + (r * 65536 + g * 256 + b) * .1 : r * 256 + g + b / 256 - 32768}
  return defineElevationGrid({width, height, values, bounds})
}
