import {runInSlices, runToEnd} from './slices'
import {imageWindowRows, imageWindowTileKey, type ImageGrid} from './imageWindowRows'
import {ByteCache} from './cache'
import {Admission, deadlineSignal, linkSignals} from './concurrency'

export {imageWindowTileKey}

/**
 * Viewport imagery from a geographic (plate carrée) tile pyramid, resampled into one RGBA window.
 *
 * Pyramid layout (the one NASA GIBS uses in EPSG:4326, see `GeographicPyramid`): origin at 180°W / 90°N, rows count
 * southward, columns eastward, square tiles of `tilePixels`, edge-aligned pixels (the centre of pixel `k` of a tile is
 * `k + 0.5` pixels from its west/north edge). Level `z` spans `level0Degrees / 2^z` degrees per tile.
 *
 * Output window: equirectangular, north up, pixel centres. Pixel `(i, j)` samples longitude
 * `west + (i + .5) / width · (east − west)` and latitude `north − (j + .5) / height · (north − south)`; `east` may exceed
 * 180 and `west` may be below −180 (the antimeridian is crossed by wrapping tile columns). Nothing is invented:
 * pixels with no source data (missing tile, fill colour, outside ±90°, failed request) stay fully transparent.
 *
 * Requests are bounded: at most `maxTiles` tiles per window (a coarser level is taken first), `concurrency` in flight,
 * a rolling `budget` of tile requests, a per-tile timeout, in-flight sharing and an LRU of decoded tiles.
 */
export interface GeographicPyramid {
  /** Tile edge in pixels. */
  readonly tilePixels: number
  /** Degrees one tile spans at level 0; each level halves it. Levels that do not tile 360° exactly are not used. */
  readonly level0Degrees: number
  readonly maxLevel: number
  readonly minLevel?: number
}

export interface ImageWindowSource {
  readonly id: string
  readonly pyramid: GeographicPyramid
  tileUrl(level: number, row: number, column: number): string
  /** Nominal date of the imagery, reported when no tile says better. */
  readonly time: string
  /** Response header carrying the date the server actually served (GIBS: `layer-time-actual`). */
  readonly timeHeader?: string
  /** A pixel whose R, G and B all reach this value is fill (e.g. 250 for a white-filled JPEG), not data. */
  readonly noDataMinChannel?: number
  /** Ignore a server's flat grey placeholder tile. Preserve highlights/shadows on mixed tiles. */
  readonly noDataUniformGray?: number
  /** A pixel whose R, G and B all stay at or below this is fill too (a JPEG tile that GIBS fills with black). */
  readonly noDataMaxChannel?: number
  /** HTTP statuses meaning "no tile here" (default 400 and 404). */
  readonly missingStatuses?: readonly number[]
}

/** Metres per degree of a sphere with the WGS84 equatorial radius (6378137 m), the scale GIBS uses for its tile sizes. */
export const METRES_PER_DEGREE = 6378137 * Math.PI / 180

export type ImageWindowBounds = readonly [west: number, south: number, east: number, north: number]

export interface TilePixels {
  readonly width: number
  readonly height: number
  /** Straight (non-premultiplied) RGBA. */
  readonly data: Uint8ClampedArray
}

export type ImageWindowErrorCode = 'range' | 'budget' | 'http' | 'type' | 'decode' | 'unavailable' | 'disposed'

export class ImageWindowError extends Error {
  constructor(readonly code: ImageWindowErrorCode, message: string, options?: {cause?: unknown}) {
    super(message, options)
    this.name = 'ImageWindowError'
  }
}

export interface ImageWindowLoaderOptions {
  readonly fetch?: typeof fetch
  readonly decode?: (blob: Blob, signal: AbortSignal) => Promise<TilePixels>
  /** Tile requests in flight at once (default 4). */
  readonly concurrency?: number
  /** Most tiles one window may need (default 25). A coarser level is taken first; `ImageWindowError('range')` if still more. */
  readonly maxTiles?: number
  /** Bytes of decoded tiles kept (default 48 MiB). */
  readonly cacheBytes?: number
  /** Per-tile deadline, request and decode (default 15 s). */
  readonly timeoutMs?: number
  /** At most `tiles` network requests per rolling `windowMs` (default 100 per 60 s); cached tiles are free. */
  readonly budget?: {readonly tiles: number; readonly windowMs: number}
  /** Milliseconds of resampling between event-loop turns (default 4). */
  readonly budgetMs?: number
  readonly now?: () => number
}

export interface ImageWindowRequest {
  readonly bounds: ImageWindowBounds
  readonly width: number
  readonly height: number
  readonly signal?: AbortSignal
}

export interface ImageWindowResult {
  readonly width: number
  readonly height: number
  /** Straight RGBA, row 0 north. */
  readonly pixels: Uint8ClampedArray<ArrayBuffer>
  readonly level: number
  /** Source sample spacing north-south in metres at the chosen level (not the output spacing). */
  readonly metres: number
  /** `YYYY-MM-DD` of the imagery: the server's actual date for the first tile that reported one, else the nominal one. */
  readonly date: string
  /** Share of output pixels with any data (alpha > 0). */
  readonly coverage: number
  readonly tiles: {readonly needed: number; readonly fetched: number; readonly cached: number; readonly blank: number; readonly failed: number}
}

export interface ImageWindowTile {
  readonly level: number
  readonly row: number
  readonly column: number
}

export interface ImageWindowPlan {
  readonly level: number
  readonly pixelDegrees: number
  readonly metres: number
  readonly tiles: readonly ImageWindowTile[]
}

function geometry(pyramid: GeographicPyramid, level: number): ImageGrid {
  const tileDegrees = pyramid.level0Degrees / 2 ** level
  return {
    tilePixels: pyramid.tilePixels,
    pixelDegrees: tileDegrees / pyramid.tilePixels,
    columns: Math.round(360 / tileDegrees),
    rows: Math.ceil(180 / tileDegrees - 1e-9),
  }
}

function usable(pyramid: GeographicPyramid, level: number): boolean {
  const tileDegrees = pyramid.level0Degrees / 2 ** level
  return Math.abs(360 / tileDegrees - Math.round(360 / tileDegrees)) < 1e-9
}

function checkPyramid(pyramid: GeographicPyramid): void {
  if (!Number.isInteger(pyramid.tilePixels) || pyramid.tilePixels < 1 || !(pyramid.level0Degrees > 0) || !Number.isInteger(pyramid.maxLevel) || pyramid.maxLevel < 0) {
    throw new RangeError('Invalid tile pyramid')
  }
}

function firstLevel(pyramid: GeographicPyramid): number {
  let level = Math.max(0, pyramid.minLevel ?? 0)
  while (level <= pyramid.maxLevel && !usable(pyramid, level)) level++
  if (level > pyramid.maxLevel) throw new RangeError('The pyramid has no level that tiles 360 degrees exactly')
  return level
}

function checkWindow(bounds: ImageWindowBounds, width: number, height: number): void {
  const [west, south, east, north] = bounds
  if (![west, south, east, north].every(Number.isFinite)) throw new ImageWindowError('range', 'Bounds must be finite numbers')
  if (!(east > west) || !(north > south)) throw new ImageWindowError('range', 'Bounds need west < east and south < north')
  if (east - west > 360) throw new ImageWindowError('range', 'The window spans more than 360 degrees of longitude')
  if (south < -90 || north > 90) throw new ImageWindowError('range', 'Latitude must stay within -90..90')
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 4096 * 4096) {
    throw new ImageWindowError('range', 'Width and height must be integers of at most 4096 x 4096 pixels')
  }
}

function tilesFor(pyramid: GeographicPyramid, level: number, bounds: ImageWindowBounds, maxTiles: number): ImageWindowTile[] | number {
  const [west, south, east, north] = bounds
  const g = geometry(pyramid, level)
  const t = g.tilePixels
  const rowPixels = g.rows * t
  // One pixel of margin on every side for the bilinear neighbours.
  const x0 = Math.floor((west + 180) / g.pixelDegrees - 0.5)
  const x1 = Math.floor((east + 180) / g.pixelDegrees - 0.5) + 1
  const y0 = Math.max(0, Math.floor((90 - north) / g.pixelDegrees - 0.5))
  const y1 = Math.min(rowPixels - 1, Math.floor((90 - south) / g.pixelDegrees - 0.5) + 1)
  // Count before enumerating. A very thin request can start at a level
  // with thousands of columns, all of which would be discarded.
  const first = Math.floor(x0 / t), top = Math.floor(y0 / t), bottom = Math.floor(y1 / t)
  const cols = Math.min(g.columns, Math.floor(x1 / t) - first + 1)
  const count = cols * (bottom - top + 1)
  if (count > maxTiles) return count
  const westColumn = ((first % g.columns) + g.columns) % g.columns
  const tiles: ImageWindowTile[] = []
  for (let row = top; row <= bottom; row++) for (let i = 0; i < cols; i++) {
    tiles.push({level, row, column: (westColumn + i) % g.columns})
  }
  return tiles
}

/**
 * The level and tiles for a window. The level is the coarsest one whose sample spacing is no coarser than the output
 * pixels (or the finest one if none is); it is coarsened further while the window would need more than `maxTiles`.
 */
export function planImageWindow(pyramid: GeographicPyramid, bounds: ImageWindowBounds, width: number, height: number, maxTiles = 25): ImageWindowPlan {
  checkPyramid(pyramid)
  checkWindow(bounds, width, height)
  const floor = firstLevel(pyramid)
  const output = Math.min((bounds[2] - bounds[0]) / width, (bounds[3] - bounds[1]) / height)
  let level = pyramid.maxLevel
  for (let z = floor; z <= pyramid.maxLevel; z++) {
    if (!usable(pyramid, z)) continue
    if (geometry(pyramid, z).pixelDegrees <= output * (1 + 1e-9)) { level = z; break }
  }
  level = Math.max(level, floor)
  let tiles = tilesFor(pyramid, level, bounds, maxTiles)
  while (typeof tiles === 'number') {
    let coarser = level - 1
    while (coarser >= floor && !usable(pyramid, coarser)) coarser--
    if (coarser < floor) throw new ImageWindowError('range', `The window needs ${tiles} tiles; the limit is ${maxTiles}`)
    level = coarser
    tiles = tilesFor(pyramid, level, bounds, maxTiles)
  }
  const pixelDegrees = geometry(pyramid, level).pixelDegrees
  return {level, pixelDegrees, metres: pixelDegrees * METRES_PER_DEGREE, tiles}
}

interface Tile {
  /** Straight RGBA with no-data pixels at alpha 0; `null` when the tile holds no data at all. */
  readonly pixels: Uint8ClampedArray | null
  readonly time?: string
}

/**
 * Resample the tiles into the output window. Neighbouring source pixels are blended by premultiplied alpha, so
 * transparent or no-data neighbours never bleed colour; when the output pixel is larger than a source pixel several
 * bilinear taps are averaged instead of aliasing.
 */
export function resampleImageWindow(pyramid: GeographicPyramid, level: number, bounds: ImageWindowBounds, width: number, height: number,
  tiles: ReadonlyMap<number, Uint8ClampedArray | null>): {pixels: Uint8ClampedArray<ArrayBuffer>; coverage: number} {
  return runToEnd(imageWindowRows(geometry(pyramid, level), bounds, width, height, tiles))
}

async function decodeBrowser(blob: Blob, signal: AbortSignal): Promise<TilePixels> {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(blob, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'})
  try {
    signal.throwIfAborted()
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(bitmap.width, bitmap.height) : Object.assign(document.createElement('canvas'), {width: bitmap.width, height: bitmap.height})
    const context = canvas.getContext('2d', {willReadFrequently: true}) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!context) throw new ImageWindowError('decode', 'A 2D canvas is not available')
    context.drawImage(bitmap, 0, 0)
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height)
    return {width: image.width, height: image.height, data: image.data}
  } finally {
    bitmap.close()
  }
}

function normalizeDate(value: string | null | undefined, fallback: string): string {
  const match = value && /^\d{4}-\d{2}-\d{2}/.exec(value.trim())
  return match ? match[0] : fallback
}

export interface ImageWindowLoader {
  load(request: ImageWindowRequest): Promise<ImageWindowResult>
  /** Tile requests started over the loader's life (for diagnostics and tests). */
  readonly requests: number
  /** Drop the decoded tiles. */
  clear(): void
  /** Abort everything in flight, free the cache; later loads reject with `ImageWindowError('disposed')`. */
  dispose(): void
}

export function createImageWindowLoader(source: ImageWindowSource, options: ImageWindowLoaderOptions = {}): ImageWindowLoader {
  checkPyramid(source.pyramid)
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const decode = options.decode ?? decodeBrowser
  const maxTiles = options.maxTiles ?? 25
  const timeoutMs = options.timeoutMs ?? 15000
  const budget = options.budget ?? {tiles: 100, windowMs: 60000}
  const now = options.now ?? Date.now
  const missing = source.missingStatuses ?? [400, 404]
  const admission = new Admission(options.concurrency ?? 4)
  const lifetime = new AbortController()
  const cache = new ByteCache<Tile, string>(options.cacheBytes ?? 48 * 1024 * 1024, tile => (tile.pixels ? tile.pixels.byteLength : 64) + 128)
  const stamps: number[] = []
  let requests = 0

  const toTile = (pixels: TilePixels, time: string | undefined): Tile => {
    const t = source.pyramid.tilePixels
    if (pixels.width !== t || pixels.height !== t || pixels.data.length !== t * t * 4) throw new ImageWindowError('decode', `Expected ${t} x ${t} tiles, got ${pixels.width} x ${pixels.height}`)
    const fill = source.noDataUniformGray
    if (fill !== undefined) {
      let uniform = true
      for (let o = 0; o < pixels.data.length; o += 4) {
        if (pixels.data[o + 3] && (pixels.data[o] !== fill || pixels.data[o + 1] !== fill || pixels.data[o + 2] !== fill)) {
          uniform = false
          break
        }
      }
      if (uniform) return {pixels: null, time}
    }
    // Copy: the decoder owns its buffer, and no-data pixels are cleared in place.
    const data = new Uint8ClampedArray(pixels.data)
    const high = source.noDataMinChannel, low = source.noDataMaxChannel
    let any = false
    for (let o = 0; o < data.length; o += 4) {
      const r = data[o], g = data[o + 1], b = data[o + 2]
      if (data[o + 3] === 0 || (high !== undefined && r >= high && g >= high && b >= high) || (low !== undefined && r <= low && g <= low && b <= low)) {
        data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0
      } else any = true
    }
    return {pixels: any ? data : null, time}
  }

  const fetchTile = (level: number, row: number, column: number, signal: AbortSignal): Promise<Tile> => admission.run(async () => {
    const deadline = deadlineSignal(timeoutMs, {signal})
    try {
      requests++
      const response = await doFetch(source.tileUrl(level, row, column), {signal: deadline.signal, credentials: 'omit', mode: 'cors'})
      const time = source.timeHeader ? normalizeDate(response.headers.get(source.timeHeader), '') || undefined : undefined
      if (missing.includes(response.status)) return {pixels: null, time}
      if (!response.ok) throw new ImageWindowError('http', `Tile ${level}/${row}/${column} answered ${response.status}`)
      if (!/^image\//i.test(response.headers.get('content-type') ?? '')) throw new ImageWindowError('type', `Tile ${level}/${row}/${column} is not an image`)
      const blob = await response.blob()
      deadline.check()
      return toTile(await decode(blob, deadline.signal), time)
    } finally {
      deadline.clear()
    }
  }, signal)

  const spend = (count: number) => {
    const t = now()
    while (stamps.length && t - stamps[0] >= budget.windowMs) stamps.shift()
    if (count && stamps.length + count > budget.tiles) {
      throw new ImageWindowError('budget', `Tile budget of ${budget.tiles} requests per ${budget.windowMs} ms is used up`)
    }
    for (let i = 0; i < count; i++) stamps.push(t)
  }

  return {
    get requests() { return requests },
    clear: () => cache.clear(),
    dispose() {
      lifetime.abort(new ImageWindowError('disposed', 'The image window loader was disposed'))
      cache.clear({abort: true})
    },
    async load(request) {
      const {bounds, width, height} = request
      if (lifetime.signal.aborted) throw lifetime.signal.reason
      request.signal?.throwIfAborted()
      const plan = planImageWindow(source.pyramid, bounds, width, height, maxTiles)
      const key = (tile: ImageWindowTile) => `${source.id}/${tile.level}/${tile.row}/${tile.column}`
      const fresh = plan.tiles.filter(tile => !cache.has(key(tile)) && !cache.loading(key(tile)))
      spend(fresh.length)
      const link = linkSignals([request.signal, lifetime.signal])
      try {
        // Nearest the window centre first, so a cancelled load has already fetched what matters most.
        const g = geometry(source.pyramid, plan.level)
        const centreColumn = ((bounds[0] + bounds[2]) / 2 + 180) / (g.pixelDegrees * g.tilePixels)
        const centreRow = (90 - (bounds[1] + bounds[3]) / 2) / (g.pixelDegrees * g.tilePixels)
        const distance = ({column, row}: ImageWindowTile) => {
          const dx = Math.abs(column + .5 - centreColumn) % g.columns
          return Math.hypot(Math.min(dx, g.columns - dx), row + .5 - centreRow)
        }
        const ordered = [...plan.tiles].sort((a, b) => distance(a) - distance(b))
        const settled = await Promise.allSettled(ordered.map(tile => cache.get(key(tile), signal => fetchTile(tile.level, tile.row, tile.column, signal), {signal: link.signal})))
        link.signal.throwIfAborted()
        const pixels = new Map<number, Uint8ClampedArray | null>()
        const freshKeys = new Set(fresh.map(key))
        let blank = 0, failed = 0, fetched = 0, date: string | undefined, firstError: unknown
        settled.forEach((outcome, index) => {
          const tile = ordered[index]
          if (outcome.status === 'rejected') { failed++; firstError ??= outcome.reason; return }
          pixels.set(imageWindowTileKey(tile.row, tile.column), outcome.value.pixels)
          if (!outcome.value.pixels) blank++
          if (freshKeys.has(key(tile))) fetched++
          if (outcome.value.time && !date) date = outcome.value.time
        })
        if (failed === ordered.length) throw new ImageWindowError('unavailable', 'No tile could be loaded', {cause: firstError})
        const {pixels: rgba, coverage} = await runInSlices(imageWindowRows(g, bounds, width, height, pixels),
          {signal: link.signal, budgetMs: options.budgetMs ?? 4})
        return {
          width, height, pixels: rgba, level: plan.level, metres: plan.metres, date: date ?? normalizeDate(source.time, source.time), coverage,
          tiles: {needed: ordered.length, fetched, cached: ordered.length - freshKeys.size, blank, failed},
        }
      } finally {
        link.unlink()
      }
    },
  }
}

/** Put a result on a canvas (`createCanvas` is for hosts without a DOM). */
export function imageWindowToCanvas(result: ImageWindowResult, createCanvas?: (width: number, height: number) => HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createCanvas ? createCanvas(result.width, result.height) : Object.assign(document.createElement('canvas'), {width: result.width, height: result.height})
  const context = canvas.getContext('2d')
  if (!context) throw new ImageWindowError('decode', 'A 2D canvas is not available')
  context.putImageData(new ImageData(result.pixels, result.width, result.height), 0, 0)
  return canvas
}
