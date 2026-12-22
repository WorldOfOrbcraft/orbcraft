import type {Bounds} from '../core/types'
import {pmtilesSource as openPmtilesSource} from './pmtiles'
import type {CogOpenOptions, CogTiff, ElevationSource, PmtilesSource} from './cogTypes'

// The barrel's declarations use structural types, so a host without the optional geotiff peer still
// type-checks `./data`. `./data/geotiff` keeps the peer type.
export type {
  CogImage, CogOpenOptions, CogRaster, CogRasterBands, CogReadOptions, CogScalarTag, CogVectorTag, CogFileDirectory, CogTiePoint, CogTiff, CogTypedArray, ElevationSource, GridRequest,
  PmtilesHeader, PmtilesSource, PmtilesTile,
} from './cogTypes'
export * from './xyz'
export * from './cellOverlap'

export function pmtilesSource(url: string): PmtilesSource {
  return openPmtilesSource(url)
}

export function cogSource(url: string, sample?: number, options?: Omit<CogOpenOptions, 'signal'>): ElevationSource {
  let source: Promise<ElevationSource> | undefined
  return {id: url, async read(request) {
    request.signal?.throwIfAborted()
    source ??= import('./geotiff').then(module => module.cogSource(url, sample, options))
    return (await source).read(request)
  }}
}

export async function openCog(url: string, options?: CogOpenOptions): Promise<CogTiff> {
  options?.signal?.throwIfAborted()
  return (await import('./geotiff')).openCog(url, options)
}

export async function decodeGeoTiff(buffer: ArrayBuffer, bounds: Bounds) {
  return (await import('./geotiff')).decodeGeoTiff(buffer, bounds)
}

export { compactSourceLink, expandSourceLink } from './sourceLink'
