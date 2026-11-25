import type {Bounds} from '../core/types'
import type {GeoTIFFImage} from 'geotiff'
import {defineElevationGrid, type ElevationGrid} from '../terrain/grid'
export interface GridRequest {bounds: Bounds; width: number; height: number; signal?: AbortSignal}
export interface ElevationSource {id: string; read(request: GridRequest): Promise<ElevationGrid>}

async function rasterTransform(image: GeoTIFFImage) {
  const matrix = image.getFileDirectory().getValue('ModelTransformation')
  if (matrix) return [matrix[0], matrix[1], matrix[3], matrix[4], matrix[5], matrix[7]]
  const [dx, dy] = image.getResolution(), [tie] = await image.getTiePoints()
  return [dx, 0, tie.x - tie.i * dx, 0, dy, tie.y - tie.j * dy]
}

function rasterNoData(image: GeoTIFFImage, raster: ArrayLike<number>, inherited: number | null = null) {
  const noData = image.getGDALNoData() ?? inherited
  return noData !== null && raster instanceof Float32Array ? Math.fround(noData) : noData
}

const pixelTolerance = 1e-9

function snapRasterCoordinate(value: number) {
  const nearestHalfPixel = Math.round(value * 2) / 2
  return Math.abs(value - nearestHalfPixel) <= pixelTolerance ? nearestHalfPixel : value
}

/** Source CRS must match the supplied body-fixed bounds; reprojection is explicit. */
export function cogSource(url: string, sample = 0): ElevationSource {
  return {id: url, async read(request) {
    const {bounds, width, height, signal} = request
    const values = new Float32Array(width * height).fill(NaN)
    const grid = defineElevationGrid({bounds, width, height, values})
    const [west, south, east, north] = bounds
    const lonStep = (east - west) / (width - 1), latStep = (north - south) / (height - 1)
    const {fromUrl} = await import('geotiff')
    const tiff = await fromUrl(url, {}, signal)
    const base = await tiff.getImage()
    const [a, b, originX, c, d, originY] = await rasterTransform(base)
    const determinant = a * d - b * c
    if (!Number.isFinite(determinant) || determinant === 0) throw new Error('Invalid GeoTIFF affine transform')
    if (!Number.isInteger(sample) || sample < 0 || sample >= base.getSamplesPerPixel()) throw new RangeError(`Invalid sample index '${sample}'`)

    const pixelIsPoint = base.getGeoKeys()?.GTRasterTypeGeoKey === 2
    let image = base
    // Area overviews cover the same extent as the base raster. Only downsample
    // to an overview that still resolves the output spacing on both axes.
    if (!pixelIsPoint && b === 0 && c === 0 && lonStep >= Math.abs(a) && latStep >= Math.abs(d)) {
      const count = await tiff.getImageCount()
      for (let i = 1; i < count; i++) {
        const overview = await tiff.getImage(i), tags = overview.getFileDirectory()
        if (tags.getValue('SubfileType') !== 2 && !((tags.getValue('NewSubfileType') ?? 0) & 1)) continue
        if (overview.getSamplesPerPixel() !== base.getSamplesPerPixel()) continue
        if (Math.abs(a) * base.getWidth() / overview.getWidth() <= lonStep && Math.abs(d) * base.getHeight() / overview.getHeight() <= latStep && overview.getWidth() * overview.getHeight() < image.getWidth() * image.getHeight()) image = overview
      }
    }
    const sourceWidth = image.getWidth(), sourceHeight = image.getHeight()
    const xScale = sourceWidth / base.getWidth(), yScale = sourceHeight / base.getHeight()
    const offset = pixelIsPoint ? 0 : 0.5
    const project = (lon: number, lat: number) => {
      const x = lon - originX, y = lat - originY
      return [snapRasterCoordinate((d * x - b * y) / determinant * xScale - offset), snapRasterCoordinate((a * y - c * x) / determinant * yScale - offset)]
    }
    const corners = [project(west, north), project(east, north), project(west, south), project(east, south)]
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y)
    const minX = Math.max(0, Math.floor(Math.min(...xs))), minY = Math.max(0, Math.floor(Math.min(...ys)))
    const maxX = Math.min(sourceWidth - 1, Math.ceil(Math.max(...xs))), maxY = Math.min(sourceHeight - 1, Math.ceil(Math.max(...ys)))
    if (minX > maxX || minY > maxY) return grid
    const stride = maxX - minX + 1
    const raster = await image.readRasters({window: [minX, minY, maxX + 1, maxY + 1], samples: [sample], interleave: true, signal})
    const noData = rasterNoData(image, raster, base.getGDALNoData())
    const read = (x: number, y: number) => {
      const value = raster[(y - minY) * stride + x - minX]
      return value === noData || !Number.isFinite(value) ? NaN : value
    }
    for (let row = 0; row < height; row++) {
      const lat = row === height - 1 ? south : north - row * latStep
      for (let column = 0; column < width; column++) {
        const lon = column === width - 1 ? east : west + column * lonStep
        const [sourceX, sourceY] = project(lon, lat)
        if (sourceX < -offset || sourceX > sourceWidth - 1 + offset || sourceY < -offset || sourceY > sourceHeight - 1 + offset) continue
        const x = Math.max(0, Math.min(sourceX, sourceWidth - 1)), y = Math.max(0, Math.min(sourceY, sourceHeight - 1))
        const left = Math.floor(x), right = Math.ceil(x), top = Math.floor(y), bottom = Math.ceil(y)
        const upper = read(left, top) * (1 - (x - left)) + read(right, top) * (x - left)
        const lower = read(left, bottom) * (1 - (x - left)) + read(right, bottom) * (x - left)
        values[row * width + column] = upper * (1 - (y - top)) + lower * (y - top)
      }
    }
    return grid
  }}
}
export async function decodeGeoTiff(buffer: ArrayBuffer, bounds: Bounds): Promise<ElevationGrid> {
  const {fromArrayBuffer} = await import('geotiff')
  const tiff = await fromArrayBuffer(buffer), image = await tiff.getImage(), raster = await image.readRasters({samples: [0], interleave: true})
  const noData = rasterNoData(image, raster)
  return defineElevationGrid({width: image.getWidth(), height: image.getHeight(), values: Float32Array.from(raster, value => value === noData || !Number.isFinite(value) ? NaN : value), bounds})
}
export function pmtilesSource(url: string) {
  const archive = import('pmtiles').then(({PMTiles}) => new PMTiles(url))
  return {id: url, async read(z: number, x: number, y: number, signal?: AbortSignal) {const tile = await (await archive).getZxy(z, x, y, signal); return tile ? {data: tile.data, cacheControl: tile.cacheControl, expires: tile.expires} : null}, header: async () => (await archive).getHeader()}
}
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
