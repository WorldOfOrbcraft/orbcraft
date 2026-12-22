import type {NativePage} from './rasterPages'
import type {Bounds} from '../core/types'
import type {GeoTIFF, GeoTIFFImage} from 'geotiff'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'
import {ByteCache, HttpRangeReader, type HttpRange, type HttpRangeReaderOptions} from './cache'
import type {CogOpenOptions, ElevationSource} from './cogTypes'
import {tryDecodeTiffStrips} from './tiffStrips'
// Declared in ./cogTypes so the data barrel's declarations never reach this file's geotiff peer types.
export type {CogOpenOptions, ElevationSource, GridRequest} from './cogTypes'

// Keep the optional peer out of module evaluation, including in a bundled data barrel.
function rangeClient({BaseResponse, BaseClient}: typeof import('geotiff')) {
  class RangeResponse extends BaseResponse {
    private readonly range: HttpRange
    constructor(result: HttpRange) {
      super()
      this.range = result
    }
    get status() { return 206 }
    getHeader(name: string) {
      if (name.toLowerCase() === 'content-range') return `bytes ${this.range.start}-${this.range.end}/${this.range.total}`
      return undefined
    }
    async getData() { return this.range.bytes.buffer }
  }

  class RangeClient extends BaseClient {
    private readonly reader: HttpRangeReader
    constructor(url: string, options?: HttpRangeReaderOptions) {
      super(url)
      this.reader = new HttpRangeReader(url, {
        conditional: false,
        maxReadBytes: Number.MAX_SAFE_INTEGER,
        ...options,
      })
    }
    async request(options: RequestInit = {}) {
      const rangeHeader = new Headers(options.headers).get('range')
      const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader ?? '')
      if (!match) throw new Error('COG requests require a byte range')
      return new RangeResponse(await this.reader.read(Number(match[1]), Number(match[2]), options.signal ?? undefined))
    }
  }
  return RangeClient
}

/** Open a range-addressable TIFF. By default the client sends only Range, including across origins. */
export async function openCog(url: string, {range, blockSize, cacheSize, signal}: CogOpenOptions = {}): Promise<GeoTIFF> {
  signal?.throwIfAborted()
  const sourceOptions = {allowFullFile: false, blockSize, cacheSize}
  const tiff = await import('geotiff')
  signal?.throwIfAborted()
  const RangeClient = rangeClient(tiff)
  return tiff.fromCustomClient(new RangeClient(url, range), sourceOptions, signal)
}

async function rasterTransform(image: GeoTIFFImage | NativePage) {
  const matrix = image.getFileDirectory().getValue('ModelTransformation')
  if (matrix && typeof matrix !== 'number') return [matrix[0], matrix[1], matrix[3], matrix[4], matrix[5], matrix[7]]
  if (!('getTiePoints' in image)) throw Error('Missing GeoTIFF transform')
  const [dx, dy] = image.getResolution(), [tie] = await image.getTiePoints()
  return [dx, 0, tie.x - tie.i * dx, 0, dy, tie.y - tie.j * dy]
}

function rasterNoData(image: GeoTIFFImage | NativePage, raster: ArrayLike<number>, inherited: number | null = null) {
  const noData = image.getGDALNoData() ?? inherited
  return noData !== null && raster instanceof Float32Array ? Math.fround(noData) : noData
}

const pixelTolerance = 1e-9

function snapRasterCoordinate(value: number) {
  const nearestHalfPixel = Math.round(value * 2) / 2
  return Math.abs(value - nearestHalfPixel) <= pixelTolerance ? nearestHalfPixel : value
}

/** Source CRS must match the supplied body-fixed bounds; reprojection is explicit. */
export function cogSource(url: string, sample = 0, options: Omit<CogOpenOptions, 'signal'> = {}): ElevationSource {
  const cache = options.range?.cache ?? new ByteCache<HttpRange>(8 * 1024 * 1024, result => result.bytes.byteLength)
  const openOptions = {...options, range: {...options.range, cache}}
  return {id: url, async read(request) {
    const {bounds, width, height, signal} = request
    const values = new Float32Array(width * height).fill(NaN)
    const grid = defineElevationGrid({bounds, width, height, values})
    const [west, south, east, north] = bounds
    const lonStep = (east - west) / (width - 1), latStep = (north - south) / (height - 1)
    const native = options.blockSize === undefined && options.cacheSize === undefined
      ? await (await import('./rasterPages')).tryPages(url, {range: openOptions.range, signal}) : undefined
    const tiff = native?.georeferenced ? native : await openCog(url, {...openOptions, signal})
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
        if (tags.getValue('SubfileType') !== 2 && !((Number(tags.getValue('NewSubfileType') ?? 0)) & 1)) continue
        if (overview.getSamplesPerPixel() !== base.getSamplesPerPixel()) continue
        if (Math.abs(a) * base.getWidth() / overview.getWidth() <= lonStep && Math.abs(d) * base.getHeight() / overview.getHeight() <= latStep && overview.getWidth() * overview.getHeight() < image.getWidth() * image.getHeight()) image = overview
      }
    }
    const sourceWidth = image.getWidth(), sourceHeight = image.getHeight()
    const xScale = sourceWidth / base.getWidth(), yScale = sourceHeight / base.getHeight()
    const offset = pixelIsPoint ? 0 : 0.5
    const project = (lon: number, lat: number, xy: [number, number] = [0, 0]) => {
      const x = lon - originX, y = lat - originY
      xy[0] = snapRasterCoordinate((d * x - b * y) / determinant * xScale - offset)
      xy[1] = snapRasterCoordinate((a * y - c * x) / determinant * yScale - offset)
      return xy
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
    const xy: [number, number] = [0, 0]
    for (let row = 0; row < height; row++) {
      const lat = row === height - 1 ? south : north - row * latStep
      for (let column = 0; column < width; column++) {
        const lon = column === width - 1 ? east : west + column * lonStep
        const [sourceX, sourceY] = project(lon, lat, xy)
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
  const strips = await tryDecodeTiffStrips(buffer)
  if (strips) return defineElevationGrid({...strips, bounds})
  const native = await (await import('./rasterPages')).tryPages(buffer)
  const tiff = native ?? await (await import('geotiff')).fromArrayBuffer(buffer)
  const image = await tiff.getImage()
  const raster = await image.readRasters({window: [0,0,image.getWidth(),image.getHeight()], samples: [0], interleave: true})
  const noData = rasterNoData(image, raster)
  const normalize = (value: number) => value === noData || !Number.isFinite(value) ? NaN : value
  const values = raster instanceof Float32Array
    ? new Float32Array(raster.buffer, raster.byteOffset, raster.length)
    : Float32Array.from(raster, normalize)
  if (raster instanceof Float32Array) {
    for (let i = 0; i < values.length; i++) values[i] = normalize(values[i])
  }
  return defineElevationGrid({width: image.getWidth(), height: image.getHeight(), values, bounds})
}
