import binary from './disc_reliefBinary'
import {compiler, preferKernel, type KernelBackend} from './compute'
import {instantiateAsync} from './instantiateAsync'
import {DISC_RELIEF_NATIVE_COLD_CELLS} from './cold'

interface DiscReliefExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  prepare(width: number, rows: number, size: number): void
  input_ptr(): number
  dx_ptr(): number
  output_ptr(): number
  relief(kind: number, w: number, h: number, y0: number, y1: number, first: number, noData: number, water: number,
    hasWater: boolean, exaggeration: number, dy: number): number
}

/** What the kernel needs beyond the samples; the spacings follow `visitGridSlopes` exactly. */
export interface DiscReliefKernelInput {
  readonly width: number
  readonly height: number
  readonly samples: ArrayLike<number>
  readonly radiusM: number
  readonly noData: number | undefined
  readonly waterLevelM: number | undefined
  readonly exaggeration: number
  /** `ResolvedHillshadeGrid.minCos`. */
  readonly minCos: number
}

export {DISC_RELIEF_NATIVE_COLD_CELLS}
/** Input bytes per band: bounds the WebAssembly memory regardless of the grid size. */
const BAND_BYTES = 1 << 18

let instance: DiscReliefExports | undefined
let unavailable = false
const instantiate = /* @__PURE__ */ compiler<DiscReliefExports>(binary)

const kindOf = (samples: ArrayLike<number>) =>
  samples instanceof Int16Array ? 2 : samples instanceof Float32Array ? 1 : 0
const bytesOf = [8, 4, 2]

/** Bytes of WebAssembly memory this realm's kernel instance holds (0 before first use); it never shrinks. */
export function discReliefMemoryBytes(): number {
  return instance ? instance.memory.buffer.byteLength : 0
}

/** Compile and instantiate the kernel ahead of its first call, asynchronously (0.45, `loadDiscReliefKernel({compile:
 * true})`); false where the realm cannot. */
export async function prepareDiscReliefKernel(): Promise<boolean> {
  if (!instance && !unavailable) {const wasm = await instantiateAsync<DiscReliefExports>(binary); if (wasm) instance ??= wasm}
  return !!instance
}

/** True when `createDiscRelief` should use the kernel for a grid of `cells`: always once it is compiled. */
export function useDiscReliefNative(cells: number, preference?: KernelBackend): boolean {
  return !unavailable && preferKernel(preference, !!instance || cells >= DISC_RELIEF_NATIVE_COLD_CELLS)
}

/**
 * Two slope bytes per cell from native/compute/disc_relief.rs, streamed in bands
 * of rows with one halo row each side, written into `out` (2 × width × height).
 * Byte-identical to the TypeScript visitor. Returns false (and leaves `out`
 * untouched) when WebAssembly cannot be instantiated in this realm.
 */
export function discReliefNative(input: DiscReliefKernelInput, out: Uint8Array): boolean {
  let wasm: DiscReliefExports
  try {wasm = instance ??= instantiate()} catch {unavailable = true; return false}
  const {width: w, height: h, samples, radiusM, noData, waterLevelM, exaggeration, minCos} = input
  // visitGridSlopes with bounds [-180, -90, 180, 90] and cell registration, term for term.
  const west = -180, south = -90, east = 180, north = 90
  const metres = radiusM * Math.PI / 180, columns = w, rows = h
  const dy = (north - south) * metres / rows
  const kind = kindOf(samples), size = bytesOf[kind]
  const band = Math.max(1, Math.min(h, Math.floor(BAND_BYTES / (w * size)) - 2))
  wasm.prepare(w, band, size)
  const typed = ArrayBuffer.isView(samples) && !(samples instanceof DataView)
  for (let y0 = 0; y0 < h; y0 += band) {
    const y1 = Math.min(h, y0 + band), first = Math.max(0, y0 - 1), last = Math.min(h, y1 + 1)
    // Views are taken after prepare and before relief: memory growth would detach them.
    const memory = wasm.memory.buffer, from = first * w, to = last * w
    if (kind === 2) new Int16Array(memory, wasm.input_ptr(), to - from).set((samples as Int16Array).subarray(from, to))
    else if (kind === 1) new Float32Array(memory, wasm.input_ptr(), to - from).set((samples as Float32Array).subarray(from, to))
    else {
      const view = new Float64Array(memory, wasm.input_ptr(), to - from)
      if (typed) view.set((samples as unknown as Float64Array).subarray(from, to))
      // A plain array: anything but a number is missing, as Number.isFinite decides in TypeScript.
      else for (let i = from; i < to; i++) {const v = samples[i]; view[i - from] = typeof v === 'number' ? v : NaN}
    }
    const dx = new Float64Array(memory, wasm.dx_ptr(), y1 - y0)
    for (let y = y0; y < y1; y++) {
      const lat = north - (y + .5) / h * (north - south)
      dx[y - y0] = (east - west) * metres * Math.max(minCos, Math.cos(lat * Math.PI / 180)) / columns
    }
    const address = wasm.relief(kind, w, h, y0, y1, first, noData ?? NaN, waterLevelM ?? 0, waterLevelM !== undefined, exaggeration, dy)
    out.set(new Uint8Array(wasm.memory.buffer, address, (y1 - y0) * w * 2), y0 * w * 2)
  }
  return true
}
