import type {ElevationGrid} from '../core/elevationGrid'
/**
 * Conservative grid diffusion for authored terrain smoothing; not a climate model. 0.45: TypeScript, step for step the
 * `diffuse` of native/compute/kernels.rs that ran it until 0.44, so the values are the same bits (float32 cells, each
 * exchange computed in float64 and stored back as float32, neighbours read from the previous step); importing it no
 * longer brings that kernel (about 22 kB of gzip). It no longer touches the kernel's buffers either, so the grid that
 * `renderTerrain` keeps uploaded stays there.
 */
export function diffuseTerrain(grid: ElevationGrid, iterations: number, rate = .1): ElevationGrid {
  if (!Number.isInteger(iterations) || iterations < 0 || rate < 0 || rate > .25) throw Error('Diffusion requires iterations >= 0 and rate in [0,.25]')
  const {width: w, height: h} = grid, n = grid.values.length, noData = grid.noData ?? NaN
  // The kernel read past its buffer and trapped on such a grid.
  if (w * h > n) throw RangeError('Diffusion requires width × height values')
  // Copied as the kernel's upload copied it (Float32Array.prototype.set rounds each value to float32).
  let from = new Float32Array(n)
  from.set(grid.values)
  if (iterations > 0) {
    let to = new Float32Array(n)
    for (let step = 0; step < iterations; step++) {
      to.set(from)
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const a = from[i]
        if (!Number.isFinite(a) || a === noData) continue
        if (x + 1 < w) {
          const neighbor = from[i + 1]
          if (Number.isFinite(neighbor) && neighbor !== noData) {const flux = (neighbor - a) * rate; to[i] += flux; to[i + 1] -= flux}
        }
        if (y + 1 < h) {
          const neighbor = from[i + w]
          if (Number.isFinite(neighbor) && neighbor !== noData) {const flux = (neighbor - a) * rate; to[i] += flux; to[i + w] -= flux}
        }
      }
      const swap = from; from = to; to = swap
    }
  }
  return {...grid, values: from}
}
