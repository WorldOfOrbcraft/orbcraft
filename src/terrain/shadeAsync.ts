// `shadeElevationGrid` off the frame (`@dajiaohuang/orbcraft/terrain/shade-async`), 0.50.
//
// The same pixels as `shadeElevationGrid` of `./terrain/shade`, bit for bit: the grid is cut into bands of rows, each
// band carries the row above and below it, and every row keeps the latitude, spacing and neighbours it has in the
// whole grid (./shadeBand). Bands run in a small pool of module Workers (./shade.worker.ts) when the page can start
// them, and otherwise on the page one band per task, yielding between bands, so a level change never holds a frame
// for the whole grid. Solar measured about 0.1 s for 2048 × 1024 on the page.
import type {ElevationGridView} from '../core/types'
import {WorkerPool, type RpcEndpoint} from '../core/workerRpc'
import {bandFirstRow, type GridBand} from './hillshade'
import {elevationPalette, packElevationPalette} from './paletteColors'
import {resolveGridShade, type ShadeElevationGridOptions} from './shadeGridCore'
import {shadeBand, type ShadeBandJob} from './shadeBand'

export type {ShadeElevationGridOptions} from './shadeGridCore'

export interface ShadeAsyncOptions {
  /**
   * Workers to use: a count, or false to stay on the page (default: hardwareConcurrency − 1, from 1 to 4; the page
   * when `Worker` does not exist or a Worker fails to start).
   */
  readonly workers?: number | false
  /** Rows a band (default: the grid split in 2 bands a worker, at least 32 rows; 64 rows on the page). */
  readonly bandRows?: number
  /** Stops the work: pending bands are dropped and the promise rejects with the signal's reason. */
  readonly signal?: AbortSignal
  /** Start a Worker (default: the module Worker of ./shade.worker.ts next to this file). */
  readonly createWorker?: () => RpcEndpoint | null
}

/** Where the bands ran, and how long the page was busy at most in one stretch (ms), for measuring. */
export interface ShadeAsyncReport {
  readonly mode: 'workers' | 'page'
  readonly bands: number
  readonly workers: number
  readonly longestPageTaskMs: number
}

let pool: {size: number; create: (() => RpcEndpoint | null) | undefined; pool: WorkerPool<ShadeBandJob, Uint8ClampedArray>} | undefined
const defaultWorkers = () => Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1))
const moduleWorker = () => typeof Worker === 'function' ? new Worker(new URL('./shade.worker.ts', import.meta.url), {type: 'module'}) as unknown as RpcEndpoint : null

function shadePool(size: number, create: (() => RpcEndpoint | null) | undefined) {
  if (pool && pool.size === size && pool.create === create) return pool.pool
  pool?.pool.dispose()
  pool = {size, create, pool: new WorkerPool<ShadeBandJob, Uint8ClampedArray>({
    size, create: create ?? moduleWorker,
    encode: (id, job) => ({id, job}),
    replyError: error => Error(error),
    workerError: event => Error(event.message),
  })}
  return pool.pool
}

/** Terminates the Workers kept for `shadeElevationGridAsync` (they also go after 30 s idle). */
export function releaseShadeWorkers(): void {
  pool?.pool.dispose()
  pool = undefined
}

/** The rows a band's job carries: its own and the one above and below, in the grid's own array type. */
function bandValues(values: ArrayLike<number>, width: number, height: number, band: GridBand): ArrayLike<number> {
  const from = bandFirstRow(band) * width, to = Math.min(height, band.end + 1) * width
  if (ArrayBuffer.isView(values)) return (values as unknown as Float64Array).slice(from, to)
  return Float64Array.from({length: to - from}, (_, i) => values[from + i])
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError')

/**
 * `shadeElevationGrid` of `./terrain/shade` (the float64 TypeScript kernel) without blocking the frame: the same
 * RGBA, bit for bit. The grid is not changed and may be changed after the call returns (bands are copied first).
 */
export async function shadeElevationGridAsync(grid: ElevationGridView, options: ShadeElevationGridOptions, async: ShadeAsyncOptions = {}): Promise<Uint8ClampedArray> {
  return (await shadeElevationGridReport(grid, options, async)).pixels
}

/** `shadeElevationGridAsync` with a report of where the bands ran. */
export async function shadeElevationGridReport(grid: ElevationGridView, options: ShadeElevationGridOptions, async: ShadeAsyncOptions = {}): Promise<{pixels: Uint8ClampedArray; report: ShadeAsyncReport}> {
  const {signal} = async
  if (signal?.aborted) throw abortReason(signal)
  const {width, height, bounds, values, noData} = grid
  const resolved = resolveGridShade(grid, options)
  const base = {
    width, height, bounds: [bounds[0], bounds[1], bounds[2], bounds[3]] as const, noData, radiusM: options.radiusM, resolved,
    stops: packElevationPalette(elevationPalette(options.palette)), seaLevelM: options.seaLevelM ?? 0,
    shadeSea: options.shadeSea ?? false, hillshade: options.hillshade !== false, precision: options.precision ?? 'f32',
  }
  const out = new Uint8ClampedArray(4 * width * height)
  const workers = async.workers === false || (typeof Worker !== 'function' && !async.createWorker) ? 0 : async.workers ?? defaultWorkers()
  const bandRows = Math.max(1, Math.floor(async.bandRows ?? (workers > 0 ? Math.max(32, Math.ceil(height / (2 * workers))) : 64)))
  const bands: GridBand[] = []
  for (let start = 0; start < height; start += bandRows) bands.push({start, end: Math.min(height, start + bandRows)})
  const job = (band: GridBand): ShadeBandJob => ({...base, band, values: bandValues(values, width, height, band)})
  let longest = 0
  const onPage = async (from: number): Promise<{pixels: Uint8ClampedArray; report: ShadeAsyncReport}> => {
    for (let k = from; k < bands.length; k++) {
      if (k > from) await nextTask()
      if (signal?.aborted) throw abortReason(signal)
      const t0 = performance.now()
      out.set(shadeBand(job(bands[k])), 4 * bands[k].start * width)
      longest = Math.max(longest, performance.now() - t0)
    }
    return {pixels: out, report: {mode: 'page', bands: bands.length, workers: 0, longestPageTaskMs: longest}}
  }
  if (workers <= 0) return onPage(0)
  const rpc = shadePool(workers, async.createWorker)
  try {
    await Promise.all(bands.map(async band => {
      const t0 = performance.now()
      const request = job(band)
      longest = Math.max(longest, performance.now() - t0)
      const pixels = await rpc.call(request, {signal, transfer: [(request.values as Float64Array).buffer]})
      const t1 = performance.now()
      out.set(pixels, 4 * band.start * width)
      longest = Math.max(longest, performance.now() - t1)
    }))
  } catch {
    if (signal?.aborted) throw abortReason(signal)
    // A Worker that cannot start or crashed (a page without module Workers, a blocked URL): the page does the work
    // instead. The bands are deterministic, so an error of the shading itself is thrown again there.
    return onPage(0)
  }
  return {pixels: out, report: {mode: 'workers', bands: bands.length, workers, longestPageTaskMs: longest}}
}
