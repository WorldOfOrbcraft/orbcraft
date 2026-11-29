import binary from './kernels.wasm?url&inline'
import type {ElevationGrid} from '../terrain/grid'

interface KernelExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  prepare(grid: number, output: number, args: number, rgba: number): void
  grid_ptr(): number
  args_ptr(): number
  rgba_ptr(): number
  diffuse(w: number, h: number, iterations: number, rate: number, noData: number): number
  drift(w: number, h: number, noData: number): number
  shade(w: number, h: number, noData: number, radius: number, sea: number, exaggeration: number, hillshade: boolean, count: number): void
}
let instance: KernelExports | undefined

// Each realm owns its instance. Inline bytes keep Node, browser and Worker
// entry points synchronous and independent of a host-specific asset URL.
export function prepareKernel(grid: ElevationGrid, output: number, args: number, rgba = 0) {
  if (!instance) {
    const bytes = Uint8Array.from(atob(binary.slice(binary.indexOf(',') + 1)), c => c.charCodeAt(0))
    instance = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as KernelExports
  }
  const wasm = instance
  wasm.prepare(grid.values.length, output, args, rgba)
  const memory = wasm.memory.buffer
  new Float32Array(memory, wasm.grid_ptr(), grid.values.length).set(grid.values)
  return {wasm, args: new Float64Array(memory, wasm.args_ptr(), args)}
}

export function copyGridResult(memory: WebAssembly.Memory, address: number, length: number) {
  return new Float32Array(memory.buffer, address, length).slice()
}
