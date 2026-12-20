import type {Bounds} from '../core/types'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'
import {decodeTerrainRgba, type TerrainEncoding} from './terrainTiles'
import {decodePng, isPng, pngToRgba, PngError, type PngImage} from './png'
import {toMetres, type ElevationMetadata} from './units'

export {decodePng, isPng, pngToRgba, PngError, type PngImage}

/**
 * Elevation tiles stored in image pixels.
 * - `terrarium` (Mapzen/Tilezen): h = R·256 + G + B/256 − 32768 m.
 * - `terrain-rgb` or its alias `mapbox` (Mapbox Terrain-RGB v1): h = −10000 + (R·65536 + G·256 + B)·0.1 m.
 * - `grey16`: one 16-bit grey sample per pixel, h = sample · scale + offset in `unit` (heightmaps of game engines and
 *   many authored worlds); `nodata` names the empty sample.
 * Terrarium and Terrain-RGB are defined in metres; a pixel with alpha 0 is missing (NaN).
 */
export type DemEncoding = TerrainEncoding | 'mapbox' | 'grey16'

export interface DemTile {
  readonly width: number
  readonly height: number
  /** Metres, rows north to south; NaN where missing. */
  readonly values: Float32Array
  readonly encoding: DemEncoding
  readonly unit: 'metre'
}

export interface DecodedPixels {width: number; height: number; rgba: Uint8ClampedArray | Uint8Array}

export interface DemDecodeOptions extends Pick<ElevationMetadata, 'scale' | 'offset' | 'unit' | 'nodata'> {
  /**
   * Decoder for formats other than PNG (WebP, lossless AVIF). Default in browsers: `createImageBitmap` and a 2D
   * canvas with colour-space conversion and premultiplication turned off. Lossy formats (JPEG, lossy WebP) do not
   * keep heights and should not hold encoded DEMs.
   */
  readonly decodeImage?: (bytes: Uint8Array, signal?: AbortSignal) => Promise<DecodedPixels>
  readonly signal?: AbortSignal
}

async function decodeWithCanvas(bytes: Uint8Array, signal?: AbortSignal): Promise<DecodedPixels> {
  if (typeof createImageBitmap !== 'function') throw new PngError('Only PNG decodes without createImageBitmap; pass decodeImage for other formats')
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'})
  try {
    signal?.throwIfAborted()
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(bitmap.width, bitmap.height)
      : Object.assign(document.createElement('canvas'), {width: bitmap.width, height: bitmap.height})
    const context = canvas.getContext('2d', {willReadFrequently: true}) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!context) throw new Error('A 2D canvas is not available')
    context.drawImage(bitmap, 0, 0)
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height)
    return {width: image.width, height: image.height, rgba: image.data}
  } finally {
    bitmap.close()
  }
}

/** Decode an image-encoded elevation tile into metres. PNG decodes without a canvas everywhere. */
export async function decodeDemTile(input: ArrayBuffer | Uint8Array, encoding: DemEncoding, options: DemDecodeOptions = {}): Promise<DemTile> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  options.signal?.throwIfAborted()
  if (encoding === 'grey16') {
    if (!isPng(bytes)) throw new PngError('grey16 tiles must be 16-bit PNG')
    const png = await decodePng(bytes)
    if (png.bitDepth !== 16 || (png.colorType !== 0 && png.colorType !== 4)) throw new PngError('grey16 tiles must be 16-bit grey PNG')
    const count = png.width * png.height
    const grey = png.channels === 1 ? png.samples : Uint16Array.from({length: count}, (_, i) => png.samples[i * 2])
    const values = toMetres(grey, {unit: options.unit, scale: options.scale, offset: options.offset, nodata: options.nodata})
    if (png.channels === 2) for (let i = 0; i < count; i++) if (!png.samples[i * 2 + 1]) values[i] = Number.NaN
    return {width: png.width, height: png.height, values, encoding, unit: 'metre'}
  }
  const pixels = isPng(bytes) ? await decodePng(bytes).then(png => ({width: png.width, height: png.height, rgba: pngToRgba(png)}))
    : await (options.decodeImage ?? decodeWithCanvas)(bytes, options.signal)
  options.signal?.throwIfAborted()
  const terrain: TerrainEncoding = encoding === 'mapbox' ? 'terrain-rgb' : encoding
  return {width: pixels.width, height: pixels.height, values: decodeTerrainRgba(pixels.rgba, terrain), encoding, unit: 'metre'}
}

/**
 * The tile as an `ElevationGrid` whose nodes are the pixel centres of a tile covering `bounds` (a pixel-is-area tile:
 * the grid bounds shrink by half a pixel on each side). Equal-angle tiles only; Web Mercator tiles go through
 * `mosaicTerrainTiles` of `./data/terrain-tiles`, which resamples latitude.
 */
export function demTileGrid(tile: DemTile, tileBounds: Bounds): ElevationGrid {
  const [west, south, east, north] = tileBounds
  const dx = (east - west) / tile.width / 2, dy = (north - south) / tile.height / 2
  return defineElevationGrid({width: tile.width, height: tile.height, values: tile.values, bounds: [west + dx, south + dy, east - dx, north - dy]})
}
