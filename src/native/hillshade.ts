import binary from './hillshadeBinary'
import {compiler} from './compute'

interface HillshadeExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  prepare(count: number): void
  grid_ptr(): number
  args_ptr(): number
  hillshade_grid(w: number, h: number, noData: number, radius: number, exaggeration: number, cell: boolean, wrap: boolean, minCos: number): number
}
let instance: HillshadeExports | undefined
const instantiate = /* @__PURE__ */ compiler<HillshadeExports>(binary)

/**
 * The whole-grid hillshade kernel (native/compute/hillshade.rs, 0.24.0), one instance per realm: `fill` writes the
 * values and the 10 arguments (bounds, then the packed hillshade style), the kernel runs, and a copy of the shades is
 * returned.
 */
export function runHillshadeGrid(values: ArrayLike<number>, fill: (args: Float64Array) => void, w: number, h: number, noData: number, radius: number, exaggeration: number, cell: boolean, wrap: boolean, minCos: number): Float32Array {
  const wasm = instance ??= instantiate(), count = w * h
  wasm.prepare(count)
  new Float32Array(wasm.memory.buffer, wasm.grid_ptr(), count).set(values)
  fill(new Float64Array(wasm.memory.buffer, wasm.args_ptr(), 10))
  const address = wasm.hillshade_grid(w, h, noData, radius, exaggeration, cell, wrap, minCos)
  return new Float32Array(wasm.memory.buffer, address, count).slice()
}
