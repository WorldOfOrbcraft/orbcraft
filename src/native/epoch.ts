import binary from './epochBinary'
import {compiler} from './compute'
import {instantiateAsync} from './instantiateAsync'

interface EpochExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  reserve(slot: number, bytes: number): number
  release(): void
  cells(w: number, h: number, float: boolean, planes: number, same: boolean, mix: number, waterOffset: number): void
  ocean(w: number, h: number, hasIce: boolean, seeds: number): number
  paint(w: number, h: number, hasIce: boolean, wrap: boolean): void
}
const instantiate = /* @__PURE__ */ compiler<EpochExports>(binary)
let instance: EpochExports | undefined
let retainBytes = 128 * 1024 * 1024
let runs = 0, released = 0, peakBytes = 0

/** Node planes for `cells`: as `terrainCells` reads them (same typed array type for a and b). */
export interface EpochNodesJob {
  a: Int16Array | Float32Array
  b: Int16Array | Float32Array
  /** Nodes per row and rows, seam-inclusive. */
  width: number
  height: number
  mix: number
  waterOffset: number
}
/** Already computed cell centres (`paintEpochCells`). */
export interface EpochCellsJob {
  elevations: Float32Array
  ice?: Float32Array
  width: number
  height: number
}
/** The shading of `shadeTerrainCells`, resolved to numbers by the caller. */
export interface EpochPaintJob {
  bounds: readonly number[]
  radiusM: number
  exaggeration: number
  minCos: number
  /** `packHillshade`: east, north, up, min, max, gradient. */
  light: {readonly [index: number]: number}
  basin: readonly number[]
  /** `packElevationPalette` stops, each non-empty. */
  land: Float64Array
  sea: Float64Array
  ice: Float64Array
  wrap: boolean
}
export interface EpochKernelResult {
  width: number
  height: number
  elevations?: Float32Array
  ice?: Float32Array
  ocean?: Uint8Array
  oceanCells?: number
  pixels?: Uint8Array
}

const ARGS = 19

/**
 * One pass of the epoch kernel (native/compute/epoch.rs): `nodes` → cell centres (or the given `cells`), then, with
 * `paint`, the open-sea mask (flood fill from `seeds` cell indices, wrapping east-west, or every open cell when
 * `seeds` is absent) and the shaded RGBA. Inputs are copied into the instance and never written; the results are
 * fresh copies. Slots keep their capacity between calls; when the instance memory exceeds the retained limit
 * (`setEpochKernelMemory`), it is dropped after the call so the host can collect it.
 */
export function runEpochKernel(job: EpochJob): EpochKernelResult {
  const wasm = instance ??= instantiate()
  try {
    return runOn(wasm, job)
  } catch (error) {
    // A trapped instance may hold partial state: start the next call from a fresh one.
    instance = undefined
    throw error
  } finally {
    ++runs
    const bytes = wasm.memory.buffer.byteLength
    peakBytes = Math.max(peakBytes, bytes)
    if (instance && bytes > retainBytes) {instance.release(); instance = undefined; ++released}
  }
}
type EpochJob = {nodes?: EpochNodesJob; cells?: EpochCellsJob; seeds?: ArrayLike<number>; paint?: EpochPaintJob}

function runOn(wasm: EpochExports, job: EpochJob): EpochKernelResult {
  let width: number, height: number, hasIce: boolean, computed = false
  const {nodes, cells, paint} = job
  if (nodes) {
    const {a, b, width: w, height: h} = nodes, planes = a.length / (w * h)
    width = w - 1; height = h - 1; hasIce = planes === 2
    const same = a === b, bytes = a.byteLength
    const pa = wasm.reserve(0, bytes), pb = same ? 0 : wasm.reserve(1, bytes)
    reserveCells(wasm, width * height, hasIce, paint, job.seeds)
    const memory = wasm.memory.buffer
    new Uint8Array(memory, pa, bytes).set(new Uint8Array(a.buffer, a.byteOffset, bytes))
    if (!same) new Uint8Array(memory, pb, bytes).set(new Uint8Array(b.buffer, b.byteOffset, bytes))
    wasm.cells(w, h, a instanceof Float32Array, planes, same, nodes.mix, nodes.waterOffset)
    computed = true
  } else if (cells) {
    width = cells.width; height = cells.height; hasIce = !!cells.ice
    const count = width * height
    const [pe, pi] = reserveCells(wasm, count, hasIce, paint, job.seeds)
    new Float32Array(wasm.memory.buffer, pe, count).set(cells.elevations)
    if (cells.ice) new Float32Array(wasm.memory.buffer, pi, count).set(cells.ice)
  } else throw new RangeError('Epoch kernel needs nodes or cells')
  const count = width * height, result: EpochKernelResult = {width, height}
  if (computed) {
    result.elevations = new Float32Array(wasm.memory.buffer, wasm.reserve(2, 0), count).slice()
    if (hasIce) result.ice = new Float32Array(wasm.memory.buffer, wasm.reserve(3, 0), count).slice()
  }
  if (paint) {
    const seeds = job.seeds
    if (seeds) new Uint32Array(wasm.memory.buffer, wasm.reserve(7, 0), seeds.length).set(seeds)
    result.oceanCells = wasm.ocean(width, height, hasIce, seeds ? seeds.length : -1)
    const args = new Float64Array(wasm.memory.buffer, wasm.reserve(6, 0), argCount(paint))
    args.set(paint.bounds.slice(0, 4), 0)
    args[4] = paint.radiusM; args[5] = paint.exaggeration; args[6] = paint.minCos
    for (let k = 0; k < 6; ++k) args[7 + k] = paint.light[k]
    for (let k = 0; k < 3; ++k) args[13 + k] = paint.basin[k]
    args[16] = paint.land.length / 4; args[17] = paint.sea.length / 4; args[18] = paint.ice.length / 4
    args.set(paint.land, ARGS); args.set(paint.sea, ARGS + paint.land.length); args.set(paint.ice, ARGS + paint.land.length + paint.sea.length)
    wasm.paint(width, height, hasIce, paint.wrap)
    result.ocean = new Uint8Array(wasm.memory.buffer, wasm.reserve(4, 0), count).slice()
    result.pixels = new Uint8Array(wasm.memory.buffer, wasm.reserve(5, 0), count * 4).slice()
  }
  return result
}

const argCount = (paint: EpochPaintJob) => ARGS + paint.land.length + paint.sea.length + paint.ice.length

/** Every slot of the run before any view is taken: a later reserve may grow (and detach) the memory. */
function reserveCells(wasm: EpochExports, count: number, ice: boolean, paint?: EpochPaintJob, seeds?: ArrayLike<number>) {
  const pe = wasm.reserve(2, count * 4), pi = ice ? wasm.reserve(3, count * 4) : 0
  if (paint) {
    wasm.reserve(4, count); wasm.reserve(5, count * 4); wasm.reserve(6, 8 * argCount(paint))
    if (seeds) wasm.reserve(7, 4 * seeds.length)
  }
  return [pe, pi] as const
}

/**
 * Instance memory kept between epoch paints (default 128 MiB, enough for a 3601 × 1801 PALEOMAP frame, about 72 MiB).
 * A larger run drops the instance afterwards; 0 drops it after every run. Returns the previous limit.
 */
export function setEpochKernelMemory(bytes: number): number {
  if (!(bytes >= 0)) throw new RangeError('Retained epoch kernel memory must be ≥ 0')
  const previous = retainBytes
  retainBytes = bytes
  if (instance && instance.memory.buffer.byteLength > bytes) {instance.release(); instance = undefined; ++released}
  return previous
}

/** Compile and instantiate the kernel ahead of its first paint, asynchronously (0.45, `loadEpochKernel({compile: true})`),
 * so that it is resident; false where the realm cannot. An instance dropped for memory is made again by the
 * synchronous compile. */
export async function prepareEpochKernel(warm?: EpochPaintJob): Promise<boolean> {
  if (!instance) {
    const wasm = await instantiateAsync<EpochExports>(binary)
    if (wasm && !instance) {
      try {
        if (warm) warmUp(wasm, warm)
        instance = wasm
      } catch {}
    }
  }
  return !!instance
}

/** Cells of the warm-up run: past the work after which V8 optimises the kernel's loops (about 8k cells, measured). */
const WARM_WIDTH = 256, WARM_HEIGHT = 128
/**
 * 0.47.0: one small run of every function of the kernel (`cells`, `ocean` with and without seeds, `paint`) right after
 * the compile. An engine that tiers WebAssembly up after a function has done enough work (V8 starts with its baseline
 * compiler and has no on-stack replacement for WebAssembly) otherwise runs the whole first large paint in baseline
 * code: about 34 ms for 1440 × 720 cells against 17 ms for the second, in headless Chromium 159. After this run the
 * optimised code is compiled in the background, and the first large paint takes about 20 ms. The run is not counted
 * in `epochKernelStats`; its slots are rewritten by every later run, so no result changes. It is skipped where the
 * retained memory would not hold it, and a failure only leaves the instance out (the next call compiles a new one).
 */
function warmUp(wasm: EpochExports, paint: EpochPaintJob) {
  const width = WARM_WIDTH, height = WARM_HEIGHT, elevations = new Float32Array(width * height)
  for (let i = 0; i < elevations.length; ++i) elevations[i] = 3000 * Math.sin(i * .013) + 1500 * Math.cos(i * .0007)
  if (wasm.memory.buffer.byteLength + 16 * elevations.length > retainBytes) return
  runOn(wasm, {cells: {elevations, width, height}, paint})
}

/** True while an instance is resident: further calls pay no compile or memory growth. */
export const epochKernelResident = () => !!instance

/** Whether a compiled instance is resident (a first call compiles and instantiates), and memory use so far. */
export function epochKernelStats() {
  return {resident: !!instance, memoryBytes: instance?.memory.buffer.byteLength ?? 0, peakBytes, runs, released, retainBytes}
}
