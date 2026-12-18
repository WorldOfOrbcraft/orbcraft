// Loader for native/compute/seismic.rs: the substep loop of the planet-force seismic field
// (src/simulation/planetForces/seismic.ts), with the sources that fire between substeps and the closing row smoothing.
// The TypeScript substep there stays the reference and the fallback; this module only moves numbers in and out of the
// kernel. One instance per realm serves every field: each call copies w, wt, the row constants and the sources due in
// the call in, and w and wt out, so interleaved fields of different bodies, snapshots restored between calls and edits
// made directly to w or wt behave exactly as on the TypeScript path. docs/seismic-native.md has the layout and the
// measurements.
import binary from './seismicBinary'
import {compiler, preferKernel, type KernelBackend} from './compute'

interface SeismicExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  reserve(slot: number, bytes: number): number
  step(): void
}

export type SeismicBackend = KernelBackend

/** Grids of at least this many cells use the kernel in 'auto'; docs/seismic-native.md has the measured break-even. */
export const SEISMIC_NATIVE_CELLS = 64 * 32
/** Instance memory per cell: w and wt, Float32 each (plus a ring of three Float64 rows). */
export const SEISMIC_BYTES_PER_CELL = 8
/** Linear memory above which the instance is dropped after a call; larger grids stay on TypeScript in 'auto'. */
const RETAIN_BYTES = 128 * 1024 * 1024
/** Words of the parameter block (see seismic.rs). */
export const SEISMIC_PARAM_WORDS = 16
/** Per-row constants: stride, cE, cNorth, cSouth, smoothing weight (H words each). */
export const SEISMIC_ROW_WORDS = 5

let backend: SeismicBackend = 'auto'
let instance: SeismicExports | undefined
let unavailable = false
const stats = {calls: 0, substeps: 0, dropped: 0, peakBytes: 0}
const instantiate = /* @__PURE__ */ compiler<SeismicExports>(binary)

/** Chooses the backend of later seismic steps: 'auto' (default), 'wasm' (whenever WebAssembly runs) or 'ts'. */
export function setSeismicBackend(next: SeismicBackend): void { backend = next }
export const seismicBackend = (): SeismicBackend => backend

/** Whether a seismic field of `cells` cells should step in the kernel. */
export function useSeismicNative(cells: number, preference = backend): boolean {
  return !unavailable && preferKernel(preference, cells >= SEISMIC_NATIVE_CELLS && cells * SEISMIC_BYTES_PER_CELL <= RETAIN_BYTES)
}

/** Instance memory (0 when none is held), peak memory, kernel calls, substeps run and instances dropped for size. */
export function seismicKernelStats() {
  return {bytes: instance ? instance.memory.buffer.byteLength : 0, ...stats}
}

/** Drops the instance so the host can reclaim its memory; the next call instantiates the cached module again. */
export function releaseSeismicKernel(): void { instance = undefined }

function kernel(): SeismicExports | undefined {
  if (instance) return instance
  if (unavailable) return undefined
  try {instance = instantiate()} catch {unavailable = true; return undefined}
  return instance
}

/**
 * Row constants of a field in kernel layout. `stride` must lie in 1..W / 2 (as createForceGrid makes it). The
 * smoothing weight is grid.ts `smoothReducedRows` at scale 1, computed with the same expression.
 */
export function seismicRows(W: number, H: number, stride: ArrayLike<number>, cE: ArrayLike<number>, cNorth: ArrayLike<number>, cSouth: ArrayLike<number>): Float64Array {
  const rows = new Float64Array(H * SEISMIC_ROW_WORDS)
  for (let y = 0; y < H; y++) {
    const k = stride[y]
    if (!Number.isInteger(k) || k < 1 || k > W >> 1) throw RangeError('Seismic row stride must be an integer in 1..W / 2')
    rows[y] = k; rows[H + y] = cE[y]; rows[2 * H + y] = cNorth[y]; rows[3 * H + y] = cSouth[y]
    rows[4 * H + y] = k > 1 ? .125 * (1 - 1 / k) * 1 : 0
  }
  return rows
}

/** One field's arrays and constants. */
export interface SeismicJob {
  W: number
  H: number
  /** From `seismicRows`. */
  rows: Float64Array
  w: Float32Array
  wt: Float32Array
}

/** One call: `substeps` substeps of `dt` from `clock`, velocity kept by `keep` per substep. */
export interface SeismicCall {
  substeps: number
  dt: number
  keep: number
  clock: number
  /** Sources in queue order as [cell, model time, dv] triples; only the first `sourceCount` are read. */
  sources: Float64Array | null
  sourceCount: number
}

/** Results: peak |velocity| of the last substep, sources fired (a prefix of the queue) and the clock after the call. */
export interface SeismicResult {peak: number, fired: number, clock: number}

/** Runs one step call in the kernel and writes w and wt back. False (nothing touched) when it is unavailable. */
export function seismicSteps(job: SeismicJob, call: SeismicCall, result: SeismicResult): boolean {
  const {W, H, rows, w, wt} = job, N = W * H
  if (w.length !== N || wt.length !== N || rows.length !== H * SEISMIC_ROW_WORDS) throw RangeError('Seismic arrays do not match the grid')
  const wasm = kernel()
  if (!wasm) return false
  const {sources, sourceCount} = call
  const count = sources ? Math.min(sourceCount, Math.floor(sources.length / 3)) : 0
  // slots: 0 parameters, 1 row constants, 2 w, 3 wt, 4 sources, 5 ring of three Float64 rows padded by up to W / 2
  const pp = wasm.reserve(0, SEISMIC_PARAM_WORDS * 8), pr = wasm.reserve(1, rows.length * 8)
  const pw = wasm.reserve(2, N * 4), pv = wasm.reserve(3, N * 4)
  const ps = count ? wasm.reserve(4, count * 24) : 0
  wasm.reserve(5, 3 * (2 * W + 4) * 8)
  const memory = wasm.memory.buffer
  const block = new Float64Array(memory, pp, SEISMIC_PARAM_WORDS)
  block[0] = W; block[1] = H; block[2] = call.substeps; block[3] = call.dt; block[4] = call.keep; block[5] = call.clock; block[6] = count
  new Float64Array(memory, pr, rows.length).set(rows)
  const ww = new Float32Array(memory, pw, N), vv = new Float32Array(memory, pv, N)
  ww.set(w); vv.set(wt)
  if (count) new Float64Array(memory, ps, count * 3).set(sources!.subarray(0, count * 3))
  wasm.step()
  // step allocates nothing, so the views taken above are still attached
  w.set(ww); wt.set(vv)
  result.peak = block[10]; result.fired = block[11]; result.clock = block[12]
  stats.calls++; stats.substeps += call.substeps
  const bytes = memory.byteLength
  if (bytes > stats.peakBytes) stats.peakBytes = bytes
  if (bytes > RETAIN_BYTES && instance === wasm) {releaseSeismicKernel(); stats.dropped++}
  return true
}
