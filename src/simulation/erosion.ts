import type {ElevationGrid} from '../terrain/grid'
/** Conservative grid diffusion for authored terrain smoothing; not a climate model. */
export function diffuseTerrain(grid: ElevationGrid, iterations: number, rate = .1): ElevationGrid {
  if (!Number.isInteger(iterations) || iterations < 0 || rate < 0 || rate > .25) throw Error('Diffusion requires iterations >= 0 and rate in [0,.25]')
  let values = grid.values.slice(), next = new Float32Array(values.length)
  const {width, height} = grid
  for (let step = 0; step < iterations; step++) {
    next.set(values)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x
      for (const j of [x + 1 < width ? i + 1 : -1, y + 1 < height ? i + width : -1]) {
        if (j < 0 || !Number.isFinite(values[i]) || !Number.isFinite(values[j]) || values[i] === grid.noData || values[j] === grid.noData) continue
        const flux = (values[j] - values[i]) * rate; next[i] += flux; next[j] -= flux
      }
    }
    const previous = values; values = next; next = previous
  }
  return {...grid, values}
}
