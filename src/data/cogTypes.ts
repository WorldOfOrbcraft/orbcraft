// Public data-barrel types that must resolve without the optional geotiff and pmtiles peers.
// ./data may only reference this file for them; ./data/geotiff and ./data/pmtiles keep the peers' own types.
import type {Bounds, ElevationGrid} from '../core/types'
import type {HttpRangeReaderOptions} from './cache'

export interface GridRequest {bounds: Bounds; width: number; height: number; signal?: AbortSignal}
export interface ElevationSource {id: string; read(request: GridRequest): Promise<ElevationGrid>}

export interface CogOpenOptions {
  range?: HttpRangeReaderOptions
  blockSize?: number
  cacheSize?: number
  signal?: AbortSignal
}

/** The raster element types geotiff 3 decodes into. */
export type CogTypedArray = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array
export type CogRaster = CogTypedArray & {width: number; height: number}
export type CogRasterBands = CogTypedArray[] & {width: number; height: number}

export interface CogReadOptions {
  /** `[left, top, right, bottom]` in pixels. */
  window?: number[]
  samples?: number[]
  width?: number
  height?: number
  resampleMethod?: string
  signal?: AbortSignal
  fillValue?: number | number[]
  interleave?: boolean
}

/** TIFF tags the barrel types. Other tags need `./data/geotiff` for the peer's complete tag table. */
export type CogScalarTag = 'ImageWidth' | 'ImageLength' | 'SamplesPerPixel' | 'SubfileType' | 'NewSubfileType'
export type CogVectorTag = 'ModelPixelScale' | 'ModelTiepoint' | 'ModelTransformation'
export interface CogFileDirectory {
  getValue(tag: CogScalarTag): number | undefined
  getValue(tag: CogVectorTag): number[] | undefined
}

export interface CogTiePoint {i: number; j: number; k: number; x: number; y: number; z: number}

/**
 * Structural subset of geotiff's `GeoTIFFImage` used by the barrel. The real class is assignable to it, so
 * `import('geotiff')` stays optional in declarations; import `./data/geotiff` for the complete peer types.
 */
export interface CogImage {
  getWidth(): number
  getHeight(): number
  getSamplesPerPixel(): number
  getFileDirectory(): CogFileDirectory
  getGeoKeys(): Partial<Record<string, unknown>> | null
  getTiePoints(): Promise<CogTiePoint[]>
  getGDALNoData(): number | null
  getOrigin(): number[]
  getResolution(referenceImage?: CogImage | null): number[]
  getBoundingBox(tilegrid?: boolean): number[]
  readRasters(options: CogReadOptions & {interleave: true}): Promise<CogRaster>
  readRasters(options: CogReadOptions & {interleave: false}): Promise<CogRasterBands>
  readRasters(options: CogReadOptions & {interleave: boolean}): Promise<CogRaster | CogRasterBands>
  readRasters(options?: CogReadOptions): Promise<CogRasterBands>
}

/** Structural subset of geotiff's `GeoTIFF` as `openCog` hands it back. */
export interface CogTiff {
  getImage(index?: number): Promise<CogImage>
  getImageCount(): Promise<number>
  readRasters(options?: CogReadOptions & {resX?: number; resY?: number; bbox?: number[]}): Promise<CogRaster | CogRasterBands>
}

/** pmtiles archive header, field for field. The enums are numeric in the peer, so its members are assignable. */
export interface PmtilesHeader {
  specVersion: number
  rootDirectoryOffset: number
  rootDirectoryLength: number
  jsonMetadataOffset: number
  jsonMetadataLength: number
  leafDirectoryOffset: number
  leafDirectoryLength?: number
  tileDataOffset: number
  tileDataLength?: number
  numAddressedTiles: number
  numTileEntries: number
  numTileContents: number
  clustered: boolean
  /** 0 unknown, 1 none, 2 gzip, 3 brotli, 4 zstd. */
  internalCompression: number
  tileCompression: number
  /** 0 unknown, 1 mvt, 2 png, 3 jpeg, 4 webp, 5 avif, 6 mlt. */
  tileType: number
  minZoom: number
  maxZoom: number
  minLon: number
  minLat: number
  maxLon: number
  maxLat: number
  centerZoom: number
  centerLon: number
  centerLat: number
  etag?: string
}

export interface PmtilesTile {data: ArrayBuffer; cacheControl?: string; expires?: string}

export interface PmtilesSource {
  id: string
  read(z: number, x: number, y: number, signal?: AbortSignal): Promise<PmtilesTile | null>
  header(): Promise<PmtilesHeader>
}
