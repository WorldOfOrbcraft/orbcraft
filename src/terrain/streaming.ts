import {RAD} from '../core/angles'
import {surfacePosition} from '../core/sphere'
import type {Bounds, Planet} from '../core/types'
import {backoffDelay, type BackoffOptions, NetworkStatus} from '../data/network'
import {TileRequestQueue, type TileQueueDiagnostics} from '../data/tileQueue'
import {TileCache, type TileCacheDiagnostics, type TilePersistence, type TilePersistenceDiagnostics} from '../data/tileStore'

/**
 * Streaming tiled terrain: quadtree tiling schemes, level-of-detail selection by screen-space error, and a streamer
 * that loads the selected tiles through a priority queue, a soft-budget memory cache and an optional persistent tier.
 *
 * Screen-space error (as in Cesium's QuadtreePrimitive and 3D Tiles): a tile whose geometric error is ε metres, seen
 * from d metres with a vertical field of view θ on a viewport h pixels tall, is off by ρ = ε·h / (2·d·tan(θ/2))
 * pixels. Tiles are refined while ρ exceeds `maxScreenError`. Distances are measured on a sphere of the explicit
 * radius; positions use the body-fixed frame of `surfacePosition` (metres from the centre).
 */

/** `surfacePosition` needs only the radius of the body. */
const sphereOf = (radiusM: number): Planet => ({id: 'sphere', name: 'sphere', radiusM, coordinates: 'body-fixed-east-north-degrees'})

export interface TileAddress {readonly level: number; readonly x: number; readonly y: number}

export interface TilingScheme {
  readonly id: string
  /** Tiles across and down at level 0. */
  readonly rootColumns: number
  readonly rootRows: number
  /** `[west, south, east, north]` in degrees. */
  bounds(tile: TileAddress): Bounds
}

export function tileKey(tile: TileAddress): string {return `${tile.level}/${tile.x}/${tile.y}`}

export function parseTileKey(key: string): TileAddress {
  const [level, x, y] = key.split('/').map(Number)
  if (![level, x, y].every(Number.isSafeInteger)) throw new RangeError(`Invalid tile key ${key}`)
  return {level, x, y}
}

export function tileParent(tile: TileAddress): TileAddress | undefined {
  return tile.level ? {level: tile.level - 1, x: tile.x >> 1, y: tile.y >> 1} : undefined
}

export function tileChildren(tile: TileAddress): TileAddress[] {
  const level = tile.level + 1, x = tile.x * 2, y = tile.y * 2
  return [{level, x, y}, {level, x: x + 1, y}, {level, x, y: y + 1}, {level, x: x + 1, y: y + 1}]
}

/**
 * Equal-angle tiles with 2 × 1 roots (Cesium's GeographicTilingScheme, the quantized-mesh default). `yUp` (default
 * true) numbers rows from the south as TMS does; false numbers them from the north.
 */
export function geographicTiling(options: {yUp?: boolean} = {}): TilingScheme {
  const yUp = options.yUp ?? true
  return {
    id: yUp ? 'geographic-tms' : 'geographic',
    rootColumns: 2, rootRows: 1,
    bounds({level, x, y}) {
      const size = 180 / 2 ** level, west = -180 + x * size
      const south = yUp ? -90 + y * size : 90 - (y + 1) * size
      return [west, south, west + size, south + size]
    },
  }
}

const MERCATOR_LIMIT = 85.0511287798066

/** Web Mercator (XYZ, rows from the north) with one root tile; bounds are in degrees of latitude. */
export function webMercatorTiling(): TilingScheme {
  const latitude = (row: number, n: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / n))) / RAD
  return {
    id: 'web-mercator',
    rootColumns: 1, rootRows: 1,
    bounds({level, x, y}) {
      const n = 2 ** level, size = 360 / n
      return [-180 + x * size, latitude(y + 1, n), -180 + (x + 1) * size, latitude(y, n)]
    },
  }
}

export interface StreamingView {
  /** Camera position in body-fixed Cartesian metres (the frame of `surfacePosition`). */
  readonly position: readonly [number, number, number]
  /** Viewport height in pixels. */
  readonly viewportHeight: number
  /** Vertical field of view in radians. */
  readonly fovY: number
  /** True when a tile's region is outside the view frustum (supplied by the renderer). */
  readonly cull?: (bounds: Bounds, minHeight: number, maxHeight: number) => boolean
}

/** A view looking at the ground from `altitudeM` above (lon, lat) on a sphere of `radiusM`. */
export function streamingViewAt(radiusM: number, longitude: number, latitude: number, altitudeM: number,
  viewportHeight: number, fovYDegrees = 60): StreamingView {
  return {position: surfacePosition(sphereOf(radiusM), [longitude, latitude], altitudeM), viewportHeight, fovY: fovYDegrees * RAD}
}

export interface LodOptions {
  readonly tiling: TilingScheme
  /** Planet radius in metres (explicit; no Earth default). */
  readonly radiusM: number
  /** Pixels of error tolerated before refining (default 2). */
  readonly maxScreenError?: number
  readonly minLevel?: number
  /** Deepest level (default 18). */
  readonly maxLevel?: number
  /**
   * Geometric error of a level in metres. Default as Cesium's height-map terrain:
   * 2πR · 0.25 / (`tileSamples` · rootColumns) / 2^level.
   */
  readonly geometricError?: (level: number) => number
  /** Height samples along a tile edge for the default geometric error (default 65). */
  readonly tileSamples?: number
  /** Relief range used when a tile's own is unknown (default [0, 0]: pass the body's lowest and highest points). */
  readonly heightRange?: readonly [min: number, max: number]
  /** A tile's own height range when it is known (for example from its loaded data). */
  readonly tileHeights?: (tile: TileAddress) => readonly [min: number, max: number] | undefined
  /** Soft cap on selected tiles: refinement stops (highest error first) when the next split would exceed it (default 256). */
  readonly maxTiles?: number
  /** Skip tiles behind the planet's horizon (default true). */
  readonly horizonCulling?: boolean
}

export interface SelectedTile {
  readonly tile: TileAddress
  readonly key: string
  readonly bounds: Bounds
  readonly screenError: number
  readonly distance: number
}

export interface LodSelection {
  /** The tiles to draw at the wanted detail: leaves of the refinement, highest screen error first. */
  readonly tiles: SelectedTile[]
  readonly visited: number
  readonly culled: number
  /** Whether `maxTiles` stopped a refinement that the screen error asked for. */
  readonly budgetLimited: boolean
}

function nearestLongitudeIn(longitude: number, west: number, east: number): number {
  // Shift the camera longitude by whole turns toward the tile, then clamp into it.
  const centre = (west + east) / 2
  const shifted = longitude + 360 * Math.round((centre - longitude) / 360)
  return Math.min(east, Math.max(west, shifted))
}

/** Select tiles for one view. Pure: the same view and options give the same selection. */
export function selectTiles(view: StreamingView, options: LodOptions): LodSelection {
  const {tiling, radiusM} = options
  const maxError = options.maxScreenError ?? 2, minLevel = options.minLevel ?? 0, maxLevel = options.maxLevel ?? 18
  const maxTiles = options.maxTiles ?? 256, horizon = options.horizonCulling ?? true
  const [defaultMin, defaultMax] = options.heightRange ?? [0, 0]
  if (!(radiusM > 0) || !(maxError > 0) || !(view.viewportHeight > 0) || !(view.fovY > 0 && view.fovY < Math.PI)) throw new RangeError('Invalid view or radius')
  const levelZero = 2 * Math.PI * radiusM * 0.25 / ((options.tileSamples ?? 65) * tiling.rootColumns)
  const geometricError = options.geometricError ?? ((level: number) => levelZero / 2 ** level)
  const [cx, cy, cz] = view.position
  const body = sphereOf(radiusM)
  const cameraRadius = Math.hypot(cx, cy, cz)
  const cameraLon = Math.atan2(cy, cx) / RAD, cameraLat = Math.asin(Math.max(-1, Math.min(1, cz / (cameraRadius || 1)))) / RAD
  const cameraHeight = cameraRadius - radiusM
  const projection = view.viewportHeight / (2 * Math.tan(view.fovY / 2))
  let visited = 0, culled = 0, budgetLimited = false

  const evaluate = (tile: TileAddress): SelectedTile | null => {
    visited++
    const bounds = tiling.bounds(tile)
    const [hMin, hMax] = options.tileHeights?.(tile) ?? [defaultMin, defaultMax]
    if (view.cull?.(bounds, hMin, hMax)) {culled++; return null}
    const lon = nearestLongitudeIn(cameraLon, bounds[0], bounds[2]), lat = Math.min(bounds[3], Math.max(bounds[1], cameraLat))
    const height = Math.min(hMax, Math.max(hMin, cameraHeight))
    const [px, py, pz] = surfacePosition(body, [lon, lat], height)
    const dx = px - cx, dy = py - cy, dz = pz - cz
    const distance = Math.max(1, Math.hypot(dx, dy, dz))
    if (horizon && tile.level > 0) {
      // Hidden when the segment from the camera to the tile's nearest, highest point meets the lowest sphere first.
      const [qx, qy, qz] = height === hMax ? [px, py, pz] : surfacePosition(body, [lon, lat], hMax)
      const occluder = radiusM + Math.min(0, hMin)
      const ex = qx - cx, ey = qy - cy, ez = qz - cz
      const a = ex * ex + ey * ey + ez * ez, b = 2 * (cx * ex + cy * ey + cz * ez), c = cameraRadius * cameraRadius - occluder * occluder
      const discriminant = b * b - 4 * a * c
      if (c > 0 && discriminant > 0) {
        const t = (-b - Math.sqrt(discriminant)) / (2 * a)
        if (t > 0 && t < 1 - 1e-9) {culled++; return null}
      }
    }
    return {tile, key: tileKey(tile), bounds, distance, screenError: geometricError(tile.level) * projection / distance}
  }

  const leaves = new Map<string, SelectedTile>()
  // Max-heap of leaves that want refinement, by screen error.
  const heap: SelectedTile[] = []
  const push = (item: SelectedTile) => {
    heap.push(item)
    for (let i = heap.length - 1; i > 0;) {
      const parent = (i - 1) >> 1
      if (heap[parent].screenError >= heap[i].screenError) break
      ;[heap[parent], heap[i]] = [heap[i], heap[parent]]
      i = parent
    }
  }
  const pop = () => {
    const top = heap[0], last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1
        let best = i
        if (l < heap.length && heap[l].screenError > heap[best].screenError) best = l
        if (r < heap.length && heap[r].screenError > heap[best].screenError) best = r
        if (best === i) break
        ;[heap[best], heap[i]] = [heap[i], heap[best]]
        i = best
      }
    }
    return top
  }
  const wantsRefine = (item: SelectedTile) => item.tile.level < maxLevel && (item.tile.level < minLevel || item.screenError > maxError)
  const add = (item: SelectedTile) => {leaves.set(item.key, item); if (wantsRefine(item)) push(item)}
  for (let y = 0; y < tiling.rootRows; y++) for (let x = 0; x < tiling.rootColumns; x++) {
    const item = evaluate({level: 0, x, y})
    if (item) add(item)
  }
  while (heap.length) {
    const item = pop()
    const children = tileChildren(item.tile).map(evaluate).filter((child): child is SelectedTile => child !== null)
    if (item.tile.level >= minLevel && leaves.size - 1 + children.length > maxTiles) {budgetLimited = true; continue}
    leaves.delete(item.key)
    for (const child of children) add(child)
  }
  const tiles = [...leaves.values()].sort((a, b) => b.screenError - a.screenError)
  return {tiles, visited, culled, budgetLimited}
}

/** Where streamed tiles come from. Give `fetch` and `decode` (bytes can then be persisted), or `load` alone. */
export interface TerrainTileSource<T> {
  readonly id: string
  readonly tiling: TilingScheme
  readonly minLevel?: number
  /** Deepest level the source has; finer views draw this level. */
  readonly maxLevel?: number
  /** Encoded bytes of a tile, or null when the tile does not exist. */
  fetch?(tile: TileAddress, signal: AbortSignal): Promise<Uint8Array | null>
  decode?(bytes: Uint8Array, tile: TileAddress, signal: AbortSignal): Promise<T> | T
  /** Decoded tile, or null when it does not exist (used when `fetch`/`decode` are absent). */
  load?(tile: TileAddress, signal: AbortSignal): Promise<T | null>
  /** Height range of a loaded tile, used for distances and horizon culling. */
  heights?(data: T): readonly [min: number, max: number] | undefined
  /**
   * 0.50: the dataset's own geometric error of a level in metres (a table from its metadata, `geometricErrorTable`,
   * or `levelGeometricError` with its tile size). `TerrainStreamer` uses it unless `lod.geometricError` is given;
   * without either the Cesium height-map default applies, as before.
   */
  readonly geometricError?: (level: number) => number
  /** 0.50: height samples along a tile edge, for the default geometric error when `geometricError` is absent. */
  readonly tileSamples?: number
}

export interface LevelGeometricErrorOptions {
  readonly radiusM: number
  /** Height samples along a tile edge (default 65, Cesium's height-map tiles; 256 or 512 for Terrarium-style images). */
  readonly tileSamples?: number
  /** Tiles across level 0 (default 1; 2 for the geographic tiling). */
  readonly rootColumns?: number
  /** Cesium's empirical factor (default 0.25). */
  readonly factor?: number
}

/**
 * 0.50: the default geometric error of `selectTiles` as a function, for a dataset whose tiles are not 65 samples
 * across: 2πR · factor / (tileSamples · rootColumns) / 2^level. With the defaults it is the error `selectTiles` uses.
 */
export function levelGeometricError(options: LevelGeometricErrorOptions): (level: number) => number {
  const levelZero = 2 * Math.PI * options.radiusM * (options.factor ?? 0.25) / ((options.tileSamples ?? 65) * (options.rootColumns ?? 1))
  return level => levelZero / 2 ** level
}

/**
 * 0.50: a dataset's published geometric error per level (metres, index = level, from its metadata or a measurement
 * such as `measureGeometricError`); a level past the table halves the last entry once a level.
 */
export function geometricErrorTable(errors: readonly number[]): (level: number) => number {
  if (!errors.length || errors.some(error => !(error >= 0) || !Number.isFinite(error))) throw new RangeError('geometricErrorTable needs finite, non-negative errors')
  const table = Object.freeze([...errors])
  return level => level < table.length ? table[level] : table[table.length - 1] / 2 ** (level - table.length + 1)
}

/**
 * 0.50: the geometric error a tile of a regular grid dataset actually has, in metres: the largest difference between a
 * finer grid and the coarser one sampled bilinearly at the finer nodes (both node-registered over the same bounds,
 * NaN skipped). Measure a few tiles of each level to build a `geometricErrorTable`.
 */
export function measureGeometricError(coarse: {width: number; height: number; values: ArrayLike<number>}, fine: {width: number; height: number; values: ArrayLike<number>}): number {
  let worst = 0
  for (let y = 0; y < fine.height; y++) {
    const fy = y / (fine.height - 1) * (coarse.height - 1), y0 = Math.min(coarse.height - 2, Math.floor(fy)), ty = fy - y0
    for (let x = 0; x < fine.width; x++) {
      const fx = x / (fine.width - 1) * (coarse.width - 1), x0 = Math.min(coarse.width - 2, Math.floor(fx)), tx = fx - x0
      const i = y0 * coarse.width + x0
      const a = coarse.values[i], b = coarse.values[i + 1], c = coarse.values[i + coarse.width], d = coarse.values[i + coarse.width + 1]
      const value = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
      const diff = Math.abs(fine.values[y * fine.width + x] - value)
      if (diff > worst) worst = diff
    }
  }
  return worst
}

export interface TerrainStreamerOptions<T> {
  readonly source: TerrainTileSource<T>
  /** Planet radius in metres. */
  readonly radiusM: number
  /** Bytes of a decoded tile, for the memory budget. */
  readonly sizeOf: (data: T) => number
  /** Soft memory budget of decoded tiles (default 128 MiB). */
  readonly memoryBudgetBytes?: number
  /** Encoded-bytes tier (see `createTilePersistence`); none by default. */
  readonly persistence?: TilePersistence
  /** Loads at once (default 6). */
  readonly concurrency?: number
  readonly status?: NetworkStatus
  /** LOD options other than the tiling and radius. */
  readonly lod?: Omit<LodOptions, 'tiling' | 'radiusM' | 'tileHeights'>
  /** Also load the missing ancestors of wanted tiles, coarse first, so something covers the view quickly (default true). */
  readonly preloadAncestors?: boolean
  /** Wait before a failed tile is asked for again (default backoff 1 s, doubling, capped at 60 s). */
  readonly failureBackoff?: BackoffOptions
  /** Called when a tile has loaded, e.g. to schedule a redraw. */
  readonly onTile?: (tile: TileAddress, data: T) => void
  readonly onError?: (tile: TileAddress, error: unknown) => void
  readonly now?: () => number
}

export interface StreamedTile<T> {
  readonly tile: TileAddress
  readonly key: string
  readonly bounds: Bounds
  readonly data: T
  /** Drawn in place of finer tiles that are not loaded yet (or do not exist). */
  readonly fallback: boolean
}

export interface TerrainFrame<T> {
  /** Tiles to draw: no tile overlaps another. */
  readonly tiles: StreamedTile<T>[]
  /** Tiles the selection wants, how many of them are drawn at that detail, and how many have no data at all. */
  readonly wanted: number
  readonly ready: number
  readonly missing: number
  /** Loads started by this update, loads cancelled because the view moved, and loads still pending. */
  readonly requested: number
  readonly cancelled: number
  readonly pending: number
  /** Every wanted tile is drawn at its detail (or is known not to exist). */
  readonly complete: boolean
  readonly budgetLimited: boolean
  /** Milliseconds spent in `update`. */
  readonly updateMs: number
}

export interface TerrainStreamerDiagnostics {
  readonly cache: TileCacheDiagnostics
  readonly queue: TileQueueDiagnostics
  readonly persistence?: TilePersistenceDiagnostics
  readonly absent: number
  readonly failing: number
  readonly loadedFromPersistence: number
  readonly loadedFromNetwork: number
}

const ABSENT_LIMIT = 16384

/**
 * Loads and keeps the tiles of moving views. Call `update(view)` once per frame: it selects tiles, returns those it can
 * draw now (falling back to loaded ancestors), requests the rest by priority and cancels loads the view no longer wants.
 */
export class TerrainStreamer<T> {
  readonly cache: TileCache<T>
  readonly queue: TileRequestQueue<void>
  readonly status: NetworkStatus
  private readonly absent = new Set<string>()
  private readonly failures = new Map<string, {count: number; retryAt: number}>()
  private readonly heightsOf = new Map<string, readonly [number, number]>()
  private counts = {persistence: 0, network: 0}
  private disposed = false
  private readonly now: () => number

  constructor(private readonly options: TerrainStreamerOptions<T>) {
    if (!options.source.fetch !== !options.source.decode || (!options.source.fetch && !options.source.load)) {
      throw new TypeError('A tile source needs fetch and decode, or load')
    }
    this.status = options.status ?? new NetworkStatus()
    this.queue = new TileRequestQueue<void>({concurrency: options.concurrency ?? 6, status: this.status})
    this.now = options.now ?? (() => performance.now())
    this.cache = new TileCache<T>({
      budgetBytes: options.memoryBudgetBytes ?? 128 * 1024 * 1024,
      sizeOf: options.sizeOf,
      onEvict: (_, key) => {this.heightsOf.delete(key)},
    })
  }

  get diagnostics(): TerrainStreamerDiagnostics {
    return {
      cache: this.cache.diagnostics, queue: this.queue.diagnostics, persistence: this.options.persistence?.diagnostics,
      absent: this.absent.size, failing: this.failures.size,
      loadedFromPersistence: this.counts.persistence, loadedFromNetwork: this.counts.network,
    }
  }

  /** The loaded data of a tile, if any. */
  peek(tile: TileAddress): T | undefined {return this.cache.peek(tileKey(tile))}

  update(view: StreamingView): TerrainFrame<T> {
    const started = performance.now()
    if (this.disposed) throw new Error('TerrainStreamer is disposed')
    const {source} = this.options
    const sourceMax = source.maxLevel ?? Number.POSITIVE_INFINITY
    const selection = selectTiles(view, {
      ...this.options.lod, tiling: source.tiling, radiusM: this.options.radiusM,
      maxLevel: Math.min(this.options.lod?.maxLevel ?? 18, sourceMax),
      minLevel: Math.max(this.options.lod?.minLevel ?? 0, source.minLevel ?? 0),
      // 0.50: the dataset's own geometric error (or tile size) unless the options name one.
      geometricError: this.options.lod?.geometricError ?? source.geometricError,
      tileSamples: this.options.lod?.tileSamples ?? source.tileSamples,
      tileHeights: tile => {
        // A tile's range is known from it or its nearest loaded ancestor.
        for (let t: TileAddress | undefined = tile; t; t = tileParent(t)) {
          const range = this.heightsOf.get(tileKey(t))
          if (range) return range
        }
        return undefined
      },
    })
    const wanted = new Set<string>()
    const render = new Map<string, StreamedTile<T>>()
    let ready = 0, missing = 0, requested = 0
    const now = this.now()
    // Requests are issued after the walk, highest priority first, so idle slots go to coarse tiles before fine ones.
    const requests = new Map<string, {tile: TileAddress; priority: number}>()
    const want = (tile: TileAddress, key: string, priority: number) => {
      wanted.add(key)
      if (this.cache.has(key) || this.absent.has(key)) return
      const failure = this.failures.get(key)
      if (failure && failure.retryAt > now) return
      const known = requests.get(key)
      if (!known || known.priority < priority) requests.set(key, {tile, priority})
    }
    const maxError = this.options.lod?.maxScreenError ?? 2
    for (const item of selection.tiles) {
      const data = this.cache.get(item.key)
      if (data !== undefined) {
        ready++
        render.set(item.key, {tile: item.tile, key: item.key, bounds: item.bounds, data, fallback: false})
        wanted.add(item.key)
        continue
      }
      if (this.absent.has(item.key)) missing++
      // Coarser and more wrong first: level dominates, screen error orders a level.
      want(item.tile, item.key, -item.tile.level * 1e6 + Math.min(item.screenError / maxError, 999_999))
      for (let parent = tileParent(item.tile); parent; parent = tileParent(parent)) {
        const key = tileKey(parent), loaded = this.cache.get(key)
        if (loaded !== undefined) {
          if (!render.has(key)) render.set(key, {tile: parent, key, bounds: source.tiling.bounds(parent), data: loaded, fallback: true})
          wanted.add(key)
          break
        }
        if (this.options.preloadAncestors !== false && parent.level >= (source.minLevel ?? 0)) want(parent, key, -parent.level * 1e6 + 1e6 - 1)
      }
    }
    for (const [key, {tile, priority}] of [...requests].sort((a, b) => b[1].priority - a[1].priority)) {
      // A pending load only moves in the queue; it keeps its one caller.
      if (this.queue.has(key)) this.queue.prioritize(key, priority)
      else {requested++; this.request(tile, key, priority)}
    }
    // A fallback ancestor covers its whole area: drop drawn tiles beneath it so nothing is drawn twice.
    const tiles: StreamedTile<T>[] = []
    for (const item of render.values()) {
      let covered = false
      for (let parent = tileParent(item.tile); parent && !covered; parent = tileParent(parent)) covered = render.has(tileKey(parent))
      if (!covered) tiles.push(item)
    }
    this.cache.pin(wanted)
    this.cache.trim()
    const cancelled = this.queue.retain(wanted)
    const complete = ready + missing === selection.tiles.length
    return {
      tiles, wanted: selection.tiles.length, ready, missing, requested, cancelled, pending: this.queue.size, complete,
      budgetLimited: selection.budgetLimited, updateMs: performance.now() - started,
    }
  }

  private request(tile: TileAddress, key: string, priority: number) {
    const {source, persistence} = this.options
    this.queue.request(key, async signal => {
      const storeKey = `${source.id}|${key}`
      let data: T | null
      if (source.fetch && source.decode) {
        let bytes = persistence ? await persistence.get(storeKey, signal) : null
        const fromNetwork = !bytes
        if (!bytes) bytes = await source.fetch(tile, signal)
        signal.throwIfAborted()
        if (bytes === null) data = null
        else {
          data = await source.decode(bytes, tile, signal)
          // Only bytes that decoded are kept.
          if (fromNetwork) persistence?.put(storeKey, bytes)
        }
        if (fromNetwork) this.counts.network++
        else this.counts.persistence++
      } else {
        data = await source.load!(tile, signal)
        this.counts.network++
      }
      signal.throwIfAborted()
      if (this.disposed) return
      this.failures.delete(key)
      if (data === null) {
        if (this.absent.size >= ABSENT_LIMIT) this.absent.clear()
        this.absent.add(key)
        return
      }
      const range = source.heights?.(data)
      if (range) this.heightsOf.set(key, range)
      this.cache.set(key, data)
      this.options.onTile?.(tile, data)
    }, {priority}).catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (this.disposed) return
      const count = (this.failures.get(key)?.count ?? 0) + 1
      const delay = backoffDelay(count - 1, {baseMs: 1000, maxMs: 60_000, jitter: 'equal', ...this.options.failureBackoff})
      this.failures.set(key, {count, retryAt: this.now() + delay})
      this.options.onError?.(tile, error)
    })
  }

  /** Cancel every load when `signal` aborts (page or route navigation). */
  abortOn(signal: AbortSignal): () => void {return this.queue.abortOn(signal)}

  /** Forget failures so failed tiles are asked for at the next update (a "retry now" button). */
  retryFailed(): void {
    this.failures.clear()
    this.status.resetErrors()
  }

  dispose(): void {
    this.disposed = true
    this.queue.cancelAll(new DOMException('Terrain streamer disposed', 'AbortError'))
    this.cache.clear()
  }
}
