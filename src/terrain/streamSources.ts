import type {Bounds} from '../core/types'
import type {ElevationGrid} from '../core/elevationGrid'
import {cogElevationSource, type CogElevationOptions, type RangeSource} from '../data/cog'
import {fetchBytesResilient, type ResilientFetchOptions} from '../data/network'
import {readQuantizedMesh, type QuantizedMesh} from '../data/quantizedMesh'
import {decodeDemTile, type DemDecodeOptions, type DemEncoding} from '../data/rgbDem'
import {geographicTiling, webMercatorTiling, type TerrainTileSource, type TileAddress, type TilingScheme} from './streaming'
import type {TileDecoder} from '../data/decodeWorker'

/**
 * Tile sources for `TerrainStreamer`: RGB-encoded DEM images (Terrarium, Terrain-RGB, 16-bit grey), Cesium
 * quantized-mesh, and windows of a Cloud-Optimized GeoTIFF cut to a tiling scheme. Network sources fetch with
 * `fetchBytesResilient` (backoff, Retry-After, online wait, status reporting); 404 and 410 mean "no tile here".
 */

/**
 * Fill a URL template: `{z}` level, `{x}` column, `{y}` row as the tiling numbers it, `{-y}` or `{reverseY}` the row
 * counted from the other edge (XYZ ↔ TMS), `{s}` a subdomain chosen from `subdomains` by the tile.
 */
export function tileUrl(template: string, tile: TileAddress, tiling: TilingScheme, subdomains: readonly string[] = []): string {
  const rows = tiling.rootRows * 2 ** tile.level
  const reverse = String(rows - 1 - tile.y)
  const subdomain = subdomains.length ? subdomains[(tile.x + tile.y) % subdomains.length] : ''
  return template.replaceAll('{z}', String(tile.level)).replaceAll('{x}', String(tile.x)).replaceAll('{y}', String(tile.y))
    .replaceAll('{-y}', reverse).replaceAll('{reverseY}', reverse).replaceAll('{s}', subdomain)
}

export interface NetworkTileSourceOptions extends Omit<ResilientFetchOptions, 'signal' | 'label'> {
  /** URL template, see `tileUrl`. */
  readonly url: string
  readonly subdomains?: readonly string[]
  readonly minLevel?: number
  readonly maxLevel?: number
  /** Fixed request settings (headers, credentials, ...). */
  readonly request?: Omit<RequestInit, 'signal'>
  /** Source id for persistence keys (default the URL template). Change it when the tile set changes. */
  readonly id?: string
  /**
   * 0.50: the dataset's geometric error per level in metres (`geometricErrorTable` of its metadata, or
   * `levelGeometricError`); default the streamer's (Cesium's height-map error for 65-sample tiles).
   */
  readonly geometricError?: (level: number) => number
  /** 0.50: samples along a tile edge for the default error (256 for most Terrarium and Terrain-RGB sets). */
  readonly tileSamples?: number
  /**
   * 0.50: decode off the page (`createTileDecoder()` of `./data/decode-worker`). The tiles are the same values; the
   * page only posts the bytes and receives the result.
   */
  readonly decoder?: TileDecoder
}

/** The source's geometric error fields, present only when the options give them (so a default source is unchanged). */
const datasetError = (options: {geometricError?: (level: number) => number; tileSamples?: number}) => ({
  ...(options.geometricError ? {geometricError: options.geometricError} : {}),
  ...(options.tileSamples !== undefined ? {tileSamples: options.tileSamples} : {}),
})

function networkFetch(options: NetworkTileSourceOptions, tiling: TilingScheme, extraHeaders?: Record<string, string>) {
  const init: Omit<RequestInit, 'signal'> = extraHeaders
    ? {...options.request, headers: {...extraHeaders, ...Object.fromEntries(new Headers(options.request?.headers))}} : options.request ?? {}
  return (tile: TileAddress, signal: AbortSignal) => {
    const url = tileUrl(options.url, tile, tiling, options.subdomains)
    return fetchBytesResilient(url, {...options, init, signal, label: url})
  }
}

/** A decoded elevation tile: metres per pixel, rows north to south, NaN where missing. */
export interface DemTileData {
  readonly width: number
  readonly height: number
  readonly values: Float32Array
  readonly bounds: Bounds
  readonly tiling: string
  /** Lowest and highest value; NaN when the tile holds no data. */
  readonly min: number
  readonly max: number
}

function range(values: ArrayLike<number>): [number, number] {
  let min = Number.POSITIVE_INFINITY, max = Number.NEGATIVE_INFINITY
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (value < min) min = value
    if (value > max) max = value
  }
  return min <= max ? [min, max] : [Number.NaN, Number.NaN]
}

const known = (data: {min: number; max: number}): readonly [number, number] | undefined =>
  Number.isFinite(data.min) ? [data.min, data.max] : undefined

export interface RgbDemTileSourceOptions extends NetworkTileSourceOptions, Pick<DemDecodeOptions, 'decodeImage' | 'scale' | 'offset' | 'unit' | 'nodata'> {
  readonly encoding: DemEncoding
  /** Default Web Mercator (XYZ), as Terrarium and Terrain-RGB are published. */
  readonly tiling?: TilingScheme
}

/** Terrarium / Terrain-RGB / 16-bit grey image tiles. */
export function rgbDemTileSource(options: RgbDemTileSourceOptions): TerrainTileSource<DemTileData> {
  const tiling = options.tiling ?? webMercatorTiling()
  const {decoder} = options
  return {
    id: options.id ?? options.url, tiling, minLevel: options.minLevel, maxLevel: options.maxLevel,
    ...datasetError(options),
    fetch: networkFetch(options, tiling),
    async decode(bytes, tile, signal) {
      const decoded = decoder && !options.decodeImage
        ? await decoder.decodeDem(bytes, options.encoding, {scale: options.scale, offset: options.offset, unit: options.unit, nodata: options.nodata, signal})
        : await decodeDemTile(bytes, options.encoding, {...options, signal})
      const [min, max] = range(decoded.values)
      return {width: decoded.width, height: decoded.height, values: decoded.values, bounds: tiling.bounds(tile), tiling: tiling.id, min, max}
    },
    heights: known,
  }
}

export interface QuantizedMeshTileData {
  readonly mesh: QuantizedMesh
  readonly bounds: Bounds
}

export interface QuantizedMeshTileSourceOptions extends NetworkTileSourceOptions {
  /** Default geographic with TMS rows, as Cesium's layer.json `"scheme": "tms"`. */
  readonly tiling?: TilingScheme
  /** Extensions asked for in the Accept header (default none): `octvertexnormals`, `watermask`, `metadata`. */
  readonly extensions?: readonly ('octvertexnormals' | 'watermask' | 'metadata')[]
}

/** Cesium quantized-mesh tiles (`{z}/{x}/{y}.terrain`), gzip or not. */
export function quantizedMeshTileSource(options: QuantizedMeshTileSourceOptions): TerrainTileSource<QuantizedMeshTileData> {
  const tiling = options.tiling ?? geographicTiling()
  const extensions = options.extensions?.length ? `;extensions=${options.extensions.join('-')}` : ''
  const {decoder} = options
  return {
    id: options.id ?? options.url, tiling, minLevel: options.minLevel, maxLevel: options.maxLevel,
    ...datasetError(options),
    fetch: networkFetch(options, tiling, {Accept: `application/vnd.quantized-mesh${extensions},application/octet-stream;q=0.9`}),
    decode: async (bytes, tile, signal) => ({mesh: decoder ? await decoder.decodeQuantizedMesh(bytes, {signal}) : await readQuantizedMesh(bytes), bounds: tiling.bounds(tile)}),
    heights: data => [data.mesh.header.minimumHeight, data.mesh.header.maximumHeight],
  }
}

export interface CogTileSourceOptions extends CogElevationOptions {
  readonly input: RangeSource | string | ArrayBuffer | Uint8Array
  /** Default geographic, TMS rows. The COG must be in the longitude/latitude of the body. */
  readonly tiling?: TilingScheme
  /** Nodes along a tile edge (default 65; edges are shared with the neighbours). */
  readonly tileSize?: number
  readonly minLevel?: number
  readonly maxLevel?: number
  readonly id?: string
  /** 0.50: the dataset's geometric error per level (default the streamer's, as for 65-sample tiles; COG tiles are not inferred). */
  readonly geometricError?: (level: number) => number
}

/** Tiles cut from a COG: each tile is an `ElevationGrid` of the tile's bounds, read from the overview that suffices. */
export function cogTileSource(options: CogTileSourceOptions): TerrainTileSource<ElevationGrid & {min: number; max: number}> {
  const tiling = options.tiling ?? geographicTiling()
  const size = options.tileSize ?? 65
  const source = cogElevationSource(options.input, options)
  return {
    id: options.id ?? source.id, tiling, minLevel: options.minLevel, maxLevel: options.maxLevel,
    ...datasetError({geometricError: options.geometricError}),
    async load(tile, signal) {
      const grid = await source.read({bounds: tiling.bounds(tile), width: size, height: size, signal})
      const [min, max] = range(grid.values)
      // A tile with no sample of the raster does not exist.
      if (!Number.isFinite(min)) return null
      return Object.assign(grid, {min, max})
    },
    heights: known,
  }
}

/** Bytes held by a decoded tile of these sources, for `TerrainStreamer`'s `sizeOf`. */
export function streamedTileBytes(data: DemTileData | QuantizedMeshTileData | ElevationGrid): number {
  if ('mesh' in data) {
    const m = data.mesh
    return m.u.byteLength * 3 + m.indices.byteLength + m.edges.west.byteLength + m.edges.south.byteLength + m.edges.east.byteLength +
      m.edges.north.byteLength + (m.normals?.byteLength ?? 0) + (m.waterMask?.byteLength ?? 0) + 256
  }
  return data.values.byteLength + 128
}

