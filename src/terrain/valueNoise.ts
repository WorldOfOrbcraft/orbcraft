import type {ElevationGrid} from '../core/elevationGrid'
import type {TerrainGenerator} from './procedural'
import {compiler} from '../native/compute'
import productionBinary from '../native/productionBinary'

/** Recipe of the 'value-noise' generator: the planetary production surface. */
export interface ValueNoiseRecipe {seed: number; segments: number}
interface SurfaceModule extends WebAssembly.Exports {memory: WebAssembly.Memory; allocate(n: number): number; heights(): number; generate(seed: number): void}
const instantiateSurface = /* @__PURE__ */ compiler<SurfaceModule>(productionBinary)
let surface: SurfaceModule | undefined

/** The 7-octave value noise of planetary production (native/compute/production.rs),
 * the same heights `buildPlanet` meshes, as a global grid: `segments` longitudes
 * plus the repeated seam column, `segments / 2 + 1` latitudes from north to south.
 * Illustrative, not measured terrain. Needs WebAssembly. */
export function valueNoiseTerrain(recipe: ValueNoiseRecipe): ElevationGrid {
  const n = recipe.segments
  if (!Number.isInteger(n) || n < 12 || n > 768 || n % 2) throw RangeError('segments must be an even integer from 12 to 768')
  const wasm = surface ??= instantiateSurface()
  const rows = n / 2 + 1, width = n + 1, values = new Float32Array(width * rows)
  const pointer = wasm.allocate(n) // may grow memory: take the buffer after it
  const angles = new Float64Array(wasm.memory.buffer, pointer, 3 * n + 2)
  // The production kernel's sin/cos layout (src/production/kernel.ts).
  for (let i = 0; i < n; i++) {const a = (i * 360 / n - 180) * Math.PI / 180; angles[2 * i] = Math.sin(a); angles[2 * i + 1] = Math.cos(a)}
  for (let j = 0; j < rows; j++) {const a = (90 - j * 180 / (n / 2)) * Math.PI / 180; angles[2 * (n + j)] = Math.sin(a); angles[2 * (n + j) + 1] = Math.cos(a)}
  wasm.generate(recipe.seed >>> 0)
  const heights = new Float64Array(wasm.memory.buffer, wasm.heights(), 2 + n * (n / 2 - 1))
  // One vertex at each pole, n per interior ring.
  values.fill(heights[0], 0, width)
  for (let j = 1; j < rows - 1; j++) {
    const row = j * width, ring = 1 + (j - 1) * n
    for (let i = 0; i < n; i++) values[row + i] = heights[ring + i]
    values[row + n] = heights[ring]
  }
  values.fill(heights[heights.length - 1], (rows - 1) * width)
  return {width, height: rows, values, bounds: [-180, -90, 180, 90]}
}

/** Register with `registerTerrainGenerator(valueNoiseGenerator)`. */
export const valueNoiseGenerator: TerrainGenerator<ValueNoiseRecipe> = {id: 'value-noise', illustrative: true, generate: valueNoiseTerrain}
