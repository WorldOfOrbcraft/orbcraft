import type {Bounds} from '../core/types'
import type {CogOpenOptions, ElevationSource} from './geotiff'

export type {CogOpenOptions, ElevationSource, GridRequest} from './geotiff'
export * from './pmtiles'
export * from './xyz'

export function cogSource(url: string, sample?: number, options?: Omit<CogOpenOptions, 'signal'>): ElevationSource {
  let source: Promise<ElevationSource> | undefined
  return {id: url, async read(request) {
    request.signal?.throwIfAborted()
    source ??= import('./geotiff').then(module => module.cogSource(url, sample, options))
    return (await source).read(request)
  }}
}

export async function openCog(url: string, options?: CogOpenOptions) {
  options?.signal?.throwIfAborted()
  return (await import('./geotiff')).openCog(url, options)
}

export async function decodeGeoTiff(buffer: ArrayBuffer, bounds: Bounds) {
  return (await import('./geotiff')).decodeGeoTiff(buffer, bounds)
}

export { compactSourceLink, expandSourceLink } from './sourceLink'
