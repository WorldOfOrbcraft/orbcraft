import type {NativePages, NativePage} from './rasterPages'
// Exact-sample elevation windows composed from tiled range-addressable rasters.
// Generic: layers, URLs, datums and attributions come from the caller, never from this module.
import type {GeoTIFF, GeoTIFFImage} from 'geotiff'
import {ByteCache, HttpRangeReader, type HttpRange, type HttpRangeReaderOptions} from './cache'
import {mapBounded, raceAbort} from './concurrency'
import type {FetchRequest} from './stream'

/** `[west, south, east, north]` in degrees, body-fixed, east-positive. `east` may exceed 180 to cross the antimeridian. */
export type ReliefBounds = readonly [west: number, south: number, east: number, north: number]

export interface ReliefTile {
  readonly url: string
  /** Extent the tile is responsible for, with west in [-180, 180). The raster's own georeference places samples. */
  readonly bounds: ReliefBounds
}

export interface ReliefLayer {
  /** Stable key, also used for caching. */
  readonly id: string
  /** Attribution label returned in `sources`. */
  readonly source: string
  /** Vertical datum of the values, e.g. `EGM2008`. */
  readonly datum: string
  /** Tiles intersecting a canonical box whose longitudes lie within [-180, 180]. */
  tiles(bounds: ReliefBounds): readonly ReliefTile[]
  /** Tried for the area of any tile this layer cannot deliver, whether absent (404/410) or failed. */
  readonly fallback?: ReliefLayer
  /** Whether a finite sample replaces the value lower layers left in a cell (`below` may be NaN). Default: always. */
  accept?(value: number, below: number): boolean
  /** Samples outside `[min, max]` metres are treated as missing. */
  readonly valid?: readonly [min: number, max: number]
  /** Range-reader settings such as `fetch`, `request` or an immutable `version`. The cache is shared by the window. */
  readonly range?: Omit<HttpRangeReaderOptions, 'cache'>
  /** Use overviews whose spacing still resolves the output cells. Default true. Overview samples are aggregates, and are flagged. */
  readonly overviews?: boolean
}

export interface ReliefWindowOptions {
  /** Composited from first (base) to last (top). At most 254 layers including fallbacks. */
  readonly layers: readonly ReliefLayer[]
  /** Largest east-west and north-south extent in degrees. Default 3. */
  readonly maxSpan?: number
  /** Largest width and height in cells. Default 1024. */
  readonly maxSize?: number
  /** Byte budget of the shared range cache. Default 48 MB. */
  readonly cacheBytes?: number
  /** Open raster handles kept. Default 24. */
  readonly maxHandles?: number
  /** Tile reads in flight. Default 4. */
  readonly concurrency?: number
  /** A tile read slower than this counts as failed and its fallback is tried. Default 30 s. */
  readonly tileTimeoutMs?: number
  /** Reads shorter than this share aligned chunks of this size; longer reads (tiles, strips) are fetched exactly. Default 65536. */
  readonly blockSize?: number
  /** Ignored. Fetched bytes live only in the shared range cache, bounded by `cacheBytes`. */
  readonly blockCacheSize?: number
}

export interface ReliefWindowSource {
  readonly id: string
  readonly source: string
  readonly datum: string
  /** Coarsest spacing of the raster level sampled, `[longitude, latitude]` arc-seconds. */
  readonly arcSeconds: readonly [number, number]
  /** Some cells came from an overview (aggregated) rather than full-resolution samples. */
  readonly overview: boolean
  /** Output cells are finer than the source spacing, so neighbouring cells repeat one sample. */
  readonly repeated: boolean
  readonly cells: number
}

export interface ReliefWindowFailure {readonly layer: string; readonly url: string; readonly message: string}

export interface ReliefWindowResult {
  /** North-up, row-major, cell-centred metres; NaN where no layer has a sample. */
  readonly values: Float32Array
  /** Per cell, the index into `sources` that supplied the value; 255 where missing. */
  readonly sourceIndex: Uint8Array
  /** Attribution of every source that supplied at least one cell. */
  readonly sources: string[]
  readonly layers: ReliefWindowSource[]
  /** Coarsest latitude spacing in arc-seconds among the sources used; NaN when nothing was sampled. */
  readonly arcSeconds: number
  /** The vertical datums used, joined with `; ` when they differ. */
  readonly datum: string
  readonly missing: number
  /** Tiles that failed for reasons other than being absent. Their fallbacks were tried. */
  readonly failures: ReliefWindowFailure[]
}

export interface ReliefWindow {
  load(bounds: ReliefBounds, width: number, height: number, signal?: AbortSignal): Promise<ReliefWindowResult>
  /** Release cached handles, bytes and remembered absent tiles. */
  clear(): void
}

export const RELIEF_MISSING = 255

/** Raised through a range read when the server says the tile does not exist. */
export class ReliefTileAbsent extends Error {
  constructor(readonly url: string, readonly status: number) {
    super(`Relief tile absent (${status})`)
    this.name = 'ReliefTileAbsent'
  }
}

function requestUrl(input: Parameters<typeof fetch>[0]) {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
}

/**
 * Wrap a fetch for servers that answer ranges with CORS but do not expose `Content-Range` (or `ETag`).
 * Content-Length is CORS-safelisted, so the total comes from one HEAD per URL and the range from the request.
 * Only 206 replies are rewritten; anything else passes through for the range reader to judge.
 */
export function revealRangeHeaders(base?: FetchRequest): FetchRequest {
  const totals = new Map<string, Promise<number | null>>()
  const send: FetchRequest = base ?? ((...args) => globalThis.fetch(...args))
  // One HEAD serves every reader of the URL, so no single reader's signal may cancel it; each reader stops waiting on its own.
  const total = (url: string, init: RequestInit | undefined) => {
    let known = totals.get(url)
    if (!known) {
      known = send(url, {method: 'HEAD', credentials: init?.credentials, mode: init?.mode})
        .then(response => {
          const length = Number(response.headers.get('content-length') ?? Number.NaN)
          return response.ok && Number.isSafeInteger(length) && length > 0 ? length : null
        })
      known.then(value => { if (value === null) totals.delete(url) }, () => totals.delete(url))
      totals.set(url, known)
    }
    return raceAbort(known, init?.signal ?? undefined)
  }
  return async (input, init) => {
    const response = await send(input, init)
    if (response.status !== 206 || response.headers.get('content-range')) return response
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '')
    const length = Number(response.headers.get('content-length') ?? Number.NaN)
    if (!range || !Number.isSafeInteger(length) || length <= 0) return response
    const size = await total(requestUrl(input), init)
    if (size === null) return response
    const start = Number(range[1])
    const headers = new Headers(response.headers)
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${size}`)
    return new Response(response.body, {status: 206, statusText: response.statusText, headers})
  }
}

// geotiff turns failed block reads into an AggregateError of empty entries, so the
// wrapper itself records which URLs were absent and why the others failed.
function observed(base: FetchRequest | undefined, absent: (url: string) => void, failed: (url: string, message: string) => void): FetchRequest {
  const send: FetchRequest = base ?? ((...args) => globalThis.fetch(...args))
  return async (input, init) => {
    const url = requestUrl(input)
    let response: Response
    try {
      response = await send(input, init)
    } catch (error) {
      if (!init?.signal?.aborted) failed(url, error instanceof Error ? error.message : String(error))
      throw error
    }
    if (response.status === 404 || response.status === 410) {
      absent(url)
      await response.body?.cancel().catch(() => undefined)
      throw new ReliefTileAbsent(url, response.status)
    }
    if (response.status !== 206) failed(url, `HTTP ${response.status}`)
    return response
  }
}

type Slice = {offset: number; length: number}

/**
 * A geotiff source over the window's range cache. Reads shorter than `chunkBytes` (headers, offset tables) share
 * aligned chunks; longer ones (tiles, strips) are fetched exactly. Every read is a reference-counted `ByteCache` load,
 * so a reader that aborts cancels a transfer only when no other reader still waits for it, and every rejection
 * reaches a caller. geotiff's own `BlockedSource` binds a shared block to the first reader's signal and leaves blocks
 * of an aborted read queued for the next reader's request, which no caller awaits.
 */
function rangeSource(url: string, range: HttpRangeReaderOptions, chunkBytes: number) {
  const options = {conditional: false, maxReadBytes: Number.MAX_SAFE_INTEGER, ...range}
  const small = new HttpRangeReader(url, {...options, alignChunks: true, chunkBytes})
  const large = new HttpRangeReader(url, {...options, alignChunks: false, chunkBytes: Number.MAX_SAFE_INTEGER})
  return {
    get fileSize() { return null },
    fetch(slices: readonly Slice[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
      return Promise.all(slices.map(async ({offset, length}) => {
        if (!(length > 0)) return new ArrayBuffer(0)
        const {bytes} = await (length < chunkBytes ? small : large).read(offset, offset + length - 1, signal ?? undefined)
        // A fresh copy of exactly the slice; cached chunks are never handed out.
        return bytes.buffer as ArrayBuffer
      }))
    },
    async close() {},
  }
}

interface Level {image: GeoTIFFImage | NativePage; width: number; height: number; west: number; north: number; dx: number; dy: number; overview: boolean}

async function levels(tiff: GeoTIFF | NativePages): Promise<Level[]> {
  const base = await tiff.getImage()
  const directory = base.getFileDirectory()
  const matrix = directory.getValue('ModelTransformation') as number[] | undefined
  if (matrix && (matrix[1] !== 0 || matrix[4] !== 0)) throw new Error('Rotated relief rasters are not supported')
  const [originX, originY] = base.getOrigin(), [resX, resY] = base.getResolution()
  if (!(resX > 0) || !(resY < 0)) throw new Error('Relief rasters must be north-up with positive longitude steps')
  // PixelIsPoint places the origin on the first sample, PixelIsArea on its corner.
  const point = base.getGeoKeys()?.GTRasterTypeGeoKey === 2
  const west = originX - (point ? resX / 2 : 0), north = originY - (point ? resY / 2 : 0)
  const spanX = base.getWidth() * resX, spanY = -base.getHeight() * resY
  const result: Level[] = [{image: base, width: base.getWidth(), height: base.getHeight(), west, north, dx: resX, dy: -resY, overview: false}]
  const count = await tiff.getImageCount()
  for (let i = 1; i < count; i++) {
    const image = await tiff.getImage(i), tags = image.getFileDirectory()
    if (tags.getValue('SubfileType') !== 2 && !((Number(tags.getValue('NewSubfileType') ?? 0)) & 1)) continue
    if (image.getSamplesPerPixel() !== base.getSamplesPerPixel()) continue
    result.push({image, width: image.getWidth(), height: image.getHeight(), west, north, dx: spanX / image.getWidth(), dy: spanY / image.getHeight(), overview: true})
  }
  return result.sort((a, b) => a.dx - b.dx)
}

interface Piece {west: number; east: number; south: number; north: number; shift: number}

interface Grid {
  west: number; south: number; east: number; north: number; width: number; height: number
  dLon: number; dLat: number
}

interface Contribution {key: number; arcLon: number; arcLat: number; overview: boolean; repeated: boolean}

interface LayerPass {
  values: Float32Array
  source: Uint8Array
  contributions: Map<number, Contribution>
}

const inside = (value: number, low: number, high: number, closeHigh: boolean) => value >= low && (value < high || (closeHigh && value === high))

/** Compose an exact-sample relief window from tiled COG layers, sharing one range cache. */
export function createReliefWindow(options: ReliefWindowOptions): ReliefWindow {
  const maxSpan = options.maxSpan ?? 3, maxSize = options.maxSize ?? 1024
  const concurrency = options.concurrency ?? 4, tileTimeoutMs = options.tileTimeoutMs ?? 30_000
  const flat: ReliefLayer[] = []
  const ids = new Map<ReliefLayer, number>()
  const register = (layer: ReliefLayer) => {
    for (let current: ReliefLayer | undefined = layer; current && !ids.has(current); current = current.fallback) {
      ids.set(current, flat.length)
      flat.push(current)
    }
  }
  options.layers.forEach(register)
  if (options.layers.length === 0) throw new RangeError('A relief window needs at least one layer')
  if (flat.length >= RELIEF_MISSING) throw new RangeError('Too many relief layers')

  const bytes = new ByteCache<HttpRange>(options.cacheBytes ?? 48_000_000, range => range.bytes.byteLength)
  const handles = ByteCache.count<{tiff: GeoTIFF | NativePages; levels: Level[]}>(options.maxHandles ?? 24, {
    onEvict: handle => { void Promise.resolve(handle.tiff.close()).catch(() => undefined) },
  })
  const chunkBytes = options.blockSize ?? 65536
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) throw new RangeError('Relief block size must be a positive integer')
  // Bytes of a layer without a fixed version are kept per open handle, as geotiff's block cache kept them.
  let opened = 0
  const absent = new Set<string>()
  const reasons = new Map<string, string>()
  const fetchers = new Map<ReliefLayer, FetchRequest>(flat.map(layer => [layer, observed(layer.range?.fetch,
    url => absent.add(`${layer.id}\n${url}`),
    (url, message) => reasons.set(`${layer.id}\n${url}`, message))]))

  function open(layer: ReliefLayer, url: string, signal: AbortSignal) {
    const key = `${layer.id}\n${url}`
    return handles.get(key, async load => {
      const {tryPages} = await import('./rasterPages')
      load.throwIfAborted()
      const version = layer.range?.version ?? `handle ${++opened}`
      const source = rangeSource(url, {request: {credentials: 'omit'}, ...layer.range, version, fetch: fetchers.get(layer), cache: bytes}, chunkBytes)
      const native = await tryPages({id: url, async read(offset, length, signal) {
        const [data] = await source.fetch([{offset, length}], signal)
        return new Uint8Array(data)
      }}, {signal: load, headerBytes: Math.min(16384, chunkBytes)})
      if (native?.georeferenced) return {tiff: native, levels: await levels(native)}
      const {GeoTIFF} = await import('geotiff')
      const tiff = await GeoTIFF.fromSource(source as unknown as Parameters<typeof GeoTIFF.fromSource>[0], undefined, load)
      return {tiff, levels: await levels(tiff)}
    }, {signal}).catch(error => { handles.delete(key); throw error })
  }

  async function readTile(layer: ReliefLayer, tile: ReliefTile, piece: Piece, grid: Grid, pass: LayerPass, signal: AbortSignal) {
    const [tw, ts, te, tn] = tile.bounds
    const columns: number[] = [], lons: number[] = [], rows: number[] = [], lats: number[] = []
    for (let column = 0; column < grid.width; column++) {
      const lon = grid.west + (column + 0.5) * grid.dLon - piece.shift
      if (inside(lon, Math.max(tw, piece.west), Math.min(te, piece.east), te >= 180)) { columns.push(column); lons.push(lon) }
    }
    for (let row = 0; row < grid.height; row++) {
      const lat = grid.north - (row + 0.5) * grid.dLat
      if (inside(lat, ts, tn, tn >= 90)) { rows.push(row); lats.push(lat) }
    }
    const pending = rows.length > 0 && columns.some(column => rows.some(row => !Number.isFinite(pass.values[row * grid.width + column])))
    if (!pending) return
    const {levels: available} = await open(layer, tile.url, signal)
    const useOverviews = layer.overviews ?? true
    let level = available[0]
    if (useOverviews) for (const candidate of available) if (candidate.dx <= grid.dLon && candidate.dy <= grid.dLat) level = candidate
    const xs = lons.map(lon => Math.floor((lon - level.west) / level.dx))
    const ys = lats.map(lat => Math.floor((level.north - lat) / level.dy))
    const xIn = xs.map(x => x >= 0 && x < level.width), yIn = ys.map(y => y >= 0 && y < level.height)
    const validX = xs.filter((_, i) => xIn[i]), validY = ys.filter((_, i) => yIn[i])
    if (!validX.length || !validY.length) return
    const minX = Math.min(...validX), maxX = Math.max(...validX), minY = Math.min(...validY), maxY = Math.max(...validY)
    const stride = maxX - minX + 1
    const raster = await level.image.readRasters({window: [minX, minY, maxX + 1, maxY + 1], samples: [0], interleave: true, signal}) as unknown as ArrayLike<number>
    signal.throwIfAborted()
    const rawNoData = level.image.getGDALNoData() ?? available[0].image.getGDALNoData()
    const noData = rawNoData === null ? null : raster instanceof Float32Array ? Math.fround(rawNoData) : rawNoData
    const [min, max] = layer.valid ?? [-Infinity, Infinity]
    const key = ids.get(layer)!
    let wrote = 0
    for (let r = 0; r < rows.length; r++) {
      if (!yIn[r]) continue
      for (let c = 0; c < columns.length; c++) {
        if (!xIn[c]) continue
        const cell = rows[r] * grid.width + columns[c]
        if (Number.isFinite(pass.values[cell])) continue
        const value = raster[(ys[r] - minY) * stride + xs[c] - minX]
        if (value === noData || !Number.isFinite(value) || value < min || value > max) continue
        pass.values[cell] = value
        pass.source[cell] = key
        wrote++
      }
    }
    if (!wrote) return
    const arcLon = level.dx * 3600, arcLat = level.dy * 3600
    const previous = pass.contributions.get(key)
    pass.contributions.set(key, {
      key,
      arcLon: Math.max(arcLon, previous?.arcLon ?? 0),
      arcLat: Math.max(arcLat, previous?.arcLat ?? 0),
      overview: level.overview || !!previous?.overview,
      repeated: grid.dLon < level.dx * (1 - 1e-9) || grid.dLat < level.dy * (1 - 1e-9) || !!previous?.repeated,
    })
  }

  async function fillLayer(layer: ReliefLayer, piece: Piece, grid: Grid, pass: LayerPass, failures: ReliefWindowFailure[], signal: AbortSignal): Promise<void> {
    const tiles = layer.tiles([piece.west, piece.south, piece.east, piece.north])
    await mapBounded(tiles, concurrency, async tile => {
      let failed = absent.has(`${layer.id}\n${tile.url}`)
      if (!failed) {
        const deadline = AbortSignal.timeout(tileTimeoutMs)
        const tileSignal = AbortSignal.any([signal, deadline])
        try {
          await readTile(layer, tile, piece, grid, pass, tileSignal)
        } catch (error) {
          if (signal.aborted) throw signal.reason
          failed = true
          const key = `${layer.id}\n${tile.url}`
          if (!absent.has(key)) {
            const reason = reasons.get(key)
            reasons.delete(key)
            failures.push({layer: layer.id, url: tile.url, message: deadline.aborted ? `Timed out after ${tileTimeoutMs} ms` : reason ?? (error instanceof Error ? error.message : String(error))})
          }
        }
      }
      if (failed && layer.fallback) {
        const [tw, ts, te, tn] = tile.bounds
        const west = Math.max(piece.west, tw), east = Math.min(piece.east, te), south = Math.max(piece.south, ts), north = Math.min(piece.north, tn)
        if (west < east && south < north) await fillLayer(layer.fallback, {west, east, south, north, shift: piece.shift}, grid, pass, failures, signal)
      }
    }, signal, {abortOnFailure: true})
  }

  async function load(bounds: ReliefBounds, width: number, height: number, signal: AbortSignal = new AbortController().signal): Promise<ReliefWindowResult> {
    signal.throwIfAborted()
    let [west, south, east, north] = bounds
    if (![west, south, east, north].every(Number.isFinite)) throw new RangeError('Relief bounds must be finite')
    if (!(south >= -90 && north <= 90 && south < north && west < east)) throw new RangeError('Relief bounds must have south < north within [-90, 90] and west < east')
    if (east - west > maxSpan + 1e-9 || north - south > maxSpan + 1e-9) throw new RangeError(`Relief windows span at most ${maxSpan} degrees`)
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > maxSize || height > maxSize) {
      throw new RangeError(`Relief windows are 1 to ${maxSize} cells on each side`)
    }
    const turns = Math.floor((west + 180) / 360) * 360
    west -= turns; east -= turns
    const grid: Grid = {west, south, east, north, width, height, dLon: (east - west) / width, dLat: (north - south) / height}
    const pieces: Piece[] = [{west, east: Math.min(east, 180), south, north, shift: 0}]
    if (east > 180) pieces.push({west: -180, east: east - 360, south, north, shift: 360})

    const size = width * height
    const values = new Float32Array(size).fill(Number.NaN)
    const source = new Uint8Array(size).fill(RELIEF_MISSING)
    const failures: ReliefWindowFailure[] = []
    const passes = await Promise.all(options.layers.map(async layer => {
      const pass: LayerPass = {values: new Float32Array(size).fill(Number.NaN), source: new Uint8Array(size).fill(RELIEF_MISSING), contributions: new Map()}
      for (const piece of pieces) await fillLayer(layer, piece, grid, pass, failures, signal)
      return pass
    }))
    signal.throwIfAborted()

    for (const pass of passes) {
      for (let i = 0; i < size; i++) {
        const value = pass.values[i]
        if (!Number.isFinite(value)) continue
        const layer = flat[pass.source[i]]
        const below = values[i]
        if (Number.isFinite(below) && layer.accept && !layer.accept(value, below)) continue
        values[i] = value
        source[i] = pass.source[i]
      }
    }

    const counts = new Map<number, number>()
    let missing = 0
    for (let i = 0; i < size; i++) {
      if (source[i] === RELIEF_MISSING) missing++
      else counts.set(source[i], (counts.get(source[i]) ?? 0) + 1)
    }
    const used = flat.map((_, key) => key).filter(key => counts.has(key))
    const remap = new Uint8Array(RELIEF_MISSING + 1).fill(RELIEF_MISSING)
    used.forEach((key, index) => { remap[key] = index })
    for (let i = 0; i < size; i++) source[i] = remap[source[i]]

    const layers: ReliefWindowSource[] = used.map(key => {
      const layer = flat[key]
      const parts = passes.map(pass => pass.contributions.get(key)).filter((part): part is Contribution => !!part)
      return {
        id: layer.id, source: layer.source, datum: layer.datum,
        arcSeconds: [Math.max(...parts.map(part => part.arcLon)), Math.max(...parts.map(part => part.arcLat))] as const,
        overview: parts.some(part => part.overview),
        repeated: parts.some(part => part.repeated),
        cells: counts.get(key)!,
      }
    })
    return {
      values, sourceIndex: source,
      sources: layers.map(layer => layer.source),
      layers,
      arcSeconds: layers.length ? Math.max(...layers.map(layer => layer.arcSeconds[1])) : Number.NaN,
      datum: [...new Set(layers.map(layer => layer.datum))].join('; '),
      missing, failures,
    }
  }

  return {
    load,
    clear() { handles.clear(); bytes.clear(); absent.clear(); reasons.clear() },
  }
}

/** Tiles of a regular `size`-degree grid aligned on whole multiples from -180/-90, named by their south-west corner. */
export function gridTiles(size: number, url: (west: number, south: number) => string | null, extent: ReliefBounds = [-180, -90, 180, 90]) {
  return (bounds: ReliefBounds): ReliefTile[] => {
    const [west, south, east, north] = bounds
    const tiles: ReliefTile[] = []
    const x0 = Math.floor((Math.max(west, extent[0]) - extent[0]) / size), x1 = Math.ceil((Math.min(east, extent[2]) - extent[0]) / size)
    const y0 = Math.floor((Math.max(south, extent[1]) - extent[1]) / size), y1 = Math.ceil((Math.min(north, extent[3]) - extent[1]) / size)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const tileWest = extent[0] + x * size, tileSouth = extent[1] + y * size
      const href = url(tileWest, tileSouth)
      if (href) tiles.push({url: href, bounds: [tileWest, tileSouth, tileWest + size, tileSouth + size]})
    }
    return tiles
  }
}
