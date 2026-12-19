import {prepareKernel, copyGridResult} from '../native/kernels'
import type {ElevationGrid} from '../core/elevationGrid'
/** Conservative grid diffusion for authored terrain smoothing; not a climate model. */
export function diffuseTerrain(grid: ElevationGrid, iterations: number, rate = .1): ElevationGrid {
  if (!Number.isInteger(iterations) || iterations < 0 || rate < 0 || rate > .25) throw Error('Diffusion requires iterations >= 0 and rate in [0,.25]')
  const {wasm} = prepareKernel(grid, grid.values.length, 0)
  // The WASM ABI uses a u32 iteration count. Split longer requests at the boundary.
  let address = wasm.grid_ptr()
  for (let remaining = iterations; remaining > 0;) {
    const steps = Math.min(remaining, 0xffffffff)
    address = wasm.diffuse(grid.width, grid.height, steps, rate, grid.noData ?? NaN)
    remaining -= steps
  }
  return {...grid, values: copyGridResult(wasm.memory, address, grid.values.length)}
}
