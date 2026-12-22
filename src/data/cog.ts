import type {Bounds} from '../core/types'
import {defineElevationGrid} from '../core/elevationGrid'
import {ByteCache, HttpRangeReader, type HttpRangeReaderOptions} from './cache'
import {mapBounded} from './concurrency'
import type {ElevationSource, GridRequest} from './cogTypes'
import {inflateTiff} from './inflateTiff'
import {lengthUnitFromEpsg, parseLengthUnit, toMetres, type LengthUnit} from './units'

/**
 * A dependency-free reader of Cloud-Optimized GeoTIFF: it reads the header and the image directories with HTTP range
 * requests, then only the tiles (or strips) a window needs, merging neighbouring tiles into one request. Overviews
 * (reduced-resolution IFDs) are listed with the base image and chosen by `cogElevationSource` for coarse windows.
 *
 * Covers what elevation COGs use: classic TIFF and BigTIFF, either byte order, tiles or strips, chunky or planar
 * samples, 8/16/32/64-bit integers and 32/64-bit floats, no compression, Deflate (8 and 32946), LZW (5) and PackBits
 * (32773), horizontal (2) and floating-point (3) predictors, GDAL_NODATA, GDAL scale/offset/unit metadata and the
 * GeoKeys for raster type, CRS codes and vertical/linear units. Other codecs (JPEG, ZSTD, LERC, WebP) throw
 * `CogError('codec')` unless `decompress` supplies them. The optional `geotiff` peer (`./data/geotiff`) stays the
 * reader for everything else.
 */

export type CogErrorCode = 'format' | 'codec' | 'range' | 'unsupported'
export class CogError extends Error {
  override readonly name = 'CogError'
  constructor(readonly code: CogErrorCode, message: string) {super(message)}
}

/** Something that returns `length` bytes from `offset` (fewer only at the end of the resource). */
export interface RangeSource {
  readonly id: string
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>
}

/** A source over bytes already in memory (tests, files read whole, IndexedDB copies). */
export function bytesRangeSource(bytes: ArrayBuffer | Uint8Array, id = 'memory'): RangeSource {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return {id, async read(offset, length, signal) {
    signal?.throwIfAborted()
    return view.subarray(Math.min(offset, view.length), Math.min(offset + length, view.length))
  }}
}

/** A source over HTTP range requests, through `HttpRangeReader` (validators, chunk alignment, shared byte cache). */
export function httpRangeSource(url: string, options: HttpRangeReaderOptions = {}): RangeSource {
  const reader = new HttpRangeReader(url, {conditional: false, maxReadBytes: 256 * 1024 * 1024, ...options})
  return {id: url, async read(offset, length, signal) {
    return (await reader.read(offset, offset + length - 1, signal)).bytes
  }}
}

const TAG = {
  NewSubfileType: 254, SubfileType: 255, ImageWidth: 256, ImageLength: 257, BitsPerSample: 258, Compression: 259,
  StripOffsets: 273, SamplesPerPixel: 277, RowsPerStrip: 278, StripByteCounts: 279, PlanarConfiguration: 284,
  Predictor: 317, TileWidth: 322, TileLength: 323, TileOffsets: 324, TileByteCounts: 325, SampleFormat: 339,
  ModelPixelScale: 33550, ModelTiepoint: 33922, ModelTransformation: 34264, GeoKeyDirectory: 34735,
  GeoDoubleParams: 34736, GeoAsciiParams: 34737, GdalMetadata: 42112, GdalNodata: 42113,
} as const

const TYPE_SIZE: Record<number, number> = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8}

/** Tag values as stored, before they are read (large arrays are fetched only when a tile needs them). */
interface RawTag {type: number; count: number; offset: number; inline: Uint8Array | null}

/** GeoKey values: a number, numbers or text. */
export type GeoKeyValue = number | number[] | string

export interface CogImage {
  /** IFD position in the file (0 = base image). */
  readonly index: number
  readonly width: number
  readonly height: number
  /** Block size: tile size, or (image width × rows per strip) for a stripped image. */
  readonly tileWidth: number
  readonly tileHeight: number
  readonly tiled: boolean
  readonly tilesAcross: number
  readonly tilesDown: number
  readonly samplesPerPixel: number
  readonly bitsPerSample: number
  /** 1 unsigned integer, 2 signed integer, 3 IEEE float. */
  readonly sampleFormat: 1 | 2 | 3
  readonly compression: number
  readonly predictor: number
  /** 1 chunky (interleaved), 2 planar. */
  readonly planarConfiguration: 1 | 2
  /** NewSubfileType: bit 0 reduced resolution (overview), bit 2 transparency mask. */
  readonly subfileType: number
  readonly isOverview: boolean
  readonly isMask: boolean
  readonly nodata: number | null
  /** GDAL metadata of band 1: value × scale + offset in `unit`. */
  readonly scale: number
  readonly offset: number
  /** Vertical unit of the samples, from GDAL's UNITTYPE or the VerticalUnitsGeoKey; undefined when not declared. */
  readonly unit: LengthUnit | undefined
  /** Pixel corner (area) or centre (point) → model: X = a·col + b·row + c, Y = d·col + e·row + f. Overviews scale the base. */
  readonly transform: readonly [a: number, b: number, c: number, d: number, e: number, f: number] | null
  readonly pixelIsPoint: boolean
  readonly geoKeys: Readonly<Record<number, GeoKeyValue>>
  /** EPSG code of the model CRS (ProjectedCSTypeGeoKey, else GeographicTypeGeoKey), when given. */
  readonly epsg: number | undefined
}

export interface CogDiagnostics {
  /** Range requests sent to the source, and the bytes they returned. */
  readonly requests: number
  readonly bytes: number
  readonly tilesDecoded: number
  readonly tileCacheHits: number
}

export interface CogOpenOptions {
  /** Bytes read first, for the header and the image directories (default 16 KiB; more is read when needed). */
  readonly headerBytes?: number
  readonly signal?: AbortSignal
  /** Decoded tiles kept in memory (default 16 MiB). */
  readonly tileCacheBytes?: number
  /** Tiles whose bytes are at most this far apart are read with one request (default 16 KiB). */
  readonly mergeGapBytes?: number
  /** Largest merged request (default 4 MiB). */
  readonly maxRequestBytes?: number
  /** Concurrent range requests of one window (default 4). */
  readonly concurrency?: number
  /** Codec hook for compressions this reader lacks: return the decompressed bytes, or undefined to refuse. */
  readonly decompress?: (compression: number, bytes: Uint8Array, image: CogImage) => Promise<Uint8Array | undefined> | Uint8Array | undefined
}

export type CogSamples = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array

const PLATFORM_LITTLE = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1

function lzw(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), lengths = new Uint16Array(4096), first = new Uint8Array(4096)
  for (let i = 0; i < 256; i++) {prefix[i] = -1; suffix[i] = i; lengths[i] = 1; first[i] = i}
  const totalBits = input.length * 8
  let bit = 0, width = 9, next = 258, old = -1, at = 0
  const emit = (code: number) => {
    const length = lengths[code]
    let c = code
    for (let k = length - 1; k >= 0; k--) {if (at + k < expected) out[at + k] = suffix[c]; c = prefix[c]}
    at += length
  }
  while (bit + width <= totalBits && at < expected) {
    const byte = bit >>> 3
    const chunk = (input[byte] << 16) | ((input[byte + 1] ?? 0) << 8) | (input[byte + 2] ?? 0)
    const code = (chunk >>> (24 - (bit & 7) - width)) & ((1 << width) - 1)
    bit += width
    if (code === 257) break
    if (code === 256) {width = 9; next = 258; old = -1; continue}
    if (old === -1) {
      if (code > 255) throw new CogError('format', 'Invalid LZW stream')
      emit(code); old = code; continue
    }
    if (code < next) {
      emit(code)
      if (next < 4096) {prefix[next] = old; suffix[next] = first[code]; lengths[next] = lengths[old] + 1; first[next] = first[old]; next++}
    } else if (code === next && next < 4096) {
      prefix[next] = old; suffix[next] = first[old]; lengths[next] = lengths[old] + 1; first[next] = first[old]; next++
      emit(code)
    } else throw new CogError('format', 'Invalid LZW code')
    old = code
    // TIFF's "early change": the width grows one code before the table fills.
    if (next + 1 >= 1 << width && width < 12) width++
  }
  return out
}

function packBits(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  let i = 0, at = 0
  while (i < input.length && at < expected) {
    const n = (input[i++] << 24) >> 24
    if (n >= 0) {out.set(input.subarray(i, i + n + 1).subarray(0, expected - at), at); at += n + 1; i += n + 1}
    else if (n !== -128) {out.fill(input[i++], at, Math.min(expected, at + 1 - n)); at += 1 - n}
  }
  return out
}

/** Undo the floating-point predictor of one row in place (Adobe Photoshop TIFF tech note 3; as libtiff fpAcc). */
function floatingPointRow(row: Uint8Array, stride: number, bytesPerSample: number) {
  for (let i = stride; i < row.length; i++) row[i] = row[i] + row[i - stride]
  const copy = row.slice(), words = row.length / bytesPerSample
  for (let i = 0; i < words; i++) for (let b = 0; b < bytesPerSample; b++) {
    // Each row stores all most-significant bytes first; rebuild host-order samples.
    row[i * bytesPerSample + b] = copy[(PLATFORM_LITTLE ? bytesPerSample - b - 1 : b) * words + i]
  }
}

function typedSamples(bytes: Uint8Array, image: CogImage, little: boolean, hostOrder: boolean): CogSamples {
  const size = image.bitsPerSample / 8, count = Math.floor(bytes.length / size)
  const Type = arrayType(image)
  if (size === 1) return new Type(bytes.slice(0, count).buffer) as CogSamples
  const out = new Type(count) as CogSamples
  if (hostOrder || little === PLATFORM_LITTLE) {
    new Uint8Array(out.buffer).set(bytes.subarray(0, count * size))
    return out
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * size)
  const read = image.sampleFormat === 3 ? (size === 4 ? view.getFloat32 : view.getFloat64)
    : image.sampleFormat === 2 ? (size === 2 ? view.getInt16 : view.getInt32) : (size === 2 ? view.getUint16 : view.getUint32)
  for (let i = 0; i < count; i++) out[i] = read.call(view, i * size, little)
  return out
}

function arrayType(image: CogImage) {
  const {bitsPerSample: bits, sampleFormat: format} = image
  if (format === 3) return bits === 32 ? Float32Array : bits === 64 ? Float64Array : undefined!
  if (format === 2) return bits === 8 ? Int8Array : bits === 16 ? Int16Array : bits === 32 ? Int32Array : undefined!
  return bits === 8 ? Uint8Array : bits === 16 ? Uint16Array : bits === 32 ? Uint32Array : undefined!
}

function parseGdalMetadata(xml: string | undefined): {scale: number; offset: number; unit: LengthUnit | undefined} {
  const result = {scale: 1, offset: 0, unit: undefined as LengthUnit | undefined}
  if (!xml) return result
  for (const match of xml.matchAll(/<Item\s+([^>]*)>([^<]*)<\/Item>/g)) {
    const attributes = match[1], value = match[2].trim()
    const sample = /sample="(\d+)"/.exec(attributes)?.[1]
    if (sample !== undefined && sample !== '0') continue
    const role = /role="([^"]+)"/.exec(attributes)?.[1] ?? /name="([^"]+)"/.exec(attributes)?.[1]?.toLowerCase()
    if (role === 'scale' && Number.isFinite(Number(value))) result.scale = Number(value)
    else if (role === 'offset' && Number.isFinite(Number(value))) result.offset = Number(value)
    else if (role === 'unittype') result.unit = parseLengthUnit(value)
  }
  return result
}

/** An opened COG: the parsed image directories and a reader of their tiles. */
export class CogFile {
  private readonly tileCache: ByteCache<CogSamples, string>
  private readonly blockArrays = new Map<number, Promise<{offsets: number[]; counts: number[]}>>()
  private counters = {requests: 0, bytes: 0, tilesDecoded: 0, tileCacheHits: 0}

  private constructor(
    readonly source: RangeSource,
    readonly littleEndian: boolean,
    readonly bigTiff: boolean,
    /** Every image directory, base first, masks and overviews included. */
    readonly images: readonly CogImage[],
    private readonly rawTags: readonly Map<number, RawTag>[],
    private readonly options: CogOpenOptions,
    counters: {requests: number; bytes: number},
    /** The bytes read while opening; tag arrays inside it are not read again. */
    private readonly head: Uint8Array,
  ) {
    this.tileCache = new ByteCache<CogSamples, string>(options.tileCacheBytes ?? 16 * 1024 * 1024, value => value.byteLength)
    this.counters.requests = counters.requests
    this.counters.bytes = counters.bytes
  }

  get diagnostics(): CogDiagnostics {return {...this.counters}}

  /** The base image and its overviews (no masks), finest first. */
  get pyramid(): CogImage[] {
    const base = this.images[0]
    return this.images.filter(image => image === base || (image.isOverview && !image.isMask && image.samplesPerPixel === base.samplesPerPixel))
      .sort((a, b) => b.width - a.width)
  }

  static async open(source: RangeSource, options: CogOpenOptions = {}): Promise<CogFile> {
    const signal = options.signal
    const counters = {requests: 0, bytes: 0}
    let head: Uint8Array = new Uint8Array(0)
    const fetchBytes = async (offset: number, length: number) => {
      counters.requests++
      const bytes = await source.read(offset, length, signal)
      counters.bytes += bytes.length
      return bytes
    }
    // Read from the cached head when possible; grow it for directories that lie beyond it.
    const bytesAt = async (offset: number, length: number): Promise<Uint8Array> => {
      if (offset + length <= head.length) return head.subarray(offset, offset + length)
      if (offset <= head.length + 65536) {
        const grown = Math.max(offset + length, head.length * 2)
        const more = await fetchBytes(head.length, grown - head.length)
        const next = new Uint8Array(head.length + more.length)
        next.set(head); next.set(more, head.length)
        head = next
        if (offset + length > head.length) throw new CogError('format', 'TIFF directory extends past the end of the file')
        return head.subarray(offset, offset + length)
      }
      const bytes = await fetchBytes(offset, length)
      if (bytes.length < length) throw new CogError('format', 'TIFF directory extends past the end of the file')
      return bytes
    }
    head = await fetchBytes(0, options.headerBytes ?? 16384)
    if (head.length < 8) throw new CogError('format', 'Not a TIFF file')
    const order = String.fromCharCode(head[0], head[1])
    if (order !== 'II' && order !== 'MM') throw new CogError('format', 'Not a TIFF file')
    const little = order === 'II'
    const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const version = view(head).getUint16(2, little)
    if (version !== 42 && version !== 43) throw new CogError('format', `Unknown TIFF version ${version}`)
    const big = version === 43
    const u64 = (data: DataView, at: number) => {
      const value = data.getBigUint64(at, little)
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new CogError('unsupported', 'TIFF offset beyond 2^53')
      return Number(value)
    }
    let ifdOffset = big ? u64(view(head), 8) : view(head).getUint32(4, little)
    const directories: Map<number, RawTag>[] = []
    const seen = new Set<number>()
    while (ifdOffset && !seen.has(ifdOffset)) {
      seen.add(ifdOffset)
      const countBytes = big ? 8 : 2, entryBytes = big ? 20 : 12
      const count = big ? u64(view(await bytesAt(ifdOffset, 8)), 0) : view(await bytesAt(ifdOffset, 2)).getUint16(0, little)
      const block = view(await bytesAt(ifdOffset, countBytes + count * entryBytes + (big ? 8 : 4)))
      const tags = new Map<number, RawTag>()
      for (let e = 0; e < count; e++) {
        const at = countBytes + e * entryBytes
        const tag = block.getUint16(at, little), type = block.getUint16(at + 2, little)
        const valueCount = big ? u64(block, at + 4) : block.getUint32(at + 4, little)
        const size = (TYPE_SIZE[type] ?? 0) * valueCount, valueAt = at + (big ? 12 : 8), inlineBytes = big ? 8 : 4
        if (!TYPE_SIZE[type]) continue
        const inline = size <= inlineBytes ? new Uint8Array(block.buffer, block.byteOffset + valueAt, size).slice() : null
        tags.set(tag, {type, count: valueCount, offset: inline ? 0 : big ? u64(block, valueAt) : block.getUint32(valueAt, little), inline})
      }
      directories.push(tags)
      const nextAt = countBytes + count * entryBytes
      ifdOffset = big ? u64(block, nextAt) : block.getUint32(nextAt, little)
    }
    if (!directories.length) throw new CogError('format', 'TIFF has no image directory')

    const values = async (tag: RawTag | undefined): Promise<number[] | undefined> => {
      if (!tag) return undefined
      const bytes = tag.inline ?? await bytesAt(tag.offset, TYPE_SIZE[tag.type] * tag.count)
      return decodeValues(bytes, tag.type, tag.count, little)
    }
    const text = async (tag: RawTag | undefined): Promise<string | undefined> => {
      if (!tag) return undefined
      const bytes = tag.inline ?? await bytesAt(tag.offset, tag.count)
      return new TextDecoder().decode(bytes).replace(/\0+$/, '')
    }
    const images: CogImage[] = []
    let base: CogImage | undefined
    for (let index = 0; index < directories.length; index++) {
      const tags = directories[index]
      const optional = async (tag: number) => (await values(tags.get(tag)))?.[0]
      const one = async (tag: number, fallback: number) => (await optional(tag)) ?? fallback
      const width = await optional(TAG.ImageWidth), height = await optional(TAG.ImageLength)
      if (!width || !height) throw new CogError('format', `Image ${index} has no size`)
      const tiled = tags.has(TAG.TileWidth)
      const tileWidth = tiled ? await one(TAG.TileWidth, width) : width
      const tileHeight = tiled ? await one(TAG.TileLength, height) : Math.min(height, await one(TAG.RowsPerStrip, height))
      const bits = await values(tags.get(TAG.BitsPerSample)) ?? [1]
      const formats = await values(tags.get(TAG.SampleFormat)) ?? [1]
      if (bits.some(value => value !== bits[0]) || formats.some(value => value !== formats[0])) {
        throw new CogError('unsupported', 'Mixed sample widths or formats require a per-band decoder')
      }
      const samplesPerPixel = await one(TAG.SamplesPerPixel, 1)
      const subfileType = await one(TAG.NewSubfileType, 0) | ((await one(TAG.SubfileType, 0)) === 2 ? 1 : 0)
      let geoKeys: Record<number, GeoKeyValue> = {}
      let transform: CogImage['transform'] = null
      const directory = await values(tags.get(TAG.GeoKeyDirectory))
      if (directory) {
        const doubles = await values(tags.get(TAG.GeoDoubleParams)) ?? []
        const ascii = await text(tags.get(TAG.GeoAsciiParams)) ?? ''
        geoKeys = {}
        for (let k = 0; k < directory[3]; k++) {
          const [key, location, count, value] = directory.slice(4 + k * 4, 8 + k * 4)
          geoKeys[key] = location === 0 ? value : location === TAG.GeoDoubleParams ? (count === 1 ? doubles[value] : doubles.slice(value, value + count))
            : location === TAG.GeoAsciiParams ? ascii.slice(value, value + count).replace(/\|$/, '') : value
        }
      }
      const matrix = await values(tags.get(TAG.ModelTransformation))
      const scale = await values(tags.get(TAG.ModelPixelScale)), tie = await values(tags.get(TAG.ModelTiepoint))
      if (matrix && matrix.length >= 8) transform = [matrix[0], matrix[1], matrix[3], matrix[4], matrix[5], matrix[7]]
      else if (scale && tie) transform = [scale[0], 0, tie[3] - tie[0] * scale[0], 0, -scale[1], tie[4] + tie[1] * scale[1]]
      const nodataText = await text(tags.get(TAG.GdalNodata))
      const gdal = parseGdalMetadata(await text(tags.get(TAG.GdalMetadata)))
      const geoUnit = typeof geoKeys[4099] === 'number' ? lengthUnitFromEpsg(geoKeys[4099] as number) : undefined
      const epsgKey = geoKeys[3072] ?? geoKeys[2048]
      const own = {
        index, width, height, tileWidth, tileHeight, tiled,
        tilesAcross: Math.ceil(width / tileWidth), tilesDown: Math.ceil(height / tileHeight),
        samplesPerPixel, bitsPerSample: bits[0], sampleFormat: formats[0] as 1 | 2 | 3,
        compression: await one(TAG.Compression, 1), predictor: await one(TAG.Predictor, 1),
        planarConfiguration: (await one(TAG.PlanarConfiguration, 1)) as 1 | 2,
        subfileType, isOverview: (subfileType & 1) !== 0, isMask: (subfileType & 4) !== 0,
      }
      let image: CogImage
      if (!base) {
        image = {
          ...own,
          nodata: nodataText !== undefined && nodataText.trim() !== '' && Number.isFinite(Number(nodataText)) ? Number(nodataText) : null,
          scale: gdal.scale, offset: gdal.offset, unit: gdal.unit ?? geoUnit,
          transform, pixelIsPoint: geoKeys[1025] === 2, geoKeys, epsg: typeof epsgKey === 'number' && epsgKey !== 32767 ? epsgKey : undefined,
        }
        base = image
      } else {
        // Overviews carry no georeferencing: they cover the base extent at a coarser step.
        const t = base.transform, sx = base.width / width, sy = base.height / height
        image = {
          ...own,
          nodata: nodataText !== undefined && Number.isFinite(Number(nodataText)) ? Number(nodataText) : base.nodata,
          scale: base.scale, offset: base.offset, unit: base.unit,
          transform: transform ?? (t ? [t[0] * sx, t[1] * sy, t[2], t[3] * sx, t[4] * sy, t[5]] : null),
          pixelIsPoint: base.pixelIsPoint, geoKeys: base.geoKeys, epsg: base.epsg,
        }
      }
      images.push(image)
    }
    return new CogFile(source, little, big, images, directories, options, counters, head)
  }

  private async read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    this.counters.requests++
    const bytes = await this.source.read(offset, length, signal)
    this.counters.bytes += bytes.length
    return bytes
  }

  private blocks(image: CogImage, signal?: AbortSignal) {
    let pending = this.blockArrays.get(image.index)
    if (!pending) {
      const tags = this.rawTags[image.index]
      const load = async (tag: RawTag | undefined) => {
        if (!tag) throw new CogError('format', `Image ${image.index} has no tile or strip offsets`)
        const length = TYPE_SIZE[tag.type] * tag.count
        const bytes = tag.inline ?? (tag.offset + length <= this.head.length ? this.head.subarray(tag.offset, tag.offset + length)
          : await this.read(tag.offset, length, signal))
        return decodeValues(bytes, tag.type, tag.count, this.littleEndian)
      }
      pending = Promise.all([
        load(tags.get(image.tiled ? TAG.TileOffsets : TAG.StripOffsets)),
        load(tags.get(image.tiled ? TAG.TileByteCounts : TAG.StripByteCounts)),
      ]).then(([offsets, counts]) => ({offsets, counts}))
      pending.catch(() => this.blockArrays.delete(image.index))
      this.blockArrays.set(image.index, pending)
    }
    return pending
  }

  /** Rows held by block row `ty` (the last strip of a stripped image may be shorter; tiles are always full). */
  private blockRows(image: CogImage, ty: number) {
    return image.tiled ? image.tileHeight : Math.min(image.tileHeight, image.height - ty * image.tileHeight)
  }

  private async decodeBlock(image: CogImage, compressed: Uint8Array, ty: number): Promise<CogSamples> {
    const rows = this.blockRows(image, ty)
    const samplesInRow = image.tileWidth * (image.planarConfiguration === 1 ? image.samplesPerPixel : 1)
    const bytesPerSample = image.bitsPerSample / 8
    const expected = rows * samplesInRow * bytesPerSample
    let bytes: Uint8Array
    switch (image.compression) {
      case 1: bytes = compressed; break
      case 8: case 32946: bytes = new Uint8Array(await inflateTiff(compressed, expected)); break
      case 5: bytes = lzw(compressed, expected); break
      case 32773: bytes = packBits(compressed, expected); break
      default: {
        const custom = await this.options.decompress?.(image.compression, compressed, image)
        if (!custom) throw new CogError('codec', `TIFF compression ${image.compression} is not supported; pass decompress or use ./data/geotiff`)
        bytes = custom
      }
    }
    if (bytes.length < expected) throw new CogError('format', `Block holds ${bytes.length} bytes, expected ${expected}`)
    if (image.predictor === 3) {
      if (image.sampleFormat !== 3) throw new CogError('format', 'Floating-point predictor on integer samples')
      bytes = bytes.slice(0, expected)
      const stride = image.planarConfiguration === 1 ? image.samplesPerPixel : 1, rowBytes = samplesInRow * bytesPerSample
      for (let r = 0; r < rows; r++) floatingPointRow(bytes.subarray(r * rowBytes, (r + 1) * rowBytes), stride, bytesPerSample)
    }
    const samples = typedSamples(bytes.subarray(0, expected), image, this.littleEndian, image.predictor === 3)
    if (image.predictor === 2) {
      const stride = image.planarConfiguration === 1 ? image.samplesPerPixel : 1
      for (let r = 0; r < rows; r++) {
        const start = r * samplesInRow
        for (let i = start + stride; i < start + samplesInRow; i++) samples[i] += samples[i - stride]
      }
    } else if (image.predictor !== 1 && image.predictor !== 3) throw new CogError('unsupported', `TIFF predictor ${image.predictor}`)
    this.counters.tilesDecoded++
    return samples
  }

  /**
   * One band of a pixel window `[left, top, right, bottom)` of an image as stored (no nodata, scale or unit applied),
   * row-major. Pixels outside the image are NaN. Tiles are read with merged range requests and kept decoded in a cache.
   */
  readWindow(image: CogImage, window: readonly [number, number, number, number],
    options: {sample?: number; signal?: AbortSignal; precision: 'float64'}): Promise<Float64Array>
  readWindow(image: CogImage, window: readonly [number, number, number, number],
    options?: {sample?: number; signal?: AbortSignal}): Promise<Float32Array>
  async readWindow(image: CogImage, window: readonly [left: number, top: number, right: number, bottom: number],
    options: {sample?: number; signal?: AbortSignal; precision?: 'float64'} = {}): Promise<Float32Array | Float64Array> {
    const [left, top, right, bottom] = window
    const sample = options.sample ?? 0, signal = options.signal
    if (![left, top, right, bottom].every(Number.isSafeInteger) || right <= left || bottom <= top) throw new CogError('range', 'Invalid pixel window')
    if (!Number.isSafeInteger(sample) || sample < 0 || sample >= image.samplesPerPixel) throw new CogError('range', `Invalid sample ${sample}`)
    if (![8, 16, 32, 64].includes(image.bitsPerSample) || !arrayType(image)) throw new CogError('unsupported', `${image.bitsPerSample}-bit samples of format ${image.sampleFormat}`)
    const width = right - left, height = bottom - top
    const out = new (options.precision === 'float64' ? Float64Array : Float32Array)(width * height).fill(Number.NaN)
    const x0 = Math.max(0, left), y0 = Math.max(0, top), x1 = Math.min(image.width, right), y1 = Math.min(image.height, bottom)
    if (x0 >= x1 || y0 >= y1) return out
    const tx0 = Math.floor(x0 / image.tileWidth), tx1 = Math.floor((x1 - 1) / image.tileWidth)
    const ty0 = Math.floor(y0 / image.tileHeight), ty1 = Math.floor((y1 - 1) / image.tileHeight)
    const perPlane = image.tilesAcross * image.tilesDown
    const wanted: {tx: number; ty: number; block: number; key: string}[] = []
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const block = (image.planarConfiguration === 2 ? sample * perPlane : 0) + ty * image.tilesAcross + tx
      wanted.push({tx, ty, block, key: `${image.index}/${block}`})
    }
    const decoded = new Map<string, CogSamples | null>()
    const missing = wanted.filter(({key}) => {
      const hit = this.tileCache.peek(key)
      if (hit) {decoded.set(key, hit); this.counters.tileCacheHits++}
      return !hit
    })
    if (missing.length) {
      const {offsets, counts} = await this.blocks(image, signal)
      const parts = missing.map(tile => ({...tile, offset: offsets[tile.block] ?? 0, count: counts[tile.block] ?? 0}))
      // Sparse COGs leave absent tiles at offset 0, length 0: they read as nodata.
      for (const part of parts) if (!part.count) decoded.set(part.key, null)
      const present = parts.filter(part => part.count).sort((a, b) => a.offset - b.offset)
      const gap = this.options.mergeGapBytes ?? 16384, limit = this.options.maxRequestBytes ?? 4 * 1024 * 1024
      const groups: (typeof present)[] = []
      for (const part of present) {
        const group = groups.at(-1), last = group?.at(-1)
        if (group && last && part.offset - (last.offset + last.count) <= gap && part.offset + part.count - group[0].offset <= limit) group.push(part)
        else groups.push([part])
      }
      await mapBounded(groups, this.options.concurrency ?? 4, async (group, _, groupSignal) => {
        const start = group[0].offset, end = Math.max(...group.map(part => part.offset + part.count))
        const bytes = await this.read(start, end - start, groupSignal)
        if (bytes.length < end - start) throw new CogError('format', 'File ends inside a tile')
        for (const part of group) {
          const samples = await this.decodeBlock(image, bytes.subarray(part.offset - start, part.offset - start + part.count), part.ty)
          this.tileCache.set(part.key, samples)
          decoded.set(part.key, samples)
        }
      }, signal)
    }
    const chunky = image.planarConfiguration === 1, spp = chunky ? image.samplesPerPixel : 1, band = chunky ? sample : 0
    for (const {tx, ty, key} of wanted) {
      const samples = decoded.get(key)
      if (!samples) continue
      const bx = tx * image.tileWidth, by = ty * image.tileHeight
      const cx0 = Math.max(x0, bx), cx1 = Math.min(x1, bx + image.tileWidth), cy0 = Math.max(y0, by), cy1 = Math.min(y1, by + this.blockRows(image, ty))
      for (let y = cy0; y < cy1; y++) {
        const row = (y - by) * image.tileWidth, target = (y - top) * width - left
        for (let x = cx0; x < cx1; x++) out[target + x] = samples[(row + x - bx) * spp + band]
      }
    }
    return out
  }

  /** `readWindow` converted to metres: nodata → NaN, GDAL scale/offset applied, feet converted (`unit` overrides the file). */
  async readElevationWindow(image: CogImage, window: readonly [number, number, number, number],
    options: {sample?: number; signal?: AbortSignal; unit?: LengthUnit} = {}): Promise<Float32Array> {
    const raw = await this.readWindow(image, window, options)
    return toMetres(raw, {unit: options.unit ?? image.unit ?? 'metre', scale: image.scale, offset: image.offset, nodata: image.nodata, out: raw})
  }
}

function decodeValues(bytes: Uint8Array, type: number, count: number, little: boolean): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Array<number>(count)
  for (let i = 0; i < count; i++) {
    switch (type) {
      case 1: case 2: case 7: out[i] = view.getUint8(i); break
      case 6: out[i] = view.getInt8(i); break
      case 3: out[i] = view.getUint16(i * 2, little); break
      case 8: out[i] = view.getInt16(i * 2, little); break
      case 4: case 13: out[i] = view.getUint32(i * 4, little); break
      case 9: out[i] = view.getInt32(i * 4, little); break
      case 5: out[i] = view.getUint32(i * 8, little) / view.getUint32(i * 8 + 4, little); break
      case 10: out[i] = view.getInt32(i * 8, little) / view.getInt32(i * 8 + 4, little); break
      case 11: out[i] = view.getFloat32(i * 4, little); break
      case 12: out[i] = view.getFloat64(i * 8, little); break
      case 16: case 18: out[i] = Number(view.getBigUint64(i * 8, little)); break
      case 17: out[i] = Number(view.getBigInt64(i * 8, little)); break
      default: throw new CogError('format', `Unknown TIFF field type ${type}`)
    }
  }
  return out
}

/** Open a COG from a range source, a URL (HTTP range requests) or bytes in memory. */
export async function openCogFile(input: RangeSource | string | ArrayBuffer | Uint8Array, options: CogOpenOptions & {range?: HttpRangeReaderOptions} = {}): Promise<CogFile> {
  const source = typeof input === 'string' ? httpRangeSource(input, options.range)
    : input instanceof ArrayBuffer || input instanceof Uint8Array ? bytesRangeSource(input) : input
  return CogFile.open(source, options)
}

export interface CogElevationOptions extends CogOpenOptions {
  readonly sample?: number
  /** Vertical unit when the file does not declare one, or to override it (default: the file's, else metre). */
  readonly unit?: LengthUnit
  readonly range?: HttpRangeReaderOptions
}

/**
 * An `ElevationSource` over a COG in a geographic CRS whose model coordinates are the body-fixed longitude and latitude
 * of the requested bounds (reprojection stays explicit). Values are metres: nodata → NaN, GDAL scale and offset
 * applied, feet converted. Nodes are sampled bilinearly from the coarsest overview whose pixel step still resolves
 * the output step on both axes; a node outside the raster is NaN.
 */
export function cogElevationSource(input: RangeSource | string | ArrayBuffer | Uint8Array, options: CogElevationOptions = {}): ElevationSource & {file(): Promise<CogFile>} {
  let opened: Promise<CogFile> | undefined
  const file = () => {
    opened ??= openCogFile(input, options)
    opened.catch(() => {opened = undefined})
    return opened
  }
  const id = typeof input === 'string' ? input : 'id' in input ? input.id : 'memory'
  return {id, file, async read(request: GridRequest) {
    const {bounds, width, height, signal} = request
    const grid = defineElevationGrid({bounds, width, height, values: new Float32Array(width * height).fill(Number.NaN)})
    const cog = await file()
    signal?.throwIfAborted()
    const pyramid = cog.pyramid, base = pyramid[0]
    if (!base.transform) throw new CogError('format', 'COG has no georeferencing')
    const [west, south, east, north] = bounds
    const lonStep = (east - west) / (width - 1), latStep = (north - south) / (height - 1)
    let image = base
    const [a, b, , d, e] = base.transform
    if (!base.pixelIsPoint && b === 0 && d === 0) {
      for (const candidate of pyramid) {
        const sx = Math.abs(a) * base.width / candidate.width, sy = Math.abs(e) * base.height / candidate.height
        // A relative tolerance keeps a step computed as (east − west)/(n − 1) from missing an exact match.
        if (sx <= lonStep * (1 + 1e-9) && sy <= latStep * (1 + 1e-9) && candidate.width < image.width) image = candidate
      }
    }
    const [ta, tb, tc, td, te, tf] = image.transform!
    const determinant = ta * te - tb * td
    if (!Number.isFinite(determinant) || determinant === 0) throw new CogError('format', 'Invalid GeoTIFF affine transform')
    const shift = image.pixelIsPoint ? 0 : 0.5
    const project = (lon: number, lat: number): [number, number] => {
      const x = lon - tc, y = lat - tf
      return [(te * x - tb * y) / determinant - shift, (ta * y - td * x) / determinant - shift]
    }
    const corners = [project(west, north), project(east, north), project(west, south), project(east, south)]
    const left = Math.max(0, Math.floor(Math.min(...corners.map(c => c[0])))), top = Math.max(0, Math.floor(Math.min(...corners.map(c => c[1]))))
    const right = Math.min(image.width, Math.ceil(Math.max(...corners.map(c => c[0]))) + 1), bottom = Math.min(image.height, Math.ceil(Math.max(...corners.map(c => c[1]))) + 1)
    if (left >= right || top >= bottom) return grid
    const window = await cog.readElevationWindow(image, [left, top, right, bottom], {sample: options.sample, signal, unit: options.unit})
    const stride = right - left
    const at = (x: number, y: number) => window[(y - top) * stride + x - left]
    const values = grid.values
    for (let row = 0; row < height; row++) {
      const lat = row === height - 1 ? south : north - row * latStep
      for (let column = 0; column < width; column++) {
        const lon = column === width - 1 ? east : west + column * lonStep
        const [px, py] = project(lon, lat)
        if (px < -shift || px > image.width - 1 + shift || py < -shift || py > image.height - 1 + shift) continue
        const x = Math.max(left, Math.min(px, right - 1)), y = Math.max(top, Math.min(py, bottom - 1))
        const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, right - 1), y1 = Math.min(y0 + 1, bottom - 1), tx = x - x0, ty = y - y0
        values[row * width + column] = (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty
      }
    }
    return grid
  }}
}

/** The model bounds `[west, south, east, north]` of an image (pixel edges, or centres widened by half a pixel). */
export function cogImageBounds(image: CogImage): Bounds {
  if (!image.transform) throw new CogError('format', 'Image has no georeferencing')
  const [a, b, c, d, e, f] = image.transform, shift = image.pixelIsPoint ? -0.5 : 0
  const xs: number[] = [], ys: number[] = []
  for (const [col, row] of [[shift, shift], [image.width + shift, shift], [shift, image.height + shift], [image.width + shift, image.height + shift]]) {
    xs.push(a * col + b * row + c)
    ys.push(d * col + e * row + f)
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
