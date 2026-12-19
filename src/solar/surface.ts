import {atlasLevel, checkAtlasLevel, readAtlasLevel, type AtlasLevel, type AtlasReadOptions} from '../data/atlasLevel'
import {ByteCache} from '../data/cache'
import {refinePolarCoverage} from './polarCoverage'
import {platformLittleEndian} from '../core/byteOrder'
import {checkSurfaceImage, type SurfaceImageSource} from '../gpu/surfaceImage'
import {decodeInt16Grid} from '../core/elevationGrid'
import type {ElevationGrid} from '../core/types'

export interface SurfaceLayerInfo {
  readonly description: string
  readonly credit: string
  readonly sourceUrl: string
  readonly licenseUrl: string
  readonly downloadUrl: string
  readonly sha256: string
  /** Optional whole-image alpha attestation for the exact encoded level. Missing means unknown. */
  readonly levels: readonly (AtlasLevel & {readonly opaque?: boolean})[]
}
export interface SolarSurface {
  readonly id: string
  readonly name: string
  readonly naif: number
  readonly color: SurfaceLayerInfo
  /** Optional independent composite. Its brightness is a visual guide, not optical depth. */
  readonly clouds?: SurfaceLayerInfo
  /** Static water coverage for the corresponding colour levels. Independent of image alpha and elevation. */
  readonly water?: SurfaceLayerInfo
  readonly elevation?: SurfaceLayerInfo & {readonly datum: string}
}
export interface SolarWaterMask {
  readonly width: number
  readonly height: number
  readonly level: AtlasLevel
  /** Cell-centred fractional water coverage, 0 dry to 255 water, north row first. */
  readonly data: Uint8Array
  /** Set only if the opt-in display correction was applied. The level describes the verified input. */
  readonly displayCorrection?: 'earth-polar-v1'
}
export interface SolarWaterReadOptions extends AtlasReadOptions {
  /** Repair known polar artefacts on pinned BMNG levels for display. Default false returns the source coverage. */
  readonly polarWaterCorrection?: boolean
}

/** A host with a single local water layer can use the same decoder without loading a catalogue. */
export async function readSolarWaterMask(level: AtlasLevel, options: SolarWaterReadOptions): Promise<SolarWaterMask> {
  checkAtlasLevel(level,'cell')
  const {width, height} = level
  // readAtlasLevel verifies the decoded hash and gives us an owned buffer.
  // Apply display changes before publishing this buffer or putting it in the reader cache.
  const data = new Uint8Array(await readAtlasLevel(level,options,width * height))
  if (options.polarWaterCorrection && level.decodedSha256) {
    const table = await import('./earthWaterDeltas').catch(() => undefined)
    options.signal?.throwIfAborted()
    const encoded = table?.earthWaterDeltas[level.decodedSha256]
    if (encoded && await refinePolarCoverage(data,width,encoded,options.signal)) {
      return {width,height,level,data,displayCorrection:'earth-polar-v1'}
    }
  }
  return {width,height,level,data}
}

export interface SolarElevation {
  readonly level: AtlasLevel
  readonly datum: string
  /** Metres, pixel centres, N to S. -32768 marks gaps. Shared read-only cache data. */
  readonly samples: Int16Array
}
export interface SolarSurfaceOptions extends Omit<SolarWaterReadOptions, 'signal'> {
  readonly imageBytes?: number
  readonly terrainBytes?: number
  /** Shared, independent CPU cache for R8 water coverage. Default 12 MiB. */
  readonly waterBytes?: number
  readonly decode?: (bytes: ArrayBuffer, level: AtlasLevel, signal: AbortSignal) => Promise<SurfaceImageSource>
}

async function decodeImage(bytes: ArrayBuffer, level: AtlasLevel, signal: AbortSignal) {
  // An HTMLImageElement stays valid after cache eviction while a material uses it.
  const url = URL.createObjectURL(new Blob([bytes], {type: level.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg'}))
  try {
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    await image.decode()
    signal.throwIfAborted()
    return image
  } finally {URL.revokeObjectURL(url)}
}

/** Area samples to seam-inclusive nodes for Three and the terrain API.
 * Missing corners stay missing. Probe the original samples for native grid values. */
export function surfaceElevationGrid({level, samples}: SolarElevation): ElevationGrid {
  const {width:w,height:h} = level
  if (samples.length !== w*h || w !== h*2 || h < 2) throw RangeError('Invalid elevation layer')
  const width = w+1, height = h+1, noData = -32768
  const values = new Float32Array(width*height)
  for (let row=0; row<=h; ++row) {
    const y0 = Math.max(0,row-1)*w, y1 = Math.min(h-1,row)*w, start = row*width
    if (row === 0 || row === h) {
      // At a pole all longitudes meet. Do not bridge an incompletely observed cap.
      let sum = 0, complete = true
      for (let x=0;x<w;x++) {
        const v = samples[y0+x]
        if (v === noData) {complete = false; break}
        sum += v
      }
      values.fill(complete ? sum/w : noData,start,start+width)
      continue
    }
    for (let x=0; x<w; ++x) {
      const left = x === 0 ? w-1 : x-1
      const a=samples[y0+left], b=samples[y0+x], c=samples[y1+left], d=samples[y1+x]
      values[start+x] = a===noData || b===noData || c===noData || d===noData ? noData : (a+b+c+d)/4
    }
    values[start+w] = values[start]
  }
  return {width,height,bounds:[-180,-90,180,90],values,noData}
}

/** Pinned, lazy global image and DEM reader. Request one level at a time.
 * Consumers share downloads and cancellation only retires the final subscriber. */
export function createSolarSurfaces(manifest: {version: number; bodies: readonly SolarSurface[]}, options: SolarSurfaceOptions) {
  if (manifest.version !== 1 || !Array.isArray(manifest.bodies)) throw RangeError('Unsupported surface pack')
  const index = new Map<number|string,SolarSurface>()
  // Decoded images share one cache entry per digest. Every referring layer must agree.
  const fullCoverage = new Map<string,boolean>()
  for (const body of manifest.bodies as readonly SolarSurface[]) {
    if (!body.id || !Number.isSafeInteger(body.naif) || index.has(body.naif) || index.has(body.id) || !body.color?.levels?.length)
      throw RangeError('Invalid or duplicate global surface')
    for (const level of [...body.color.levels,...body.elevation?.levels??[],...body.clouds?.levels??[]]) checkAtlasLevel(level,'cell')
    for (const level of body.color.levels) {
      if (level.opaque !== undefined && typeof level.opaque !== 'boolean') throw RangeError('Invalid image coverage flag')
      fullCoverage.set(level.sha256, level.opaque === true && fullCoverage.get(level.sha256) !== false)
    }
    for (const level of body.clouds?.levels ?? []) fullCoverage.set(level.sha256,false)
    if (body.water) {
      const widths = new Set<number>()
      for (const level of body.water.levels) {
        checkAtlasLevel(level,'cell')
        if (widths.has(level.width) || !body.color.levels.some(c => c.width === level.width)) {
          throw RangeError('A water mask needs one matching colour level per width')
        }
        widths.add(level.width)
        fullCoverage.set(level.sha256,false)
      }
    }
    index.set(body.id,body)
    index.set(body.naif,body)
  }
  // Tie the hint to the actual decoded level, not the body. The next LOD might contain holes.
  // A custom decoder may alter alpha and must not inherit the stock decoder's guarantee.
  const opaque = new WeakSet<SurfaceImageSource>()
  const colors = new ByteCache<SurfaceImageSource,string>(options.imageBytes ?? 176*1024*1024, image => {
    const [w,h] = checkSurfaceImage(image)
    return w*h*4
  })
  const terrain = new ByteCache<SolarElevation,string>(options.terrainBytes ?? 80*1024*1024, v => v.samples.byteLength)
  const masks = new ByteCache<SolarWaterMask,string>(options.waterBytes ?? 12*1024*1024, v => v.data.byteLength)
  let disposed = false
  const surface = (body: number|string) => index.get(body)
  const colorLevel = (body: number|string, width = Infinity, limit = Infinity) => atlasLevel(surface(body)?.color.levels ?? [],width,limit)
  const cloudLevel = (body: number|string, width = Infinity, limit = Infinity) => atlasLevel(surface(body)?.clouds?.levels ?? [],width,limit)
  const getImage = (choose:typeof colorLevel) => async (body: number|string, width: number, signal?: AbortSignal, limit = Infinity) => {
    if (disposed) throw new Error('Surface reader disposed')
    const level = choose(body,width,limit)
    if (!level) return
    return colors.get(level.sha256, async shared => {
      const trusted = choose === colorLevel && level.opaque === true && fullCoverage.get(level.sha256) === true && !options.decode
      const data = await readAtlasLevel(level,{...options,signal:shared})
      const img = await (options.decode ?? decodeImage)(data,level,shared)
      if (checkSurfaceImage(img)[0] !== level.width) throw RangeError('Image dimensions do not match surface manifest')
      if (trusted) opaque.add(img)
      return img
    }, {signal})
  }
  async function elevation(body: number|string, width: number, signal?: AbortSignal, limit = Infinity) {
    if (disposed) throw new Error('Surface reader disposed')
    const layer = surface(body)?.elevation
    const level = layer && atlasLevel(layer.levels,width,limit)
    if (!layer || !level) return
    return terrain.get(level.sha256+':'+layer.datum, async shared => {
      const bytes = await readAtlasLevel(level,{...options,signal:shared},level.width*level.height*2)
      const samples = platformLittleEndian ? new Int16Array(bytes) : decodeInt16Grid(bytes,level.width,level.height)
      return {samples,level,datum:layer.datum}
    }, {signal})
  }
  /** Fetch only an exact match. Do not silently attach a neighbouring level to a colour image. */
  async function waterMask(body: number|string, width: number, signal?: AbortSignal) {
    if (disposed) throw new Error('Surface reader disposed')
    const level = surface(body)?.water?.levels.find(l => l.width === width)
    if (!level) return
    const key = [level.file,level.width,level.bytes,level.sha256,level.decodedSha256].join(':')
    return masks.get(key, shared => readSolarWaterMask(level,{...options,signal:shared}), {signal})
  }
  return {surface, colorLevel, image:getImage(colorLevel), cloudLevel, cloudImage:getImage(cloudLevel), elevation, waterMask,
    /** True only for an immutable, fully covered colour image decoded by this reader. */
    isOpaque(image:SurfaceImageSource) {return opaque.has(image)},
    get stats() {return {images: colors.diagnostics, terrain: terrain.diagnostics, water: masks.diagnostics}},
    dispose() {disposed = true; colors.clear({abort:true}); terrain.clear({abort:true}); masks.clear({abort:true})}}
}

export {earthForceWaters} from './earthWater'
export {saturnRingProfile, saturnRingSource} from './rings'
export type {RingProfile} from '../gpu/ringProfile'
