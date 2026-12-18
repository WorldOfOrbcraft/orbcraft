// Loader for native/compute/shallow_water.rs: the CFL-limited substep loop of the planet-force fluid layer
// (src/simulation/planetForces/fluid.ts). The TypeScript substep there stays the reference and the fallback; this
// module only moves numbers in and out of the kernel. One instance per realm serves every layer: each call copies the
// layer's h, u, v, bed and forcing in and h, u, v out, so interleaved layers of different bodies, snapshots restored
// between calls and edits made directly to h, u or v behave exactly as on the TypeScript path. Only the face crests
// stay in the instance between calls, keyed by the layer and its bed generation. docs/shallow-water-native.md has the
// layout and the measurements.
import binary from './shallow_waterBinary'
import {compiler, preferKernel, type KernelBackend} from './compute'

interface ShallowWaterExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  reserve(slot: number, bytes: number): number
  step(): void
}

export type ShallowWaterBackend = KernelBackend

/**
 * Grids of at least this many cells use the kernel in 'auto' (64 × 32). Below it a whole call is a few microseconds
 * either way; docs/shallow-water-native.md has the measured break-even.
 */
export const SHALLOW_WATER_NATIVE_CELLS = 64 * 32
/** Instance memory per cell with forcing: h, u, v, bed, crests, three forcing fields, two face fluxes, limiters and
 * the two Coriolis face masses. */
export const SHALLOW_WATER_BYTES_PER_CELL = 104
/**
 * Linear memory above which the instance is dropped after a call. 'auto' keeps grids that would need more on the
 * TypeScript path (above about 1.5 million cells) instead of growing and dropping an instance every frame.
 */
const RETAIN_BYTES = 128 * 1024 * 1024
/** Words of the parameter block (see shallow_water.rs). */
export const SHALLOW_WATER_PARAM_WORDS = 32
/** Per-row constants: stride, dxE, cS, cN, meanCos, fFace, faceCos (H words each). */
export const SHALLOW_WATER_ROW_WORDS = 7

let backend: ShallowWaterBackend = 'auto'
let instance: ShallowWaterExports | undefined
let unavailable = false
// whose bed the crests in the instance belong to
let crestOwner: object | undefined, crestKey = -1, crestCells = -1
const stats = {calls: 0, substeps: 0, dropped: 0, peakBytes: 0}
const instantiate = /* @__PURE__ */ compiler<ShallowWaterExports>(binary)

/** Chooses the backend of later fluid steps: 'auto' (default), 'wasm' (whenever WebAssembly runs) or 'ts'. */
export function setShallowWaterBackend(next: ShallowWaterBackend): void { backend = next }
export const shallowWaterBackend = (): ShallowWaterBackend => backend

/** Whether a fluid layer of `cells` cells should step in the kernel. */
export function useShallowWaterNative(cells: number, preference = backend): boolean {
  return !unavailable && preferKernel(preference, cells >= SHALLOW_WATER_NATIVE_CELLS && cells * SHALLOW_WATER_BYTES_PER_CELL <= RETAIN_BYTES)
}

/** Instance memory (0 when none is held), peak memory, kernel calls, substeps run and instances dropped for size. */
export function shallowWaterKernelStats() {
  return {bytes: instance ? instance.memory.buffer.byteLength : 0, ...stats}
}

/** Drops the instance so the host can reclaim its memory; the next call instantiates the cached module again. */
export function releaseShallowWaterKernel(): void {
  instance = undefined
  crestOwner = undefined
}

function kernel(): ShallowWaterExports | undefined {
  if (instance) return instance
  if (unavailable) return undefined
  try {instance = instantiate()} catch {unavailable = true; return undefined}
  crestOwner = undefined
  return instance
}

/** One layer's arrays and constants. `params` holds the constant words of the parameter block (see fluid.ts). */
export interface ShallowWaterJob {
  /** Identity of the layer: crests kept in the instance are reused only by the same owner and `bedKey`. */
  owner: object
  /** Changes whenever the crests must be recomputed (the bed was edited or replaced). */
  bedKey: number
  W: number
  H: number
  /** stride, dxE, cS, cN, meanCos, fFace, faceCos: H words each (SHALLOW_WATER_ROW_WORDS). */
  rows: Float64Array
  params: Float64Array
  h: Float64Array
  u: Float32Array
  v: Float32Array
  bed: Float32Array
  pressure: Float32Array | null
  tauE: Float32Array | null
  tauN: Float32Array | null
}

/** Results of one call: model seconds integrated, substeps, umax of the last substep, the new dtMax and speed. */
export interface ShallowWaterResult {done: number, substeps: number, umax: number, dtMax: number, speed: number}

/**
 * Runs up to `maxSubsteps` substeps covering `seconds` from the bound `dtMax`. Writes h, u and v back and fills
 * `result`. False (nothing touched) when the kernel is unavailable.
 */
export function shallowWaterSteps(job: ShallowWaterJob, seconds: number, maxSubsteps: number, dtMax: number, result: ShallowWaterResult): boolean {
  const wasm = kernel()
  if (!wasm) return false
  const {W, H, params, h, u, v, bed, pressure, tauE, tauN} = job, N = W * H
  if (h.length !== N || u.length !== N || v.length !== N || bed.length !== N) throw RangeError('Fluid arrays do not match the grid')
  const same = crestOwner === job.owner && crestKey === job.bedKey && crestCells === N
  // Every field is Float64 inside. Float32 inputs are copied as they are into the upper half of their slot and widen
  // there in place (exact); u and v, which hold Float32 values throughout, narrow in place to the start of their slots
  // (exact). Slots: 0 parameters, 1 row constants, 2 h, 3 u, 4 v, 5 bed, 6 crests, 7-9 forcing, 10-12 face fluxes and
  // limiters, 13-14 Coriolis face masses.
  const pp = wasm.reserve(0, SHALLOW_WATER_PARAM_WORDS * 8), pr = wasm.reserve(1, H * SHALLOW_WATER_ROW_WORDS * 8)
  const ph = wasm.reserve(2, N * 8), pu = wasm.reserve(3, N * 8), pv = wasm.reserve(4, N * 8), pb = wasm.reserve(5, N * 8)
  for (const slot of [6, 10, 11, 12, 13, 14]) wasm.reserve(slot, N * 8)
  const pP = pressure ? wasm.reserve(7, N * 8) : 0, pE = tauE ? wasm.reserve(8, N * 8) : 0, pN = tauN ? wasm.reserve(9, N * 8) : 0
  const memory = wasm.memory.buffer
  const block = new Float64Array(memory, pp, SHALLOW_WATER_PARAM_WORDS)
  block.set(params)
  block[2] = seconds; block[3] = maxSubsteps; block[4] = dtMax
  block[12] = pressure ? 1 : 0; block[13] = tauE ? 1 : 0; block[14] = tauN ? 1 : 0; block[15] = same ? 0 : 1
  new Float64Array(memory, pr, H * SHALLOW_WATER_ROW_WORDS).set(job.rows)
  const wh = new Float64Array(memory, ph, N)
  wh.set(h)
  const upper = (at: number, from: Float32Array) => new Float32Array(memory, at + N * 4, N).set(from)
  upper(pu, u); upper(pv, v); upper(pb, bed)
  if (pressure) upper(pP, pressure)
  if (tauE) upper(pE, tauE)
  if (tauN) upper(pN, tauN)
  wasm.step()
  // step allocates nothing, so the views taken above are still attached
  h.set(wh); u.set(new Float32Array(memory, pu, N)); v.set(new Float32Array(memory, pv, N))
  result.done = block[20]; result.substeps = block[21]; result.umax = block[22]; result.dtMax = block[23]; result.speed = block[24]
  crestOwner = job.owner; crestKey = job.bedKey; crestCells = N
  stats.calls++; stats.substeps += result.substeps
  const bytes = memory.byteLength
  if (bytes > stats.peakBytes) stats.peakBytes = bytes
  if (bytes > RETAIN_BYTES && instance === wasm) {releaseShallowWaterKernel(); stats.dropped++}
  return true
}
