// Loader for native/compute/impact_rock.rs: the two per-pixel passes of the hard-fragment field bake in
// src/simulation/impactRock/pixels.ts. The TypeScript passes there stay the reference and the fallback; this module
// only moves numbers in and out of the kernel. Every call is self-contained (one chunk's inputs copied in, its
// results copied out), so interleaved bake jobs of different fragments, abandoned jobs and per-frame budgets behave
// exactly as on the TypeScript path. docs/impact-rock-native.md has the split and the measurements.
import binary from './impact_rockBinary'
import {compiler, preferKernel, type KernelBackend} from './compute'
import {instantiateAsync} from './instantiateAsync'
import {IMPACT_ROCK_NATIVE_COLD_PIXELS} from './cold'

interface ImpactRockExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  reserve(slot: number, bytes: number): number
  pass1(y0: number, y1: number, cap: number): number
  pass2(n: number, wy: number, rows: number): void
}

export type ImpactRockBackend = KernelBackend

export {IMPACT_ROCK_NATIVE_COLD_PIXELS}
/** Linear memory above which the instance is dropped after a call (chunks keep it near 1 MiB at radius 220). */
const RETAIN_BYTES = 32 * 1024 * 1024
const NOISE_FLOATS = 87376
const HEAD = 96

let backend: ImpactRockBackend = 'auto'
let instance: ImpactRockExports | undefined
let unavailable = false
let noiseLoaded = false
const stats = {calls: 0, dropped: 0, peakBytes: 0}
const instantiate = /* @__PURE__ */ compiler<ImpactRockExports>(binary)

/** Chooses the backend of later field bakes: 'auto' (default), 'wasm' (whenever WebAssembly runs) or 'ts'. */
export function setImpactRockBackend(next: ImpactRockBackend): void { backend = next }
export const impactRockBackend = (): ImpactRockBackend => backend

/** Whether the field bake of a `side` × `side` sprite should use the kernel. */
export function useImpactRockNative(side: number, preference = backend): boolean {
  return !unavailable && preferKernel(preference, !!instance || side * side >= IMPACT_ROCK_NATIVE_COLD_PIXELS)
}

/** Instance memory (0 when none is held), peak memory, kernel calls and instances dropped for size. */
export function impactRockKernelStats() {
  return {bytes: instance ? instance.memory.buffer.byteLength : 0, ...stats}
}

/** Drops the instance so the host can reclaim its memory; the next call instantiates the cached module again. */
export function releaseImpactRockKernel(): void {
  instance = undefined
  noiseLoaded = false
}

/** Compile and instantiate the kernel ahead of its first bake, asynchronously (0.45, `loadImpactRockKernel({compile:
 * true})`); false where the realm cannot. An instance dropped later is made again by the synchronous compile. */
export async function prepareImpactRockKernel(): Promise<boolean> {
  if (!instance && !unavailable) {
    const wasm = await instantiateAsync<ImpactRockExports>(binary)
    if (wasm && !instance) {instance = wasm; noiseLoaded = false}
  }
  return !!instance
}

function kernel(): ImpactRockExports | undefined {
  if (instance) return instance
  if (unavailable) return undefined
  try {instance = instantiate()} catch {unavailable = true; return undefined}
  noiseLoaded = false
  return instance
}

function settle(wasm: ImpactRockExports) {
  stats.calls++
  const bytes = wasm.memory.buffer.byteLength
  if (bytes > stats.peakBytes) stats.peakBytes = bytes
  if (bytes > RETAIN_BYTES && instance === wasm) {releaseImpactRockKernel(); stats.dropped++}
}

/** Seeded inputs of one field, in the order of the parameter block in impact_rock.rs. */
export interface ImpactRockFieldParams {
  side: number, k: number, c0: number
  macro: number, fine: number, ledge: number, crackDepth: number, vesicles: boolean, skin: boolean
  crustDepth: number, pitCell: number, salt: number, sc: number, ss: number, strataFreq: number, strataOff: number
  /** warp, macro, fine, mottle, grain, spots: c, s, ox, oy, mip level 0, mip level 1, mip weight, contrast. */
  layers: readonly (readonly number[])[]
  strata: number, grain: number, crystals: number, albedo: number, skinSat: number, crackTone: number, gloss: number
  ice: boolean, lava: boolean, metal: boolean, etch: boolean
  /** interior, strata light, strata dark, surface, accent, shade: linear RGB. */
  colours: readonly (ArrayLike<number>)[]
  /** a, b, c, fracture (0 or 1), tone per facet. */
  facets: ArrayLike<number>
  bands: ArrayLike<number>
  /** u, v, radius, depth per crater. */
  craters: ArrayLike<number>
}

/** Packs the field parameters, once per job. */
export function impactRockFieldParams(p: ImpactRockFieldParams): Float64Array {
  const out = new Float64Array(HEAD + p.facets.length + p.bands.length + p.craters.length)
  out.set([p.side, p.k, p.c0, p.macro, p.fine, p.ledge, p.crackDepth, +p.vesicles, +p.skin, p.crustDepth, p.pitCell, p.salt,
    p.sc, p.ss, p.strataFreq, p.strataOff, p.facets.length / 5, p.bands.length, p.craters.length])
  p.layers.forEach((l, q) => out.set(l, 19 + q * 8))
  out.set([p.strata, p.grain, p.crystals, p.albedo, p.skinSat, p.crackTone, p.gloss, +p.ice, +p.lava, +p.metal, +p.etch], 67)
  p.colours.forEach((c, q) => out.set(c, 78 + q * 3))
  out.set(p.facets, HEAD)
  out.set(p.bands, HEAD + p.facets.length)
  out.set(p.craters, HEAD + p.facets.length + p.bands.length)
  return out
}

/** One field job's arrays, shared by all of its chunks. `hb` and `hb2` are read by pass 2 only. */
export interface ImpactRockFieldArrays {
  params: Float64Array
  /** The noise tile's mip chain (uploaded once per instance). */
  mips: readonly Float32Array[]
  cov: Float32Array, dAll: Float32Array, dSkin: Float32Array | null, crk: Float32Array
  h: Float32Array, idx: Int32Array, exposure: Uint8Array, mineral: Int8Array, crust: Float32Array, strata: Float32Array, pit: Float32Array
  hb: Float32Array, hb2: Float32Array
  /** nx, ny, nz, ar, ag, ab, ao, gloss, heat. */
  out: readonly Float32Array[]
}

function begin(s: ImpactRockFieldArrays): ImpactRockExports | undefined {
  const wasm = kernel()
  if (!wasm) return undefined
  if (!noiseLoaded) {
    const ptr = wasm.reserve(0, NOISE_FLOATS * 4), view = new Float32Array(wasm.memory.buffer, ptr, NOISE_FLOATS)
    let at = 0
    for (const m of s.mips) {view.set(m, at); at += m.length}
    if (at !== NOISE_FLOATS) throw Error('Impact rock noise tile has ' + at + ' samples, the kernel expects ' + NOISE_FLOATS)
    noiseLoaded = true
  }
  return wasm
}

/** Pass 1 over rows y0..y1, writing covered pixels from `j`. Returns the next `j`, or -1 when the kernel is unavailable. */
export function impactRockPass1(s: ImpactRockFieldArrays, y0: number, y1: number, j: number): number {
  const wasm = begin(s)
  if (!wasm) return -1
  const side = s.params[0], n = (y1 - y0) * side, from = y0 * side, to = y1 * side
  const pp = wasm.reserve(2, s.params.length * 8), pin = wasm.reserve(3, n * 16), ph = wasm.reserve(8, n * 4)
  const pi = wasm.reserve(4, n * 4), pe = wasm.reserve(5, n), pm = wasm.reserve(6, n), pl = wasm.reserve(7, n * 12)
  const memory = wasm.memory.buffer
  new Float64Array(memory, pp, s.params.length).set(s.params)
  const input = new Float32Array(memory, pin, n * 4)
  input.set(s.cov.subarray(from, to), 0)
  input.set(s.dAll.subarray(from, to), n)
  if (s.dSkin) input.set(s.dSkin.subarray(from, to), 2 * n)
  input.set(s.crk.subarray(from, to), 3 * n)
  const count = wasm.pass1(y0, y1, n)
  s.h.set(new Float32Array(memory, ph, n), from)
  s.idx.set(new Int32Array(memory, pi, count), j)
  s.exposure.set(new Uint8Array(memory, pe, count), j)
  s.mineral.set(new Int8Array(memory, pm, count), j)
  s.crust.set(new Float32Array(memory, pl, count), j)
  s.strata.set(new Float32Array(memory, pl + n * 4, count), j)
  s.pit.set(new Float32Array(memory, pl + n * 8, count), j)
  settle(wasm)
  return j + count
}

/** Pass 2 over covered pixels j0..j1. False when the kernel is unavailable. */
export function impactRockPass2(s: ImpactRockFieldArrays, j0: number, j1: number): boolean {
  if (j1 <= j0) return true
  const wasm = begin(s)
  if (!wasm) return false
  const side = s.params[0], n = j1 - j0
  // Rows of the chunk plus one above and below for the height gradient.
  const wy = Math.max(0, Math.floor(s.idx[j0] / side) - 1), we = Math.min(side, Math.floor(s.idx[j1 - 1] / side) + 2)
  const cells = (we - wy) * side, from = wy * side, to = we * side
  const pp = wasm.reserve(2, s.params.length * 8), pin = wasm.reserve(3, cells * 16), pi = wasm.reserve(4, n * 4)
  const pe = wasm.reserve(5, n), pm = wasm.reserve(6, n), pl = wasm.reserve(7, n * 12), po = wasm.reserve(8, n * 36)
  const memory = wasm.memory.buffer
  new Float64Array(memory, pp, s.params.length).set(s.params)
  const input = new Float32Array(memory, pin, cells * 4)
  input.set(s.h.subarray(from, to), 0)
  input.set(s.hb.subarray(from, to), cells)
  input.set(s.hb2.subarray(from, to), 2 * cells)
  input.set(s.crk.subarray(from, to), 3 * cells)
  new Int32Array(memory, pi, n).set(s.idx.subarray(j0, j1))
  new Uint8Array(memory, pe, n).set(s.exposure.subarray(j0, j1))
  new Int8Array(memory, pm, n).set(s.mineral.subarray(j0, j1))
  const planes = new Float32Array(memory, pl, n * 3)
  planes.set(s.crust.subarray(j0, j1), 0)
  planes.set(s.strata.subarray(j0, j1), n)
  planes.set(s.pit.subarray(j0, j1), 2 * n)
  wasm.pass2(n, wy, we - wy)
  const out = new Float32Array(memory, po, n * 9)
  for (let q = 0; q < 9; q++) s.out[q].set(out.subarray(q * n, q * n + n), j0)
  settle(wasm)
  return true
}
