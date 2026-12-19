// Tiled static sea-water connectivity ("hydro" spill levels) assembled into exact-sample windows.
// Generic: the asset folder, its manifest and the attribution come from the caller, never from this module.
//
// The data are two Int16 planes per tile, heights then spill levels, on a global cell-centred grid whose rows
// run north to south and columns west to east. A spill plane is stored absolute (`spillM`) or as an excess over
// the height (`spillExcessM`); the manifest says which, and `HydroWindow.spill` is always metres. Scientific data
// stay as stored: nothing is resampled or smoothed, a window is a copy of source cells.
import {platformLittleEndian as LITTLE_ENDIAN} from '../core/byteOrder'
import {ByteCache} from './cache'
import {decodeStoredBytes} from './bytes'
import {Admission, lazyOnce, linkSignals, mapBounded, raceAbort, retry} from './concurrency'
import {ByteLimitError, checkContentLength, readBoundedStream, type FetchRequest} from './stream'
import {wrapAngle} from '../core/angles'
import {globalCellIndex} from '../core/globalCell'

/** `[west, south, east, north]` in degrees, body-fixed, east-positive. `east` may exceed 180 to cross the antimeridian. */
export type HydroBounds = readonly [west: number, south: number, east: number, north: number]

/** How the spill plane is stored: the level itself, or its excess over the height (`spill - height`). */
export type HydroSpillPlane = 'absolute' | 'excess'

/** Sentinels of the format: a missing sample, and a spill level no ocean path reaches. */
export const HYDRO_NODATA = -32768
export const HYDRO_UNREACHED = 32767

/** What the manifest says about the grid; see `parseHydroManifest`. */
export interface HydroGrid {
  /** Cells of the whole globe. */
  readonly width: number
  readonly height: number
  /** Cell size in arc-seconds (both directions). */
  readonly arcSeconds: number
  /** Cells per degree. */
  readonly cellsPerDegree: number
  readonly tileSize: number
  readonly columns: number
  readonly rows: number
  readonly spillPlane: HydroSpillPlane
  readonly nodata: number
  readonly unreached: number
  /** Decompressed bytes of one tile: two Int16 planes. */
  readonly tilePayloadBytes: number
  /** Path of a tile below the asset folder. */
  tilePath(col: number, row: number): string
  readonly overview: HydroOverviewGrid | undefined
  /** Changes whenever the stored representation or its checksums change; compare two manifests with it. */
  readonly fingerprint: string
}

export interface HydroOverviewGrid {
  readonly path: string
  readonly width: number
  readonly height: number
  readonly factor: number
  readonly arcSeconds: number
  readonly payloadBytes: number
}

/** A rectangle of source cells, row 0 north. Heights are metres; spill levels are metres too (never the stored excess). */
export interface HydroWindow {
  /** Edges of the cells actually held `[west, south, east, north]`; west is in [-180, 180) and east may exceed 180. */
  readonly bounds: HydroBounds
  readonly width: number
  readonly height: number
  /** Metres; `HYDRO_NODATA` where the source has no sample. */
  readonly heights: Int16Array
  /** Metres: the lowest uniform sea level at which the cell is under water and joined to the open ocean.
   * `HYDRO_NODATA` where missing, `HYDRO_UNREACHED` where no ocean path reaches it. */
  readonly spill: Int16Array
}

/** The cell containing a point, exactly as stored. */
export interface HydroSample {
  readonly height: number
  /** `Infinity` for a cell no ocean path reaches. */
  readonly spill: number
  /** Spacing of the grid the value comes from: the tile grid, or the coarser overview. */
  readonly arcSeconds: number
}

export class HydroManifestError extends Error {
  constructor(message: string) { super(`Hydro manifest: ${message}`) }
}

/** A tile or overview whose bytes cannot be what the manifest describes. Not retried. */
export class HydroDataError extends Error {
  constructor(message: string) { super(`Hydro data: ${message}`) }
}

export class HydroHttpError extends Error {
  constructor(readonly url: string, readonly status: number) { super(`Hydro request for ${url} failed (${status})`) }
}

const INT16 = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= -32768 && (value as number) <= 32767

function record(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new HydroManifestError(`${name} must be an object`)
  return value as Record<string, unknown>
}

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new HydroManifestError(`${name} must be an integer in ${min}..${max}`)
  return value
}

function safePath(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._{}-]+(?:\/[A-Za-z0-9._{}-]+)*$/.test(value) || value.split('/').some(part => part === '.' || part === '..')) {
    throw new HydroManifestError(`${name} must be a relative path of plain segments`)
  }
  return value
}

/** Read and check the fields of a hydro manifest this reader needs; others are ignored, so a caller may pass a
 * subset (for example fields a bundler inlined). Recognises the spill plane from every place the manifest names it
 * (`planes.spillExcessM`, `build.spillPlane`, the `encoding.payload` text) and refuses a manifest whose statements
 * disagree, because decoding the wrong way would give plausible but wrong levels.
 */
export function parseHydroManifest(input: unknown): HydroGrid {
  const manifest = record(input, 'manifest')
  if (manifest.format !== 'orbcraft-hydro-spill') throw new HydroManifestError('not an orbcraft-hydro-spill manifest')
  if (manifest.formatVersion !== 1) throw new HydroManifestError(`unsupported formatVersion ${String(manifest.formatVersion)}`)
  const width = integer(manifest.width, 'width', 2, 1 << 20), height = integer(manifest.height, 'height', 1, 1 << 19)
  if (width !== 2 * height) throw new HydroManifestError('the grid must be global with square cells (width = 2 x height)')
  const bounds = manifest.bounds
  if (!Array.isArray(bounds) || bounds.length !== 4 || bounds[0] !== -180 || bounds[1] !== -90 || bounds[2] !== 180 || bounds[3] !== 90) {
    throw new HydroManifestError('bounds must be the whole globe [-180, -90, 180, 90]')
  }
  const arcSeconds = 360 * 3600 / width
  if (manifest.cellSizeArcSeconds !== undefined && !(Math.abs(Number(manifest.cellSizeArcSeconds) - arcSeconds) < 1e-9)) throw new HydroManifestError('cellSizeArcSeconds does not match the grid')
  if (manifest.rowOrder !== undefined && manifest.rowOrder !== 'north-to-south') throw new HydroManifestError('rows must run north to south')
  if (manifest.columnOrder !== undefined && manifest.columnOrder !== 'west-to-east') throw new HydroManifestError('columns must run west to east')
  const tileSize = integer(manifest.tileSize, 'tileSize', 1, 4096)
  const columns = integer(manifest.columns, 'columns', 1, 1 << 20), rows = integer(manifest.rows, 'rows', 1, 1 << 19)
  if (columns * tileSize !== width || rows * tileSize !== height) throw new HydroManifestError('columns x tileSize and rows x tileSize must equal the grid')
  const template = safePath(manifest.tileTemplate, 'tileTemplate')
  if (!template.includes('{col}') || !template.includes('{row}')) throw new HydroManifestError('tileTemplate needs {col} and {row}')

  const encoding = manifest.encoding === undefined ? {} : record(manifest.encoding, 'encoding')
  const tilePayloadBytes = 4 * tileSize * tileSize
  if (encoding.tilePayloadBytes !== undefined && encoding.tilePayloadBytes !== tilePayloadBytes) throw new HydroManifestError('tilePayloadBytes does not match two Int16 planes of a tile')

  const planes = manifest.planes === undefined ? {} : record(manifest.planes, 'planes')
  const build = manifest.build === undefined ? {} : record(manifest.build, 'build')
  const claims = new Set<HydroSpillPlane>()
  if ('spillExcessM' in planes) claims.add('excess')
  else if ('spillM' in planes) claims.add('absolute')
  if (build.spillPlane !== undefined) {
    if (build.spillPlane !== 'absolute' && build.spillPlane !== 'excess') throw new HydroManifestError(`unknown spillPlane ${String(build.spillPlane)}`)
    claims.add(build.spillPlane)
  }
  if (typeof encoding.payload === 'string') claims.add(/spillExcessM/.test(encoding.payload) ? 'excess' : 'absolute')
  if (claims.size === 0) throw new HydroManifestError('the manifest does not say whether the spill plane is absolute or excess')
  if (claims.size > 1) throw new HydroManifestError('the manifest disagrees with itself about the spill plane (absolute or excess)')
  const spillPlane = [...claims][0]
  const heightPlane = planes.heightM === undefined ? {} : record(planes.heightM, 'planes.heightM')
  const spillRecord = record(planes[spillPlane === 'excess' ? 'spillExcessM' : 'spillM'] ?? {}, 'the spill plane')
  const levels = planes.spillM === undefined ? {} : record(planes.spillM, 'planes.spillM')
  const nodata = heightPlane.nodata ?? spillRecord.nodata ?? levels.nodata ?? HYDRO_NODATA
  const unreached = spillRecord.unreached ?? levels.unreached ?? HYDRO_UNREACHED
  if (!INT16(nodata) || !INT16(unreached) || nodata === unreached) throw new HydroManifestError('nodata and unreached must be distinct Int16 values')

  let overview: HydroOverviewGrid | undefined
  if (manifest.overview !== undefined) {
    const source = record(manifest.overview, 'overview')
    const factor = integer(source.factor, 'overview.factor', 1, 4096)
    const ow = integer(source.width, 'overview.width', 1, width), oh = integer(source.height, 'overview.height', 1, height)
    if (ow * factor !== width || oh * factor !== height) throw new HydroManifestError('the overview must divide the grid by its factor')
    const payloadBytes = 4 * ow * oh
    if (encoding.overviewPayloadBytes !== undefined && encoding.overviewPayloadBytes !== payloadBytes) throw new HydroManifestError('overviewPayloadBytes does not match two Int16 planes of the overview')
    overview = {path: safePath(source.path, 'overview.path'), width: ow, height: oh, factor, arcSeconds: arcSeconds * factor, payloadBytes}
  }
  const fingerprint = JSON.stringify([manifest.formatVersion, spillPlane, width, height, tileSize, nodata, unreached,
    manifest.tilesPayloadSha256 ?? null, (manifest.overview as {payloadSha256?: unknown} | undefined)?.payloadSha256 ?? null])
  return {
    width, height, arcSeconds, cellsPerDegree: width / 360, tileSize, columns, rows, spillPlane, nodata, unreached, tilePayloadBytes, overview, fingerprint,
    tilePath: (col, row) => template.replace('{col}', String(col)).replace('{row}', String(row)),
  }
}



function readPlane(bytes: Uint8Array, offset: number, out: Int16Array): void {
  if (LITTLE_ENDIAN) { new Uint8Array(out.buffer, out.byteOffset, out.byteLength).set(bytes.subarray(offset, offset + out.byteLength)); return }
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, out.byteLength)
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(2 * i, true)
}

/** Decode a decompressed tile or overview payload (heights, then the spill plane, Int16 little-endian) into planes
 * whose spill is metres. An excess plane is added back to the heights; a value that cannot belong to the format
 * (a negative excess, a level below its height, a sum past Int16) throws `HydroDataError`.
 */
export function decodeHydroPlanes(payload: Uint8Array, cells: number, grid: Pick<HydroGrid, 'spillPlane' | 'nodata' | 'unreached'>): {heights: Int16Array; spill: Int16Array} {
  if (!Number.isSafeInteger(cells) || cells < 1 || payload.byteLength !== 4 * cells) throw new HydroDataError(`expected ${4 * cells} bytes, found ${payload.byteLength}`)
  const heights = new Int16Array(cells), spill = new Int16Array(cells)
  readPlane(payload, 0, heights)
  readPlane(payload, 2 * cells, spill)
  const {nodata, unreached} = grid
  if (grid.spillPlane === 'excess') {
    for (let i = 0; i < cells; i++) {
      const excess = spill[i], h = heights[i]
      if (excess === nodata || excess === unreached) continue
      if (excess < 0) throw new HydroDataError('negative spill excess (is the manifest describing these bytes?)')
      if (h === nodata) throw new HydroDataError('spill excess on a cell without a height')
      const level = h + excess
      if (level > 32766) throw new HydroDataError('spill level beyond Int16')
      spill[i] = level
    }
  } else {
    for (let i = 0; i < cells; i++) {
      const level = spill[i], h = heights[i]
      if (level === nodata || level === unreached || h === nodata) continue
      if (level < h) throw new HydroDataError('spill level below its height (is the manifest describing these bytes?)')
    }
  }
  return {heights, spill}
}

export interface HydroTilesOptions {
  /** Folder of the assets: a URL, or a path relative to the page. Tile and overview paths of the manifest join it. */
  readonly baseUrl: string | URL
  /** The parsed manifest (or the fields this reader needs), or a loader for it. Default: `manifest.json` in `baseUrl`. */
  readonly manifest?: unknown | ((signal: AbortSignal) => unknown | Promise<unknown>)
  readonly fetch?: FetchRequest
  readonly init?: Omit<RequestInit, 'signal'>
  /** Largest east-west and north-south extent of a window, degrees, at most 180. Default 28. */
  readonly maxSpan?: number
  /** Byte budget of the decoded tile cache. Default 96 MiB. */
  readonly cacheBytes?: number
  /** Downloads and decodes in flight, shared by windows and point requests. Default 4. */
  readonly concurrency?: number
  /** Windows assembled at once; others wait. Default 2. */
  readonly maxWindows?: number
  /** Windows waiting for a turn before the next is refused. Default 8. */
  readonly maxWaitingWindows?: number
  /** Attempts per download, the first included. Default 3. */
  readonly attempts?: number
  /** Base of the exponential wait between attempts (ms). Default 250. */
  readonly retryDelayMs?: number
  /** A download slower than this counts as failed and may be retried (ms). Default 30 000. */
  readonly attemptTimeoutMs?: number
}

export interface HydroDiagnostics {
  readonly cachedTiles: number
  readonly cachedBytes: number
  readonly tilesInFlight: number
  readonly downloads: number
  readonly retries: number
  readonly windowsActive: number
  readonly windowsWaiting: number
  readonly overviewLoaded: boolean
}

interface HydroTile {readonly heights: Int16Array; readonly spill: Int16Array}

const EPSILON = 1e-6
const disposed = () => new DOMException('Hydro tiles were disposed', 'AbortError')

/** Highest byte count a gzip or plain body of `payloadBytes` can have: stored deflate blocks add about five bytes
 * per 16 KiB, so this stays above any honest file and below anything that is not one. */
const encodedLimit = (payloadBytes: number) => payloadBytes + Math.ceil(payloadBytes / 1024) + 1024

function transient(error: unknown): boolean {
  if (error instanceof HydroHttpError) return error.status === 408 || error.status === 425 || error.status === 429 || error.status >= 500
  return !(error instanceof ByteLimitError || error instanceof HydroDataError || error instanceof HydroManifestError)
}

/** Windows of exact source cells from a tiled hydro asset folder, with a bounded cache and bounded requests. */
export class HydroTiles {
  readonly maxSpan: number
  private readonly fetcher: FetchRequest
  private readonly init: Omit<RequestInit, 'signal'>
  private readonly base: string
  private readonly tiles: ByteCache<HydroTile>
  private readonly overviews = ByteCache.count<HydroWindow>(1)
  private readonly admission: Admission
  private readonly windows: Admission
  private readonly concurrency: number
  private readonly attempts: number
  private readonly retryDelayMs: number
  private readonly attemptTimeoutMs: number
  private readonly life = new AbortController()
  private readonly manifest: (signal: AbortSignal) => unknown | Promise<unknown>
  private readonly gridLoad = lazyOnce(async () => {
    const grid = parseHydroManifest(await this.manifest(this.life.signal))
    this.known = grid
    return grid
  })
  private known: HydroGrid | undefined
  private overviewKnown: HydroWindow | undefined
  private done = false
  private downloads = 0
  private retries = 0

  constructor(options: HydroTilesOptions) {
    this.maxSpan = options.maxSpan ?? 28
    if (!(this.maxSpan > 0 && this.maxSpan <= 180)) throw new RangeError('maxSpan must be in (0, 180] degrees')
    const cacheBytes = options.cacheBytes ?? 96 * 2 ** 20
    this.concurrency = options.concurrency ?? 4
    this.attempts = options.attempts ?? 3
    this.retryDelayMs = options.retryDelayMs ?? 250
    this.attemptTimeoutMs = options.attemptTimeoutMs ?? 30_000
    if (!(this.retryDelayMs >= 0) || !(this.attemptTimeoutMs > 0)) throw new RangeError('Invalid retry timing')
    this.admission = new Admission(this.concurrency)
    this.windows = new Admission(options.maxWindows ?? 2, {maxWaiting: options.maxWaitingWindows ?? 8, queueFullError: () => new Error('Too many hydro windows are waiting')})
    this.tiles = new ByteCache<HydroTile>(cacheBytes, tile => tile.heights.byteLength + tile.spill.byteLength)
    const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.fetcher = fetcher
    this.init = options.init ?? {}
    const base = options.baseUrl instanceof URL ? options.baseUrl.href : options.baseUrl
    this.base = base.endsWith('/') ? base : `${base}/`
    const source = options.manifest
    this.manifest = typeof source === 'function' ? source as (signal: AbortSignal) => unknown
      : source !== undefined ? () => source
      : signal => fetchHydroManifest(this.resolve('manifest.json'), {fetch: fetcher, init: this.init, signal})
  }

  private resolve(path: string): string {
    return this.base.includes(':') ? new URL(path, this.base).href : this.base + path
  }

  /** The grid, once the manifest has been read. */
  get grid(): HydroGrid | undefined { return this.known }

  /** The overview, once loaded. */
  get loadedOverview(): HydroWindow | undefined { return this.overviewKnown }

  get diagnostics(): HydroDiagnostics {
    const cache = this.tiles.diagnostics
    const active = this.windows.diagnostics
    return {cachedTiles: cache.entries, cachedBytes: cache.bytes, tilesInFlight: cache.inFlight, downloads: this.downloads, retries: this.retries,
      windowsActive: active.active, windowsWaiting: active.waiting, overviewLoaded: this.overviewKnown !== undefined}
  }

  /** Read and check the manifest (once; a failure is not remembered). */
  ready(signal?: AbortSignal): Promise<HydroGrid> {
    if (this.done) return Promise.reject(disposed())
    return raceAbort(this.gridLoad(), signal)
  }

  private scoped<T>(signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.done) return Promise.reject(disposed())
    const link = linkSignals([signal, this.life.signal])
    return run(link.signal).finally(link.unlink)
  }

  /** The whole globe at the overview's spacing. Loaded once; a failure may be retried by calling again. */
  overview(signal?: AbortSignal): Promise<HydroWindow> {
    return this.scoped(signal, async linked => {
      const grid = await this.ready(linked)
      const overview = grid.overview
      if (!overview) throw new HydroManifestError('the manifest has no overview')
      return this.overviews.get('overview', async loadSignal => {
        const payload = await this.download(overview.path, overview.payloadBytes, loadSignal)
        const planes = decodeHydroPlanes(payload, overview.width * overview.height, grid)
        const window: HydroWindow = {bounds: [-180, -90, 180, 90], width: overview.width, height: overview.height, ...planes}
        this.overviewKnown = window
        return window
      }, {signal: linked})
    })
  }

  /** Cells covering `bounds`, aligned outward to the source grid, with one more cell on every side for
   * bilinear and slope sampling; rows are cut at the poles and the east edge may pass 180. Every tile it needs
   * is downloaded (at most `concurrency` at a time) and copied; if any fails the call rejects and may be repeated.
   */
  window(bounds: HydroBounds, signal?: AbortSignal): Promise<HydroWindow> {
    return this.scoped(signal, async linked => {
      const grid = await this.ready(linked)
      const plan = this.plan(grid, bounds)
      const release = await this.windows.acquire(linked)
      try {
        const heights = new Int16Array(plan.width * plan.height), spill = new Int16Array(plan.width * plan.height)
        await mapBounded(plan.parts, this.concurrency, async (part, _index, partSignal) => {
          const tile = await this.tile(grid, part.col, part.row, partSignal)
          const size = grid.tileSize
          for (let y = part.y0; y < part.y1; y++) {
            const source = (y - part.row * size) * size + part.sx
            const target = (y - plan.y0) * plan.width + part.x0 - plan.x0
            heights.set(tile.heights.subarray(source, source + part.x1 - part.x0), target)
            spill.set(tile.spill.subarray(source, source + part.x1 - part.x0), target)
          }
        }, linked)
        return {bounds: plan.edges, width: plan.width, height: plan.height, heights, spill}
      } finally {
        release()
      }
    })
  }

  private plan(grid: HydroGrid, bounds: HydroBounds) {
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)) throw new RangeError('Hydro bounds must be four finite numbers')
    const [west, south, east, north] = bounds
    if (!(east > west) || !(north > south)) throw new RangeError('Hydro bounds need west < east and south < north')
    if (east - west > this.maxSpan + EPSILON || north - south > this.maxSpan + EPSILON) throw new RangeError(`A hydro window spans at most ${this.maxSpan} degrees each way`)
    const cpd = grid.cellsPerDegree, size = grid.tileSize
    // Columns are numbered from the antimeridian and may run past the last one or before the first.
    const x0 = Math.floor((west + 180) * cpd + EPSILON) - 1
    const x1 = Math.ceil((east + 180) * cpd - EPSILON) + 1
    // Rows stop at the poles: there is nothing beyond them to pad with.
    const y0 = Math.max(0, Math.floor((90 - Math.min(north, 90)) * cpd + EPSILON) - 1)
    const y1 = Math.min(grid.height, Math.ceil((90 - Math.max(south, -90)) * cpd - EPSILON) + 1)
    if (!(y1 > y0) || south >= 90 || north <= -90) throw new RangeError('Hydro bounds lie outside the globe')
    const width = x1 - x0, height = y1 - y0
    const parts: {col: number; row: number; x0: number; x1: number; sx: number; y0: number; y1: number}[] = []
    for (let row = Math.floor(y0 / size); row <= Math.floor((y1 - 1) / size); row++) {
      for (let x = x0; x < x1;) {
        const wrapped = wrapAngle(x, grid.width), col = Math.floor(wrapped / size)
        const end = Math.min(x1, x + (col + 1) * size - wrapped)
        parts.push({col, row, x0: x, x1: end, sx: wrapped - col * size, y0: Math.max(y0, row * size), y1: Math.min(y1, (row + 1) * size)})
        x = end
      }
    }
    const edgeWest = -180 + wrapAngle(x0, grid.width) / cpd
    const edges: HydroBounds = [edgeWest, 90 - y1 / cpd, edgeWest + width / cpd, 90 - y0 / cpd]
    return {x0, y0, width, height, parts, edges}
  }

  private tile(grid: HydroGrid, col: number, row: number, signal: AbortSignal): Promise<HydroTile> {
    return this.tiles.get({resource: grid.fingerprint, version: this.base, part: `${col}-${row}`}, async loadSignal => {
      const payload = await this.download(grid.tilePath(col, row), grid.tilePayloadBytes, loadSignal)
      return decodeHydroPlanes(payload, grid.tileSize * grid.tileSize, grid)
    }, {signal})
  }

  /** One file: a slot, the fetch, a bounded read and inflation to exactly `payloadBytes`, retried when transient. */
  private async download(path: string, payloadBytes: number, signal: AbortSignal): Promise<Uint8Array> {
    const url = this.resolve(path)
    const release = await this.admission.acquire(signal)
    try {
      this.downloads++
      return await retry(async (attempt, attemptSignal) => {
        if (attempt > 0) this.retries++
        const response = await this.fetcher(url, {...this.init, signal: attemptSignal})
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined)
          throw new HydroHttpError(url, response.status)
        }
        const limit = encodedLimit(payloadBytes)
        const declared = await checkContentLength(response, limit, size => new ByteLimitError(`Hydro file declares ${size} bytes, more than ${limit}`, limit))
        const body = response.body
          ? await readBoundedStream(response.body, limit, attemptSignal, declared === null ? {} : {expectedBytes: declared})
          : await response.arrayBuffer()
        if (body.byteLength > limit) throw new ByteLimitError(`Hydro file exceeds ${limit} bytes`, limit)
        const payload = await decodeStoredBytes(new Uint8Array(body), {maximumBytes: payloadBytes})
        if (payload.byteLength !== payloadBytes) throw new HydroDataError(`${url} holds ${payload.byteLength} bytes, expected ${payloadBytes}`)
        return payload
      }, {
        attempts: this.attempts, signal, retryIf: transient, attemptTimeoutMs: this.attemptTimeoutMs,
        delayMs: (_error, attempt) => this.retryDelayMs * 2 ** attempt,
      })
    } finally {
      release()
    }
  }

  private cell(grid: HydroGrid, lon: number, lat: number): {col: number; row: number; x: number; y: number} | undefined {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -90 || lat > 90) return undefined
    const index = globalCellIndex(lon, lat, grid.width, grid.height)
    const x = index % grid.width, y = (index - x) / grid.width
    return {col: Math.floor(x / grid.tileSize), row: Math.floor(y / grid.tileSize), x, y}
  }

  private read(grid: HydroGrid, heights: Int16Array, spill: Int16Array, at: number, arcSeconds: number): HydroSample | undefined {
    const height = heights[at], level = spill[at]
    if (height === grid.nodata || level === grid.nodata) return undefined
    return {height, spill: level === grid.unreached ? Number.POSITIVE_INFINITY : level, arcSeconds}
  }

  /** The cell containing a point, from a cached tile if there is one, else the overview if it is loaded.
   * Synchronous; undefined when neither holds the point or the cell has no data. */
  sample(lon: number, lat: number): HydroSample | undefined {
    const grid = this.known
    if (this.done || !grid) return undefined
    const cell = this.cell(grid, lon, lat)
    if (!cell) return undefined
    const tile = this.tiles.peek({resource: grid.fingerprint, version: this.base, part: `${cell.col}-${cell.row}`}, {touch: true})
    if (tile) {
      const size = grid.tileSize
      return this.read(grid, tile.heights, tile.spill, (cell.y - cell.row * size) * size + cell.x - cell.col * size, grid.arcSeconds)
    }
    const overview = this.overviewKnown
    if (!overview || !grid.overview) return undefined
    const factor = grid.overview.factor
    return this.read(grid, overview.heights, overview.spill, Math.floor(cell.y / factor) * overview.width + Math.floor(cell.x / factor), grid.overview.arcSeconds)
  }

  /** Load the tile containing a point and return its cell. */
  request(lon: number, lat: number, signal?: AbortSignal): Promise<HydroSample | undefined> {
    return this.scoped(signal, async linked => {
      const grid = await this.ready(linked)
      const cell = this.cell(grid, lon, lat)
      if (!cell) throw new RangeError('Invalid coordinate')
      const tile = await this.tile(grid, cell.col, cell.row, linked)
      const size = grid.tileSize
      return this.read(grid, tile.heights, tile.spill, (cell.y - cell.row * size) * size + cell.x - cell.col * size, grid.arcSeconds)
    })
  }

  /** Forget every cached tile and the overview (loads in flight are aborted); the instance stays usable. */
  clear(): void {
    this.tiles.clear({abort: true})
    this.overviews.clear({abort: true})
    this.overviewKnown = undefined
  }

  /** Abort everything in flight, drop every cache and refuse further work. Idempotent. */
  dispose(): void {
    if (this.done) return
    this.done = true
    this.life.abort(disposed())
    this.tiles.clear({abort: true})
    this.overviews.clear({abort: true})
    this.overviewKnown = undefined
    this.known = undefined
  }
}

export function createHydroTiles(options: HydroTilesOptions): HydroTiles {
  return new HydroTiles(options)
}

export interface HydroManifestFetchOptions {
  readonly fetch?: FetchRequest
  readonly init?: Omit<RequestInit, 'signal'>
  readonly signal?: AbortSignal
  /** Refuse a larger body. Default 1 MiB. */
  readonly maximumBytes?: number
}

/** Fetch a manifest as JSON, bounded in size; the result goes to `parseHydroManifest`. */
export async function fetchHydroManifest(url: string | URL, options: HydroManifestFetchOptions = {}): Promise<unknown> {
  const limit = options.maximumBytes ?? 2 ** 20
  const response = await (options.fetch ?? globalThis.fetch.bind(globalThis))(url, {...options.init, signal: options.signal})
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new HydroHttpError(String(url), response.status)
  }
  await checkContentLength(response, limit, size => new ByteLimitError(`Hydro manifest declares ${size} bytes, more than ${limit}`, limit))
  const bytes = response.body ? await readBoundedStream(response.body, limit, options.signal) : await response.arrayBuffer()
  if (bytes.byteLength > limit) throw new ByteLimitError(`Hydro manifest exceeds ${limit} bytes`, limit)
  try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new HydroManifestError('the manifest is not valid JSON') }
}
